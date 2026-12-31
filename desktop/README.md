# CodeAtlas desktop (macOS)

Electron wrapper that ships the React frontend + a PyInstaller-frozen FastAPI backend as a single `.app` / `.dmg`.
Reuses the main repo — no separate repo needed.

## Build

```bash
cd desktop
npm install
npm run dist        # frontend build + backend freeze + electron-builder (dmg + zip, arm64)
```

Artifacts land in `desktop/release/`:

- `CodeAtlas-<version>-arm64.dmg`
- `CodeAtlas-<version>-arm64-mac.zip`
- `mac-arm64/CodeAtlas.app`

`npm run dist:dir` skips the dmg/zip and only produces the app.

## How it runs

- `main.cjs` picks a free loopback port, spawns `Resources/backend/codeatlas-backend` with
  `CA_STATIC_DIR=Resources/frontend`, waits for `/api/health`, then loads the app in a `BrowserWindow`.
- Single-instance lock: launching a second copy focuses the existing window.
- Backend logs: `~/Library/Logs/CodeAtlas/backend.log`.
- Data: `~/Library/Application Support/CodeAtlas/codeatlas.db` (shared with the dev setup); migrations run on startup.
- `scripts/afterPack.cjs` ad-hoc signs the packed app (`codesign --force --deep --sign -`) so Apple Silicon
  accepts it without a paid certificate.

## Distribution / signing

The default build is ad-hoc signed and fine for personal use / local testing. To distribute to other Macs cleanly you
need an Apple Developer ID Application certificate, hardened runtime signing and notarization (electron-builder env
vars: `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`, plus signing the
frozen backend with the same identity). That step is not configured yet.

## Auto-update

The app uses `electron-updater` against GitHub Releases (`UitsHabib/codeatlas`, same repo). On launch it checks for a
newer release in the background; **Check for Updates…** in the app menu checks on demand, downloads the new version
and asks to restart. Updates keep `~/Library/Application Support/CodeAtlas/codeatlas.db`.

Publishing a release happens automatically on tag push via `.github/workflows/release-macos.yml`:

```bash
# bump the desktop version and tag it
cd desktop
npm pkg set version=0.1.1
cd ..
git add desktop/package.json && git commit -m "Release v0.1.1"
git tag v0.1.1
git push && git push --tags
```

The workflow builds the frontend/backend, packages the app for arm64 and uploads the DMG, zip, blockmaps and
`latest-mac.yml` to a GitHub Release. Tag/version must match (e.g. `v0.1.1` → `0.1.1`).

**Signing requirement:** macOS only installs auto-updates from a properly signed app. Until the build is signed with a
Developer ID certificate and notarized, the in-app check can find/download a release but the silent install will be
rejected by macOS — the app then points the user to the GitHub release page to install the DMG manually. Automatic
installs will work once signing credentials are wired into the release workflow.

## CLI tools in the packaged app

The app spawns `copilot` / `claude` / `opencode` from the user's PATH. GUI apps don't inherit shell PATH, so
`main.cjs` prepends common locations (Homebrew, `~/.local/bin`, nvm, bun, pnpm, etc.). Anything else can be configured
with an absolute command in **AI providers**.
