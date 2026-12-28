import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, DataTable, Kpi, MiniTable, Pill, Sparkline, Status, useApi } from "../components/ui";
import { fmt, useFilters, useNav } from "../lib";
import { COLORS, tt } from "./Overview";
import { modelCols } from "./Groups";

const initials = (n: string) => (n.match(/[A-Za-z0-9]+/g) ?? ["?"]).slice(0, 2).map((s) => s[0].toUpperCase()).join("");

export default function Users() {
  const { f, tick } = useFilters();
  const nav = useNav();
  const { data, error, loading } = useApi<any>("/api/users", f, {}, tick);
  if (!data) return <Status loading={loading} error={error} />;
  const users: any[] = data.users;
  const real = users.filter((u) => u.kind === "User");
  const top = users.slice(0, 10);

  return (
    <>
      <Status loading={loading} error={error} />
      <div className="kpis">
        <Kpi icon="👤" label="Callers" value={fmt.int(users.length)} sub={`${real.length} users · ${users.length - real.length} keys / anonymous`} />
        <Kpi icon="💲" label="Total spend" value={fmt.usd(data.total)} />
        <Kpi icon="🏆" label="Top spender" value={users[0]?.name ?? "—"} sub={users[0] ? `${fmt.usd(users[0].cost)} · ${fmt.pct(users[0].share)}` : ""} />
        <Kpi icon="🚨" label="Callers with errors" value={fmt.int(users.filter((u) => u.errorRate > 0.05).length)} sub="error rate above 5%" />
      </div>

      <Card title="Top callers by spend" sub="Click a bar to open the full user view">
        <ResponsiveContainer width="100%" height={Math.max(180, top.length * 32)}>
          <BarChart data={top} layout="vertical" margin={{ left: 20 }}>
            <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" horizontal={false} />
            <XAxis type="number" fontSize={11} tickFormatter={(v) => `$${v}`} /><YAxis type="category" dataKey="name" width={150} fontSize={11} />
            <Tooltip {...tt} formatter={(v: number) => fmt.usd(v)} />
            <Bar dataKey="cost" name="Cost" radius={[0, 6, 6, 0]} cursor="pointer" onClick={(d: any) => nav.openIdentity(d.identity)}>
              {top.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </Card>

      <DataTable name="users" title="All users" subtitle="expand a row (▸) for usage per model and alias · click a row for the full identity view" onRowClick={(r) => nav.openIdentity(r.identity)} cols={[
        { key: "name", label: "User", render: (_: any, r: any) => <span className="who"><i className="avatar sm">{initials(r.name)}</i>{r.name}</span> },
        { key: "kind", label: "Type" },
        { key: "group", label: "Group", fmt: (_: any, r: any) => (r.groups.length ? r.groups.join(", ") : r.group) },
        { key: "requests", label: "Requests", align: "right", fmt: fmt.int },
        { key: "totalTokens", label: "Tokens", align: "right", fmt: fmt.int },
        { key: "cost", label: "Cost", align: "right", fmt: fmt.usd },
        { key: "share", label: "Share", align: "right", fmt: fmt.pct },
        { key: "errorRate", label: "Error rate", align: "right", fmt: fmt.pct },
        { key: "throttled", label: "429s", align: "right", fmt: fmt.int },
        { key: "p95", label: "p95", align: "right", fmt: fmt.ms },
        { key: "lastSeen", label: "Last seen", fmt: (v: string) => (v ? fmt.dt(v) : "") },
      ]} rows={users} detail={(u: any) => (
        <div style={{ marginBottom: 10 }}>
          <div className="row between" style={{ marginBottom: 8 }}>
            <div className="muted small">{u.upn || u.identity}</div>
            <div className="row">{(u.groups.length ? u.groups : [u.group]).map((g: string) => <Pill key={g} tone="info">{g}</Pill>)}</div>
            <Sparkline data={u.series.map((s: any) => s.cost)} color={COLORS[0]} />
          </div>
          <div className="grid2">
            <MiniTable title="Usage by model" cols={modelCols} rows={u.byModel} />
            <MiniTable title="Usage by alias" cols={modelCols.map((c) => (c.key === "key" ? { ...c, label: "Alias" } : c))} rows={u.byAlias} />
          </div>
        </div>
      )} />
    </>
  );
}
