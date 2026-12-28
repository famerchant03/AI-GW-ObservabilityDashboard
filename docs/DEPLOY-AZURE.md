# Deploy to Azure

Run the dashboard on **Azure App Service** and keep it updated from this repository with **Deployment Center**. The app is read-only: it reads logs from Log Analytics and the gateway configuration from Azure, and never changes the gateway.

```
GitHub (main) --Deployment Center / Actions--> Azure Web App --managed identity--> Log Analytics + gateway (ARM) + Microsoft Graph
                                                    ^
                                      Admins sign in with Entra ID
```

## 1. Prerequisites

| Need | Why |
|---|---|
| Azure subscription and permission to create a Web App | Hosting |
| Log Analytics workspace that receives the AI Gateway logs | Data source |
| Entra permission to create an app registration (and a Global/Privileged Role admin for consent) | Dashboard sign-in and name lookup |
| Write access to this GitHub repository (or your fork) | Deployment Center links to it |

## 2. Create the Web App

Portal > **Create a resource > Web App**:

- Publish: **Code**; Runtime stack: **Node 22 LTS**; Operating system: **Linux**
- Plan: B1 or higher (Always On needs Basic or above)
- After creation: **Settings > Configuration > General settings**: Startup command `npm start`, Always On **On**

## 3. Give the Web App access to your data

1. Web App > **Identity** > System assigned > **On**.
2. Grant that identity (Access control, IAM):
   - **Log Analytics Reader** on the workspace
   - **Reader** on the AI Gateway resource (for policies, aliases and models)
3. Optional, for names and groups: Microsoft Graph application permissions `User.Read.All`, `GroupMember.Read.All`, `Application.Read.All` with admin consent (details in [SOP.md](SOP.md)).

No client secret is needed when the managed identity is used: leave `AZURE_CLIENT_ID` and `AZURE_CLIENT_SECRET` empty.

## 4. Application settings

Web App > **Settings > Environment variables > App settings**. Values live in Azure only, never in Git.

| Setting | Value |
|---|---|
| `AZURE_TENANT_ID` | Your tenant ID |
| `LOG_ANALYTICS_WORKSPACE_ID` | Workspace ID |
| `AIGW_RESOURCE_ID` | Gateway ARM ID (blank = auto-discover) |
| `AUTH_REQUIRED` | `true` |
| `AUTH_TENANT_ID`, `AUTH_CLIENT_ID` | Tenant and client ID of the dashboard app registration |
| `ADMIN_ROLE` / `ADMIN_OIDS` / `ADMIN_GROUP_IDS` | Who is admin |
| `READER_ROLE` / `READER_OIDS` / `READER_GROUP_IDS` | Who is read-only |
| `ENTRA_LOOKUP` | `true` to resolve names and groups |
| `PROMPTS_ENABLED`, `USERS_CAN_SEE_OWN_PROMPTS` | Prompt visibility |
| `COST_FALLBACK` | `gateway` (default, cost from gateway logs) or `estimate` (see [COST.md](COST.md)) |
| `SCM_DO_BUILD_DURING_DEPLOYMENT` | `false` |

The Entra app registration for sign-in (scope `access_as_user`, roles `Observability.Admin` and `Observability.Reader`, SPA redirect URI of the site) is described in [SOP.md](SOP.md) section 2.

## 5. Connect GitHub with Deployment Center

1. Web App > **Deployment Center**.
2. **Source**: GitHub. Sign in and authorize.
3. Organization `msft-common-demos`, repository `AI-GW-ObservabilityDashboard`, branch `main`.
4. **Authentication**: User-assigned identity (OIDC). **Workflow option**: Use available workflow > `deploy.yml`.
5. **Save**. Azure creates the identity, the trust to branch `main`, the role on the Web App, and GitHub secrets.
6. Finish the reconcile steps (secret names and the `AZURE_WEBAPP_NAME` variable) in [CICD.md](CICD.md#one-time-setup-azure-deployment-center-recommended).

From now on every push to `main` updates the site.

## 6. Validate

| Check | Expect |
|---|---|
| `https://<app>.azurewebsites.net/api/health` | JSON with `"ok": true` and `costMode` |
| Open the site and sign in | Overview shows requests and cost for the selected range |
| Settings > Data sources | Log Analytics and gateway show connected |
| A user without a role | Only "My usage" is visible |

## 7. Update, roll back, release

- **Update**: commit and push to `main`.
- **Release**: `git tag v1.1.0; git push origin v1.1.0` publishes a downloadable zip.
- **Roll back**: re-run an earlier workflow run.

Troubleshooting is in [CICD.md](CICD.md#troubleshooting) and [SOP.md](SOP.md).

## Customer environments

Nothing is hard-coded to one tenant. A customer forks the repository, creates their own Web App, sets the settings above, and connects their fork in Deployment Center. Data access uses their managed identity, so no keys are shared.
