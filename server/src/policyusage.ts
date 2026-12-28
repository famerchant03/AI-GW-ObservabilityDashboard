import { eventMatches, windowStart, type PolicyRow } from "./analytics";
import { groupMembers, resolveIdentities } from "./entra";
import { isRealGroup, isUser } from "./roster";
import { matchesPolicy, type GwConfig, type GwPolicy } from "./gateway";
import type { PolicyEvent, Req } from "./types";

const metricOf = (type: string, r: Req) => (type === "costLimit" ? r.cost : type === "tokenLimit" ? r.inTok + r.outTok : 1);

// Policies seen in traces that no longer exist in the gateway config (deleted or edited since). Kept apart from the live list.
export function retiredPolicies(gw: GwConfig, events: PolicyEvent[]) {
  if (gw.source !== "gateway") return [];
  const liveIds = new Set(gw.policies.map((p) => p.id).filter(Boolean));
  const liveSig = new Set(gw.policies.map((p) => `${p.type}|${p.period}|${p.limit}`));
  const m = new Map<string, { id: string; type: string; limit: number; period: string; aliases: Set<string>; evaluations: number; firstSeen: string; lastSeen: string }>();
  for (const e of events) {
    const limit = Number(e.config.amount ?? e.config.count ?? e.config.callsPerPeriod ?? 0);
    const period = String(e.config.period ?? "");
    if (e.id ? liveIds.has(e.id) && liveSig.has(`${e.type}|${period}|${limit}`) : liveSig.has(`${e.type}|${period}|${limit}`)) continue;
    const k = `${e.id}|${e.type}|${period}|${limit}`;
    const r = m.get(k) ?? { id: e.id, type: e.type, limit, period, aliases: new Set<string>(), evaluations: 0, firstSeen: e.ts, lastSeen: e.ts };
    r.aliases.add(e.alias); r.evaluations++;
    if (e.ts < r.firstSeen) r.firstSeen = e.ts;
    if (e.ts > r.lastSeen) r.lastSeen = e.ts;
    m.set(k, r);
  }
  return [...m.values()].map((r) => ({ ...r, aliases: [...r.aliases] })).sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
}
const describe = (p: { type: string; limit: number; unit: string; period: string }) => `${p.type} ${p.unit === "USD" ? "$" + p.limit : p.limit + " " + p.unit} / ${p.period}`;

// Policy-centric utilisation: for each gateway policy, who it is assigned to (groups / users, from Entra + traffic),
// the budget it grants them, how much of it is used, plus layered limits, explicit overrides and config drift.
export async function policyUsageReport(
  gw: GwConfig, report: PolicyRow[], usage: Req[], events: PolicyEvent[], from: Date, to: Date, lookback: Req[] = [],
) {
  const policyByKey = new Map(gw.policies.map((p) => [p.key, p]));
  const memberCache = new Map<string, Awaited<ReturnType<typeof groupMembers>>>();
  const members = async (g: string) => {
    if (!memberCache.has(g)) memberCache.set(g, g === "API keys" ? null : await groupMembers(g));
    return memberCache.get(g)!;
  };

  const API_KEYS_GROUP = "API keys";
  const out = [];
  for (const row of report) {
    const p = policyByKey.get(row.key) as GwPolicy | undefined;
    // A policy keyed on the API key budgets each key like a user; otherwise keys and anonymous callers are not budgeted.
    const ck = String(row.counterKey ?? "").toLowerCase();
    const keyed = /key|subscription/.test(ck), keyOnly = keyed && !ck.split(",").includes("identity");
    const counts = (id: string) => (id.startsWith("key:") ? keyed : isUser(id) && !keyOnly);
    const perIdentity = !row.counterKey || row.counterKey.split(",").includes("identity") || row.counterKey === "";
    const inRange = usage.filter((r) => {
      const t = Date.parse(r.ts);
      return t >= from.getTime() && t <= to.getTime() && !!p && matchesPolicy(p, r);
    });
    const win = new Map(row.users.map((u) => [u.identity, u]));
    const hitsBy = new Map<string, number>();
    row.hitLog.forEach((h) => hitsBy.set(h.identity, (hitsBy.get(h.identity) ?? 0) + 1));

    const seen = new Map<string, { name: string; upn: string; group: string; groups: string[]; requests: number; spend: number; metric: number; last: string; aliases: Set<string>; peak: number }>();
    const buckets = new Map<string, number>();
    for (const r of inRange) {
      const e = seen.get(r.identity) ?? { name: r.identityName, upn: r.upn, group: r.group, groups: r.groups ?? [], requests: 0, spend: 0, metric: 0, last: "", aliases: new Set<string>(), peak: 0 };
      e.requests++; e.spend += r.cost; e.metric += metricOf(row.type, r);
      if (r.alias) e.aliases.add(r.alias);
      if (r.ts > e.last) e.last = r.ts;
      const bk = `${r.identity}|${windowStart(p!.periodSec, new Date(r.ts))}`;
      const bv = (buckets.get(bk) ?? 0) + metricOf(row.type, r);
      buckets.set(bk, bv);
      if (bv > e.peak) e.peak = bv;
      seen.set(r.identity, e);
    }

    // Audience of the policy: everyone who has used its targets over the lookback (not just the viewed range),
    // so groups and users stay stable while the date range changes.
    const aud = new Map<string, { group: string; groups: string[] }>();
    if (p) for (const r of lookback) if (counts(r.identity) && matchesPolicy(p, r)) aud.set(r.identity, { group: r.group, groups: r.groups ?? [] });
    seen.forEach((u, id) => { if (counts(id)) aud.set(id, { group: u.group, groups: u.groups }); });
    const realGroupsOf = (u: { group: string; groups: string[] }, id = "") => (id.startsWith("key:") ? [API_KEYS_GROUP] : (u.groups.length ? u.groups : [u.group]).filter(isRealGroup));
    const groupNames = new Map<string, number>();
    aud.forEach((u, id) => realGroupsOf(u, id).forEach((g) => groupNames.set(g, (groupNames.get(g) ?? 0) + 1)));
    const names = row.targets.map((t) => t.name).join(", ");
    const userRows = new Map<string, any>();
    const groupsOut = [];
    // A person is counted once for the policy, however many of its groups they belong to.
    const allMembers = new Set<string>();
    for (const [g] of [...groupNames.entries()].sort((a, b) => b[1] - a[1])) {
      const full = await members(g);
      const memberIds = new Set<string>();
      aud.forEach((u, id) => { if (realGroupsOf(u, id).includes(g)) memberIds.add(id); });
      full?.forEach((m) => memberIds.add(m.id));
      const observed = [...memberIds].filter((id) => seen.has(id)).length;
      memberIds.forEach((id) => allMembers.add(id));
      const population = memberIds.size;
      const used = [...memberIds].reduce((a, id) => a + (win.get(id)?.used ?? 0), 0);
      const allocation = perIdentity ? row.limit * population : population ? row.limit : 0;
      const pcts = [...memberIds].map((id) => win.get(id)?.pct ?? 0);
      groupsOut.push({
        group: g, alias: [...new Set([...memberIds].flatMap((id) => [...(seen.get(id)?.aliases ?? [])]))].join(", ") || names,
        entraMembers: full ? full.length : null, population, activeUsers: observed,
        allocation, usedInWindow: used, utilisation: allocation ? used / allocation : 0,
        peakUsed: perIdentity ? Math.max(0, ...[...memberIds].map((id) => seen.get(id)?.peak ?? 0)) : [...memberIds].reduce((a, id) => a + (seen.get(id)?.peak ?? 0), 0),
        peakPct: Math.max(0, ...pcts), nearLimit: pcts.filter((x) => x >= 0.8).length, overLimit: pcts.filter((x) => x >= 1).length,
        hitsInRange: [...memberIds].reduce((a, id) => a + (hitsBy.get(id) ?? 0), 0),
        requestsInRange: [...memberIds].reduce((a, id) => a + (seen.get(id)?.requests ?? 0), 0),
        spendInRange: [...memberIds].reduce((a, id) => a + (seen.get(id)?.spend ?? 0), 0),
        coverage: population ? observed / population : 0,
      });
      for (const id of memberIds) {
        if (userRows.has(id)) { userRows.get(id).groups.push(g); continue; }
        const s = seen.get(id), m = full?.find((x) => x.id === id), w = win.get(id);
        userRows.set(id, {
          identity: id, name: s?.name ?? m?.name ?? id, upn: s?.upn ?? m?.upn ?? "", group: g, groups: [g],
          usedInWindow: w?.used ?? 0, peakUsed: s?.peak ?? 0, alias: [...(s?.aliases ?? [])].join(", "), limit: row.limit, pct: w?.pct ?? 0, requestsInRange: s?.requests ?? 0, spendInRange: s?.spend ?? 0,
          hitsInRange: hitsBy.get(id) ?? 0, lastSeen: s?.last ?? "",
          status: (w?.pct ?? 0) >= 1 ? "over" : (w?.pct ?? 0) >= 0.8 ? "near" : s ? "active" : "idle",
        });
      }
    }
    // Real users that belong to none of the business groups (no Entra group). API keys and anonymous callers are not users and are summarised separately.
    aud.forEach((a, id) => {
      if (userRows.has(id)) return;
      const s = seen.get(id);
      const w = win.get(id);
      allMembers.add(id);
      userRows.set(id, {
        identity: id, name: s?.name ?? id, upn: s?.upn ?? "", group: id.startsWith("key:") ? API_KEYS_GROUP : "No Entra group", groups: [id.startsWith("key:") ? API_KEYS_GROUP : "No Entra group"],
        usedInWindow: w?.used ?? 0, peakUsed: s?.peak ?? 0, alias: [...(s?.aliases ?? [])].join(", "), limit: row.limit, pct: w?.pct ?? 0, requestsInRange: s?.requests ?? 0, spendInRange: s?.spend ?? 0,
        hitsInRange: hitsBy.get(id) ?? 0, lastSeen: s?.last ?? "", status: (w?.pct ?? 0) >= 1 ? "over" : (w?.pct ?? 0) >= 0.8 ? "near" : s ? "active" : "idle",
      });
    });
    const nonUser = [...seen.entries()].filter(([id]) => !counts(id)).map(([, s]) => s);
    const nonUserSpend = nonUser.reduce((a, s) => a + s.spend, 0), nonUserRequests = nonUser.reduce((a, s) => a + s.requests, 0);
    const users = [...userRows.values()].sort((a, b) => b.pct - a.pct || b.spendInRange - a.spendInRange);

    // Overrides ---------------------------------------------------------------------------------------------
    // Overrides: users who get a different limit from the policy's default.
    type Ov = { identity: string; name: string; upn: string; group: string; defaultLimit: number; overrideLimit: number | null; source: string; note: string };
    const overrideUsers: Ov[] = [];
    const who = (id: string) => { const u = userRows.get(id); return { identity: id, name: u?.name ?? ents.get(id)?.name ?? id, upn: u?.upn ?? ents.get(id)?.upn ?? "", group: u?.group ?? ents.get(id)?.groups?.[0]?.name ?? "" }; };
    const extra = p?.extra ?? {};
    // Override entries look like { claims: [{ name: "oid", value: "<guid>" }, ...], amount: 100 }.
    const claimId = (o: Record<string, any>) => {
      const cl: { name: string; value: string }[] = Array.isArray(o.claims) ? o.claims : [];
      const pick = (n: string) => cl.find((c) => String(c.name).toLowerCase() === n)?.value;
      const oid = pick("oid"); if (oid) return String(oid);
      const key = pick("apikey") ?? pick("api_key_id") ?? pick("azp") ?? pick("appid");
      if (key) return /^[0-9a-f-]{36}$/i.test(String(key)) ? String(key) : `key:${key}`;
      const other = cl.find((c) => String(c.name).toLowerCase() !== "tid");
      return other ? String(other.value) : "";
    };
    const claimOids: string[] = [];
    for (const v of Object.values(extra)) for (const it of Array.isArray(v) ? v : [v]) { const id = it && typeof it === "object" ? claimId(it as any) : ""; if (/^[0-9a-f-]{36}$/i.test(id)) claimOids.push(id); }
    const ents = claimOids.length ? await resolveIdentities(claimOids).catch(() => new Map()) : new Map<string, any>();
    // 1) Explicit entries in the gateway policy config (any override/exception style field naming an identity).
    for (const [k, v] of Object.entries(extra)) {
      if (!/override|exception|exempt|allow|deny|per|identity|group/i.test(k)) continue;
      for (const it of Array.isArray(v) ? v : [v]) {
        const o = (it && typeof it === "object" ? it : { identity: String(it) }) as Record<string, any>;
        const id = claimId(o) || String(o.identity ?? o.oid ?? o.user ?? o.userId ?? o.subject ?? o.principal ?? o.apiKey ?? o.key ?? o.group ?? "");
        const lim = Number(o.amount ?? o.limit ?? o.count ?? o.callsPerPeriod);
        overrideUsers.push({ ...who(id), defaultLimit: row.limit, overrideLimit: isFinite(lim) && lim > 0 ? lim : null, source: "Gateway config", note: `${k}: ${JSON.stringify(it)}` });
      }
    }
    // 2) Users the gateway actually evaluated against a different limit than the policy default, while it was
    // applying the default to others at about the same time (a per-user limit in effect).
    const traceUser = new Map(usage.map((r) => [r.traceId, r.identity]));
    const latest = new Map<string, { ts: string; limit: number }>();
    // The gateway config is the source of truth; older limits seen in traces are history, so only use them when the config lists no overrides.
    if (p?.id && overrideUsers.length === 0) {
      for (const e of events) {
        if (e.id !== p.id) continue;
        const id = traceUser.get(e.traceId);
        const lim = Number(e.config.amount ?? e.config.count ?? e.config.callsPerPeriod ?? 0);
        if (!id || !lim) continue;
        const cur = latest.get(id);
        if (!cur || e.ts > cur.ts) latest.set(id, { ts: e.ts, limit: lim });
      }
      const DAY = 24 * 3600 * 1000;
      const atDefault = [...latest.values()].filter((x) => x.limit === row.limit).map((x) => Date.parse(x.ts));
      latest.forEach((x, id) => {
        if (x.limit === row.limit) return;
        if (atDefault.some((t) => Math.abs(t - Date.parse(x.ts)) < DAY))
          overrideUsers.push({ ...who(id), defaultLimit: row.limit, overrideLimit: x.limit, source: "Seen in gateway traces", note: `Evaluated against ${x.limit} on ${x.ts.slice(0, 16).replace("T", " ")} while others had ${row.limit}` });
      });
    }
    const seenCfg = new Map<number, { count: number; first: string; last: string; period: string }>();
    for (const e of events) {
      if (!p || !(p.id && e.id === p.id)) continue;
      const lim = Number(e.config.amount ?? e.config.count ?? e.config.callsPerPeriod ?? 0);
      if (!lim) continue;
      const c = seenCfg.get(lim) ?? { count: 0, first: e.ts, last: e.ts, period: String(e.config.period ?? "") };
      c.count++; if (e.ts < c.first) c.first = e.ts; if (e.ts > c.last) c.last = e.ts;
      seenCfg.set(lim, c);
    }
    // One row per person: the same override can be found in the gateway config and in traces.
    const mergedOv = new Map<string, Ov>();
    for (const o of overrideUsers) {
      const k = o.identity;
      const m = mergedOv.get(k);
      if (!m) mergedOv.set(k, { ...o });
      else { if (!m.source.includes(o.source)) m.source += " + " + o.source; if (o.note && !m.note.includes(o.note)) m.note += " | " + o.note; }
    }
    overrideUsers.splice(0, overrideUsers.length, ...mergedOv.values());
    const limitOf = (id: string) => overrideUsers.find((o) => o.identity === id && o.overrideLimit)?.overrideLimit ?? row.limit;
    const history = [...seenCfg.entries()].map(([limit, c]) => ({ limit, evaluations: c.count, firstSeen: c.first, lastSeen: c.last }));
    // People in several groups count once; peak is the worst single window, not a sum of individual peaks.
    const allocationTotal = perIdentity ? row.limit * allMembers.size : groupsOut.length ? row.limit : 0;
    const usedTotal = [...allMembers].reduce((a, id) => a + (win.get(id)?.used ?? 0), 0);
    const overrideAllocation = perIdentity ? overrideUsers.reduce((a, o) => a + (o.overrideLimit ?? 0), 0) : 0;
    const peakWorst = perIdentity ? Math.max(0, ...[...seen.values()].map((u) => u.peak)) : Math.max(0, ...buckets.values());
    out.push({
      key: row.key, id: row.id, type: row.type, label: describe(row), limit: row.limit, unit: row.unit, period: row.period,
      counterKey: row.counterKey, scope: row.scope, perIdentity, targets: row.targets,
      windowStart: row.windowStart, windowEnd: row.windowEnd,
      users: users.length, allocatedUsers: allMembers.size, activeUsers: users.filter((u) => u.requestsInRange > 0).length,
      allocation: allocationTotal, overrideAllocation, usedInWindow: usedTotal, utilisation: allocationTotal ? usedTotal / allocationTotal : 0,
      peakUsed: peakWorst, peakUtilisation: perIdentity ? Math.max(0, ...[...seen.entries()].map(([id, u]) => u.peak / limitOf(id))) : row.limit ? peakWorst / row.limit : 0,
      spendInRange: users.reduce((a, u) => a + u.spendInRange, 0) + nonUserSpend, requestsInRange: users.reduce((a, u) => a + u.requestsInRange, 0) + nonUserRequests,
      nonUserSpend, nonUserRequests, nonUserCallers: nonUser.length,
      hitsInRange: row.hits, usersNear: users.filter((u) => u.status === "near").length, usersOver: users.filter((u) => u.status === "over").length,
      groups: groupsOut, members: users, overrideUsers, hasOverride: overrideUsers.length > 0, limitHistory: history, extraConfig: Object.entries(extra).map(([k, v]) => ({ field: k, value: JSON.stringify(v) })),
    });
  }
  return out.sort((a, b) => b.utilisation - a.utilisation || b.hitsInRange - a.hitsInRange);
}
