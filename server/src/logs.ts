import { DefaultAzureCredential } from "@azure/identity";
import { env, getGroups, getPricing, groupOf, costOf } from "./config";
import type { BackendCall, Dataset, PolicyEvent, Req } from "./types";
import { generateMock } from "./mock";
import { resolveIdentities } from "./entra";

const credential = new DefaultAzureCredential(env.tenantId ? { tenantId: env.tenantId } : undefined);

// Transient failures (timeouts, 429, 5xx, dropped sockets) are retried; a hung request is aborted after 90s so it cannot wedge the page.
export async function runKql(query: string, from: Date, to: Date): Promise<Record<string, any>[]> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await runKqlOnce(query, from, to);
    } catch (e) {
      lastErr = e;
      const m = (e as Error).message || "";
      if (!/Log Analytics (429|5\d\d)|abort|timeout|fetch failed|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN/i.test(m)) throw e;
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
  }
  throw lastErr;
}

async function runKqlOnce(query: string, from: Date, to: Date): Promise<Record<string, any>[]> {
  const token = await credential.getToken("https://api.loganalytics.io/.default");
  if (!token) throw new Error("Could not acquire Log Analytics token. Run `az login`.");
  const res = await fetch(`https://api.loganalytics.io/v1/workspaces/${env.workspaceId}/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, timespan: `${from.toISOString()}/${to.toISOString()}` }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw new Error(`Log Analytics ${res.status}: ${(await res.text()).slice(0, 600)}`);
  const json: any = await res.json();
  const t = json.tables?.[0];
  if (!t) return [];
  const cols: string[] = t.columns.map((c: any) => c.name);
  return t.rows.map((row: any[]) => Object.fromEntries(row.map((v, i) => [cols[i], v])));
}

const REQUESTS_KQL = `
let root = OTelSpans
| where Kind == "Server"
| extend a = parse_json(Attributes)
| where isnotempty(tostring(a['gen_ai.request.model']))
| project TraceId, ts = TimeGenerated, durationMs = DurationMs,
    status = toint(a['http.response.status_code']),
    alias = tostring(a['gen_ai.request.model']),
    oid = tostring(a['azure.ai_gateway.identity.claims.oid']),
    errorType = tostring(a['error.type']);
let usage = OTelLogs
| extend a = parse_json(Attributes)
| where isnotempty(tostring(a['gen_ai.response.id']))
| project TraceId,
    apiKey = tostring(a['azure.ai_gateway.api_key_id']),
    model = tostring(a['gen_ai.response.model']),
    inTok = tolong(a['azure.ai_gateway.client.usage.input_tokens']),
    outTok = tolong(a['azure.ai_gateway.client.usage.output_tokens']),
    cacheRead = tolong(a['azure.ai_gateway.client.usage.cache_read_input_tokens']),
    cacheWrite = tolong(a['azure.ai_gateway.client.usage.cache_creation_input_tokens']),
    thinking = tolong(a['azure.ai_gateway.client.usage.output_tokens_details.thinking_tokens']),
    backend = tostring(a['azure.ai_gateway.routing.backend']),
    attempts = toint(a['azure.ai_gateway.routing.attempt']),
    circuit = tostring(a['azure.ai_gateway.routing.circuit.state']),
    gwCost = todouble(a['azure.ai_gateway.client.token.cost']),
    provider = tostring(a['gen_ai.provider.name']);
let prompts = OTelLogs
| extend a = parse_json(Attributes)
| where isnotempty(tostring(a['gen_ai.input.messages']))
| extend m = parse_json(tostring(a['gen_ai.input.messages'])).messages
| extend lastm = m[array_length(m) - 1]
| extend c = iff(gettype(lastm.content) == "string", tostring(lastm.content), coalesce(tostring(lastm.content[0].text), tostring(lastm.content)))
| summarize prompt = substring(take_any(c), 0, 300) by TraceId;
root
| join kind=leftouter (usage | summarize arg_max(inTok, *) by TraceId) on TraceId
| project-away TraceId1
| join kind=leftouter prompts on TraceId
| project-away TraceId1
| order by ts desc
| take 100000`;

const POLICY_KQL = `
OTelSpans
| where Name startswith "policy "
| extend a = parse_json(Attributes)
| project TraceId, ts = TimeGenerated,
    type = tostring(a['azure.ai_gateway.policy.type']),
    id = tostring(a['azure.ai_gateway.policy.id']),
    alias = tostring(a['gen_ai.request.model']),
    config = tostring(a['azure.ai_gateway.policy.configuration']),
    errorType = tostring(a['error.type']),
    hit = StatusCode == "Error"
| take 100000`;

const BACKEND_KQL = `
OTelSpans
| where Kind == "Client" or Name startswith "chat " or Name == "backend"
| extend a = parse_json(Attributes)
| where isnotempty(tostring(a['azure.ai_gateway.routing.backend']))
| project TraceId, ts = TimeGenerated, durationMs = DurationMs,
    backend = tostring(a['azure.ai_gateway.routing.backend']),
    attempt = toint(a['azure.ai_gateway.routing.attempt']),
    status = toint(a['http.response.status_code']),
    errorType = tostring(a['error.type']),
    failureType = tostring(a['azure.ai_gateway.routing.failure.type']),
    circuit = tostring(a['azure.ai_gateway.routing.circuit.state']),
    provider = tostring(a['gen_ai.provider.name'])
| take 100000`;

const n = (v: any) => (v == null || v === "" ? 0 : Number(v));
// Cost comes from the gateway (azure.ai_gateway.client.token.cost, priced from the Microsoft catalogue).
// COST_FALLBACK=estimate additionally prices requests the gateway didn't cost, using server/config/pricing.json.
const COST_FALLBACK = (process.env.COST_FALLBACK ?? "gateway").toLowerCase() === "estimate";
const s = (v: any) => (v == null ? "" : String(v));

export function providerOf(model: string): string {
  const m = model.toLowerCase();
  if (/claude|anthropic/.test(m)) return "Anthropic";
  if (/gpt|^o\d|openai|text-embedding/.test(m)) return "OpenAI";
  if (/llama|phi|mistral|deepseek|grok|cohere/.test(m)) return "Foundry (" + (m.match(/llama|phi|mistral|deepseek|grok|cohere/)![0]) + ")";
  if (/gemini/.test(m)) return "Google";
  return model ? "Other" : "(unknown)";
}

function safeJson(x: string): Record<string, any> {
  try { return JSON.parse(x); } catch { return {}; }
}

const TRACE_WINDOW = () => [new Date(Date.now() - 90 * 86400_000), new Date()] as const;
const checkTrace = (id: string) => { if (!/^[a-f0-9]{16,64}$/i.test(id)) throw new Error("Invalid trace id"); };

export async function traceSpans(traceId: string): Promise<Record<string, any>[]> {
  if (env.mock) return [];
  checkTrace(traceId);
  const q = `OTelSpans | where TraceId == "${traceId}"
    | project ts = TimeGenerated, endTime = EndTime, SpanId, ParentSpanId, Name, Kind, DurationMs, StatusCode, StatusMessage, Attributes
    | order by ts asc`;
  const rows = await runKql(q, ...TRACE_WINDOW());
  return rows.map((r) => ({ ...r, Attributes: safeJson(s(r.Attributes)) }));
}

// Log records for a trace: gateway log attributes plus the full prompt / response bodies.
export async function traceConversation(traceId: string) {
  if (env.mock) return { input: null, output: null, logs: [] };
  checkTrace(traceId);
  const rows = await runKql(
    `OTelLogs | where TraceId == "${traceId}" | project ts = TimeGenerated, SeverityText, Body, Attributes | order by ts asc`,
    ...TRACE_WINDOW());
  let input: any = null, output: any = null;
  const logs = rows.map((r) => {
    const a = safeJson(s(r.Attributes));
    if (a["gen_ai.input.messages"] != null) input = typeof a["gen_ai.input.messages"] === "string" ? safeJson(a["gen_ai.input.messages"]) : a["gen_ai.input.messages"];
    if (a["gen_ai.output.messages"] != null) output = typeof a["gen_ai.output.messages"] === "string" ? safeJson(a["gen_ai.output.messages"]) : a["gen_ai.output.messages"];
    delete a["gen_ai.input.messages"];
    delete a["gen_ai.output.messages"];
    return { ts: r.ts, severity: r.SeverityText, body: r.Body, attributes: a };
  });
  return { input, output, logs };
}

export async function workspaceCheck(): Promise<{ ok: boolean; detail: string }> {
  if (env.mock) return { ok: true, detail: "Mock data" };
  try {
    const r = await runKql("OTelSpans | summarize n = count(), latest = max(TimeGenerated)", new Date(Date.now() - 7 * 86400_000), new Date());
    return { ok: true, detail: `${r[0]?.n ?? 0} spans in last 7d, latest ${r[0]?.latest ?? "n/a"}` };
  } catch (e) { return { ok: false, detail: (e as Error).message }; }
}

export async function loadDataset(from: Date, to: Date): Promise<Dataset> {
  const groupsCfg = getGroups();
  const pricing = getPricing();

  let requests: Req[];
  let policyEvents: PolicyEvent[];
  let backendCalls: BackendCall[];

  if (env.mock) {
    const m = generateMock(from, to);
    requests = m.requests;
    policyEvents = m.policyEvents;
    backendCalls = m.backendCalls;
    return { requests, policyEvents, backendCalls };
  }

  const [reqRows, polRows, beRows] = await Promise.all([
    runKql(REQUESTS_KQL, from, to),
    runKql(POLICY_KQL, from, to),
    runKql(BACKEND_KQL, from, to).catch(() => []),
  ]);

  const ents = await resolveIdentities([...new Set(reqRows.map((r) => s(r.oid)).filter(Boolean))]);

  requests = reqRows.map((r) => {
    const identity = r.oid ? s(r.oid) : r.apiKey ? `key:${r.apiKey}` : "anonymous";
    const base = {
      model: s(r.model), inTok: n(r.inTok), outTok: n(r.outTok), cacheRead: n(r.cacheRead), cacheWrite: n(r.cacheWrite),
    };
    const ent = ents.get(identity);
    const entGroups = ent?.groups.map((g: { name: string }) => g.name) ?? [];
    const manualGroup = groupOf(identity, groupsCfg);
    const noGroup = identity.startsWith("key:") ? "API keys (no group)" : identity === "anonymous" ? "Anonymous" : "No Entra group";
    const groups = entGroups.length ? entGroups : manualGroup !== "Ungrouped" ? [manualGroup] : [];
    const identityName = ent?.name ?? groupsCfg.identities[identity] ?? (identity.startsWith("key:") ? `API key: ${identity.slice(4)}` : identity);
    const gw = r.gwCost != null && Number(r.gwCost) > 0;
    return {
      ts: s(r.ts), traceId: s(r.TraceId), identity, identityName, upn: ent?.upn ?? "",
      group: groups[0] ?? noGroup, groups,
      apiKey: s(r.apiKey), alias: s(r.alias), ...base,
      provider: s(r.provider) || providerOf(s(r.model) || s(r.alias)),
      status: n(r.status), durationMs: n(r.durationMs), thinking: n(r.thinking),
      backend: s(r.backend), attempts: n(r.attempts), circuit: s(r.circuit), errorType: s(r.errorType),
      prompt: s(r.prompt), costSource: gw ? "gateway" : COST_FALLBACK ? "estimated" : "none",
      cost: gw ? Number(r.gwCost) : COST_FALLBACK ? costOf(base, pricing) : 0,
    } as Req;
  });

  policyEvents = polRows.map((r) => ({
    ts: s(r.ts), traceId: s(r.TraceId), type: s(r.type), id: s(r.id), alias: s(r.alias),
    config: safeJson(s(r.config)), hit: r.hit === true || r.hit === "true", errorType: s(r.errorType),
  }));

  backendCalls = beRows.map((r) => ({
    ts: s(r.ts), traceId: s(r.TraceId), backend: s(r.backend), attempt: n(r.attempt), durationMs: n(r.durationMs),
    status: n(r.status), errorType: s(r.errorType), failureType: s(r.failureType), circuit: s(r.circuit), provider: s(r.provider),
  }));

  return { requests, policyEvents, backendCalls };
}

