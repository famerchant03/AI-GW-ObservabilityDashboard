import { useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, DataTable, Gauge, Kpi, MiniTable, Pill, Sparkline, Status, useApi } from "../components/ui";
import { fmt, useFilters, useNav } from "../lib";
import { COLORS, tt } from "./Overview";

export default function Groups() {
  const { f, tick } = useFilters();
  const nav = useNav();
  const { data, error, loading } = useApi<any>("/api/groups", f, {}, tick);
  const [sel, setSel] = useState<string | null>(null);
  if (!data) return <Status loading={loading} error={error} />;
  const groups: any[] = data.groups;
  const active = groups.filter((g) => g.requests > 0);
  const cur = groups.find((g) => g.name === sel) ?? null;
  const hitGroups = groups.filter((g) => g.policyHits > 0);

  const cols = [
    { key: "name", label: "Group" },
    { key: "memberCount", label: "Members", align: "right" as const, fmt: fmt.int },
    { key: "requests", label: "Requests", align: "right" as const, fmt: fmt.int },
    { key: "totalTokens", label: "Tokens", align: "right" as const, fmt: fmt.int },
    { key: "cost", label: "Cost", align: "right" as const, fmt: fmt.usd },
    { key: "share", label: "Share of spend", align: "right" as const, fmt: fmt.pct },
    { key: "errorRate", label: "Error rate", align: "right" as const, fmt: fmt.pct },
    { key: "throttled", label: "429s", align: "right" as const, fmt: fmt.int },
    { key: "p95", label: "p95", align: "right" as const, fmt: fmt.ms },
  ];

  return (
    <>
      <Status loading={loading} error={error} />
      <div className="kpis">
        <Kpi icon="👥" label="Groups with traffic" value={fmt.int(active.length)} sub={`${groups.length} total`} />
        <Kpi icon="💲" label="Total spend" value={fmt.usd(data.total)} />
        <Kpi icon="🏆" label="Top group" value={active[0]?.name ?? "—"} sub={active[0] ? `${fmt.usd(active[0].cost)} · ${fmt.pct(active[0].share)}` : ""} />
        <Kpi icon="🛡" label="Groups hitting policy limits" value={fmt.int(hitGroups.length)} tone={hitGroups.length ? "warn" : "ok"} sub={`${fmt.int(groups.reduce((a, g) => a + g.policyHits, 0))} blocked requests`} />
      </div>

      <div className="grid2">
        <Card title="Spend by group" sub="Cost in the selected range">
          <ResponsiveContainer width="100%" height={Math.max(180, groups.length * 38)}>
            <BarChart data={groups} layout="vertical" margin={{ left: 20 }}>
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" horizontal={false} />
              <XAxis type="number" fontSize={11} tickFormatter={(v) => `$${v}`} /><YAxis type="category" dataKey="name" width={130} fontSize={11} />
              <Tooltip {...tt} formatter={(v: number) => fmt.usd(v)} />
              <Bar dataKey="cost" name="Cost" radius={[0, 6, 6, 0]} onClick={(d: any) => setSel(d.name)} cursor="pointer">
                {groups.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Share of spend">
          <ResponsiveContainer width="100%" height={260}>
            <PieChart>
              <Pie data={groups.filter((g) => g.cost > 0)} dataKey="cost" nameKey="name" innerRadius={55} outerRadius={95} paddingAngle={2}>
                {groups.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
              </Pie>
              <Tooltip {...tt} formatter={(v: number) => fmt.usd(v)} />
            </PieChart>
          </ResponsiveContainer>
        </Card>
      </div>

      <h2>Group cards <span className="muted small">click one for the detailed view</span></h2>
      <div className="grid3">
        {groups.map((g, i) => {
          const b = g.policyUsage.filter((u: any) => u.type === "costLimit").sort((x: any, y: any) => y.peakPct - x.peakPct)[0];
          return (
            <section key={g.name} className={`card group-card ${sel === g.name ? "selected" : ""}`} onClick={() => setSel(sel === g.name ? null : g.name)}>
              <header>
                <div>
                  <h3><span className="dot" style={{ background: COLORS[i % COLORS.length] }} />{g.name}</h3>
                  <div className="muted small">{g.memberCount} members · {fmt.int(g.requests)} requests</div>
                </div>
                {g.policyHits > 0 && <Pill tone="bad">{g.policyHits} blocked</Pill>}
              </header>
              <div className="row between">
                <div>
                  <div className="big">{fmt.usd(g.cost)}</div>
                  <div className="muted small">{fmt.pct(g.share)} of spend</div>
                </div>
                {b ? <Gauge pct={b.peakPct} label="Peak cost-policy use" sub={b.policy} /> : <span className="muted small">No cost policy hit</span>}
              </div>
              <Sparkline data={g.series.map((s: any) => s.cost)} color={COLORS[i % COLORS.length]} />
            </section>
          );
        })}
      </div>

      {cur && (
        <Card title={`Group detail: ${cur.name}`} sub={`${cur.memberCount} members`} actions={<button className="btn" onClick={() => setSel(null)}>Close</button>}>
          <div className="kpis">
            <Kpi label="Spend" value={fmt.usd(cur.cost)} />
            <Kpi label="Requests" value={fmt.compact(cur.requests)} />
            <Kpi label="Tokens" value={fmt.compact(cur.totalTokens)} sub={`${fmt.compact(cur.inTok)} in · ${fmt.compact(cur.outTok)} out`} />
            <Kpi label="Error rate" value={fmt.pct(cur.errorRate)} tone={cur.errorRate > 0.05 ? "bad" : "ok"} />
            <Kpi label="p95 latency" value={fmt.ms(cur.p95)} />
          </div>
          <div className="grid2">
            <Card title="Spend over time">
              <ResponsiveContainer width="100%" height={200}>
                <AreaChart data={cur.series.map((s: any) => ({ ...s, label: new Date(s.t).toLocaleDateString() }))}>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" /><XAxis dataKey="label" fontSize={11} minTickGap={30} /><YAxis fontSize={11} tickFormatter={(v) => `$${v}`} />
                  <Tooltip {...tt} formatter={(v: number) => fmt.usd(v)} /><Area dataKey="cost" stroke={COLORS[1]} fill={COLORS[1]} fillOpacity={0.25} />
                </AreaChart>
              </ResponsiveContainer>
            </Card>
            <Card title="Top models in this group">
              <ResponsiveContainer width="100%" height={200}>
                <BarChart data={cur.byModel.slice(0, 6)} layout="vertical" margin={{ left: 20 }}>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" fontSize={11} tickFormatter={(v) => `$${v}`} /><YAxis type="category" dataKey="key" width={130} fontSize={11} />
                  <Tooltip {...tt} formatter={(v: number) => fmt.usd(v)} /><Bar dataKey="cost" fill={COLORS[3]} radius={[0, 6, 6, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </Card>
          </div>
          {cur.policyUsage.length > 0 && (<div className="chips">{cur.policyUsage.map((u: any) => (<Pill key={u.policy} tone={u.peakPct >= 1 ? "bad" : u.peakPct >= 0.8 ? "warn" : "ok"}>{u.policy}: peak caller {fmt.pct(u.peakPct)} · group used {u.unit === "USD" ? fmt.usd(u.used) : fmt.int(u.used)}</Pill>))}</div>)}
          <DataTable name={`group-${cur.name}-members`} title="Members" onRowClick={(r) => nav.openIdentity(r.identity)} cols={[
            { key: "name", label: "Identity" }, { key: "requests", label: "Requests", align: "right", fmt: fmt.int },
            { key: "totalTokens", label: "Tokens", align: "right", fmt: fmt.int }, { key: "cost", label: "Cost", align: "right", fmt: fmt.usd },
            { key: "errorRate", label: "Error rate", align: "right", fmt: fmt.pct }, { key: "throttled", label: "429s", align: "right", fmt: fmt.int },
            { key: "p95", label: "p95", align: "right", fmt: fmt.ms },
          ]} rows={cur.members} />
        </Card>
      )}

      <DataTable name="groups" title="All groups" subtitle="expand a row (▸) for usage per model and per member" cols={cols} rows={groups} onRowClick={(r) => setSel(r.name)} detail={(g: any) => (
        <div className="grid2" style={{ marginBottom: 10 }}>
          <MiniTable title="Usage by model" cols={modelCols} rows={g.byModel} />
          <MiniTable title="Members (per model)" cols={[{ key: "name", label: "Member" }, { key: "models", label: "Models used", render: (_: any, r: any) => r.models.map((m: any) => `${m.key} (${fmt.int(m.requests)} req · ${fmt.usd(m.cost)})`).join("; ") }, { key: "cost", label: "Cost", align: "right", fmt: fmt.usd }]}
            rows={g.byIdentityModel.map((m: any) => ({ ...m, cost: m.models.reduce((a: number, x: any) => a + x.cost, 0) }))} />
        </div>
      )} />
    </>
  );
}

const modelCols = [
  { key: "key", label: "Model" }, { key: "requests", label: "Requests", align: "right" as const, fmt: fmt.int },
  { key: "totalTokens", label: "Tokens", align: "right" as const, fmt: fmt.int }, { key: "cost", label: "Cost", align: "right" as const, fmt: fmt.usd },
  { key: "errorRate", label: "Error rate", align: "right" as const, fmt: fmt.pct },
];
export { modelCols };
