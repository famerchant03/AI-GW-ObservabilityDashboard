import { useState } from "react";
import { Bar, Card, DataTable, Empty, Gauge, Kpi, Pill, Status, Tabs, useApi } from "../components/ui";
import { fmt, useFilters } from "../lib";
import { limitText, val } from "./Policies";

const typeLabel = (t: string) => (t === "costLimit" ? "Cost limit" : t === "tokenLimit" ? "Token limit" : t === "requestRateLimit" ? "Rate limit" : t);
const tone = (pct: number) => (pct >= 1 ? "bad" : pct >= 0.8 ? "warn" : "ok");
const statusTone: Record<string, "bad" | "warn" | "ok" | "muted"> = { over: "bad", near: "warn", active: "ok", idle: "muted" };
const names = (p: any) => p.targets.map((t: any) => t.name).join(", ");

const ovRows = (ps: any[]) =>
  ps.flatMap((p) => (p.overrideUsers ?? []).map((o: any) => ({
    user: o.name || o.identity, identity: o.identity, upn: o.upn, group: o.group,
    policy: `${typeLabel(p.type)} · ${names(p)}`, defaultLimit: val(p.unit, o.defaultLimit) + (p.unit === "USD" ? "" : " " + p.unit) + " / " + p.period,
    overrideLimit: o.overrideLimit == null ? "see note" : val(p.unit, o.overrideLimit) + (p.unit === "USD" ? "" : " " + p.unit) + " / " + p.period,
    source: o.source, note: o.note,
  })));
const ovCols = [
  { key: "user", label: "User / API key" },
  { key: "identity", label: "Identity" },
  { key: "group", label: "Group" },
  { key: "policy", label: "Policy", render: (v: string) => <span className="clip" title={v}>{v}</span> },
  { key: "defaultLimit", label: "Default limit" },
  { key: "overrideLimit", label: "Override limit", render: (v: string) => <b>{v}</b> },
  { key: "source", label: "Found in" },
];

export default function PolicyUsage({ onIdentity }: { onIdentity?: (id: string) => void }) {
  const { f, tick } = useFilters();
  const { data, error, loading } = useApi<any>("/api/policy-usage", f, {}, tick);
  const [selKey, setSelKey] = useState<string | null>(null);
  const [tab, setTab] = useState<"groups" | "users" | "overrides" | "config">("groups");
  if (!data) return <Status loading={loading} error={error} />;

  const policies: any[] = data.policies;
  const sel = policies.find((p) => p.key === selKey) ?? policies[0];
  const s = data.summary;

  const policyCols = [
    { key: "type", label: "Policy", render: (v: string) => <Pill tone="info">{typeLabel(v)}</Pill> },
    { key: "label", label: "Limit", fmt: (_: any, r: any) => limitText(r) },
    { key: "targets", label: "Applies to", fmt: (_: any, r: any) => names(r), render: (_: any, r: any) => <span className="clip" title={names(r)}>{names(r)}</span> },
    { key: "groupCount", label: "Groups", align: "right" as const, fmt: (_: any, r: any) => String(r.groups.length) },
    { key: "users", label: "Users", align: "right" as const, fmt: fmt.int },
    { key: "allocation", label: "Allocated", align: "right" as const, fmt: (v: number, r: any) => val(r.unit, v) },
    { key: "overrideAllocation", label: "Override allocation", align: "right" as const, fmt: (v: number, r: any) => (v ? val(r.unit, v) : "-") },
    { key: "usedInWindow", label: "Used (current window)", align: "right" as const, fmt: (v: number, r: any) => val(r.unit, v) },
    { key: "peakUsed", label: "Peak window (range)", align: "right" as const, fmt: (v: number, r: any) => val(r.unit, v) },
    { key: "spendInRange", label: "Spend (range)", align: "right" as const, fmt: fmt.usd },
    { key: "utilisation", label: "Utilisation", align: "right" as const, fmt: fmt.pct, render: (v: number) => <div className="inline-bar"><Bar pct={v} /><span>{fmt.pct(v)}</span></div> },
    { key: "usersNear", label: "Near", align: "right" as const, fmt: fmt.int },
    { key: "usersOver", label: "Over", align: "right" as const, fmt: fmt.int },
    { key: "hitsInRange", label: "Blocked", align: "right" as const, fmt: fmt.int },
    { key: "hasOverride", label: "Override?", fmt: (v: boolean) => (v ? "Yes" : "No"), render: (v: boolean, r: any) => (v ? <Pill tone="warn">Yes · {r.overrideUsers.length} user(s)</Pill> : <span className="muted">No</span>) },
  ];

  return (
    <div className="stack">
      <div className="kpis">
        <Kpi icon="🛡" label="Policies" value={fmt.int(s.policies)} sub={`${s.withOverrides} with overrides`} />
        <Kpi icon="💰" label="Cost allocated (window)" value={fmt.usd(s.allocation)} sub={`${fmt.usd(s.used)} used · default limits only`} />
        <Kpi icon="🎚" label="Override allocation" value={fmt.usd(s.overrideAllocation ?? 0)} sub="extra limits set for individual users" />
        <Kpi icon="⚠" label="Users near limit" value={fmt.int(s.usersNear)} tone={s.usersNear ? "warn" : "ok"} />
        <Kpi icon="⛔" label="Users over limit" value={fmt.int(s.usersOver)} tone={s.usersOver ? "bad" : "ok"} />
      </div>

      <div className="banner">
        Live gateway configuration ({data.source}) read {fmt.dt(data.fetchedAt)} · latest request in logs: {data.latestEventAt ? fmt.dt(data.latestEventAt) : "none in range"} (log ingestion can lag a few minutes; page auto-refreshes every 30s).
        Allocation = per-identity limit × users the policy covers (Entra group members plus observed callers of its alias/model). Utilisation is measured in the current gateway window ({sel?.period}).
        Groups are inferred from who calls each policy's targets, since the gateway config has no explicit policy→group link.
      </div>

      <DataTable name="policy-usage" title="Live policies" subtitle="Only policies currently configured on the AI gateway. Click a row to drill into its groups, users and overrides" cols={policyCols} rows={policies} onRowClick={(r) => setSelKey(r.key)} detail={(r: any) => (
        <div className="kv" style={{ marginBottom: 10 }}>
          <div><span className="muted">Applies to</span><b>{r.targets.map((t: any) => t.name).join(", ")}</b></div>
          <div><span className="muted">Groups ({r.groups.length})</span><b>{r.groups.map((g: any) => `${g.group} (${g.population})`).join(", ") || "none"}</b></div>
          <div><span className="muted">Users ({r.members.length})</span><b>{r.members.map((m: any) => m.name || m.upn || m.identity).join(", ") || "none"}</b></div>
        </div>
      )} />

      {(data.retired ?? []).length > 0 && (
        <DataTable name="policy-retired" title="Retired / changed policies (history)" subtitle="Seen in traces but no longer in the gateway configuration (deleted or edited). Not counted above." pageSize={5}
          cols={[
            { key: "type", label: "Policy", render: (v: string) => <Pill tone="muted">{typeLabel(v)}</Pill> },
            { key: "limit", label: "Limit", fmt: (v: number, r: any) => `${v} / ${r.period}` },
            { key: "aliases", label: "Applied to", fmt: (v: string[]) => v.join(", ") },
            { key: "evaluations", label: "Evaluations", align: "right" as const, fmt: fmt.int },
            { key: "firstSeen", label: "First seen", fmt: fmt.dt },
            { key: "lastSeen", label: "Last seen", fmt: fmt.dt },
          ]} rows={data.retired} />
      )}

      {ovRows(policies).length === 0 ? (
        <Card title="Overrides" sub="Users who get a different limit from the policy default" noExport>
          <Empty>No overrides configured. Every user on every policy is on the default limit. Overrides appear here, with the user or API key, as soon as the gateway applies one.</Empty>
        </Card>
      ) : (
        <DataTable name="policy-overrides-all" title="Overrides" subtitle="Users (or API keys) with a limit different from the policy default" searchable pageSize={10} cols={ovCols} rows={ovRows(policies)} />
      )}

      {sel && (
        <>
          <Card title={`${typeLabel(sel.type)} · ${limitText(sel)}`} sub={`Applies to ${names(sel)} · counter key ${sel.counterKey || "n/a"} · window ${new Date(sel.windowStart).toLocaleString()} → ${new Date(sel.windowEnd).toLocaleString()}`} noExport>
            <div className="row" style={{ gap: 24, alignItems: "center", flexWrap: "wrap" }}>
              <Gauge pct={sel.utilisation} label="Utilisation" sub={`${val(sel.unit, sel.usedInWindow)} of ${val(sel.unit, sel.allocation)}`} />
              <div>
                <div><b>{val(sel.unit, sel.limit)}</b> {sel.perIdentity ? "per identity" : "shared"} × <b>{sel.perIdentity ? sel.allocatedUsers : sel.users}</b> unique identities (across <b>{sel.groups.length}</b> group(s), counted once, not per alias) = <b>{val(sel.unit, sel.allocation)}</b> allocated</div>
                <div className="muted">{sel.activeUsers} active · {sel.usersNear} near · {sel.usersOver} over · {sel.hitsInRange} blocked · {fmt.usd(sel.spendInRange)} spend in range</div>
          {sel.nonUserCallers > 0 && <div className="muted small">Not budgeted: {sel.nonUserCallers} API key / anonymous caller(s) used {fmt.usd(sel.nonUserSpend)} ({fmt.int(sel.nonUserRequests)} requests) under this policy. They are included in spend but not in users or allocation.</div>}
              </div>
            </div>
          </Card>

          <Tabs value={tab} onChange={setTab} items={[["groups", `Groups (${sel.groups.length})`], ["users", `Users (${sel.members.length})`], ["overrides", `Overrides (${sel.overrideUsers.length})`], ["config", "Raw config"]]} />

          {tab === "groups" && (
            <DataTable name="policy-groups" title="Utilisation by group" cols={[
              { key: "alias", label: "Alias", render: (v: string) => <span className="clip" title={v}>{v}</span> },
              { key: "group", label: "Group" },
              { key: "entraMembers", label: "Entra members", align: "right" as const, fmt: (v: number | null) => (v == null ? "n/a" : fmt.int(v)) },
              { key: "population", label: "Users covered", align: "right" as const, fmt: fmt.int },
              { key: "activeUsers", label: "Active", align: "right" as const, fmt: fmt.int },
              { key: "allocation", label: "Allocated", align: "right" as const, fmt: (v: number) => val(sel.unit, v) },
              { key: "usedInWindow", label: "Used (current window)", align: "right" as const, fmt: (v: number) => val(sel.unit, v) },
              { key: "peakUsed", label: "Peak window (range)", align: "right" as const, fmt: (v: number) => val(sel.unit, v) },
              { key: "utilisation", label: "Utilisation", align: "right" as const, fmt: fmt.pct, render: (v: number) => <div className="inline-bar"><Bar pct={v} /><span>{fmt.pct(v)}</span></div> },
              { key: "peakPct", label: "Peak user", align: "right" as const, fmt: fmt.pct },
              { key: "nearLimit", label: "Near", align: "right" as const, fmt: fmt.int },
              { key: "overLimit", label: "Over", align: "right" as const, fmt: fmt.int },
              { key: "hitsInRange", label: "Blocked", align: "right" as const, fmt: fmt.int },
              { key: "requestsInRange", label: "Requests", align: "right" as const, fmt: fmt.int },
              { key: "spendInRange", label: "Spend", align: "right" as const, fmt: fmt.usd },
            ]} rows={sel.groups} />
          )}

          {tab === "users" && (
            <DataTable name="policy-users" title="Utilisation by user" searchable pageSize={15} onRowClick={(r: any) => onIdentity?.(r.identity)} cols={[
              { key: "name", label: "Identity" },
              { key: "upn", label: "UPN" },
              { key: "alias", label: "Alias" },
              { key: "group", label: "Group" },
              { key: "usedInWindow", label: "Used (current window)", align: "right" as const, fmt: (v: number) => val(sel.unit, v) },
              { key: "peakUsed", label: "Peak window (range)", align: "right" as const, fmt: (v: number) => val(sel.unit, v) },
              { key: "limit", label: "Limit", align: "right" as const, fmt: (v: number) => val(sel.unit, v) },
              { key: "pct", label: "Utilisation", align: "right" as const, fmt: fmt.pct, render: (v: number) => <div className="inline-bar"><Bar pct={v} /><span>{fmt.pct(v)}</span></div> },
              { key: "requestsInRange", label: "Requests", align: "right" as const, fmt: fmt.int },
              { key: "spendInRange", label: "Spend", align: "right" as const, fmt: fmt.usd },
              { key: "hitsInRange", label: "Blocked", align: "right" as const, fmt: fmt.int },
              { key: "lastSeen", label: "Last seen", fmt: (v: string) => (v ? fmt.dt(v) : "never") },
              { key: "status", label: "Status", render: (v: string) => <Pill tone={statusTone[v] ?? "muted"}>{v}</Pill> },
            ]} rows={sel.members} />
          )}

          {tab === "overrides" && (
            sel.overrideUsers.length === 0 ? (
              <Empty>No override on this policy. All users are on the default limit.</Empty>
            ) : (
              <DataTable name="policy-overrides" title="Overrides for this policy, by user" cols={ovCols} rows={ovRows([sel])} />
            )
          )}

          {tab === "config" && (
            <Card title="Raw gateway configuration" sub="Policy definition as returned by the gateway, plus limit history seen in traces" noExport>
              <pre style={{ margin: 0, padding: 12, overflow: "auto", maxHeight: 420, fontSize: 12, background: "var(--bg, #0d1117)", borderRadius: 8, whiteSpace: "pre-wrap" }}>
                {JSON.stringify({
                  id: sel.id, type: sel.type, limit: sel.limit, unit: sel.unit, period: sel.period, counterKey: sel.counterKey, scope: sel.scope,
                  targets: sel.targets, additionalFields: sel.extraConfig ?? {}, limitHistory: sel.limitHistory ?? [],
                }, null, 2)}
              </pre>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
