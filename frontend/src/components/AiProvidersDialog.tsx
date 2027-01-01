import { FormEvent, useEffect, useId, useState } from "react";
import { AiProvider, AiProviderInput, AiProviderKind, AiProviderTest, api } from "../api";
import { Dialog } from "./Dialog";
import { useToast } from "./Toast";
import { Button, FIELD, Icon } from "./ui";

const KIND_LABELS: Record<AiProviderKind, string> = {
  claude: "Claude CLI (same flags as the built-in claude)",
  copilot: "Copilot CLI (same flags as the built-in copilot)",
  opencode: "OpenCode CLI (same flags as the built-in opencode)",
  custom: "Other CLI (runs the command as typed)",
};

const parseEnv = (text: string) => {
  const env: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const i = line.indexOf("=");
    if (i > 0) env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return env;
};
const formatEnv = (env: Record<string, string>) => Object.entries(env).map(([k, v]) => `${k}=${v}`).join("\n");
const LABEL = "block text-sm font-medium text-body";

function ProviderForm({ initial, onSaved, onCancel }: { initial: AiProvider | null; onSaved: () => Promise<void>; onCancel: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(initial?.name ?? "");
  const [kind, setKind] = useState<AiProviderKind>(initial?.kind ?? "custom");
  const [command, setCommand] = useState(initial?.command ?? "");
  const [env, setEnv] = useState(formatEnv(initial?.env ?? {}));
  const [busy, setBusy] = useState(false);
  const ids = [useId(), useId(), useId(), useId()];

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const body: AiProviderInput = { name, kind, command, env: parseEnv(env) };
    try {
      if (initial) await api.updateAiProvider(initial.key, body); else await api.createAiProvider(body);
      await onSaved();
    } catch (err) {
      toast((err as Error).message || "Could not save the provider", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="glass-panel flex flex-col gap-4 p-4">
      <div className="flex flex-col gap-2">
        <label htmlFor={ids[0]} className={LABEL}>Name</label>
        <input id={ids[0]} className={FIELD} value={name} onChange={(e) => setName(e.target.value)} placeholder="Claude (personal)" required />
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor={ids[1]} className={LABEL}>Type</label>
        <select id={ids[1]} className={FIELD} value={kind} onChange={(e) => setKind(e.target.value as AiProviderKind)}>
          {(Object.keys(KIND_LABELS) as AiProviderKind[]).map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor={ids[2]} className={LABEL}>Command</label>
        <input id={ids[2]} className={`${FIELD} font-mono`} value={command} onChange={(e) => setCommand(e.target.value)}
          placeholder={kind === "custom" ? "opencode run {prompt}" : "claude-personal"} required />
        <p className="m-0 text-xs text-muted">
          {kind === "custom" ? "Use {prompt} where the prompt goes; without it the prompt is sent on stdin. The reply is read from stdout."
            : "A binary name or full path. The usual flags are added for you."}
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor={ids[3]} className={LABEL}>Environment variables (optional)</label>
        <textarea id={ids[3]} className={`${FIELD} py-2 font-mono`} rows={3} value={env} onChange={(e) => setEnv(e.target.value)}
          placeholder="CLAUDE_CONFIG_DIR=/Users/me/.claude-personal" />
      </div>
      <div className="flex flex-wrap gap-4">
        <Button type="submit" loading={busy}>{initial ? "Save" : "Add provider"}</Button>
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

export function AiProvidersDialog({ onClose, onChanged }: { onClose: () => void; onChanged?: () => void }) {
  const toast = useToast();
  const [providers, setProviders] = useState<AiProvider[] | null>(null);
  const [editing, setEditing] = useState<AiProvider | "new" | null>(null);
  const [results, setResults] = useState<Record<string, AiProviderTest | "running">>({});

  const refresh = () => api.aiProviders().then((r) => { setProviders(r.providers); onChanged?.(); }).catch(() => toast("Could not load AI providers", "error"));
  useEffect(() => { refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function test(key: string) {
    setResults((r) => ({ ...r, [key]: "running" }));
    try { const res = await api.testAiProvider(key); setResults((r) => ({ ...r, [key]: res })); }
    catch (err) { setResults((r) => ({ ...r, [key]: { ok: false, output: null, error: (err as Error).message } })); }
  }
  async function remove(key: string) {
    try { await api.deleteAiProvider(key); await refresh(); } catch (err) { toast((err as Error).message, "error"); }
  }

  return (
    <Dialog title="AI providers" onClose={onClose}>
      <p className="m-0 text-sm leading-6 text-muted">Choose how each AI CLI is launched. Add a second account or any other CLI as a custom provider.</p>
      <ul className="m-0 flex list-none flex-col gap-4 p-0">
        {(providers ?? []).map((p) => {
          const result = results[p.key];
          return (
            <li key={p.key} className="glass-panel flex flex-col gap-2 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-body">{p.name}</span>
                <span className="rounded-full border border-line px-4 py-1 text-xs text-muted">{p.builtin ? "built-in" : p.kind}</span>
                <span className={`text-xs ${p.available ? "text-emerald-300" : "text-red-300"}`}>{p.available ? "found" : "not found on PATH"}</span>
                <span className="ml-auto flex flex-wrap gap-4">
                  <Button size="sm" variant="secondary" onClick={() => test(p.key)} aria-label={`Test ${p.name}`}>Test</Button>
                  {!p.builtin && (<>
                    <Button size="sm" variant="secondary" onClick={() => setEditing(p)} aria-label={`Edit ${p.name}`}>Edit</Button>
                    <Button size="sm" variant="secondary" onClick={() => remove(p.key)} aria-label={`Remove ${p.name}`}>Remove</Button>
                  </>)}
                </span>
              </div>
              <p className="m-0 truncate font-mono text-xs text-muted">{p.command}</p>
              {result === "running" && <p className="mb-0 mt-1 text-xs text-muted">Testing…</p>}
              {result && result !== "running" && (
                <p className={`mb-0 mt-1 flex items-start gap-1 text-xs ${result.ok ? "text-emerald-300" : "text-red-300"}`}>
                  <Icon name={result.ok ? "check" : "x"} className="mt-px h-3.5 w-3.5 flex-none" />
                  {result.ok ? `Works — replied: ${result.output}` : `Failed: ${result.error}`}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {editing ? (
        <ProviderForm initial={editing === "new" ? null : editing} onSaved={async () => { setEditing(null); await refresh(); }} onCancel={() => setEditing(null)} />
      ) : (
        <Button className="self-start" onClick={() => setEditing("new")}>Add provider</Button>
      )}
      <div className="flex justify-end border-t border-line pt-4"><Button variant="secondary" onClick={onClose}>Close</Button></div>
    </Dialog>
  );
}
