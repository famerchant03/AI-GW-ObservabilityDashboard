import { createContext, Fragment, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Col, exportCsv, exportPdf } from "../export";

export function MultiSelect(props: {
  label: string;
  options: { value: string; label: string }[];
  value: string[];
  onChange: (v: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);
  const shown = props.options.filter((o) => o.label.toLowerCase().includes(q.toLowerCase()));
  const toggle = (v: string) => props.onChange(props.value.includes(v) ? props.value.filter((x) => x !== v) : [...props.value, v]);
  const summary = props.value.length === 0 ? "All" : props.value.length === 1
    ? props.options.find((o) => o.value === props.value[0])?.label ?? props.value[0] : `${props.value.length} selected`;
  return (
    <div className="ms" ref={ref}>
      <button className={`ms-btn ${props.value.length ? "active" : ""}`} onClick={() => setOpen(!open)}>
        <span className="ms-label">{props.label}</span>
        <span className="ms-val">{summary}</span>
        <span>▾</span>
      </button>
      {open && (
        <div className="ms-pop">
          <input autoFocus placeholder={`Search ${props.label.toLowerCase()}…`} value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="ms-actions">
            <button onClick={() => props.onChange(shown.map((o) => o.value))}>Select all{q ? " shown" : ""}</button>
            <button onClick={() => props.onChange([])}>Clear</button>
          </div>
          <div className="ms-list">
            {shown.length === 0 && <div className="muted pad">No options</div>}
            {shown.map((o) => (
              <label key={o.value} className="ms-item">
                <input type="checkbox" checked={props.value.includes(o.value)} onChange={() => toggle(o.value)} />
                <span title={o.value}>{o.label}</span>
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// Finds the first array of plain-object rows passed as `data` to a chart anywhere inside a Card's children.
function findChartData(node: React.ReactNode): Record<string, any>[] | null {
  let found: Record<string, any>[] | null = null;
  const walk = (n: React.ReactNode) => {
    if (found || !n) return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (typeof n !== "object" || !("props" in (n as object))) return;
    const p = (n as React.ReactElement<any>).props;
    if (Array.isArray(p?.data) && p.data.length && typeof p.data[0] === "object") { found = p.data; return; }
    walk(p?.children);
  };
  walk(node);
  return found;
}

const humanize = (k: string) => k.replace(/([A-Z])/g, " $1").replace(/^./, (s) => s.toUpperCase());

function chartExport(title: string, rows: Record<string, any>[]) {
  const keys = Object.keys(rows[0]).filter((k) => rows.some((r) => r[k] == null || typeof r[k] !== "object"));
  const cols: Col[] = keys.map((k) => ({
    key: k, label: humanize(k),
    fmt: (v) => (typeof v === "number" ? String(Math.round(v * 10000) / 10000) : String(v ?? "")),
    align: typeof rows[0][k] === "number" ? "right" : "left",
  }));
  return { cols, name: title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "chart" };
}

export function Card(props: { title?: string; sub?: string; actions?: React.ReactNode; children: React.ReactNode; className?: string; noExport?: boolean; exportRows?: Record<string, any>[] }) {
  const data = props.noExport || !props.title ? null : props.exportRows ?? findChartData(props.children);
  const ex = data ? chartExport(props.title!, data) : null;
  return (
    <section className={`card ${props.className ?? ""}`}>
      {(props.title || props.actions) && (
        <header>
          <div>
            <h3>{props.title}</h3>
            {props.sub && <div className="muted small">{props.sub}</div>}
          </div>
          <div className="row">
            {props.actions}
            {ex && data && (
              <>
                <button className="btn" title="Export chart data" onClick={() => exportCsv(ex.name, ex.cols, data)}>⭳ CSV</button>
                <button className="btn" title="Export chart data" onClick={() => exportPdf(ex.name, props.title!, `Generated ${new Date().toLocaleString()}`, ex.cols, data)}>⭳ PDF</button>
              </>
            )}
          </div>
        </header>
      )}
      {props.children}
    </section>
  );
}
export function Sparkline({ data, color = "var(--accent)" }: { data: number[]; color?: string }) {
  if (data.length < 2) return null;
  const max = Math.max(...data, 1e-9), w = 100, h = 28;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * w},${h - 2 - (v / max) * (h - 4)}`);
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
      <polygon points={`0,${h} ${pts.join(" ")} ${w},${h}`} fill={color} opacity={0.15} />
      <polyline points={pts.join(" ")} fill="none" stroke={color} strokeWidth={1.6} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function Gauge({ pct, label, sub, warn = 0.8 }: { pct: number; label: string; sub?: string; warn?: number }) {
  const p = Math.max(0, pct), r = 38, c = 2 * Math.PI * r;
  const color = p >= 1 ? "var(--bad)" : p >= warn ? "var(--warn)" : "var(--ok)";
  return (
    <div className="gauge">
      <svg viewBox="0 0 100 100" width={96} height={96}>
        <circle cx={50} cy={50} r={r} fill="none" stroke="var(--border)" strokeWidth={10} />
        <circle cx={50} cy={50} r={r} fill="none" stroke={color} strokeWidth={10} strokeLinecap="round"
          strokeDasharray={`${Math.min(1, p) * c} ${c}`} transform="rotate(-90 50 50)" />
        <text x={50} y={55} textAnchor="middle" fontSize={17} fontWeight={700} fill="var(--text)">{Math.round(p * 100)}%</text>
      </svg>
      <div className="gauge-label"><b>{label}</b>{sub && <div className="muted small">{sub}</div>}</div>
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: [T, string][] }) {
  return (
    <div className="seg">
      {items.map(([k, l]) => <button key={k} className={value === k ? "on" : ""} onClick={() => onChange(k)}>{l}</button>)}
    </div>
  );
}

export function Kpi(props: { label: string; value: string; delta?: number | null; goodWhenUp?: boolean; sub?: string; tone?: "ok" | "warn" | "bad"; spark?: number[]; icon?: string }) {
  const d = props.delta;
  const good = d == null ? null : props.goodWhenUp === false ? d <= 0 : d >= 0;
  const color = props.tone === "bad" ? "var(--bad)" : props.tone === "warn" ? "var(--warn)" : props.tone === "ok" ? "var(--ok)" : "var(--accent)";
  return (
    <div className={`kpi ${props.tone ?? ""}`}>
      <div className="kpi-label">{props.icon && <span className="kpi-ico">{props.icon}</span>}{props.label}</div>
      <div className="kpi-value">{props.value}</div>
      <div className="kpi-sub">
        {d != null && isFinite(d) && Math.abs(d) > 0.0005 && (
          <span className={good ? "up-good" : "up-bad"}>{d >= 0 ? "▲" : "▼"} {(Math.abs(d) * 100).toFixed(1)}%</span>
        )}
        {props.sub && <span className="muted"> {props.sub}</span>}
      </div>
      {props.spark && <Sparkline data={props.spark} color={color} />}
    </div>
  );
}

export function Pill(props: { tone: "ok" | "warn" | "bad" | "info" | "muted"; children: React.ReactNode }) {
  return <span className={`pill ${props.tone}`}>{props.children}</span>;
}

export function Bar(props: { pct: number; warn?: number }) {
  const p = Math.max(0, props.pct);
  const tone = p >= 1 ? "bad" : p >= (props.warn ?? 0.8) ? "warn" : "ok";
  return (
    <div className="bar" title={`${(p * 100).toFixed(1)}%`}>
      <div className={`bar-fill ${tone}`} style={{ width: `${Math.min(100, p * 100)}%` }} />
    </div>
  );
}

// Compact, borderless table used inside expanded rows.
export function MiniTable({ title, cols, rows }: { title: string; cols: Col<any>[]; rows: any[] }) {
  return (
    <div>
      <div className="mini-title">{title}</div>
      <div className="tbl-wrap">
        <table className="tbl mini">
          <thead><tr>{cols.map((c) => <th key={c.key} className={c.align === "right" ? "r" : ""}>{c.label}</th>)}</tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={cols.length} className="muted center">No data</td></tr>}
            {rows.map((r, i) => (
              <tr key={i}>{cols.map((c) => <td key={c.key} className={c.align === "right" ? "r" : ""} style={{ whiteSpace: "normal" }}>{c.render ? c.render(r[c.key], r) : c.fmt ? c.fmt(r[c.key], r) : String(r[c.key] ?? "")}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function DataTable<T extends Record<string, any>>(props: {
  name: string;
  title: string;
  subtitle?: string;
  cols: Col<T>[];
  rows: T[];
  pageSize?: number;
  onRowClick?: (r: T) => void;
  searchable?: boolean;
  actions?: React.ReactNode;
  detail?: (r: T) => React.ReactNode;
}) {
  const [expanded, setExpanded] = useState<Set<T>>(new Set());
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const size = props.pageSize ?? 15;
  const rows = useMemo(() => {
    let r = props.rows;
    if (q) {
      const needle = q.toLowerCase();
      r = r.filter((row) => props.cols.some((c) => String(c.fmt ? c.fmt(row[c.key], row) : row[c.key] ?? "").toLowerCase().includes(needle)));
    }
    if (sort) {
      r = [...r].sort((a, b) => {
        const x = a[sort.key], y = b[sort.key];
        return (typeof x === "number" && typeof y === "number" ? x - y : String(x ?? "").localeCompare(String(y ?? ""))) * sort.dir;
      });
    }
    return r;
  }, [props.rows, q, sort, props.cols]);
  useEffect(() => setPage(0), [q, props.rows]);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const slice = rows.slice(page * size, page * size + size);
  const sub = `${props.subtitle ?? ""}`;
  return (
    <Card
      title={props.title}
      sub={`${rows.length.toLocaleString()} rows${sub ? " · " + sub : ""}`}
      actions={
        <>
          {props.actions}
          {props.searchable !== false && <input className="search" placeholder="Filter rows…" value={q} onChange={(e) => setQ(e.target.value)} />}
          <button className="btn" onClick={() => exportCsv(props.name, props.cols, rows)}>⭳ CSV</button>
          <button className="btn" onClick={() => exportPdf(props.name, props.title, `Generated ${new Date().toLocaleString()} · ${rows.length} rows`, props.cols, rows)}>⭳ PDF</button>
        </>
      }
    >
      <div className="tbl-wrap">
        <table className="tbl">
          <thead>
            <tr>
              <th style={{ width: 24 }} />
              {props.cols.map((c) => (
                <th key={c.key} className={c.align === "right" ? "r" : ""} onClick={() => setSort(sort && sort.key === c.key ? { key: c.key, dir: (-sort.dir as 1 | -1) } : { key: c.key, dir: -1 })}>
                  {c.label}{sort && sort.key === c.key ? (sort.dir === 1 ? " ▲" : " ▼") : ""}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {slice.length === 0 && <tr><td colSpan={props.cols.length + 1} className="muted center">No data for the selected filters</td></tr>}
            {slice.map((r, i) => {
              const open = expanded.has(r);
              const toggle = (e: React.MouseEvent) => { e.stopPropagation(); setExpanded((s) => { const n = new Set(s); if (n.has(r)) n.delete(r); else n.add(r); return n; }); };
              return (
                <Fragment key={i}>
                  <tr onClick={() => props.onRowClick?.(r)} className={props.onRowClick ? "click" : ""}>
                    <td className="expcell"><button className="exp" title={open ? "Collapse" : "Show full details"} onClick={toggle}>{open ? "▾" : "▸"}</button></td>
                    {props.cols.map((c) => (
                      <td key={c.key} className={c.align === "right" ? "r" : ""}>
                        {c.render ? c.render(r[c.key], r) : c.fmt ? c.fmt(r[c.key], r) : String(r[c.key] ?? "")}
                      </td>
                    ))}
                  </tr>
                  {open && (
                    <tr className="detail"><td colSpan={props.cols.length + 1}>
                      {props.detail ? props.detail(r) : null}
                      <div className="kv">
                        {props.cols.map((c) => (
                          <div key={c.key}><span className="muted">{c.label}</span><b>{String(c.fmt ? c.fmt(r[c.key], r) : r[c.key] ?? "")}</b></div>
                        ))}
                      </div>
                    </td></tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="pager">
          <button className="btn" disabled={page === 0} onClick={() => setPage(page - 1)}>‹ Prev</button>
          <span className="muted small">Page {page + 1} / {pages}</span>
          <button className="btn" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>Next ›</button>
        </div>
      )}
    </Card>
  );
}

// Collects the data behind whatever is on screen so the header "Report" buttons can export it all.
export const ReportCtx = createContext<{ current: Map<symbol, { label: string; data: any }> } | null>(null);
const NOT_REPORTED = /\/api\/(meta|me\/whoami|auth|system|trace|health)/;

export function useApi<T>(path: string, f: Parameters<typeof import("../lib").api>[1], extra: Record<string, string> = {}, tick = 0) {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const key = JSON.stringify([path, f, extra, tick]);
  const reg = useContext(ReportCtx);
  const id = useRef(Symbol()).current;
  useEffect(() => {
    if (!reg || NOT_REPORTED.test(path)) return;
    if (state.data) reg.current.set(id, { label: path.replace(/^\/api\//, "").replace(/\//g, " › ") + (extra.preset || extra.dim ? ` (${Object.values(extra).join(", ")})` : ""), data: state.data });
    return () => { reg.current.delete(id); };
  }, [state.data]);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    import("../lib").then(({ api }) => api<T>(path, f, extra)).then(
      (data) => alive && setState({ data, error: null, loading: false }),
      (e) => alive && setState({ data: null, error: String(e.message ?? e), loading: false }),
    );
    return () => { alive = false; };
  }, [key]);
  return state;
}

export function Status(props: { loading: boolean; error: string | null; empty?: boolean }) {
  if (props.error) return <div className="banner bad">⚠ {props.error}</div>;
  if (props.loading) return <div className="banner">Loading from Log Analytics…</div>;
  return null;
}
