AI Gateway Observability

White paper: how the product works, what it does, and how to take it to customers

A monitoring, cost-governance and self-service reporting layer for the Azure AI Gateway (Microsoft.ApiManagement/aigateways).

Audience: pre-sales, solution and customer success teams, with no development background assumed.

Version: pilot build 2026-12-23 (users-reports-4), document revised 24 Dec 2026. Status: working pilot, validated on one gateway.

Contents


## 1. Executive summary

The Azure AI Gateway sits in front of AI models (for example GPT and Claude) and applies rules such as spending limits and rate limits. It records everything it does as logs in Azure Monitor (Log Analytics / Application Insights). The built-in monitoring dashboard is deliberately basic.

AI Gateway Observability is a web application that reads those logs and the gateway's own configuration and turns them into what administrators and finance teams actually need: who is using which model, what it costs, who belongs to which group, how close each person or group is to its policy limit, and reports that can be exported.


| In one sentence<br>It answers "who is using our AI, what is it costing, and are our limits working?" without any new data pipeline, database or agent: it only reads what Azure already holds. |
|---|


#### Why customers care

- Visibility: usage and spend by user, group, model, alias and backend, live and historical.
- Governance: policy utilisation (spend or tokens against each limit), overrides, and who is near or over a limit.
- Chargeback: cost per group or person with CSV and PDF export.
- Self-service: every employee can sign in and see only their own usage and limits.
- Low risk to adopt: read-only access, no database, runs in the customer's own Azure subscription, data never leaves their tenant.

## 2. The problem it solves

The default gateway monitoring leaves gaps that customers raise repeatedly:


| # | Gap in default monitoring | How this product closes it |
|---|---|---|
| 1 | No export of reports (no PDF, no CSV). | Every table exports to CSV and PDF; a Reports page builds management reports. |
| 2 | Usage can be viewed for one caller or all callers, not a chosen set. | Multi-select filters for identity, group, model, alias, key and backend. |
| 3 | No group-based reporting. | Groups and Users pages, grouped by Microsoft Entra ID (Azure AD) security groups, with per-model detail. |
| 4 | No view of policy usage against the limit (for example a $500 group budget: used versus allocated). | Policy usage page: allocation, used, peak, utilisation, near/over counts, per group and per user. |
| 5 | Users cannot see their own spend against their policy; there is no API for it. | Self-service portal and a /api/me/usage endpoint that returns only the signed-in person's data. |


## 3. What the product is

It is a single small web application with two parts, hosted together:

- The dashboard (what people see): a website built with React. It has the sidebar pages described in section 4.
- The service (what does the work): a Node.js / TypeScript program that logs in to Azure, asks questions of the logs, reads the gateway configuration, looks up names and groups in Entra ID, and serves the results to the website.
It deploys as one Azure App Service (or any container host). It has no database. Everything is read from Azure on demand and cached for a short time (default 60 seconds), so the numbers are close to live.


### Plain-language glossary


| Term | Meaning |
|---|---|
| Log Analytics workspace | The Azure store where the gateway's logs land. This product queries it with a query language called KQL. |
| OpenTelemetry (OTel) tables | The standard log format the gateway writes: OTelLogs and OTelSpans. |
| Alias | A friendly name clients use to call a model (for example nonvip-alias-gpt-sol-6.1). The gateway maps it to real models. |
| Policy | A rule on the gateway, such as a cost limit of $0.10 per hour or a token limit of 100 per minute. |
| Override | A different limit for one person or key than the policy default. |
| Entra ID | Microsoft's identity service (formerly Azure AD): users, groups and sign-in. |
| Managed identity / service principal | An identity an application uses to log in to Azure without a person. |
| Graph | Microsoft Graph: the API used to read user and group names from Entra ID. |
| Utilisation | Used divided by allocated: how much of the available limit is consumed in the current window. |


## 4. Features and capabilities


### 4.1 Administrator dashboard


| Page | What it gives an administrator |
|---|---|
| Live | Near real-time view of requests, errors, throttling and spend for the last 15 minutes up to 24 hours. |
| Overview | Headline numbers (requests, tokens, cost, error rate, latency), trends over time, top models, top users, comparison with the previous period. |
| Costs | Cost by model, group, identity and token type (input, output, cache), with trend. Cost is what the gateway reports. |
| Usage and chargeback | Usage per model or identity with export, for charging teams back. |
| Groups | One row per Entra group: requests, tokens, cost, members. Expand a row to see usage per model and per member. |
| Users | One row per person or key: usage, cost, share of total, error rate, 429 (throttle) count, last seen. Expand for usage per model and per alias. |
| Reports | Eight standard reports (chargeback, user spend vs policy, model and alias usage, top spenders, compliance, errors, cost forecast, idle users), an advanced report builder and policy compliance detail. All export to CSV and PDF. |
| Policies | The live policies configured on the gateway, and every time a policy blocked a request. |
| Policy usage | For each policy: allocated, used in the current window, peak window, spend, utilisation, near/over limit, overrides, and drill-down by group and by user. |
| Backends and Errors | Health and failover of the model backends; error types and trends. |
| Request explorer | Search individual requests and open one trace. The conversation text is shown only to admins and only if enabled. |
| Settings | Cost fallback prices, group overrides, and the local admin account. |


### 4.2 Self-service portal for every user

People who are not administrators or readers see a personal page instead: spend, tokens, requests, throttling, daily trend, usage per model with provider badges, and each of their policy limits with how much they have used. They can print or save it as PDF. The same data is exposed to automation through the API endpoint /api/me/usage.


### 4.3 Access levels


| Level | What they can do |
|---|---|
| Admin | Everything, including Settings, conversation text (if enabled) and the local admin account. |
| Reader | All dashboards, read-only. Prompts and conversation text are hidden. |
| User | Only their own usage and limits (self-service). |
| Local admin | A break-glass username and password account that is managed inside the app, for when Entra sign-in is not available. |


### 4.4 Cross-cutting capabilities

- Filters that apply across pages: time range, identities, groups, models, aliases, API keys, backends, status class.
- Every table can be filtered, expanded to show all columns in full, and exported to CSV or PDF.
- Light and dark themes; sign-out button; sign-in page with Microsoft and local admin options.

## 5. Architecture

The product has four layers. Data only flows inward to the service; nothing is written back to the customer's gateway or logs.


| Layer | What it is | Talks to |
|---|---|---|
| 1. Browser | The React dashboard and the self-service page. Users sign in with Microsoft (MSAL library). | The service, over HTTPS, with the user's sign-in token. |
| 2. Service (API) | Node.js / TypeScript Express app. Checks the token, applies access rules, runs queries, calculates, caches. | Azure Monitor, Azure Resource Manager, Microsoft Graph. |
| 3. Azure sources | Log Analytics workspace (logs), the AI Gateway resource (configuration), Entra ID (names and groups). | Read-only. |
| 4. Hosting | Azure App Service (Linux, Node 22) in the customer's subscription. Docker image also supported. | Configured through App Settings. |


| Key design choices<br>No database (nothing to back up or secure). Read-only roles only. Short-lived cache instead of storing data. The service does the calculating, so numbers on every page agree with each other. |
|---|


## 6. How the data is fetched


### 6.1 Source 1: usage logs (Log Analytics)

The service logs in to Azure and runs KQL queries against the workspace using the Azure Monitor query API. Two tables are used:

- OTelLogs: one row per gateway event. Carries the model requested and used, token counts, identity, API key, policy evaluations, routing and (optionally) the prompt and response.
- OTelSpans: timing and status for each request (duration, success or failure).
The service joins them into one normalised row per request (code name: Req) holding who, which group, which alias and model, tokens in and out, status, latency, cost and trace id. Every page is a different view of those rows.


#### Important gateway fields that are read


| Field in the logs | Used for |
|---|---|
| azure.ai_gateway.identity.claims.oid | Who made the call (the person's Entra object id). |
| azure.ai_gateway.api_key_id | Calls made with an API key rather than a person. |
| gen_ai.request.model / gen_ai.response.model / gen_ai.provider.name | Model and provider, shown in Usage and in provider badges. |
| azure.ai_gateway.client.usage.input_tokens / output_tokens / cache and thinking tokens | Token counts and token-type split. |
| azure.ai_gateway.client.token.cost | The cost the gateway itself calculated from the Microsoft price catalogue. |
| azure.ai_gateway.policy.id / type / configuration | Which policy was evaluated, its type and configured limit, and whether it blocked the call. |
| azure.ai_gateway.routing.backend / attempt / failure.type / circuit.state | Backend health, failovers and errors. |
| gen_ai.input.messages / output.messages | Conversation text, only if the customer allows it. |


### 6.2 Source 2: gateway configuration (Azure Resource Manager)

Logs show what happened; the configuration shows what was intended. The service calls the Azure management API for the AI Gateway resource (AIGW_RESOURCE_ID) to read its aliases, models, backends and policies with their limits and targets. This is what lets the dashboard say "limit $0.10 per hour on these aliases" and compute utilisation. If the configuration cannot be read, the dashboard falls back to limits inferred from the logs and labels them as inferred.


### 6.3 Source 3: names and groups (Microsoft Graph)

Logs contain only object ids. The service asks Graph to turn them into display names, user principal names and group memberships, and caches the answers for 30 minutes. Only business groups count; the groups that merely grant access to this dashboard are excluded so they never appear as usage groups.


### 6.4 How cost is determined

- Default (gateway-only): cost is the amount the gateway logged. If the gateway logged no cost for a model, cost shows as $0. In the pilot, GPT carried a cost and Claude did not.
- Optional estimate (COST_FALLBACK=estimate): for requests with no gateway cost, the service multiplies tokens by a price table kept in Settings (USD per 1 million tokens). Real gateway cost is never overwritten. Use this for demos or when the gateway does not price a model.
In a real customer environment the gateway takes prices from the Microsoft catalogue and writes the cost into the logs, so no price table is needed.


### 6.5 How the policy numbers are calculated


| Measure | Meaning |
|---|---|
| Allocated | Default limit multiplied by the number of unique budgeted identities in scope (real users, each counted once even if in several groups; API keys only when the policy is keyed on the API key). Overrides are never mixed in. |
| Override allocation | Shown separately: the extra limits set for individual people in the gateway configuration. |
| Used (current window) | Spend or tokens consumed in the current policy window (for example this clock hour, UTC). |
| Utilisation | Used divided by Allocated for the current window. Zero when nobody has called in that window. |
| Peak window | The worst single window in the chosen date range, not a sum of individual peaks. |
| Spend (range) | Total cost over the whole selected date range. |
| Near / Over | People at 80% or more / at or above 100% of their own limit. |
| Overrides | Taken from the gateway configuration. Older limits seen only in past traces are ignored when the configuration lists overrides; one row per person. |


## 7. Microsoft Entra connectivity


### 7.1 Two separate identities

It helps to separate two things that both involve Entra ID:


|  | People signing in | The service reading Azure |
|---|---|---|
| Purpose | Decide who may open the dashboard and what they see. | Read logs, gateway configuration and directory names. |
| Mechanism | Entra app registration, single sign-on, token checked by the service. | Client credentials (app id + secret) or a managed identity. |
| Settings | AUTH_REQUIRED, AUTH_TENANT_ID, AUTH_CLIENT_ID, admin and reader groups. | AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET. |


### 7.2 Sign-in flow for a person

- The person opens the website. The browser redirects to Microsoft sign-in (MSAL).
- Microsoft returns a signed token addressed to this app (scope access_as_user).
- The browser sends the token with every request. The service verifies the signature and issuer against the tenant's published keys, and the audience against the app's client id.
- The service decides the level: Admin or Reader if the person's object id or group (or app role) is in the configured lists; otherwise User.
- Admin and Reader see the full dashboard (Reader without prompts). Everyone else sees only their own page. The service enforces this; hiding menus in the browser is not what protects the data.

### 7.3 Permissions the service needs


| Permission | Where | Why it is needed |
|---|---|---|
| Log Analytics Reader | On the Log Analytics workspace (Azure RBAC) | To run read-only queries on the gateway logs. |
| Reader | On the AI Gateway resource (or its subscription for auto-discovery) | To read aliases, models, backends and policies so limits and targets are known. |
| User.Read.All (Graph application permission, admin consent) | Entra ID | To turn object ids into names and user principal names. |
| GroupMember.Read.All (Graph application permission, admin consent) | Entra ID | To find which groups a person belongs to and the full member list of a group (population for Allocated). |
| Application.Read.All (Graph application permission, admin consent) | Entra ID | To name service principals and applications that call the gateway. |

None of these permissions allows changing anything. If a customer does not want group names, setting ENTRA_LOOKUP=false removes the need for the three Graph permissions, at the cost of showing ids instead of names.


### 7.4 Groups as the reporting unit

Reporting groups are Entra security groups. A person in two groups appears in both group views but is counted once in policy totals. Customers can restrict which groups count with ENTRA_GROUP_IDS or ENTRA_GROUP_PREFIX (for example only groups starting with AI-).


### 7.5 Local admin (break-glass)

An Entra administrator can create one local administrator in Settings. The password is stored as a salted scrypt hash in a small JSON file in the persistent data folder (/home/data on App Service); no database. Sessions last 8 hours by default, five wrong passwords from one address lock it for 15 minutes, and changing the password signs everyone out.


## 8. Technology stack: languages, libraries and runtime

This section is the technical fact sheet. It tells you what the product is written in, which building blocks it uses, and what actually gets installed on the web app.


| Short answer to "which language, which DLLs?"<br>The product is written in TypeScript (a typed form of JavaScript), about 5,100 lines in total. It runs on Node.js 22. There are no .NET DLLs and no Windows components: it is not a .NET application. The server code is compiled into one JavaScript file (server.mjs) and the website into a small set of static files. Nothing needs to be installed on the web app other than Node.js, which Azure App Service already provides. |
|---|


### 8.1 Languages and where each is used


| Language | Where | What it does |
|---|---|---|
| TypeScript (about 2,100 lines) | server/src/*.ts | The back end: queries logs, reads gateway configuration, calls Microsoft Graph, checks sign-in, calculates every number and serves the API. |
| TypeScript with React JSX (about 3,000 lines) | web/src/*.tsx and *.ts | The front end: every dashboard page, tables, filters, exports and the sign-in screen. |
| KQL (Kusto Query Language) | Inside server/src/logs.ts | The query language of Log Analytics. The back end sends KQL text to Azure Monitor to read the gateway logs. |
| CSS | web/src/styles.css | Look and feel, light and dark themes. |
| PowerShell | deploy/setup.ps1 | One-time setup script that creates the Entra app, roles and web app. |
| JSON | server/config/*.json, package.json | Price table, group overrides and the dependency lists. |


### 8.2 Runtime and tooling


| Component | Version | Role |
|---|---|---|
| Node.js | 22 (LTS) | Runs the service. Provided by Azure App Service (Linux, Node 22) or the Docker base image node:22-alpine. |
| TypeScript | 5.6 | Compiler used to check the code for mistakes before it is packaged. Not needed at run time. |
| esbuild | bundled with tsx/vite | Packs the whole server and its libraries into the single file server/dist/server.mjs (target node22). |
| Vite | 5.4 | Builds and compresses the website into web/dist (HTML, JavaScript, CSS). |
| tsx | 4.19 | Runs TypeScript directly during development. Not used in the packaged build. |


### 8.3 Libraries used by the service (back end)


| Library | Version | Why it is there |
|---|---|---|
| express | 4.21 | The web server framework: receives requests, routes them to the right code, returns JSON, and serves the website files. |
| @azure/identity | 4.5 | Microsoft's official library for logging in to Azure as an application (client secret) or managed identity. Gives the access tokens used for Log Analytics, Azure Resource Manager and Graph. |
| jose | 6.3 | Checks the signature, issuer and audience of the sign-in token Microsoft gives each user. |
| dotenv | 16.4 | Loads settings from a .env file during local development. On Azure the App Settings are used instead. |
| cors | 2.8 | Controls which websites may call the API. |
| Node built-ins | n/a | fs (saving settings), crypto (password hashing with scrypt), path, url. No extra download needed. |

The service calls Azure Monitor (query), Azure Resource Manager (gateway configuration) and Microsoft Graph (names and groups) through their public REST endpoints using plain HTTPS. No Azure SDK for those three is needed beyond the identity library.


### 8.4 Libraries used by the website (front end)


| Library | Version | Why it is there |
|---|---|---|
| react and react-dom | 18.3 | The framework the whole dashboard is built with. |
| @azure/msal-browser | 5.x | Microsoft sign-in in the browser (single sign-on) and token handling. |
| recharts | 2.13 | All charts: trends, bars, gauges. |
| jspdf and jspdf-autotable | 2.5 / 3.8 | Create the PDF exports and the executive summary PDF in the browser. |
| fflate | 0.8 | Creates the ZIP file for "Export all reports". |


### 8.5 What is deployed to the web app

Only three things are uploaded. There is no "npm install" on the server and no DLL anywhere.


| Item | What it is |
|---|---|
| server/dist/server.mjs | The entire back end and all its libraries in one file (about 1 MB). |
| web/dist/ (index.html and assets) | The compiled website. The service serves it, so one site delivers both the page and the API. |
| server/config/*.json and package.json | Default price table, group overrides and the metadata Node reads. Edits made in Settings are saved to /home/data, which survives redeployments. |


## 9. How the web app runs it and picks up the settings


### 9.1 From upload to a running site

- You upload the package with Kudu (or pkg.zip) so that site/wwwroot contains the server and web folders.
- Azure App Service starts the web app with the startup command: node server/dist/server.mjs.
- Node reads the App Settings as environment variables (process.env). Azure injects every App Setting this way; no file is read.
- The service starts listening on the port in PORT (8080) and serves the website from the web folder next to it. SCM_DO_BUILD_DURING_DEPLOYMENT=false tells Azure not to try building, because the package is already built.
- A browser opens the site, signs in with Microsoft, and every page calls the /api routes of the same site.
- On each API call the service logs in to Azure with AZURE_CLIENT_ID and AZURE_CLIENT_SECRET, gets a short-lived token, runs the query and returns the answer. Results are cached for CACHE_TTL_SECONDS.
How to change a setting: App Service, Settings, Environment variables, edit, Apply. The web app restarts and the new value is read immediately. The /api/health address shows the build running and the cost mode, so you can confirm.


### 9.2 Where each environment variable is read and what it controls


| Variable | Read by (file) | Effect in the product |
|---|---|---|
| AZURE_TENANT_ID | config.ts | Tenant used to log in to Azure and to verify the Graph token. |
| AZURE_CLIENT_ID, AZURE_CLIENT_SECRET | @azure/identity | Identity of the service itself. Read automatically by the identity library. Empty secret means managed identity. |
| LOG_ANALYTICS_WORKSPACE_ID | config.ts, logs.ts | Which workspace the KQL queries are sent to. |
| AIGW_RESOURCE_ID, AIGW_API_VERSION | gateway.ts | Which gateway to read policies, aliases and backends from, and the management API version. |
| AUTH_REQUIRED, AUTH_TENANT_ID, AUTH_CLIENT_ID | auth.ts, /api/auth/config | Turn sign-in on and tell the browser which app registration to use. The browser receives only the ids, never a secret. |
| ADMIN_GROUP_IDS, ADMIN_OIDS, ADMIN_ROLE | auth.ts, entra.ts | Who is Admin. Admin groups are also excluded from usage groups. |
| READER_GROUP_IDS, READER_OIDS, READER_ROLE | auth.ts, entra.ts | Who is Reader. Reader groups are excluded from usage groups. |
| ENTRA_LOOKUP | entra.ts | false stops all Graph calls; ids are shown instead of names. |
| ENTRA_GROUP_IDS, ENTRA_GROUP_PREFIX | entra.ts | Restrict which Entra groups are treated as reporting groups. |
| PROMPTS_ENABLED, USERS_CAN_SEE_OWN_PROMPTS | index.ts | Whether conversation text can be shown, and to whom. |
| COST_FALLBACK | config.ts, logs.ts | estimate makes the service price requests the gateway did not cost, using server/config/pricing.json. |
| CACHE_TTL_SECONDS, GATEWAY_CONFIG_TTL_SECONDS | index.ts, gateway.ts | How long log results and gateway configuration are cached. |
| LOCAL_ADMIN_SESSION_HOURS | localadmin.ts | Length of a local admin session. |
| DATA_DIR, WEBSITE_SITE_NAME | config.ts, localadmin.ts | Where saved settings and the local admin file live. WEBSITE_SITE_NAME is set by Azure itself; its presence makes the default /home/data. |
| PORT | index.ts | Listening port. |
| USE_MOCK_DATA | mock.ts | Synthetic demo data; Azure is not contacted. |
| SCM_DO_BUILD_DURING_DEPLOYMENT | Azure platform | Tells Azure not to build on upload. |


### 9.3 Running it elsewhere

- Docker: the Dockerfile builds the website, installs the server libraries and starts it on port 8080 using the same environment variables. Suitable for Azure Container Apps, AKS or any VM.
- Local laptop: copy .env.example to .env, run az login, and start with npm run dev. Local sign-in uses the developer's own Azure CLI login.
- Requirements everywhere: Node.js 22 and outbound HTTPS to Azure Monitor, Azure Resource Manager, Microsoft Graph and login.microsoftonline.com.

### 9.4 Request lifecycle of one page

Example: an admin opens Policy usage.

- The browser asks GET /api/policy-usage with the selected filters and its sign-in token.
- auth.ts verifies the token and the Admin or Reader level.
- logs.ts runs the KQL queries (with a 90-second timeout and up to three retries) and builds one record per request.
- gateway.ts supplies the policies; entra.ts supplies names and group members.
- policyusage.ts and analytics.ts calculate allocation, usage, peaks and status. The result is cached briefly and returned as JSON.
- The page draws the gauge and tables, and every table can be exported to CSV or PDF in the browser.

### 9.5 API catalogue


| Route | Access | Purpose |
|---|---|---|
| /api/health | Open | Build stamp, workspace and cost mode. Use it to confirm a deployment. |
| /api/auth/config, /api/auth/local-login | Open | Sign-in settings for the browser; local admin login. |
| /api/me/whoami, /api/me/usage, /api/me/trace/:id/conversation | Any signed-in user | Who am I, my own spend, tokens and policy limits (self-service API), and my own conversation text if allowed. |
| /api/meta, /api/overview, /api/costs, /api/usage, /api/live | Admin, Reader | Filter lists, headline numbers, cost views, usage views, near real-time view. |
| /api/groups, /api/users, /api/identity/:id | Admin, Reader | Group, user and single-identity views. |
| /api/policies, /api/policy-usage | Admin, Reader | Gateway policies and policy utilisation. |
| /api/reports, /api/reports/policy, /api/reports/standard | Admin, Reader | Advanced builder, policy compliance detail and the eight standard reports. |
| /api/requests, /api/trace/:id, /api/export/requests.csv | Admin, Reader | Request explorer, one trace, CSV of requests. Conversation text only for Admin. |
| /api/errors, /api/backends, /api/gateway, /api/system | Admin, Reader | Errors, backend health, gateway configuration, health of the three data sources. |
| /api/config, /api/settings/local-admin | Admin | Price table, group overrides and the local admin account. |


### 9.6 Rules the policy calculations follow

These rules were refined during the pilot and are the part most often asked about.


| Rule | How it works |
|---|---|
| Who is budgeted | By default only real Entra users are counted. API-key callers and anonymous callers are not users and are never included in allocation. Their usage is shown on a separate "Not budgeted" line so the spend still adds up. |
| Policies keyed on the API key | If a policy's counter key is the API key (or subscription), each API key is treated as the budgeted identity, grouped under "API keys", with its own limit, usage, peak and status. |
| Counted once | A person who belongs to several groups of the same policy is counted once in the policy total and allocation. They can still appear under each group in the group table. |
| Business groups only | Groups named No Entra group, Ungrouped, Anonymous and API keys are labels, not real groups, and are not counted as groups of a policy. |
| Roster from configuration | Groups and members come from Entra and from a 90-day look-back of who has used the policy targets, not only from the selected date range. So a group appears even in an hour when nobody called. The look-back is cached for 10 minutes. |
| Allocation | Per-identity limit multiplied by the unique budgeted identities. A shared limit is counted once. Overrides are shown separately. |


### 9.7 Reports in detail

The Reports page has three tabs.


| Tab | What it gives |
|---|---|
| Standard reports | Eight ready-made reports, each with KPIs, a table, and CSV and PDF export: Group chargeback; User spend vs policy limit (limit, used now, remaining, % used, peak, spend, blocked, status); Model and alias usage per group and user; Top spenders and consumers; Policy compliance (near, over or blocked); Errors and throttling by caller; Cost forecast (30-day run-rate per group and per user); Idle groups and users (configured but no usage). API keys and anonymous callers appear as one separate line. |
| Advanced builder | Choose what to group by (group, identity, user principal name, model, alias, provider, backend, API key, status, error type), a second grouping, and a time grain (hour, day, week, month). Twelve presets, a matrix view with shading, a column picker, provider, search and minimum-spend filters, an option to include idle groups and users, an executive summary PDF and an export of all reports as a ZIP of CSV files. |
| Policy compliance (detail) | Policy, policy by group or policy by identity, with type, policy and status filters. |

The filter bar at the top (date range, identities, groups, models, aliases, keys, backends, status) applies to every report. A forecast is a simple projection: spend in the selected range divided by its days, multiplied by 30.


### 9.8 Reliability behaviour

- Timeouts and retries: each Log Analytics query has a 90-second timeout and up to three attempts, because Azure Monitor can occasionally hang. This removed the occasional blank Overview page seen during the pilot.
- Caching: results are held for 60 seconds by default, the gateway configuration for a few minutes, Graph answers for 30 minutes and the 90-day roster for 10 minutes.
- Graceful gaps: if Graph is unavailable the dashboard shows ids instead of names; if the gateway configuration cannot be read it uses limits inferred from logs and labels them.
- Restart safety: nothing is kept in memory that cannot be rebuilt, so a restart only empties caches.

## 10. Where the code is

The project is one repository with a server folder and a web folder. Everything below is relative to the project root.


| File or folder | What it contains |
|---|---|
| server/src/index.ts | All API routes (overview, costs, usage, groups, users, policy usage, live, reports and standard reports, me/*, settings), caching, the 90-day look-back, health check and build stamp. |
| server/src/logs.ts | The KQL queries and the code that turns log rows into one record per request, including the cost rules. |
| server/src/gateway.ts | Reads aliases, models, backends and policies from the AI Gateway resource through Azure Resource Manager. |
| server/src/entra.ts | Microsoft Graph lookups: names, groups, members, caching, and the access-group exclusion. |
| server/src/auth.ts | Verifies sign-in tokens and decides Admin, Reader or User. |
| server/src/localadmin.ts | The local administrator account and its lockout rules. |
| server/src/analytics.ts | Calculations: totals, groupings, report pivots, zero-fill of idle groups and users, time series, filters, policy windows. |
| server/src/policyusage.ts | Policy utilisation: allocation, used, peak, overrides, who is budgeted. |
| server/src/roster.ts | Builds the 90-day roster of groups and users, and decides what is a real user or real group. |
| server/src/config.ts and server/config/*.json | Reads and saves pricing and group overrides. Saved edits go to /home/data so redeploys do not erase them. |
| server/src/mock.ts | Synthetic data for demos with no Azure access (USE_MOCK_DATA=true). |
| web/src/App.tsx, auth.tsx, UserPortal.tsx | The shell and navigation, sign-in page, and self-service page. |
| web/src/pages/*.tsx | One file per dashboard page (Overview, Costs, Groups, Users, PolicyUsage, Reports, Settings and so on). |
| web/src/export.ts and report.ts | CSV, PDF and ZIP export and the executive summary PDF. |
| web/src/components/ui.tsx | Shared building blocks: tables with expand, KPI cards, gauges. |
| deploy/setup.ps1 | Script that creates the Entra app, permissions, roles and the web app in one run. |
| deploy/out/pkg and aigw-observability.zip | The ready-to-upload package (server, web, package.json). |
| .env.example, README.md, Dockerfile | Configuration template, instructions, and container build. |


## 11. Configuration reference

All behaviour is controlled by environment variables, set as App Settings on the web app. No code change is needed to adapt it to another customer.


### 9.1 Connection to Azure


| Variable | Required | What it does |
|---|---|---|
| AZURE_TENANT_ID | Yes | The customer's Entra tenant. |
| LOG_ANALYTICS_WORKSPACE_ID | Yes | The workspace GUID that holds the gateway logs. |
| AIGW_RESOURCE_ID | Recommended | Full resource id of the AI Gateway; enables limits, targets and overrides. |
| AIGW_API_VERSION | Optional | Management API version for the gateway (2026-11-01). |
| AZURE_CLIENT_ID, AZURE_CLIENT_SECRET | Yes, unless managed identity | The service principal the service uses to read Azure. Leave the secret empty when using a managed identity. |
| CACHE_TTL_SECONDS | Optional | How long query results are cached (default 60). |
| GATEWAY_CONFIG_TTL_SECONDS | Optional | How long the gateway configuration is cached. |


### 9.2 Sign-in and access


| Variable | Required | What it does |
|---|---|---|
| AUTH_REQUIRED | Yes in production | true forces sign-in. false is only for local development. |
| AUTH_TENANT_ID, AUTH_CLIENT_ID | Yes when auth is on | The app registration people sign in to. |
| ADMIN_GROUP_IDS, ADMIN_OIDS, ADMIN_ROLE | Yes (one of them) | Who is Admin: Entra group ids, individual object ids, or an app role (default Observability.Admin). |
| READER_GROUP_IDS, READER_OIDS, READER_ROLE | Optional | Who is read-only (default role Observability.Reader). |
| LOCAL_ADMIN_SESSION_HOURS | Optional | Length of a local admin session (default 8). |


### 9.3 Names, groups, privacy and cost


| Variable | Required | What it does |
|---|---|---|
| ENTRA_LOOKUP | Optional (default true) | Turns Graph name and group lookups on or off. |
| ENTRA_GROUP_IDS, ENTRA_GROUP_PREFIX | Optional | Limit which Entra groups count as reporting groups. |
| PROMPTS_ENABLED | Optional | Allow admins to see conversation text. Set false to never show it. |
| USERS_CAN_SEE_OWN_PROMPTS | Optional (default true) | Let a user see the text of their own requests. |
| COST_FALLBACK | Optional | estimate prices requests the gateway did not cost, using the Settings price table. Default is gateway-only. |


### 9.4 Hosting and testing


| Variable | Required | What it does |
|---|---|---|
| PORT | Hosting | Port the service listens on (8080 on App Service, 4000 locally). |
| DATA_DIR | Optional | Folder for saved settings and the local admin file. On App Service it defaults to /home/data. |
| USE_MOCK_DATA | Demo only | true shows synthetic data without touching Azure. |
| SCM_DO_BUILD_DURING_DEPLOYMENT | App Service | Set false: the package is already built. |

How to check a deployment: open /api/health. It returns the build stamp, the workspace in use and the cost mode (gateway-only or gateway+estimate).


## 12. Security and privacy

- Read-only by design: every role is a reader role. The product cannot change gateway policies, logs or users.
- Customer-owned: deploys into the customer's subscription and reads their workspace. Nothing is sent to a third party and no data is copied into a database.
- Least privilege for people: Admin, Reader and User levels are enforced by the service, not just the screen.
- Prompts are sensitive: conversation text is hidden from Readers, off for Users unless allowed, and can be switched off entirely with PROMPTS_ENABLED=false.
- Secrets: the client secret lives in App Settings (or use a managed identity so there is no secret at all). The local admin password is hashed, never stored in clear text.
- Verified tokens: every call is checked against the tenant's signing keys, issuer and audience.
- Auditability: all reads are visible in Azure activity and role assignments; the build stamp identifies the exact version running.

## 13. Making it scalable and reusable


### 11.1 What already makes it reusable

- Configuration over code: a new customer needs different environment variables only. The same package deploys unchanged.
- One-command setup: deploy/setup.ps1 creates the app registration, roles, permissions and web app and writes the settings file.
- Stateless service: no database means any number of copies can run behind a load balancer, and a redeploy loses nothing important.
- Hosting choice: App Service zip deploy, Docker image (Container Apps, AKS, VM), or the zip uploaded through Kudu.
- Demo mode: USE_MOCK_DATA lets sales demonstrate the product without any customer data.

### 11.2 Standard rollout for a new customer

- Confirm prerequisites: AI Gateway in use, diagnostics sent to a Log Analytics workspace, a person who can grant Graph admin consent.
- Run setup.ps1 (or follow the manual steps) to create the app, roles and web app.
- Grant admin consent to the Graph permissions.
- Create two Entra groups (for example Observability Admins and Readers) and add people.
- Deploy the package, check /api/health, sign in, review Policy usage with the customer.
- Optionally restrict groups with ENTRA_GROUP_PREFIX and decide the prompt policy.

### 11.3 Scaling considerations


| Topic | Guidance |
|---|---|
| Data volume | Queries run in Log Analytics, which scales to large volumes. Use shorter date ranges for very busy gateways; the short cache protects the workspace from repeated identical queries. |
| Many users | The service is stateless; increase the App Service plan size or instance count. Self-service pages query only one person's rows. |
| Many gateways or tenants | Today one deployment points at one workspace and one gateway. For a service provider, run one deployment per customer (simple, isolated) or add multi-workspace support (roadmap). |
| Cost of running | A small App Service plan is sufficient for a pilot. Log Analytics query charges are normally small; the cache limits them. |


### 11.4 Suggested roadmap

- Scheduled email or Teams delivery of reports, and budget alerts when a group passes 80% of its limit.
- Multi-gateway and multi-workspace support in one portal.
- Managed identity as the default and Bicep or Terraform templates for one-click deployment (for example a Deploy to Azure button).
- Persistent history (for example a nightly summary table) for long-range trends beyond the workspace retention.
- Richer forecasting against budgets, and saved or scheduled reports.

## 14. Known limitations

- Cost depends on the gateway: if the gateway logs no cost for a model, the dashboard shows $0 unless the optional estimate is turned on. Estimated numbers are only as good as the price table.
- Utilisation is for the current window: if nobody called in the current hour, utilisation reads 0%. Peak and Spend show the range.
- Log delay: Azure Monitor ingestion can lag a few minutes, so Live is close to, not exactly, real time.
- One gateway per deployment in the current version.
- Settings location: edits made in Settings are stored in /home/data on App Service; on a host without a persistent disk set DATA_DIR to one.
- Unresolved callers: calls with neither a user id nor an API key appear as Anonymous; people without a business group appear as No Entra group. Neither is counted as a budgeted user.

## 15. Pitch guide


### 13.1 The 30-second pitch


| Elevator pitch<br>Your AI gateway already records everything. We turn those logs into a dashboard your admins, finance team and every employee can use: who is using which model, what it costs, how close each group is to its budget, and exportable reports. It runs in your own Azure subscription, is read-only, needs no database, and deploys in an afternoon. |
|---|


### 13.2 Questions customers ask


| Question | Answer |
|---|---|
| Does it change our gateway or data? | No. All access is read-only and nothing is written back. |
| Where does our data go? | Nowhere. It stays in your Log Analytics workspace; the app reads it on demand inside your subscription. |
| Who can see prompts? | Only admins, and only if you leave PROMPTS_ENABLED on. Readers never see them. |
| How do users see their own spend? | They sign in with Microsoft to the same site and see only their own page, or call /api/me/usage. |
| Why do you need Graph permissions? | To show names and groups instead of ids. They are read-only and can be switched off with ENTRA_LOOKUP=false. |
| Can we get a PDF for finance? | Yes: Reports and every table export to PDF and CSV. |
| Does it work for models that have no price in the logs? | Yes, with the optional estimate mode and your own price table. |
| How long to deploy? | Typically an afternoon once the Graph admin consent is available. |


### 13.3 Demo flow (15 minutes)

- Overview: headline cost, tokens, errors and the top models.
- Groups: expand a group to show usage per model and member.
- Users: expand a person to show their models and aliases.
- Policy usage: open a cost policy; explain allocated, used, peak and utilisation; show the override separately.
- Reports: open Standard reports (user spend vs policy, chargeback, forecast) and export a PDF and CSV.
- Sign in as an ordinary user to show the self-service page.
This document describes the pilot build and is intended for internal enablement. Confirm current permissions and settings against the customer's environment before each rollout.

