# Manual SOP: deploy and operate AI Gateway Observability

Step-by-step runbook using the Azure Portal. Everything here can also be done with `deploy/setup.ps1`; use this document when you want to do it by hand, or to understand what the script does.

Placeholders in `<angle brackets>` are values from your own environment. Never put real secrets in this repository.

## 0. What you need

| Item | Notes |
|---|---|
| Azure AI Gateway (`Microsoft.ApiManagement/aigateways`) | Already sending OpenTelemetry logs to Log Analytics |
| Log Analytics workspace | Contains the `OTelSpans` and `OTelLogs` tables. Note its **Workspace ID** (Overview > Workspace ID) |
| Permissions for the person deploying | Create app registrations, grant admin consent (Cloud Application Administrator or Global Administrator), assign roles on the workspace and the gateway, create a Web App |
| Node.js 22 and Git | Only for local runs or manual builds |

## 1. Entra ID app registration (sign-in and Graph lookups)

1. **Microsoft Entra ID > App registrations > New registration.**
   - Name: `AI Gateway Observability`
   - Supported account types: *Accounts in this organizational directory only*
   - Redirect URI: platform **Single-page application (SPA)**, `http://localhost:5173` (add the production URL in step 4).
2. Note **Application (client) ID** and **Directory (tenant) ID**.
3. **Expose an API:** set the Application ID URI to the default (`api://<client-id>`), then **Add a scope** named `access_as_user` (admins and users can consent).
4. **App roles > Create app role** (allowed member types: *Users/Groups*), twice:
   - Display name `Observability Admin`, value `Observability.Admin`
   - Display name `Observability Reader`, value `Observability.Reader`
5. **API permissions > Add a permission > Microsoft Graph > Application permissions**, add:
   - `User.Read.All`
   - `GroupMember.Read.All`
   - `Application.Read.All`
   Then click **Grant admin consent**.
6. **Certificates & secrets > New client secret.** Copy the value once. It becomes `AZURE_CLIENT_SECRET`.
   - Preferred alternative in production: skip the secret and use the Web App's managed identity (step 3).

## 2. Azure RBAC for the data sources

The identity the app runs as (the app registration's service principal, or the Web App's managed identity) needs:

| Role | Scope | Why |
|---|---|---|
| Log Analytics Reader | The Log Analytics workspace | Query usage logs |
| Reader | The AI Gateway resource (or its subscription for auto-discovery) | Read policies, aliases, models |

Portal: open the resource > **Access control (IAM) > Add role assignment** > pick the role > select the service principal / managed identity.

## 3. Create the Web App

1. **App Services > Create > Web App.**
   - Publish: **Code**; Runtime stack: **Node 22 LTS**; OS: **Linux**
   - Plan: B1 is enough for a pilot.
2. (Optional, recommended) **Identity > System assigned > On**, then repeat step 2 for this identity instead of the client secret.
3. **Configuration > General settings > Startup command:** `npm start`
4. **Configuration > Application settings.** Add the variables below (also listed in `.env.example`):

| Setting | Value |
|---|---|
| `AZURE_TENANT_ID` | Your tenant ID |
| `LOG_ANALYTICS_WORKSPACE_ID` | Workspace ID |
| `AZURE_CLIENT_ID` | App registration client ID (or leave blank to use the managed identity) |
| `AZURE_CLIENT_SECRET` | Client secret, ideally a Key Vault reference `@Microsoft.KeyVault(SecretUri=...)`. Leave blank with managed identity |
| `AIGW_RESOURCE_ID` | Full ARM ID of the gateway (blank = auto-discover) |
| `AIGW_API_VERSION` | `2026-11-01` |
| `AUTH_REQUIRED` | `true` |
| `AUTH_TENANT_ID` | Tenant ID |
| `AUTH_CLIENT_ID` | App registration client ID |
| `ADMIN_ROLE` / `READER_ROLE` | `Observability.Admin` / `Observability.Reader` |
| `ADMIN_OIDS`, `ADMIN_GROUP_IDS` | Optional: extra admins by user object ID or group ID |
| `ENTRA_LOOKUP` | `true` |
| `PROMPTS_ENABLED` | `true` to allow admins to read prompts, `false` to disable completely |
| `USERS_CAN_SEE_OWN_PROMPTS` | `false` recommended |
| `CACHE_TTL_SECONDS` | `60` |
| `SCM_DO_BUILD_DURING_DEPLOYMENT` | `false` (the package is prebuilt) |

   Persisted edits (price overrides, group overrides, the local admin account) are written to `/home/data` automatically on App Service, so they survive redeployments.
5. Save, then **Overview > Restart**.
6. Back in the app registration, add `https://<webapp>.azurewebsites.net` as a **SPA redirect URI**.

## 4. First deployment (manual)

Build locally and upload (use the CI pipeline in [CICD.md](CICD.md) for every later release):

```powershell
npm run install:all
npm run build
npx esbuild server/src/index.ts --bundle --platform=node --format=esm --target=node22 --outfile=pkg/server/dist/server.mjs "--banner:js=import{createRequire as __cr}from'module';const require=__cr(import.meta.url);"
# assemble pkg: pkg/package.json (from deploy/runtime-package.json), pkg/server/config/*.json, pkg/web/dist
az webapp deploy -g <rg> -n <webapp> --src-path pkg.zip --type zip
```

Alternative with no CLI: open `https://<webapp>.scm.azurewebsites.net` (Kudu) > **Debug console > CMD > site/wwwroot**, delete the old `server` / `web` folders, drag in the new ones, then restart.

## 5. Assign access

Entra ID > **Enterprise applications > AI Gateway Observability > Users and groups > Add user/group**.

| Assigned role | What the user gets |
|---|---|
| Observability Admin | Everything, including prompts (if enabled) and Settings |
| Observability Reader | Read-only dashboard, prompts hidden |
| No role | "My usage" only: their own spend and policy utilisation |

## 6. Validate

1. Open `https://<webapp>.azurewebsites.net` and sign in.
2. **Settings > Data sources**: Log Analytics, ARM gateway and Graph should all be green.
3. **Overview** shows requests, tokens and cost for the last 24 hours.
4. **Policy usage** lists the gateway policies with allocation versus used.
5. Export a PDF and a CSV from any page.

If a check is red, see section 8.

## 7. Day-to-day operations

| Task | How |
|---|---|
| (Optional) Set model prices for estimate mode | Settings > Cost fallback prices (stored in `/home/data/pricing.json`); only used when `COST_FALLBACK=estimate`, see [COST.md](COST.md) |
| Map API keys or override groups | Settings > Group overrides (`key:<id>` for API keys) |
| Local break-glass admin | Settings > Local admin (stored hashed in `/home/data`) |
| Release a new version | Push to `main` (pipeline deploys) or run the manual steps in section 4 |
| Roll back | Re-run the pipeline on an older commit, or redeploy an older GitHub Release zip |
| Back up settings | Download `/home/data` from Kudu (**Debug console > /home/data**) |
| Rotate the client secret | Create a new secret, update the app setting, restart, delete the old one |

## 8. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| Blank page or 502 | Startup command not `npm start`, or the package was not uploaded as `package.json` + `server/` + `web/`. Check **Log stream** |
| Sign-in loop or `AADSTS50011` | SPA redirect URI missing for the site URL |
| Log Analytics red | Identity lacks *Log Analytics Reader* on the workspace, or wrong `LOG_ANALYTICS_WORKSPACE_ID` |
| Gateway / policies empty | Identity lacks *Reader* on the gateway, or wrong `AIGW_RESOURCE_ID` / `AIGW_API_VERSION` |
| Names show as GUIDs, no groups | Graph permissions not consented, or `ENTRA_LOOKUP=false` |
| Everyone sees only "My usage" | Roles not assigned in Enterprise applications, or `ADMIN_*` settings missing |
| Costs are `$0` for a model | The gateway did not log a cost for it. Optional: set `COST_FALLBACK=estimate` and add the model under Settings > Cost fallback prices ([COST.md](COST.md)) |
| Prompts not visible | `PROMPTS_ENABLED=false`, user is not Admin, or the gateway is not logging prompts |
| Settings lost after deploy | `DATA_DIR` / `/home/data` not writable; check the Settings page notice |

## 9. Security checklist

- No secrets in Git. Only `.env.example` with placeholders is committed.
- Prefer managed identity over a client secret; store any secret as a Key Vault reference.
- Keep `PROMPTS_ENABLED=false` unless prompt review is required and approved.
- Restrict who holds the Admin role; review quarterly.
- The app is read-only against Azure; it never changes gateway configuration.
