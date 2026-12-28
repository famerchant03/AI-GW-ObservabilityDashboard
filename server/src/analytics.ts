import { matchesPolicy, type GwPolicy } from "./gateway";
import type { BackendCall, Dataset, Filters, PolicyEvent, Req } from "./types";

export const isSuccess = (r: Req) => r.status >= 200 && r.status < 400;
export const statusClass = (s: number) => (s >= 500 ? "5xx" : s === 429 ? "429" : s >= 400 ? "4xx" : s >= 200 ? "2xx" : "other");

export function applyFilters(rows: Req[], f: Filters): Req[] {
  const from = f.from.getTime(), to = f.to.getTime();
  return rows.filter((r) => {
    const t = Date.parse(r.ts);
    if (t < from || t > to) return false;
    if (f.identity.length && !f.identity.includes(r.identity)) return false;
    if (f.group.length && !r.groups.some((g) => f.group.includes(g)) && !f.group.includes(r.group)) return false;
    if (f.model.length && !f.model.includes(r.model || "(none)")) return false;
    if (f.alias.length && !f.alias.includes(r.alias)) return false;
    if (f.apiKey.length && !f.apiKey.includes(r.apiKey || "(none)")) return false;
    if (f.backend.length && !f.backend.includes(r.backend || "(none)")) return false;
    if (f.statusClass.length && !f.statusClass.includes(statusClass(r.status))) return false;
    return true;
  });
}

export function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, i)];
}

export function summarize(rows: Req[]) {
  const lat = rows.map((r) => r.durationMs).sort((a, b) => a - b);
  const sum = (k: keyof Req) => rows.reduce((a, r) => a + (r[k] as number), 0);
  const inTok = sum("inTok"), outTok = sum("outTok"), cacheRead = sum("cacheRead");
  const errors = rows.filter((r) => r.status >= 400 && r.status !== 429).length;
  const throttled = rows.filter((r) => r.status === 429).length;
  const requests = rows.length;
  return {
    requests,
    successes: rows.filter(isSuccess).length,
    errors,
    throttled,
    errorRate: requests ? errors / requests : 0,
    throttleRate: requests ? throttled / requests : 0,
    inTok, outTok, cacheRead,
    cacheWrite: sum("cacheWrite"),
    thinking: sum("thinking"),
    totalTokens: inTok + outTok,
    cacheHitRatio: inTok + cacheRead ? cacheRead / (inTok + cacheRead) : 0,
    cost: sum("cost"),
    costedRequests: rows.filter((r) => r.costSource !== "none" && (r.inTok || r.outTok)).length,
    uncostedRequests: rows.filter((r) => r.costSource === "none" && (r.inTok || r.outTok)).length,
    avgLatency: lat.length ? lat.reduce((a, b) => a + b, 0) / lat.length : 0,
    p50: percentile(lat, 50), p95: percentile(lat, 95), p99: percentile(lat, 99),
    identities: new Set(rows.map((r) => r.identity)).size,
    failovers: rows.filter((r) => r.attempts > 1).length,
  };
}

export function bucketMsFor(f: Filters): number {
  const span = f.to.getTime() - f.from.getTime();
  const H = 3_600_000;
  if (span <= 3 * H) return 5 * 60_000;
  if (span <= 48 * H) return H;
  if (span <= 14 * 24 * H) return 6 * H;
  return 24 * H;
}

export function timeseries(rows: Req[], f: Filters) {
  const b = bucketMsFor(f);
  const start = Math.floor(f.from.getTime() / b) * b;
  const map = new Map<number, Req[]>();
  for (let t = start; t <= f.to.getTime(); t += b) map.set(t, []);
  for (const r of rows) {
    const k = Math.floor(Date.parse(r.ts) / b) * b;
    (map.get(k) ?? map.set(k, []).get(k)!).push(r);
  }
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([t, rs]) => {
    const s = summarize(rs);
    return {
      t: new Date(t).toISOString(), requests: s.requests, errors: s.errors, throttled: s.throttled,
      tokens: s.totalTokens, inTok: s.inTok, outTok: s.outTok, cost: s.cost, p95: s.p95, avgLatency: s.avgLatency,
    };
  });
}

export function groupBy(rows: Req[], key: (r: Req) => string) {
  const m = new Map<string, Req[]>();
  for (const r of rows) {
    const k = key(r);
    (m.get(k) ?? m.set(k, []).get(k)!).push(r);
  }
  return [...m.entries()]
    .map(([k, rs]) => ({ key: k, ...summarize(rs) }))
    .sort((a, b) => b.cost - a.cost || b.requests - a.requests);
}

export function anomalies(series: ReturnType<typeof timeseries>) {
  const out: { t: string; metric: string; value: number; baseline: number; severity: "warn" | "critical" }[] = [];
  const check = (metric: "requests" | "cost" | "errors" | "p95") => {
    const vals = series.map((s) => s[metric]);
    const nz = vals.filter((v) => v > 0);
    if (nz.length < 6) return;
    const mean = nz.reduce((a, b) => a + b, 0) / nz.length;
    const sd = Math.sqrt(nz.reduce((a, b) => a + (b - mean) ** 2, 0) / nz.length);
    if (sd === 0) return;
    series.forEach((s, i) => {
      const z = (vals[i] - mean) / sd;
      if (z >= 2.5 && vals[i] > mean * 1.5) {
        out.push({ t: s.t, metric, value: vals[i], baseline: mean, severity: z >= 3.5 ? "critical" : "warn" });
      }
    });
  };
  (["requests", "cost", "errors", "p95"] as const).forEach(check);
  return out.sort((a, b) => b.t.localeCompare(a.t)).slice(0, 50);
}

export function heatmap(rows: Req[]) {
  const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const r of rows) {
    const d = new Date(r.ts);
    grid[d.getUTCDay()][d.getUTCHours()]++;
  }
  return grid;
}

export function errorsReport(rows: Req[], policyEvents: PolicyEvent[]) {
  const bad = rows.filter((r) => r.status >= 400);
  const count = (key: (r: Req) => string) => {
    const m = new Map<string, number>();
    bad.forEach((r) => m.set(key(r), (m.get(key(r)) ?? 0) + 1));
    return [...m.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count);
  };
  const traceIds = new Set(bad.map((r) => r.traceId));
  const policyErrors = new Map<string, number>();
  policyEvents.filter((p) => p.hit && traceIds.has(p.traceId)).forEach((p) =>
    policyErrors.set(p.errorType || p.type, (policyErrors.get(p.errorType || p.type) ?? 0) + 1));
  return {
    byStatus: count((r) => String(r.status)),
    byErrorType: count((r) => r.errorType || "(none)"),
    byModel: count((r) => r.alias),
    byIdentity: count((r) => r.identityName),
    byPolicy: [...policyErrors.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count),
    recent: bad.slice(0, 200),
  };
}

export function backendsReport(calls: BackendCall[], rows: Req[]) {
  const m = new Map<string, BackendCall[]>();
  calls.forEach((c) => (m.get(c.backend) ?? m.set(c.backend, []).get(c.backend)!).push(c));
  const table = [...m.entries()].map(([backend, cs]) => {
    const lat = cs.map((c) => c.durationMs).sort((a, b) => a - b);
    const failed = cs.filter((c) => c.status >= 400 || c.failureType).length;
    const circuits = new Set(cs.map((c) => c.circuit).filter(Boolean));
    return {
      backend, provider: cs.find((c) => c.provider)?.provider ?? "", calls: cs.length, failed,
      failureRate: cs.length ? failed / cs.length : 0,
      retries: cs.filter((c) => c.attempt > 1).length,
      avgLatency: lat.reduce((a, b) => a + b, 0) / (lat.length || 1),
      p95: percentile(lat, 95), p99: percentile(lat, 99),
      circuit: circuits.has("open") ? "open" : circuits.has("half-open") ? "half-open" : "closed",
      failureTypes: [...new Set(cs.map((c) => c.failureType).filter(Boolean))].join(", "),
    };
  }).sort((a, b) => b.calls - a.calls);
  const failures = new Map<string, number>();
  calls.filter((c) => c.failureType).forEach((c) => failures.set(c.failureType, (failures.get(c.failureType) ?? 0) + 1));
  const byAlias = groupBy(rows.filter((r) => r.backend), (r) => `${r.alias} → ${r.backend}`).map((g) => ({
    route: g.key, requests: g.requests, p95: g.p95, errors: g.errors, tokens: g.totalTokens, cost: g.cost,
  }));
  return {
    table, byAlias,
    failureTypes: [...failures.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count),
    failovers: rows.filter((r) => r.attempts > 1).length,
  };
}

export function windowStart(periodSec: number, now: Date): number {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours(), now.getUTCMinutes()));
  if (periodSec <= 60) return d.getTime();
  if (periodSec <= 3600) { d.setUTCMinutes(0); return d.getTime(); }
  if (periodSec <= 86400) { d.setUTCHours(0, 0); return d.getTime(); }
  d.setUTCHours(0, 0);
  if (periodSec <= 604800) { d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.getTime(); }
  d.setUTCDate(1);
  return d.getTime();
}
export const policyWindowEnd = (start: number, periodSec: number) =>
  periodSec > 604800 ? Date.UTC(new Date(start).getUTCFullYear(), new Date(start).getUTCMonth() + 1, 1) : start + periodSec * 1000;

const metricOf = (type: string, r: Req) => (type === "costLimit" ? r.cost : type === "tokenLimit" ? r.inTok + r.outTok : 1);

export function eventMatches(p: GwPolicy, e: PolicyEvent, r?: Req): boolean {
  if (p.id && e.id) return e.id === p.id;
  if (e.type !== p.type) return false;
  if (e.config.period && p.period && e.config.period !== p.period) return false;
  const cfgLimit = Number(e.config.amount ?? e.config.count ?? e.config.callsPerPeriod ?? 0);
  if (cfgLimit && p.limit && cfgLimit !== p.limit) return false;
  return r ? matchesPolicy(p, r) : p.targets.some((t) => t.name.toLowerCase() === e.alias.toLowerCase() || t.aliasName?.toLowerCase() === e.alias.toLowerCase());
}

// Usage per identity in the current window of each gateway policy vs its configured limit, plus hits from telemetry.
export function policiesReport(policies: GwPolicy[], usageRows: Req[], events: PolicyEvent[], rangeRows: Req[], f: Filters, now: Date) {
  const byTrace = new Map(rangeRows.map((r) => [r.traceId, r]));
  const allByTrace = new Map(usageRows.map((r) => [r.traceId, r]));
  return policies.map((p) => {
    const start = windowStart(p.periodSec, now);
    const end = policyWindowEnd(start, p.periodSec);
    const inWin = usageRows.filter((r) => Date.parse(r.ts) >= start && matchesPolicy(p, r));
    const perKey = new Map<string, { name: string; group: string; used: number; requests: number }>();
    const perIdentity = p.counterKey.length === 0 || p.counterKey.includes("identity");
    for (const r of inWin) {
      const k = perIdentity ? r.identity : "(shared)";
      const e = perKey.get(k) ?? { name: perIdentity ? r.identityName : "All callers", group: perIdentity ? r.group : "-", used: 0, requests: 0 };
      e.used += metricOf(p.type, r); e.requests++;
      perKey.set(k, e);
    }
    const users = [...perKey.entries()].map(([identity, e]) => ({
      identity, name: e.name, group: e.group, used: e.used, requests: e.requests, limit: p.limit, pct: p.limit ? e.used / p.limit : 0,
    })).sort((a, b) => b.pct - a.pct);
    const evs = events.filter((e) => {
      const t = Date.parse(e.ts);
      return t >= f.from.getTime() && t <= f.to.getTime() && eventMatches(p, e, byTrace.get(e.traceId) ?? allByTrace.get(e.traceId));
    });
    const hits = evs.filter((e) => e.hit).map((e) => {
      const r = byTrace.get(e.traceId) ?? allByTrace.get(e.traceId);
      return {
        ts: e.ts, traceId: e.traceId, policyKey: p.key, policyType: p.type, policyId: p.id, limit: p.limit, unit: p.unit, period: p.period,
        errorType: e.errorType, alias: e.alias || r?.alias || "", model: r?.model ?? "", identity: r?.identity ?? "", name: r?.identityName ?? "(unknown)",
        group: r?.group ?? "", status: r?.status ?? 429, prompt: r?.prompt ?? "",
      };
    });
    const topBlocked = new Map<string, number>();
    hits.forEach((h) => topBlocked.set(h.name, (topBlocked.get(h.name) ?? 0) + 1));
    return {
      key: p.key, id: p.id, type: p.type, source: p.source, limit: p.limit, unit: p.unit, period: p.period, counterKey: p.counterKey.join(","),
      scope: p.scope, targets: p.targets.map((t) => ({ kind: t.kind, name: t.aliasName ?? t.name })),
      windowStart: new Date(start).toISOString(), windowEnd: new Date(end).toISOString(),
      evaluations: evs.length, hits: hits.length, hitRate: evs.length ? hits.length / evs.length : 0,
      totalUsed: users.reduce((a, u) => a + u.used, 0),
      peakPct: users[0]?.pct ?? 0, usersNearLimit: users.filter((u) => u.pct >= 0.8).length, usersOver: users.filter((u) => u.pct >= 1).length,
      users, hitLog: hits.sort((a, b) => b.ts.localeCompare(a.ts)),
      topBlocked: [...topBlocked.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 5),
    };
  }).sort((a, b) => b.hits - a.hits || b.peakPct - a.peakPct);
}

export type PolicyRow = ReturnType<typeof policiesReport>[number];

export const REPORT_DIMS: Record<string, (r: Req) => string> = {
  identity: (r) => r.identityName,
  upn: (r) => r.upn || r.identityName,
  group: (r) => r.group,
  model: (r) => r.model || "(failed / no model)",
  alias: (r) => r.alias || "(none)",
  provider: (r) => r.provider || "(unknown)",
  backend: (r) => r.backend || "(none)",
  apiKey: (r) => r.apiKey || "(Entra identity)",
  status: (r) => String(r.status),
  statusClass: (r) => statusClass(r.status),
  errorType: (r) => r.errorType || "(none)",
  costSource: (r) => r.costSource,
};

const periodKey = (ts: string, grain: string) => {
  if (grain === "month") return ts.slice(0, 7);
  if (grain === "week") {
    const d = new Date(ts);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return d.toISOString().slice(0, 10);
  }
  if (grain === "hour") return ts.slice(0, 13) + ":00";
  return ts.slice(0, 10);
};

export function buildReport(rows: Req[], dim1: string, dim2: string, grain: string) {
  const d1 = REPORT_DIMS[dim1], d2 = dim2 ? REPORT_DIMS[dim2] : null;
  if (!d1) throw new Error(`Unknown dimension ${dim1}`);
  if (dim2 && !d2) throw new Error(`Unknown dimension ${dim2}`);
  const m = new Map<string, { period: string; a: string; b: string; rs: Req[] }>();
  for (const r of rows) {
    const period = grain && grain !== "none" ? periodKey(r.ts, grain) : "";
    const a = d1(r), b = d2 ? d2(r) : "";
    const k = `${period}\u0000${a}\u0000${b}`;
    (m.get(k) ?? m.set(k, { period, a, b, rs: [] }).get(k)!).rs.push(r);
  }
  const out = [...m.values()].map(({ period, a, b, rs }) => {
    const s = summarize(rs);
    const row: Record<string, string | number> = {};
    if (period) row.period = period;
    row[dim1] = a;
    if (d2) row[dim2] = b;
    return Object.assign(row, {
      requests: s.requests, successes: s.successes, errors: s.errors, throttled: s.throttled,
      errorRate: Number(s.errorRate.toFixed(4)), inputTokens: s.inTok, outputTokens: s.outTok, cacheReadTokens: s.cacheRead,
      totalTokens: s.totalTokens, cost: Number(s.cost.toFixed(4)), avgLatencyMs: Math.round(s.avgLatency), p95LatencyMs: Math.round(s.p95),
      users: s.identities,
    });
  });
  out.sort((x, y) => String(x.period ?? "").localeCompare(String(y.period ?? "")) || (y.cost as number) - (x.cost as number));
  const totals = summarize(rows);
  return { rows: out, totals: { requests: totals.requests, cost: totals.cost, tokens: totals.totalTokens, errors: totals.errors, throttled: totals.throttled } };
}

// Every period in [from, to] at the given grain, using the same keys as the report rows.
export function periodsBetween(from: Date, to: Date, grain: string): string[] {
  const out: string[] = [];
  const step = grain === "hour" ? 3600e3 : grain === "week" ? 7 * 86400e3 : 86400e3;
  const seen = new Set<string>();
  const add = (d: Date) => { const k = periodKey(d.toISOString(), grain); if (!seen.has(k)) { seen.add(k); out.push(k); } };
  if (grain === "month") {
    const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
    while (d <= to) { add(d); d.setUTCMonth(d.getUTCMonth() + 1); }
  } else {
    for (let t = from.getTime(); t <= to.getTime(); t += step) add(new Date(t));
    add(to);
  }
  return out;
}

// Adds a zero row for every known entity (from config / Entra) and period that had no traffic, so the report lists
// the whole roster, not only the callers that happened to be active.
export function fillReport(rows: Record<string, string | number>[], dim: string, entities: string[], grain: string, from: Date, to: Date, cap = 20000) {
  const periods = grain && grain !== "none" ? periodsBetween(from, to, grain) : [""];
  if (entities.length * periods.length > cap) return rows;
  const have = new Set(rows.map((r) => `${r.period ?? ""}\u0000${r[dim]}`));
  const zero = { requests: 0, successes: 0, errors: 0, throttled: 0, errorRate: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, totalTokens: 0, cost: 0, avgLatencyMs: 0, p95LatencyMs: 0, users: 0 };
  const add: Record<string, string | number>[] = [];
  for (const p of periods) for (const e of entities) {
    if (have.has(`${p}\u0000${e}`)) continue;
    add.push(p ? { period: p, [dim]: e, ...zero } : { [dim]: e, ...zero });
  }
  const all = [...rows, ...add];
  all.sort((x, y) => String(x.period ?? "").localeCompare(String(y.period ?? "")) || (y.cost as number) - (x.cost as number) || String(x[dim]).localeCompare(String(y[dim])));
  return all;
}
