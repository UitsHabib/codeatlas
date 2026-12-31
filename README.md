# CodeAtlas

On-demand architecture explorer. Point it at a cloned repository: it catalogs entry points (APIs, workers, consumers,
schedulers) and database tables, persists the catalog, and generates request-flow diagrams and ER diagrams only for what
you select. FastAPI + SQLAlchemy/Alembic + SQLite on the backend, React/Vite/Tailwind on the frontend, and the
`copilot` / `claude` / `opencode` CLIs for LLM analysis (read-only tools, run inside the repo; no API keys handled here).

It's a personal, single-user tool meant to run on your own machine — see [Security](#security--scope) below.

| Request-flow diagram | ER diagram |
| --- | --- |
| ![API entry point traced into a request-flow graph](images/api-diagram.png) | ![Database schema rendered as an ER diagram](images/db-diagram.png) |

## Prerequisites

- [uv](https://docs.astral.sh/uv/) (Python package manager) and Python 3.11+
- Node.js 18+
- One of the following CLIs installed **and already logged in**:
  - [GitHub Copilot CLI](https://docs.github.com/en/copilot/how-tos/set-up/install-copilot-cli) (`copilot`) — the default,
  - [Claude Code CLI](https://docs.claude.com/en/docs/claude-code) (`claude`), or
  - [OpenCode CLI](https://opencode.ai/docs/cli/) (`opencode`)

  CodeAtlas shells out to whichever one you pick; it never stores or asks for an API key itself, so auth happens once via
  the CLI's own `login` flow before you start CodeAtlas.

## Quickstart

```bash
git clone https://github.com/UitsHabib/codeatlas.git && cd codeatlas

cd backend && uv sync
uv run alembic upgrade head                    # creates ~/Library/Application Support/CodeAtlas/codeatlas.db
uv run uvicorn app.main:app --port 8001        # API — leave running in this terminal
```

In a second terminal:

```bash
cd codeatlas/frontend && npm install && npm run dev   # UI on :5174
```

Open **http://localhost:5174**, add a repository by pasting the **absolute local path** to a repo you already have
cloned on disk (e.g. `/Users/you/code/some-project`), then **Scan** it and select entry points to generate diagrams.

Config via `CA_*` env vars or `backend/.env` (see `backend/app/config.py`): `CA_CLI` (`copilot` default | `claude` | `opencode`),
`CA_MODEL`, `CA_MAX_CONCURRENT_LLM` (default 3), `CA_BATCH_MAX_FILES`, `CA_DATABASE_URL` (defaults to the SQLite file in
`~/Library/Application Support/CodeAtlas/` on macOS, `~/.local/share/codeatlas/` elsewhere).

## Mac app

A distributable desktop build is in `desktop/` — an Electron shell that bundles the built frontend, a
PyInstaller-packaged backend, and runs it on a random localhost port with a single-instance lock. It uses the same
database (`~/Library/Application Support/CodeAtlas/codeatlas.db`); migrations run automatically on launch.

Requirements to build (Apple Silicon macOS): Node 20+, `uv`, and the Xcode Command Line Tools.

```bash
cd desktop
npm install
npm run dist          # builds frontend + backend and writes desktop/release/CodeAtlas-<version>-arm64.dmg (+ .zip)
```

`npm run dist:dir` builds only the `.app` (in `desktop/release/mac-arm64/`). `npm start` runs the desktop shell
against the local backend venv + `frontend/dist` (run `npm run build:frontend` first).

The produced app is **ad-hoc signed** so it runs locally on the build Mac. Distributing it to other Macs without
Gatekeeper warnings requires an Apple Developer ID certificate and notarization, which are not configured yet.
The app looks for `copilot` / `claude` / `opencode` in common install locations (`/opt/homebrew/bin`, `~/.local/bin`,
nvm dirs, etc.); if a CLI lives somewhere else, set its full path in the **AI providers** dialog.

The desktop app checks GitHub Releases for updates on launch (and via **Check for Updates…** in the app menu). Pushing
a tag like `v0.1.1` runs `.github/workflows/release-macos.yml`, which builds and publishes the DMG/zip plus the
`latest-mac.yml` update feed. Silent installs require Developer ID signing + notarization; unsigned builds fall back
to opening the release download page. See `desktop/README.md`.

## How it works

1. **Scan** (`app/scanner.py`, `app/scan.py`): walks the repo (git-aware), any language. A cheap keyword filter selects
   candidate files (routes, handlers, consumers, cron, schema/ORM/migrations; tests, vendor and build output skipped).
   Candidates go to the LLM in directory-grouped batches, which returns entry points and table definitions as JSON
   (validated; entries about files outside the batch are dropped). Nothing is generated for diagrams yet.
2. **Catalog**: browse/search/filter in the UI; select any number of entry points and generate their diagrams.
3. **Flow diagram** (`app/flows.py`): the LLM traces the handler through the code and returns a structured graph
   (nodes with file:line, typed edges, `confirmed`/`inferred`). The graph is stored; Mermaid is rendered from it
   deterministically (`app/mermaid.py`). Clicking a node opens its source.
4. **ER diagram**: built from persisted table metadata with no LLM call. Whole database (capped, most-connected first)
   or selected tables plus N hops of neighbours.
5. **Incremental rescans**: files are re-analysed only when their content hash changed; entry points keep identity
   (so existing diagrams survive), removed ones disappear. A diagram is flagged **stale** when any file it was built from
   changed.

## Notes / not built yet

- Scans and diagram jobs run as in-process asyncio tasks persisted in the DB (no Temporal); a restart marks running
  ones interrupted/failed, and a rescan resumes (unchanged analysed files are skipped).
- LLM output is probabilistic: dynamic routes and reflection may be missed or marked `inferred`.
- Not built: diagram diffing between commits, "which APIs touch table X" query (data is available in the graph), auth.

## Security / scope

CodeAtlas has **no authentication** and is built to run on `localhost` for one person. Don't expose the backend
(`:8001`) or frontend (`:5174`) to an untrusted network or the internet:

- Adding a repository gives the backend filesystem read access to that path.
- A custom **AI provider** (see below) runs whatever shell command you configure it with — anyone who can reach the
  API can trigger that command.

## Tests

`cd backend && uv run pytest` (in-memory SQLite + a fake LLM; no external services or CLI needed).

## AI providers

Scans and diagrams run through a headless AI CLI. `claude`, `copilot` and `opencode` are built in. Use **AI providers** in the header to add more:

- **Claude / Copilot / OpenCode kind**: same flags as the built-in, but a different command and env vars (e.g. a second account via `CLAUDE_CONFIG_DIR`). OpenCode runs with only its read/grep/glob tools (edits, shell and web access denied) and ignores project-local config.
- **Other CLI**: the command runs as typed; `{prompt}` is substituted, otherwise the prompt goes to stdin and the reply is read from stdout (it must contain a JSON object).

Each provider has a **Test** button. The header dropdown chooses the provider for new scans and diagrams (stored in the browser; the default is `CA_CLI`). The provider used is recorded on each scan and diagram.

## License

MIT — see [LICENSE](LICENSE).
