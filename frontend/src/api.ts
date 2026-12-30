export type UsageSummary = {
  usd: number | null; aic: number | null; premium_requests: number | null; output_tokens: number | null;
  has_rows: boolean; incomplete: boolean;
};
export type CostCall = {
  n: number; step: string | null; cli: string; model: string; cost_usd: number | null; aic: number | null;
  premium_requests: number | null; input_tokens: number | null; output_tokens: number | null; status: string; usage_source: string;
};
export type CostByModel = {
  cli: string; model: string; cost_usd: number | null; aic: number | null; premium_requests: number | null;
  input_tokens: number | null; output_tokens: number | null; calls: number; incomplete: boolean;
};
export type CostData = {
  totals: {
    claude: { cost_usd: number | null; input_tokens: number | null; output_tokens: number | null; cache_read_tokens: number | null; cache_write_tokens: number | null; calls: number };
    copilot: { aic: number | null; premium_requests: number | null; output_tokens: number | null; calls: number };
    opencode: { cost_usd: number | null; input_tokens: number | null; output_tokens: number | null; cache_read_tokens: number | null; cache_write_tokens: number | null; calls: number };
  };
  by_session: { label: string; calls: CostCall[] }[]; by_model: CostByModel[]; incomplete: boolean; has_rows: boolean;
};
export type Scan = {
  usage?: UsageSummary | null;
  id: number; repo_id: number; mode: string; status: string; commit_sha: string | null; files_total: number;
  files_candidate: number; files_changed: number; batches_total: number; batches_done: number;
  components_found: number; tables_found: number; errors: { batch: number | null; error: string; files?: string[] }[];
  started_at: string; finished_at: string | null;
};
export type Repo = {
  id: number; name: string; path: string; exists: boolean; components: number; tables: number; last_scan: Scan | null; usage: UsageSummary | null;
};
export type DiagramState = {
  id: number; status: "pending" | "ready" | "failed"; stale: boolean; error: string | null; updated_at: string;
};
export type Component = {
  id: number; kind: string; name: string; method: string | null; route: string | null; file: string;
  line: number | null; handler: string | null; description: string | null; diagram: DiagramState | null;
};
export type GraphNode = {
  id: string; label: string; type: string; file: string | null; line: number | null; summary: string | null;
};
export type DiagramFull = DiagramState & {
  component: Component; summary: string | null; mermaid: string; cli: string | null; model: string | null;
  graph: { nodes: GraphNode[]; edges: { source: string; target: string; label: string | null; kind: string; confidence: string }[] };
};
export type TableRow = { name: string; columns: number; relations: number; files: { file: string; line: number | null }[]; description: string | null };
export type ErColumn = { name: string; type: string | null; pk?: boolean; unique?: boolean; fk?: { table: string; column?: string | null } | null };
export type ErTable = { name: string; description: string | null; columns: ErColumn[] };
export type ErRelationship = {
  child: string; column: string | null; parent: string; parent_column: string | null; cardinality: string; inferred: boolean;
};
export type ErResult = {
  mermaid: string; tables: string[]; table_defs: ErTable[]; total_tables: number; truncated: boolean;
  relationships: ErRelationship[];
};
export type Source = { file: string; start: number; end: number; line: number | null; code: string; total_lines: number };
export type FsDir = { name: string; path: string; git: boolean };
export type FsListing = { path: string; parent: string | null; home: string; is_git: boolean; dirs: FsDir[] };

export type AiProviderKind = "claude" | "copilot" | "opencode" | "custom";
export type AiProvider = {
  key: string; name: string; kind: AiProviderKind; command: string; env: Record<string, string>; builtin: boolean; available: boolean;
};
export type AiProviderInput = { name: string; kind: AiProviderKind; command: string; env: Record<string, string> };
export type AiProviderTest = { ok: boolean; output: string | null; error: string | null };

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) {
    let detail = r.statusText;
    try { detail = (await r.json()).detail ?? detail; } catch { /* not JSON */ }
    throw new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
  }
  return r.status === 204 ? (undefined as T) : r.json();
}

const qs = (o: Record<string, string | number | boolean | string[] | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined || v === "" || (Array.isArray(v) && !v.length)) continue;
    for (const x of Array.isArray(v) ? v : [v]) p.append(k, String(x));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
};

export const api = {
  repos: () => req<Repo[]>("GET", "/api/repos"),
  addRepo: (path: string) => req<{ id: number }>("POST", "/api/repos", { path }),
  listDirs: (path?: string) => req<FsListing>("GET", `/api/fs/dirs${path ? `?path=${encodeURIComponent(path)}` : ""}`),
  deleteRepo: (id: number) => req<void>("DELETE", `/api/repos/${id}`),
  repo: (id: number) => req<{ id: number; name: string; path: string; exists: boolean; kinds: Record<string, number>; tables: number; head: string | null }>("GET", `/api/repos/${id}`),
  scan: (id: number, mode: "full" | "incremental", cli?: string) => req<Scan>("POST", `/api/repos/${id}/scans`, { mode, cli }),
  repoCost: (id: number) => req<CostData>("GET", `/api/repos/${id}/cost`),
  componentCost: (id: number) => req<CostData>("GET", `/api/components/${id}/cost`),
  scans: (id: number) => req<Scan[]>("GET", `/api/repos/${id}/scans`),
  components: (id: number, f: { q?: string; kind?: string[]; diagram?: string; limit?: number; offset?: number }) =>
    req<{ total: number; items: Component[] }>("GET", `/api/repos/${id}/components${qs(f)}`),
  generate: (componentId: number, regenerate = false, cli?: string) => req<DiagramState>("POST", `/api/components/${componentId}/diagram`, { regenerate, cli }),
  generateMany: (repoId: number, ids: number[], cli?: string) => req<{ started: number[] }>("POST", `/api/repos/${repoId}/diagrams`, { component_ids: ids, cli }),
  aiProviders: () => req<{ default: string; providers: AiProvider[] }>("GET", "/api/ai-providers"),
  createAiProvider: (b: AiProviderInput) => req<AiProvider>("POST", "/api/ai-providers", b),
  updateAiProvider: (key: string, b: AiProviderInput) => req<AiProvider>("PUT", `/api/ai-providers/${key}`, b),
  deleteAiProvider: (key: string) => req<void>("DELETE", `/api/ai-providers/${key}`),
  testAiProvider: (key: string) => req<AiProviderTest>("POST", `/api/ai-providers/${key}/test`),
  diagram: (componentId: number) => req<DiagramFull>("GET", `/api/components/${componentId}/diagram`),
  source: (repoId: number, file: string, line?: number | null) => req<Source>("GET", `/api/repos/${repoId}/source${qs({ file, line: line ?? undefined })}`),
  tables: (id: number, q = "") => req<TableRow[]>("GET", `/api/repos/${id}/tables${qs({ q })}`),
  er: (id: number, tables: string[], depth: number, columns: boolean) =>
    req<ErResult>("GET", `/api/repos/${id}/er${qs({ tables, depth, columns })}`),
};
