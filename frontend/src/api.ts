export type Scan = {
  id: number; repo_id: number; mode: string; status: string; commit_sha: string | null; files_total: number;
  files_candidate: number; files_changed: number; batches_total: number; batches_done: number;
  components_found: number; tables_found: number; errors: { batch: number | null; error: string; files?: string[] }[];
  started_at: string; finished_at: string | null;
};
export type Repo = {
  id: number; name: string; path: string; exists: boolean; components: number; tables: number; last_scan: Scan | null;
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
export type ErResult = { mermaid: string; tables: string[]; total_tables: number; truncated: boolean };
export type Source = { file: string; start: number; end: number; line: number | null; code: string; total_lines: number };

export type AiProviderKind = "claude" | "copilot" | "custom";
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
  deleteRepo: (id: number) => req<void>("DELETE", `/api/repos/${id}`),
  repo: (id: number) => req<{ id: number; name: string; path: string; exists: boolean; kinds: Record<string, number>; tables: number; head: string | null }>("GET", `/api/repos/${id}`),
  scan: (id: number, mode: "full" | "incremental", cli?: string) => req<Scan>("POST", `/api/repos/${id}/scans`, { mode, cli }),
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
