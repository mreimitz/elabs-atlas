// Reference for deploying already-published Atlas images to your own
// installation (its Azure setup); Atlas's release never runs it (a release
// only builds, checks and publishes images; see docs/release-artifacts.md).
//
// Log Analytics workspace and the Container Apps environment (VNet-integrated
// when a subnet is given, otherwise on the Azure-managed network)
// (workload profiles, Consumption profile) that runs the app and the jobs,
// plus, for the convert service (DG-388), the dedicated profile `convert`.

@description('Azure region.')
param location string

@description('Resource name prefix.')
param namePrefix string

@description('Tags for every resource.')
param tags object

@minValue(30)
@maxValue(730)
@description('Log retention in days.')
param logRetentionDays int

@description('Subnet delegated to Microsoft.App/environments; empty for the Azure-managed network.')
param infrastructureSubnetId string

@description('Environment name. An environment cannot join a network after creation, so moving into one needs a new name.')
param environmentName string

@description('Workload profile type of the dedicated profile `convert` that runs the convert service, for example D8 (8 vCPU, 32 GiB per node); empty for none. Dedicated nodes are billed while they run.')
param convertProfileType string

@minValue(1)
@maxValue(10)
@description('Maximum nodes of the profile `convert` (one convert replica per node at the planned size).')
param convertProfileMaxCount int

resource logs 'Microsoft.OperationalInsights/workspaces@2025-02-01' = {
  name: 'log-${namePrefix}'
  location: location
  tags: tags
  properties: {
    sku: {
      name: 'PerGB2018'
    }
    retentionInDays: logRetentionDays
  }
}

resource environment 'Microsoft.App/managedEnvironments@2025-01-01' = {
  name: environmentName
  location: location
  tags: tags
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logs.properties.customerId
        sharedKey: logs.listKeys().primarySharedKey
      }
    }
    vnetConfiguration: empty(infrastructureSubnetId)
      ? null
      : {
          infrastructureSubnetId: infrastructureSubnetId
          // External: the app's ingress is reachable from the internet (employees
          // connect from anywhere); the jobs have no ingress.
          internal: false
        }
    workloadProfiles: concat(
      [
        {
          name: 'Consumption'
          workloadProfileType: 'Consumption'
        }
      ],
      empty(convertProfileType)
        ? []
        : [
            {
              name: 'convert'
              workloadProfileType: convertProfileType
              minimumCount: 1
              maximumCount: convertProfileMaxCount
            }
          ]
    )
    zoneRedundant: false
  }
}

output id string = environment.id
output defaultDomain string = environment.properties.defaultDomain
output logAnalyticsWorkspaceId string = logs.id
