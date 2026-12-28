# CI/CD: push to GitHub, app updates automatically

Workflow: [`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml)

| Event | What happens |
|---|---|
| Pull request to `main` | Typecheck and build only |
| Push to `main` | Build, then deploy to the Azure App Service |
| Tag `v*` (for example `v1.2.0`) | Build, then publish `aigw-observability.zip` as a GitHub Release, so every version stays downloadable |
| Manual run (Actions tab) | Same as a push to `main` |

The deploy only replaces the code. App settings and persisted data (`/home/data`) are not touched.

## One-time setup

Azure signs the pipeline in with **OIDC**, so no password or publish profile is stored in GitHub.

### 1. Create a deployment identity in Azure

Entra ID > App registrations > **New registration** > name `gh-aigw-observability-deploy`. Note its client ID.

### 2. Add a federated credential

App registration > **Certificates & secrets > Federated credentials > Add credential**:
- Scenario: *GitHub Actions deploying Azure resources*
- Organization: `msft-common-demos`
- Repository: `AI-GW-ObservabilityDashboard`
- Entity type: **Environment**, name `production`

### 3. Allow it to deploy to the Web App

Web App > **Access control (IAM) > Add role assignment > Website Contributor** (or Contributor) > select the deployment app registration.

### 4. Configure GitHub

Repository > **Settings > Environments > New environment** named `production`. Optionally add required reviewers so a person approves each deploy.

Repository > **Settings > Secrets and variables > Actions**:

| Type | Name | Value |
|---|---|---|
| Secret | `AZURE_CLIENT_ID` | Client ID of the deployment app registration |
| Secret | `AZURE_TENANT_ID` | Tenant ID |
| Secret | `AZURE_SUBSCRIPTION_ID` | Subscription ID containing the Web App |
| Variable | `AZURE_WEBAPP_NAME` | Name of the Web App |

### 5. Check the Web App

- Startup command is `npm start`.
- App setting `SCM_DO_BUILD_DURING_DEPLOYMENT` is `false`.

### 6. Run it

Push any commit to `main`, or **Actions > Build and deploy > Run workflow**. When it is green, open the site and hard-refresh (Ctrl+F5).

## Releasing a version

```powershell
git tag v1.0.0
git push origin v1.0.0
```

The Release page then holds `aigw-observability.zip` for that version.

## Rolling back

Re-run the workflow on an older commit (Actions > pick the run > **Re-run all jobs**), or redeploy an older release zip with the manual steps in [SOP.md](SOP.md) section 4.

## If the Web App has basic auth disabled for deploys

OIDC does not need basic auth. If the deploy step fails with an authorization error, confirm the role assignment in step 3 and that the federated credential entity matches `environment:production` exactly.
