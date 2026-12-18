// Reference for deploying already-published Atlas images to your own
// installation (its Azure setup); Atlas's release never runs it (a release
// only builds, checks and publishes images; see docs/release-artifacts.md).
//
// DG-81 alerts: one email-only action group, log alerts on the lines the app
// and the jobs already write, PostgreSQL diagnostics and a storage alert, and,
// only with an amount, a resource-group budget. main.bicep deploys this module
// only when alert recipients are set, so nothing is created or billed before.
// Every log alert reads the Log Analytics tables the environment writes with
// the destination 'log-analytics' (environment.bicep): ContainerAppConsoleLogs_CL
// and ContainerAppSystemLogs_CL, message column Log_s. Contract and runbooks:
// docs/managed-deployment.md, "Monitoring and alerts".

@description('Azure region of the log alerts.')
param location string

@description('Resource name prefix.')
param namePrefix string

@description('Tags for every resource.')
param tags object

@minLength(1)
@description('Email addresses that receive every alert (and the budget notices).')
param alertEmails string[]

@description('Resource ID of the Log Analytics workspace the environment writes to.')
param logAnalyticsWorkspaceId string

@description('Name of the PostgreSQL flexible server.')
param postgresServerName string

@description('Name of the Container App that serves Atlas.')
param appName string

@minValue(1)
@description('5xx answers (request-failed lines) within 15 minutes that raise the server-error alert.')
param serverErrorThreshold int

@minValue(1)
@description('Refused sign-ins (login-refused lines) within 15 minutes that raise the sign-in alert.')
param loginRefusedThreshold int

@minValue(1)
@description('Session directory checks with no usable directory answer (directory-check lines with outcome unavailable) within 15 minutes that raise the directory alert.')
param directoryUnavailableThreshold int

@minValue(1)
@maxValue(99)
@description('Database storage percentage that raises the storage alert.')
param postgresStoragePercent int

@minValue(0)
@description('Monthly budget of the resource group in its billing currency; 0 deploys no budget.')
param budgetAmount int

@description('First day of the budget\'s first month (yyyy-MM-01). Keep it unchanged on later deployments.')
param budgetStartDate string

// The JSON lines the code writes (scripts/tests/deploy-infra.test.mjs checks
// that each one is still written).
var jobFailedLines = [
  '"backup":"failed"' // scripts/backup-nightly.mjs
  '"migration":"failed"' // scripts/migrate-managed.mjs
  '"dbRoles":"failed"' // scripts/db-roles-managed.mjs
]
var backupDoneLines = [
  '"backup":"pushed"'
  '"backup":"unchanged"'
]
// The restore test itself (scripts/restore-test.mjs) and the app's daily line
// on how the tests stand (server/managed/restore-test-status.mjs).
var restoreTestLines = [
  '"restoreTest":"failed"'
  '"restoreTest":"overdue"'
]
func kqlAny(lines string[]) string => join(map(lines, line => 'Log_s contains \'${line}\''), ' or ')

resource actionGroup 'Microsoft.Insights/actionGroups@2023-01-01' = {
  name: 'ag-${namePrefix}-alerts'
  location: 'global'
  tags: tags
  properties: {
    groupShortName: take('${namePrefix}alerts', 12)
    enabled: true
    // Email receivers only (scripts/tests/deploy-infra.test.mjs checks it).
    emailReceivers: [
      for (email, i) in alertEmails: {
        name: 'email-${i}'
        emailAddress: email
        useCommonAlertSchema: true
      }
    ]
  }
}

// One log alert per row: what it reads, how often, and when it fires.
var logAlerts = [
  {
    key: 'job-failed'
    severity: 1
    description: 'A backup, migration or database-role job wrote its failure line. Runbook: docs/managed-runbooks.md, 9a.'
    query: 'ContainerAppConsoleLogs_CL | where ${kqlAny(jobFailedLines)} | project TimeGenerated, ContainerJobName_s, Log_s'
    frequency: 'PT15M'
    window: 'PT15M'
    operator: 'GreaterThan'
    threshold: 0
  }
  {
    key: 'backup-stale'
    severity: 1
    description: 'No nightly git backup wrote pushed or unchanged in the last 26 hours. Runbook: docs/managed-runbooks.md, 9b.'
    query: 'ContainerAppConsoleLogs_CL | where TimeGenerated > ago(26h) | where ${kqlAny(backupDoneLines)}'
    frequency: 'PT1H'
    window: 'P2D'
    operator: 'LessThan'
    threshold: 1
  }
  {
    // The daily line repeats while a test stays failed or overdue, so the
    // alert stays up until a test passed.
    key: 'restore-test'
    severity: 1
    description: 'A restore test failed, or none has passed within the set number of days. Runbook: docs/managed-runbooks.md, 9h.'
    query: 'ContainerAppConsoleLogs_CL | where TimeGenerated > ago(26h) | where ${kqlAny(restoreTestLines)}'
    frequency: 'PT1H'
    window: 'P2D'
    operator: 'GreaterThan'
    threshold: 0
  }
  {
    key: 'server-errors'
    severity: 2
    description: 'The app answered ${serverErrorThreshold} or more requests with 5xx (request-failed) within 15 minutes. Runbook: docs/managed-runbooks.md, 9c.'
    query: 'ContainerAppConsoleLogs_CL | where ContainerAppName_s == \'${appName}\' | where Log_s contains \'"event":"request-failed"\''
    frequency: 'PT5M'
    window: 'PT15M'
    operator: 'GreaterThanOrEqual'
    threshold: serverErrorThreshold
  }
  {
    key: 'login-refused'
    severity: 2
    description: '${loginRefusedThreshold} or more sign-ins were refused (login-refused) within 15 minutes. Runbook: docs/managed-runbooks.md, 9d.'
    query: 'ContainerAppConsoleLogs_CL | where ContainerAppName_s == \'${appName}\' | where Log_s contains \'"event":"login-refused"\''
    frequency: 'PT5M'
    window: 'PT15M'
    operator: 'GreaterThanOrEqual'
    threshold: loginRefusedThreshold
  }
  {
    // server/managed/identity.mjs (logCheck): a session's eligibility check got
    // no usable answer (Entra or Graph failed, or gave only a basic profile).
    // 'lost' outcomes are revocations, not faults.
    key: 'directory-unavailable'
    severity: 2
    description: '${directoryUnavailableThreshold} or more session directory checks got no usable answer from the directory (directory-check, outcome unavailable) within 15 minutes. Runbook: docs/managed-runbooks.md, 9g.'
    query: 'ContainerAppConsoleLogs_CL | where ContainerAppName_s == \'${appName}\' | where Log_s contains \'"event":"directory-check"\' and Log_s contains \'"outcome":"unavailable"\''
    frequency: 'PT5M'
    window: 'PT15M'
    operator: 'GreaterThanOrEqual'
    threshold: directoryUnavailableThreshold
  }
  {
    key: 'probe-failed'
    severity: 2
    description: 'The platform reported a failed health probe of the app (system log). Runbook: docs/managed-runbooks.md, 9e.'
    query: 'ContainerAppSystemLogs_CL | where ContainerAppName_s == \'${appName}\' | where Log_s contains \'probe\' and (Log_s contains \'failed\' or Log_s contains \'unhealthy\')'
    frequency: 'PT5M'
    window: 'PT15M'
    operator: 'GreaterThan'
    threshold: 0
  }
]

resource logAlertRules 'Microsoft.Insights/scheduledQueryRules@2026-03-01' = [
  for alert in logAlerts: {
    name: 'alert-${namePrefix}-${alert.key}'
    location: location
    tags: tags
    kind: 'LogAlert'
    properties: {
      displayName: 'Atlas: ${alert.key}'
      description: alert.description
      severity: alert.severity
      enabled: true
      scopes: [
        logAnalyticsWorkspaceId
      ]
      evaluationFrequency: alert.frequency
      windowSize: alert.window
      // The custom tables appear with the first line written, so a new
      // workspace may not have them yet when the rules are created.
      skipQueryValidation: true
      criteria: {
        allOf: [
          {
            query: alert.query
            timeAggregation: 'Count'
            operator: alert.operator
            threshold: alert.threshold
            failingPeriods: {
              numberOfEvaluationPeriods: 1
              minFailingPeriodsToAlert: 1
            }
          }
        ]
      }
      autoMitigate: true
      actions: {
        actionGroups: [
          actionGroup.id
        ]
      }
    }
  }
]

// The operations dashboard (DG-81 slice 4): one workbook on the workspace
// with the queries of docs/managed-deployment.md ("Queries for the logs"),
// copied verbatim with the app's name in place of 'atlas'
// (scripts/tests/deploy-infra.test.mjs keeps the two equal). A shared
// workbook is free; it is deployed with the rest of this module.
var workbookQueries = [
  {
    name: 'requests'
    title: 'Requests, writes, conflicts and errors per 15 minutes'
    hours: 24
    query: replace('''ContainerAppConsoleLogs_CL
| where ContainerAppName_s == 'atlas' and Log_s contains '"event":"request-complete"'
| extend r = parse_json(Log_s)
| extend status = toint(r.status), method = tostring(r.method)
| summarize requests = count(),
            writes = countif(method in ('POST', 'PUT', 'PATCH', 'DELETE')),
            conflicts = countif(status in (409, 412)),
            errors = countif(status >= 500),
            p95ms = percentile(toint(r.durationMs), 95)
  by bin(TimeGenerated, 15m)
| order by TimeGenerated desc''', 'ContainerAppName_s == \'atlas\'', 'ContainerAppName_s == \'${appName}\'')
  }
  {
    name: 'request-failed'
    title: 'The routes behind the 5xx answers (request-failed)'
    hours: 24
    query: replace('''ContainerAppConsoleLogs_CL
| where ContainerAppName_s == 'atlas' and Log_s contains '"event":"request-failed"'
| extend r = parse_json(Log_s)
| project TimeGenerated, requestId = tostring(r.requestId), route = tostring(r.route), status = toint(r.status), code = tostring(r.code), Log_s
| order by TimeGenerated desc''', 'ContainerAppName_s == \'atlas\'', 'ContainerAppName_s == \'${appName}\'')
  }
  {
    name: 'backup'
    title: 'The last nightly backups'
    hours: 72
    query: replace('''ContainerAppConsoleLogs_CL
| where Log_s contains '"backup":'
| project TimeGenerated, Log_s
| order by TimeGenerated desc
| take 5''', 'ContainerAppName_s == \'atlas\'', 'ContainerAppName_s == \'${appName}\'')
  }
  {
    name: 'versions'
    title: 'The version each replica started with (server-started)'
    hours: 168
    query: replace('''ContainerAppConsoleLogs_CL
| where ContainerAppName_s == 'atlas' and Log_s contains '"event":"server-started"'
| extend r = parse_json(Log_s)
| project TimeGenerated, RevisionName_s, releaseVersion = tostring(r.releaseVersion), releaseCommit = tostring(r.releaseCommit)
| order by TimeGenerated desc''', 'ContainerAppName_s == \'atlas\'', 'ContainerAppName_s == \'${appName}\'')
  }
  {
    name: 'db-telemetry'
    title: 'Database size and its growing tables, once a day (db-telemetry)'
    hours: 720
    query: replace('''ContainerAppConsoleLogs_CL
| where ContainerAppName_s == 'atlas' and Log_s contains '"event":"db-telemetry"'
| extend r = parse_json(Log_s)
| project TimeGenerated,
          databaseMB = tolong(r.databaseBytes) / 1048576,
          revisionMB = tolong(r.revisionBytes) / 1048576, revisionRows = tolong(r.revisionRows),
          uploadMB = tolong(r.uploadBytes) / 1048576, uploadRows = tolong(r.uploadRows),
          auditMB = tolong(r.auditBytes) / 1048576, auditRows = tolong(r.auditRows),
          outboxMB = tolong(r.outboxBytes) / 1048576, outboxRows = tolong(r.outboxRows)
| order by TimeGenerated desc''', 'ContainerAppName_s == \'atlas\'', 'ContainerAppName_s == \'${appName}\'')
  }
]

var workbookContent = {
  version: 'Notebook/1.0'
  items: concat(
    [
      {
        type: 1
        name: 'intro'
        content: {
          json: '## Atlas operations\n\nThe queries of docs/managed-deployment.md ("Queries for the logs"). The alerts and what to do when one fires: docs/managed-runbooks.md, section 9.'
        }
      }
    ],
    map(workbookQueries, panel => {
      type: 3
      name: panel.name
      content: {
        version: 'KqlItem/1.0'
        title: panel.title
        query: panel.query
        size: 0
        timeContext: {
          durationMs: panel.hours * 3600000
        }
        queryType: 0
        resourceType: 'microsoft.operationalinsights/workspaces'
        visualization: 'table'
      }
    })
  )
  fallbackResourceIds: [
    logAnalyticsWorkspaceId
  ]
  '$schema': 'https://github.com/Microsoft/Application-Insights-Workbooks/blob/master/schema/workbook.json'
}

resource workbook 'Microsoft.Insights/workbooks@2023-06-01' = {
  name: guid(resourceGroup().id, namePrefix, 'atlas-operations-workbook')
  location: location
  tags: tags
  kind: 'shared'
  properties: {
    displayName: 'Atlas operations (${namePrefix})'
    category: 'workbook'
    sourceId: logAnalyticsWorkspaceId
    serializedData: string(workbookContent)
  }
}

resource postgres 'Microsoft.DBforPostgreSQL/flexibleServers@2025-08-01' existing = {
  name: postgresServerName
}

// The server's own logs and metrics in the same workspace, for diagnosis.
// The linter's only accepted version (2016-09-01) is the tenant-level
// setting, not a resource's; 2021-05-01-preview is the current resource one.
#disable-next-line use-recent-api-versions
resource postgresDiagnostics 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'diag-${namePrefix}-postgres'
  scope: postgres
  properties: {
    workspaceId: logAnalyticsWorkspaceId
    logs: [
      {
        category: 'PostgreSQLLogs'
        enabled: true
      }
    ]
    metrics: [
      {
        category: 'AllMetrics'
        enabled: true
      }
    ]
  }
}

resource postgresStorageAlert 'Microsoft.Insights/metricAlerts@2026-01-01' = {
  name: 'alert-${namePrefix}-postgres-storage'
  location: 'global'
  tags: tags
  properties: {
    description: 'Database storage is above ${postgresStoragePercent} percent. Runbook: docs/managed-runbooks.md, 9f.'
    severity: 2
    enabled: true
    scopes: [
      postgres.id
    ]
    evaluationFrequency: 'PT15M'
    windowSize: 'PT1H'
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
      allOf: [
        {
          criterionType: 'StaticThresholdCriterion'
          name: 'storage-percent'
          metricNamespace: 'Microsoft.DBforPostgreSQL/flexibleServers'
          metricName: 'storage_percent'
          operator: 'GreaterThan'
          threshold: postgresStoragePercent
          timeAggregation: 'Average'
        }
      ]
    }
    autoMitigate: true
    actions: [
      {
        actionGroupId: actionGroup.id
      }
    ]
  }
}

// A monthly budget of this resource group: notices at 80 % actual and 100 %
// forecast spend, to the same recipients. Only with an amount and a start.
resource budget 'Microsoft.Consumption/budgets@2026-06-01' = if (budgetAmount > 0 && !empty(budgetStartDate)) {
  name: 'budget-${namePrefix}'
  properties: {
    category: 'Cost'
    amount: budgetAmount
    timeGrain: 'Monthly'
    timePeriod: {
      startDate: budgetStartDate
    }
    notifications: {
      actual80: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 80
        thresholdType: 'Actual'
        contactEmails: alertEmails
      }
      forecast100: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 100
        thresholdType: 'Forecasted'
        contactEmails: alertEmails
      }
    }
  }
}

output actionGroupId string = actionGroup.id
output logAlertNames string[] = [for (alert, i) in logAlerts: logAlertRules[i].name]
output workbookName string = workbook.name
output budgetDeployed bool = budgetAmount > 0 && !empty(budgetStartDate)
