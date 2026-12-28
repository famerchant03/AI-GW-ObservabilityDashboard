import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, "../../.env") });

export const env = {
  workspaceId: process.env.LOG_ANALYTICS_WORKSPACE_ID ?? "",
  tenantId: process.env.AZURE_TENANT_ID ?? "",
  mock: (process.env.USE_MOCK_DATA ?? "false").toLowerCase() === "true",
  port: Number(process.env.PORT ?? 4000),
  cacheTtl: Number(process.env.CACHE_TTL_SECONDS ?? 60) * 1000,
};

const cfgDir = path.resolve(here, "../config");
// Admin edits go to a persistent folder so they survive redeploys (/home/data on App Service, or DATA_DIR).
const dataDir = process.env.DATA_DIR || (process.env.WEBSITE_SITE_NAME && fs.existsSync("/home") ? "/home/data" : "");
function load<T>(file: string): T {
  const persisted = dataDir ? path.join(dataDir, file) : "";
  const p = persisted && fs.existsSync(persisted) ? persisted : path.join(cfgDir, file);
  return JSON.parse(fs.readFileSync(p, "utf8")) as T;
}

export interface Price { input: number; output: number; cacheRead: number; cacheWrite: number }
export interface Pricing { currency: string; models: Record<string, Price>; default: Price }
export interface GroupsCfg { identities: Record<string, string>; groups: Record<string, string[]> }

// Re-read on every call so admins can edit JSON without restarting.
export const getPricing = () => load<Pricing>("pricing.json");
export const getGroups = () => load<GroupsCfg>("groups.json");

function save(file: string, data: unknown) {
  if (dataDir) fs.mkdirSync(dataDir, { recursive: true });
  const p = path.join(dataDir || cfgDir, file);
  let note: string | undefined;
  try { note = JSON.parse(fs.readFileSync(p, "utf8"))._note; } catch { /* new file */ }
  fs.writeFileSync(p, JSON.stringify(note ? { _note: note, ...(data as object) } : data, null, 2) + "\n");
}
export const savePricing = (p: Pricing) => save("pricing.json", p);
export const saveGroups = (g: GroupsCfg) => save("groups.json", g);

export function groupOf(identity: string, cfg: GroupsCfg): string {
  for (const [g, members] of Object.entries(cfg.groups)) if (members.includes(identity)) return g;
  return "Ungrouped";
}
export function nameOf(identity: string, cfg: GroupsCfg): string {
  return cfg.identities[identity] ?? identity;
}
export function costOf(
  r: { model: string; inTok: number; outTok: number; cacheRead: number; cacheWrite: number },
  p: Pricing,
): number {
  const price = p.models[r.model] ?? p.default;
  return (
    (r.inTok * price.input + r.outTok * price.output + r.cacheRead * price.cacheRead + r.cacheWrite * price.cacheWrite) /
    1_000_000
  );
}
