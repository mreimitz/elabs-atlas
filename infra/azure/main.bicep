// Reference for deploying already-published Atlas images to your own
// installation (its Azure setup); Atlas's release never runs it (a release
// only builds, checks and publishes images; see docs/release-artifacts.md).
//
// Atlas Internal V1 on Azure Container Apps: one production environment.
// Contract and operating rules: docs/managed-deployment.md.
//
// Resource group scope. Two stages:
//   deployWorkloads = false  the foundation (logs, network or private
//                            endpoints, private DNS, PostgreSQL, registry,
//                            Key Vault, one identity per
//                            workload, registry and Key Vault officer role
//                            assignments, Container Apps environment).
//                            Safe to re-run at any time.
//   deployWorkloads = true   additionally each workload identity's read access
//                            to exactly its own Key Vault secrets (one role
//                            assignment per secret, never on the vault), then
//                            the Container App `atlas`, the five jobs (with
//                            restoreJob, the manual restore job as a sixth)
//                            and, with renderService, the private render service
//                            `atlas-render` (modules/render.bicep) and, with
//                            convertService, the private convert service
//                            `atlas-convert` (modules/convert.bicep).
//                            Every Key Vault secret below must exist first,
//                            and the images must be in the registry (import
//                            the published release's images). Re-running it
//                            later replaces the app's template and traffic:
//                            pass the currently deployed images and release.

targetScope = 'resourceGroup'

// ---------------------------------------------------------------------------
// General

@description('Azure region of every resource.')
param location string = resourceGroup().location

@minLength(3)
@maxLength(10)
@description('Prefix of resource names: lowercase letters and digits only (the registry name allows nothing else).')
param namePrefix string = 'atlas'

@description('Tags for every resource.')
param tags object = {
  application: 'atlas'
  environment: 'production'
}

@description('Create the Container App and the jobs (second stage, after the Key Vault secrets and images exist).')
param deployWorkloads bool = false

// ---------------------------------------------------------------------------
// Network

@description('Private network for the environment and the database. Set false where policy forbids creating a virtual network: the environment then uses the Azure-managed network, and the database a public endpoint that accepts only Azure services, over TLS with password authentication.')
param privateNetwork bool = true

@description('Address space of the virtual network.')
param vnetAddressPrefix string = '10.40.0.0/16'

@description('Container Apps environment subnet (/27 or larger).')
param appsSubnetPrefix string = '10.40.0.0/23'

@description('PostgreSQL flexible server subnet.')
param postgresSubnetPrefix string = '10.40.2.0/28'

@description('Existing network instead of privateNetwork (which must then be false): a subnet delegated to Microsoft.App/environments, for example one an IT team provides. The database and the Key Vault are then reached through private endpoints in privateEndpointSubnetId, which keeps an existing server and its data.')
param existingAppsSubnetId string = ''

@description('With existingAppsSubnetId: subnet of the Key Vault private endpoint (and of the database endpoint unless postgresEndpointSubnetId is set). No delegation.')
param privateEndpointSubnetId string = ''

@description('With existingAppsSubnetId: subnet of the database private endpoint. Empty: privateEndpointSubnetId.')
param postgresEndpointSubnetId string = ''

@description('With existingAppsSubnetId: keep the public endpoints of the database (with its Azure-services rule) and the Key Vault open. Only for the move of an existing deployment, while its old environment still uses them; false afterwards.')
param keepPublicDataAccess bool = false

@description('Container Apps environment name. An environment cannot join a network after creation: moving an existing deployment into one needs a new name.')
param environmentName string = 'cae-${namePrefix}'

// ---------------------------------------------------------------------------
// PostgreSQL

@description('PostgreSQL server administrator login.')
param postgresAdminLogin string = 'atlasadmin'

@secure()
@description('PostgreSQL server administrator password. Keep a copy in Key Vault (atlas-db-admin-password) and reference it from the parameter file on later runs.')
param postgresAdminPassword string

@description('Name of the PostgreSQL server the template manages. Empty: psql-<namePrefix>-<suffix>, the name of the first deployment. After a point-in-time restore into a new server, set it to that server\'s name (runbook 8b), so later runs keep the restored server and neither recreate nor point back at the old one.')
param postgresServerName string = ''

@description('PostgreSQL compute SKU.')
param postgresSkuName string = 'Standard_B2s'

@allowed([
  'Burstable'
  'GeneralPurpose'
  'MemoryOptimized'
])
@description('PostgreSQL compute tier matching postgresSkuName.')
param postgresSkuTier string = 'Burstable'

@description('PostgreSQL storage in GiB.')
param postgresStorageSizeGB int = 32

@minValue(7)
@maxValue(35)
@description('Point-in-time restore window in days. Placeholder: the deployment concept proposes 35 days; the G-RETENTION decision is open.')
param postgresBackupRetentionDays int = 35

@description('Geo-redundant backup (chosen at server creation only). Off until a regional recovery requirement is agreed.')
param postgresGeoRedundantBackup bool = false

@description('Application database name (created by scripts/db-roles-managed.mjs --phase roles, not by this template).')
param databaseName string = 'atlas'

// ---------------------------------------------------------------------------
// Registry, Key Vault, logs, access

@allowed([
  'Basic'
  'Standard'
  'Premium'
])
@description('Container registry SKU.')
param registrySku string = 'Standard'

@minValue(30)
@maxValue(730)
@description('Log Analytics retention in days.')
param logRetentionDays int = 30

@description('Optional object ID of a deploy pipeline\'s service principal (for example GitHub OIDC running the reference deploy kit). Grants AcrPush on the registry and the custom deploy roles: listing the Container Apps of this resource group, and the deploy actions on each resource a deployment touches (docs/managed-deployment.md). Empty: assign them yourself.')
param deploymentPrincipalId string = ''

@description('Optional object ID of the managed identity of the registry task that deploys (the reference deploy kit\'s release-task.yaml; `az acr task show --query identity.principalId`). Grants the same custom deploy roles as deploymentPrincipalId and AcrPull on the registry. Empty: assign them yourself.')
param releaseTaskPrincipalId string = ''

@description('Optional object ID of the person or group maintaining the Key Vault secrets (Key Vault Secrets Officer). Empty: assign it yourself.')
param keyVaultOfficerPrincipalId string = ''

// ---------------------------------------------------------------------------
// Workloads (deployWorkloads = true)

@description('Container App name (ATLAS_CONTAINER_APP of the deploy scripts).')
param appName string = 'atlas'

@description('Runtime image, for example crexample.azurecr.io/atlas@sha256:... Required with deployWorkloads.')
param appImage string = ''

@description('Operations image, for example crexample.azurecr.io/atlas-ops@sha256:... Required with deployWorkloads.')
param opsImage string = ''

@description('Release version of appImage (ATLAS_RELEASE_VERSION, for example 1.0.0). The deploy scripts set it on every revision they create.')
param releaseVersion string = ''

@description('Release commit of appImage (ATLAS_RELEASE_COMMIT).')
param releaseCommit string = ''

@description('vCPU per app replica (decimal string).')
param appCpu string = '1.0'

@description('Memory per app replica.')
param appMemory string = '2Gi'

@minValue(1)
@maxValue(10)
@description('Maximum app replicas. The hosted MCP and people-search limits are per process; sessions live in PostgreSQL.')
param appMaxReplicas int = 1

@minValue(1)
@maxValue(50)
@description('ATLAS_DATABASE_POOL_MAX per replica.')
param databasePoolMax int = 10

@description('Run the private render service (services/render/, DG-382) as the Container App <appName>-render with internal ingress only, and point the app at it (ATLAS_RENDER_SERVICE_URL, ATLAS_RENDER_SERVICE_TOKEN). Needs the Key Vault secret atlas-render-service-token and renderImage. Set false to deploy without it: story pictures, measured diagnostics and the story PDF then answer render-unavailable.')
param renderService bool = true

@description('Render service image, for example crexample.azurecr.io/atlas-render@sha256:... Required with deployWorkloads and renderService.')
param renderImage string = ''

@description('vCPU per render service replica (decimal string).')
param renderCpu string = '1.0'

@description('Memory per render service replica (headless Chromium).')
param renderMemory string = '2Gi'

@minValue(1)
@maxValue(10)
@description('Maximum render service replicas. One replica is always kept warm.')
param renderMaxReplicas int = 1

@description('Run the private convert service (services/convert/, DG-388) as the Container App <appName>-convert with internal ingress only, on the dedicated workload profile `convert`, and point the app at it (ATLAS_CONVERT_SERVICE_URL, ATLAS_CONVERT_SERVICE_TOKEN). Needs the Key Vault secret atlas-convert-service-token and convertImage. Off by default: a dedicated node is billed while it runs. Without it, file import answers convert-unavailable.')
param convertService bool = false

@description('Convert service image, for example crexample.azurecr.io/atlas-convert@sha256:... Required with deployWorkloads and convertService.')
param convertImage string = ''

@description('Workload profile type of the dedicated profile `convert`, for example D8 (8 vCPU, 32 GiB per node) or D16. Created with convertService, in either stage.')
param convertProfileType string = 'D8'

@description('vCPU per convert service replica (decimal string). The planned size (8 vCPU, 16 GiB) is not yet measured; the measurement belongs to pilot acceptance (DG-123). It must fit a node of convertProfileType after the platform\'s own share.')
param convertCpu string = '8.0'

@description('Memory per convert service replica (Docling with its layout, table and OCR models).')
param convertMemory string = '16Gi'

@minValue(1)
@maxValue(16)
@description('Conversions one convert replica runs at once (ATLAS_CONVERT_MAX_JOBS); each splits the replica\'s vCPU.')
param convertJobs int = 2

@minValue(1)
@maxValue(10)
@description('Maximum convert service replicas (and nodes of the profile `convert`). One replica is always kept warm.')
param convertMaxReplicas int = 1

@description('Cron expression (UTC) of the nightly backup job.')
param backupSchedule string = '0 2 * * *'

@description('Optional branch of the backup repository (ATLAS_BACKUP_GIT_BRANCH).')
param backupGitBranch string = ''

@description('Deploy the manual restore job atlas-restore (DG-80; started only by scripts/deploy/start-restore.sh). Needs the Key Vault secret atlas-backup-git-read-key: the private key of a read-only deploy key of the backup repository, never the backup job\'s push key. Off until the owner has added that key.')
param restoreJob bool = false

// ---------------------------------------------------------------------------
// Identity (docs/managed-identity.md). No defaults: these are decisions.

@description('Exact public HTTPS origin without a trailing slash, for example https://atlas.example.com. The Entra redirect URI is this origin + /api/auth/callback.')
param publicOrigin string = ''

@description('Entra tenant ID.')
param entraTenantId string = ''

@description('Entra application (client) ID.')
param entraClientId string = ''

@description('Comma-separated object IDs of the approved eligibility groups.')
param entraEligibilityGroupIds string = ''

@allowed([
  ''
  'direct'
  'transitive'
])
@description('Eligibility group membership mode.')
param entraMembershipMode string = ''

@allowed([
  'application'
  'delegated'
])
@description('How Atlas reads Microsoft Graph (ATLAS_ENTRA_DIRECTORY_ACCESS). delegated (owner decision 2026-10-11) needs only the delegated User.Read and User.ReadBasic.All permissions; application needs the User.Read.All application permission with admin consent. See docs/managed-identity.md.')
param entraDirectoryAccess string = 'delegated'

@description('Object ID of the approved eligible readiness probe user.')
param entraReadinessObjectId string = ''

@description('ATLAS_SESSION_ABSOLUTE_MS (at most 604800000).')
param sessionAbsoluteMs int = 0

@description('ATLAS_SESSION_IDLE_MS (at most the absolute lifetime).')
param sessionIdleMs int = 0

@description('ATLAS_IDENTITY_EVIDENCE_MAX_AGE_MS (at most 300000).')
param identityEvidenceMaxAgeMs int = 0

@description('ATLAS_LOGIN_ATTEMPT_TTL_MS (at most 900000).')
param loginAttemptTtlMs int = 0

@description('ATLAS_IDENTITY_NETWORK_TIMEOUT_MS (at most 30000).')
param identityNetworkTimeoutMs int = 0

@description('ATLAS_GRAPH_MAX_PAGES (at most 100).')
param graphMaxPages int = 0

@description('ATLAS_GRAPH_MAX_RESULTS (at most 100000).')
param graphMaxResults int = 0

@description('ATLAS_GRAPH_MAX_RESPONSE_BYTES (at most 10485760).')
param graphMaxResponseBytes int = 0

@description('People search in the sharing dialog (ATLAS_ENTRA_PRINCIPAL_SEARCH). On by default (owner decision 2026-10-05); needs User.Read.All (application mode) or User.ReadBasic.All (delegated mode) and Graph $search in the tenant. Set false to turn it off.')
param principalSearchEnabled bool = true

@description('Hosted MCP endpoint /mcp for AI assistants with personal API keys (ATLAS_MCP_ENABLED). On by default (owner decision 2026-10-05; G-HOSTED-MCP security and Technical Owner sign-off not recorded). Set false to answer 503 mcp-disabled.')
param mcpEnabled bool = true

// ---------------------------------------------------------------------------
// Monitoring and alerts (DG-81; modules/monitoring.bicep)

@description('Email addresses that receive the alerts. Empty (the default): no action group, alert, diagnostic setting or budget is deployed, so nothing is billed for monitoring.')
param alertEmails string[] = []

@minValue(1)
@description('5xx answers within 15 minutes that raise the server-error alert.')
param alertServerErrorThreshold int = 5

@minValue(1)
@description('Refused sign-ins within 15 minutes that raise the sign-in alert.')
param alertLoginRefusedThreshold int = 20

@minValue(1)
@description('Session directory checks with no usable directory answer within 15 minutes that raise the directory alert.')
param alertDirectoryUnavailableThreshold int = 5

@minValue(1)
@maxValue(99)
@description('Database storage percentage that raises the storage alert.')
param alertPostgresStoragePercent int = 80

@minValue(0)
@maxValue(3650)
@description('Days within which a restore test of each kind (documents, database) must have passed (ATLAS_RESTORE_TEST_DAYS); later than that the restore-test alert fires. 0: no reminder, a failed test still raises the alert.')
param alertRestoreTestDays int = 90

@minValue(0)
@description('Monthly budget of the resource group in its billing currency. 0 (the default): no budget. A budget also needs alertEmails and budgetStartDate.')
param budgetAmount int = 0

@description('First day of the budget\'s first month (yyyy-MM-01). Set it once and keep it on later deployments. Empty: no budget.')
param budgetStartDate string = ''

// ---------------------------------------------------------------------------
// Key Vault secrets the template references (create them before
// deployWorkloads = true; values in docs/managed-deployment.md).

var secretNames = {
  databaseUrl: 'atlas-database-url'
  entraClientSecret: 'atlas-entra-client-secret'
  cursorKeys: 'atlas-cursor-keys'
  apiKeyPepper: 'atlas-api-key-pepper'
  migrationDatabaseUrl: 'atlas-migration-database-url'
  dbAdminUrl: 'atlas-db-admin-url'
  dbMigratorPassword: 'atlas-db-migrator-password'
  dbRuntimePassword: 'atlas-db-runtime-password'
  dbBackupPassword: 'atlas-db-backup-password'
  backupDatabaseUrl: 'atlas-backup-database-url'
  backupGitUrl: 'atlas-backup-git-url'
  backupGitSshKey: 'atlas-backup-git-ssh-key'
  backupGitReadKey: 'atlas-backup-git-read-key'
  renderServiceToken: 'atlas-render-service-token'
  convertServiceToken: 'atlas-convert-service-token'
}

var jobNames = {
  dbRoles: 'atlas-db-roles'
  dbRolesInit: 'atlas-db-roles-init'
  migrate: 'atlas-migrate'
  backup: 'atlas-backup'
  admin: 'atlas-admin'
  restore: 'atlas-restore'
}

var suffix = uniqueString(resourceGroup().id)
var registryName = take('cr${namePrefix}${suffix}', 50)
var vaultName = take('kv${namePrefix}${suffix}', 24)
// The first deployment's server, or the one a restore made (postgresServerName).
var postgresName = empty(postgresServerName) ? 'psql-${namePrefix}-${suffix}' : postgresServerName
var existingNetwork = !empty(existingAppsSubnetId)
// Public endpoints of the database and the vault: only without any network,
// or during the move into an existing one.
var dataPublicAccess = !privateNetwork && (!existingNetwork || keepPublicDataAccess)
// The custom release role (below): a fixed name, so a repeated run updates the
// one definition and its assignments instead of adding new ones.
var releaseRoleName = guid(resourceGroup().id, 'atlas-release-role')
var releaseRole = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', releaseRoleName)
var releaseResourceRoleName = guid(resourceGroup().id, 'atlas-release-resource-role')
var releaseResourceRole = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', releaseResourceRoleName)
var releaseJobImageRoleName = guid(resourceGroup().id, 'atlas-release-job-image-role')
var releaseJobImageRole = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', releaseJobImageRoleName)

func kvSecret(name string, secretName string, vaultUri string, identity string) object => {
  name: name
  keyVaultUrl: '${vaultUri}secrets/${secretName}'
  identity: identity
}

// ---------------------------------------------------------------------------
// Foundation

// One user-assigned identity per workload, so that each reads only its own
// secrets (secretAccess below): the internet-facing app never holds a
// database administrator, migrator or backup credential, and no job holds
// another job's. The two database role jobs share one identity: they run the
// same script with the same secrets.
resource appIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' = {
  name: 'id-${namePrefix}-app'
  location: location
  tags: tags
}

resource dbRolesIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' = {
  name: 'id-${namePrefix}-db-roles'
  location: location
  tags: tags
}

resource migrateIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' = {
  name: 'id-${namePrefix}-migrate'
  location: location
  tags: tags
}

resource adminIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' = {
  name: 'id-${namePrefix}-admin'
  location: location
  tags: tags
}

resource backupIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' = {
  name: 'id-${namePrefix}-backup'
  location: location
  tags: tags
}

// The restore job (DG-80): the runtime credential, the identity settings'
// client secret and the backup repository's read-only deploy key.
resource restoreIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' = {
  name: 'id-${namePrefix}-restore'
  location: location
  tags: tags
}

// The render service reads only its token; it has no database access.
resource renderIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' = {
  name: 'id-${namePrefix}-render'
  location: location
  tags: tags
}

// The convert service reads only its token; it has no database access.
resource convertIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' = {
  name: 'id-${namePrefix}-convert'
  location: location
  tags: tags
}

module network 'modules/network.bicep' = if (privateNetwork) {
  name: 'atlas-network'
  params: {
    location: location
    namePrefix: namePrefix
    tags: tags
    vnetAddressPrefix: vnetAddressPrefix
    appsSubnetPrefix: appsSubnetPrefix
    postgresSubnetPrefix: postgresSubnetPrefix
  }
}

module postgres 'modules/postgres.bicep' = {
  name: 'atlas-postgres'
  params: {
    location: location
    serverName: postgresName
    tags: tags
    administratorLogin: postgresAdminLogin
    administratorPassword: postgresAdminPassword
    skuName: postgresSkuName
    skuTier: postgresSkuTier
    storageSizeGB: postgresStorageSizeGB
    backupRetentionDays: postgresBackupRetentionDays
    geoRedundantBackup: postgresGeoRedundantBackup
    // Module outputs make the server wait for the whole network module,
    // including the DNS zone's VNet link that private access requires.
    delegatedSubnetId: privateNetwork ? network!.outputs.postgresSubnetId : ''
    privateDnsZoneId: privateNetwork ? network!.outputs.postgresDnsZoneId : ''
    publicAccess: dataPublicAccess
  }
}

module registry 'modules/registry.bicep' = {
  name: 'atlas-registry'
  params: {
    location: location
    registryName: registryName
    tags: tags
    sku: registrySku
    pullPrincipalIds: [
      appIdentity.properties.principalId
      dbRolesIdentity.properties.principalId
      migrateIdentity.properties.principalId
      adminIdentity.properties.principalId
      backupIdentity.properties.principalId
      restoreIdentity.properties.principalId
      renderIdentity.properties.principalId
      convertIdentity.properties.principalId
    ]
    pushPrincipalId: deploymentPrincipalId
    taskPullPrincipalId: releaseTaskPrincipalId
  }
}

module vault 'modules/keyvault.bicep' = {
  name: 'atlas-keyvault'
  params: {
    location: location
    vaultName: vaultName
    tags: tags
    vaultOfficerPrincipalId: keyVaultOfficerPrincipalId
    publicAccess: dataPublicAccess
  }
}

module privateEndpoints 'modules/private-endpoints.bicep' = if (existingNetwork) {
  name: 'atlas-private-endpoints'
  params: {
    location: location
    tags: tags
    vaultSubnetId: privateEndpointSubnetId
    postgresSubnetId: empty(postgresEndpointSubnetId) ? privateEndpointSubnetId : postgresEndpointSubnetId
    postgresServerId: postgres.outputs.id
    vaultId: vault.outputs.id
  }
}

module environment 'modules/environment.bicep' = {
  name: 'atlas-environment'
  params: {
    location: location
    namePrefix: namePrefix
    tags: tags
    logRetentionDays: logRetentionDays
    environmentName: environmentName
    infrastructureSubnetId: privateNetwork ? network!.outputs.appsSubnetId : existingAppsSubnetId
    convertProfileType: convertService ? convertProfileType : ''
    convertProfileMaxCount: convertMaxReplicas
  }
}

// The deploy identities (DG-64): a deploy pipeline's service principal and
// the managed identity of the registry task that deploys (the reference
// kit's). Neither holds Contributor, and neither holds a deploy role on the
// whole resource group: each gets the custom role below on exactly the
// resources a deployment touches (the
// app and its render and convert services, the jobs it runs, the environment,
// the workload identities it keeps and the registry), a narrower job-image
// role on the jobs whose image it only updates, and on the resource group one
// action only, listing the Container Apps (render-release.sh and
// convert-release.sh look for their service by name). So a deploy identity
// cannot read, change or start any other resource here: not the manual
// restore job (DG-80) or its executions, which carry a person's session
// token, and not the administrator bootstrap job's executions, which carry
// the first administrator. What scoping does not close: a deploy identity
// still sets the image of atlas-migrate, which start-restore.sh copies into a
// restore (docs/managed-threat-model.md, DG-80 row). No data action and no
// exclusion; image reads go through AcrPull or AcrPush on the registry.
// scripts/tests/deploy-infra.test.mjs maps every `az` call of scripts/deploy/
// to one of these actions where it acts and pins every scope. Not yet checked
// against Azure; a full deployment under them is in pilot acceptance (DG-456).
// Deploying with either principal set needs the right to write role
// definitions and role assignments on the resource group (Owner, or User
// Access Administrator); docs/managed-deployment.md names the actions.
var releasePrincipalIds = filter([deploymentPrincipalId, releaseTaskPrincipalId], id => !empty(id))

// The list role keeps the name the whole-group release role had (DG-64 S2),
// so a redeploy narrows that role, and its two group-wide assignments, in
// place: the template never deletes an assignment.
resource releaseRoleDefinition 'Microsoft.Authorization/roleDefinitions@2022-04-01' = if (!empty(deploymentPrincipalId) || !empty(releaseTaskPrincipalId)) {
  name: releaseRoleName
  properties: {
    roleName: 'Atlas release, list apps (${resourceGroup().name}, ${suffix})'
    description: 'Lists the Container Apps of one resource group, for an Atlas deployment. Every other deploy action is granted per resource.'
    type: 'CustomRole'
    assignableScopes: [
      resourceGroup().id
    ]
    permissions: [
      {
        actions: [
          'Microsoft.App/containerApps/read'
        ]
        notActions: []
        dataActions: []
        notDataActions: []
      }
    ]
  }
}

// The deploy actions, assigned per resource below. Its display name differs
// from every name the group-wide role has had, so the redeploy that renames
// that role cannot collide with this one (display names are unique).
resource releaseResourceRoleDefinition 'Microsoft.Authorization/roleDefinitions@2022-04-01' = if (!empty(deploymentPrincipalId) || !empty(releaseTaskPrincipalId)) {
  name: releaseResourceRoleName
  properties: {
    roleName: 'Atlas release, per resource (${resourceGroup().name}, ${suffix})'
    description: 'Deploys Atlas images, assigned per resource: updates the Container Apps and their revisions and traffic, updates, starts and stops the jobs it runs, joins the environment, assigns the workload identities and reads the registry, its tasks and runs.'
    type: 'CustomRole'
    assignableScopes: [
      resourceGroup().id
    ]
    permissions: [
      {
        actions: [
          'Microsoft.App/containerApps/read'
          'Microsoft.App/containerApps/write'
          'Microsoft.App/containerApps/revisions/*'
          'Microsoft.App/jobs/read'
          'Microsoft.App/jobs/write'
          'Microsoft.App/jobs/start/action'
          'Microsoft.App/jobs/stop/action'
          'Microsoft.App/jobs/executions/read'
          'Microsoft.App/managedEnvironments/read'
          'Microsoft.App/managedEnvironments/join/action'
          'Microsoft.ManagedIdentity/userAssignedIdentities/assign/action'
          'Microsoft.ContainerRegistry/registries/read'
          'Microsoft.ContainerRegistry/registries/runs/read'
          'Microsoft.ContainerRegistry/registries/tasks/read'
        ]
        notActions: []
        dataActions: []
        notDataActions: []
      }
    ]
  }
}

// The jobs a deployment only points at the new image (azure-release.sh `job.sh
// update`): read and update, never start one or read its executions.
resource releaseJobImageRoleDefinition 'Microsoft.Authorization/roleDefinitions@2022-04-01' = if (!empty(deploymentPrincipalId) || !empty(releaseTaskPrincipalId)) {
  name: releaseJobImageRoleName
  properties: {
    roleName: 'Atlas release, job image (${resourceGroup().name}, ${suffix})'
    description: 'Reads an Atlas job and updates its image, for an Atlas deployment. Cannot start the job or read its executions.'
    type: 'CustomRole'
    assignableScopes: [
      resourceGroup().id
    ]
    permissions: [
      {
        actions: [
          'Microsoft.App/jobs/read'
          'Microsoft.App/jobs/write'
        ]
        notActions: []
        dataActions: []
        notDataActions: []
      }
    ]
  }
}

resource deployerRelease 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(deploymentPrincipalId)) {
  name: guid(resourceGroup().id, deploymentPrincipalId, releaseRole)
  dependsOn: [
    releaseRoleDefinition
  ]
  properties: {
    roleDefinitionId: releaseRole
    principalId: deploymentPrincipalId
    principalType: 'ServicePrincipal'
  }
}

resource releaseTaskRelease 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(releaseTaskPrincipalId)) {
  name: guid(resourceGroup().id, releaseTaskPrincipalId, releaseRole)
  dependsOn: [
    releaseRoleDefinition
  ]
  properties: {
    roleDefinitionId: releaseRole
    principalId: releaseTaskPrincipalId
    principalType: 'ServicePrincipal'
  }
}

// The per-resource assignments. Each list names the resources one role is
// assigned on, for each deploy identity (releaseGrants pairs them). Apps and
// jobs exist only with the workloads; without them their lists are empty.
// Nothing here names the restore job or its identity (DG-80), so no deploy
// identity holds any action on them: a role reaches a resource only through
// an assignment on that resource or on the group, and the group-wide one
// above lists Container Apps only.
func releaseGrants(principalIds array, names array) array =>
  flatten(map(principalIds, id => map(names, name => { principalId: id, name: name })))

// The app and, when they run, its render and convert services.
var releaseAppNames = deployWorkloads
  ? concat([appName], renderService ? ['${appName}-render'] : [], convertService ? ['${appName}-convert'] : [])
  : []
// The jobs a deployment runs (job.sh run): the migrations and the grants.
var releaseRunJobNames = deployWorkloads ? [jobNames.migrate, jobNames.dbRoles] : []
// The jobs a deployment only points at the new image (job.sh update).
var releaseImageJobNames = deployWorkloads ? [jobNames.dbRolesInit, jobNames.backup, jobNames.admin] : []
// The identities a deployment keeps on an app or a job it updates.
var releaseIdentityNames = concat(
  [
    appIdentity.name
    dbRolesIdentity.name
    migrateIdentity.name
    adminIdentity.name
    backupIdentity.name
  ],
  renderService ? [renderIdentity.name] : [],
  convertService ? [convertIdentity.name] : []
)

var releaseAppGrants = releaseGrants(releasePrincipalIds, releaseAppNames)
var releaseRunJobGrants = releaseGrants(releasePrincipalIds, releaseRunJobNames)
var releaseImageJobGrants = releaseGrants(releasePrincipalIds, releaseImageJobNames)
var releaseEnvironmentGrants = releaseGrants(releasePrincipalIds, [environmentName])
var releaseRegistryGrants = releaseGrants(releasePrincipalIds, [registryName])
var releaseIdentityGrants = releaseGrants(releasePrincipalIds, releaseIdentityNames)

resource releaseApps 'Microsoft.App/containerApps@2025-01-01' existing = [
  for grant in releaseAppGrants: {
    name: grant.name
  }
]

resource releaseAppAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for (grant, i) in releaseAppGrants: {
    name: guid(releaseApps[i].id, grant.principalId, releaseResourceRole)
    scope: releaseApps[i]
    dependsOn: [
      app
      render
      convert
      releaseResourceRoleDefinition
    ]
    properties: {
      roleDefinitionId: releaseResourceRole
      principalId: grant.principalId
      principalType: 'ServicePrincipal'
    }
  }
]

resource releaseRunJobs 'Microsoft.App/jobs@2025-01-01' existing = [
  for grant in releaseRunJobGrants: {
    name: grant.name
  }
]

resource releaseRunJobAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for (grant, i) in releaseRunJobGrants: {
    name: guid(releaseRunJobs[i].id, grant.principalId, releaseResourceRole)
    scope: releaseRunJobs[i]
    dependsOn: [
      jobs
      releaseResourceRoleDefinition
    ]
    properties: {
      roleDefinitionId: releaseResourceRole
      principalId: grant.principalId
      principalType: 'ServicePrincipal'
    }
  }
]

resource releaseImageJobs 'Microsoft.App/jobs@2025-01-01' existing = [
  for grant in releaseImageJobGrants: {
    name: grant.name
  }
]

resource releaseImageJobAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for (grant, i) in releaseImageJobGrants: {
    name: guid(releaseImageJobs[i].id, grant.principalId, releaseJobImageRole)
    scope: releaseImageJobs[i]
    dependsOn: [
      jobs
      releaseJobImageRoleDefinition
    ]
    properties: {
      roleDefinitionId: releaseJobImageRole
      principalId: grant.principalId
      principalType: 'ServicePrincipal'
    }
  }
]

resource releaseEnvironments 'Microsoft.App/managedEnvironments@2025-01-01' existing = [
  for grant in releaseEnvironmentGrants: {
    name: grant.name
  }
]

resource releaseEnvironmentAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for (grant, i) in releaseEnvironmentGrants: {
    name: guid(releaseEnvironments[i].id, grant.principalId, releaseResourceRole)
    scope: releaseEnvironments[i]
    dependsOn: [
      environment
      releaseResourceRoleDefinition
    ]
    properties: {
      roleDefinitionId: releaseResourceRole
      principalId: grant.principalId
      principalType: 'ServicePrincipal'
    }
  }
]

resource releaseRegistries 'Microsoft.ContainerRegistry/registries@2025-04-01' existing = [
  for grant in releaseRegistryGrants: {
    name: grant.name
  }
]

resource releaseRegistryAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for (grant, i) in releaseRegistryGrants: {
    name: guid(releaseRegistries[i].id, grant.principalId, releaseResourceRole)
    scope: releaseRegistries[i]
    dependsOn: [
      registry
      releaseResourceRoleDefinition
    ]
    properties: {
      roleDefinitionId: releaseResourceRole
      principalId: grant.principalId
      principalType: 'ServicePrincipal'
    }
  }
]

resource releaseIdentities 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' existing = [
  for grant in releaseIdentityGrants: {
    name: grant.name
  }
]

resource releaseIdentityAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for (grant, i) in releaseIdentityGrants: {
    name: guid(releaseIdentities[i].id, grant.principalId, releaseResourceRole)
    scope: releaseIdentities[i]
    dependsOn: [
      releaseResourceRoleDefinition
    ]
    properties: {
      roleDefinitionId: releaseResourceRole
      principalId: grant.principalId
      principalType: 'ServicePrincipal'
    }
  }
]

// ---------------------------------------------------------------------------
// Workloads

var workloadPrincipalIds = {
  app: appIdentity.properties.principalId
  dbRoles: dbRolesIdentity.properties.principalId
  migrate: migrateIdentity.properties.principalId
  admin: adminIdentity.properties.principalId
  backup: backupIdentity.properties.principalId
  restore: restoreIdentity.properties.principalId
  render: renderIdentity.properties.principalId
  convert: convertIdentity.properties.principalId
}

// Key Vault Secrets User per secret (modules/secret-access.bicep), never on the
// vault. Each list is exactly the secrets that workload references below and
// in modules/jobs.bicep (scripts/tests/deploy-infra.test.mjs compares them).
// Secret-scoped assignments need existing secrets, so they belong to the
// workloads stage; the app and the jobs wait for them. Azure may apply a new
// assignment with a delay, so a first run can fail to read a secret; repeat
// it (every assignment has a fixed name, so nothing is created twice).
var secretAccess = [
  {
    identity: 'app'
    secrets: [
      secretNames.databaseUrl
      secretNames.entraClientSecret
      secretNames.cursorKeys
      secretNames.apiKeyPepper
      secretNames.renderServiceToken
      secretNames.convertServiceToken
    ]
  }
  {
    identity: 'dbRoles'
    secrets: [
      secretNames.dbAdminUrl
      secretNames.dbMigratorPassword
      secretNames.dbRuntimePassword
      secretNames.dbBackupPassword
    ]
  }
  {
    identity: 'migrate'
    secrets: [
      secretNames.migrationDatabaseUrl
    ]
  }
  {
    identity: 'admin'
    secrets: [
      secretNames.databaseUrl
      secretNames.entraClientSecret
    ]
  }
  {
    identity: 'backup'
    secrets: [
      secretNames.backupDatabaseUrl
      secretNames.backupGitUrl
      secretNames.backupGitSshKey
    ]
  }
  {
    identity: 'restore'
    secrets: [
      secretNames.databaseUrl
      secretNames.entraClientSecret
      secretNames.backupGitUrl
      secretNames.backupGitReadKey
    ]
  }
  {
    identity: 'render'
    secrets: [
      secretNames.renderServiceToken
    ]
  }
  {
    identity: 'convert'
    secrets: [
      secretNames.convertServiceToken
    ]
  }
]

// Without the render service (renderService = false) no identity reads its
// token, so the secret need not exist, and the render identity reads nothing;
// the same for the convert service (convertService = false). Without the
// restore job (restoreJob = false) the restore identity reads nothing, so
// the read-only key's secret need not exist.
var grantedSecretAccess = filter(
  map(secretAccess, access => {
    identity: access.identity
    secrets: filter(
      access.secrets,
      name =>
        (renderService || name != secretNames.renderServiceToken) && (convertService || name != secretNames.convertServiceToken) && (restoreJob || access.identity != 'restore')
    )
  }),
  access => !empty(access.secrets)
)

module secretReaders 'modules/secret-access.bicep' = [
  for access in grantedSecretAccess: if (deployWorkloads) {
    name: 'atlas-secret-access-${access.identity}'
    params: {
      vaultName: vault.outputs.name
      principalId: workloadPrincipalIds[access.identity]
      secretNames: access.secrets
    }
  }
]

var identitySettings = [
  { name: 'ATLAS_PUBLIC_ORIGIN', value: publicOrigin }
  { name: 'ATLAS_ENTRA_TENANT_ID', value: entraTenantId }
  { name: 'ATLAS_ENTRA_CLIENT_ID', value: entraClientId }
  { name: 'ATLAS_ENTRA_ELIGIBILITY_GROUP_IDS', value: entraEligibilityGroupIds }
  { name: 'ATLAS_ENTRA_MEMBERSHIP_MODE', value: entraMembershipMode }
  { name: 'ATLAS_ENTRA_DIRECTORY_ACCESS', value: entraDirectoryAccess }
  { name: 'ATLAS_ENTRA_READINESS_OBJECT_ID', value: entraReadinessObjectId }
  { name: 'ATLAS_SESSION_ABSOLUTE_MS', value: string(sessionAbsoluteMs) }
  { name: 'ATLAS_SESSION_IDLE_MS', value: string(sessionIdleMs) }
  { name: 'ATLAS_IDENTITY_EVIDENCE_MAX_AGE_MS', value: string(identityEvidenceMaxAgeMs) }
  { name: 'ATLAS_LOGIN_ATTEMPT_TTL_MS', value: string(loginAttemptTtlMs) }
  { name: 'ATLAS_IDENTITY_NETWORK_TIMEOUT_MS', value: string(identityNetworkTimeoutMs) }
  { name: 'ATLAS_GRAPH_MAX_PAGES', value: string(graphMaxPages) }
  { name: 'ATLAS_GRAPH_MAX_RESULTS', value: string(graphMaxResults) }
  { name: 'ATLAS_GRAPH_MAX_RESPONSE_BYTES', value: string(graphMaxResponseBytes) }
  { name: 'ATLAS_ENTRA_PRINCIPAL_SEARCH', value: principalSearchEnabled ? 'true' : 'false' }
]

var appEnv = concat(
  [
    { name: 'ATLAS_DATABASE_URL', secretRef: 'database-url' }
    { name: 'ATLAS_DATABASE_TLS', value: 'verify' }
    { name: 'ATLAS_DATABASE_POOL_MAX', value: string(databasePoolMax) }
    { name: 'ATLAS_ENTRA_CLIENT_SECRET', secretRef: 'entra-client-secret' }
    { name: 'ATLAS_CURSOR_KEYS', secretRef: 'cursor-keys' }
    { name: 'ATLAS_API_KEY_PEPPER', secretRef: 'api-key-pepper' }
    { name: 'ATLAS_MCP_ENABLED', value: mcpEnabled ? 'true' : 'false' }
    // DG-64 S3a: the setup and sign-in-settings connection tests reach
    // public addresses only; an identity provider or SMTP relay here is
    // public, so private networks and loopback stay refused.
    { name: 'ATLAS_PROBE_PRIVATE_NETWORKS', value: 'deny' }
    { name: 'ATLAS_RESTORE_TEST_DAYS', value: string(alertRestoreTestDays) }
  ],
  identitySettings,
  // The render service's internal HTTPS origin and the shared token.
  renderService
    ? [
        { name: 'ATLAS_RENDER_SERVICE_URL', value: 'https://${render!.outputs.fqdn}' }
        { name: 'ATLAS_RENDER_SERVICE_TOKEN', secretRef: 'render-service-token' }
      ]
    : [],
  // The convert service's internal HTTPS origin and the shared token.
  convertService
    ? [
        { name: 'ATLAS_CONVERT_SERVICE_URL', value: 'https://${convert!.outputs.fqdn}' }
        { name: 'ATLAS_CONVERT_SERVICE_TOKEN', secretRef: 'convert-service-token' }
      ]
    : [],
  empty(releaseVersion) ? [] : [{ name: 'ATLAS_RELEASE_VERSION', value: releaseVersion }],
  empty(releaseCommit) ? [] : [{ name: 'ATLAS_RELEASE_COMMIT', value: releaseCommit }]
)

module app 'modules/app.bicep' = if (deployWorkloads) {
  name: 'atlas-app'
  dependsOn: [
    secretReaders
    // Without public access the secrets and the database are reached only
    // through the endpoints.
    privateEndpoints
  ]
  params: {
    location: location
    appName: appName
    tags: tags
    environmentId: environment.outputs.id
    identityId: appIdentity.id
    registryServer: registry.outputs.loginServer
    image: appImage
    cpu: appCpu
    memory: appMemory
    maxReplicas: appMaxReplicas
    secrets: concat(
      [
        kvSecret('database-url', secretNames.databaseUrl, vault.outputs.uri, appIdentity.id)
        kvSecret('entra-client-secret', secretNames.entraClientSecret, vault.outputs.uri, appIdentity.id)
        kvSecret('cursor-keys', secretNames.cursorKeys, vault.outputs.uri, appIdentity.id)
        kvSecret('api-key-pepper', secretNames.apiKeyPepper, vault.outputs.uri, appIdentity.id)
      ],
      renderService
        ? [kvSecret('render-service-token', secretNames.renderServiceToken, vault.outputs.uri, appIdentity.id)]
        : [],
      convertService
        ? [kvSecret('convert-service-token', secretNames.convertServiceToken, vault.outputs.uri, appIdentity.id)]
        : []
    )
    env: appEnv
  }
}

// The private render service (DG-382): same environment, internal ingress
// only, one warm replica. It loads only pages of the public origin, the
// origin the web app names in every render job.
module render 'modules/render.bicep' = if (deployWorkloads && renderService) {
  name: 'atlas-render'
  dependsOn: [
    secretReaders
    // Without public access the secrets are reached only through the
    // endpoints.
    privateEndpoints
  ]
  params: {
    location: location
    appName: '${appName}-render'
    tags: tags
    environmentId: environment.outputs.id
    identityId: renderIdentity.id
    registryServer: registry.outputs.loginServer
    image: renderImage
    cpu: renderCpu
    memory: renderMemory
    maxReplicas: renderMaxReplicas
    secrets: [
      kvSecret('render-service-token', secretNames.renderServiceToken, vault.outputs.uri, renderIdentity.id)
    ]
    allowedOrigins: publicOrigin
  }
}

// The private convert service (DG-388): same environment, internal ingress
// only, one warm replica on the dedicated profile `convert`.
module convert 'modules/convert.bicep' = if (deployWorkloads && convertService) {
  name: 'atlas-convert'
  dependsOn: [
    secretReaders
    // Without public access the secrets are reached only through the
    // endpoints.
    privateEndpoints
  ]
  params: {
    location: location
    appName: '${appName}-convert'
    tags: tags
    environmentId: environment.outputs.id
    workloadProfileName: 'convert'
    identityId: convertIdentity.id
    registryServer: registry.outputs.loginServer
    image: convertImage
    cpu: convertCpu
    memory: convertMemory
    jobs: convertJobs
    maxReplicas: convertMaxReplicas
    secrets: [
      kvSecret('convert-service-token', secretNames.convertServiceToken, vault.outputs.uri, convertIdentity.id)
    ]
  }
}

module jobs 'modules/jobs.bicep' = if (deployWorkloads) {
  name: 'atlas-jobs'
  dependsOn: [
    secretReaders
    // Without public access the secrets and the database are reached only
    // through the endpoints.
    privateEndpoints
  ]
  params: {
    location: location
    tags: tags
    environmentId: environment.outputs.id
    identityIds: {
      dbRoles: dbRolesIdentity.id
      migrate: migrateIdentity.id
      admin: adminIdentity.id
      backup: backupIdentity.id
      restore: restoreIdentity.id
    }
    restoreJob: restoreJob
    registryServer: registry.outputs.loginServer
    image: opsImage
    keyVaultUri: vault.outputs.uri
    secretNames: secretNames
    jobNames: jobNames
    databaseName: databaseName
    tenantId: entraTenantId
    backupSchedule: backupSchedule
    backupGitBranch: backupGitBranch
    adminIdentityConfig: {
      tenantId: entraTenantId
      clientId: entraClientId
      origin: publicOrigin
      callbackUrl: '${publicOrigin}/api/auth/callback'
      eligibilityGroupIds: map(split(entraEligibilityGroupIds, ','), id => trim(id))
      membershipMode: entraMembershipMode
      directoryAccess: entraDirectoryAccess
      readinessObjectId: entraReadinessObjectId
      absoluteSessionMs: sessionAbsoluteMs
      idleSessionMs: sessionIdleMs
      evidenceMaxAgeMs: identityEvidenceMaxAgeMs
      attemptTtlMs: loginAttemptTtlMs
      networkTimeoutMs: identityNetworkTimeoutMs
      maxGraphPages: graphMaxPages
      maxGraphResults: graphMaxResults
      maxGraphResponseBytes: graphMaxResponseBytes
    }
  }
}

// Alerts only with recipients (DG-81): until then nothing of it exists.
module monitoring 'modules/monitoring.bicep' = if (!empty(alertEmails)) {
  name: 'atlas-monitoring'
  params: {
    location: location
    namePrefix: namePrefix
    tags: tags
    alertEmails: alertEmails
    logAnalyticsWorkspaceId: environment.outputs.logAnalyticsWorkspaceId
    postgresServerName: postgres.outputs.name
    appName: appName
    serverErrorThreshold: alertServerErrorThreshold
    loginRefusedThreshold: alertLoginRefusedThreshold
    directoryUnavailableThreshold: alertDirectoryUnavailableThreshold
    postgresStoragePercent: alertPostgresStoragePercent
    budgetAmount: budgetAmount
    budgetStartDate: budgetStartDate
  }
}

// ---------------------------------------------------------------------------
// Outputs (no secrets)

output registryLoginServer string = registry.outputs.loginServer
output registryName string = registry.outputs.name
output keyVaultName string = vault.outputs.name
output keyVaultUri string = vault.outputs.uri
output postgresServerFqdn string = postgres.outputs.fqdn
output postgresServerName string = postgres.outputs.name
output environmentDefaultDomain string = environment.outputs.defaultDomain
output appIdentityClientId string = appIdentity.properties.clientId
output jobIdentityClientIds object = {
  dbRoles: dbRolesIdentity.properties.clientId
  migrate: migrateIdentity.properties.clientId
  admin: adminIdentity.properties.clientId
  backup: backupIdentity.properties.clientId
  restore: restoreIdentity.properties.clientId
}
output containerAppFqdn string = deployWorkloads ? app!.outputs.fqdn : ''
output renderServiceUrl string = deployWorkloads && renderService ? 'https://${render!.outputs.fqdn}' : ''
output convertServiceUrl string = deployWorkloads && convertService ? 'https://${convert!.outputs.fqdn}' : ''
output jobNames object = jobNames
output keyVaultSecretNames object = secretNames
output monitoringDeployed bool = !empty(alertEmails)
