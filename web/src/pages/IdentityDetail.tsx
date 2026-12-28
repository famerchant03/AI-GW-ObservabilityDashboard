import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Bar as ProgressBar, Card, DataTable, Kpi, Pill, Status, useApi } from "../components/ui";
import { fmt, useFilters } from "../lib";
import { MyPolicyCards } from "./Policies";
import { COLORS, tt } from "./Overview";
import { requestCols } from "./Requests";

const delta = (cur: number, prev: number) => (prev ? (cur - prev) / prev : null);
const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default function IdentityDetail({ id, onBack, onTrace }: { id: string; onBack: () => void; onTrace: (t: string) => void }) {
  const { f, tick } = useFilters();
  const { data: d, error, loading } = useApi<any>(`/api/identity/${encodeURIComponent(id)}`, f, {}, tick);
  if (!d) return <><button className="btn" onClick={onBack}>← Back</button><Status loading={loading} error={error} /></>;
  const k = d.summary, p = d.previous;
  const series = d.series.map((s: any) => ({ ...s, label: new Date(s.t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit" }) }));
  const heatMax = Math.max(1, ...d.heatmap.flat());
  const costPerReq = k.requests ? k.cost / k.requests : 0;

  return (
    <>
      <div className="toolbar">
        <div className="row">
          <button className="btn" onClick={onBack}>← Back</button>
          <div>
            <div className="big">{d.name}</div>
            <div className="muted small">{d.identity} · group <Pill tone="info">{d.group}</Pill></div>
          </div>
        </div>
      </div>
      <Status loading={loading} error={error} />
      <div className="kpis">
        <Kpi icon="📨" label="Requests" value={fmt.compact(k.requests)} delta={delta(k.requests, p.requests)} sub="vs prev period" />
        <Kpi icon="💲" label="Spend" value={fmt.usd(k.cost)} delta={delta(k.cost, p.cost)} goodWhenUp={false} sub={`${fmt.usd(costPerReq)}/req`} spark={series.map((s: any) => s.cost)} />
        <Kpi icon="🔤" label="Tokens" value={fmt.compact(k.totalTokens)} delta={delta(k.totalTokens, p.totalTokens)} sub={`${fmt.compact(k.inTok)} in · ${fmt.compact(k.outTok)} out`} />
        <Kpi icon="🚨" label="Error rate" value={fmt.pct(k.errorRate)} tone={k.errorRate > 0.05 ? "bad" : k.errorRate > 0.01 ? "warn" : "ok"} sub={`${k.errors} errors`} />
        <Kpi icon="⏱" label="Throttled" value={fmt.int(k.throttled)} tone={k.throttled ? "warn" : "ok"} sub={fmt.pct(k.throttleRate)} />
        <Kpi icon="⚡" label="p95 latency" value={fmt.ms(k.p95)} sub={`p50 ${fmt.ms(k.p50)}`} />
        <Kpi icon="🗄" label="Cache hit" value={fmt.pct(k.cacheHitRatio)} sub={`${fmt.compact(k.cacheRead)} cached`} />
      </div>

      <h2>Gateway policies applying to this identity</h2>
      <MyPolicyCards policies={d.policies} />

      <div className="grid2">
        <Card title="Activity & spend">
          <ResponsiveContainer width="100%" height={240}>
            <ComposedChart data={series}>
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" /><XAxis dataKey="label" fontSize={11} minTickGap={30} />
              <YAxis yAxisId="l" fontSize={11} /><YAxis yAxisId="r" orientation="right" fontSize={11} tickFormatter={(v) => `$${v}`} /><Tooltip {...tt} />
              <Bar yAxisId="l" dataKey="requests" fill={COLORS[0]} name="Requests" />
              <Line yAxisId="r" dataKey="cost" stroke={COLORS[1]} strokeWidth={2} dot={false} name="Cost ($)" />
            </ComposedChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Tokens over time">
          <ResponsiveContainer width="100%" height={240}>
            <AreaChart data={series}>
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" /><XAxis dataKey="label" fontSize={11} minTickGap={30} /><YAxis fontSize={11} tickFormatter={fmt.compact} /><Tooltip {...tt} />
              <Area stackId="1" dataKey="inTok" stroke={COLORS[0]} fill={COLORS[0]} fillOpacity={0.3} name="Input" />
              <Area stackId="1" dataKey="outTok" stroke={COLORS[3]} fill={COLORS[3]} fillOpacity={0.3} name="Output" />
            </AreaChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Spend by model">
          <ResponsiveContainer width="100%" height={220}>
            <PieChart>
              <Pie data={d.byModel.filter((m: any) => m.cost > 0)} dataKey="cost" nameKey="key" innerRadius={50} outerRadius={85} paddingAngle={2} label={(e: any) => e.key}>
                {d.byModel.map((_: any, i: number) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
              </Pie>
              <Tooltip {...tt} formatter={(v: number) => fmt.usd(v)} />
            </PieChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Errors by type">
          {d.errors.length === 0 ? <div className="empty">No errors in range 🎉</div> : (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={d.errors} layout="vertical" margin={{ left: 20 }}>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" horizontal={false} /><XAxis type="number" fontSize={11} allowDecimals={false} />
                <YAxis type="category" dataKey="key" width={170} fontSize={11} /><Tooltip {...tt} /><Bar dataKey="requests" fill={COLORS[4]} radius={[0, 6, 6, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </Card>
        <Card title="When they use the gateway" sub="Requests by weekday × hour (UTC)" exportRows={d.heatmap.flatMap((row: number[], di: number) => row.map((requests, hour) => ({ weekday: days[di], hour, requests })))}>
          <div className="heat">
            {d.heatmap.map((row: number[], di: number) => (
              <div key={di} className="heat-row">
                <span className="heat-lbl">{days[di]}</span>
                {row.map((v, h) => <span key={h} className="heat-cell" title={`${days[di]} ${h}:00 – ${v}`} style={{ background: v ? `color-mix(in srgb, var(--accent) ${Math.round(15 + (v / heatMax) * 85)}%, transparent)` : "var(--border)" }} />)}
              </div>
            ))}
          </div>
        </Card>
        <Card title="Routing" sub="Backends serving this identity">
          {d.byBackend.map((b: any) => (
            <div key={b.key} className="row between small" style={{ marginBottom: 6 }}>
              <span>{b.key}</span><span className="muted">{fmt.int(b.requests)} req · p95 {fmt.ms(b.p95)} · {fmt.pct(b.errorRate)} err</span>
            </div>
          ))}
        </Card>
      </div>

      <DataTable name={`identity-${d.name}-policies`} title="Spend vs policy limits" searchable={false} cols={[
        { key: "type", label: "Policy" }, { key: "alias", label: "Applies to" }, { key: "period", label: "Per" },
        { key: "used", label: "Used", align: "right", fmt: (_: any, r: any) => (r.unit === "USD" ? fmt.usd(r.mine.used) : fmt.int(r.mine.used)) },
        { key: "limit", label: "Limit", align: "right", fmt: (_: any, r: any) => (r.unit === "USD" ? fmt.usd(r.limit) : `${fmt.int(r.limit)} ${r.unit}`) },
        { key: "pct", label: "Utilisation", align: "right", fmt: (_: any, r: any) => fmt.pct(r.mine.pct), render: (_: any, r: any) => <div className="inline-bar"><ProgressBar pct={r.mine.pct} /><span>{fmt.pct(r.mine.pct)}</span></div> },
        { key: "hits", label: "Blocked", align: "right", fmt: fmt.int },
      ]} rows={d.policies} />
      <div className="grid2">
        <DataTable name={`identity-${d.name}-models`} title="By model" cols={[
          { key: "key", label: "Model" }, { key: "requests", label: "Requests", align: "right", fmt: fmt.int },
          { key: "totalTokens", label: "Tokens", align: "right", fmt: fmt.int }, { key: "cost", label: "Cost", align: "right", fmt: fmt.usd }, { key: "p95", label: "p95", align: "right", fmt: fmt.ms }]} rows={d.byModel} />
        <DataTable name={`identity-${d.name}-aliases`} title="By model alias" cols={[
          { key: "key", label: "Alias" }, { key: "requests", label: "Requests", align: "right", fmt: fmt.int },
          { key: "totalTokens", label: "Tokens", align: "right", fmt: fmt.int }, { key: "cost", label: "Cost", align: "right", fmt: fmt.usd }]} rows={d.byAlias} />
      </div>
      <DataTable name={`identity-${d.name}-requests`} title="Recent requests" subtitle="latest 100 · click for trace" cols={requestCols} rows={d.recent} pageSize={10} onRowClick={(r: any) => onTrace(r.traceId)} />
    </>
  );
}
