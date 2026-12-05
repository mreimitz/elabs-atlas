// Reference for deploying already-published Atlas images to your own
// installation (its Azure setup); Atlas's release never runs it (a release
// only builds, checks and publishes images; see docs/release-artifacts.md).
//
// The Container App `<app>-render` (DG-382): the private render service of
// DG-226 (services/render/), one warm headless Chromium that draws story
// slides, history and compare pictures and the story PDF for the web app.
//
// Internal ingress only: reachable from inside the Container Apps
// environment at https://<name>.internal.<environment domain>, never from the
// internet. The web app presents the shared bearer token
// (ATLAS_RENDER_SERVICE_TOKEN, a Key Vault secret both apps read); the
// service loads only pages of ATLAS_RENDER_ALLOWED_ORIGINS, the web app's
// public origin. One replica is always running, so the browser stays warm.
//
// Chromium runs without its own sandbox (security review finding F1, held at
// Medium only under these conditions): the service has its own identity
// (AcrPull and read access to its token secret only), receives no other
// secret or setting (only the token, the allowed origins and its port), has
// no public address, and the web app reaches it over HTTPS only.

@description('Azure region.')
param location string

@description('Container App name.')
param appName string

@description('Tags for every resource.')
param tags object

@description('Container Apps environment resource ID (the web app\'s).')
param environmentId string

@description('User-assigned managed identity of the render service (AcrPull; Key Vault Secrets User on the render token only).')
param identityId string

@description('Registry login server, for example crexample.azurecr.io.')
param registryServer string

@description('Render service image reference, preferably by digest.')
param image string

@description('vCPU per replica, as a decimal string (Consumption profile: 0.25 to 4).')
param cpu string

@description('Memory per replica (twice the vCPU in Gi on the Consumption profile), for example 2Gi.')
param memory string

@minValue(1)
@maxValue(10)
@description('Maximum replicas. One replica is always kept warm.')
param maxReplicas int

@description('Container Apps secrets (Key Vault references through identityId): exactly render-service-token, the shared bearer token.')
param secrets array

@description('ATLAS_RENDER_ALLOWED_ORIGINS: comma-separated origins a job may load, the web app\'s public origin.')
param allowedOrigins string

// The port the image listens on (services/render/Dockerfile: PORT=8090).
var port = 8090

resource render 'Microsoft.App/containerApps@2025-01-01' = {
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
      terminationGracePeriodSeconds: 30
      containers: [
        {
          name: 'atlas-render'
          image: image
          env: [
            { name: 'ATLAS_RENDER_SERVICE_TOKEN', secretRef: 'render-service-token' }
            { name: 'ATLAS_RENDER_ALLOWED_ORIGINS', value: allowedOrigins }
            { name: 'PORT', value: string(port) }
          ]
          resources: {
            cpu: json(cpu)
            memory: memory
          }
          // GET /healthz (no auth) answers 200 while the browser is up and
          // 503 while it is relaunching (services/render/service.mjs).
          probes: [
            {
              // A browser that stays down for a minute (longer than the
              // service's own relaunch back-off of at most 30 s) restarts
              // the container.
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
              // Chromium's first launch.
              type: 'Startup'
              httpGet: {
                path: '/healthz'
                port: port
                scheme: 'HTTP'
              }
              initialDelaySeconds: 2
              periodSeconds: 3
              timeoutSeconds: 3
              failureThreshold: 20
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
output fqdn string = render.properties.configuration.ingress.fqdn
