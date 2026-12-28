import { DefaultAzureCredential } from "@azure/identity";
import { env } from "./config";

const credential = new DefaultAzureCredential(env.tenantId ? { tenantId: env.tenantId } : undefined);

export interface EntraGroup { id: string; name: string }
export interface EntraIdentity { id: string; type: "user" | "servicePrincipal" | "other"; name: string; upn: string; groups: EntraGroup[] }

const TTL = 30 * 60_000;
const cache = new Map<string, { at: number; v: EntraIdentity | null }>();
let lastError = "";
let lastOk = 0;

const enabled = () => !env.mock && (process.env.ENTRA_LOOKUP ?? "true").toLowerCase() !== "false";
const groupIds = () => (process.env.ENTRA_GROUP_IDS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
const groupPrefix = () => (process.env.ENTRA_GROUP_PREFIX ?? "").toLowerCase();
// Groups that only grant access to this dashboard are not business groups, so they never count as usage groups.
const accessGroupIds = () => `${process.env.ADMIN_GROUP_IDS ?? ""},${process.env.READER_GROUP_IDS ?? ""}`.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

async function graph(pathAndQuery: string): Promise<any> {
  const t = await credential.getToken("https://graph.microsoft.com/.default");
  const res = await fetch(`https://graph.microsoft.com/v1.0${pathAndQuery}`, { headers: { Authorization: `Bearer ${t.token}` } });
  if (!res.ok) throw new Error(`Graph ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

async function lookup(oid: string): Promise<EntraIdentity | null> {
  try {
    const obj = await graph(`/directoryObjects/${oid}`);
    const type = obj["@odata.type"] === "#microsoft.graph.user" ? "user" : obj["@odata.type"] === "#microsoft.graph.servicePrincipal" ? "servicePrincipal" : "other";
    let groups: EntraGroup[] = [];
    try {
      const coll = type === "user" ? "users" : type === "servicePrincipal" ? "servicePrincipals" : "";
      if (coll) {
        const m = await graph(`/${coll}/${oid}/transitiveMemberOf/microsoft.graph.group?$select=id,displayName,securityEnabled&$top=200`);
        groups = (m.value ?? []).filter((g: any) => g.securityEnabled !== false).map((g: any) => ({ id: g.id, name: g.displayName }));
      }
    } catch (e) { lastError = (e as Error).message; }
    const ids = groupIds(), prefix = groupPrefix(), access = accessGroupIds();
    groups = groups.filter((g) => !access.includes(g.id.toLowerCase()));
    if (ids.length) groups = groups.filter((g) => ids.includes(g.id.toLowerCase()));
    else if (prefix) groups = groups.filter((g) => g.name.toLowerCase().startsWith(prefix));
    groups.sort((a, b) => a.name.localeCompare(b.name));
    lastOk = Date.now();
    return { id: oid, type, name: obj.displayName ?? oid, upn: obj.userPrincipalName ?? obj.appId ?? "", groups };
  } catch (e) {
    lastError = (e as Error).message;
    return null;
  }
}

// Resolves Entra object ids to display names and (filtered) security-group membership. Cached 30 min.
export async function resolveIdentities(oids: string[]): Promise<Map<string, EntraIdentity>> {
  const out = new Map<string, EntraIdentity>();
  if (!enabled()) return out;
  const todo: string[] = [];
  for (const id of oids) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) continue;
    const c = cache.get(id);
    if (c && Date.now() - c.at < (c.v ? TTL : 5 * 60_000)) { if (c.v) out.set(id, c.v); } else todo.push(id);
  }
  for (let i = 0; i < todo.length; i += 8) {
    await Promise.all(todo.slice(i, i + 8).map(async (id) => {
      const v = await lookup(id);
      cache.set(id, { at: Date.now(), v });
      if (v) out.set(id, v);
    }));
  }
  return out;
}

export const entraStatus = () => ({ enabled: enabled(), lastOk: lastOk ? new Date(lastOk).toISOString() : null, lastError, cached: cache.size });

export interface GroupMember { id: string; name: string; upn: string }
const memberCache = new Map<string, { at: number; v: GroupMember[] | null }>();

// Full (transitive) user membership of an Entra group, by display name. Cached 15 min; null when Graph is unavailable.
export async function groupMembers(name: string): Promise<GroupMember[] | null> {
  if (!enabled() || !name || name === "Ungrouped" || name === "No Entra group" || name === "Anonymous" || name.startsWith("API keys")) return null;
  const c = memberCache.get(name);
  if (c && Date.now() - c.at < 15 * 60_000) return c.v;
  let v: GroupMember[] | null = null;
  try {
    const g = await graph(`/groups?$filter=${encodeURIComponent(`displayName eq '${name.replace(/'/g, "''")}'`)}&$select=id`);
    const id = g.value?.[0]?.id;
    if (id) {
      v = [];
      let next: string | undefined = `/groups/${id}/transitiveMembers/microsoft.graph.user?$select=id,displayName,userPrincipalName&$top=999`;
      while (next) {
        const page: any = await graph(next);
        for (const u of page.value ?? []) v.push({ id: u.id, name: u.displayName ?? u.id, upn: u.userPrincipalName ?? "" });
        next = page["@odata.nextLink"]?.replace("https://graph.microsoft.com/v1.0", "");
      }
    }
  } catch (e) { lastError = (e as Error).message; }
  memberCache.set(name, { at: Date.now(), v });
  return v;
}

export async function checkGraph(): Promise<{ ok: boolean; detail: string }> {
  if (!enabled()) return { ok: false, detail: "Disabled (ENTRA_LOOKUP=false or mock mode)" };
  try {
    const g = await graph("/groups?$top=5&$select=id,displayName");
    return { ok: true, detail: `Graph reachable, ${g.value?.length ?? 0}+ groups visible` };
  } catch (e) { return { ok: false, detail: (e as Error).message }; }
}
