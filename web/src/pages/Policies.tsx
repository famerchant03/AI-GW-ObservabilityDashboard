import { useState } from "react";
import { Bar as RBar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Bar, Card, DataTable, Kpi, Pill, Status, useApi } from "../components/ui";
import { fmt, useFilters } from "../lib";
import { COLORS, tt } from "./Overview";

export const val = (unit: string, v: number) => (unit === "USD" ? fmt.usd(v) : fmt.int(v));
export const limitText = (p: { limit: number; unit: string; period: string }) => `${val(p.unit, p.limit)}${p.unit === "USD" ? "" : " " + p.unit} / ${p.period}`;
const typeLabel = (t: string) => (t === "costLimit" ? "Cost limit" : t === "tokenLimit" ? "Token limit" : t === "requestRateLimit" ? "Rate limit" : t);
const tone = (pct: number) => (pct >= 1 ? "bad" : pct >= 0.8 ? "warn" : "ok");

export const hitCols = (onTrace?: (id: string) => void, showPrompt = true) => [
  { key: "ts", label: "Time", fmt: fmt.dt },
  { key: "policyType", label: "Policy", render: (v: string) => <Pill tone="bad">{typeLabel(v)}</Pill> },
  { key: "errorType", label: "Error" },
  { key: "name", label: "Identity" },
  { key: "group", label: "Group" },
  { key: "alias", label: "Alias" },
  { key: "limit", label: "Limit", fmt: (_: any, r: any) => limitText(r) },
  ...(showPrompt ? [{ key: "prompt", label: "Prompt", render: (v: string) => <span className="clip" title={v}>{v}</span> }] : []),
  { key: "traceId", label: "Trace", render: (v: string) => (onTrace ? <a className="link" onClick={(e) => { e.stopPropagation(); onTrace(v); }}>{v.slice(0, 10)}…</a> : v.slice(0, 10) + "…") },
];

// Cards for the policies that apply to one caller (own usage vs the gateway's limits).
export function MyPolicyCards({ policies }: { policies: any[] }) {
  if (!policies.length) return <div className="banner">No gateway policies applied to your usage in this window.</div>;
  return (
    <div className="grid3">
      {policies.map((p) => {
        const m = p.mine, pct = m?.pct ?? 0;
        return (
          <Card key={p.key} title={typeLabel(p.type)} sub={`${limitText(p)} · ${p.targets.map((t: any) => t.name).join(", ")}`} noExport
            actions={<Pill tone={tone(pct)}>{pct >= 1 ? "limit reached" : pct >= 0.8 ? "near limit" : "ok"}</Pill>}>
            <div className="budget-top"><div className="big">{val(p.unit, m?.used ?? 0)}</div><div className="muted">of {val(p.unit, p.limit)} ({fmt.pct(pct)})</div></div>
            <Bar pct={pct} />
            <div className="budget-meta"><span>Window resets <b>{new Date(p.windowEnd).toLocaleString()}</b></span><span>Blocked <b className={p.hits ? "bad-text" : ""}>{p.hits}</b></span></div>
          </Card>
        );
      })}
    </div>
  );
}

export default function Policies({ onTrace }: { onTrace?: (id: string) => void }) {
  const { f, tick } = useFilters();
  const { data, error, loading } = useApi<any>("/api/policies", f, {}, tick);
  const [selKey, setSelKey] = useState<string | null>(null);
  const [type, setType] = useState("");
  if (!data) return <Status loading={loading} error={error} />;

  const sel = data.policies.find((p: any) => p.key === selKey) ?? null;
  const shown = data.policies.filter((p: any) => !type || p.type === type);
  const near = data.policies.reduce((a: number, p: any) => a + p.usersNearLimit, 0);
  const hits = data.hitLog.length;
  const types = [...new Set(data.policies.map((p: any) => p.type))] as string[];

  const cols = [
    { key: "type", label: "Policy", render: (v: string) => <Pill tone="info">{typeLabel(v)}</Pill> },
    { key: "targets", label: "Applies to", fmt: (v: any[]) => v.map((t) => t.name).join(", "), render: (v: any[]) => <span className="clip" title={v.map((t) => t.name).join(", ")}>{v.map((t) => t.name).join(", ")}</span> },
    { key: "limit", label: "Limit", fmt: (_: any, r: any) => limitText(r) },
    { key: "counterKey", label: "Counter key" },
    { key: "totalUsed", label: "Used (this window)", align: "right" as const, fmt: (v: number, r: any) => val(r.unit, v) },
    { key: "evaluations", label: "Evaluations", align: "right" as const, fmt: fmt.int },
    { key: "hits", label: "Blocked", align: "right" as const, fmt: fmt.int, render: (v: number) => (v ? <b className="bad-text">{v}</b> : "0") },
    { key: "hitRate", label: "Block rate", align: "right" as const, fmt: fmt.pct },
    { key: "peakPct", label: "Peak utilisation", align: "right" as const, fmt: fmt.pct, render: (v: number) => <div className="inline-bar"><Bar pct={v} /><span>{fmt.pct(v)}</span></div> },
    { key: "usersNearLimit", label: "Users ≥80%", align: "right" as const, fmt: fmt.int },
  ];
  const userCols = (unit: string) => [
    { key: "name", label: "Identity" }, { key: "group", label: "Group" },
    { key: "requests", label: "Requests", align: "right" as const, fmt: fmt.int },
    { key: "used", label: "Used", align: "right" as const, fmt: (v: number) => val(unit, v) },
    { key: "limit", label: "Limit", align: "right" as const, fmt: (v: number) => val(unit, v) },
    { key: "pct", label: "Utilisation", align: "right" as const, fmt: fmt.pct, render: (v: number) => <div className="inline-bar"><Bar pct={v} /><span>{fmt.pct(v)}</span></div> },
  ];

  return (
    <>
      <Status loading={loading} error={error} />
      <div className={`banner ${data.source === "gateway" ? "ok" : "warn"}`}>
        {data.source === "gateway"
          ? <>Policies are read live from the AI gateway configuration <code>{data.resourceId.split("/").slice(-1)[0]}</code> (aliases and models). Usage is the current calendar-aligned (UTC) window of each policy.</>
          : <>⚠ Gateway configuration unavailable ({data.error || "no access"}). Showing policies inferred from telemetry. Grant the app <b>Reader</b> on the AI gateway resource to read the real config.</>}
      </div>
      <div className="kpis">
        <Kpi icon="🛡" label="Policies in force" value={fmt.int(data.policies.length)} sub={`${types.length} types`} />
        <Kpi icon="⛔" label="Policy hits (blocked)" value={fmt.int(hits)} tone={hits ? "bad" : "ok"} sub="in selected range" />
        <Kpi icon="⚠" label="Callers ≥80% of a limit" value={fmt.int(near)} tone={near ? "warn" : "ok"} sub="current window" />
        <Kpi icon="🚫" label="Callers over a limit" value={fmt.int(data.policies.reduce((a: number, p: any) => a + p.usersOver, 0))} tone="bad" />
      </div>
      <div className="grid2">
        <Card title="Policy hits over time">
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={data.hitsOverTime}><CartesianGrid stroke="var(--border)" strokeDasharray="3 3" /><XAxis dataKey="key" fontSize={10} tickFormatter={(v) => v.slice(5, 13)} minTickGap={24} /><YAxis fontSize={11} allowDecimals={false} /><Tooltip {...tt} /><RBar dataKey="count" fill={COLORS[4] ?? "#ef4444"} /></BarChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Who is hitting limits">
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={data.hitsByIdentity.slice(0, 8)} layout="vertical" margin={{ left: 60 }}><CartesianGrid stroke="var(--border)" strokeDasharray="3 3" /><XAxis type="number" fontSize={11} allowDecimals={false} /><YAxis type="category" dataKey="key" fontSize={11} width={110} /><Tooltip {...tt} /><RBar dataKey="count" fill={COLORS[1]} /></BarChart>
          </ResponsiveContainer>
        </Card>
      </div>

      <div className="toolbar">
        <h2>Gateway policies</h2>
        <select value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">All types</option>
          {types.map((t) => <option key={t} value={t}>{typeLabel(t)}</option>)}
        </select>
      </div>
      <DataTable name="policies" title="Policy enforcement" subtitle="click a row for per-caller utilisation and hits" cols={cols} rows={shown} onRowClick={(r: any) => setSelKey(r.key)} pageSize={12} />
      {sel && (
        <>
          <DataTable name={`policy-${sel.type}`} title={`${typeLabel(sel.type)} ${limitText(sel)} – utilisation per caller`}
            subtitle={`window ${new Date(sel.windowStart).toLocaleString()} → ${new Date(sel.windowEnd).toLocaleString()}`}
            cols={userCols(sel.unit)} rows={sel.users} actions={<button className="btn" onClick={() => setSelKey(null)}>✕ Close</button>} />
          {sel.topBlocked.length > 0 && <Card title="Most blocked callers" noExport><div className="chips">{sel.topBlocked.map((b: any) => <Pill key={b.name} tone="bad">{b.name}: {b.count}</Pill>)}</div></Card>}
        </>
      )}
      <h2>Policy hit log</h2>
      <DataTable name="policy-hits" title="Every blocked request" subtitle="click a row to open the trace" cols={hitCols(onTrace)} rows={data.hitLog} pageSize={15}
        onRowClick={(r: any) => onTrace?.(r.traceId)} />
    </>
  );
}
