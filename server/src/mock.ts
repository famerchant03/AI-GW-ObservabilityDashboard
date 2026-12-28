import { getGroups, getPricing, groupOf, nameOf, costOf } from "./config";
import type { BackendCall, Dataset, PolicyEvent, Req } from "./types";

// Deterministic PRNG so mock data is stable between refreshes
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

const IDENTITIES = [
  "11111111-aaaa-4bbb-8ccc-000000000004",
  "11111111-aaaa-4bbb-8ccc-000000000005",
  "key:master",
  "11111111-aaaa-4bbb-8ccc-000000000001",
  "11111111-aaaa-4bbb-8ccc-000000000002",
  "11111111-aaaa-4bbb-8ccc-000000000003",
];
const ALIASES: [string, string, number][] = [
  ["VIP-Alias-claude-sonnet-5-5", "claude-sonnet-5-5", 0.4],
  ["nonvip-alias-claude-sonnet-5-5", "claude-sonnet-5-5", 0.25],
  ["VIP-Alias-claude-opus-5-5", "claude-opus-5-5", 0.15],
  ["nonvip-alias-gpt-sol-6.1", "gpt-6.1-sol", 0.2],
];
const BACKENDS = ["fz-gw-models/claude-sonnet-5-5", "fz-gw-models/claude-opus-5-5", "fz-gw-models/gpt-6.1-sol"];

export function generateMock(from: Date, to: Date): Dataset {
  const r = rng(42);
  const groups = getGroups();
  const pricing = getPricing();
  const requests: Req[] = [];
  const policyEvents: PolicyEvent[] = [];
  const backendCalls: BackendCall[] = [];
  const start = Math.max(from.getTime(), to.getTime() - 35 * 86400_000);
  const span = to.getTime() - start;
  const total = Math.min(6000, Math.max(200, Math.round(span / 3_600_000) * 9));

  for (let i = 0; i < total; i++) {
    const t = start + (i / total) * span + r() * 600_000;
    const hour = new Date(t).getUTCHours();
    if (r() > 0.35 + 0.65 * Math.exp(-Math.pow((hour - 9) / 5, 2))) continue;
    const identity = IDENTITIES[Math.floor(Math.pow(r(), 1.6) * IDENTITIES.length)];
    let pick = r(), acc = 0, chosen = ALIASES[0];
    for (const a of ALIASES) { acc += a[2]; if (pick <= acc) { chosen = a; break; } }
    const traceId = Math.floor(r() * 2 ** 52).toString(16).padStart(16, "0") + i.toString(16).padStart(16, "0");
    const roll = r();
    let status = 200, errorType = "";
    if (roll > 0.97) { status = 429; errorType = "OpenAITokenLimitExceeded"; }
    else if (roll > 0.945) { status = 500; errorType = "BackendError"; }
    else if (roll > 0.93) { status = 499; }
    const ok = status === 200;
    const inTok = ok ? Math.round(50 + r() * r() * 9000) : 0;
    const outTok = ok ? Math.round(30 + r() * r() * 3000) : 0;
    const base = { model: ok ? chosen[1] : "", inTok, outTok, cacheRead: ok && r() > 0.7 ? Math.round(inTok * 0.5) : 0, cacheWrite: 0 };
    const backend = ok ? BACKENDS.find((b) => b.endsWith(chosen[1])) ?? BACKENDS[0] : "";
    const attempts = ok && r() > 0.93 ? 2 : 1;
    requests.push({
      ts: new Date(t).toISOString(), traceId, identity, identityName: nameOf(identity, groups), group: groupOf(identity, groups),
      groups: groupOf(identity, groups) === "Ungrouped" ? [] : [groupOf(identity, groups)], upn: "",
      provider: chosen[1].includes("claude") ? "Anthropic" : "OpenAI", costSource: "estimated" as const, prompt: ok ? `Mock prompt ${i}` : "",
      apiKey: identity.startsWith("key:") ? identity.slice(4) : "", alias: chosen[0], ...base, status,
      durationMs: Math.round((ok ? 600 : 150) + r() * r() * 9000), thinking: ok && r() > 0.8 ? Math.round(outTok * 0.4) : 0,
      backend, attempts, circuit: "closed", errorType, cost: costOf(base, pricing),
    });
    const cfgs: [string, Record<string, any>][] = [
      ["costLimit", { type: "costLimit", amount: 0.1, period: "hour", counterKey: ["identity"] }],
      ["tokenLimit", { type: "tokenLimit", count: 20000, period: "minute", counterKey: ["identity"] }],
      ["requestRateLimit", { type: "requestRateLimit", callsPerPeriod: 100, periodSeconds: 60, counterKey: ["identity"] }],
    ];
    for (const [type, config] of cfgs) {
      policyEvents.push({
        ts: new Date(t).toISOString(), traceId, type, id: type === "costLimit" ? "cost-limit-policy-demo" : "", alias: chosen[0],
        config, hit: status === 429 && type === "tokenLimit", errorType: status === 429 && type === "tokenLimit" ? errorType : "",
      });
    }
    if (backend) {
      for (let a = 1; a <= attempts; a++) {
        backendCalls.push({
          ts: new Date(t).toISOString(), traceId, backend, attempt: a, durationMs: Math.round(500 + r() * 4000),
          status: a < attempts ? 503 : 200, errorType: "", failureType: a < attempts ? "serviceUnavailable" : "", circuit: "closed", provider: "anthropic",
        });
      }
    }
  }
  return { requests, policyEvents, backendCalls };
}
