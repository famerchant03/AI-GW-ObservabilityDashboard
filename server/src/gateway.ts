import { DefaultAzureCredential } from "@azure/identity";
import { env } from "./config";
import { runKql } from "./logs";

const credential = new DefaultAzureCredential(env.tenantId ? { tenantId: env.tenantId } : undefined);
const API = process.env.AIGW_API_VERSION ?? "2026-11-01";
const TTL = Number(process.env.GATEWAY_CONFIG_TTL_SECONDS ?? 15) * 1000;

export interface GwTarget { kind: "alias" | "model"; name: string; aliasName?: string; models?: string[] }
export interface GwPolicy {
  key: string; id: string; type: string; limit: number; unit: string; period: string; periodSec: number;
  counterKey: string[]; scope: string; targets: GwTarget[]; source: "gateway" | "telemetry";
  extra: Record<string, unknown>; // any configuration fields beyond the known ones (e.g. overrides/exceptions)
}
export interface GwConfig {
  source: "gateway" | "telemetry" | "none"; resourceId: string; error: string; fetchedAt: string;
  aliases: { name: string; aliasName: string; models: string[]; endpoints: string[]; selectionOrder: string[]; policies: number }[];
  models: { name: string; displayName: string; providerKind: string; endpoints: string[]; policies: number }[];
  apiKeys: { name: string; displayName: string; state: string; expires: string }[];
  policies: GwPolicy[];
}

export const PERIOD_SEC: Record<string, number> = { second: 1, minute: 60, hour: 3600, day: 86400, week: 604800, month: 2592000 };
export const UNIT: Record<string, string> = { costLimit: "USD", tokenLimit: "tokens", requestRateLimit: "calls" };

let cached: { at: number; v: GwConfig } | null = null;
let resourceId = process.env.AIGW_RESOURCE_ID ?? "";

async function armToken() {
  return (await credential.getToken("https://management.azure.com/.default")).token;
}
async function arm(path: string): Promise<any[]> {
  const token = await armToken();
  let url: string | undefined = `https://management.azure.com${resourceId}/${path}?api-version=${API}`;
  const out: any[] = [];
  while (url) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`ARM ${path} ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const j: any = await res.json();
    out.push(...(j.value ?? []));
    url = j.nextLink;
  }
  return out;
}

async function discoverResourceId(): Promise<string> {
  if (resourceId) return resourceId;
  const rows = await runKql(
    `OTelResources | where isnotempty(tostring(parse_json(Attributes)['cloud.resource_id'])) | take 1 | project id = tostring(parse_json(Attributes)['cloud.resource_id'])`,
    new Date(Date.now() - 30 * 86400_000), new Date());
  resourceId = String(rows[0]?.id ?? "");
  return resourceId;
}

function limitOf(p: any): number {
  return Number(p.amount ?? p.count ?? p.callsPerPeriod ?? p.calls ?? p.limit ?? 0);
}

export function normalizePolicy(p: any, target: GwTarget, source: GwPolicy["source"]): GwPolicy {
  const type = String(p.type ?? "unknown");
  const period = String(p.period ?? (p.periodSeconds ? `${p.periodSeconds}s` : ""));
  const periodSec = Number(p.periodSeconds ?? PERIOD_SEC[period] ?? 3600);
  const counterKey = Array.isArray(p.counterKey) ? p.counterKey.map(String) : p.counterKey ? [String(p.counterKey)] : [];
  const limit = limitOf(p);
  const id = String(p.id ?? "");
  const key = id || `${type}|${period}|${limit}|${counterKey.join(",")}`;
  const KNOWN = new Set(["type", "id", "amount", "count", "callsPerPeriod", "calls", "limit", "period", "periodSeconds", "counterKey", "scope"]);
  const extra = Object.fromEntries(Object.entries(p).filter(([k]) => !KNOWN.has(k)));
  return { key, id, type, limit, unit: UNIT[type] ?? "units", period, periodSec, counterKey, scope: String(p.scope ?? ""), targets: [target], source, extra };
}

function dedupe(list: GwPolicy[]): GwPolicy[] {
  const m = new Map<string, GwPolicy>();
  for (const p of list) {
    const e = m.get(p.key);
    if (!e) { m.set(p.key, { ...p, targets: [...p.targets] }); continue; }
    for (const t of p.targets) if (!e.targets.some((x) => x.kind === t.kind && x.name === t.name)) e.targets.push(t);
  }
  return [...m.values()];
}

const last = (s: string) => s.split("/").pop() ?? s;

async function fromGateway(): Promise<GwConfig> {
  const rid = await discoverResourceId();
  if (!rid) throw new Error("AI gateway resource id not found. Set AIGW_RESOURCE_ID in .env.");
  const [aliases, models, keys] = await Promise.all([arm("aliases"), arm("models"), arm("apiKeys").catch(() => [])]);
  const policies: GwPolicy[] = [];
  const aliasView = aliases.map((a) => {
    const pr = a.properties ?? {};
    const mods = (pr.backendModels ?? []).map((b: any) => last(b.resourceId ?? ""));
    const target: GwTarget = { kind: "alias", name: a.name, aliasName: pr.aliasName, models: mods };
    (pr.policies ?? []).forEach((p: any) => policies.push(normalizePolicy(p, target, "gateway")));
    return { name: a.name, aliasName: pr.aliasName ?? a.name, models: mods, endpoints: (pr.gatewayEndpoints ?? []).map((e: any) => e.url), selectionOrder: pr.selectionOrder ?? [], policies: (pr.policies ?? []).length };
  });
  const modelView = models.map((m) => {
    const pr = m.properties ?? {};
    const target: GwTarget = { kind: "model", name: pr.deployment?.modelName ?? m.name, aliasName: undefined };
    (pr.policies ?? []).forEach((p: any) => policies.push(normalizePolicy(p, target, "gateway")));
    return { name: m.name, displayName: pr.displayName ?? m.name, providerKind: pr.providerKind ?? "", endpoints: (pr.endpoints ?? []).map((e: any) => e.path), policies: (pr.policies ?? []).length };
  });
  return {
    source: "gateway", resourceId: rid, error: "", fetchedAt: new Date().toISOString(),
    aliases: aliasView, models: modelView,
    apiKeys: keys.map((k) => ({ name: k.name, displayName: k.properties?.displayName ?? k.name, state: k.properties?.state ?? "", expires: k.properties?.expirationDate ?? "" })),
    policies: dedupe(policies),
  };
}

// Fallback when ARM is unreachable: reconstruct policies from the configs recorded on policy spans.
async function fromTelemetry(error: string): Promise<GwConfig> {
  const rows = await runKql(
    `OTelSpans | where Name startswith "policy " | extend a = parse_json(Attributes)
     | summarize any(tostring(a['azure.ai_gateway.policy.configuration'])) by alias = tostring(a['gen_ai.request.model']), type = tostring(a['azure.ai_gateway.policy.type']), cfg = tostring(a['azure.ai_gateway.policy.configuration'])`,
    new Date(Date.now() - 30 * 86400_000), new Date()).catch(() => []);
  const list: GwPolicy[] = [];
  for (const r of rows) {
    try {
      const c = JSON.parse(String(r.cfg));
      list.push(normalizePolicy({ ...c, type: r.type }, { kind: "alias", name: String(r.alias), aliasName: String(r.alias), models: [] }, "telemetry"));
    } catch { /* skip */ }
  }
  return { source: list.length ? "telemetry" : "none", resourceId, error, fetchedAt: new Date().toISOString(), aliases: [], models: [], apiKeys: [], policies: dedupe(list) };
}

export async function getGatewayConfig(force = false): Promise<GwConfig> {
  if (!force && cached && Date.now() - cached.at < TTL) return cached.v;
  let v: GwConfig;
  if (env.mock) v = { source: "none", resourceId: "", error: "mock mode", fetchedAt: new Date().toISOString(), aliases: [], models: [], apiKeys: [], policies: [] };
  else {
    try { v = await fromGateway(); } catch (e) { v = await fromTelemetry((e as Error).message); }
  }
  cached = { at: Date.now(), v };
  return v;
}

export async function checkArm(): Promise<{ ok: boolean; detail: string }> {
  const c = await getGatewayConfig(true);
  return c.source === "gateway"
    ? { ok: true, detail: `${c.aliases.length} aliases, ${c.models.length} models, ${c.policies.length} policies from ${c.resourceId}` }
    : { ok: false, detail: c.error || "Not available" };
}

const lc = (s?: string) => (s ?? "").toLowerCase();

// Does a request fall under a policy target?
export function matchesTarget(t: GwTarget, r: { alias: string; model: string }): boolean {
  const a = lc(r.alias), m = lc(r.model);
  if (t.kind === "alias") return a === lc(t.name) || a === lc(t.aliasName);
  const n = lc(t.name);
  return a === n || m === n || (m !== "" && m.includes(n)) || a.endsWith(`/${n}`) || a.endsWith(n);
}
export const matchesPolicy = (p: GwPolicy, r: { alias: string; model: string }) => p.targets.some((t) => matchesTarget(t, r));
