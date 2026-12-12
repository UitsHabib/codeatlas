# CodeAtlas

On-demand architecture explorer. Point it at a cloned repository: it catalogs entry points (APIs, workers, consumers,
schedulers) and database tables, persists the catalog, and generates request-flow diagrams and ER diagrams only for what
you select. Stack mirrors dev-journey-automator: FastAPI + SQLAlchemy/Alembic + Postgres, React/Vite/Tailwind, and the
`copilot` / `claude` CLIs for LLM analysis (read-only tools, run inside the repo; no API keys handled here).

## Run (all on localhost)

```bash
docker compose up -d                       # Postgres on :5434
cd backend && uv sync
uv run alembic upgrade head
uv run uvicorn app.main:app --port 8001    # API
cd ../frontend && npm install && npm run dev   # UI on :5174
```

Config via `CA_*` env vars or `backend/.env` (see `backend/app/config.py`): `CA_CLI` (`copilot` default | `claude`),
`CA_MODEL`, `CA_MAX_CONCURRENT_LLM` (default 3), `CA_BATCH_MAX_FILES`, `CA_DATABASE_URL`.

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

## Tests

`cd backend && uv run pytest` (SQLite + a fake LLM; no Docker or CLI needed).

## AI providers

Scans and diagrams run through a headless AI CLI. `claude` and `copilot` are built in. Use **AI providers** in the header to add more:

- **Claude / Copilot kind**: same flags as the built-in, but a different command and env vars (e.g. a second account via `CLAUDE_CONFIG_DIR`).
- **Other CLI**: the command runs as typed; `{prompt}` is substituted, otherwise the prompt goes to stdin and the reply is read from stdout (it must contain a JSON object).

Each provider has a **Test** button. The header dropdown chooses the provider for new scans and diagrams (stored in the browser; the default is `CA_CLI`). The provider used is recorded on each scan and diagram.
