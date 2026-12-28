import { useEffect, useMemo, useState } from "react";
import { Card, DataTable, Pill, Status, Tabs, useApi } from "../components/ui";
import { api, fmt, send, useFilters, useNav } from "../lib";

type Price = { input: number; output: number; cacheRead: number; cacheWrite: number };

function SaveBar({ dirty, saving, msg, onSave, onReset }: { dirty: boolean; saving: boolean; msg: { ok: boolean; text: string } | null; onSave: () => void; onReset: () => void }) {
  return (
    <div className="savebar">
      {msg && <span className={msg.ok ? "up-good" : "up-bad"}>{msg.text}</span>}
      {dirty && <Pill tone="warn">unsaved changes</Pill>}
      <div className="grow" />
      <button className="btn" disabled={!dirty} onClick={onReset}>Discard</button>
      <button className="btn primary" disabled={!dirty || saving} onClick={onSave}>{saving ? "Saving…" : "Save changes"}</button>
    </div>
  );
}

function useEditor<T>(initial: T | undefined, endpoint: string, wrap: (v: T) => unknown, after?: () => void) {
  const [draft, setDraft] = useState<T | undefined>(initial);
  const [base, setBase] = useState(JSON.stringify(initial));
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { setDraft(initial); setBase(JSON.stringify(initial)); }, [JSON.stringify(initial)]);
  const dirty = JSON.stringify(draft) !== base;
  const save = async () => {
    setSaving(true); setMsg(null);
    try {
      await send("PUT", endpoint, wrap(draft as T));
      setBase(JSON.stringify(draft)); setMsg({ ok: true, text: "Saved ✓ — applies immediately" }); after?.();
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
    setSaving(false);
  };
  return { draft: draft as T, setDraft: setDraft as (v: T) => void, dirty, saving, msg, save, reset: () => { setDraft(JSON.parse(base)); setMsg(null); } };
}

const num = (v: string) => (v === "" ? 0 : Number(v));

function PricingTab({ data, models, refresh }: { data: any; models: string[]; refresh: () => void }) {
  const init = useMemo(() => ({ default: data.pricing.default as Price, models: data.pricing.models as Record<string, Price>, currency: data.pricing.currency }), [data]);
  const ed = useEditor(init, "/api/config/pricing", (v) => v, refresh);
  const [newModel, setNewModel] = useState("");
  const missing = models.filter((m) => m !== "(none)" && !ed.draft.models[m]);
  const setP = (m: string | null, k: keyof Price, v: string) =>
    ed.setDraft(m ? { ...ed.draft, models: { ...ed.draft.models, [m]: { ...ed.draft.models[m], [k]: num(v) } } } : { ...ed.draft, default: { ...ed.draft.default, [k]: num(v) } });
  const row = (m: string | null, p: Price) => (
    <tr key={m ?? "__default"}>
      <td>{m ?? <i>Default (unlisted models)</i>}</td>
      {(["input", "output", "cacheRead", "cacheWrite"] as const).map((k) => (
        <td key={k}><input className="cell-in" type="number" step="0.01" min="0" value={p[k]} onChange={(e) => setP(m, k, e.target.value)} /></td>
      ))}
      <td>{m && <button className="btn" onClick={() => { const { [m]: _, ...rest } = ed.draft.models; ed.setDraft({ ...ed.draft, models: rest }); }}>✕</button>}</td>
    </tr>
  );
  return (
    <Card title="Model pricing" sub="USD per 1M tokens. Costs across the dashboard are recomputed from this table.">
      {missing.length > 0 && (
        <div className="banner">Seen in logs but priced by default: {missing.map((m) => (
          <button key={m} className="btn" style={{ marginLeft: 6 }} onClick={() => ed.setDraft({ ...ed.draft, models: { ...ed.draft.models, [m]: { ...ed.draft.default } } })}>+ {m}</button>
        ))}</div>
      )}
      <div className="tbl-wrap">
        <table className="tbl edit">
          <thead><tr><th>Model</th><th>Input</th><th>Output</th><th>Cache read</th><th>Cache write</th><th /></tr></thead>
          <tbody>{Object.entries(ed.draft.models).map(([m, p]) => row(m, p))}{row(null, ed.draft.default)}</tbody>
        </table>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <input className="search" style={{ width: 220 }} placeholder="Add model name (e.g. gpt-6-sol)" value={newModel} onChange={(e) => setNewModel(e.target.value)} />
        <button className="btn" disabled={!newModel.trim() || !!ed.draft.models[newModel.trim()]} onClick={() => { ed.setDraft({ ...ed.draft, models: { ...ed.draft.models, [newModel.trim()]: { ...ed.draft.default } } }); setNewModel(""); }}>+ Add model</button>
      </div>
      <SaveBar dirty={ed.dirty} saving={ed.saving} msg={ed.msg} onSave={ed.save} onReset={ed.reset} />
    </Card>
  );
}

function GroupsTab({ data, identities, refresh }: { data: any; identities: { value: string; label: string }[]; refresh: () => void }) {
  const init = useMemo(() => ({ groups: data.groups.groups as Record<string, string[]>, identities: data.groups.identities as Record<string, string> }), [data]);
  const ed = useEditor(init, "/api/config/groups", (v) => v, refresh);
  const [newGroup, setNewGroup] = useState("");
  const [q, setQ] = useState("");
  const ids = useMemo(() => {
    const m = new Map<string, string>();
    identities.forEach((i) => m.set(i.value, i.label));
    Object.entries(ed.draft.identities).forEach(([k, v]) => m.set(k, v));
    Object.values(ed.draft.groups).flat().forEach((k) => { if (!m.has(k)) m.set(k, k); });
    return [...m.entries()].map(([id, name]) => ({ id, name }));
  }, [identities, ed.draft]);
  const groupOf = (id: string) => Object.entries(ed.draft.groups).find(([, ms]) => ms.includes(id))?.[0] ?? "";
  const assign = (id: string, g: string) => {
    const groups: Record<string, string[]> = {};
    for (const [k, ms] of Object.entries(ed.draft.groups)) groups[k] = ms.filter((x) => x !== id);
    if (g) groups[g] = [...(groups[g] ?? []), id];
    ed.setDraft({ ...ed.draft, groups });
  };
  const rename = (id: string, name: string) => ed.setDraft({ ...ed.draft, identities: { ...ed.draft.identities, [id]: name } });
  const shown = ids.filter((i) => `${i.name} ${i.id}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <Card title="Manual overrides" sub="Optional. Use key:&lt;apiKeyId&gt; for API-key callers.">
      <div className="row" style={{ marginBottom: 10 }}>
        {Object.entries(ed.draft.groups).map(([g, ms]) => (
          <span key={g} className="chip-edit">{g} <span className="muted">({ms.length})</span>
            <button title="Delete group" onClick={() => { const { [g]: _, ...rest } = ed.draft.groups; ed.setDraft({ ...ed.draft, groups: rest }); }}>✕</button></span>
        ))}
        <input className="search" placeholder="New group name" value={newGroup} onChange={(e) => setNewGroup(e.target.value)} />
        <button className="btn" disabled={!newGroup.trim() || newGroup.trim() in ed.draft.groups} onClick={() => { ed.setDraft({ ...ed.draft, groups: { ...ed.draft.groups, [newGroup.trim()]: [] } }); setNewGroup(""); }}>+ Add group</button>
      </div>
      <input className="search" style={{ width: 260, marginBottom: 8 }} placeholder="Filter identities…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="tbl-wrap">
        <table className="tbl edit">
          <thead><tr><th>Identity (oid / key)</th><th>Display name</th><th>Group</th></tr></thead>
          <tbody>
            {shown.map((i) => (
              <tr key={i.id}>
                <td><code>{i.id}</code></td>
                <td><input className="cell-in wide" value={i.name === i.id ? "" : i.name} placeholder="(unnamed)" onChange={(e) => rename(i.id, e.target.value || i.id)} /></td>
                <td>
                  <select value={groupOf(i.id)} onChange={(e) => assign(i.id, e.target.value)}>
                    <option value="">Ungrouped</option>
                    {Object.keys(ed.draft.groups).map((g) => <option key={g}>{g}</option>)}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <SaveBar dirty={ed.dirty} saving={ed.saving} msg={ed.msg} onSave={ed.save} onReset={ed.reset} />
    </Card>
  );
}

const Row = ({ ok, label, detail }: { ok: boolean; label: string; detail: string }) => (
  <div className="sys-row"><Pill tone={ok ? "ok" : "bad"}>{ok ? "OK" : "Problem"}</Pill><b>{label}</b><span className="muted small">{detail}</span></div>
);

function GatewayTab() {
  const [rev, setRev] = useState(0);
  const { data, error, loading } = useApi<any>(rev ? "/api/gateway?refresh=1" : "/api/gateway", undefined, {}, rev);
  if (!data) return <Status loading={loading} error={error} />;
  return (
    <>
      <div className={`banner ${data.source === "gateway" ? "ok" : "warn"}`}>
        {data.source === "gateway" ? <>Read live from <code>{data.resourceId}</code> · fetched {new Date(data.fetchedAt).toLocaleTimeString()}</>
          : <>Gateway configuration could not be read ({data.error || "unknown"}). Grant the app <b>Reader</b> on the AI gateway, or set <code>AIGW_RESOURCE_ID</code>.</>}
        <button className="btn" style={{ marginLeft: 12 }} onClick={() => setRev((x) => x + 1)}>⟳ Re-read</button>
      </div>
      <p className="muted small">Read-only: limits and budgets are managed in the AI gateway itself. This dashboard measures usage against them.</p>
      <DataTable name="gw-policies" title="Policies (cost / token / rate limits)" cols={[
        { key: "type", label: "Type" }, { key: "limit", label: "Limit", fmt: (v: number, r: any) => `${v} ${r.unit} / ${r.period}` },
        { key: "counterKey", label: "Counter key", fmt: (v: string[]) => v.join(", ") },
        { key: "targets", label: "Applies to", fmt: (v: any[]) => v.map((t) => `${t.kind}:${t.name}`).join(", ") }, { key: "id", label: "Policy id" }]} rows={data.policies} pageSize={10} />
      <DataTable name="gw-aliases" title="Model aliases" cols={[
        { key: "aliasName", label: "Alias" }, { key: "models", label: "Backing models", fmt: (v: string[]) => v.join(", ") },
        { key: "selectionOrder", label: "Selection order", fmt: (v: string[]) => v.join(" → ") }, { key: "policies", label: "Policies", align: "right", fmt: fmt.int }]} rows={data.aliases} pageSize={10} />
      <DataTable name="gw-models" title="Models" cols={[
        { key: "name", label: "Name" }, { key: "displayName", label: "Display" }, { key: "providerKind", label: "Provider" }, { key: "policies", label: "Policies", align: "right", fmt: fmt.int }]} rows={data.models} pageSize={10} />
      <DataTable name="gw-keys" title="API keys" cols={[{ key: "name", label: "Key" }, { key: "displayName", label: "Name" }, { key: "state", label: "State" }, { key: "expires", label: "Expires" }]} rows={data.apiKeys} pageSize={10} />
    </>
  );
}

function AccessTab() {
  const { data, error, loading } = useApi<any>("/api/system", undefined, {}, 0);
  if (!data) return <Status loading={loading} error={error} />;
  const a = data.auth;
  return (
    <>
      <Card title="Sign-in and roles" sub="Entra ID app roles decide what each person sees." noExport>
        <Row ok={a.required} label={a.required ? "Entra sign-in enforced" : "Sign-in OFF (local dev)"} detail={a.required ? `client ${a.clientId}` : "Set AUTH_REQUIRED=true and ENTRA_CLIENT_ID before exposing this app."} />
        <table className="tbl"><thead><tr><th>Level</th><th>Entra app role</th><th>Sees</th><th>Assigned via</th></tr></thead><tbody>
          <tr><td><Pill tone="bad">Admin</Pill></td><td><code>{a.adminRole}</code></td><td>Everything incl. prompts &amp; conversations, settings</td><td>{a.adminOids} users · {a.adminGroups} groups in env</td></tr>
          <tr><td><Pill tone="info">Reader</Pill></td><td><code>{a.readerRole}</code></td><td>Whole dashboard, no prompt text</td><td>{a.readerOids} users · {a.readerGroups} groups in env</td></tr>
          <tr><td><Pill tone="muted">User</Pill></td><td>(any signed-in user)</td><td>Only their own usage, limits{data.prompts.usersCanSeeOwn ? " and own prompts" : ""}</td><td>Enterprise app assignment</td></tr>
        </tbody></table>
        <p className="muted small">Assign roles in Entra: Enterprise applications → your app → Users and groups → Add assignment. Users with no role see only their own usage.</p>
      </Card>
      <Card title="Prompt visibility" noExport>
        <Row ok={data.prompts.enabled} label={data.prompts.enabled ? "Admins can read prompts" : "Prompts hidden for everyone"} detail="PROMPTS_ENABLED" />
        <Row ok={data.prompts.usersCanSeeOwn} label={data.prompts.usersCanSeeOwn ? "Users can read their own prompts" : "Users cannot read prompts"} detail="USERS_CAN_SEE_OWN_PROMPTS" />
      </Card>
    </>
  );
}

function SourcesTab() {
  const [rev, setRev] = useState(0);
  const { data, error, loading } = useApi<any>("/api/system", undefined, {}, rev);
  if (!data) return <Status loading={loading} error={error} />;
  const s = data.sources;
  return (
    <Card title="Data sources" sub={data.mock ? "⚠ SYNTHETIC mock data" : "Live connections used by the dashboard"} noExport actions={<button className="btn" onClick={() => setRev((x) => x + 1)}>⟳ Re-check</button>}>
      <Row ok={s.logAnalytics.ok} label="Log Analytics (traces, prompts, usage)" detail={`${s.logAnalytics.detail} · workspace ${data.workspace}`} />
      <Row ok={s.arm.ok} label="Azure Resource Manager (gateway policies &amp; config)" detail={s.arm.detail} />
      <Row ok={s.graph.ok} label="Microsoft Graph (names &amp; Entra groups)" detail={s.graph.detail} />
      <div className="muted small" style={{ marginTop: 8 }}>
        Entra group filter: {data.entraGroupFilter.ids || data.entraGroupFilter.prefix ? `${data.entraGroupFilter.ids} ids, prefix "${data.entraGroupFilter.prefix}"` : "all security groups count (set ENTRA_GROUP_IDS or ENTRA_GROUP_PREFIX to limit)"} · tenant <code>{data.tenantId}</code>
      </div>
    </Card>
  );
}

function LocalAdminTab() {
  const [data, setData] = useState<any>(null);
  const refresh = () => api("/api/settings/local-admin").then(setData).catch(() => {});
  useEffect(() => { refresh(); }, []);
  const [enabled, setEnabled] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { if (data) { setEnabled(data.enabled); setUsername(data.username); } }, [JSON.stringify(data)]);
  const save = async () => {
    setMsg(null);
    try {
      await send("PUT", "/api/settings/local-admin", { enabled, username, password });
      setPassword(""); setMsg({ ok: true, text: "Saved ✓" }); refresh?.();
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  };
  return (
    <Card title="Local admin account" sub="Break-glass login that works without Entra. Stored in a file on the server, no database.">
      <div style={{ display: "grid", gap: 10, maxWidth: 420 }}>
        <label><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Enable local admin sign-in</label>
        <input placeholder="Username" value={username} onChange={(e) => setUsername(e.target.value)} />
        <input type="password" autoComplete="new-password" placeholder={data?.passwordSet ? "New password (leave blank to keep current)" : "Password (min 12 characters)"} value={password} onChange={(e) => setPassword(e.target.value)} />
        <div><button className="btn primary" onClick={save}>Save</button> {msg && <span className={msg.ok ? "up-good" : "up-bad"}>{msg.text}</span>}</div>
        <p className="muted small">The local admin has full admin access. Changing the password or disabling the account signs out all local sessions. Sessions last {data?.sessionHours ?? 8}h. Stored at <code>{data?.storedAt}</code>{data?.updatedAt ? ` · last changed ${new Date(data.updatedAt).toLocaleString()} by ${data.updatedBy}` : ""}.</p>
      </div>
    </Card>
  );
}

export default function Settings() {
  const { meta } = useFilters();
  const nav = useNav();
  const [rev, setRev] = useState(0);
  const [tab, setTab] = useState<"gateway" | "access" | "sources" | "pricing" | "overrides" | "local">("gateway");
  const { data, error, loading } = useApi<any>("/api/config", undefined, {}, rev);
  if (!data) return <Status loading={loading} error={error} />;
  const refresh = () => { setRev((x) => x + 1); nav.refreshMeta(); };
  return (
    <>
      <div className="toolbar">
        <Tabs value={tab} onChange={setTab} items={[["gateway", "🛡 Gateway config"], ["access", "🔐 Access & roles"], ["sources", "🔌 Data sources"], ["pricing", "🏷 Cost fallback prices"], ["overrides", "👥 Group overrides"], ["local", "🔑 Local admin"]]} />
      </div>
      {tab === "local" && <LocalAdminTab />}
      {tab === "gateway" && <GatewayTab />}
      {tab === "access" && <AccessTab />}
      {tab === "sources" && <SourcesTab />}
      {tab === "pricing" && <><p className="muted small">Used only if <code>COST_FALLBACK=estimate</code> is set; by default cost is the amount the gateway reports from the Microsoft catalogue. Written to <code>server/config/pricing.json</code>.</p><PricingTab data={data} models={meta?.models ?? []} refresh={refresh} /></>}
      {tab === "overrides" && <><p className="muted small">Groups come from Entra ID automatically. Use this only for API-key callers or to override a name/group. Written to <code>server/config/groups.json</code>.</p><GroupsTab data={data} identities={meta?.identities ?? []} refresh={refresh} /></>}
    </>
  );
}