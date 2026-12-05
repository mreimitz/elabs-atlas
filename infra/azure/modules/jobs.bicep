// Reference for deploying already-published Atlas images to your own
// installation (its Azure setup); Atlas's release never runs it (a release
// only builds, checks and publishes images; see docs/release-artifacts.md).
//
// Container Apps jobs running the atlas-ops image (the Dockerfile's `ops`
// target): database grants and roles, migrations, the nightly backup and
// the one-time administrator bootstrap, and (restoreJob = true) the manual
// restore of a backup commit into the running database. None has ingress, none retries an
// execution on its own, and each runs one replica at a time. No job needs an
// argument override to start: each has fixed arguments, and only the
// administrator bootstrap and the restore receive their arguments with an
// execution template (scripts/deploy/start-admin-bootstrap.sh,
// scripts/deploy/start-restore.sh).
//
// Each job runs as its own user-assigned identity (the two database role jobs
// share one) and pulls and reads its Key Vault secrets through that identity
// only, which may read exactly those secrets (main.bicep, secretAccess).

@description('Azure region.')
param location string

@description('Tags for every resource.')
param tags object

@description('Container Apps environment resource ID.')
param environmentId string

@description('Resource IDs of the jobs\' user-assigned identities (AcrPull; Key Vault Secrets User on their own secrets only): dbRoles, migrate, admin, backup, restore.')
param identityIds {
  dbRoles: string
  migrate: string
  admin: string
  backup: string
  restore: string
}

@description('Deploy the manual restore job (DG-80). Its Key Vault secret, the backup repository\'s read-only deploy key, must exist first.')
param restoreJob bool

@description('Registry login server.')
param registryServer string

@description('atlas-ops image reference, preferably by digest.')
param image string

@description('Key Vault URI, ending in a slash.')
param keyVaultUri string

@description('Key Vault secret names (see main.bicep).')
param secretNames object

@description('Job names (contract with the deploy scripts and the operators).')
param jobNames object

@description('Application database name.')
param databaseName string

@description('Entra tenant ID (the backup is scoped to it).')
param tenantId string

@description('Cron expression (UTC) of the nightly backup.')
param backupSchedule string

@description('Optional Git branch of the backup repository. Empty: the backup script\'s default.')
param backupGitBranch string

@description('Identity configuration of the administrator bootstrap CLI (the same values as the app, without the client secret).')
param adminIdentityConfig object

func kvSecret(name string, secretName string, vaultUri string, identity string) object => {
  name: name
  keyVaultUrl: '${vaultUri}secrets/${secretName}'
  identity: identity
}

var manual = {
  parallelism: 1
  replicaCompletionCount: 1
}
var resources = {
  cpu: json('0.5')
  memory: '1Gi'
}

// Two manual jobs with the same image, identity, secrets and environment and
// one fixed phase each, so no start needs an argument override (the Azure
// CLI may read a value that starts with -- as one of its own options):
// atlas-db-roles applies the grants after every migration (the deploy
// scripts), atlas-db-roles-init creates or corrects the roles before the
// first migration and rotates passwords (docs/managed-deployment.md).
var dbRolesJobs = [
  {
    name: jobNames.dbRoles
    args: [
      '--phase=grants'
    ]
  }
  {
    name: jobNames.dbRolesInit
    args: [
      '--phase=roles'
    ]
  }
]

resource dbRoles 'Microsoft.App/jobs@2025-01-01' = [
  for job in dbRolesJobs: {
    name: job.name
    location: location
    tags: tags
    identity: {
      type: 'UserAssigned'
      userAssignedIdentities: {
        '${identityIds.dbRoles}': {}
      }
    }
    properties: {
      environmentId: environmentId
      workloadProfileName: 'Consumption'
      configuration: {
        triggerType: 'Manual'
        replicaTimeout: 600
        replicaRetryLimit: 0
        manualTriggerConfig: manual
        registries: [
          {
            server: registryServer
            identity: identityIds.dbRoles
          }
        ]
        secrets: [
          kvSecret('db-admin-url', secretNames.dbAdminUrl, keyVaultUri, identityIds.dbRoles)
          kvSecret('db-migrator-password', secretNames.dbMigratorPassword, keyVaultUri, identityIds.dbRoles)
          kvSecret('db-runtime-password', secretNames.dbRuntimePassword, keyVaultUri, identityIds.dbRoles)
          kvSecret('db-backup-password', secretNames.dbBackupPassword, keyVaultUri, identityIds.dbRoles)
        ]
      }
      template: {
        containers: [
          {
            name: job.name
            image: image
            command: [
              'node'
              'scripts/db-roles-managed.mjs'
            ]
            args: job.args
            env: [
              { name: 'ATLAS_DB_ADMIN_URL', secretRef: 'db-admin-url' }
              { name: 'ATLAS_DB_NAME', value: databaseName }
              { name: 'ATLAS_DB_MIGRATOR_PASSWORD', secretRef: 'db-migrator-password' }
              { name: 'ATLAS_DB_RUNTIME_PASSWORD', secretRef: 'db-runtime-password' }
              { name: 'ATLAS_DB_BACKUP_PASSWORD', secretRef: 'db-backup-password' }
            ]
            resources: resources
          }
        ]
      }
    }
  }
]

resource migrate 'Microsoft.App/jobs@2025-01-01' = {
  name: jobNames.migrate
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identityIds.migrate}': {}
    }
  }
  properties: {
    environmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      triggerType: 'Manual'
      // Each migration is one transaction; a stopped run leaves the schema
      // at the last committed migration and the next run continues.
      replicaTimeout: 1800
      replicaRetryLimit: 0
      manualTriggerConfig: manual
      registries: [
        {
          server: registryServer
          identity: identityIds.migrate
        }
      ]
      secrets: [
        kvSecret('migration-database-url', secretNames.migrationDatabaseUrl, keyVaultUri, identityIds.migrate)
      ]
    }
    template: {
      containers: [
        {
          name: jobNames.migrate
          image: image
          command: [
            'node'
            'scripts/migrate-managed.mjs'
          ]
          env: [
            { name: 'ATLAS_MIGRATION_DATABASE_URL', secretRef: 'migration-database-url' }
          ]
          resources: resources
        }
      ]
    }
  }
}

resource backup 'Microsoft.App/jobs@2025-01-01' = {
  name: jobNames.backup
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identityIds.backup}': {}
    }
  }
  properties: {
    environmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      triggerType: 'Schedule'
      // No retry: a retried replica could push to the backup repository
      // twice. A failed night is retried by the next night or by hand.
      replicaTimeout: 3600
      replicaRetryLimit: 0
      scheduleTriggerConfig: {
        cronExpression: backupSchedule
        parallelism: 1
        replicaCompletionCount: 1
      }
      registries: [
        {
          server: registryServer
          identity: identityIds.backup
        }
      ]
      secrets: [
        kvSecret('backup-database-url', secretNames.backupDatabaseUrl, keyVaultUri, identityIds.backup)
        kvSecret('backup-git-url', secretNames.backupGitUrl, keyVaultUri, identityIds.backup)
        kvSecret('backup-git-ssh-key', secretNames.backupGitSshKey, keyVaultUri, identityIds.backup)
      ]
    }
    template: {
      containers: [
        {
          name: jobNames.backup
          image: image
          command: [
            'node'
            'scripts/backup-nightly.mjs'
          ]
          env: concat(
            [
              { name: 'ATLAS_BACKUP_DATABASE_URL', secretRef: 'backup-database-url' }
              { name: 'ATLAS_BACKUP_TENANT_ID', value: tenantId }
              { name: 'ATLAS_BACKUP_GIT_URL', secretRef: 'backup-git-url' }
              { name: 'ATLAS_BACKUP_GIT_SSH_KEY', secretRef: 'backup-git-ssh-key' }
            ],
            empty(backupGitBranch) ? [] : [{ name: 'ATLAS_BACKUP_GIT_BRANCH', value: backupGitBranch }]
          )
          resources: resources
        }
      ]
    }
  }
}

// The operator's own session token (ATLAS_ADMIN_SESSION_TOKEN) and the CLI
// arguments are supplied in an execution template when an execution is
// started (scripts/deploy/start-admin-bootstrap.sh); nothing here grants a
// role. The database credential is the runtime's: the bootstrap runs the
// same administration services as the app. The identity settings reach the
// CLI as an environment value, not a mounted file, because an execution
// template carries a container's environment but not its volume mounts.
resource admin 'Microsoft.App/jobs@2025-01-01' = {
  name: jobNames.admin
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identityIds.admin}': {}
    }
  }
  properties: {
    environmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      triggerType: 'Manual'
      replicaTimeout: 600
      replicaRetryLimit: 0
      manualTriggerConfig: manual
      registries: [
        {
          server: registryServer
          identity: identityIds.admin
        }
      ]
      secrets: [
        kvSecret('database-url', secretNames.databaseUrl, keyVaultUri, identityIds.admin)
        kvSecret('entra-client-secret', secretNames.entraClientSecret, keyVaultUri, identityIds.admin)
      ]
    }
    template: {
      containers: [
        {
          name: jobNames.admin
          image: image
          command: [
            'node'
            'scripts/admin-managed.mjs'
          ]
          env: [
            { name: 'ATLAS_ADMIN_DATABASE_URL', secretRef: 'database-url' }
            { name: 'ATLAS_ADMIN_CLIENT_SECRET', secretRef: 'entra-client-secret' }
            // Not a secret: the public identity settings, without the client secret.
            { name: 'ATLAS_ADMIN_IDENTITY_CONFIG_JSON', value: string(adminIdentityConfig) }
          ]
          resources: resources
        }
      ]
    }
  }
}

// The restore (DG-80, owner decisions of 2026-11-24 and 2026-12-01): one
// backup commit restored into the running database, never overwriting a
// document (scripts/restore-managed.mjs). Manual only, never scheduled or
// triggered by an event. The operator's own session token (signed in within
// the last 15 minutes) and the CLI arguments arrive in an execution template
// (scripts/deploy/start-restore.sh). The repository is read with its own
// read-only deploy key, never the backup job's push key; a missing key
// refuses the run (scripts/restore-job.mjs). The database credential is the
// runtime's: the restore runs the same content services as the app.
resource restore 'Microsoft.App/jobs@2025-01-01' = if (restoreJob) {
  name: jobNames.restore
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identityIds.restore}': {}
    }
  }
  properties: {
    environmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      triggerType: 'Manual'
      replicaTimeout: 3600
      replicaRetryLimit: 0
      manualTriggerConfig: manual
      registries: [
        {
          server: registryServer
          identity: identityIds.restore
        }
      ]
      secrets: [
        kvSecret('database-url', secretNames.databaseUrl, keyVaultUri, identityIds.restore)
        kvSecret('entra-client-secret', secretNames.entraClientSecret, keyVaultUri, identityIds.restore)
        kvSecret('backup-git-url', secretNames.backupGitUrl, keyVaultUri, identityIds.restore)
        kvSecret('backup-git-read-key', secretNames.backupGitReadKey, keyVaultUri, identityIds.restore)
      ]
    }
    template: {
      containers: [
        {
          name: jobNames.restore
          image: image
          command: [
            'node'
            'scripts/restore-job.mjs'
          ]
          env: [
            { name: 'ATLAS_RESTORE_DATABASE_URL', secretRef: 'database-url' }
            { name: 'ATLAS_RESTORE_CLIENT_SECRET', secretRef: 'entra-client-secret' }
            { name: 'ATLAS_RESTORE_GIT_URL', secretRef: 'backup-git-url' }
            { name: 'ATLAS_RESTORE_GIT_SSH_KEY', secretRef: 'backup-git-read-key' }
            // Not a secret: the public identity settings, without the client secret.
            { name: 'ATLAS_RESTORE_IDENTITY_CONFIG_JSON', value: string(adminIdentityConfig) }
          ]
          resources: resources
        }
      ]
    }
  }
}

output names array = concat(
  [
    dbRoles[0].name
    dbRoles[1].name
    migrate.name
    backup.name
    admin.name
  ],
  restoreJob ? [jobNames.restore] : []
)
