import { useEffect, useState } from "react";
import { Area, AreaChart, Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, DataTable, Kpi, Pill, Status } from "../components/ui";
import { api, fmt, useFilters } from "../lib";
import { COLORS, tt } from "./Overview";
import { hitCols } from "./Policies";
import { requestCols } from "./Requests";

const WINDOWS = [["15", "15 min"], ["30", "30 min"], ["60", "1 hour"], ["180", "3 hours"], ["360", "6 hours"], ["720", "12 hours"], ["1440", "24 hours"]];

export default function Live({ onTrace }: { onTrace: (id: string) => void }) {
  const { f } = useFilters();
  const [minutes, setMinutes] = useState("30");
  const [paused, setPaused] = useState(false);
  const [st, setSt] = useState<{ data: any; error: string | null; loading: boolean; at: number }>({ data: null, error: null, loading: true, at: 0 });
  const [, force] = useState(0);

  useEffect(() => {
    let stop = false;
    const run = () => api("/api/live", { ...f, range: "24h" }, { minutes }).then(
      (data) => !stop && setSt({ data, error: null, loading: false, at: Date.now() }),
      (e) => !stop && setSt((s) => ({ ...s, error: e.message, loading: false })));
    run();
    if (paused) return () => { stop = true; };
    const t = setInterval(run, 10_000);
    return () => { stop = true; clearInterval(t); };
  }, [minutes, paused, JSON.stringify([f.identity, f.group, f.model, f.alias, f.apiKey, f.backend, f.statusClass])]);
  useEffect(() => { const t = setInterval(() => force((x) => x + 1), 1000); return () => clearInterval(t); }, []);

  const d = st.data;
  const lag = d?.latestEventAt ? Math.max(0, Math.round((Date.now() - Date.parse(d.latestEventAt)) / 60000)) : null;
  const series = (d?.perMinute ?? []).map((m: any) => ({ ...m, label: new Date(m.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) }));

  return (
    <>
      <div className="toolbar">
        <span className={`live-dot ${paused ? "off" : ""}`} /> <b>{paused ? "Paused" : "Live"}</b>
        <span className="muted small">{st.at ? `updated ${Math.round((Date.now() - st.at) / 1000)}s ago · refreshes every 10s` : ""}</span>
        <div className="grow" />
        <select value={minutes} onChange={(e) => setMinutes(e.target.value)}>{WINDOWS.map(([k, l]) => <option key={k} value={k}>Last {l}</option>)}</select>
        <button className="btn" onClick={() => setPaused(!paused)}>{paused ? "▶ Resume" : "⏸ Pause"}</button>
      </div>
      <div className="banner">Telemetry reaches Log Analytics with a delay of roughly 1–5 minutes, so "live" means the newest data available{lag !== null ? ` (latest event is ${lag} min old)` : ""}.</div>
      <Status loading={st.loading} error={st.error} />
      {d && (
        <>
          <div className="kpis">
            <Kpi icon="📨" label="Requests" value={fmt.int(d.summary.requests)} spark={series.map((s: any) => s.requests)} />
            <Kpi icon="💲" label="Cost" value={fmt.usd(d.summary.cost)} spark={series.map((s: any) => s.cost)} />
            <Kpi label="Tokens" value={fmt.compact(d.summary.totalTokens)} spark={series.map((s: any) => s.tokens)} />
            <Kpi label="Errors" value={fmt.int(d.summary.errors)} tone={d.summary.errors ? "bad" : "ok"} />
            <Kpi label="Throttled" value={fmt.int(d.summary.throttled)} tone={d.summary.throttled ? "warn" : "ok"} />
            <Kpi icon="⛔" label="Policy hits" value={fmt.int(d.recentHits.length)} tone={d.recentHits.length ? "bad" : "ok"} />
            <Kpi label="p95 latency" value={fmt.ms(d.summary.p95)} />
          </div>
          <div className="grid2">
            <Card title="Requests per minute" noExport>
              <ResponsiveContainer width="100%" height={210}>
                <ComposedChart data={series}>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" /><XAxis dataKey="label" fontSize={10} minTickGap={30} /><YAxis fontSize={11} allowDecimals={false} /><Tooltip {...tt} />
                  <Bar dataKey="requests" fill={COLORS[0]} name="Requests" /><Line dataKey="errors" stroke={COLORS[4]} dot={false} name="Errors" strokeWidth={2} /><Line dataKey="throttled" stroke={COLORS[2]} dot={false} name="429" strokeWidth={2} />
                </ComposedChart>
              </ResponsiveContainer>
            </Card>
            <Card title="Tokens per minute" noExport>
              <ResponsiveContainer width="100%" height={210}>
                <AreaChart data={series}>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" /><XAxis dataKey="label" fontSize={10} minTickGap={30} /><YAxis fontSize={11} /><Tooltip {...tt} />
                  <Area dataKey="tokens" stroke={COLORS[3]} fill={COLORS[3]} fillOpacity={0.25} name="Tokens" />
                </AreaChart>
              </ResponsiveContainer>
            </Card>
          </div>
          <div className="grid2">
            <Card title="Active in the last 5 minutes" noExport>
              {d.active.length === 0 && <div className="muted">No callers active in the last 5 minutes.</div>}
              <div className="chips">{d.active.map((a: any) => <Pill key={a.key} tone="info">{a.key}: {a.requests} req · {fmt.usd(a.cost)}</Pill>)}</div>
            </Card>
            <DataTable name="live-policy-hits" title="Recent policy hits" cols={hitCols(onTrace, false).filter((c) => !["limit", "prompt"].includes(c.key))} rows={d.recentHits} pageSize={5} searchable={false} onRowClick={(r: any) => onTrace(r.traceId)} />
          </div>
          <DataTable name="live-feed" title="Live request feed" subtitle="newest first · click a row for the trace and conversation" cols={requestCols} rows={d.feed} pageSize={15} onRowClick={(r: any) => onTrace(r.traceId)} />
        </>
      )}
    </>
  );
}
