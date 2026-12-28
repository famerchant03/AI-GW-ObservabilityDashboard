import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, DataTable, Kpi, Pill, Status, useApi } from "../components/ui";
import { fmt, useFilters } from "../lib";
import { COLORS, tt } from "./Overview";

export default function Backends() {
  const { f, tick } = useFilters();
  const { data, error, loading } = useApi<any>("/api/backends", f, {}, tick);
  if (!data) return <Status loading={loading} error={error} />;
  const calls = data.table.reduce((a: number, b: any) => a + b.calls, 0);
  const failed = data.table.reduce((a: number, b: any) => a + b.failed, 0);
  const cols = [
    { key: "backend", label: "Backend" }, { key: "provider", label: "Provider" },
    { key: "calls", label: "Calls", align: "right" as const, fmt: fmt.int },
    { key: "failed", label: "Failed", align: "right" as const, fmt: fmt.int },
    { key: "failureRate", label: "Failure rate", align: "right" as const, fmt: fmt.pct },
    { key: "retries", label: "Retries / failovers", align: "right" as const, fmt: fmt.int },
    { key: "avgLatency", label: "Avg latency", align: "right" as const, fmt: fmt.ms },
    { key: "p95", label: "p95", align: "right" as const, fmt: fmt.ms },
    { key: "p99", label: "p99", align: "right" as const, fmt: fmt.ms },
    { key: "circuit", label: "Circuit", render: (v: string) => <Pill tone={v === "closed" ? "ok" : v === "half-open" ? "warn" : "bad"}>{v}</Pill> },
    { key: "failureTypes", label: "Failure types" },
  ];
  const routeCols = [
    { key: "route", label: "Alias → backend" }, { key: "requests", label: "Requests", align: "right" as const, fmt: fmt.int },
    { key: "errors", label: "Errors", align: "right" as const, fmt: fmt.int }, { key: "p95", label: "p95", align: "right" as const, fmt: fmt.ms },
    { key: "tokens", label: "Tokens", align: "right" as const, fmt: fmt.int }, { key: "cost", label: "Cost", align: "right" as const, fmt: fmt.usd },
  ];
  return (
    <>
      <Status loading={loading} error={error} />
      <div className="kpis">
        <Kpi label="Backend calls" value={fmt.int(calls)} />
        <Kpi label="Failed calls" value={fmt.int(failed)} tone={failed ? "warn" : "ok"} sub={fmt.pct(calls ? failed / calls : 0)} />
        <Kpi label="Failovers / retries" value={fmt.int(data.failovers)} tone={data.failovers ? "warn" : "ok"} />
        <Kpi label="Backends in use" value={fmt.int(data.table.length)} />
      </div>
      <div className="grid2">
        <Card title="p95 latency by backend">
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={data.table}><CartesianGrid stroke="var(--border)" strokeDasharray="3 3" /><XAxis dataKey="backend" fontSize={10} /><YAxis fontSize={11} tickFormatter={(v) => `${v / 1000}s`} /><Tooltip {...tt} formatter={(v: number) => fmt.ms(v)} />
              <Bar dataKey="p95" name="p95">{data.table.map((_: any, i: number) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Bar></BarChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Failure types">
          {data.failureTypes.length === 0 ? <div className="banner ok">No backend failures recorded in this range.</div> :
            <ResponsiveContainer width="100%" height={240}><BarChart data={data.failureTypes} layout="vertical" margin={{ left: 40 }}><XAxis type="number" fontSize={11} /><YAxis type="category" dataKey="key" width={160} fontSize={11} /><Tooltip {...tt} /><Bar dataKey="count" fill={COLORS[4]} /></BarChart></ResponsiveContainer>}
        </Card>
      </div>
      <DataTable name="backend-health" title="Backend health" cols={cols} rows={data.table} />
      <DataTable name="routing" title="Routing – alias to backend" cols={routeCols} rows={data.byAlias} />
    </>
  );
}
