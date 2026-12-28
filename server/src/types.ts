export interface Req {
  ts: string;
  traceId: string;
  identity: string;
  identityName: string;
  group: string;
  groups: string[];
  upn: string;
  provider: string;
  costSource: "gateway" | "estimated" | "none";
  prompt: string;
  apiKey: string;
  alias: string;
  model: string;
  status: number;
  durationMs: number;
  inTok: number;
  outTok: number;
  cacheRead: number;
  cacheWrite: number;
  thinking: number;
  backend: string;
  attempts: number;
  circuit: string;
  errorType: string;
  cost: number;
}

export interface PolicyEvent {
  ts: string;
  traceId: string;
  type: string;
  id: string;
  alias: string;
  config: Record<string, any>;
  hit: boolean;
  errorType: string;
}

export interface BackendCall {
  ts: string;
  traceId: string;
  backend: string;
  attempt: number;
  durationMs: number;
  status: number;
  errorType: string;
  failureType: string;
  circuit: string;
  provider: string;
}

export interface Filters {
  from: Date;
  to: Date;
  identity: string[];
  group: string[];
  model: string[];
  alias: string[];
  apiKey: string[];
  backend: string[];
  statusClass: string[];
}

export interface Dataset {
  requests: Req[];
  policyEvents: PolicyEvent[];
  backendCalls: BackendCall[];
}
