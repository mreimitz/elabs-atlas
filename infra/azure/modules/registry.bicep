// Reference for deploying already-published Atlas images to your own
// installation (its Azure setup); Atlas's release never runs it (a release
// only builds, checks and publishes images; see docs/release-artifacts.md).
//
// Private Azure Container Registry for the atlas and atlas-ops images.
// Pull by managed identity only (AcrPull for the app and job identities);
// the admin user is disabled. Push by a deploy pipeline's identity; the
// identity of the registry task that deploys reads image digests (AcrPull).

@description('Azure region.')
param location string

@description('Registry name (globally unique, 5-50 letters and digits).')
param registryName string

@description('Tags for every resource.')
param tags object

@allowed([
  'Basic'
  'Standard'
  'Premium'
])
@description('Registry SKU.')
param sku string

@description('Principal IDs (managed identities) that may pull images.')
param pullPrincipalIds array

@description('Optional principal ID of a deploy pipeline (for example a GitHub OIDC service principal) that pushes images. Empty: no assignment.')
param pushPrincipalId string

@description('Optional principal ID of the managed identity of the registry task that deploys, which reads image digests. Empty: no assignment.')
param taskPullPrincipalId string = ''

var acrPullRole = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '7f951dda-4ed3-4680-a7ca-43fe172d538d')
var acrPushRole = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '8311e382-0749-4cb8-b61a-304f252e45ec')

resource registry 'Microsoft.ContainerRegistry/registries@2025-04-01' = {
  name: registryName
  location: location
  tags: tags
  sku: {
    name: sku
  }
  properties: {
    adminUserEnabled: false
    // The GitHub-hosted runner pushes over the public endpoint; Basic and
    // Standard registries have no network rules. Every operation needs an
    // Entra identity with a registry role.
    publicNetworkAccess: 'Enabled'
  }
}

resource pull 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for principalId in pullPrincipalIds: {
    scope: registry
    name: guid(registry.id, principalId, acrPullRole)
    properties: {
      roleDefinitionId: acrPullRole
      principalId: principalId
      principalType: 'ServicePrincipal'
    }
  }
]

resource push 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(pushPrincipalId)) {
  scope: registry
  name: guid(registry.id, pushPrincipalId, acrPushRole)
  properties: {
    roleDefinitionId: acrPushRole
    principalId: pushPrincipalId
    principalType: 'ServicePrincipal'
  }
}

resource taskPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(taskPullPrincipalId)) {
  scope: registry
  name: guid(registry.id, taskPullPrincipalId, acrPullRole)
  properties: {
    roleDefinitionId: acrPullRole
    principalId: taskPullPrincipalId
    principalType: 'ServicePrincipal'
  }
}

output loginServer string = registry.properties.loginServer
output name string = registry.name
