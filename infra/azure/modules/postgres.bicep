// Reference for deploying already-published Atlas images to your own
// installation (its Azure setup); Atlas's release never runs it (a release
// only builds, checks and publishes images; see docs/release-artifacts.md).
//
// Azure Database for PostgreSQL flexible server 16 with private access (VNet
// integration), or, without a delegated subnet, the public-access mode: either
// reached through a private endpoint (private-endpoints.bicep) with public
// access off, or, where no network exists, a public endpoint open to Azure
// services.
//
// The server administrator (administratorLogin) is not a superuser: Azure
// makes it a member of azure_pg_admin with CREATEROLE and CREATEDB.
// scripts/db-roles-managed.mjs --phase roles uses it to create the
// application database and the roles atlas_migrator, atlas_runtime and
// atlas_backup; no database or role is created here.

@description('Azure region.')
param location string

@description('Server name (globally unique, lowercase letters, digits and hyphens).')
param serverName string

@description('Tags for every resource.')
param tags object

@description('Server administrator login. Not azure_superuser, admin, administrator, root, guest or public, and not starting with pg_.')
param administratorLogin string

@secure()
@description('Server administrator password.')
param administratorPassword string

@description('Compute SKU name, for example Standard_B2s (Burstable) or Standard_D2ds_v5 (GeneralPurpose).')
param skuName string

@allowed([
  'Burstable'
  'GeneralPurpose'
  'MemoryOptimized'
])
@description('Compute tier matching skuName.')
param skuTier string

@description('Storage size in GiB.')
param storageSizeGB int

@minValue(7)
@maxValue(35)
@description('Point-in-time restore window in days. Placeholder: 35 is the deployment concept\'s proposal, pending the G-RETENTION decision.')
param backupRetentionDays int

@description('Geo-redundant backup. Azure allows choosing it only when the server is created.')
param geoRedundantBackup bool

@description('Delegated subnet resource ID; empty for public access limited to Azure services.')
param delegatedSubnetId string

@description('Private DNS zone resource ID.')
param privateDnsZoneId string

@description('Public-access mode only: accept connections on the public endpoint. False when the server is reached through a private endpoint.')
param publicAccess bool

resource server 'Microsoft.DBforPostgreSQL/flexibleServers@2025-08-01' = {
  name: serverName
  location: location
  tags: tags
  sku: {
    name: skuName
    tier: skuTier
  }
  properties: {
    version: '16'
    createMode: 'Default'
    administratorLogin: administratorLogin
    administratorLoginPassword: administratorPassword
    authConfig: {
      activeDirectoryAuth: 'Disabled'
      passwordAuth: 'Enabled'
    }
    storage: {
      storageSizeGB: storageSizeGB
      autoGrow: 'Enabled'
    }
    backup: {
      backupRetentionDays: backupRetentionDays
      geoRedundantBackup: geoRedundantBackup ? 'Enabled' : 'Disabled'
    }
    highAvailability: {
      mode: 'Disabled'
    }
    network: empty(delegatedSubnetId)
      ? {
          publicNetworkAccess: publicAccess ? 'Enabled' : 'Disabled'
        }
      : {
          delegatedSubnetResourceId: delegatedSubnetId
          privateDnsZoneArmResourceId: privateDnsZoneId
          publicNetworkAccess: 'Disabled'
        }
  }
}

// TLS is required (Azure's default, stated explicitly). The server's
// certificate chains to a public root that Node's bundled CA store holds,
// so clients verify it without a CA file (unverified on Azure).
resource requireTls 'Microsoft.DBforPostgreSQL/flexibleServers/configurations@2025-08-01' = {
  parent: server
  name: 'require_secure_transport'
  properties: {
    value: 'on'
    source: 'user-override'
  }
}

// DG-245: allow-lists pg_trgm, the trigram index behind full-text search.
// Migration 044 creates it (CREATE EXTENSION IF NOT EXISTS pg_trgm, in schema
// `extensions`); Azure refuses that until the extension is listed here.
// Configuration writes on one server run one at a time, hence dependsOn.
resource allowExtensions 'Microsoft.DBforPostgreSQL/flexibleServers/configurations@2025-08-01' = {
  parent: server
  name: 'azure.extensions'
  properties: {
    value: 'PG_TRGM'
    source: 'user-override'
  }
  dependsOn: [
    requireTls
  ]
}

// Public access without a network: 0.0.0.0 is Azure's "Allow Azure services"
// rule. It admits every Azure customer's addresses, not only this
// environment's (a Consumption environment without a network has no fixed
// outbound address), so it is the fallback where no network can be used.
resource allowAzureServices 'Microsoft.DBforPostgreSQL/flexibleServers/firewallRules@2025-08-01' = if (empty(delegatedSubnetId) && publicAccess) {
  parent: server
  name: 'AllowAllAzureServicesAndResourcesWithinAzureIps'
  properties: {
    startIpAddress: '0.0.0.0'
    endIpAddress: '0.0.0.0'
  }
  dependsOn: [
    requireTls
  ]
}

output fqdn string = server.properties.fullyQualifiedDomainName
output name string = server.name
output id string = server.id
