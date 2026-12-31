const { app, BrowserWindow, Menu, dialog, shell } = require("electron");
const { spawn } = require("child_process");
const fs = require("fs");
const http = require("http");
const net = require("net");
const os = require("os");
const path = require("path");

app.setName("CodeAtlas");

let mainWindow = null;
let backendProc = null;
let backendUrl = null;
let backendPort = null;
let stopping = false;
let updater = null;
let manualUpdateCheck = false;
let updateErrorShown = false;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(start).catch((err) => {
    dialog.showErrorBox("CodeAtlas failed to start", String(err && err.stack ? err.stack : err));
    app.quit();
  });
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function cliEnv() {
  const home = os.homedir();
  const extra = [
    "/opt/homebrew/bin",
    "/usr/local/bin",
    path.join(home, ".local", "bin"),
    path.join(home, ".opencode", "bin"),
    path.join(home, ".bun", "bin"),
    path.join(home, ".cargo", "bin"),
    path.join(home, ".npm-global", "bin"),
    path.join(home, "Library", "pnpm"),
    path.join(home, ".volta", "bin"),
  ];
  // Node version managers keep CLIs under user-specific bin folders.
  for (const base of [path.join(home, ".nvm", "versions", "node"), path.join(home, ".local", "share", "fnm", "node-versions")]) {
    try {
      for (const dir of fs.readdirSync(base)) {
        extra.push(path.join(base, dir, "bin"));
      }
    } catch { /* not installed */ }
  }
  const pathParts = [...new Set([...extra, ...(process.env.PATH || "").split(":")].filter(Boolean))];
  return { ...process.env, PATH: pathParts.join(":") };
}

function updateLog(line) {
  try {
    const dir = app.getPath("logs");
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, "updater.log"), `[${new Date().toISOString()}] ${line}\n`);
  } catch { /* ignore logging failures */ }
}

function messageBox(options) {
  return mainWindow ? dialog.showMessageBox(mainWindow, options) : dialog.showMessageBox(options);
}

function openReleasesPage() {
  shell.openExternal("https://github.com/UitsHabib/codeatlas/releases/latest");
}

async function showUpdateError(err) {
  if (updateErrorShown) return;
  updateErrorShown = true;
  const raw = String((err && err.message) || err || "Unknown error").split("\n")[0].slice(0, 400);
  const res = await messageBox({
    type: "warning",
    title: "Update check failed",
    message: "Could not check for CodeAtlas updates.",
    detail: `${raw}\n\nAutomatic installation requires a signed and notarized build. You can also download the latest DMG from GitHub Releases.`,
    buttons: ["Open GitHub Releases", "Close"],
    defaultId: 0,
    cancelId: 1,
  });
  if (res.response === 0) openReleasesPage();
}

function setupUpdater() {
  const { autoUpdater } = require("electron-updater");
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.logger = { info: updateLog, warn: updateLog, error: updateLog, debug: updateLog };

  autoUpdater.on("checking-for-update", () => {
    updateErrorShown = false;
    updateLog(`checking (current ${app.getVersion()})`);
  });
  autoUpdater.on("update-available", async (info) => {
    updateLog(`update available: ${info && info.version}`);
    if (manualUpdateCheck) {
      await messageBox({
        type: "info",
        title: "Update available",
        message: `CodeAtlas ${info.version} is available.`,
        detail: "Downloading in the background. You will be asked to restart when it is ready.",
        buttons: ["OK"],
      });
    }
  });
  autoUpdater.on("update-not-available", async () => {
    updateLog("no update available");
    if (manualUpdateCheck) {
      manualUpdateCheck = false;
      await messageBox({
        type: "info",
        title: "You're up to date",
        message: `CodeAtlas ${app.getVersion()} is the latest version.`,
        buttons: ["OK"],
      });
    }
  });
  autoUpdater.on("download-progress", (p) => {
    updateLog(`downloading ${Math.round(p.percent || 0)}%`);
  });
  autoUpdater.on("update-downloaded", async (info) => {
    updateLog(`update downloaded: ${info && info.version}`);
    manualUpdateCheck = false;
    const res = await messageBox({
      type: "info",
      title: "Update ready",
      message: `CodeAtlas ${info.version} is ready to install.`,
      detail: "Restart CodeAtlas to apply the update. Your repositories, scans and diagrams are kept.",
      buttons: ["Restart Now", "Later"],
      defaultId: 0,
      cancelId: 1,
    });
    if (res.response === 0) {
      app.isQuitting = true;
      stopBackend();
      autoUpdater.quitAndInstall(false, true);
    }
  });
  autoUpdater.on("error", (err) => {
    updateLog(`updater error: ${err && err.stack ? err.stack : err}`);
    if (manualUpdateCheck) {
      manualUpdateCheck = false;
      showUpdateError(err);
    }
  });
  return autoUpdater;
}

async function checkForUpdates(manual = false) {
  if (!app.isPackaged) {
    if (manual) {
      await messageBox({
        type: "info",
        title: "Updates",
        message: "Automatic updates are enabled in the packaged macOS app.",
        detail: "Run `npm run dist` to build and install CodeAtlas.",
        buttons: ["OK"],
      });
    }
    return;
  }
  if (process.env.CA_DISABLE_UPDATES === "1") {
    if (manual) {
      await messageBox({ type: "info", title: "Updates disabled", message: "Update checks are disabled by CA_DISABLE_UPDATES=1.", buttons: ["OK"] });
    }
    return;
  }
  updateErrorShown = false;
  manualUpdateCheck = manual;
  try {
    if (!updater) updater = setupUpdater();
    await updater.checkForUpdates();
  } catch (err) {
    updateLog(`check failed: ${err && err.stack ? err.stack : err}`);
    if (manualUpdateCheck) {
      manualUpdateCheck = false;
      showUpdateError(err);
    }
  }
}

function startBackend(port) {
  const logDir = app.getPath("logs");
  fs.mkdirSync(logDir, { recursive: true });
  const logPath = path.join(logDir, "backend.log");
  const logStream = fs.createWriteStream(logPath, { flags: "a" });
  logStream.write(`\n--- CodeAtlas backend start ${new Date().toISOString()} ---\n`);

  let cmd, args, cwd, resources = {};
  if (app.isPackaged) {
    const backendDir = path.join(process.resourcesPath, "backend");
    cmd = path.join(backendDir, "codeatlas-backend");
    args = [];
    cwd = backendDir;
    const migrations = [
      path.join(backendDir, "_internal", "migrations"),
      path.join(backendDir, "migrations"),
    ].find((p) => fs.existsSync(p));
    resources = {
      CA_STATIC_DIR: path.join(process.resourcesPath, "frontend"),
      ...(migrations ? { CA_MIGRATIONS_DIR: migrations } : {}),
    };
  } else {
    const root = path.resolve(__dirname, "..");
    cmd = path.join(root, "backend", ".venv", "bin", "python");
    args = [path.join(root, "backend", "run_server.py")];
    cwd = path.join(root, "backend");
    resources = { CA_STATIC_DIR: path.join(root, "frontend", "dist") };
  }

  const proc = spawn(cmd, [...args, "--host", "127.0.0.1", "--port", String(port)], {
    cwd,
    env: { ...cliEnv(), ...resources },
    stdio: ["ignore", "pipe", "pipe"],
  });
  backendProc = proc;

  let tail = "";
  const capture = (chunk) => {
    logStream.write(chunk);
    tail = (tail + chunk.toString()).slice(-6000);
  };
  proc.stdout.on("data", capture);
  proc.stderr.on("data", capture);
  proc.on("error", (err) => {
    tail += `\nspawn error: ${err.message}`;
    logStream.write(`spawn error: ${err.stack || err}\n`);
  });
  proc.on("exit", (code, signal) => {
    logStream.end(`--- backend exited code=${code} signal=${signal} ---\n`);
    if (backendProc === proc) backendProc = null;
    if (!stopping && !app.isQuitting) {
      dialog.showErrorBox("CodeAtlas backend stopped",
        `The local backend exited unexpectedly (code ${code ?? "?"}, signal ${signal ?? "-"}).\n\nLog: ${logPath}\n\n${tail.slice(-2500)}`);
      app.quit();
    }
  });
  return { proc, logPath, tail: () => tail };
}

function waitForHealth(port, proc, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const ping = () => {
      if (proc.exitCode !== null || proc.signalCode !== null) {
        reject(new Error("Backend exited before it became ready"));
        return;
      }
      if (Date.now() > deadline) {
        reject(new Error("Timed out waiting for the backend to start"));
        return;
      }
      const req = http.get({ host: "127.0.0.1", port, path: "/api/health", timeout: 1000 }, (res) => {
        res.resume();
        if (res.statusCode === 200) resolve();
        else setTimeout(ping, 150);
      });
      req.on("error", () => setTimeout(ping, 150));
      req.on("timeout", () => { req.destroy(); setTimeout(ping, 150); });
    };
    ping();
  });
}

function createWindow() {
  if (mainWindow) return mainWindow;
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 950,
    minWidth: 1080,
    minHeight: 700,
    title: "CodeAtlas",
    backgroundColor: "#101612",
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const origin = new URL(backendUrl).origin;
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(origin)) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(origin)) {
      event.preventDefault();
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
    }
  });
  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.on("closed", () => { mainWindow = null; });
  mainWindow.loadURL(`${backendUrl}/`);
  return mainWindow;
}

function buildMenu() {
  const isMac = process.platform === "darwin";
  const template = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        { role: "about" },
        { label: "Check for Updates…", click: () => { checkForUpdates(true); } },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    }] : []),
    {
      label: "Edit",
      submenu: [
        { role: "undo" }, { role: "redo" }, { type: "separator" },
        { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" }, { role: "forceReload" }, { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Window",
      submenu: [
        { role: "minimize" }, { role: "zoom" },
        ...(isMac ? [{ type: "separator" }, { role: "front" }] : [{ role: "close" }]),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function start() {
  buildMenu();
  backendPort = await findFreePort();
  backendUrl = `http://127.0.0.1:${backendPort}`;
  const backend = startBackend(backendPort);
  try {
    await waitForHealth(backendPort, backend.proc);
  } catch (err) {
    dialog.showErrorBox("CodeAtlas backend failed to start",
      `${err.message}\n\nLog: ${backend.logPath}\n\n${backend.tail().slice(-2500)}`);
    app.quit();
    return;
  }
  createWindow();
  if (app.isPackaged && process.env.CA_DISABLE_UPDATES !== "1") {
    setTimeout(() => { checkForUpdates(false); }, 4000);
  }
}

function stopBackend() {
  stopping = true;
  const proc = backendProc;
  if (!proc) return;
  try { proc.kill("SIGTERM"); } catch { /* already gone */ }
  setTimeout(() => {
    try { if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGKILL"); } catch { /* gone */ }
  }, 1500).unref();
}

app.on("before-quit", () => {
  app.isQuitting = true;
  stopBackend();
});

app.on("before-quit-for-update", () => {
  app.isQuitting = true;
  stopBackend();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0 && backendUrl) createWindow();
});

process.on("exit", () => {
  try { if (backendProc && backendProc.exitCode === null) backendProc.kill("SIGKILL"); } catch { /* gone */ }
});
