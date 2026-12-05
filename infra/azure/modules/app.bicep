// Reference for deploying already-published Atlas images to your own
// installation (its Azure setup); Atlas's release never runs it (a release
// only builds, checks and publishes images; see docs/release-artifacts.md).
//
// The Container App `atlas`: the managed server image behind external HTTPS
// ingress. Multiple revision mode, so a deployment (scripts/deploy) can start a new
// revision with no traffic, wait for its readiness and then switch traffic
// (scripts/deploy/rollout.sh).
//
// Re-running this module replaces the app's template and traffic with these
// parameters. Once the deploy scripts manage the app, run it only with
// the currently deployed image and release (docs/managed-deployment.md).

@description('Azure region.')
param location string

@description('Container App name.')
param appName string

@description('Tags for every resource.')
param tags object

@description('Container Apps environment resource ID.')
param environmentId string

@description('User-assigned managed identity of the app (AcrPull; Key Vault Secrets User on the app\'s own secrets only).')
param identityId string

@description('Registry login server, for example crexample.azurecr.io.')
param registryServer string

@description('Runtime image reference, preferably by digest.')
param image string

@description('vCPU per replica, as a decimal string (Consumption profile: 0.25 to 4).')
param cpu string

@description('Memory per replica (twice the vCPU in Gi on the Consumption profile), for example 2Gi.')
param memory string

@minValue(1)
@maxValue(10)
@description('Maximum replicas. 1 by default: the hosted MCP and people-search rate limits are per process.')
param maxReplicas int

@description('Container Apps secrets (Key Vault references through identityId).')
param secrets array

@description('Environment variables of the atlas container.')
param env array

resource app 'Microsoft.App/containerApps@2025-01-01' = {
  name: appName
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identityId}': {}
    }
  }
  properties: {
    environmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Multiple'
      maxInactiveRevisions: 10
      ingress: {
        external: true
        targetPort: 8080
        transport: 'http'
        allowInsecure: false
        traffic: [
          {
            latestRevision: true
            weight: 100
          }
        ]
      }
      registries: [
        {
          server: registryServer
          identity: identityId
        }
      ]
      secrets: secrets
    }
    template: {
      terminationGracePeriodSeconds: 30
      containers: [
        {
          name: 'atlas'
          image: image
          env: env
          resources: {
            cpu: json(cpu)
            memory: memory
          }
          probes: [
            {
              // Process liveness only; never depends on Entra or PostgreSQL.
              type: 'Liveness'
              httpGet: {
                path: '/health/live'
                port: 8080
                scheme: 'HTTP'
              }
              initialDelaySeconds: 5
              periodSeconds: 10
              timeoutSeconds: 5
              failureThreshold: 3
            }
            {
              // Process liveness, deliberately not /health/ready: that one
              // calls Entra and Graph, and with one replica an Entra or
              // Graph outage would take the whole site out of rotation and
              // defeat the decided read-only outage grace (G-REVOCATION).
              // The deploy scripts still switch traffic only after
              // /health/ready answers 200 on the new revision's own FQDN.
              type: 'Readiness'
              httpGet: {
                path: '/health/live'
                port: 8080
                scheme: 'HTTP'
              }
              initialDelaySeconds: 5
              periodSeconds: 10
              timeoutSeconds: 5
              failureThreshold: 3
              successThreshold: 1
            }
            {
              type: 'Startup'
              httpGet: {
                path: '/health/live'
                port: 8080
                scheme: 'HTTP'
              }
              initialDelaySeconds: 1
              periodSeconds: 3
              timeoutSeconds: 3
              failureThreshold: 10
            }
          ]
        }
      ]
      scale: {
        minReplicas: 1
        maxReplicas: maxReplicas
      }
    }
  }
}

output fqdn string = app.properties.configuration.ingress.fqdn
output latestRevisionName string = app.properties.latestRevisionName
