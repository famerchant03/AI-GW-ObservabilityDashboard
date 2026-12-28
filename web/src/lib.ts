import { createContext, useContext } from "react";

export interface FilterState {
  range: string; // preset key or "custom"
  from: string;
  to: string;
  identity: string[];
  group: string[];
  model: string[];
  alias: string[];
  apiKey: string[];
  backend: string[];
  statusClass: string[];
}

export const DEFAULT_FILTERS: FilterState = {
  range: "24h", from: "", to: "", identity: [], group: [], model: [], alias: [], apiKey: [], backend: [], statusClass: [],
};

export const RANGE_PRESETS = [
  ["1h", "Last hour"], ["6h", "Last 6 hours"], ["24h", "Last 24 hours"], ["7d", "Last 7 days"], ["30d", "Last 30 days"], ["90d", "Last 90 days"], ["custom", "Custom…"],
] as const;

export function toQuery(f: FilterState, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  if (f.range === "custom" && f.from && f.to) {
    p.set("from", new Date(f.from).toISOString());
    p.set("to", new Date(f.to).toISOString());
  } else {
    p.set("range", f.range === "custom" ? "24h" : f.range);
  }
  (["identity", "group", "model", "alias", "apiKey", "backend", "statusClass"] as const).forEach((k) => {
    if (f[k].length) p.set(k, f[k].join(","));
  });
  Object.entries(extra).forEach(([k, v]) => p.set(k, v));
  return p.toString();
}

let tokenProvider: (() => Promise<string>) | null = null;
export const setTokenProvider = (p: () => Promise<string>) => { tokenProvider = p; };
export const getToken = async () => (tokenProvider ? tokenProvider() : "");
async function withAuth(h: Record<string, string> = {}) {
  const t = await getToken();
  return t ? { ...h, Authorization: `Bearer ${t}` } : h;
}

export async function api<T = any>(path: string, f?: FilterState, extra: Record<string, string> = {}, headers?: Record<string, string>): Promise<T> {
  const url = f ? `${path}?${toQuery(f, extra)}` : path;
  const res = await fetch(url, { headers: await withAuth(headers) });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `${res.status} ${res.statusText}`);
  }
  return res.json();
}

export interface Meta {
  identities: { value: string; label: string }[];
  groups: string[]; models: string[]; aliases: string[]; apiKeys: string[]; backends: string[]; providers?: string[]; statusClasses: string[];
  mock: boolean; currency: string;
}

export const FilterCtx = createContext<{ f: FilterState; meta: Meta | null; tick: number }>({
  f: DEFAULT_FILTERS, meta: null, tick: 0,
});
export const useFilters = () => useContext(FilterCtx);

export const NavCtx = createContext<{ openIdentity: (id: string) => void; refreshMeta: () => void }>({ openIdentity: () => {}, refreshMeta: () => {} });
export const useNav = () => useContext(NavCtx);

export async function send(method: string, path: string, body: unknown) {
  const res = await fetch(path, { method, headers: await withAuth({ "Content-Type": "application/json" }), body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error ?? res.statusText);
  return j;
}

export const fmt = {
  int: (n: number) => Math.round(n ?? 0).toLocaleString(),
  compact: (n: number) => Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n ?? 0),
  usd: (n: number) => (n ?? 0) < 1 && n > 0 ? `$${n.toFixed(4)}` : `$${(n ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
  pct: (n: number) => `${((n ?? 0) * 100).toFixed(1)}%`,
  ms: (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(2)} s` : `${Math.round(n ?? 0)} ms`),
  dt: (s: string) => new Date(s).toLocaleString(),
};
