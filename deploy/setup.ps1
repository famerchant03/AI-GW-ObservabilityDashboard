<#
 Pilot setup: Entra app registration + roles + RBAC + Graph permissions + Azure Web App.
 Prereqs: Azure CLI, `az login` as someone who can create app registrations, grant admin consent,
 and assign roles on the gateway and Log Analytics workspace.

 Usage:
   .\deploy\setup.ps1 -WorkspaceResourceId <LA workspace ARM id> `
                      -GatewayResourceId  <aigateways ARM id> `
                      -ResourceGroup rg-aigw-obs -Location westeurope -WebAppName aigw-obs-<unique>
#>
param(
  [Parameter(Mandatory)] [string] $WorkspaceResourceId,
  [string] $GatewayResourceId = "",                     # optional: the app auto-discovers aigateways resources it can read
  [Parameter(Mandatory)] [string] $ResourceGroup,
  [Parameter(Mandatory)] [string] $WebAppName,
  [string] $Location = "westeurope",
  [string] $TenantId = "",                              # default: tenant of the current az login
  [string] $AppName = "AI Gateway Observability",
  [string] $Sku = "B1",
  [string] $AdminGroupIds = "",                         # comma-separated Entra group object ids that get admin access
  [string] $ReaderGroupIds = "",                        # comma-separated Entra group object ids that get read-only access
  [switch] $CreateGroups,                               # create AIGW-Observability-Admins/Readers and add the signed-in user as admin
  [int] $SecretYears = 1,
  [switch] $SkipWebApp                                  # only create Entra app + RBAC + .env (host it yourself: container, VM, AKS)
)
$ErrorActionPreference = "Stop"
if (-not $TenantId) { $TenantId = az account show --query tenantId -o tsv }
$WorkspaceId = az monitor log-analytics workspace show --ids $WorkspaceResourceId --query customerId -o tsv
if (-not $WorkspaceId) { throw "Could not read the Log Analytics workspace id from $WorkspaceResourceId" }
$GraphAppId = "00000003-0000-0000-c000-000000000000"
$url = "https://$WebAppName.azurewebsites.net"
Write-Host "Tenant $TenantId, workspace $WorkspaceId"

Write-Host "1/6 App registration (users sign in to it; it is also the backend service principal)"
if ($CreateGroups) {
  $me = az ad signed-in-user show --query id -o tsv
  $AdminGroupIds = az ad group create --display-name "AIGW-Observability-Admins" --mail-nickname "aigw-obs-admins" --query id -o tsv
  $ReaderGroupIds = az ad group create --display-name "AIGW-Observability-Readers" --mail-nickname "aigw-obs-readers" --query id -o tsv
  az ad group member add --group $AdminGroupIds --member-id $me
  Write-Host "Created groups. Admins: $AdminGroupIds  Readers: $ReaderGroupIds"
}
$appId = az ad app create --display-name $AppName --sign-in-audience AzureADMyOrg --query appId -o tsv
$objId = az ad app show --id $appId --query id -o tsv
az ad sp create --id $appId | Out-Null

Write-Host "2/6 SPA redirect URIs, API scope (access_as_user), app roles"
$scopeId = [guid]::NewGuid().ToString(); $adminRole = [guid]::NewGuid().ToString(); $readerRole = [guid]::NewGuid().ToString()
$body = @{
  identifierUris = @("api://$appId")
  groupMembershipClaims = "SecurityGroup"
  spa = @{ redirectUris = @("http://localhost:5173", "http://localhost:4000", $url) }
  api = @{
    requestedAccessTokenVersion = 2
    oauth2PermissionScopes = @(@{ id = $scopeId; value = "access_as_user"; type = "User"; isEnabled = $true
      adminConsentDisplayName = "Access AI Gateway Observability"; adminConsentDescription = "Access the observability API as the signed-in user"
      userConsentDisplayName = "Access AI Gateway Observability"; userConsentDescription = "Access the observability API as you" })
  }
  appRoles = @(
    @{ id = $adminRole; value = "Observability.Admin"; displayName = "Observability Admin"; description = "Full dashboard, prompts, settings"; allowedMemberTypes = @("User"); isEnabled = $true },
    @{ id = $readerRole; value = "Observability.Reader"; displayName = "Observability Reader"; description = "Read-only dashboard (no prompts)"; allowedMemberTypes = @("User"); isEnabled = $true }
  )
} | ConvertTo-Json -Depth 10 -Compress
$tmp = New-TemporaryFile; Set-Content $tmp $body -Encoding utf8
az rest --method PATCH --uri "https://graph.microsoft.com/v1.0/applications/$objId" --headers "Content-Type=application/json" --body "@$tmp" | Out-Null
Remove-Item $tmp

Write-Host "3/6 Client secret (use a managed identity instead if your policy forbids secrets)"
$secret = az ad app credential reset --id $appId --display-name pilot --years $SecretYears --query password -o tsv

Write-Host "4/6 Graph application permissions (Entra groups/names) + admin consent"
$perms = @("df021288-bdef-4463-88db-98f22de89214", "98830695-27a2-44f7-8c18-0c3ebc9698f6", "9a5d68dd-52b0-4cc2-bd40-abcf44ac3a30") # User.Read.All, GroupMember.Read.All, Application.Read.All
foreach ($p in $perms) { az ad app permission add --id $appId --api $GraphAppId --api-permissions "$p=Role" | Out-Null }
Start-Sleep 15
az ad app permission admin-consent --id $appId

Write-Host "5/6 RBAC for the service principal"
$spId = az ad sp show --id $appId --query id -o tsv
az role assignment create --assignee-object-id $spId --assignee-principal-type ServicePrincipal --role "Log Analytics Reader" --scope $WorkspaceResourceId | Out-Null
$gwScope = if ($GatewayResourceId) { $GatewayResourceId } else { "/subscriptions/" + (($WorkspaceResourceId -split "/")[2]) }
az role assignment create --assignee-object-id $spId --assignee-principal-type ServicePrincipal --role "Reader" --scope $gwScope | Out-Null

$settings = [ordered]@{
  AZURE_TENANT_ID = $TenantId; LOG_ANALYTICS_WORKSPACE_ID = $WorkspaceId
  AZURE_CLIENT_ID = $appId; AZURE_CLIENT_SECRET = $secret
  AUTH_REQUIRED = "true"; AUTH_TENANT_ID = $TenantId; AUTH_CLIENT_ID = $appId
  ENTRA_LOOKUP = "true"; PROMPTS_ENABLED = "true"; USERS_CAN_SEE_OWN_PROMPTS = "false"
  ADMIN_ROLE = "Observability.Admin"; READER_ROLE = "Observability.Reader"
}
if ($GatewayResourceId) { $settings["AIGW_RESOURCE_ID"] = $GatewayResourceId }
if ($AdminGroupIds) { $settings["ADMIN_GROUP_IDS"] = $AdminGroupIds }
if ($ReaderGroupIds) { $settings["READER_GROUP_IDS"] = $ReaderGroupIds }
$outDir = Join-Path $PSScriptRoot "out"; New-Item -ItemType Directory -Force $outDir | Out-Null
$envFile = Join-Path $outDir "$WebAppName.env"
($settings.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }) | Set-Content $envFile -Encoding utf8
Write-Host "Settings written to $envFile (contains a secret - do not commit)"
if ($SkipWebApp) { Write-Host "`nApp (client) id: $appId`nAdd '$url' (your real URL) to the SPA redirect URIs of the app registration, then run the container/VM with the .env above."; return }

Write-Host "6/6 Web App (Node 20) + settings"
az group create -n $ResourceGroup -l $Location | Out-Null
az appservice plan create -g $ResourceGroup -n "$WebAppName-plan" --sku $Sku --is-linux | Out-Null
az webapp create -g $ResourceGroup -p "$WebAppName-plan" -n $WebAppName --runtime "NODE:22-lts" | Out-Null
az webapp config appsettings set -g $ResourceGroup -n $WebAppName --settings (($settings.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }) + "SCM_DO_BUILD_DURING_DEPLOYMENT=false" + "PORT=8080") | Out-Null
az webapp config set -g $ResourceGroup -n $WebAppName --startup-file "cd server && node node_modules/tsx/dist/cli.mjs src/index.ts" | Out-Null

Write-Host "`nDone. App (client) id: $appId`nURL: $url"
Write-Host "Next: Entra > Enterprise applications > '$AppName' > Users and groups: assign Observability.Admin / Observability.Reader."
Write-Host "Users with no role see only their own usage (self-service portal)."
Write-Host "Deploy code: see README 'Pilot deployment'."
