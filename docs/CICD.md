# CI/CD: push to GitHub, the app updates automatically

Workflow: [`.github/workflows/main_aigw-observability-fz.yml`](../.github/workflows/main_aigw-observability-fz.yml) (the file name is arbitrary; rename it if you wish)

| Event | What happens |
|---|---|
| Pull request to `main` | Typecheck and build only |
| Push to `main` | Build, then deploy to the Azure Web App (only if the repository variable `AZURE_WEBAPP_NAME` is set) |
| Tag `v*` (for example `v1.2.0`) | Build, then publish `aigw-observability.zip` as a GitHub Release, so every version stays downloadable |
| Manual run (Actions tab) | Same as a push to `main` |

The deploy replaces the code only. App settings and persisted data (`/home/data`: saved prices, group overrides, local admin) are not touched.

A green **build** does not mean the app is live. Only a green **deploy** job pushes to Azure. If `AZURE_WEBAPP_NAME` is not set (for example in a fork), the deploy job is skipped and the run stays green, so the repository is safe to fork and reuse. The **release** job is skipped unless the run is for a `v*` tag; that is normal.

## How the pipeline works

1. **Build job** installs dependencies, typechecks server and web, builds the web app, bundles the server into a single file (`server.mjs`) with esbuild, and assembles a small package: `package.json`, `server/dist/server.mjs`, `server/config/*.json`, `web/dist`.
2. **Deploy job** signs in to Azure with OIDC (a short-lived token, no password or publish profile in GitHub) and pushes that package to the Web App.
3. **Release job** (tags only) attaches the zip to a GitHub Release.

Azure runs `npm start`, which is `node server/dist/server.mjs`. No build happens on the Web App.

## One-time setup (Azure portal, about 10 minutes)

You need three values (client ID, tenant ID, subscription ID) and one variable. Replace `<owner>` and `<repo>` with your GitHub account/organization and repository name.

### 1. Create the deployment identity in Entra ID

1. Azure portal > **Microsoft Entra ID** > **App registrations** > **New registration**.
2. Name `github-deploy-aigw-v1`, leave the rest, **Register**.
3. Copy the **Application (client) ID** (this is `AZURE_CLIENT_ID`) and the **Directory (tenant) ID** (`AZURE_TENANT_ID`).

### 2. Trust GitHub (federated credential)

1. The app > **Certificates & secrets** > **Federated credentials** > **Add credential**.
2. Scenario **GitHub Actions deploying Azure resources**.
3. Fill in:
   - Organization: your GitHub account or org, and **Organization ID** (numeric)
   - Repository: the repo name, and **Repository ID** (numeric)
   - Entity type **Branch**, branch name `main` (the branch, not the credential name)
   - Name: `github-main`
4. **Add**.

The portal asks for numeric IDs. GitHub's web UI does not show them; get them with the GitHub CLI (works for private repos):

```
gh api repos/<owner>/<repo> --jq "{repo:.id,owner:.owner.id}"
```

### 3. Allow the identity to deploy

Web App > **Access control (IAM)** > **Add role assignment** > **Website Contributor** > Members: select `github-deploy-aigw-v1` > **Review + assign**.

### 4. Add the GitHub secrets and variable

Repository > **Settings > Secrets and variables > Actions**:

| Tab | Name | Value |
|---|---|---|
| Secrets | `AZURE_CLIENT_ID` | Application (client) ID from step 1 |
| Secrets | `AZURE_TENANT_ID` | Directory (tenant) ID |
| Secrets | `AZURE_SUBSCRIPTION_ID` | Subscription ID (Web App > Overview) |
| Variables | `AZURE_WEBAPP_NAME` | Web App name only, not the URL (for example `aigw-observability-fz`) |

### 5. Run it

Actions > **Build and deploy** > **Run workflow** (or push to `main`). Expect build ✓, deploy ✓, release skipped. Confirm in Web App > Deployment Center > Logs.

## Alternative: Deployment Center

Web App > **Deployment Center** > Source GitHub > pick the repo and branch `main` > Authentication **User-assigned identity**. Azure creates the identity, credential, role and secrets, and may commit its own workflow `.github/workflows/main_<app>.yml`. Its secrets are named `AZUREAPPSERVICE_*`; use one workflow file only and make sure the `azure/login` step references the secret names that actually exist. Still add the variable `AZURE_WEBAPP_NAME`, otherwise the deploy job is skipped.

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
| Build green but app unchanged | The deploy job was skipped. Set the variable `AZURE_WEBAPP_NAME` |
| Credential form says "Must be a numeric value" | Organization ID and Repository ID are numbers; see the `gh api` command above |
| `azure/login` fails with `AADSTS70025` or "no matching federated identity" | The credential subject must match the repo and branch: `repo:<owner>/<repo>:ref:refs/heads/main` |
| `azure/login` fails because the secret is empty | A secret name in the workflow does not match the one in GitHub |
| Deploy step returns 401/403 | The identity lacks Website Contributor on the Web App |
| Site starts but shows the old UI | Hard refresh (Ctrl+F5) |
| App does not start | Startup command must be `npm start` (or `node server/dist/server.mjs`); check Log stream |
