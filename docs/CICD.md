# CI/CD: push to GitHub, the app updates automatically

Workflow: [`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml)

| Event | What happens |
|---|---|
| Pull request to `main` | Typecheck and build only |
| Push to `main` | Build, then deploy to the Azure Web App (only if the repository variable `AZURE_WEBAPP_NAME` is set) |
| Tag `v*` (for example `v1.2.0`) | Build, then publish `aigw-observability.zip` as a GitHub Release, so every version stays downloadable |
| Manual run (Actions tab) | Same as a push to `main` |

The deploy replaces the code only. App settings and persisted data (`/home/data`: saved prices, group overrides, local admin) are not touched.

If `AZURE_WEBAPP_NAME` is not set (for example in a fork), the deploy job is skipped and the run stays green, so the repository is safe to fork and reuse.

## How the pipeline works

1. **Build job** installs dependencies, typechecks server and web, builds the web app, bundles the server into a single file (`server.mjs`) with esbuild, and assembles a small package: `package.json`, `server/dist/server.mjs`, `server/config/*.json`, `web/dist`.
2. **Deploy job** signs in to Azure with OIDC (a short-lived token, no password or publish profile in GitHub) and pushes that package to the Web App.
3. **Release job** (tags only) attaches the zip to a GitHub Release.

Azure runs `npm start`, which is `node server/dist/server.mjs`. No build happens on the Web App.

## One-time setup: Azure Deployment Center (recommended)

Deployment Center creates the deployment identity, trust and GitHub secrets for you. Full steps with screenshots-level detail are in [DEPLOY-AZURE.md](DEPLOY-AZURE.md). In short:

1. Azure Portal > your Web App > **Deployment Center**.
2. Source **GitHub**, sign in, pick organization `msft-common-demos`, repository `AI-GW-ObservabilityDashboard`, branch `main`.
3. Authentication: **User-assigned identity** (OIDC). Workflow option: **Use available workflow** and pick `deploy.yml` (or let Azure add its own workflow, then follow the reconcile step below).
4. Save. Azure creates the identity, a federated credential for branch `main`, the role on the Web App, and three GitHub secrets named like `AZUREAPPSERVICE_CLIENTID_<hash>`, `AZUREAPPSERVICE_TENANTID_<hash>`, `AZUREAPPSERVICE_SUBSCRIPTIONID_<hash>`.
5. Reconcile once (3 lines): in `.github/workflows/deploy.yml`, replace the secret names in the `azure/login` step with the three names shown in GitHub under **Settings > Secrets and variables > Actions**.
6. In the same page add the repository **variable** `AZURE_WEBAPP_NAME` set to the Web App name.
7. If Azure also committed its own workflow file (`.github/workflows/main_<app>.yml`), delete it so only `deploy.yml` deploys.
8. Push to `main`, or run **Actions > Build and deploy > Run workflow**.

## Manual alternative (no Deployment Center)

Create the identity yourself:

1. Entra ID > App registrations > New registration `gh-aigw-observability-deploy`.
2. Certificates & secrets > Federated credentials > Add: scenario *GitHub Actions deploying Azure resources*, organization `msft-common-demos`, repository `AI-GW-ObservabilityDashboard`, entity type **Branch**, name `main`.
3. Web App > Access control (IAM) > add **Website Contributor** for that app registration.
4. GitHub secrets `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`; variable `AZURE_WEBAPP_NAME`.

## Releasing a version

```powershell
git tag v1.0.0
git push origin v1.0.0
```

The Releases page then holds `aigw-observability.zip` for that version.

## Rolling back

Re-run the workflow on an older commit (Actions > pick the run > Re-run all jobs), or redeploy an older release zip using the manual steps in [SOP.md](SOP.md).

## Troubleshooting

| Symptom | Fix |
|---|---|
| `azure/login` fails with `AADSTS70025` or "no matching federated identity" | The credential entity must match the branch (`main`). Deployment Center creates it for the branch you selected |
| `azure/login` fails because the secret is empty | The secret names in `deploy.yml` do not match the ones Azure created. Reconcile step 5 |
| Deploy step returns 401/403 | The identity lacks Website Contributor on the Web App |
| Deploy job skipped | `AZURE_WEBAPP_NAME` variable is not set |
| Site starts but shows the old UI | Hard refresh (Ctrl+F5) |
| App does not start | Startup command must be `npm start`; check Log stream |
