import { useEffect, useMemo, useState } from "react";
import { DataTable, Pill, Status, Tabs, useApi } from "../components/ui";
import { api, fmt, toQuery, useFilters } from "../lib";

export const requestCols = [
  { key: "ts", label: "Time", fmt: fmt.dt },
  { key: "identityName", label: "Identity" },
  { key: "group", label: "Group" },
  { key: "provider", label: "Provider" },
  { key: "alias", label: "Alias" },
  { key: "model", label: "Model" },
  { key: "status", label: "Status", render: (v: number) => <Pill tone={v < 400 ? "ok" : v === 429 ? "warn" : "bad"}>{v}</Pill> },
  { key: "prompt", label: "Prompt", render: (v: string) => <span className="clip" title={v}>{v}</span> },
  { key: "durationMs", label: "Latency", align: "right" as const, fmt: fmt.ms },
  { key: "inTok", label: "In tok", align: "right" as const, fmt: fmt.int },
  { key: "outTok", label: "Out tok", align: "right" as const, fmt: fmt.int },
  { key: "cacheRead", label: "Cache read", align: "right" as const, fmt: fmt.int },
  { key: "cost", label: "Cost", align: "right" as const, fmt: fmt.usd, render: (v: number, r: any) => <span title={r.costSource === "gateway" ? "Reported by gateway" : r.costSource === "estimated" ? "Estimated from price table" : "Gateway reported no cost for this model"}>{fmt.usd(v)}{r.costSource === "gateway" ? " ✓" : ""}</span> },
  { key: "errorType", label: "Error" },
  { key: "backend", label: "Backend" },
  { key: "traceId", label: "Trace ID", fmt: (v: string) => v.slice(0, 12) + "…" },
];

export default function Requests({ onTrace }: { onTrace: (id: string) => void }) {
  const { f, tick } = useFilters();
  const { data, error, loading } = useApi<any>("/api/requests", f, { limit: "2000" }, tick);
  return (
    <>
      <Status loading={loading} error={error} />
      {data && (
        <DataTable name="requests" title="Request explorer" subtitle={`showing ${data.rows.length} of ${data.total.toLocaleString()} · click a row for the full trace`}
          cols={requestCols} rows={data.rows} pageSize={25} onRowClick={(r: any) => onTrace(r.traceId)}
          actions={<a className="btn" href={`/api/export/requests.csv?${toQuery(f)}`}>⭳ Full CSV (server)</a>} />
      )}
    </>
  );
}

const messageText = (c: any): string => {
  if (c == null) return "";
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((p) => (typeof p === "string" ? p : p.text ?? p.thinking ?? (p.type === "tool_use" ? `[tool_use ${p.name}] ${JSON.stringify(p.input)}` : p.type === "tool_result" ? `[tool_result] ${messageText(p.content)}` : JSON.stringify(p)))).join("\n");
  return c.text ?? JSON.stringify(c);
};

export function Conversation({ id, self }: { id: string; self?: boolean }) {
  const [st, setSt] = useState<{ data: any; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  useEffect(() => {
    api(self ? `/api/me/trace/${id}/conversation` : `/api/trace/${id}/conversation`).then(
      (data) => setSt({ data, error: null, loading: false }), (e) => setSt({ data: null, error: e.message, loading: false }));
  }, [id, self]);
  const d = st.data;
  if (st.loading || st.error) return <Status loading={st.loading} error={st.error} />;
  const msgs: { role: string; text: string }[] = [];
  if (d?.input?.system) msgs.push({ role: "system", text: messageText(d.input.system) });
  (d?.input?.messages ?? []).forEach((m: any) => msgs.push({ role: m.role ?? "user", text: messageText(m.content) }));
  const out = d?.output;
  const outParts: any[] = Array.isArray(out?.content) ? out.content : Array.isArray(out) ? out : out ? [out] : [];
  return (
    <div className="convo">
      {d?.input && <div className="muted small">Model: {d.input.model ?? "?"} · max_tokens: {d.input.max_tokens ?? "?"}</div>}
      {msgs.length === 0 && !outParts.length && <div className="banner">No prompt/response body was logged for this trace (the gateway only logs bodies when content logging is enabled).</div>}
      {msgs.map((m, i) => <div key={i} className={`msg ${m.role}`}><div className="msg-role">{m.role}</div><pre>{m.text}</pre></div>)}
      {outParts.map((p, i) => (
        <div key={`o${i}`} className={`msg assistant ${p.type === "thinking" ? "thinking" : ""}`}>
          <div className="msg-role">{p.type === "thinking" ? "assistant (thinking)" : "assistant"}</div>
          <pre>{messageText(p.text ?? p.thinking ?? p.content ?? p)}</pre>
        </div>
      ))}
    </div>
  );
}

function Waterfall({ spans }: { spans: any[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const rows = useMemo(() => {
    const t0 = Math.min(...spans.map((s) => Date.parse(s.ts)));
    const t1 = Math.max(...spans.map((s) => Date.parse(s.endTime ?? s.ts) || Date.parse(s.ts) + Number(s.DurationMs)));
    const total = Math.max(1, t1 - t0);
    const byParent = new Map<string, any[]>();
    spans.forEach((s) => (byParent.get(s.ParentSpanId ?? "") ?? byParent.set(s.ParentSpanId ?? "", []).get(s.ParentSpanId ?? "")!).push(s));
    const ids = new Set(spans.map((s) => s.SpanId));
    const out: { s: any; depth: number; left: number; width: number }[] = [];
    const walk = (parent: string, depth: number) => {
      (byParent.get(parent) ?? []).sort((a, b) => a.ts.localeCompare(b.ts)).forEach((s) => {
        const start = Date.parse(s.ts) - t0, dur = Number(s.DurationMs) || 0;
        out.push({ s, depth, left: (start / total) * 100, width: Math.max(0.6, (dur / total) * 100) });
        walk(s.SpanId, depth + 1);
      });
    };
    walk("", 0);
    spans.filter((s) => s.ParentSpanId && !ids.has(s.ParentSpanId) && !out.some((o) => o.s === s)).forEach((s) => {
      out.push({ s, depth: 0, left: ((Date.parse(s.ts) - t0) / total) * 100, width: Math.max(0.6, ((Number(s.DurationMs) || 0) / total) * 100) });
    });
    return { out, total };
  }, [spans]);
  return (
    <div className="wf">
      <div className="muted small">Total {fmt.ms(rows.total)} · policy spans in amber/red, errors in red</div>
      {rows.out.map(({ s, depth, left, width }) => {
        const isPolicy = s.Name.startsWith("policy ");
        const err = s.StatusCode === "Error";
        const cls = err ? "bad" : isPolicy ? "warn" : s.Kind === "Client" ? "ok" : "info";
        return (
          <div key={s.SpanId}>
            <div className="wf-row" onClick={() => setOpen(open === s.SpanId ? null : s.SpanId)}>
              <div className="wf-name" style={{ paddingLeft: depth * 14 }} title={s.Name}>{isPolicy ? "🛡 " : ""}{s.Name}</div>
              <div className="wf-track"><div className={`wf-bar ${cls}`} style={{ left: `${left}%`, width: `${width}%` }} /></div>
              <div className="wf-dur">{fmt.ms(Number(s.DurationMs))}</div>
            </div>
            {open === s.SpanId && (
              <div className="wf-detail">
                {s.StatusMessage && <div className="bad-text small">{s.StatusMessage}</div>}
                <pre>{JSON.stringify(s.Attributes, null, 2)}</pre>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function TraceDrawer({ id, onClose, self }: { id: string; onClose: () => void; self?: boolean }) {
  const [tab, setTab] = useState<"overview" | "waterfall" | "conversation" | "raw">("overview");
  const { data, error, loading } = useApi<any>(`/api/trace/${id}`, undefined, {}, 0);
  const spans: any[] = data?.spans ?? [];
  const root = spans.find((s) => s.Kind === "Server");
  const a = root?.Attributes ?? {};
  const policies = spans.filter((s) => s.Name.startsWith("policy "));
  const backends = spans.filter((s) => s.Attributes?.["azure.ai_gateway.routing.backend"]);
  return (
    <div className="drawer-bg" onClick={onClose}>
      <aside className="drawer wide" onClick={(e) => e.stopPropagation()}>
        <header className="row between"><h3>Trace <code>{id}</code></h3><button className="btn" onClick={onClose}>✕</button></header>
        <Tabs value={tab} onChange={setTab} items={[["overview", "Overview"], ["waterfall", "Waterfall"], ["conversation", "Conversation"], ["raw", "Raw spans"]]} />
        {tab !== "conversation" && <Status loading={loading} error={error} />}
        {tab === "overview" && root && (
          <div className="trace-sum">
            <div className="kv"><span>Request</span><b>{root.Name}</b></div>
            <div className="kv"><span>Status</span><Pill tone={a["http.response.status_code"] < 400 ? "ok" : a["http.response.status_code"] === 429 ? "warn" : "bad"}>{a["http.response.status_code"] ?? "?"}</Pill></div>
            <div className="kv"><span>Time</span><b>{fmt.dt(root.ts)}</b></div>
            <div className="kv"><span>Duration</span><b>{fmt.ms(Number(root.DurationMs))}</b></div>
            <div className="kv"><span>Alias requested</span><b>{a["gen_ai.request.model"]}</b></div>
            <div className="kv"><span>Caller oid</span><b>{a["azure.ai_gateway.identity.claims.oid"] ?? "(API key)"}</b></div>
            <div className="kv"><span>App (azp)</span><b>{a["azure.ai_gateway.identity.claims.azp"] ?? "—"}</b></div>
            {a["error.type"] && <div className="kv"><span>Error</span><b className="bad-text">{a["error.type"]}</b></div>}
            <h4>Policy evaluation ({policies.length})</h4>
            {policies.length === 0 && <div className="muted small">No policy spans.</div>}
            {policies.map((p) => {
              let cfg: any = {};
              try { cfg = JSON.parse(p.Attributes["azure.ai_gateway.policy.configuration"] ?? "{}"); } catch { /* ignore */ }
              const hit = p.StatusCode === "Error";
              return (
                <div key={p.SpanId} className={`pol-row ${hit ? "hit" : ""}`}>
                  <Pill tone={hit ? "bad" : "ok"}>{hit ? "BLOCKED" : "passed"}</Pill>
                  <b>{p.Attributes["azure.ai_gateway.policy.type"] ?? p.Name}</b>
                  <span className="muted small">{cfg.amount != null ? `$${cfg.amount}` : cfg.count != null ? `${cfg.count} tokens` : cfg.callsPerPeriod != null ? `${cfg.callsPerPeriod} calls` : ""}{cfg.period ? ` / ${cfg.period}` : ""}{cfg.counterKey ? ` · key ${[].concat(cfg.counterKey).join(",")}` : ""}</span>
                  {hit && <span className="bad-text small">{p.Attributes["error.type"]}</span>}
                </div>
              );
            })}
            <h4>Routing / backend attempts ({backends.length})</h4>
            {backends.map((b) => (
              <div key={b.SpanId} className="pol-row">
                <Pill tone={Number(b.Attributes["http.response.status_code"]) >= 400 || b.Attributes["azure.ai_gateway.routing.failure.type"] ? "bad" : "ok"}>attempt {b.Attributes["azure.ai_gateway.routing.attempt"] ?? "?"}</Pill>
                <b>{b.Attributes["azure.ai_gateway.routing.backend"]}</b>
                <span className="muted small">{b.Attributes["gen_ai.provider.name"] ?? ""} · circuit {b.Attributes["azure.ai_gateway.routing.circuit.state"] ?? "?"} · {fmt.ms(Number(b.DurationMs))}</span>
                {b.Attributes["azure.ai_gateway.routing.failure.type"] && <span className="bad-text small">{b.Attributes["azure.ai_gateway.routing.failure.type"]}</span>}
              </div>
            ))}
          </div>
        )}
        {tab === "waterfall" && spans.length > 0 && <Waterfall spans={spans} />}
        {tab === "conversation" && <Conversation id={id} />}
        {tab === "raw" && spans.map((s, i) => <details key={i} className="span"><summary>{s.Name} <span className="muted small">· {s.Kind} · {fmt.ms(Number(s.DurationMs))}</span></summary><pre>{JSON.stringify(s.Attributes, null, 2)}</pre></details>)}
        {data && spans.length === 0 && <div className="banner">No spans (mock mode or trace expired).</div>}
      </aside>
    </div>
  );
}
