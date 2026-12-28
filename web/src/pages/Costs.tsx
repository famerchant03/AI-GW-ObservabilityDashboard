import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, DataTable, Gauge, Kpi, Status, useApi } from "../components/ui";
import { fmt, useFilters, useNav } from "../lib";
import { COLORS, tt } from "./Overview";

const usdAxis = (v: number) => `$${v}`;

export default function Costs() {
  const { f, tick } = useFilters();
  const nav = useNav();
  const { data, error, loading } = useApi<any>("/api/costs", f, {}, tick);
  if (!data) return <Status loading={loading} error={error} />;
  const s = data.summary, c = data.components, fc = data.forecast;
  const comp = [
    { key: "Input", value: c.input }, { key: "Output", value: c.output },
    { key: "Cache read", value: c.cacheRead }, { key: "Cache write", value: c.cacheWrite },
  ];
  const label = (t: string) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  let run = 0;
  const cumulative = data.series.map((p: any) => ({ label: label(p.t), cum: (run += p.cost) }));
  const modelCols = [
    { key: "key", label: "Model" }, { key: "requests", label: "Requests", align: "right" as const, fmt: fmt.int },
    { key: "inTok", label: "Input tok", align: "right" as const, fmt: fmt.int }, { key: "outTok", label: "Output tok", align: "right" as const, fmt: fmt.int },
    { key: "cacheRead", label: "Cache read tok", align: "right" as const, fmt: fmt.int },
    { key: "cost", label: "Cost", align: "right" as const, fmt: fmt.usd },
  ];

  return (
    <>
      <Status loading={loading} error={error} />
      <div className="banner">Cost is the amount reported by the AI gateway in its logs (catalogue pricing). Models without a gateway price show $0. The token-type split is apportioned from that cost.</div>
      <div className="kpis">
        <Kpi icon="💲" label="Spend (range)" value={fmt.usd(s.cost)} sub={`${fmt.int(s.requests)} requests`} />
        <Kpi icon="📅" label="Month to date" value={fmt.usd(fc.monthToDate)} sub={`day ${fc.daysElapsed.toFixed(1)} of ${fc.daysInMonth.toFixed(0)}`} />
        <Kpi icon="🔮" label="Projected month-end" value={fmt.usd(fc.projected)} tone={undefined} sub="linear run-rate" />
        <Kpi icon="🧮" label="Cost / request" value={fmt.usd(data.costPerRequest)} />
        <Kpi icon="🔤" label="Cost / 1K tokens" value={fmt.usd(data.costPer1kTokens)} />
        <Kpi icon="🧠" label="Thinking tokens" value={fmt.compact(s.thinking)} sub="included in output" />
      </div>

      <div className="grid2">
        <Card title="Daily spend by group" sub="Stacked, USD">
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={data.byDayGroup}>
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" /><XAxis dataKey="date" fontSize={11} minTickGap={20} /><YAxis fontSize={11} tickFormatter={usdAxis} />
              <Tooltip {...tt} formatter={(v: number) => fmt.usd(v)} /><Legend />
              {data.groupNames.map((g: string, i: number) => <Bar key={g} dataKey={g} stackId="a" fill={COLORS[i % COLORS.length]} />)}
            </BarChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Cumulative spend" sub="Running total across the range">
          <ResponsiveContainer width="100%" height={280}>
            <AreaChart data={cumulative}>
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" /><XAxis dataKey="label" fontSize={11} minTickGap={30} /><YAxis fontSize={11} tickFormatter={usdAxis} />
              <Tooltip {...tt} formatter={(v: number) => fmt.usd(v)} /><Area dataKey="cum" stroke={COLORS[0]} fill={COLORS[0]} fillOpacity={0.25} name="Cumulative" />
            </AreaChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Where the money goes" sub="Cost by token type">
          <div className="row" style={{ alignItems: "center" }}>
            <ResponsiveContainer width="50%" height={240}>
              <PieChart>
                <Pie data={comp} dataKey="value" nameKey="key" innerRadius={55} outerRadius={90} paddingAngle={2}>
                  {comp.map((_, i) => <Cell key={i} fill={COLORS[i]} />)}
                </Pie>
                <Tooltip {...tt} formatter={(v: number) => fmt.usd(v)} />
              </PieChart>
            </ResponsiveContainer>
            <div className="legend-list">
              {comp.map((x, i) => (
                <div key={x.key} className="row between"><span><span className="dot" style={{ background: COLORS[i] }} />{x.key}</span><b>{fmt.usd(x.value)}</b></div>
              ))}
            </div>
          </div>
        </Card>
        <Card title="Spend by model & token type" sub="Stacked">
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={data.byModel} layout="vertical" margin={{ left: 20 }}>
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" horizontal={false} />
              <XAxis type="number" fontSize={11} tickFormatter={usdAxis} /><YAxis type="category" dataKey="key" width={130} fontSize={11} />
              <Tooltip {...tt} formatter={(v: number) => fmt.usd(v)} /><Legend />
              <Bar dataKey="input" stackId="a" fill={COLORS[0]} name="Input" /><Bar dataKey="output" stackId="a" fill={COLORS[1]} name="Output" />
              <Bar dataKey="cacheRead" stackId="a" fill={COLORS[2]} name="Cache read" /><Bar dataKey="cacheWrite" stackId="a" fill={COLORS[3]} name="Cache write" />
            </BarChart>
          </ResponsiveContainer>
        </Card>
      </div>

      <Card title="Group × model cost matrix" sub="Which group spends on which model (USD)">
        <div className="tbl-wrap">
          <table className="tbl matrix">
            <thead><tr><th>Group</th>{data.modelNames.map((m: string) => <th key={m} className="r">{m}</th>)}<th className="r">Total</th></tr></thead>
            <tbody>
              {data.groupsByModel.map((row: any) => {
                const max = Math.max(...data.modelNames.map((m: string) => row[m]), 1e-9);
                const total = data.modelNames.reduce((a: number, m: string) => a + row[m], 0);
                return (
                  <tr key={row.group}>
                    <td>{row.group}</td>
                    {data.modelNames.map((m: string) => (
                      <td key={m} className="r" style={{ background: row[m] ? `color-mix(in srgb, var(--accent) ${Math.round(10 + (row[m] / max) * 40)}%, transparent)` : undefined }}>{row[m] ? fmt.usd(row[m]) : "–"}</td>
                    ))}
                    <td className="r"><b>{fmt.usd(total)}</b></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid2">
        <DataTable name="cost-by-model" title="Cost by model" cols={modelCols} rows={data.byModel} />
        <DataTable name="cost-by-group" title="Cost by group" cols={[
          { key: "key", label: "Group" }, { key: "requests", label: "Requests", align: "right", fmt: fmt.int },
          { key: "totalTokens", label: "Tokens", align: "right", fmt: fmt.int }, { key: "cost", label: "Cost", align: "right", fmt: fmt.usd }]} rows={data.byGroup} />
      </div>
      <DataTable name="cost-by-identity" title="Cost by identity" cols={[
        { key: "name", label: "Identity" }, { key: "requests", label: "Requests", align: "right", fmt: fmt.int },
        { key: "totalTokens", label: "Tokens", align: "right", fmt: fmt.int },         { key: "cost", label: "Cost", align: "right", fmt: fmt.usd },
        { key: "cpr", label: "Cost / request", align: "right", fmt: (_: any, r: any) => fmt.usd(r.requests ? r.cost / r.requests : 0) }]}
        rows={data.byIdentity.map((r: any) => ({ ...r, cpr: r.requests ? r.cost / r.requests : 0 }))}
        onRowClick={(r) => nav.openIdentity(r.key)} subtitle="click a row for identity detail" />
      <DataTable name="most-expensive-requests" title="Most expensive requests" subtitle="top 20" cols={[
        { key: "ts", label: "Time", fmt: fmt.dt }, { key: "identityName", label: "Identity" }, { key: "group", label: "Group" }, { key: "model", label: "Model" },
        { key: "inTok", label: "In", align: "right", fmt: fmt.int }, { key: "outTok", label: "Out", align: "right", fmt: fmt.int },
        { key: "cacheRead", label: "Cache read", align: "right", fmt: fmt.int }, { key: "cost", label: "Cost", align: "right", fmt: fmt.usd }]} rows={data.topRequests} />
    </>
  );
}
