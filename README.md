# AI Gateway Observability

An admin dashboard, reporting layer and self-service API for the **Azure AI Gateway** (`Microsoft.ApiManagement/aigateways`). It reads the gateway's OpenTelemetry logs from Log Analytics / Application Insights, the gateway's ARM configuration and Microsoft Graph, and turns them into usage, cost, policy-utilisation and chargeback views that the built-in monitoring does not provide.

No database, no agents, read-only against Azure. Runs in your own subscription.

![Overview](docs/img/overview.png)

## What it adds over default monitoring

| Gap in default monitoring | What this app does |
|---|---|
| No report export | CSV and a styled PDF on every table and page, plus a Reports page with presets and a ZIP of all CSVs |
| One caller or all callers only | Multi-select filters for identity, group, model, alias, key and backend |
| No group-based reporting | Groups and Users pages based on Entra ID groups; a user in several groups is never double-counted |
| No policy usage vs limit | Policy usage: allocation vs used, peak, utilisation, near/over counts, overrides, per group and per user |
| Users cannot see their own spend | Self-service "My usage" page and `/api/me/usage` returning only the signed-in user's data |

## Pages

Live (10s refresh), Overview, Cost analytics, Usage and chargeback, Users, Groups, Reports, Policies and limits, Policy usage, Self-service preview, Backends, Errors, Request explorer (trace drawer with policy evaluation, waterfall, prompt/response, raw spans), Settings.

| | |
|---|---|
| ![Cost](docs/img/costs.png) | ![Errors](docs/img/errors.png) |
| ![Reports](docs/img/reports.png) | ![Request explorer](docs/img/requests.png) |

## Where data comes from

| Data | Source |
|---|---|
| Requests, tokens, latency, traces, policy spans, prompts/responses | Log Analytics (`OTelSpans`, `OTelLogs`) |
| Policies (cost, token, rate limits), aliases, models | Gateway ARM config (`AIGW_RESOURCE_ID`), read-only |
| Names and groups | Entra ID via Microsoft Graph (`ENTRA_LOOKUP=true`); `server/config/groups.json` is an optional override |
| Cost | Taken from the AI Gateway logs (`azure.ai_gateway.client.token.cost`). A price table is optional and only used in estimate mode ([docs/COST.md](docs/COST.md)) |

A policy hit is a policy span with error status. Utilisation uses calendar-aligned UTC windows.

## Access model (Entra)

- `Observability.Admin` role (or `ADMIN_OIDS` / `ADMIN_GROUP_IDS`): everything, including prompts and Settings.
- `Observability.Reader` role (or `READER_OIDS` / `READER_GROUP_IDS`): read-only dashboard, prompts hidden.
- Anyone else who signs in: "My usage" only (their own spend, policy utilisation and blocked requests).

## Quick start (local)

```powershell
az login
copy .env.example .env      # fill in tenant, workspace, and optionally gateway ID
npm run install:all
npm run dev                 # UI http://localhost:5173, API http://localhost:4000
```

Set `USE_MOCK_DATA=true` to explore with synthetic data and no Azure access.

## Documentation

| Document | Purpose |
|---|---|
| [docs/SOP.md](docs/SOP.md) | Manual step-by-step runbook: Entra app, RBAC, Web App, settings, validation, troubleshooting |
| [docs/DEPLOY-AZURE.md](docs/DEPLOY-AZURE.md) | **Deploy to Azure**: Web App, managed identity, app settings, GitHub connection |
| [docs/CICD.md](docs/CICD.md) | Pipeline: push to `main` updates the Azure Web App; releases, rollback, troubleshooting |
| [docs/COST.md](docs/COST.md) | How cost is calculated and the cost modes (`gateway` or `estimate`) |
| [docs/WHITEPAPER.md](docs/WHITEPAPER.md) | Full explanation: architecture, data flow, Entra, tech stack, config reference, pitch guide ([Word version](docs/AI-Gateway-Observability-White-Paper.docx)) |
| `deploy/setup.ps1` | Scripted version of the SOP (app registration, roles, Web App) |

## Environment variables

Copy `.env.example` for local use; on Azure set them as App Service application settings. Never commit real values.

| Variable | Purpose |
|---|---|
| `AZURE_TENANT_ID` | Tenant |
| `LOG_ANALYTICS_WORKSPACE_ID` | Workspace holding the gateway logs |
| `AZURE_CLIENT_ID` / `AZURE_CLIENT_SECRET` | Service principal; leave blank locally (uses `az login`) or on Azure with a managed identity |
| `AIGW_RESOURCE_ID` | Gateway ARM ID (blank = auto-discover) |
| `AIGW_API_VERSION` | ARM API version (`2026-11-01`) |
| `AUTH_REQUIRED`, `AUTH_TENANT_ID`, `AUTH_CLIENT_ID` | Entra sign-in for the dashboard |
| `ADMIN_ROLE`, `ADMIN_OIDS`, `ADMIN_GROUP_IDS` | Admin access |
| `READER_ROLE`, `READER_OIDS`, `READER_GROUP_IDS` | Read-only access |
| `ENTRA_LOOKUP`, `ENTRA_GROUP_IDS`, `ENTRA_GROUP_PREFIX` | Group and name lookup scope |
| `PROMPTS_ENABLED`, `USERS_CAN_SEE_OWN_PROMPTS` | Prompt visibility (privacy) |
| `COST_FALLBACK` | `gateway` (default: cost from gateway logs) or `estimate` (also price uncosted requests from the optional price table) |
| `CACHE_TTL_SECONDS`, `PORT`, `USE_MOCK_DATA` | Runtime tuning and demo mode |
| `DATA_DIR` | Folder for persisted settings (defaults to `/home/data` on App Service) |

## Config files (`server/config`)

Both are optional.

- `pricing.json` (optional price table, USD per 1M tokens; placeholders). Only used when `COST_FALLBACK=estimate` and for the input/output/cache split on the Cost page. Cost itself comes from the gateway logs. In estimate mode, models the gateway prices use the gateway cost and models it does not price use your table, so you only enter prices for those ([details](docs/COST.md#mixing-gateway-prices-and-your-own-prices)).
- `groups.json` (optional overrides, including API keys as `key:<id>`). Groups normally come from Entra.

Edits made in Settings are saved under `DATA_DIR` and survive redeploys.

## How it works

1. The AI Gateway emits OpenTelemetry spans and logs to Application Insights / Log Analytics (`OTelSpans`, `OTelLogs`).
2. The API (Node/Express) runs KQL against the workspace using a managed identity (or `az login` locally) and caches results for `CACHE_TTL_SECONDS`.
3. It reads policies, aliases and models from the gateway's ARM configuration (read-only) and resolves names and groups through Microsoft Graph.
4. Each request is enriched with identity, group, model, tokens, latency, policy outcome and cost (from the gateway logs).
5. The React UI calls the API with the user's Entra token. The API decides what each caller may see: admin, reader or self-service "My usage".
6. Admins filter by multiple identities, groups, models and keys, and export PDF/CSV reports.

## Deploy and update

Deployment is a GitHub Actions workflow that signs in to Azure with an Entra app (OIDC). Pushing to `main` builds and deploys to your Azure Web App with GitHub Actions and OIDC (no stored passwords). Tags `v*` publish a downloadable release zip.

1. Follow [docs/DEPLOY-AZURE.md](docs/DEPLOY-AZURE.md) once to create the Web App, then [docs/CICD.md](docs/CICD.md) to connect GitHub (Entra app, secrets, `AZURE_WEBAPP_NAME` variable).
2. After that, commit and push. The site updates itself. See [docs/CICD.md](docs/CICD.md).

## Repository layout

```
server/   Node 22 + TypeScript + Express API (logs, ARM, Graph, auth, policy usage)
web/      React + Vite admin UI and self-service portal
deploy/   setup.ps1 (infra script), runtime-package.json (what runs on the host)
docs/     SOP, Deploy to Azure, CI/CD, cost, white paper
.github/  build and deploy workflow
```

## Security notes

- Read-only: the app never changes the gateway or its policies.
- No secrets in this repository. Use app settings, Key Vault references or a managed identity.
- Prompts are visible to admins only, and only when `PROMPTS_ENABLED=true`.
