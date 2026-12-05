// Reference for deploying already-published Atlas images to your own
// installation (its Azure setup); Atlas's release never runs it (a release
// only builds, checks and publishes images; see docs/release-artifacts.md).
//
// Virtual network for the Container Apps environment and the private
// PostgreSQL flexible server, plus the private DNS zone the server resolves in.

@description('Azure region.')
param location string

@description('Resource name prefix.')
param namePrefix string

@description('Tags for every resource.')
param tags object

@description('Address space of the virtual network.')
param vnetAddressPrefix string

@description('Subnet of the Container Apps environment (workload profiles: /27 or larger), delegated to Microsoft.App/environments.')
param appsSubnetPrefix string

@description('Subnet of the PostgreSQL flexible server, delegated to Microsoft.DBforPostgreSQL/flexibleServers.')
param postgresSubnetPrefix string

resource vnet 'Microsoft.Network/virtualNetworks@2025-01-01' = {
  name: 'vnet-${namePrefix}'
  location: location
  tags: tags
  properties: {
    addressSpace: {
      addressPrefixes: [
        vnetAddressPrefix
      ]
    }
    subnets: [
      {
        name: 'snet-apps'
        properties: {
          addressPrefix: appsSubnetPrefix
          delegations: [
            {
              name: 'container-apps'
              properties: {
                serviceName: 'Microsoft.App/environments'
              }
            }
          ]
        }
      }
      {
        name: 'snet-postgres'
        properties: {
          addressPrefix: postgresSubnetPrefix
          delegations: [
            {
              name: 'postgres-flexible'
              properties: {
                serviceName: 'Microsoft.DBforPostgreSQL/flexibleServers'
              }
            }
          ]
        }
      }
    ]
  }
}

// A private access (VNet-integrated) flexible server needs a private DNS
// zone whose name ends in .postgres.database.azure.com, linked to the VNet.
resource postgresDns 'Microsoft.Network/privateDnsZones@2024-06-01' = {
  name: '${namePrefix}.private.postgres.database.azure.com'
  location: 'global'
  tags: tags
}

resource postgresDnsLink 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2024-06-01' = {
  parent: postgresDns
  name: 'link-${vnet.name}'
  location: 'global'
  tags: tags
  properties: {
    registrationEnabled: false
    virtualNetwork: {
      id: vnet.id
    }
  }
}

output appsSubnetId string = resourceId('Microsoft.Network/virtualNetworks/subnets', vnet.name, 'snet-apps')
output postgresSubnetId string = resourceId('Microsoft.Network/virtualNetworks/subnets', vnet.name, 'snet-postgres')
output postgresDnsZoneId string = postgresDns.id
// The link must exist before the server is created; expose it for dependsOn.
output postgresDnsLinkId string = postgresDnsLink.id
