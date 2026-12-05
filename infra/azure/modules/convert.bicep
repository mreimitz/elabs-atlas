// Reference for deploying already-published Atlas images to your own
// installation (its Azure setup); Atlas's release never runs it (a release
// only builds, checks and publishes images; see docs/release-artifacts.md).
//
// The Container App `<app>-convert` (DG-388): the private convert service
// (services/convert/), Docling on CPU, that turns one uploaded PDF, Word,
// PowerPoint or Excel file into Markdown, pictures and an import report for
// the web app (docs/convert-protocol.md).
//
// Internal ingress only: reachable from inside the Container Apps
// environment at https://<name>.internal.<environment domain>, never from the
// internet. The web app presents the shared bearer token
// (ATLAS_CONVERT_SERVICE_TOKEN, a Key Vault secret both apps read). The
// service has its own identity (AcrPull and read access to its token secret
// only), receives no other secret or setting (only the token, its job count
// and its port) and needs no egress: the image carries its models and runs
// with the Hugging Face hub switched off. One replica is always running, so
// the models stay loaded.
//
// It runs on the dedicated workload profile `convert` (modules/environment.bicep),
// because the Consumption profile stops at 4 vCPU. The planned size of
// 8 vCPU and 16 GiB is not yet measured (the measurement is part of DG-123,
// pilot acceptance).

@description('Azure region.')
param location string

@description('Container App name.')
param appName string

@description('Tags for every resource.')
param tags object

@description('Container Apps environment resource ID (the web app\'s).')
param environmentId string

@description('Workload profile of the environment the service runs on (the dedicated profile `convert`).')
param workloadProfileName string

@description('User-assigned managed identity of the convert service (AcrPull; Key Vault Secrets User on the convert token only).')
param identityId string

@description('Registry login server, for example crexample.azurecr.io.')
param registryServer string

@description('Convert service image reference, preferably by digest.')
param image string

@description('vCPU per replica, as a decimal string (it must fit the workload profile\'s node).')
param cpu string

@description('Memory per replica, for example 16Gi.')
param memory string

@minValue(1)
@maxValue(16)
@description('ATLAS_CONVERT_MAX_JOBS: conversions one replica runs at once (each holds its own Docling engine); more answer 429 busy.')
param jobs int

@minValue(1)
@maxValue(10)
@description('Maximum replicas. One replica is always kept warm.')
param maxReplicas int

@description('Container Apps secrets (Key Vault references through identityId): exactly convert-service-token, the shared bearer token.')
param secrets array

// The port the image listens on (services/convert/Dockerfile: PORT=8091).
var port = 8091

resource convert 'Microsoft.App/containerApps@2025-01-01' = {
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
    workloadProfileName: workloadProfileName
    configuration: {
      // Stateless: a new image replaces the running revision.
      activeRevisionsMode: 'Single'
      ingress: {
        // Internal only: no public address; the web app reaches it inside
        // the environment.
        external: false
        targetPort: port
        transport: 'http'
        allowInsecure: false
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
      // A running conversion is allowed to finish (the web app's deadline is
      // 120 s by default).
      terminationGracePeriodSeconds: 120
      containers: [
        {
          name: 'atlas-convert'
          image: image
          env: [
            { name: 'ATLAS_CONVERT_SERVICE_TOKEN', secretRef: 'convert-service-token' }
            { name: 'ATLAS_CONVERT_MAX_JOBS', value: string(jobs) }
            { name: 'PORT', value: string(port) }
          ]
          resources: {
            cpu: json(cpu)
            memory: memory
          }
          // GET /healthz (no auth) answers 200 once every engine has loaded
          // its models and 503 before, or for good when loading failed
          // (services/convert/service.py).
          probes: [
            {
              // An engine that never loads restarts the container.
              type: 'Liveness'
              httpGet: {
                path: '/healthz'
                port: port
                scheme: 'HTTP'
              }
              initialDelaySeconds: 10
              periodSeconds: 10
              timeoutSeconds: 5
              failureThreshold: 6
            }
            {
              type: 'Readiness'
              httpGet: {
                path: '/healthz'
                port: port
                scheme: 'HTTP'
              }
              initialDelaySeconds: 5
              periodSeconds: 10
              timeoutSeconds: 5
              failureThreshold: 3
              successThreshold: 1
            }
            {
              // The models' first load (about 8 s on a laptop; slower on a
              // cold node).
              type: 'Startup'
              httpGet: {
                path: '/healthz'
                port: port
                scheme: 'HTTP'
              }
              initialDelaySeconds: 5
              periodSeconds: 5
              timeoutSeconds: 3
              failureThreshold: 36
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

// <name>.internal.<environment domain> for internal ingress.
output fqdn string = convert.properties.configuration.ingress.fqdn
