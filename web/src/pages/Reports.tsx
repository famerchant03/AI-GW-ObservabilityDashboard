import { useEffect, useMemo, useState } from "react";
import { Card, DataTable, Kpi, MultiSelect, Status, Tabs, useApi } from "../components/ui";
import { exportCsv, exportPdf, exportReportPdf, exportZip } from "../export";
import { api, fmt, useFilters } from "../lib";

type Preset = { id: string; label: string; desc: string; dim: string; dim2?: string; grain?: string };
const PRESETS: Preset[] = [
  { id: "chargeback-group-month", label: "Chargeback: group x month", desc: "Cost per group per month", dim: "group", grain: "month" },
  { id: "group-model", label: "Groups x models", desc: "What each group uses", dim: "group", dim2: "model" },
  { id: "group-user", label: "Groups x users", desc: "Members of each group and their usage", dim: "group", dim2: "identity" },
  { id: "user-month", label: "Users x month", desc: "Per-user monthly usage and spend", dim: "identity", grain: "month" },
  { id: "user-model", label: "Users x models", desc: "Who uses which model", dim: "identity", dim2: "model" },
  { id: "user-alias", label: "Users x aliases", desc: "Which alias each user calls", dim: "identity", dim2: "alias" },
  { id: "alias-model", label: "Aliases x models", desc: "How aliases resolve to models", dim: "alias", dim2: "model" },
  { id: "alias-daily", label: "Aliases x day", desc: "Alias traffic and spend per day", dim: "alias", grain: "day" },
  { id: "model-daily", label: "Models x day", desc: "Model usage trend", dim: "model", grain: "day" },
  { id: "provider-month", label: "Providers x month", desc: "Spend per provider", dim: "provider", grain: "month" },
  { id: "hourly", label: "Hourly activity", desc: "Requests and spend per hour", dim: "group", grain: "hour" },
  { id: "throttling", label: "Errors by caller", desc: "Error types per identity (429s, quota)", dim: "identity", dim2: "errorType" },
];
const DIM_LABEL: Record<string, string> = { identity: "Identity", upn: "User principal name", group: "Group", model: "Model", alias: "Alias", provider: "Provider", backend: "Backend", apiKey: "API key", status: "HTTP status", statusClass: "Status class", errorType: "Error type", costSource: "Cost source", period: "Period" };
const GRAINS = [["none", "No time split"], ["hour", "Hourly"], ["day", "Daily"], ["week", "Weekly"], ["month", "Monthly"]];

const METRICS = [
  { key: "requests", label: "Requests", fmt: fmt.int, on: true },
  { key: "errors", label: "Errors", fmt: fmt.int, on: true },
  { key: "throttled", label: "429s", fmt: fmt.int, on: true },
  { key: "errorRate", label: "Error rate", fmt: fmt.pct, on: false },
  { key: "inputTokens", label: "Input tok", fmt: fmt.int, on: true },
  { key: "outputTokens", label: "Output tok", fmt: fmt.int, on: true },
  { key: "cacheReadTokens", label: "Cache read tok", fmt: fmt.int, on: false },
  { key: "totalTokens", label: "Total tok", fmt: fmt.int, on: true },
  { key: "cost", label: "Spend", fmt: (v: number) => fmt.usd(v), on: true },
  { key: "avgLatencyMs", label: "Avg ms", fmt: fmt.int, on: false },
  { key: "p95LatencyMs", label: "p95 ms", fmt: fmt.int, on: true },
  { key: "users", label: "Users", fmt: fmt.int, on: true },
];
const metricCols = (sel: Set<string>) => METRICS.filter((m) => sel.has(m.key)).map((m) => ({ key: m.key, label: m.label, align: "right" as const, fmt: m.fmt }));
const colsFor = (d: any, sel: Set<string>) => [
  ...(d.grain && d.grain !== "none" ? [{ key: "period", label: DIM_LABEL.period }] : []),
  { key: d.dim, label: DIM_LABEL[d.dim] ?? d.dim },
  ...(d.dim2 ? [{ key: d.dim2, label: DIM_LABEL[d.dim2] ?? d.dim2 }] : []),
  ...metricCols(sel),
];

const money = (v: number, r: any) => (r.unit === "USD" ? fmt.usd(v) : fmt.int(v));
const stat = (v: string) => (v === "over" ? "Over limit" : v === "near" ? "Near limit" : v === "idle" ? "Idle" : v === "active" ? "Active" : "OK");
const policyCols = (level: string) => [
  { key: "policy", label: "Policy" },
  { key: "aliases", label: "Applies to" },
  ...(level !== "policy" ? [{ key: "group", label: "Group" }] : []),
  ...(level === "identity" ? [{ key: "identity", label: "Identity" }, { key: "upn", label: "UPN" }, { key: "usedAlias", label: "Alias used" }] : []),
  ...(level !== "identity" ? [{ key: "identities", label: "Identities", align: "right" as const, fmt: fmt.int }, { key: "activeIdentities", label: "Active", align: "right" as const, fmt: fmt.int }] : []),
  ...(level === "identity" ? [{ key: "limit", label: "Limit", align: "right" as const, fmt: money }] : [{ key: "allocated", label: "Allocated", align: "right" as const, fmt: money }]),
  ...(level === "policy" ? [{ key: "overrideAllocated", label: "Override alloc.", align: "right" as const, fmt: (v: number, r: any) => (v ? money(v, r) : "-") }] : []),
  { key: "usedNow", label: "Used (now)", align: "right" as const, fmt: money },
  { key: "utilisation", label: "Utilisation", align: "right" as const, fmt: fmt.pct },
  { key: "peak", label: "Peak window", align: "right" as const, fmt: money },
  ...(level !== "identity" ? [{ key: "peakUtilisation", label: "Peak %", align: "right" as const, fmt: fmt.pct }] : []),
  { key: "spend", label: "Spend (range)", align: "right" as const, fmt: (v: number) => fmt.usd(v) },
  { key: "requests", label: "Requests", align: "right" as const, fmt: fmt.int },
  { key: "blocked", label: "Blocked", align: "right" as const, fmt: fmt.int },
  ...(level !== "identity" ? [{ key: "near", label: "Near", align: "right" as const, fmt: fmt.int }, { key: "over", label: "Over", align: "right" as const, fmt: fmt.int }] : []),
  { key: "status", label: "Status", fmt: stat },
];

function FilterSummary() {
  const { f } = useFilters();
  const parts = (["identity", "group", "model", "alias", "apiKey", "backend", "statusClass"] as const).filter((k) => f[k].length).map((k) => `${DIM_LABEL[k] ?? k}: ${f[k].length}`);
  const range = f.range === "custom" ? `${f.from || "?"} to ${f.to || "?"}` : f.range;
  return <div className="muted small" style={{ margin: "4px 0 10px" }}>Also applies the top filter bar: range <b>{range}</b>{parts.length ? ` · ${parts.join(" · ")}` : " · no other filters"}</div>;
}

function UsageReports() {
  const { f, tick, meta } = useFilters();
  const [preset, setPreset] = useState<string>(PRESETS[0].id);
  const p = PRESETS.find((x) => x.id === preset);
  const [dim, setDim] = useState(PRESETS[0].dim);
  const [dim2, setDim2] = useState(PRESETS[0].dim2 ?? "");
  const [grain, setGrain] = useState(PRESETS[0].grain ?? "none");
  const [providers, setProviders] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const [minCost, setMinCost] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set(METRICS.filter((m) => m.on).map((m) => m.key)));
  const [busy, setBusy] = useState("");
  const [idle, setIdle] = useState(true);
  const [view, setView] = useState<"table" | "matrix">("table");
  const [mkey, setMkey] = useState("cost");
  useEffect(() => { if (p) { setDim(p.dim); setDim2(p.dim2 ?? ""); setGrain(p.grain ?? "none"); setView(p.grain && !p.dim2 ? "matrix" : "table"); } }, [preset]);
  const baseExtra = { provider: providers.join(","), q, minCost, idle: idle ? "1" : "0" };
  const { data, error, loading } = useApi<any>("/api/reports", f, { dim, dim2, grain, ...baseExtra }, tick);
  const dims: string[] = data?.dimensions ?? Object.keys(DIM_LABEL).filter((k) => k !== "period");
  const title = useMemo(() => `${DIM_LABEL[dim] ?? dim}${dim2 ? " x " + (DIM_LABEL[dim2] ?? dim2) : ""}${grain !== "none" ? " x " + grain : ""}`, [dim, dim2, grain]);

  const exportAll = async () => {
    setBusy("zip");
    try {
      const files = await Promise.all(PRESETS.map(async (x) => {
        const d = await api<any>("/api/reports", f, { dim: x.dim, dim2: x.dim2 ?? "", grain: x.grain ?? "none", ...baseExtra });
        return { name: x.id, cols: colsFor(d, sel), rows: d.rows };
      }));
      await exportZip("gateway-reports", files);
    } finally { setBusy(""); }
  };

  const exportSummary = async () => {
    setBusy("pdf");
    try {
      const get = (dm: string) => api<any>("/api/reports", f, { dim: dm, dim2: "", grain: "none", ...baseExtra });
      const [g, m, i, a, pol] = await Promise.all([get("group"), get("model"), get("identity"), get("alias"), api<any>("/api/reports/policy", f, { level: "policy" })]);
      const short = new Set(["requests", "totalTokens", "cost", "errors", "throttled"]);
      const sec = (t: string, d: any, n = 25) => ({ title: t, cols: colsFor(d, short), rows: d.rows.slice(0, n) });
      exportReportPdf("executive-summary", "Executive summary", `${new Date().toLocaleString()} · ${f.range}`,
        [["Requests", fmt.int(g.totals.requests)], ["Spend", fmt.usd(g.totals.cost)], ["Tokens", fmt.compact(g.totals.tokens)], ["Errors", fmt.int(g.totals.errors)], ["429s", fmt.int(g.totals.throttled)]],
        [sec("Spend by group", g), sec("Spend by model", m), sec("Spend by alias", a), sec("Top identities", i), { title: "Policy compliance", cols: policyCols("policy"), rows: pol.rows }] as any);
    } finally { setBusy(""); }
  };

  const cols = colsFor(data ?? { dim, dim2, grain }, sel);
  const canMatrix = grain !== "none" && !dim2;
  const matrix = useMemo(() => {
    if (!data || !canMatrix) return null;
    const periods = [...new Set<string>(data.rows.map((r: any) => r.period))].sort();
    const ents = new Map<string, Record<string, number>>();
    for (const r of data.rows) {
      const e = ents.get(r[dim]) ?? {};
      e[r.period] = (e[r.period] ?? 0) + Number(r[mkey] ?? 0);
      ents.set(r[dim], e);
    }
    const rows = [...ents.entries()].map(([k, v]) => ({ k, v, total: Object.values(v).reduce((a, b) => a + b, 0) })).sort((a, b) => b.total - a.total || a.k.localeCompare(b.k));
    const colTotals = periods.map((pd) => rows.reduce((a, r) => a + (r.v[pd] ?? 0), 0));
    const max = Math.max(0, ...rows.flatMap((r) => Object.values(r.v)));
    return { periods, rows, colTotals, max };
  }, [data, dim, mkey, canMatrix]);
  const mfmt = METRICS.find((m) => m.key === mkey)?.fmt ?? fmt.int;
  const matrixCols = matrix ? [{ key: "k", label: DIM_LABEL[dim] ?? dim }, ...matrix.periods.map((pd) => ({ key: pd, label: pd.replace("T", " ") })), { key: "total", label: "Total" }] : [];
  const matrixRows = matrix ? matrix.rows.map((r) => ({ k: r.k, ...r.v, total: r.total })) : [];
  return (
    <>
      <div className="preset-grid">
        {PRESETS.map((x) => (
          <button key={x.id} className={`preset ${preset === x.id ? "on" : ""}`} onClick={() => setPreset(x.id)}>
            <b>{x.label}</b><span className="muted small">{x.desc}</span>
          </button>
        ))}
      </div>
      <Card title="Report builder" sub="pick what to group by, the time split, extra filters and the columns you want">
        <div className="toolbar">
          <label className="small muted">Group by</label>
          <select value={dim} onChange={(e) => { setDim(e.target.value); setPreset(""); }}>{dims.map((d) => <option key={d} value={d}>{DIM_LABEL[d] ?? d}</option>)}</select>
          <label className="small muted">then by</label>
          <select value={dim2} onChange={(e) => { setDim2(e.target.value); setPreset(""); }}><option value="">none</option>{dims.filter((d) => d !== dim).map((d) => <option key={d} value={d}>{DIM_LABEL[d] ?? d}</option>)}</select>
          <label className="small muted">Time</label>
          <select value={grain} onChange={(e) => { setGrain(e.target.value); setPreset(""); }}>{GRAINS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </div>
        <div className="toolbar">
          <MultiSelect label="Provider" options={(meta?.providers ?? []).map((x) => ({ value: x, label: x }))} value={providers} onChange={setProviders} />
          <input placeholder="Search user, group, alias, model..." value={q} onChange={(e) => setQ(e.target.value)} style={{ minWidth: 260 }} />
          <label className="small muted">Min spend $</label>
          <input type="number" min="0" step="0.01" value={minCost} onChange={(e) => setMinCost(e.target.value)} style={{ width: 90 }} />
          {(providers.length > 0 || q || minCost) && <button className="btn" onClick={() => { setProviders([]); setQ(""); setMinCost(""); }}>Clear report filters</button>}
          {["group", "identity", "upn"].includes(dim) && !dim2 && (
            <label className="small" style={{ display: "inline-flex", gap: 4, alignItems: "center" }} title="List every configured group / user from Entra and gateway history, even with zero usage">
              <input type="checkbox" checked={idle} onChange={(e) => setIdle(e.target.checked)} />Include idle groups / users
            </label>
          )}
        </div>
        <details>
          <summary className="small muted" style={{ cursor: "pointer" }}>Columns ({sel.size} of {METRICS.length})</summary>
          <div className="toolbar" style={{ flexWrap: "wrap" }}>
            {METRICS.map((m) => (
              <label key={m.key} className="small" style={{ display: "inline-flex", gap: 4, alignItems: "center", marginRight: 12 }}>
                <input type="checkbox" checked={sel.has(m.key)} onChange={() => setSel((s) => { const n = new Set(s); if (n.has(m.key)) n.delete(m.key); else n.add(m.key); return n; })} />{m.label}
              </label>
            ))}
          </div>
        </details>
        <FilterSummary />
        <div className="toolbar">
          <div className="grow" />
          <button className="btn" disabled={!!busy} onClick={exportSummary}>{busy === "pdf" ? "Building..." : "Executive summary (PDF)"}</button>
          <button className="btn primary" disabled={!!busy} onClick={exportAll}>{busy === "zip" ? "Building..." : "Export all reports (ZIP of CSVs)"}</button>
        </div>
      </Card>
      <Status loading={loading} error={error} />
      {data && (
        <>
          <div className="kpis">
            <Kpi icon="📨" label="Requests" value={fmt.int(data.totals.requests)} />
            <Kpi icon="💲" label="Spend" value={fmt.usd(data.totals.cost)} />
            <Kpi label="Tokens" value={fmt.compact(data.totals.tokens)} />
            <Kpi label="Errors / 429s" value={`${fmt.int(data.totals.errors)} / ${fmt.int(data.totals.throttled)}`} />
            <Kpi label="Rows" value={fmt.int(data.rows.length)} sub={title} />
          </div>
          {canMatrix && matrix && (
            <div className="toolbar">
              <Tabs value={view} onChange={setView} items={[["matrix", "Matrix (rows x time)"], ["table", "Flat table"]]} />
              {view === "matrix" && (<>
                <label className="small muted">Show</label>
                <select value={mkey} onChange={(e) => setMkey(e.target.value)}>{METRICS.filter((m) => !["avgLatencyMs", "p95LatencyMs", "errorRate"].includes(m.key)).map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</select>
              </>)}
            </div>
          )}
          {view === "matrix" && matrix ? (
            <Card title={`${title} · ${METRICS.find((m) => m.key === mkey)?.label}`} sub="one row per group / user, one column per period; shaded by intensity"
              actions={<>
                <button className="btn" onClick={() => exportCsv(`matrix-${dim}-${grain}`, matrixCols as any, [...matrixRows, { k: "Total", ...Object.fromEntries(matrix.periods.map((pd, i) => [pd, matrix.colTotals[i]])), total: matrix.colTotals.reduce((a, b) => a + b, 0) }])}>CSV</button>
              </>}>
              <div style={{ overflow: "auto", maxHeight: 560 }}>
                <table className="tbl">
                  <thead><tr><th style={{ position: "sticky", left: 0, background: "var(--panel, #fff)" }}>{DIM_LABEL[dim] ?? dim}</th>{matrix.periods.map((pd) => <th key={pd} className="num" style={{ whiteSpace: "nowrap" }}>{pd.replace("T", " ")}</th>)}<th className="num">Total</th></tr></thead>
                  <tbody>
                    {matrix.rows.map((r) => (
                      <tr key={r.k}>
                        <td style={{ position: "sticky", left: 0, background: "var(--panel, #fff)", whiteSpace: "nowrap" }}><b>{r.k}</b></td>
                        {matrix.periods.map((pd) => {
                          const v = r.v[pd] ?? 0;
                          return <td key={pd} className="num" style={{ background: v && matrix.max ? `rgba(31,111,235,${0.08 + 0.4 * (v / matrix.max)})` : undefined, color: v ? undefined : "var(--muted, #999)" }}>{v ? mfmt(v) : "·"}</td>;
                        })}
                        <td className="num"><b>{mfmt(r.total)}</b></td>
                      </tr>
                    ))}
                    <tr><td style={{ position: "sticky", left: 0, background: "var(--panel, #fff)" }}><b>Total</b></td>{matrix.colTotals.map((v, i) => <td key={i} className="num"><b>{v ? mfmt(v) : "·"}</b></td>)}<td className="num"><b>{mfmt(matrix.colTotals.reduce((a, b) => a + b, 0))}</b></td></tr>
                  </tbody>
                </table>
              </div>
            </Card>
          ) : (
          <DataTable name={`report-${dim}${dim2 ? "-" + dim2 : ""}-${grain}`} title={title} subtitle="respects the filters above · every column is exportable"
            cols={cols} rows={data.rows} pageSize={25}
            actions={<>
              <button className="btn" onClick={() => exportCsv(`report-${dim}`, cols, data.rows)}>CSV</button>
              <button className="btn" onClick={() => exportPdf(`report-${dim}`, `Report: ${title}`, `${new Date().toLocaleString()} · ${f.range}`, cols, data.rows)}>PDF</button>
            </>} />
          )}
        </>
      )}
    </>
  );
}

function PolicyReports() {
  const { f, tick } = useFilters();
  const [level, setLevel] = useState("policy");
  const [type, setType] = useState("");
  const [pols, setPols] = useState<string[]>([]);
  const [status, setStatus] = useState<string[]>([]);
  const { data, error, loading } = useApi<any>("/api/reports/policy", f, { level, type, policy: pols.join(","), status: status.join(",") }, tick);
  const cols = policyCols(level);
  const t = data?.totals;
  return (
    <>
      <Card title="Policy compliance report" sub="allocation vs usage per policy, group or identity. Allocation counts each identity once, however many aliases it uses.">
        <div className="toolbar">
          <label className="small muted">Level</label>
          <select value={level} onChange={(e) => setLevel(e.target.value)}>
            <option value="policy">By policy</option><option value="group">Policy x group</option><option value="identity">Policy x identity</option>
          </select>
          <label className="small muted">Type</label>
          <select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">All</option><option value="costLimit">Cost limits</option><option value="tokenLimit">Token limits</option><option value="requestRateLimit">Rate limits</option>
          </select>
          <MultiSelect label="Policy" options={(data?.policies ?? []).map((p: any) => ({ value: p.key, label: p.label }))} value={pols} onChange={setPols} />
          <MultiSelect label="Status" options={[["ok", "OK"], ["near", "Near limit"], ["over", "Over limit"], ["active", "Active"], ["idle", "Idle"]].map(([value, label]) => ({ value, label }))} value={status} onChange={setStatus} />
          {(type || pols.length > 0 || status.length > 0) && <button className="btn" onClick={() => { setType(""); setPols([]); setStatus([]); }}>Clear</button>}
        </div>
        <FilterSummary />
      </Card>
      <Status loading={loading} error={error} />
      {t && (
        <>
          <div className="kpis">
            <Kpi label="Rows" value={fmt.int(t.rows)} />
            <Kpi icon="💲" label="Spend (range)" value={fmt.usd(t.spend)} />
            <Kpi label="Requests" value={fmt.int(t.requests)} />
            <Kpi label="Blocked by policy" value={fmt.int(t.blocked)} tone={t.blocked ? "warn" : undefined} />
            <Kpi label="Near / over" value={`${t.near} / ${t.over}`} tone={t.over ? "bad" : t.near ? "warn" : undefined} />
          </div>
          <DataTable name={`policy-report-${level}`} title={`Policy compliance (${level})`} subtitle="used (now) is the current gateway window; peak is the worst single window in the range"
            cols={cols} rows={data.rows} pageSize={25}
            actions={<>
              <button className="btn" onClick={() => exportCsv(`policy-report-${level}`, cols, data.rows)}>CSV</button>
              <button className="btn" onClick={() => exportPdf(`policy-report-${level}`, `Policy compliance (${level})`, `${new Date().toLocaleString()} · ${f.range}`, cols, data.rows)}>PDF</button>
            </>} />
        </>
      )}
    </>
  );
}

const MONEY_KEYS = new Set(["limit", "used", "remaining", "peak"]);
function StandardReports() {
  const { f, tick } = useFilters();
  const [type, setType] = useState("chargeback");
  const [top, setTop] = useState(25);
  const { data, error, loading } = useApi<any>("/api/reports/standard", f, { type, top: String(top) }, tick);
  const cell = (c: any) => (v: any, r: any) => {
    if (v === "" || v == null) return "";
    if (c.kind === "usd") return fmt.usd(v);
    if (c.kind === "pct") return fmt.pct(v);
    if (c.kind === "int") return fmt.int(v);
    if (r?.unit && MONEY_KEYS.has(c.key)) return r.unit === "USD" ? fmt.usd(v) : fmt.int(v);
    return String(v);
  };
  const cols = (data?.cols ?? []).map((c: any) => ({ key: c.key, label: c.label, align: c.kind || MONEY_KEYS.has(c.key) ? ("right" as const) : undefined, fmt: cell(c) }));
  const catalog: any[] = data?.catalog ?? [];
  return (
    <>
      <Card title="Standard reports" sub="Ready-made admin reports. Filters in the top bar (range, group, identity, model, alias) apply. API keys and anonymous callers are shown as one separate line, never as users.">
        <div className="toolbar" style={{ flexWrap: "wrap" }}>
          {(catalog.length ? catalog : [{ id: type, title: type, desc: "" }]).map((c) => (
            <button key={c.id} className={"btn" + (c.id === type ? " primary" : "")} title={c.desc} onClick={() => setType(c.id)}>{c.title}</button>
          ))}
          {type === "top" && <><label className="small muted">Show top</label><select value={top} onChange={(e) => setTop(Number(e.target.value))}>{[10, 25, 50, 100, 500].map((n) => <option key={n} value={n}>{n}</option>)}</select></>}
        </div>
        <FilterSummary />
      </Card>
      <Status loading={loading} error={error} />
      {data && (
        <>
          <div className="kpis">{data.kpis.map((k: any) => <Kpi key={k.label} label={k.label} value={k.kind === "usd" ? fmt.usd(k.value) : fmt.int(k.value)} />)}</div>
          <DataTable name={`report-${type}`} title={data.title} subtitle={data.desc} cols={cols} rows={data.rows} pageSize={25}
            actions={<>
              <button className="btn" onClick={() => exportCsv(`report-${type}`, cols, data.rows)}>CSV</button>
              <button className="btn" onClick={() => exportPdf(`report-${type}`, data.title, `${new Date().toLocaleString()} · ${f.range}`, cols, data.rows)}>PDF</button>
            </>} />
        </>
      )}
    </>
  );
}

export default function Reports() {
  const [tab, setTab] = useState<"std" | "usage" | "policy">("std");
  return (
    <>
      <Tabs value={tab} onChange={setTab} items={[["std", "Standard reports"], ["usage", "Advanced builder"], ["policy", "Policy compliance (detail)"]]} />
      {tab === "std" ? <StandardReports /> : tab === "usage" ? <UsageReports /> : <PolicyReports />}
    </>
  );
}
