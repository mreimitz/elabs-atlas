// Reference for deploying already-published Atlas images to your own
// installation (its Azure setup); Atlas's release never runs it (a release
// only builds, checks and publishes images; see docs/release-artifacts.md).
//
// Private endpoints for the PostgreSQL flexible server and the Key Vault in an
// existing virtual network (for example one an IT team provides), with the
// private DNS zones that make their usual host names resolve to the endpoint
// addresses inside that network. The server keeps its public-access mode (a
// server cannot switch to VNet integration after creation), so no data moves;
// turning its public access off is a separate setting in postgres.bicep.

@description('Azure region.')
param location string

@description('Tags for every resource.')
param tags object

@description('Subnet of the Key Vault endpoint.')
param vaultSubnetId string

@description('Subnet of the PostgreSQL endpoint.')
param postgresSubnetId string

@description('PostgreSQL flexible server resource ID.')
param postgresServerId string

@description('Key Vault resource ID.')
param vaultId string

// Both subnets are in the network the environment uses; the zones link to it.
var vnetId = split(postgresSubnetId, '/subnets/')[0]

var endpoints = [
  {
    key: 'postgres'
    zone: 'privatelink.postgres.database.azure.com'
    subnetId: postgresSubnetId
    targetId: postgresServerId
    groupId: 'postgresqlServer'
  }
  {
    key: 'vault'
    zone: 'privatelink.vaultcore.azure.net'
    subnetId: vaultSubnetId
    targetId: vaultId
    groupId: 'vault'
  }
]

resource zones 'Microsoft.Network/privateDnsZones@2024-06-01' = [
  for endpoint in endpoints: {
    name: endpoint.zone
    location: 'global'
    tags: tags
  }
]

resource zoneLinks 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2024-06-01' = [
  for (endpoint, i) in endpoints: {
    parent: zones[i]
    name: 'link-${last(split(vnetId, '/'))}'
    location: 'global'
    tags: tags
    properties: {
      registrationEnabled: false
      virtualNetwork: {
        id: vnetId
      }
    }
  }
]

resource privateEndpoints 'Microsoft.Network/privateEndpoints@2025-05-01' = [
  for endpoint in endpoints: {
    name: 'pe-${last(split(endpoint.targetId, '/'))}'
    location: location
    tags: tags
    properties: {
      subnet: {
        id: endpoint.subnetId
      }
      privateLinkServiceConnections: [
        {
          name: endpoint.key
          properties: {
            privateLinkServiceId: endpoint.targetId
            groupIds: [
              endpoint.groupId
            ]
          }
        }
      ]
    }
  }
]

// The zone group writes and maintains the endpoint's A record in its zone.
resource zoneGroups 'Microsoft.Network/privateEndpoints/privateDnsZoneGroups@2025-05-01' = [
  for (endpoint, i) in endpoints: {
    parent: privateEndpoints[i]
    name: 'default'
    properties: {
      privateDnsZoneConfigs: [
        {
          name: endpoint.key
          properties: {
            privateDnsZoneId: zones[i].id
          }
        }
      ]
    }
    dependsOn: [
      zoneLinks[i]
    ]
  }
]
