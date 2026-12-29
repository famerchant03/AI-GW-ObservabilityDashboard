import { useEffect, useRef, useState } from "react";
import { MultiSelect, ReportCtx } from "./components/ui";
import { Logo } from "./components/Logo";
import { exportPageCsv, exportPagePdf } from "./report";
import { api, DEFAULT_FILTERS, FilterCtx, FilterState, Meta, NavCtx, RANGE_PRESETS } from "./lib";
import Live from "./pages/Live";
import Reports from "./pages/Reports";
import Backends from "./pages/Backends";
import Errors from "./pages/Errors";
import Costs from "./pages/Costs";
import Groups from "./pages/Groups";
import IdentityDetail from "./pages/IdentityDetail";
import MyUsage from "./pages/MyUsage";
import Settings from "./pages/Settings";
import Overview from "./pages/Overview";
import Policies from "./pages/Policies";
import PolicyUsage from "./pages/PolicyUsage";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { signOut } from "./auth";
import Requests, { TraceDrawer } from "./pages/Requests";
import Usage from "./pages/Usage";
import Users from "./pages/Users";

const NAV: { section: string; items: [string, string, string][] }[] = [
  { section: "Monitor", items: [["live", "🟢", "Live"], ["overview", "📊", "Overview"], ["costs", "💲", "Cost analytics"], ["usage", "👥", "Usage & chargeback"], ["groups", "🧩", "Groups"], ["users", "🧑‍💼", "Users"], ["reports", "📑", "Reports"]] },
  { section: "Govern", items: [["policies", "🛡", "Policies & limits"], ["policyusage", "📈", "Policy usage"], ["me", "🙋", "Self-service preview"]] },
  { section: "Operate", items: [["backends", "🧭", "Backends & routing"], ["errors", "🚨", "Errors & throttling"], ["requests", "🔎", "Request explorer"]] },
  { section: "Admin", items: [["settings", "⚙", "Settings"]] },
];
const PAGES = [...NAV.flatMap((n) => n.items), ["identity", "👤", "Identity detail"] as [string, string, string]];
const load = (): FilterState => {
  try { return { ...DEFAULT_FILTERS, ...JSON.parse(localStorage.getItem("filters") ?? "{}") }; } catch { return DEFAULT_FILTERS; }
};

export default function App({ me }: { me?: { name: string; admin: boolean; reader?: boolean } }) {
  const readerOnly = !!me && !me.admin;
  const [page, setPage] = useState<string>(location.hash.slice(1).replace(/^identity$/, "") || "live");
  const [f, setF] = useState<FilterState>(load);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [tick, setTick] = useState(0);
  const [auto, setAuto] = useState(false);
  const [trace, setTrace] = useState<string | null>(null);
  const [identityId, setIdentityId] = useState<string | null>(null);
  const [prev, setPrev] = useState("overview");
  const openIdentity = (id: string) => { if (page !== "identity") setPrev(page); setIdentityId(id); setPage("identity"); };
  const [dark, setDark] = useState(localStorage.getItem("theme") !== "light");

  useEffect(() => { location.hash = page; }, [page]);
  useEffect(() => { localStorage.setItem("filters", JSON.stringify(f)); }, [f]);
  useEffect(() => { document.documentElement.dataset.theme = dark ? "dark" : "light"; localStorage.setItem("theme", dark ? "dark" : "light"); }, [dark]);
  useEffect(() => {
    api<Meta>("/api/meta", f).then(setMeta).catch(() => setMeta(null));
  }, [f.range, f.from, f.to, tick]);
  useEffect(() => {
    if (!auto) return;
    const t = setInterval(() => setTick((x) => x + 1), 30_000);
    return () => clearInterval(t);
  }, [auto]);

  const set = <K extends keyof FilterState>(k: K, v: FilterState[K]) => setF((s) => ({ ...s, [k]: v }));
  const reportRef = useRef(new Map<symbol, { label: string; data: any }>());
  const pageTitle = page === "identity" ? "Identity detail" : PAGES.find((p) => p[0] === page)?.[2] ?? page;
  const reportSub = `Generated ${new Date().toLocaleString()} · range: ${f.range === "custom" ? `${f.from} to ${f.to}` : f.range}` +
    (["identity", "group", "model", "alias", "apiKey", "backend", "statusClass"] as const).filter((k) => f[k].length).map((k) => ` · ${k}: ${f[k].join("|")}`).join("");
  const opts = (xs: string[] = []) => xs.map((x) => ({ value: x, label: x }));
  const activeCount = (["identity", "group", "model", "alias", "apiKey", "backend", "statusClass"] as const).filter((k) => f[k].length).length;

  return (
    <FilterCtx.Provider value={{ f, meta, tick }}>
      <NavCtx.Provider value={{ openIdentity, refreshMeta: () => setTick((x) => x + 1) }}>
      <div className="shell">
        <nav className="side">
          <div className="brand" style={{ display: "flex", alignItems: "center", gap: 10 }}><Logo size={30} /><div>AI Gateway<br /><span>Observability</span></div></div>
          {me && <div className="whoami small">{me.name}<br /><span className="muted">{me.admin ? "Admin" : "Reader (no prompts)"}</span></div>}
          {PAGES.filter(([k]) => !(readerOnly && (k === "settings" || k === "me"))).map(([k, ico, label]) => (
            <button key={k} className={page === k ? "on" : ""} onClick={() => setPage(k)}><span>{ico}</span>{label}</button>
          ))}
          <div className="grow" />
          {meta?.mock && <div className="mock-badge">MOCK DATA</div>}
          <button onClick={() => setDark(!dark)}>{dark ? "☀ Light" : "🌙 Dark"} theme</button>
          {me && <button onClick={() => signOut()}>⎋ Sign out</button>}
        </nav>
        <main>
          <div className="filterbar">
            <select value={f.range} onChange={(e) => set("range", e.target.value)}>
              {RANGE_PRESETS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            {f.range === "custom" && (
              <>
                <input type="datetime-local" value={f.from} onChange={(e) => set("from", e.target.value)} />
                <span className="muted">→</span>
                <input type="datetime-local" value={f.to} onChange={(e) => set("to", e.target.value)} />
              </>
            )}
            <MultiSelect label="Identity" options={meta?.identities ?? []} value={f.identity} onChange={(v) => set("identity", v)} />
            <MultiSelect label="Group" options={opts(meta?.groups)} value={f.group} onChange={(v) => set("group", v)} />
            <MultiSelect label="Model" options={opts(meta?.models)} value={f.model} onChange={(v) => set("model", v)} />
            <MultiSelect label="Alias" options={opts(meta?.aliases)} value={f.alias} onChange={(v) => set("alias", v)} />
            <MultiSelect label="API key" options={opts(meta?.apiKeys)} value={f.apiKey} onChange={(v) => set("apiKey", v)} />
            <MultiSelect label="Backend" options={opts(meta?.backends)} value={f.backend} onChange={(v) => set("backend", v)} />
            <MultiSelect label="Status" options={opts(meta?.statusClasses)} value={f.statusClass} onChange={(v) => set("statusClass", v)} />
            {activeCount > 0 && <button className="btn" onClick={() => setF({ ...DEFAULT_FILTERS, range: f.range, from: f.from, to: f.to })}>Reset filters ({activeCount})</button>}
            <div className="grow" />
            <label className="small"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Auto-refresh 30s</label>
            <button className="btn" onClick={() => setTick(tick + 1)}>⟳ Refresh</button>
            <button className="btn" title="Full report of this page: every table and chart dataset, as PDF" onClick={() => exportPagePdf(pageTitle, reportSub, [...reportRef.current.values()])}>⭳ Report PDF</button>
            <button className="btn" title="Full report of this page: one CSV per table/chart, zipped" onClick={() => exportPageCsv(pageTitle, [...reportRef.current.values()])}>⭳ Report CSV</button>
          </div>
          <div className="page">
            <ReportCtx.Provider value={reportRef}>
            <ErrorBoundary key={page}>
            <h1>{pageTitle}</h1>
            {page === "live" && <Live onTrace={setTrace} />}
            {page === "reports" && <Reports />}
            {page === "overview" && <Overview />}
            {page === "usage" && <Usage />}
            {page === "costs" && <Costs />}
            {page === "groups" && <Groups />}
            {page === "users" && <Users />}
            {page === "identity" && identityId && <IdentityDetail id={identityId} onBack={() => setPage(prev)} onTrace={setTrace} />}
            {page === "policies" && <Policies onTrace={setTrace} />}
            {page === "policyusage" && <PolicyUsage />}
            {page === "backends" && <Backends />}
            {page === "errors" && <Errors onTrace={setTrace} />}
            {page === "requests" && <Requests onTrace={setTrace} />}
            {page === "me" && <MyUsage />}
            {page === "settings" && !readerOnly && <Settings />}
            </ErrorBoundary>
            </ReportCtx.Provider>
          </div>
        </main>
        {trace && <TraceDrawer id={trace} onClose={() => setTrace(null)} />}
      </div>
    </NavCtx.Provider>
    </FilterCtx.Provider>
  );
}
