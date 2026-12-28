import { useState } from "react";
import { ProviderBadge } from "../components/Logo";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Bar, Card, DataTable, Kpi, Status } from "../components/ui";
import { api, fmt, useFilters } from "../lib";
import { MyPolicyCards, hitCols } from "./Policies";
import { COLORS, tt } from "./Overview";
import { useEffect } from "react";
import { TraceDrawer, requestCols } from "./Requests";

// Admin preview of the self-service API: GET /api/me/usage
export default function MyUsage() {
  const { f, meta, tick } = useFilters();
  const [id, setId] = useState("");
  return <UsageView f={f} tick={tick} id={id} setId={setId} meta={meta} />;
}

// self = signed-in user viewing their own data (identity comes from the token, no selector).
export function UsageView({ f, tick, id, setId, meta, self }: { f: any; tick: number; id?: string; setId?: (v: string) => void; meta?: any; self?: boolean }) {
  const [trace, setTrace] = useState<string | null>(null);
  const [state, setState] = useState<{ data: any; error: string | null; loading: boolean }>({ data: null, error: null, loading: false });
  useEffect(() => {
    if (!self && !id && meta?.identities.length) setId!(meta.identities[0].value);
  }, [meta]);
  useEffect(() => {
    if (!self && !id) return;
    setState((s) => ({ ...s, loading: true, error: null }));
    api("/api/me/usage", f, {}, self ? undefined : { "x-caller-id": id! }).then(
      (data) => setState({ data, error: null, loading: false }),
      (e) => setState({ data: null, error: e.message, loading: false }),
    );
  }, [id, self, JSON.stringify(f), tick]);
  const d = state.data;
  return (
    <>
      {!self && <Card title="Self-service view (what each user sees via the API)" sub="Endpoint: GET /api/me/usage — identity comes from the caller's Entra token (oid). Here an admin previews it as any identity.">
        <div className="row">
          <label className="muted small">Preview as</label>
          <select value={id} onChange={(e) => setId?.(e.target.value)}>
            {meta?.identities.map((i: any) => <option key={i.value} value={i.value}>{i.label}</option>)}
          </select>
          {d && <code className="small">curl -H "x-caller-id: {id}" http://localhost:4000/api/me/usage?range=30d</code>}
        </div>
      </Card>}
      <Status loading={state.loading} error={state.error} />
      {d && (
        <>
          <div className="kpis">
            <Kpi icon="📨" label="My requests" value={fmt.int(d.summary.requests)} />
            <Kpi icon="💲" label="My spend" value={fmt.usd(d.summary.cost)} />
            <Kpi icon="🔤" label="My tokens" value={fmt.compact(d.summary.totalTokens)} sub={`${fmt.compact(d.summary.inTok)} in · ${fmt.compact(d.summary.outTok)} out`} />
            <Kpi icon="🚦" label="Throttled" value={fmt.int(d.summary.throttled)} tone={d.summary.throttled ? "warn" : "ok"} />
            <Kpi icon="👥" label="Groups" value={(d.groups?.length ? d.groups : [d.group]).join(", ")} />
          </div>
          <h2>My limits {d.policySource !== "gateway" && <span className="muted small">(inferred from telemetry – gateway config unavailable)</span>}</h2>
          <MyPolicyCards policies={d.policies} />
          {d.policies.some((p: any) => p.hitLog?.length) && (
            <DataTable name="my-policy-hits" title="Requests blocked by a policy" cols={hitCols(setTrace, false).filter((c) => c.key !== "name")}
              rows={d.policies.flatMap((p: any) => p.hitLog ?? [])} pageSize={8} onRowClick={(r: any) => setTrace(r.traceId)} />
          )}
          <Card title="My daily spend">
            <ResponsiveContainer width="100%" height={220}>
              <AreaChart data={d.series.map((s: any) => ({ ...s, label: new Date(s.t).toLocaleDateString() }))}>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" /><XAxis dataKey="label" fontSize={11} minTickGap={30} /><YAxis fontSize={11} tickFormatter={(v) => `$${v}`} /><Tooltip {...tt} formatter={(v: number) => fmt.usd(v)} />
                <Area dataKey="cost" stroke={COLORS[1]} fill={COLORS[1]} fillOpacity={0.25} />
              </AreaChart>
            </ResponsiveContainer>
          </Card>
          <DataTable name="my-models" title="My usage by model" cols={[
            { key: "key", label: "Model", render: (v: string) => <ProviderBadge model={v} /> }, { key: "requests", label: "Requests", align: "right", fmt: fmt.int },
            { key: "totalTokens", label: "Tokens", align: "right", fmt: fmt.int }, { key: "cost", label: "Cost", align: "right", fmt: fmt.usd }]} rows={d.byModel} />
          {d.recent && <DataTable name="my-requests" title="My recent requests" subtitle="click a row to see the conversation" cols={requestCols.filter((c) => !["identityName", "group", "backend"].includes(c.key) && (c.key !== "prompt" || d.recent.some((r: any) => r.prompt)))} rows={d.recent} pageSize={10} onRowClick={(r: any) => setTrace(r.traceId)} />}
          {trace && <TraceDrawer id={trace} self onClose={() => setTrace(null)} />}
        </>
      )}
    </>
  );
}
