import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, DataTable, Gauge, Kpi, Pill, Sparkline, Status, useApi } from "../components/ui";
import { exportReportPdf } from "../export";
import { fmt, useFilters, useNav } from "../lib";

export const COLORS = ["#2f81f7", "#3fb950", "#d29922", "#a371f7", "#f85149", "#39c5cf", "#db61a2", "#8b949e", "#ff9248", "#7ee787"];
const tick = (s: string) => { const d = new Date(s); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:00`; };
const delta = (cur: number, prev: number) => (prev ? (cur - prev) / prev : null);

export const tt = { contentStyle: { background: "var(--panel)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 } };

export default function Overview() {
  const { f, tick: t } = useFilters();
  const nav = useNav();
  const { data, error, loading } = useApi<any>("/api/overview", f, {}, t);
  const { data: pol } = useApi<any>("/api/policies", f, {}, t);
  if (!data) return <Status loading={loading} error={error} />;
  const k = data.kpis, p = data.previous;
  const series = data.series.map((s: any) => ({ ...s, label: tick(s.t) }));
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const heatMax = Math.max(1, ...data.heatmap.flat());

  const modelCols = [
    { key: "key", label: "Model" }, { key: "requests", label: "Requests", align: "right" as const, fmt: fmt.int },
    { key: "totalTokens", label: "Tokens", align: "right" as const, fmt: fmt.int }, { key: "cost", label: "Cost", align: "right" as const, fmt: fmt.usd },
    { key: "p95", label: "p95 latency", align: "right" as const, fmt: fmt.ms }, { key: "errorRate", label: "Error rate", align: "right" as const, fmt: fmt.pct },
  ];
  const groupCols = [{ ...modelCols[0], label: "Group" }, ...modelCols.slice(1)];

  return (
    <>
      <Status loading={loading} error={error} />
      <div className="toolbar">
        <div className="muted small">Cost is the amount reported by the AI gateway (priced from the Microsoft model catalogue).{k.uncostedRequests ? ` ${fmt.int(k.uncostedRequests)} request(s) on models with no catalogue price carry no cost and count as $0.` : ""}</div>
        <button className="btn primary" onClick={() => exportReportPdf("gateway-overview", "AI Gateway – Overview report", `${new Date().toLocaleString()} · ${f.range}`,
          [["Requests", fmt.int(k.requests)], ["Cost", fmt.usd(k.cost)], ["Total tokens", fmt.int(k.totalTokens)], ["Error rate", fmt.pct(k.errorRate)],
            ["Throttled (429)", fmt.int(k.throttled)], ["p95 latency", fmt.ms(k.p95)], ["Cache hit ratio", fmt.pct(k.cacheHitRatio)], ["Active identities", fmt.int(k.identities)]],
          [{ title: "By model", cols: modelCols, rows: data.byModel }, { title: "By group", cols: groupCols, rows: data.byGroup }, { title: "Top identities", cols: [{ ...modelCols[0], key: "name", label: "Identity" }, ...modelCols.slice(1)], rows: data.byIdentity }])}>
          ⭳ Export report (PDF)
        </button>
      </div>

      <div className="kpis">
        <Kpi icon="📨" label="Requests" value={fmt.compact(k.requests)} delta={delta(k.requests, p.requests)} sub="vs prev period" spark={series.map((s: any) => s.requests)} />
        <Kpi icon="💲" label="Cost" value={fmt.usd(k.cost)} delta={delta(k.cost, p.cost)} goodWhenUp={false} spark={series.map((s: any) => s.cost)} />
        <Kpi label="Tokens" value={fmt.compact(k.totalTokens)} delta={delta(k.totalTokens, p.totalTokens)} sub={`${fmt.compact(k.inTok)} in · ${fmt.compact(k.outTok)} out`} spark={series.map((s: any) => s.tokens)} />
        <Kpi label="Error rate" value={fmt.pct(k.errorRate)} delta={delta(k.errorRate, p.errorRate)} goodWhenUp={false} tone={k.errorRate > 0.05 ? "bad" : k.errorRate > 0.01 ? "warn" : "ok"} sub={`${fmt.int(k.errors)} errors`} spark={series.map((s: any) => s.errors)} />
        <Kpi label="Throttled (429)" value={fmt.int(k.throttled)} delta={delta(k.throttled, p.throttled)} goodWhenUp={false} tone={k.throttleRate > 0.05 ? "warn" : undefined} sub={fmt.pct(k.throttleRate)} />
        <Kpi label="Latency p95" value={fmt.ms(k.p95)} delta={delta(k.p95, p.p95)} goodWhenUp={false} sub={`p50 ${fmt.ms(k.p50)} · p99 ${fmt.ms(k.p99)}`} spark={series.map((s: any) => s.p95)} />
        <Kpi label="Cache hit ratio" value={fmt.pct(k.cacheHitRatio)} delta={delta(k.cacheHitRatio, p.cacheHitRatio)} sub={`${fmt.compact(k.cacheRead)} cached`} />
        <Kpi label="Active identities" value={fmt.int(k.identities)} delta={delta(k.identities, p.identities)} sub={`${fmt.int(k.failovers)} failovers`} />
      </div>

      {pol?.policies?.length > 0 && (
        <Card title="Policy health" sub={`Highest caller utilisation in each policy's current window · ${pol.hitLog.length} hits in range · source: ${pol.source}`}
          exportRows={pol.policies.map((p: any) => ({ policy: p.type, limit: p.limit, unit: p.unit, period: p.period, appliesTo: p.targets.map((t: any) => t.name).join("; "), peakUtilisation: p.peakPct, blocked: p.hits }))}>
          <div className="gauges">
            {pol.policies.slice(0, 8).map((p: any) => (
              <Gauge key={p.key} pct={p.peakPct} label={`${p.type} ${p.unit === "USD" ? "$" + p.limit : p.limit + " " + p.unit}/${p.period}`}
                sub={`${p.targets[0]?.name ?? ""}${p.targets.length > 1 ? ` +${p.targets.length - 1}` : ""} · ${p.hits} blocked`} />
            ))}
          </div>
        </Card>
      )}

      <div className="grid2">
        <Card title="Top spenders" sub="Click an identity for its detailed view" exportRows={data.byIdentity.map((r: any) => ({ identity: r.name, requests: r.requests, tokens: r.totalTokens, cost: r.cost, errorRate: r.errorRate }))}>
          <div className="leader">
            {data.byIdentity.slice(0, 6).map((r: any, i: number) => {
              const max = data.byIdentity[0]?.cost || 1;
              return (
                <div key={r.key} className="leader-row" onClick={() => nav.openIdentity(r.key)}>
                  <span className="rank">{i + 1}</span>
                  <div className="grow"><div className="row between"><b>{r.name}</b><span>{fmt.usd(r.cost)}</span></div>
                    <div className="bar"><div className="bar-fill ok" style={{ width: `${(r.cost / max) * 100}%`, background: COLORS[i % COLORS.length] }} /></div>
                    <div className="muted small">{fmt.int(r.requests)} req · {fmt.compact(r.totalTokens)} tokens · {fmt.pct(r.errorRate)} errors</div></div>
                </div>
              );
            })}
          </div>
        </Card>
        <Card title="Spend by group" exportRows={data.byGroup.map((r: any) => ({ group: r.key, requests: r.requests, tokens: r.totalTokens, cost: r.cost }))}>
          <div className="leader">
            {data.byGroup.slice(0, 6).map((r: any, i: number) => {
              const max = data.byGroup[0]?.cost || 1;
              return (
                <div key={r.key} className="leader-row">
                  <span className="rank">{i + 1}</span>
                  <div className="grow"><div className="row between"><b>{r.key}</b><span>{fmt.usd(r.cost)}</span></div>
                    <div className="bar"><div className="bar-fill ok" style={{ width: `${(r.cost / max) * 100}%`, background: COLORS[i % COLORS.length] }} /></div>
                    <div className="muted small">{fmt.int(r.requests)} req · {r.identities} identities</div></div>
                </div>
              );
            })}
          </div>
        </Card>
      </div>
      {data.anomalies.length > 0 && (
        <Card title="⚠ Anomalies detected" sub="Buckets that deviate strongly from the period baseline">
          <div className="chips">
            {data.anomalies.slice(0, 8).map((a: any, i: number) => (
              <Pill key={i} tone={a.severity === "critical" ? "bad" : "warn"}>
                {tick(a.t)} · {a.metric}: {a.metric === "cost" ? fmt.usd(a.value) : a.metric === "p95" ? fmt.ms(a.value) : fmt.int(a.value)} (baseline {a.metric === "cost" ? fmt.usd(a.baseline) : a.metric === "p95" ? fmt.ms(a.baseline) : fmt.int(a.baseline)})
              </Pill>
            ))}
          </div>
        </Card>
      )}

      <div className="grid2">
        <Card title="Traffic" sub="Requests with errors and throttling">
          <ResponsiveContainer width="100%" height={260}>
            <ComposedChart data={series}>
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" /><XAxis dataKey="label" fontSize={11} minTickGap={30} /><YAxis fontSize={11} /><Tooltip {...tt} /><Legend />
              <Bar dataKey="requests" fill={COLORS[0]} name="Requests" />
              <Line dataKey="errors" stroke={COLORS[4]} name="Errors" dot={false} strokeWidth={2} />
              <Line dataKey="throttled" stroke={COLORS[2]} name="429 throttled" dot={false} strokeWidth={2} />
            </ComposedChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Spend" sub="USD per bucket">
          <ResponsiveContainer width="100%" height={260}>
            <AreaChart data={series}>
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" /><XAxis dataKey="label" fontSize={11} minTickGap={30} /><YAxis fontSize={11} tickFormatter={(v) => `$${v}`} /><Tooltip {...tt} formatter={(v: number) => fmt.usd(v)} />
              <Area dataKey="cost" stroke={COLORS[1]} fill={COLORS[1]} fillOpacity={0.25} name="Cost" />
            </AreaChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Token consumption" sub="Input vs output tokens">
          <ResponsiveContainer width="100%" height={260}>
            <AreaChart data={series}>
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" /><XAxis dataKey="label" fontSize={11} minTickGap={30} /><YAxis fontSize={11} tickFormatter={fmt.compact} /><Tooltip {...tt} /><Legend />
              <Area stackId="1" dataKey="inTok" stroke={COLORS[0]} fill={COLORS[0]} fillOpacity={0.3} name="Input" />
              <Area stackId="1" dataKey="outTok" stroke={COLORS[3]} fill={COLORS[3]} fillOpacity={0.3} name="Output" />
            </AreaChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Latency" sub="p95 and average per bucket">
          <ResponsiveContainer width="100%" height={260}>
            <ComposedChart data={series}>
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" /><XAxis dataKey="label" fontSize={11} minTickGap={30} /><YAxis fontSize={11} tickFormatter={(v) => `${(v / 1000).toFixed(1)}s`} /><Tooltip {...tt} formatter={(v: number) => fmt.ms(v)} /><Legend />
              <Line dataKey="p95" stroke={COLORS[4]} name="p95" dot={false} strokeWidth={2} />
              <Line dataKey="avgLatency" stroke={COLORS[0]} name="Average" dot={false} strokeWidth={2} />
            </ComposedChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Spend by model">
          <ResponsiveContainer width="100%" height={260}>
            <PieChart>
              <Pie data={data.byModel.filter((m: any) => m.cost > 0)} dataKey="cost" nameKey="key" innerRadius={55} outerRadius={95} paddingAngle={2}>
                {data.byModel.map((_: any, i: number) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
              </Pie>
              <Tooltip {...tt} formatter={(v: number) => fmt.usd(v)} /><Legend />
            </PieChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Top identities by spend">
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={data.byIdentity} layout="vertical" margin={{ left: 20 }}>
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" /><XAxis type="number" fontSize={11} tickFormatter={(v) => `$${v}`} /><YAxis type="category" dataKey="key" width={150} fontSize={11} /><Tooltip {...tt} formatter={(v: number) => fmt.usd(v)} />
              <Bar dataKey="cost" fill={COLORS[0]} name="Cost" />
            </BarChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Request outcome">
          <ResponsiveContainer width="100%" height={220}>
            <PieChart>
              <Pie data={data.statusBreakdown} dataKey="requests" nameKey="key" innerRadius={50} outerRadius={85}>
                {data.statusBreakdown.map((s: any, i: number) => <Cell key={i} fill={s.key === "2xx" ? COLORS[1] : s.key === "429" ? COLORS[2] : s.key === "5xx" ? COLORS[4] : COLORS[7]} />)}
              </Pie>
              <Tooltip {...tt} /><Legend />
            </PieChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Usage pattern" sub="Requests by weekday × hour (UTC)" exportRows={data.heatmap.flatMap((row: number[], di: number) => row.map((requests, hour) => ({ weekday: days[di], hour, requests })))}>
          <div className="heat">
            {data.heatmap.map((row: number[], d: number) => (
              <div key={d} className="heat-row">
                <span className="heat-lbl">{days[d]}</span>
                {row.map((v, h) => <span key={h} className="heat-cell" title={`${days[d]} ${h}:00 – ${v} requests`} style={{ background: v ? `color-mix(in srgb, var(--accent) ${Math.round(15 + (v / heatMax) * 85)}%, transparent)` : "var(--border)" }} />)}
              </div>
            ))}
          </div>
        </Card>
      </div>

      <DataTable name="usage-by-model" title="Usage by model" cols={modelCols} rows={data.byModel} />
      <DataTable name="usage-by-group" title="Usage by group" cols={groupCols} rows={data.byGroup} />
    </>
  );
}
