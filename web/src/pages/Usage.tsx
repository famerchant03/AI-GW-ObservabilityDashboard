import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, DataTable, Status, useApi } from "../components/ui";
import { fmt, useFilters } from "../lib";
import { COLORS, tt } from "./Overview";

const DIMS = [["identity", "Identity"], ["group", "Group"], ["model", "Model"], ["alias", "Model alias"], ["apiKey", "API key"], ["backend", "Backend"]] as const;

export default function Usage() {
  const { f, tick } = useFilters();
  const [dim, setDim] = useState<string>("identity");
  const { data, error, loading } = useApi<any>("/api/usage", f, { groupBy: dim }, tick);
  const label = DIMS.find((d) => d[0] === dim)![1];
  const cols = [
    { key: "key", label },
    { key: "requests", label: "Requests", align: "right" as const, fmt: fmt.int },
    { key: "inTok", label: "Input tok", align: "right" as const, fmt: fmt.int },
    { key: "outTok", label: "Output tok", align: "right" as const, fmt: fmt.int },
    { key: "cacheRead", label: "Cache read", align: "right" as const, fmt: fmt.int },
    { key: "thinking", label: "Thinking tok", align: "right" as const, fmt: fmt.int },
    { key: "cost", label: "Cost", align: "right" as const, fmt: fmt.usd },
    { key: "avgLatency", label: "Avg latency", align: "right" as const, fmt: fmt.ms },
    { key: "p95", label: "p95", align: "right" as const, fmt: fmt.ms },
    { key: "errors", label: "Errors", align: "right" as const, fmt: fmt.int },
    { key: "throttled", label: "429s", align: "right" as const, fmt: fmt.int },
    { key: "errorRate", label: "Error rate", align: "right" as const, fmt: fmt.pct },
  ];
  return (
    <>
      <div className="toolbar">
        <div className="seg">
          {DIMS.map(([k, l]) => <button key={k} className={dim === k ? "on" : ""} onClick={() => setDim(k)}>{l}</button>)}
        </div>
        <div className="muted small">Pick several identities / groups in the filter bar to compare them side by side.</div>
      </div>
      <Status loading={loading} error={error} />
      {data && (
        <>
          <Card title={`Spend by ${label.toLowerCase()}`} sub="Top 15">
            <ResponsiveContainer width="100%" height={Math.max(180, Math.min(15, data.rows.length) * 28)}>
              <BarChart data={data.rows.slice(0, 15)} layout="vertical" margin={{ left: 30 }}>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" /><XAxis type="number" fontSize={11} tickFormatter={(v) => `$${v}`} /><YAxis type="category" dataKey="key" width={180} fontSize={11} />
                <Tooltip {...tt} formatter={(v: number) => fmt.usd(v)} /><Bar dataKey="cost" fill={COLORS[0]} name="Cost" />
              </BarChart>
            </ResponsiveContainer>
          </Card>
          <DataTable name={`usage-by-${dim}`} title={`Usage by ${label.toLowerCase()}`} cols={cols} rows={data.rows} pageSize={20} />
        </>
      )}
    </>
  );
}
