import cors from "cors";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  anomalies, applyFilters, backendsReport, buildReport, fillReport, errorsReport, groupBy, heatmap,
  policiesReport, REPORT_DIMS, statusClass, summarize, timeseries,
} from "./analytics";
import { env, getGroups, getPricing, GroupsCfg, Pricing, saveGroups, savePricing } from "./config";
import { authCfg, authenticate, requireAdmin, requireViewer } from "./auth";
import { localAdminEnabled, localAdminStatus, localLogin, saveLocalAdmin } from "./localadmin";
const BUILD = "2026-12-23.users-reports-4";
import { loadDataset, traceConversation, traceSpans, workspaceCheck } from "./logs";
import { checkArm, getGatewayConfig } from "./gateway";
import { checkGraph, entraStatus } from "./entra";
import { policyUsageReport, retiredPolicies } from "./policyusage";
import { buildRoster, isRealGroup, isUser } from "./roster";
import type { Dataset, Filters, Req } from "./types";

const app = express();
const PROMPTS_ENABLED = (process.env.PROMPTS_ENABLED ?? "true").toLowerCase() !== "false";
const OWN_PROMPTS = (process.env.USERS_CAN_SEE_OWN_PROMPTS ?? "true").toLowerCase() !== "false";
app.use(cors());
app.use(express.json());

const cache = new Map<string, { at: number; data: Promise<Dataset> }>();
function dataset(from: Date, to: Date): Promise<Dataset> {
  const key = `${from.getTime()}|${to.getTime()}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < env.cacheTtl) return hit.data;
  const data = loadDataset(from, to);
  data.catch(() => cache.delete(key));
  cache.set(key, { at: Date.now(), data });
  if (cache.size > 30) cache.delete(cache.keys().next().value!);
  return data;
}

const list = (v: unknown) => (typeof v === "string" && v ? v.split(",").map((s) => s.trim()).filter(Boolean) : []);
const RANGES: Record<string, number> = { "1h": 3600e3, "6h": 6 * 3600e3, "24h": 86400e3, "7d": 7 * 86400e3, "30d": 30 * 86400e3, "90d": 90 * 86400e3 };

function parseFilters(q: Record<string, any>): Filters {
  const minute = 60_000;
  let to = q.to ? new Date(String(q.to)) : new Date();
  let from = q.from ? new Date(String(q.from)) : new Date(to.getTime() - (RANGES[String(q.range ?? "24h")] ?? RANGES["24h"]));
  if (isNaN(+to) || isNaN(+from)) throw new Error("Invalid from/to");
  if (!q.to) to = new Date(Math.ceil(to.getTime() / minute) * minute);
  if (!q.from) from = new Date(Math.floor(from.getTime() / minute) * minute);
  return {
    from, to, identity: list(q.identity), group: list(q.group), model: list(q.model), alias: list(q.alias),
    apiKey: list(q.apiKey), backend: list(q.backend), statusClass: list(q.statusClass),
  };
}

const wrap = (fn: (req: express.Request, res: express.Response) => Promise<unknown>): express.RequestHandler =>
  (req, res) => fn(req, res).catch((e: Error) => {
    console.error(e);
    res.status(500).json({ error: e.message });
  });

app.get("/api/health", (_req, res) => res.json({ ok: true, mock: env.mock, workspace: env.mock ? null : env.workspaceId, costMode: (process.env.COST_FALLBACK ?? "gateway").toLowerCase() === "estimate" ? "gateway+estimate" : "gateway-only", build: BUILD }));

// Public: lets the SPA know whether to sign in and which Entra app to use.
app.get("/api/auth/config", (_req, res) => res.json({
  required: authCfg.required, tenantId: authCfg.tenantId, clientId: authCfg.clientId,
  scope: authCfg.clientId ? `api://${authCfg.clientId}/access_as_user` : "",
  localAdmin: localAdminEnabled(),
}));
app.post("/api/auth/local-login", (req, res) => {
  try { res.json(localLogin(String(req.body?.username ?? ""), String(req.body?.password ?? ""), req.ip ?? "")); }
  catch (e) { res.status(401).json({ error: (e as Error).message }); }
});

app.use("/api", authenticate);
app.get("/api/settings/local-admin", requireAdmin, (_req, res) => res.json(localAdminStatus()));
app.put("/api/settings/local-admin", requireAdmin, (req, res) => {
  try { saveLocalAdmin({ enabled: !!req.body?.enabled, username: req.body?.username, password: req.body?.password || undefined }, req.caller!.name); res.json(localAdminStatus()); }
  catch (e) { res.status(400).json({ error: (e as Error).message }); }
});
app.get("/api/me/whoami", (req, res) => res.json({
  ...req.caller, authRequired: authCfg.required,
  prompts: { admin: PROMPTS_ENABLED, ownPrompts: PROMPTS_ENABLED && OWN_PROMPTS },
}));
// /api/me/* is open to any signed-in user; everything else needs reader or admin; writes and prompts need admin.
app.use("/api", (req, res, next) => {
  if (req.path.startsWith("/me/")) return next();
  if (req.method !== "GET") return requireAdmin(req, res, next);
  if (req.path.endsWith("/conversation")) return requireAdmin(req, res, next);
  return requireViewer(req, res, next);
});
// Readers never see prompt text.
const redact = (req: express.Request, rows: Req[]) => (req.caller?.admin && PROMPTS_ENABLED ? rows : rows.map((r) => ({ ...r, prompt: "" })));

app.get("/api/meta", wrap(async (req, res) => {
  const f = parseFilters(req.query);
  const ds = await dataset(f.from, f.to);
  const uniq = (fn: (r: Dataset["requests"][number]) => string) => [...new Set(ds.requests.map(fn))].filter(Boolean).sort();
  res.json({
    identities: [...new Map(ds.requests.map((r) => [r.identity, r.identityName])).entries()]
      .map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label)),
    groups: [...new Set(ds.requests.flatMap((r) => (r.groups.length ? r.groups : [r.group])))].sort(),
    models: uniq((r) => r.model || "(none)"),
    aliases: uniq((r) => r.alias),
    providers: uniq((r) => r.provider),
    apiKeys: uniq((r) => r.apiKey || "(none)"),
    backends: uniq((r) => r.backend || "(none)"),
    statusClasses: ["2xx", "4xx", "429", "5xx"],
    mock: env.mock,
    currency: getPricing().currency,
  });
}));

app.get("/api/overview", wrap(async (req, res) => {
  const f = parseFilters(req.query);
  const ds = await dataset(f.from, f.to);
  const rows = applyFilters(ds.requests, f);
  const span = f.to.getTime() - f.from.getTime();
  const prevF = { ...f, from: new Date(f.from.getTime() - span), to: new Date(f.from.getTime()) };
  const prevDs = await dataset(prevF.from, prevF.to);
  const series = timeseries(rows, f);
  res.json({
    kpis: summarize(rows),
    previous: summarize(applyFilters(prevDs.requests, prevF)),
    series,
    byModel: groupBy(rows, (r) => r.model || "(failed / no model)"),
    byAlias: groupBy(rows, (r) => r.alias),
    byIdentity: groupBy(rows, (r) => r.identity).slice(0, 10).map((g) => ({ ...g, name: rows.find((r) => r.identity === g.key)?.identityName ?? g.key })),
    byGroup: groupBy(rows, (r) => r.group),
    statusBreakdown: groupBy(rows, (r) => statusClass(r.status)).map((g) => ({ key: g.key, requests: g.requests })),
    anomalies: anomalies(series),
    heatmap: heatmap(rows),
  });
}));

const DIMENSIONS = REPORT_DIMS;

app.get("/api/usage", wrap(async (req, res) => {
  const f = parseFilters(req.query);
  const dim = String(req.query.groupBy ?? "identity");
  if (!DIMENSIONS[dim]) throw new Error(`groupBy must be one of ${Object.keys(DIMENSIONS).join(", ")}`);
  const rows = applyFilters((await dataset(f.from, f.to)).requests, f);
  res.json({ groupBy: dim, rows: groupBy(rows, DIMENSIONS[dim]) });
}));

app.get("/api/requests", wrap(async (req, res) => {
  const f = parseFilters(req.query);
  const rows = applyFilters((await dataset(f.from, f.to)).requests, f);
  const limit = Math.min(Number(req.query.limit ?? 500), 5000);
  res.json({ total: rows.length, rows: redact(req, rows.slice(0, limit)) });
}));

app.get("/api/export/requests.csv", wrap(async (req, res) => {
  const f = parseFilters(req.query);
  const rows = redact(req, applyFilters((await dataset(f.from, f.to)).requests, f));
  const cols = ["ts", "traceId", "identity", "identityName", "upn", "group", "provider", "apiKey", "alias", "model", "status", "durationMs", "inTok", "outTok", "cacheRead", "cacheWrite", "thinking", "backend", "attempts", "errorType", "cost", "costSource", "prompt"] as const;
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  res.setHeader("Content-Type", "text/csv");
  res.setHeader("Content-Disposition", 'attachment; filename="gateway-requests.csv"');
  res.send([cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n"));
}));

app.get("/api/trace/:id", wrap(async (req, res) => {
  res.json({ spans: await traceSpans(String(req.params.id)) });
}));

app.get("/api/trace/:id/conversation", wrap(async (req, res) => {
  if (!PROMPTS_ENABLED) { res.status(403).json({ error: "Prompt viewing is disabled (PROMPTS_ENABLED=false)" }); return; }
  res.json(await traceConversation(String(req.params.id)));
}));

app.get("/api/errors", wrap(async (req, res) => {
  const f = parseFilters(req.query);
  const ds = await dataset(f.from, f.to);
  res.json(errorsReport(applyFilters(ds.requests, f), ds.policyEvents));
}));

app.get("/api/backends", wrap(async (req, res) => {
  const f = parseFilters(req.query);
  const ds = await dataset(f.from, f.to);
  const rows = applyFilters(ds.requests, f);
  const ids = new Set(rows.map((r) => r.traceId));
  res.json(backendsReport(ds.backendCalls.filter((c) => ids.has(c.traceId)), rows));
}));

// 90-day lookback of callers and the group roster built from it. Independent of the date range on screen; cached 10 minutes.
const lookbackCache = { at: 0, data: null as Promise<{ requests: Req[]; roster: Awaited<ReturnType<typeof buildRoster>> }> | null };
function lookback() {
  if (lookbackCache.data && Date.now() - lookbackCache.at < 10 * 60_000) return lookbackCache.data;
  const to = new Date(Math.ceil(Date.now() / 600_000) * 600_000), from = new Date(Math.floor((to.getTime() - 90 * 86400_000) / 3600_000) * 3600_000);
  const p = dataset(from, to).then(async (ds) => ({ requests: ds.requests, roster: await buildRoster(ds.requests) }));
  p.catch(() => { if (lookbackCache.data === p) lookbackCache.data = null; });
  lookbackCache.at = Date.now();
  lookbackCache.data = p;
  return p;
}

async function policyData(f: Filters, rows: Req[]) {
  const now = new Date();
  const gw = await getGatewayConfig();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const start = new Date(Math.min(monthStart.getTime(), f.from.getTime()));
  const to = new Date(Math.ceil(now.getTime() / 60000) * 60000);
  const big = await dataset(start, to);
  const usage = applyFilters(big.requests, { ...f, from: start, to });
  return { gw, report: policiesReport(gw.policies, usage, big.policyEvents, rows, f, now), now, usage, events: big.policyEvents };
}

app.get("/api/policy-usage", wrap(async (req, res) => {
  const f = parseFilters(req.query);
  const ds = await dataset(f.from, f.to);
  const rows = applyFilters(ds.requests, f);
  const { gw, report, now, usage, events } = await policyData(f, rows);
  const lb = await lookback();
  const policies = await policyUsageReport(gw, report, usage, events, f.from, f.to, lb.requests);
  const latestEventAt = usage.reduce((m, r) => (r.ts > m ? r.ts : m), "");
  res.json({
    source: gw.source, resourceId: gw.resourceId, fetchedAt: gw.fetchedAt, now: now.toISOString(), latestEventAt, policies,
    retired: retiredPolicies(gw, events),
    summary: {
      policies: policies.length, withOverrides: policies.filter((p) => p.hasOverride).length,
      allocation: policies.filter((p) => p.type === "costLimit").reduce((a, p) => a + p.allocation, 0),
      overrideAllocation: policies.filter((p) => p.type === "costLimit").reduce((a, p) => a + p.overrideAllocation, 0),
      used: policies.filter((p) => p.type === "costLimit").reduce((a, p) => a + p.usedInWindow, 0),
      usersOver: policies.reduce((a, p) => a + p.usersOver, 0), usersNear: policies.reduce((a, p) => a + p.usersNear, 0),
    },
  });
}));

// Policy view for one caller: only their own usage and hits against each policy that applies to them.
function minePolicies(report: Awaited<ReturnType<typeof policyData>>["report"], id: string) {
  return report
    .map((p) => ({ ...p, alias: p.targets.map((t) => t.name).join(", "), mine: p.users.find((u) => u.identity === id) ?? { used: 0, pct: 0, requests: 0, limit: p.limit }, myHits: p.hitLog.filter((h) => h.identity === id) }))
    .filter((p) => p.mine.requests || p.myHits.length)
    .map(({ users, topBlocked, hitLog, ...p }) => ({ ...p, hitLog: p.myHits }));
}

app.get("/api/policies", wrap(async (req, res) => {
  const f = parseFilters(req.query);
  const ds = await dataset(f.from, f.to);
  const rows = applyFilters(ds.requests, f);
  const { gw, report, now } = await policyData(f, rows);
  const hitLog = report.flatMap((p) => p.hitLog).sort((a, b) => b.ts.localeCompare(a.ts));
  const stripped = report.map(({ hitLog: _h, ...p }) => p);
  res.json({
    source: gw.source, resourceId: gw.resourceId, error: gw.error, fetchedAt: gw.fetchedAt, now: now.toISOString(),
    policies: stripped,
    hitLog: redact(req, hitLog as unknown as Req[]) as unknown as typeof hitLog,
    hitsByType: groupCount(hitLog, (h) => h.policyType),
    hitsByIdentity: groupCount(hitLog, (h) => h.name),
    hitsByGroup: groupCount(hitLog, (h) => h.group || "No Entra group"),
    hitsOverTime: groupCount(hitLog, (h) => h.ts.slice(0, 13) + ":00").sort((a, b) => a.key.localeCompare(b.key)),
  });
}));

function groupCount<T>(list: T[], key: (x: T) => string) {
  const m = new Map<string, number>();
  list.forEach((x) => m.set(key(x), (m.get(key(x)) ?? 0) + 1));
  return [...m.entries()].map(([k, count]) => ({ key: k, count })).sort((a, b) => b.count - a.count);
}

// Self-service: a caller sees their own usage vs the gateway policies that apply to them.
// With auth enabled the identity is the validated token oid; only admins/readers may preview another identity.
app.get("/api/me/usage", wrap(async (req, res) => {
  const asked = typeof req.query.identity === "string" ? req.query.identity : null;
  const id = (req.caller!.admin || req.caller!.reader) && asked ? asked : req.caller!.oid;
  const f = parseFilters(req.query);
  const ds = await dataset(f.from, f.to);
  const mine = applyFilters(ds.requests, { ...f, identity: [id], group: [] });
  const { gw, report } = await policyData({ ...f, identity: [id], group: [] }, mine);
  const showPrompts = PROMPTS_ENABLED && (OWN_PROMPTS || req.caller!.admin);
  res.json({
    identity: id, name: mine[0]?.identityName ?? req.caller!.name, group: mine[0]?.group ?? "No Entra group", groups: mine[0]?.groups ?? [],
    from: f.from, to: f.to, policySource: gw.source,
    summary: summarize(mine), byModel: groupBy(mine, (r) => r.model || "(failed / no model)"),
    series: timeseries(mine, f), policies: minePolicies(report, id),
    recent: (showPrompts ? mine : mine.map((r) => ({ ...r, prompt: "" }))).slice(0, 100),
  });
}));

// Own conversation (prompt + response) for a trace the caller owns.
app.get("/api/me/trace/:id/conversation", wrap(async (req, res) => {
  if (!PROMPTS_ENABLED || !(OWN_PROMPTS || req.caller!.admin)) { res.status(403).json({ error: "Prompt viewing is disabled" }); return; }
  const traceId = String(req.params.id);
  const to = new Date(), from = new Date(to.getTime() - 90 * 86400_000);
  const owner = (await dataset(from, to)).requests.find((r) => r.traceId === traceId);
  if (!owner || (!req.caller!.admin && owner.identity !== req.caller!.oid)) { res.status(404).json({ error: "Trace not found" }); return; }
  res.json(await traceConversation(traceId));
}));

app.get("/api/groups", wrap(async (req, res) => {
  const f = parseFilters(req.query);
  const ds = await dataset(f.from, f.to);
  const rows = applyFilters(ds.requests, f);
  const { report } = await policyData(f, rows);
  const rosterGroups = f.group.length || f.identity.length || f.model.length || f.alias.length ? [] : (await lookback()).roster.groups;
  const names = [...new Set([...rows.map((r) => r.group), ...rosterGroups])];
  const groups = names.map((name) => {
    const rs = rows.filter((r) => r.group === name);
    const ids = [...new Set(rs.map((r) => r.identity))];
    return {
      name, ...summarize(rs),
      configured: !(name === "Ungrouped" || name === "No Entra group" || name === "Anonymous" || name.startsWith("API keys")),
      memberCount: ids.length,
      members: ids.map((id) => {
        const m = groupBy(rs.filter((r) => r.identity === id), () => id)[0];
        return { identity: id, name: rs.find((r) => r.identity === id)!.identityName, requests: m?.requests ?? 0, cost: m?.cost ?? 0, totalTokens: m?.totalTokens ?? 0, errorRate: m?.errorRate ?? 0, throttled: m?.throttled ?? 0, p95: m?.p95 ?? 0 };
      }).sort((a, b) => b.cost - a.cost),
      byModel: groupBy(rs, (r) => r.model || "(failed / no model)"),
      byIdentityModel: ids.map((id) => ({ identity: id, name: rs.find((r) => r.identity === id)!.identityName, models: groupBy(rs.filter((r) => r.identity === id), (r) => r.model || "(failed / no model)") })),
      series: timeseries(rs, f).map((s) => ({ t: s.t, cost: s.cost, requests: s.requests })),
      policyHits: report.flatMap((p) => p.hitLog).filter((h) => h.group === name).length,
      policyUsage: report.map((p) => {
        const us = p.users.filter((u) => u.group === name);
        return us.length ? { policy: `${p.type} ${p.limit} ${p.unit}/${p.period}`, type: p.type, limit: p.limit, unit: p.unit, period: p.period, used: us.reduce((a, u) => a + u.used, 0), peakPct: us[0].pct, users: us.length } : null;
      }).filter(Boolean),
    };
  }).sort((a, b) => b.cost - a.cost);
  const total = groups.reduce((a, g) => a + g.cost, 0);
  res.json({ total, groups: groups.map((g) => ({ ...g, share: total ? g.cost / total : 0 })) });
}));

app.get("/api/users", wrap(async (req, res) => {
  const f = parseFilters(req.query);
  const rows = applyFilters((await dataset(f.from, f.to)).requests, f);
  const ids = [...new Set(rows.map((r) => r.identity))];
  const users = ids.map((id) => {
    const rs = rows.filter((r) => r.identity === id);
    const first = rs[0];
    return {
      identity: id, name: first.identityName, upn: first.upn, group: first.group, groups: first.groups ?? [],
      kind: id.startsWith("key:") ? "API key" : id === "anonymous" ? "Anonymous" : "User",
      ...summarize(rs),
      lastSeen: rs.reduce((a, r) => (r.ts > a ? r.ts : a), ""),
      byModel: groupBy(rs, (r) => r.model || "(failed / no model)"),
      byAlias: groupBy(rs, (r) => r.alias || "(none)"),
      series: timeseries(rs, f).map((s) => ({ t: s.t, cost: s.cost, requests: s.requests })),
    };
  }).sort((a, b) => b.cost - a.cost || b.requests - a.requests);
  const total = users.reduce((a, u) => a + u.cost, 0);
  res.json({ total, users: users.map((u) => ({ ...u, share: total ? u.cost / total : 0 })) });
}));

app.get("/api/identity/:id", wrap(async (req, res) => {
  const id = String(req.params.id);
  const f = parseFilters(req.query);
  const ds = await dataset(f.from, f.to);
  const mine = applyFilters(ds.requests, { ...f, identity: [id], group: [] });
  const span = f.to.getTime() - f.from.getTime();
  const prevF = { ...f, from: new Date(f.from.getTime() - span), to: new Date(f.from.getTime()) };
  const prev = applyFilters((await dataset(prevF.from, prevF.to)).requests, { ...prevF, identity: [id], group: [] });
  const { report } = await policyData({ ...f, identity: [id], group: [] }, mine);
  res.json({
    identity: id, name: mine[0]?.identityName ?? id, upn: mine[0]?.upn ?? "", group: mine[0]?.group ?? "No Entra group", groups: mine[0]?.groups ?? [],
    summary: summarize(mine), previous: summarize(prev), series: timeseries(mine, f),
    byModel: groupBy(mine, (r) => r.model || "(failed / no model)"),
    byAlias: groupBy(mine, (r) => r.alias),
    byBackend: groupBy(mine, (r) => r.backend || "(none)"),
    byStatus: groupBy(mine, (r) => statusClass(r.status)).map((g) => ({ key: g.key, requests: g.requests })),
    errors: groupBy(mine.filter((r) => r.status >= 400), (r) => r.errorType || String(r.status)).map((g) => ({ key: g.key, requests: g.requests })),
    heatmap: heatmap(mine),
    policies: minePolicies(report, id),
    recent: redact(req, mine.slice(0, 100)),
  });
}));

// Reports: pivot by up to two dimensions and an optional time grain.
app.get("/api/reports", wrap(async (req, res) => {
  const f = parseFilters(req.query);
  let rows = applyFilters((await dataset(f.from, f.to)).requests, f);
  const dim = String(req.query.dim ?? "identity"), dim2 = String(req.query.dim2 ?? ""), grain = String(req.query.grain ?? "none");
  // Report-only filters on top of the global ones.
  const providers = String(req.query.provider ?? "").split(",").filter(Boolean);
  const q = String(req.query.q ?? "").trim().toLowerCase();
  const minCost = Number(req.query.minCost ?? 0) || 0;
  if (providers.length) rows = rows.filter((r) => providers.includes(r.provider || "(unknown)"));
  if (q) rows = rows.filter((r) => `${r.identityName} ${r.upn} ${r.group} ${r.alias} ${r.model}`.toLowerCase().includes(q));
  const rep = buildReport(rows, dim, dim2, grain);
  let outRows: Record<string, string | number>[] = rep.rows;
  // Roster fill: list every configured group / user even when they had no traffic in a period.
  const fillable = String(req.query.idle ?? "1") !== "0" && ["group", "identity", "upn"].includes(dim) && !dim2 && !providers.length && !minCost && !f.model.length && !f.alias.length && !f.apiKey.length && !f.backend.length && !f.statusClass.length;
  if (fillable) {
    const { roster } = await lookback();
    let ents = roster.entries.filter((e) => (!f.identity.length || f.identity.includes(e.identity)) && (!f.group.length || e.groups.some((g) => f.group.includes(g))));
    let names: string[];
    if (dim === "group") names = roster.groups.filter((g) => !f.group.length || f.group.includes(g));
    else names = ents.map((e) => (dim === "upn" ? e.upn || e.name : e.name));
    if (q) names = names.filter((n) => n.toLowerCase().includes(q));
    outRows = fillReport(outRows, dim, [...new Set(names)], grain, f.from, f.to);
  }
  const keepRows = minCost > 0 ? outRows.filter((x) => Number(x.cost) >= minCost) : outRows;
  res.json({ dim, dim2, grain, dimensions: Object.keys(REPORT_DIMS), ...rep, rows: keepRows });
}));

// Policy compliance report: one row per policy, per group or per identity, with allocation vs usage.
app.get("/api/reports/policy", wrap(async (req, res) => {
  const f = parseFilters(req.query);
  const level = String(req.query.level ?? "policy");
  const type = String(req.query.type ?? "");
  const only = String(req.query.policy ?? "").split(",").filter(Boolean);
  const statusF = String(req.query.status ?? "").split(",").filter(Boolean);
  const ds = await dataset(f.from, f.to);
  const base = applyFilters(ds.requests, f);
  const { gw, report, now, usage, events } = await policyData(f, base);
  const lb = await lookback();
  let pol = await policyUsageReport(gw, report, usage, events, f.from, f.to, lb.requests);
  if (type) pol = pol.filter((p) => p.type === type);
  if (only.length) pol = pol.filter((p) => only.includes(p.key));
  const label = (p: any) => `${p.type === "costLimit" ? "Cost" : p.type === "tokenLimit" ? "Token" : p.type} limit ${p.unit === "USD" ? "$" + p.limit : p.limit + " " + p.unit} / ${p.period}`;
  const common = (p: any) => ({ policyId: p.id || p.key, policy: label(p), policyType: p.type, limit: p.limit, unit: p.unit, period: p.period, aliases: p.targets.map((t: any) => t.aliasName ?? t.name).join(", ") });
  const r4 = (n: number) => Number((n ?? 0).toFixed(4));
  let rows: Record<string, any>[] = [];
  if (level === "policy") {
    rows = pol.map((p) => ({ ...common(p), scope: p.perIdentity ? "per identity" : "shared", identities: p.allocatedUsers, activeIdentities: p.activeUsers, allocated: r4(p.allocation), overrideAllocated: r4(p.overrideAllocation), usedNow: r4(p.usedInWindow), utilisation: r4(p.utilisation), peak: r4(p.peakUsed), peakUtilisation: r4(p.peakUtilisation), spend: r4(p.spendInRange), requests: p.requestsInRange, blocked: p.hitsInRange, near: p.usersNear, over: p.usersOver, status: p.usersOver ? "over" : p.usersNear ? "near" : "ok" }));
  } else if (level === "group") {
    pol.forEach((p) => p.groups.forEach((g: any) => rows.push({ ...common(p), group: g.group, identities: g.population, activeIdentities: g.activeUsers, allocated: r4(g.allocation), usedNow: r4(g.usedInWindow), utilisation: r4(g.utilisation), peak: r4(g.peakUsed), peakUtilisation: r4(g.peakPct), spend: r4(g.spendInRange), requests: g.requestsInRange, blocked: g.hitsInRange, near: g.nearLimit, over: g.overLimit, status: g.overLimit ? "over" : g.nearLimit ? "near" : "ok" })));
  } else {
    pol.forEach((p) => p.members.forEach((m: any) => rows.push({ ...common(p), identity: m.name, upn: m.upn, group: (m.groups ?? [m.group]).join(", "), usedAlias: m.alias, limit: m.limit, usedNow: r4(m.usedInWindow), utilisation: r4(m.pct), peak: r4(m.peakUsed), spend: r4(m.spendInRange), requests: m.requestsInRange, blocked: m.hitsInRange, lastSeen: m.lastSeen, status: m.status })));
  }
  if (statusF.length) rows = rows.filter((r) => statusF.includes(r.status));
  res.json({
    level, now: now.toISOString(), rows,
    policies: pol.map((p) => ({ key: p.key, label: label(p), type: p.type })),
    totals: {
      rows: rows.length, spend: r4(rows.reduce((a, r) => a + (r.spend ?? 0), 0)), requests: rows.reduce((a, r) => a + (r.requests ?? 0), 0),
      blocked: rows.reduce((a, r) => a + (r.blocked ?? 0), 0), over: rows.filter((r) => r.status === "over").length, near: rows.filter((r) => r.status === "near").length,
    },
  });
}));

// Standard reports: ready-made admin reports with fixed columns. API key / anonymous callers are shown as one "not budgeted" line, never as users.
const STD_REPORTS = [
  ["chargeback", "Group chargeback", "Spend, tokens and active users per group per month"],
  ["user-policy", "User spend vs policy limit", "Per user and policy: limit, used now, remaining, % used, peak and spend"],
  ["usage-mix", "Model and alias usage", "Per group and user: which models and aliases they use"],
  ["top", "Top spenders and consumers", "Ranked by spend, with token share"],
  ["compliance", "Policy compliance", "Users near or over a limit, and requests blocked by policy"],
  ["anomalies", "Errors and throttling by caller", "429s and failures per caller and error type"],
  ["forecast", "Cost forecast", "30-day run-rate projection per group and user from the selected range"],
  ["idle", "Idle groups and users", "Configured members with no usage in the selected range"],
] as const;
app.get("/api/reports/standard", wrap(async (req, res) => {
  const f = parseFilters(req.query);
  const type = String(req.query.type ?? "chargeback");
  const meta = STD_REPORTS.find((s) => s[0] === type) ?? STD_REPORTS[0];
  const topN = Math.min(Math.max(Number(req.query.top ?? 25), 1), 500);
  const base = applyFilters((await dataset(f.from, f.to)).requests, f);
  const days = Math.max((f.to.getTime() - f.from.getTime()) / 86400e3, 1 / 24);
  const num = (a: any) => Number((a ?? 0).toFixed(4));
  type Col = { key: string; label: string; kind?: "usd" | "int" | "pct" };
  const agg = (rows: Req[], keyOf: (r: Req) => string) => {
    const m = new Map<string, { requests: number; cost: number; tokens: number; errors: number; throttled: number; ids: Set<string>; last: string }>();
    for (const r of rows) {
      const k = keyOf(r);
      const e = m.get(k) ?? { requests: 0, cost: 0, tokens: 0, errors: 0, throttled: 0, ids: new Set<string>(), last: "" };
      e.requests++; e.cost += r.cost; e.tokens += r.inTok + r.outTok;
      if (r.status === 429) e.throttled++; else if (r.status >= 400) e.errors++;
      e.ids.add(r.identity); if (r.ts > e.last) e.last = r.ts;
      m.set(k, e);
    }
    return m;
  };
  const users = base.filter((r) => isUser(r.identity));
  const others = base.filter((r) => !isUser(r.identity));
  const realGroups = (r: Req) => ((r.groups?.length ? r.groups : [r.group]).filter(isRealGroup));
  const otherLine = (extra: Record<string, any> = {}) => others.length ? [{ name: "API keys / anonymous (not budgeted)", requests: others.length, cost: num(others.reduce((a, r) => a + r.cost, 0)), tokens: others.reduce((a, r) => a + r.inTok + r.outTok, 0), ...extra }] : [];
  let cols: Col[] = [], rows: Record<string, any>[] = [];
  const kpis: { label: string; value: number; kind?: "usd" | "int" | "pct" }[] = [];

  if (type === "chargeback") {
    const per = new Map<string, Req[]>();
    for (const r of users) for (const g of realGroups(r)) { const k = `${g}|${r.ts.slice(0, 7)}`; (per.get(k) ?? per.set(k, []).get(k)!).push(r); }
    const total = [...per.values()].reduce((a, rs) => a + rs.reduce((s, r) => s + r.cost, 0), 0) || 1;
    rows = [...per.entries()].map(([k, rs]) => {
      const [group, month] = k.split("|"); const cost = rs.reduce((a, r) => a + r.cost, 0);
      return { month, group, users: new Set(rs.map((r) => r.identity)).size, requests: rs.length, tokens: rs.reduce((a, r) => a + r.inTok + r.outTok, 0), cost: num(cost), share: num(cost / total) };
    }).sort((a, b) => b.month.localeCompare(a.month) || b.cost - a.cost);
    rows.push(...otherLine({ month: "", group: "API keys / anonymous (not budgeted)" }).map((o) => ({ ...o, users: 0, share: 0 })));
    cols = [{ key: "month", label: "Month" }, { key: "group", label: "Group" }, { key: "users", label: "Active users", kind: "int" }, { key: "requests", label: "Requests", kind: "int" }, { key: "tokens", label: "Tokens", kind: "int" }, { key: "cost", label: "Spend", kind: "usd" }, { key: "share", label: "Share of group spend", kind: "pct" }];
    kpis.push({ label: "Spend", value: num(base.reduce((a, r) => a + r.cost, 0)), kind: "usd" }, { label: "Groups", value: new Set(users.flatMap(realGroups)).size, kind: "int" });
  } else if (type === "user-policy" || type === "compliance") {
    const { gw, report, usage, events } = await policyData(f, base);
    const lb = await lookback();
    const pol = await policyUsageReport(gw, report, usage, events, f.from, f.to, lb.requests);
    const label = (p: any) => `${p.type === "costLimit" ? "Cost" : p.type === "tokenLimit" ? "Token" : p.type} limit ${p.unit === "USD" ? "$" + p.limit : p.limit + " " + p.unit} / ${p.period}`;
    for (const p of pol) for (const m of p.members) rows.push({
      policy: label(p), user: m.name, upn: m.upn, groups: (m.groups ?? [m.group]).join(", "), alias: m.alias, limit: m.limit, used: num(m.usedInWindow),
      remaining: num(Math.max(m.limit - m.usedInWindow, 0)), pct: num(m.pct), peak: num(m.peakUsed), spend: num(m.spendInRange), blocked: m.hitsInRange, status: m.status, unit: p.unit,
    });
    if (type === "compliance") rows = rows.filter((r) => r.status === "near" || r.status === "over" || r.blocked > 0);
    rows.sort((a, b) => b.pct - a.pct);
    const fv = (k: string) => (v: number, r: any) => (r.unit === "USD" ? "$" + v : String(v));
    cols = [{ key: "policy", label: "Policy" }, { key: "user", label: "User" }, { key: "groups", label: "Groups" }, { key: "alias", label: "Aliases used" }, { key: "limit", label: "Limit" }, { key: "used", label: "Used now" }, { key: "remaining", label: "Remaining" }, { key: "pct", label: "% used", kind: "pct" }, { key: "peak", label: "Peak window" }, { key: "spend", label: "Spend", kind: "usd" }, { key: "blocked", label: "Blocked", kind: "int" }, { key: "status", label: "Status" }];
    void fv;
    kpis.push({ label: "Rows", value: rows.length, kind: "int" }, { label: "Near limit", value: rows.filter((r) => r.status === "near").length, kind: "int" }, { label: "Over limit", value: rows.filter((r) => r.status === "over").length, kind: "int" }, { label: "Blocked", value: rows.reduce((a, r) => a + r.blocked, 0), kind: "int" });
  } else if (type === "usage-mix") {
    const m = agg(users, (r) => `${realGroups(r)[0] ?? "No Entra group"}|${r.identityName}|${r.model || "(unknown)"}|${r.alias || "(none)"}`);
    rows = [...m.entries()].map(([k, e]) => { const [group, user, model, alias] = k.split("|"); return { group, user, model, alias, requests: e.requests, tokens: e.tokens, cost: num(e.cost), last: e.last }; }).sort((a, b) => b.cost - a.cost);
    cols = [{ key: "group", label: "Group" }, { key: "user", label: "User" }, { key: "alias", label: "Alias" }, { key: "model", label: "Model" }, { key: "requests", label: "Requests", kind: "int" }, { key: "tokens", label: "Tokens", kind: "int" }, { key: "cost", label: "Spend", kind: "usd" }, { key: "last", label: "Last seen" }];
    kpis.push({ label: "Combinations", value: rows.length, kind: "int" }, { label: "Spend", value: num(users.reduce((a, r) => a + r.cost, 0)), kind: "usd" });
  } else if (type === "top") {
    const m = agg(users, (r) => `${r.identity}|${r.identityName}|${r.upn}|${realGroups(r).join(", ") || "No Entra group"}`);
    const tc = users.reduce((a, r) => a + r.cost, 0) + others.reduce((a, r) => a + r.cost, 0) || 1, tt = base.reduce((a, r) => a + r.inTok + r.outTok, 0) || 1;
    rows = [...m.entries()].map(([k, e]) => { const [, name, upn, groups] = k.split("|"); return { rank: 0, name, upn, groups, requests: e.requests, tokens: e.tokens, cost: num(e.cost), costShare: num(e.cost / tc), tokenShare: num(e.tokens / tt), errors: e.errors + e.throttled }; })
      .sort((a, b) => b.cost - a.cost).slice(0, topN).map((r, i) => ({ ...r, rank: i + 1 }));
    rows.push(...otherLine({ upn: "", groups: "", rank: "", costShare: num(others.reduce((a, r) => a + r.cost, 0) / tc), tokenShare: num(others.reduce((a, r) => a + r.inTok + r.outTok, 0) / tt), errors: others.filter((r) => r.status >= 400).length }));
    cols = [{ key: "rank", label: "#" }, { key: "name", label: "User" }, { key: "upn", label: "UPN" }, { key: "groups", label: "Groups" }, { key: "requests", label: "Requests", kind: "int" }, { key: "tokens", label: "Tokens", kind: "int" }, { key: "cost", label: "Spend", kind: "usd" }, { key: "costShare", label: "Spend share", kind: "pct" }, { key: "tokenShare", label: "Token share", kind: "pct" }, { key: "errors", label: "Errors", kind: "int" }];
    kpis.push({ label: "Total spend", value: num(base.reduce((a, r) => a + r.cost, 0)), kind: "usd" }, { label: "Users", value: new Set(users.map((r) => r.identity)).size, kind: "int" });
  } else if (type === "anomalies") {
    const m = agg(base.filter((r) => r.status >= 400), (r) => `${isUser(r.identity) ? r.identityName : "API keys / anonymous (not budgeted)"}|${r.errorType || "HTTP " + r.status}|${r.alias || "(none)"}`);
    const tot = agg(base, (r) => (isUser(r.identity) ? r.identityName : "API keys / anonymous (not budgeted)"));
    rows = [...m.entries()].map(([k, e]) => { const [name, error, alias] = k.split("|"); return { name, error, alias, failures: e.requests, throttled: e.throttled, rate: num(e.requests / (tot.get(name)?.requests || 1)), last: e.last }; }).sort((a, b) => b.failures - a.failures);
    cols = [{ key: "name", label: "Caller" }, { key: "alias", label: "Alias" }, { key: "error", label: "Error type" }, { key: "failures", label: "Failed requests", kind: "int" }, { key: "throttled", label: "of which 429", kind: "int" }, { key: "rate", label: "Share of caller's requests", kind: "pct" }, { key: "last", label: "Last seen" }];
    kpis.push({ label: "Failed requests", value: rows.reduce((a, r) => a + r.failures, 0), kind: "int" }, { label: "Callers affected", value: new Set(rows.map((r) => r.name)).size, kind: "int" });
  } else if (type === "forecast") {
    const gm = new Map<string, number>(), um = agg(users, (r) => `${r.identityName}|${realGroups(r).join(", ") || "No Entra group"}`);
    for (const r of users) for (const g of realGroups(r)) gm.set(g, (gm.get(g) ?? 0) + r.cost);
    const row = (level: string, name: string, groups: string, cost: number) => ({ level, name, groups, spend: num(cost), perDay: num(cost / days), projected: num((cost / days) * 30) });
    rows = [...gm.entries()].map(([g, c]) => row("Group", g, "", c)).sort((a, b) => b.spend - a.spend);
    rows.push(...[...um.entries()].map(([k, e]) => { const [n, g] = k.split("|"); return row("User", n, g, e.cost); }).sort((a, b) => b.spend - a.spend).slice(0, 200));
    if (others.length) rows.push(row("Not budgeted", "API keys / anonymous", "", others.reduce((a, r) => a + r.cost, 0)));
    cols = [{ key: "level", label: "Level" }, { key: "name", label: "Name" }, { key: "groups", label: "Groups" }, { key: "spend", label: "Spend in range", kind: "usd" }, { key: "perDay", label: "Per day", kind: "usd" }, { key: "projected", label: "Projected 30 days", kind: "usd" }];
    kpis.push({ label: "Range (days)", value: num(days), kind: "int" }, { label: "Projected 30d total", value: num((base.reduce((a, r) => a + r.cost, 0) / days) * 30), kind: "usd" });
  } else {
    const { roster } = await lookback();
    const act = agg(users, (r) => r.identity);
    const idleUsers = roster.entries.filter((e) => !act.has(e.identity) && (!f.group.length || e.groups.some((g) => f.group.includes(g))));
    rows = idleUsers.map((e) => ({ level: "User", name: e.name, upn: e.upn, groups: e.groups.join(", ") })).sort((a, b) => a.name.localeCompare(b.name));
    const activeGroups = new Set(users.flatMap(realGroups));
    rows.unshift(...roster.groups.filter((g) => !activeGroups.has(g) && (!f.group.length || f.group.includes(g))).map((g) => ({ level: "Group", name: g, upn: "", groups: "" })));
    cols = [{ key: "level", label: "Level" }, { key: "name", label: "Name" }, { key: "upn", label: "UPN" }, { key: "groups", label: "Groups" }];
    kpis.push({ label: "Idle groups", value: rows.filter((r) => r.level === "Group").length, kind: "int" }, { label: "Idle users", value: rows.filter((r) => r.level === "User").length, kind: "int" });
  }
  res.json({ type, title: meta[1], desc: meta[2], cols, rows, kpis, catalog: STD_REPORTS.map(([id, title, desc]) => ({ id, title, desc })) });
}));

// Real-time: short cache over the last N minutes (ingestion into Log Analytics lags by ~1-3 minutes).
const liveCache = { at: 0, minutes: 0, data: null as Promise<Dataset> | null };
app.get("/api/live", wrap(async (req, res) => {
  const minutes = Math.min(Math.max(Number(req.query.minutes ?? 30), 5), 1440);
  const to = new Date();
  const from = new Date(to.getTime() - minutes * 60_000);
  if (!liveCache.data || liveCache.minutes !== minutes || Date.now() - liveCache.at > 8_000) {
    liveCache.data = loadDataset(from, to);
    liveCache.at = Date.now(); liveCache.minutes = minutes;
    liveCache.data.catch(() => { liveCache.data = null; });
  }
  const ds = await liveCache.data;
  const f = parseFilters({ ...req.query, from: from.toISOString(), to: to.toISOString() });
  const rows = applyFilters(ds.requests, f);
  const perMin = new Map<number, { requests: number; errors: number; throttled: number; tokens: number; cost: number }>();
  for (let t = Math.floor(from.getTime() / 60000) * 60000; t <= to.getTime(); t += 60000) perMin.set(t, { requests: 0, errors: 0, throttled: 0, tokens: 0, cost: 0 });
  for (const r of rows) {
    const e = perMin.get(Math.floor(Date.parse(r.ts) / 60000) * 60000);
    if (!e) continue;
    e.requests++; e.tokens += r.inTok + r.outTok; e.cost += r.cost;
    if (r.status === 429) e.throttled++; else if (r.status >= 400) e.errors++;
  }
  const traceIds = new Set(rows.map((r) => r.traceId));
  const recentHits = ds.policyEvents.filter((p) => p.hit && traceIds.has(p.traceId)).sort((a, b) => b.ts.localeCompare(a.ts)).slice(0, 30)
    .map((p) => { const r = rows.find((x) => x.traceId === p.traceId)!; return { ts: p.ts, traceId: p.traceId, type: p.type, errorType: p.errorType, name: r.identityName, group: r.group, alias: r.alias }; });
  res.json({
    asOf: to.toISOString(), minutes, summary: summarize(rows),
    perMinute: [...perMin.entries()].map(([t, v]) => ({ t: new Date(t).toISOString(), ...v })),
    feed: redact(req, rows.slice(0, 60)), recentHits,
    active: groupBy(rows.filter((r) => Date.parse(r.ts) > to.getTime() - 5 * 60_000), (r) => r.identityName).slice(0, 8),
    latestEventAt: rows[0]?.ts ?? null,
  });
}));

// Gateway configuration as read from the AI gateway resource (ARM), with health of each data source.
app.get("/api/gateway", wrap(async (req, res) => {
  res.json(await getGatewayConfig(req.query.refresh === "1"));
}));

app.get("/api/system", wrap(async (_req, res) => {
  const [logs, arm, graph] = await Promise.all([workspaceCheck(), checkArm(), checkGraph()]);
  res.json({
    mock: env.mock, workspace: env.workspaceId, tenantId: env.tenantId,
    sources: { logAnalytics: logs, arm, graph }, entra: entraStatus(),
    auth: {
      required: authCfg.required, clientId: authCfg.clientId, adminRole: authCfg.adminRole, readerRole: authCfg.readerRole,
      adminOids: authCfg.adminOids.length, adminGroups: authCfg.adminGroups.length, readerOids: authCfg.readerOids.length, readerGroups: authCfg.readerGroups.length,
    },
    prompts: { enabled: PROMPTS_ENABLED, usersCanSeeOwn: OWN_PROMPTS },
    entraGroupFilter: { ids: (process.env.ENTRA_GROUP_IDS ?? "").split(",").filter(Boolean).length, prefix: process.env.ENTRA_GROUP_PREFIX ?? "" },
  });
}));

app.get("/api/costs", wrap(async (req, res) => {
  const f = parseFilters(req.query);
  const rows = applyFilters((await dataset(f.from, f.to)).requests, f);
  const pricing = getPricing();
  const comp = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const perModel = new Map<string, typeof comp>();
  // Token-type split is apportioned from the gateway-reported cost of each request (the price table only supplies the ratio), so totals always equal the real cost.
  for (const r of rows) {
    const p = pricing.models[r.model] ?? pricing.default;
    const raw = {
      input: (r.inTok * p.input) / 1e6, output: (r.outTok * p.output) / 1e6,
      cacheRead: (r.cacheRead * p.cacheRead) / 1e6, cacheWrite: (r.cacheWrite * p.cacheWrite) / 1e6,
    };
    const rawSum = raw.input + raw.output + raw.cacheRead + raw.cacheWrite;
    const k = r.cost > 0 ? (rawSum > 0 ? r.cost / rawSum : 0) : 0;
    const c = { input: raw.input * k, output: rawSum > 0 ? raw.output * k : r.cost, cacheRead: raw.cacheRead * k, cacheWrite: raw.cacheWrite * k };
    const m = perModel.get(r.model || "(failed / no model)") ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    (Object.keys(c) as (keyof typeof c)[]).forEach((k) => { comp[k] += c[k]; m[k] += c[k]; });
    perModel.set(r.model || "(failed / no model)", m);
  }
  const s = summarize(rows);
  const series = timeseries(rows, f);
  const dayKey = (r: { ts: string }) => r.ts.slice(0, 10);
  const days = [...new Set(rows.map(dayKey))].sort();
  const grpNames = [...new Set(rows.map((r) => r.group))];
  const byDayGroup = days.map((d) => {
    const o: Record<string, any> = { date: d };
    grpNames.forEach((g) => { o[g] = rows.filter((r) => dayKey(r) === d && r.group === g).reduce((a, r) => a + r.cost, 0); });
    return o;
  });
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const monthLen = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).getTime() - monthStart.getTime();
  const mtdRows = (await dataset(monthStart, new Date(Math.ceil(now.getTime() / 60000) * 60000))).requests;
  const mtd = mtdRows.reduce((a, r) => a + r.cost, 0);
  const elapsed = Math.max(now.getTime() - monthStart.getTime(), 3600_000);
  const groupsByModel = grpNames.map((g) => {
    const o: Record<string, any> = { group: g };
    for (const m of perModel.keys()) o[m] = rows.filter((r) => r.group === g && (r.model || "(failed / no model)") === m).reduce((a, r) => a + r.cost, 0);
    return o;
  });
  res.json({
    summary: s, components: comp, groupNames: grpNames, modelNames: [...perModel.keys()],
    costPerRequest: s.requests ? s.cost / s.requests : 0,
    costPer1kTokens: s.totalTokens ? (s.cost / s.totalTokens) * 1000 : 0,
    byModel: groupBy(rows, (r) => r.model || "(failed / no model)").map((g) => ({ ...g, ...perModel.get(g.key) })),
    byGroup: groupBy(rows, (r) => r.group), byIdentity: groupBy(rows, (r) => r.identity).map((g) => ({ ...g, name: rows.find((r) => r.identity === g.key)?.identityName ?? g.key })), byAlias: groupBy(rows, (r) => r.alias),
    series, byDayGroup, groupsByModel,
    forecast: { monthToDate: mtd, projected: (mtd / elapsed) * monthLen, daysElapsed: elapsed / 86400_000, daysInMonth: monthLen / 86400_000 },
    topRequests: [...rows].sort((a, b) => b.cost - a.cost).slice(0, 20),
    pricing: { models: pricing.models, default: pricing.default },
  });
}));

app.get("/api/config", (_req, res) => {
  res.json({ pricing: getPricing(), groups: getGroups() });
});

// Admin edits from the Settings page are persisted to server/config/*.json.
// NOTE: unauthenticated - protect these routes (Entra auth / network ACL) before exposing beyond localhost.
const saved = (fn: () => void): express.RequestHandler => (_req, res) => {
  try { fn(); cache.clear(); res.json({ ok: true }); } catch (e) { res.status(400).json({ error: (e as Error).message }); }
};
app.put("/api/config/pricing", (req, res, next) => saved(() => {
  const b = req.body as Pricing;
  if (!b?.models || !b.default) throw new Error("pricing must include models and default");
  for (const p of [b.default, ...Object.values(b.models)]) {
    for (const k of ["input", "output", "cacheRead", "cacheWrite"] as const) if (!(Number(p[k]) >= 0)) throw new Error(`Invalid price for ${k}`);
  }
  savePricing(b);
})(req, res, next));
app.put("/api/config/groups", (req, res, next) => saved(() => {
  const b = req.body as GroupsCfg;
  if (!b?.groups || !b.identities) throw new Error("groups config must include groups and identities");
  const seen = new Map<string, string>();
  for (const [g, ms] of Object.entries(b.groups)) for (const m of ms) {
    if (seen.has(m)) throw new Error(`${m} is in both "${seen.get(m)}" and "${g}" - an identity can belong to one group`);
    seen.set(m, g);
  }
  saveGroups(b);
})(req, res, next));

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../web/dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

app.listen(env.port, () => console.log(`AI Gateway Observability API on http://localhost:${env.port} (mock=${env.mock})`));
