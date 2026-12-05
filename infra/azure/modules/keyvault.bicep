// Reference for deploying already-published Atlas images to your own
// installation (its Azure setup); Atlas's release never runs it (a release
// only builds, checks and publishes images; see docs/release-artifacts.md).
//
// Key Vault holding every deployment secret (names in main.bicep and
// docs/managed-deployment.md). RBAC authorization, soft delete and purge
// protection. The only role assigned on the whole vault is the optional
// Secrets Officer of the person or group maintaining the secrets. Workload
// identities get Key Vault Secrets User on individual secrets only
// (secret-access.bicep), never here.

@description('Azure region.')
param location string

@description('Vault name (globally unique, 3-24 letters, digits and hyphens).')
param vaultName string

@description('Tags for every resource.')
param tags object

@description('Optional principal ID (a person or group) that maintains the secrets (Key Vault Secrets Officer). Empty: no assignment.')
param vaultOfficerPrincipalId string

@description('Accept requests on the public endpoint. False when the vault is reached through a private endpoint; operators then open it briefly for their own address to maintain secrets (docs/deploy-to-azure.md).')
param publicAccess bool

var secretsOfficerRole = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'b86a8fe4-44ce-4948-aee5-eccb2c155cd7')

resource vault 'Microsoft.KeyVault/vaults@2026-02-01' = {
  name: vaultName
  location: location
  tags: tags
  properties: {
    tenantId: subscription().tenantId
    sku: {
      family: 'A'
      name: 'standard'
    }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 90
    enablePurgeProtection: true
    // Off: no template deployment may read secrets from this vault (anyone
    // who may deploy a template in the resource group could otherwise reach
    // every secret through a parameter-file reference). Operators read the
    // administrator password with `az keyvault secret show` and pass it as a
    // parameter.
    enabledForTemplateDeployment: false
    enabledForDeployment: false
    enabledForDiskEncryption: false
    publicNetworkAccess: publicAccess ? 'Enabled' : 'Disabled'
  }
}

resource officer 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(vaultOfficerPrincipalId)) {
  scope: vault
  name: guid(vault.id, vaultOfficerPrincipalId, secretsOfficerRole)
  properties: {
    roleDefinitionId: secretsOfficerRole
    principalId: vaultOfficerPrincipalId
  }
}

output name string = vault.name
output uri string = vault.properties.vaultUri
output id string = vault.id
