import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, DataTable, Pill, Status, useApi } from "../components/ui";
import { fmt, useFilters } from "../lib";
import { COLORS, tt } from "./Overview";
import { requestCols } from "./Requests";

function Breakdown({ title, rows, color }: { title: string; rows: { key: string; count: number }[]; color: string }) {
  return (
    <Card title={title}>
      {rows.length === 0 ? <div className="muted small">None</div> : (
        <ResponsiveContainer width="100%" height={Math.max(120, rows.length * 34)}>
          <BarChart data={rows.slice(0, 8)} layout="vertical" margin={{ left: 30 }}><CartesianGrid stroke="var(--border)" strokeDasharray="3 3" /><XAxis type="number" fontSize={11} allowDecimals={false} /><YAxis type="category" dataKey="key" width={170} fontSize={11} /><Tooltip {...tt} /><Bar dataKey="count" fill={color} /></BarChart>
        </ResponsiveContainer>
      )}
    </Card>
  );
}

export default function Errors({ onTrace }: { onTrace: (id: string) => void }) {
  const { f, tick } = useFilters();
  const { data, error, loading } = useApi<any>("/api/errors", f, {}, tick);
  if (!data) return <Status loading={loading} error={error} />;
  const total = data.byStatus.reduce((a: number, b: any) => a + b.count, 0);
  return (
    <>
      <Status loading={loading} error={error} />
      {total === 0 && <div className="banner ok">✔ No failed requests for the selected filters.</div>}
      <div className="chips">{data.byStatus.map((s: any) => <Pill key={s.key} tone={s.key === "429" ? "warn" : "bad"}>HTTP {s.key}: {s.count}</Pill>)}</div>
      <div className="grid2">
        <Breakdown title="By error type" rows={data.byErrorType} color={COLORS[4]} />
        <Breakdown title="By policy that blocked the request" rows={data.byPolicy} color={COLORS[2]} />
        <Breakdown title="By model alias" rows={data.byModel} color={COLORS[3]} />
        <Breakdown title="By identity" rows={data.byIdentity} color={COLORS[0]} />
      </div>
      <DataTable name="errors" title="Failed requests" subtitle="click a row to inspect its trace" cols={requestCols} rows={data.recent} onRowClick={(r: any) => onTrace(r.traceId)} />
    </>
  );
}

export { fmt };
