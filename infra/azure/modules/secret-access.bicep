// Reference for deploying already-published Atlas images to your own
// installation (its Azure setup); Atlas's release never runs it (a release
// only builds, checks and publishes images; see docs/release-artifacts.md).
//
// Key Vault Secrets User for one workload identity, assigned on each listed
// secret and never on the vault: the identity can read exactly these secrets
// (every version) and no other. Every secret must already exist, so main.bicep
// deploys this only in the workloads stage, before the app and the jobs.

@description('Key Vault name.')
param vaultName string

@description('Principal ID of the workload\'s user-assigned identity.')
param principalId string

@minLength(1)
@description('Names of the secrets the identity may read.')
param secretNames string[]

var secretsUserRole = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '4633458b-17de-408a-b874-0445c86b69e6')

resource vault 'Microsoft.KeyVault/vaults@2026-02-01' existing = {
  name: vaultName
}

resource secrets 'Microsoft.KeyVault/vaults/secrets@2026-02-01' existing = [
  for secretName in secretNames: {
    parent: vault
    name: secretName
  }
]

resource readers 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for (secretName, i) in secretNames: {
    scope: secrets[i]
    name: guid(secrets[i].id, principalId, secretsUserRole)
    properties: {
      roleDefinitionId: secretsUserRole
      principalId: principalId
      principalType: 'ServicePrincipal'
    }
  }
]
