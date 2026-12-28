import { groupMembers } from "./entra";
import type { Req } from "./types";

export const isRealGroup = (g: string) => !!g && !(g === "Ungrouped" || g === "No Entra group" || g === "Anonymous" || g.startsWith("API keys"));
// Budgets are planned per person: only Entra object ids count. API keys ("key:...") and "anonymous" are not users.
export const isUser = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

export interface RosterEntry { identity: string; name: string; upn: string; groups: string[] }

// Who the gateway serves: every caller seen over the lookback window plus every member of the Entra groups those callers
// belong to. This does not depend on the date range being viewed, so quiet groups and users still show up (with zeros).
export async function buildRoster(lookback: Req[]): Promise<{ entries: RosterEntry[]; groups: string[] }> {
  const byId = new Map<string, RosterEntry>();
  const groups = new Set<string>();
  const addGroup = (e: RosterEntry, g: string) => { if (isRealGroup(g) && !e.groups.includes(g)) e.groups.push(g); };
  for (const r of lookback) {
    if (!isUser(r.identity)) continue;
    const e = byId.get(r.identity) ?? { identity: r.identity, name: r.identityName, upn: r.upn, groups: [] };
    (r.groups?.length ? r.groups : [r.group]).forEach((g) => addGroup(e, g));
    byId.set(r.identity, e);
  }
  byId.forEach((e) => e.groups.forEach((g) => groups.add(g)));
  for (const g of [...groups]) {
    const full = await groupMembers(g);
    for (const m of full ?? []) {
      const e = byId.get(m.id) ?? { identity: m.id, name: m.name, upn: m.upn, groups: [] };
      addGroup(e, g);
      byId.set(m.id, e);
    }
  }
  return { entries: [...byId.values()], groups: [...groups].sort() };
}
