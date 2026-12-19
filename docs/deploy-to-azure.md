# Deploy your own copy of Atlas on Azure (reference)

A step-by-step guide to run the hosted (managed) Atlas on your own Azure subscription from the published release images, and to start the nightly backup to a separate private GitHub repository. It is the reference for an operator: the person or organization that runs an installation and decides when a new release goes live. Atlas's own release publishes images and never deploys anything to your subscription; you copy the images you choose into your registry and deploy them with the steps below or with the reference kit in `edition-template/deploy/azure`.

> **Status.** This guide was written on 2026-10-05, before any of it had run on Azure, and has been revised since. It has not been followed end to end on a new resource group since the release stopped deploying (owner decision 2026-12-05). Commands marked _(unverified)_ are still unverified. If a step fails, stop and keep the error message; nothing in this guide deletes data.
>
> The shell variables in Steps 1–9 (`RG=rg-atlas-prod`, `$ACR`, and the rest) are placeholders for a new setup. Use the names of your own installation.

The exact reference for every resource, setting, secret, database permission and deployment step is [managed-deployment.md](managed-deployment.md). This guide tells you what to do, in order.

## What you will end up with

```text
Published release (images, manifest)           Azure resource group
  atlas, atlas-ops, atlas-render, atlas-convert
        │  you copy them by digest
        ▼
                                  ──► Container Registry (your copies of the four images)
                                    │
                                    └──────────► Container Apps environment (private network)
                                                   ├─ atlas            the app, https://atlas.<domain>
                                                   ├─ atlas-render     render service, no public address
                                                   ├─ atlas-convert    convert service (optional), no public address
                                                   ├─ atlas-migrate    database updates
                                                   ├─ atlas-db-roles*  database accounts and permissions
                                                   ├─ atlas-admin      first administrator (once)
                                                   └─ atlas-backup     nightly ──► GitHub: private backup repo
                                                 PostgreSQL 16 (private, automatic backups)
                                                 Key Vault (all secrets; each part reads only its own)
                                                 Log Analytics (logs)
Entra ID: sign-in app "Atlas", eligibility group, readiness probe user, optional deployment identity
```

Nothing in this picture updates itself. A new release reaches the installation only when you deploy it ([Deploying a new release](#deploying-a-new-release)).

- **Sign-in:** employees sign in with their organization (Entra) account. Members of the eligibility group get in, and so does any colleague an Atlas administrator invites. Guests, disabled accounts and other tenants never do.
- **Updates:** you choose a published release, copy its images by digest into your registry and deploy it ([Deploying a new release](#deploying-a-new-release)). The new version gets traffic only after it reports ready. Publishing a GitHub release or an image never changes your installation.
- **Backup:** every night at 02:00 UTC, the current version of every diagram (including Personal areas and private drafts) is committed to your private backup repository. PostgreSQL's own automatic backups (35 days) cover full disaster recovery.

## Before you start

**People and rights you need**

| What                                                                   | Why                                                                                                 |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Owner on the target Azure subscription or resource group               | The template creates resources and assigns roles to managed identities.                             |
| An Entra administrator who can grant admin consent for Microsoft Graph | Only if you choose `application` directory access (see Step 4); the default needs no admin consent. |
| Read access to the published release                                   | Its release manifest and images (public registry or the registry your edition pulls from).          |
| A GitHub account that can create a private repository                  | The backup repository.                                                                              |
| The approvals the platform plan asks for                               | Region, budget and tiers (gate G-AZURE), Entra permissions (G-IDENTITY), named operator (G-OPS).    |

**Tools on your machine**

- Azure CLI 2.60 or newer with the Container Apps extension: `az extension add --name containerapp --upgrade`
- `jq`, `openssl`, `ssh-keygen`, `git`, and optionally the GitHub CLI `gh`
- A clone of this repository, or of your edition's repository (the commands below run from its root)

**Shell variables used throughout.** Open one terminal and keep it for the whole setup. Commands that set secrets put values on the command line; to keep them out of your shell history, run `set +o history` (bash) or `setopt HIST_IGNORE_SPACE` and prefix those lines with a space (zsh).

```sh
export SUB="<subscription id>"
export LOCATION="westeurope"          # your approved region
export RG="rg-atlas-prod"
export BACKUP_REPO="<owner>/atlas-backup"
mkdir -p ~/atlas-azure && chmod 700 ~/atlas-azure
az login
az account set --subscription "$SUB"
```

## Step 1 — Prepare the subscription

```sh
for p in Microsoft.App Microsoft.ContainerRegistry Microsoft.DBforPostgreSQL Microsoft.KeyVault \
         Microsoft.ManagedIdentity Microsoft.Network Microsoft.OperationalInsights; do
  az provider register --namespace "$p"
done
az group create --name "$RG" --location "$LOCATION"
```

## Step 2 — Create the deployment identity (optional)

Skip this step if you deploy as yourself from your own machine. If your own CI system deploys, give it an identity that may only push images and update the app in this resource group. Federation (OpenID Connect) lets the CI system sign in without a stored password; use the issuer and subject of your CI system.

```sh
DEPLOY_APP_ID=$(az ad app create --display-name "atlas-deploy" --query appId -o tsv)
DEPLOY_SP_ID=$(az ad sp create --id "$DEPLOY_APP_ID" --query id -o tsv)
# az ad app federated-credential create --id "$DEPLOY_APP_ID" --parameters <issuer, subject and audience of your CI system>
ME_ID=$(az ad signed-in-user show --query id -o tsv)
```

`DEPLOY_SP_ID` gets AcrPush on the registry and the custom deploy roles, each on only the resources a deployment touches, in Step 3 ([The deploy role](managed-deployment.md#the-deploy-role)); creating those roles takes Owner or User Access Administrator on the resource group; `ME_ID` gets permission to write Key Vault secrets. Without this step, leave `deploymentPrincipalId` empty.

## Step 3 — Create the foundation (network, database server, registry, Key Vault)

```sh
cp infra/azure/main.parameters.example.json ~/atlas-azure/main.parameters.json
```

Edit `~/atlas-azure/main.parameters.json` (keep it outside the repository; it holds internal IDs):

- `deployWorkloads`: `false`
- `deploymentPrincipalId`: the value of `$DEPLOY_SP_ID` (empty if you skipped Step 2)
- `keyVaultOfficerPrincipalId`: the value of `$ME_ID`
- Sizes (`postgresSkuName`, `appCpu`, …) if your approval says otherwise. Leave the identity values for Step 7.
- `privateNetwork`: `false` only if a policy forbids creating virtual networks (for example "DenyVnetCreation"). The environment then runs on the Azure-managed network, and the database gets a public endpoint that accepts only Azure services, over TLS with password authentication. Private endpoints can be added later without moving data (see the next point).
- A network your IT team provides instead: set `privateNetwork` to `false`, `existingAppsSubnetId` to a subnet delegated to `Microsoft.App/environments` (a `/27` or larger), `privateEndpointSubnetId` to a subnet for the Key Vault's private endpoint and, if the database endpoint goes elsewhere, `postgresEndpointSubnetId`. The database and the Key Vault then accept connections only through their private endpoints in that network. An existing deployment moves with [Moving into a network your IT team provides](#moving-into-a-network-your-it-team-provides).

```sh
PG_ADMIN_PASSWORD=$(openssl rand -base64 48 | tr '+/' '-_' | tr -d '=\n')
az deployment group create --resource-group "$RG" --name atlas \
  --template-file infra/azure/main.bicep \
  --parameters @"$HOME/atlas-azure/main.parameters.json" \
  --parameters postgresAdminPassword="$PG_ADMIN_PASSWORD"

OUT=$(az deployment group show -g "$RG" -n atlas --query properties.outputs -o json)
KV=$(jq -r .keyVaultName.value <<<"$OUT")
ACR=$(jq -r .registryName.value <<<"$OUT")
PG_FQDN=$(jq -r .postgresServerFqdn.value <<<"$OUT")
ORIGIN="https://atlas.$(jq -r .environmentDefaultDomain.value <<<"$OUT")"
echo "Atlas will live at $ORIGIN"
```

This can take 15 minutes or more. The database server has no public address; only the app and the jobs reach it. Role assignments can take a few minutes to apply; if a later Key Vault command says "Forbidden", wait and retry.

**Pass the same administrator password on every later template run** (a different value resets it). Step 5 stores it in Key Vault so you can always get it back.

## Step 4 — Set up sign-in in Entra

**4a. The app registration.**

```sh
SIGNIN_APP_ID=$(az ad app create --display-name "Atlas" --sign-in-audience AzureADMyOrg \
  --web-redirect-uris "$ORIGIN/api/auth/callback" --query appId -o tsv)
az ad sp create --id "$SIGNIN_APP_ID" >/dev/null
GRAPH=00000003-0000-0000-c000-000000000000
role() { az ad sp show --id "$GRAPH" --query "appRoles[?value=='$1'].id" -o tsv; }
# Delegated permissions (type Scope): User.Read, User.ReadBasic.All, offline_access, Mail.Send
scope() { az ad sp show --id "$GRAPH" --query "oauth2PermissionScopes[?value=='$1'].id" -o tsv; }
az ad app permission add --id "$SIGNIN_APP_ID" --api "$GRAPH" \
  --api-permissions "$(scope User.Read)=Scope" "$(scope User.ReadBasic.All)=Scope" "$(scope offline_access)=Scope" \
    "$(scope Mail.Send)=Scope"
```

(In the portal: _App registrations → Atlas → API permissions → Add a permission → Microsoft Graph → Delegated permissions_. `openid` and `profile` are implicit.)

**Optional: try it on your Mac first.** The same registration can serve the local Docker stack with real sign-in (`pnpm local:entra`, see [docs/managed-server.md](managed-server.md), "Local Docker stack with Entra sign-in"). Add its redirect URI next to the Azure one; the command replaces the list, so name both:

```sh
az ad app update --id "$SIGNIN_APP_ID" \
  --web-redirect-uris "$ORIGIN/api/auth/callback" "https://localhost:9443/api/auth/callback"
```

(In the portal: _App registrations → Atlas → Authentication → Add a platform → **Web**_. Both redirect URIs must sit under **Web**. Under _Mobile and desktop applications_ or _Single-page application_ Entra treats Atlas as a public client and refuses its client secret at sign-in, so every sign-in ends on "Sign-in is temporarily unavailable".)

Admin consent is **not** required if your tenant lets people consent to low-risk permissions themselves: each person then approves them once at first sign-in. If sign-in shows "Need admin approval", ask your IT administrator to grant consent for those delegated permissions (_API permissions → Grant admin consent_, or `az ad app permission admin-consent --id "$SIGNIN_APP_ID"`).

- Atlas reads the directory with each person's own sign-in. The delegated `User.Read` and `offline_access` let it check that a person is an enabled employee (not a guest) and read which groups they are in (group IDs only); sign-in asks for nothing more. The delegated `User.ReadBasic.All` lets it find colleagues by name in the share and invite dialogs; Atlas asks for it separately, so a tenant that reserves it for administrator approval still lets everyone sign in, and colleague search works for the people who hold it until an administrator grants consent for the organization. Add **no application permissions**. The delegated `Mail.Send` lets Atlas send email from the person's own mailbox (owner decisions 2026-10-11): an administrator's invitation email, and the email everyone gets when someone shares a folder with them. Atlas asks for it only the first time a person sends one of these, never at ordinary sign-in. Many tenants reserve `Mail.Send` for administrator approval: if Microsoft then shows "Need admin approval", ask your IT administrator to grant consent for it. Until then, use _Copy invitation_, and tell the people you share with yourself. This is the template's `entraDirectoryAccess` parameter, default `delegated` (see [managed-identity.md](managed-identity.md#directory-access-application-or-delegated) for the limits: for example, after a restart people sign in again before colleague search works).
- Only if your IT administrator grants the **Application** permission `User.Read.All` with admin consent, you may set `entraDirectoryAccess` to `application` instead. Then use `--api-permissions "$(role User.Read.All)=Role"` with `role() { az ad sp show --id "$GRAPH" --query "appRoles[?value=='$1'].id" -o tsv; }`, and grant admin consent.
- Atlas does **not** need `GroupMember.Read.All`. Without a group permission, Microsoft Graph still lists a person's groups by ID, which is all the eligibility check uses.
- If you plan `entraMembershipMode: "direct"`, also add `Directory.Read.All`. `transitive`, the value Step 9 sets, does not need it.

**4b. The eligibility group and the readiness probe user.**

- Choose or create a security group whose members may use Atlas (for example "Atlas users"), and note its object ID.
- Ask your Entra administrator for a dedicated, enabled member account (for example `atlas-readiness@…`), add it to that group, and note its object ID. With `application` directory access Atlas checks this account through Graph every few seconds to prove sign-in works (with the default `delegated` access it only checks that the tenant accepts the app's client secret and ignores this account); it must not be a real person's account. With `delegated` access the setting must still hold a valid object ID, and any member works, for example your own.

```sh
GROUP_ID=$(az ad group show --group "Atlas users" --query id -o tsv)
PROBE_ID=$(az ad user show --id "atlas-readiness@<your domain>" --query id -o tsv)
TENANT_ID=$(az account show --query tenantId -o tsv)
```

**4c. The client secret**, written straight into Key Vault:

```sh
az keyvault secret set --vault-name "$KV" --name atlas-entra-client-secret --output none \
  --value "$(az ad app credential reset --id "$SIGNIN_APP_ID" --append --display-name atlas-production --years 1 --query password -o tsv)"
```

`--append` keeps the registration's other secrets, such as the one your local Docker stack uses; without it the command replaces them all. (In the portal instead: _App registrations → Atlas → Certificates & secrets → New client secret_, copy the **Value**, then _Key vaults → your vault → Secrets → Generate/Import_ with the name `atlas-entra-client-secret`.)

Put a reminder in your calendar: the secret expires after one year (see [Maintenance](#maintenance)).

## Step 5 — Create the other secrets

All secrets live in Key Vault; nothing secret is stored in GitHub, in the image or in the parameter file.

```sh
gen() { openssl rand -base64 48 | tr '+/' '-_' | tr -d '=\n'; }
key32() { openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n'; }
kv() { az keyvault secret set --vault-name "$KV" --name "$1" --value "$2" --output none; }

MIGRATOR_PW=$(gen); RUNTIME_PW=$(gen); BACKUP_PW=$(gen)
kv atlas-db-admin-password      "$PG_ADMIN_PASSWORD"
kv atlas-db-admin-url           "postgresql://atlasadmin:${PG_ADMIN_PASSWORD}@${PG_FQDN}:5432/postgres"
kv atlas-db-migrator-password   "$MIGRATOR_PW"
kv atlas-db-runtime-password    "$RUNTIME_PW"
kv atlas-db-backup-password     "$BACKUP_PW"
kv atlas-migration-database-url "postgresql://atlas_migrator:${MIGRATOR_PW}@${PG_FQDN}:5432/atlas"
kv atlas-database-url           "postgresql://atlas_runtime:${RUNTIME_PW}@${PG_FQDN}:5432/atlas"
kv atlas-backup-database-url    "postgresql://atlas_backup:${BACKUP_PW}@${PG_FQDN}:5432/atlas"
kv atlas-cursor-keys            "k1:$(key32)"
kv atlas-api-key-pepper         "$(key32)"
kv atlas-render-service-token   "$(gen)"
kv atlas-convert-service-token  "$(gen)"
unset MIGRATOR_PW RUNTIME_PW BACKUP_PW
```

- If you changed `postgresAdminLogin` from `atlasadmin`, use your login in `atlas-db-admin-url`.
- The passwords contain only URL-safe characters, so they go into the URLs unchanged.
- **Never replace `atlas-api-key-pepper` later**: doing so invalidates every personal API key.
- `atlas-render-service-token` is the password the app and the [render service](#the-render-service) share. Replacing it is described there.
- `atlas-convert-service-token` is the same for the optional [convert service](#the-convert-service). It is read only while that service is on.

## Step 6 — Create the backup repository and its deploy key

1. Create an **empty private** repository, for example `atlas-backup` (web UI, or `gh repo create "$BACKUP_REPO" --private`). Keep access to it as narrow as possible: **it will contain everyone's diagrams, including private drafts and Personal areas.**
2. Create a key pair that is used for nothing else, add the public half as a deploy key **with write access**, and move the private half straight into Key Vault:

```sh
ssh-keygen -t ed25519 -N "" -C "atlas-nightly-backup" -f ~/atlas-azure/backup-key
gh repo deploy-key add ~/atlas-azure/backup-key.pub --repo "$BACKUP_REPO" \
  --title "Atlas nightly backup" --allow-write      # or: repository Settings → Deploy keys
az keyvault secret set --vault-name "$KV" --name atlas-backup-git-ssh-key \
  --file ~/atlas-azure/backup-key --output none
kv atlas-backup-git-url "git@github.com:${BACKUP_REPO}.git"
rm -P ~/atlas-azure/backup-key 2>/dev/null || shred -u ~/atlas-azure/backup-key
```

The backup job checks GitHub's server key against GitHub's published keys and refuses anything else. Only the backup job can read the key from Key Vault; the app and the other jobs cannot.

## Step 7 — Choose the published release

Pick the release you will run and read its release manifest (`release-manifest.json`, published with the release notes): the digests of `atlas`, `atlas-ops`, `atlas-render` (and `atlas-convert` when it is listed), the database schema version, whether it adds migrations, and any contract change you must act on ([Deploying a published release](release-artifacts.md#deploying-a-published-release)). Write down its version and commit; Step 9 records them on the app.

```sh
export VERSION="<release version>"      # for example 1.0.0, from the manifest
export COMMIT="<release commit>"        # the full SHA from the manifest
```

## Step 8 — Copy the release images into your registry

The Container App and its jobs pull only from your registry, so copy each image of the release into it, keeping the digest. Atlas builds nothing in your registry.

```sh
SRC="<registry and namespace the release was published to>"
az acr import --name "$ACR" --source "$SRC/atlas@sha256:<digest of atlas>"         --image "atlas:$VERSION"
az acr import --name "$ACR" --source "$SRC/atlas-ops@sha256:<digest of atlas-ops>" --image "atlas-ops:$VERSION"
LOGIN_SERVER=$(az acr show -n "$ACR" --query loginServer -o tsv)
APP_IMAGE="$LOGIN_SERVER/atlas@$(az acr repository show -n "$ACR" --image "atlas:$VERSION" --query digest -o tsv)"
OPS_IMAGE="$LOGIN_SERVER/atlas-ops@$(az acr repository show -n "$ACR" --image "atlas-ops:$VERSION" --query digest -o tsv)"
```

Compare each digest with the manifest. If your edition builds its own app image, use the edition's image for `APP_IMAGE` and follow `edition-template/deploy/azure`.

## Step 9 — Start the app and the jobs

Edit `~/atlas-azure/main.parameters.json` again:

| Parameter                  | Value                                                                                                                       |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `deployWorkloads`          | `true`                                                                                                                      |
| `appImage`, `opsImage`     | `$APP_IMAGE`, `$OPS_IMAGE`                                                                                                  |
| `releaseVersion`           | `$VERSION`                                                                                                                  |
| `releaseCommit`            | `$COMMIT`                                                                                                                   |
| `publicOrigin`             | `$ORIGIN` (exactly, no trailing slash)                                                                                      |
| `entraTenantId`            | `$TENANT_ID`                                                                                                                |
| `entraClientId`            | `$SIGNIN_APP_ID`                                                                                                            |
| `entraEligibilityGroupIds` | `$GROUP_ID` (comma-separated if several)                                                                                    |
| `entraMembershipMode`      | `transitive`                                                                                                                |
| `entraReadinessObjectId`   | `$PROBE_ID`                                                                                                                 |
| Session and Graph limits   | Keep the example values unless security asks otherwise (8 h session, 1 h idle).                                             |
| `principalSearchEnabled`   | `true` (default): find colleagues by name when sharing.                                                                     |
| `mcpEnabled`               | `true` (default): AI assistants connect with personal API keys (see [AI assistants](#ai-assistants)).                       |
| `renderService`            | `false` for this first run, so only two images are needed. Turn it on later with [The render service](#the-render-service). |
| `convertService`           | `false` (default). Turn it on later with [The convert service](#the-convert-service).                                       |

```sh
az deployment group create --resource-group "$RG" --name atlas \
  --template-file infra/azure/main.bicep \
  --parameters @"$HOME/atlas-azure/main.parameters.json" \
  --parameters postgresAdminPassword="$(az keyvault secret show --vault-name "$KV" -n atlas-db-admin-password --query value -o tsv)"
```

This run first gives the app and each job permission to read exactly the secrets it needs, and nothing else, then starts them. Azure can take a few minutes to apply new permissions, so the first run may fail with a message that the app or a job could not read a Key Vault secret. If so, wait five minutes and run the same command again; repeating it is safe _(unverified)_.

The app starts but is not ready yet: the database is still empty.

## Step 10 — Create the database accounts and tables

Run three jobs, one after the other, each to **Succeeded**:

```sh
run_job() {   # starts a job and waits until it has finished
  local exec status=""
  exec=$(az containerapp job start -n "$1" -g "$RG" --query name -o tsv)
  echo "Started $exec"
  while true; do
    status=$(az containerapp job execution show -n "$1" -g "$RG" --job-execution-name "$exec" \
               --query properties.status -o tsv 2>/dev/null || true)
    case "$status" in Succeeded|Failed|Stopped|Degraded) break ;; esac
    sleep 10
  done
  echo "$1: $status"
}
run_job atlas-db-roles-init   # creates the three database accounts and the database
run_job atlas-migrate         # creates the tables
run_job atlas-db-roles        # applies the least-privilege permissions
```

If a job fails, open it in the portal (_Container Apps job → Execution history → Logs_). Every job prints one JSON line with a `code` and never a password.

Then check the app:

```sh
curl -s "$ORIGIN/health/ready"     # expect {"status":"ready","mode":"managed","mcp":"enabled"}
```

Readiness 503 means one of: a wrong identity setting, (in `application` mode) missing admin consent, the probe user not in the group, a missing Key Vault secret, or a database permission problem. See [Troubleshooting](#troubleshooting).

## Step 11 — Make yourself the first administrator

1. Make sure you are in the eligibility group, open `$ORIGIN` in Chrome or Edge and sign in.
2. In Atlas, open _Settings → Access_ and copy your **Identity** (your Atlas ID).
3. In the browser's developer tools (_Application → Cookies_), copy the value of `__Host-atlas_session`. Treat it like a password.
4. Preview, then apply:

```sh
bash scripts/deploy/start-admin-bootstrap.sh --resource-group "$RG" \
  --actor "<your Atlas Identity>" --object-id "$ME_ID" \
  --reason "First administrator" --ticket "<your ticket>"
# it asks for the cookie value without showing it, waits for the job, and tells you
# how to read its log; the log shows the plan and its digest (sha256:…). Then:
bash scripts/deploy/start-admin-bootstrap.sh --resource-group "$RG" \
  --actor "<your Atlas Identity>" --object-id "$ME_ID" \
  --reason "First administrator" --ticket "<your ticket>" --apply --expect-plan "<digest>"
```

5. **Sign out of Atlas** afterwards. That ends the session you copied.
6. Reload Atlas: _Settings_ now shows the _Administration_ section. From here on, administrators manage people and roles inside Atlas.

## Step 12 — Run the first backup

Don't wait for 02:00 UTC:

```sh
run_job atlas-backup
```

Open the backup repository on GitHub: there is a commit "Atlas backup …" with an `atlas-backup-manifest.json`. While Atlas is still empty the backup only holds the manifest. A night without changes makes no commit.

## Step 13 — Check that you can deploy the next release

When a newer release is published, deploy it as described in [Deploying a new release](#deploying-a-new-release). Nothing updates by itself: until you do, the installation keeps running the version you started in Step 9.

## Day to day

### AI assistants

Hosted MCP is on by default, so an AI assistant (Claude Code, VS Code, other MCP clients) can work in Atlas as the person who connects it, with exactly that person's permissions.

- Each person creates a personal API key in Atlas under _Settings → Personal → API keys_ (at most five, with an expiry they choose), then follows _Settings → MCP connection_, which shows the server address and ready-to-copy client setup.
- A suspended or departed person's keys stop working with their account.
- To switch it off for everyone, [change the setting](#changing-a-setting-outside-a-deployment) `ATLAS_MCP_ENABLED=false`, and set `mcpEnabled` to `false` in your parameter file so a later template run keeps it off. The endpoint then answers that it is disabled; keys stay listed. Turn it back on the same way with `true`.

### The render service

The render service draws pictures of Atlas pages: the slides an AI assistant sees when it renders a story (with the measured layout checks), the pictures in history and compare, and the story PDF. It is a separate container, `atlas-render`, with one headless Chromium browser. It runs in the same environment as the app, has **no public address** (internal ingress only), and only the app calls it. One copy always runs, so the browser is warm when someone asks for a picture. Without it, these features say the deployment has no render service; everything else works.

Chromium runs without its own sandbox in this container. The security review accepted that only because the render service has its own identity (it can pull its image and read its token, nothing else), gets no database, sign-in or other app secret, has no public address, and is called over HTTPS only. Keep it that way: never give it another secret or setting.

| Where          | Setting                        | Value                                                                                                                                    |
| -------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `atlas`        | `ATLAS_RENDER_SERVICE_URL`     | `https://atlas-render.internal.<environment domain>`, set by the template (output `renderServiceUrl`): an origin, no path, never `http`. |
| `atlas`        | `ATLAS_RENDER_SERVICE_TOKEN`   | Key Vault secret `atlas-render-service-token`.                                                                                           |
| `atlas-render` | `ATLAS_RENDER_SERVICE_TOKEN`   | The same secret, read through the service's own identity `id-atlas-render`.                                                              |
| `atlas-render` | `ATLAS_RENDER_ALLOWED_ORIGINS` | `publicOrigin`: the service opens pages of this address only.                                                                            |
| `atlas-render` | `PORT`                         | `8090`.                                                                                                                                  |

Template parameters: `renderService` (default `true`), `renderImage` (the `atlas-render` image by digest), `renderCpu` (`1.0`), `renderMemory` (`2Gi`), `renderMaxReplicas` (`1`).

**Turning it on.** Do this only once the security review of the render service is recorded with no open finding.

1. Create the token, if Step 5 did not: 64 random URL-safe characters (the app accepts 32 to 512 visible characters).

   ```sh
   gen() { openssl rand -base64 48 | tr '+/' '-_' | tr -d '=\n'; }
   az keyvault secret set --vault-name "$KV" --name atlas-render-service-token --value "$(gen)" --output none
   ```

2. Copy the release's `atlas-render` image into your registry by digest, as in Step 8, and take its reference:

   ```sh
   az acr import --name "$ACR" --source "$SRC/atlas-render@sha256:<digest of atlas-render>" --image "atlas-render:$VERSION"
   RENDER_IMAGE="$LOGIN_SERVER/atlas-render@$(az acr repository show -n "$ACR" --image "atlas-render:$VERSION" --query digest -o tsv)"
   ```

3. In `~/atlas-azure/main.parameters.json` set `renderService` to `true` and `renderImage` to `$RENDER_IMAGE`. Copy the live app image and release into it first (see the note under [Deploying a new release](#deploying-a-new-release)), then run the template command of Step 9. It gives `id-atlas-render` read access to the token secret only, starts `atlas-render`, and starts a new app revision with the two settings. A first run may fail to read the secret while the new permission spreads; repeat it after five minutes _(unverified)_.

The service opens Atlas pages at `publicOrigin` from inside the environment, so the environment's outbound route must reach that address (also a custom domain).

**Keeping Chromium up to date.** Chromium security fixes arrive only with a new `atlas-render` image. Every release publishes one. When you deploy a release, move `atlas-render` to its image by digest before the app rolls over (`scripts/deploy/render-release.sh`); a missing render image, or a failed update, stops that deployment before the app changes. A deployment without `atlas-render` is left alone. Keep `renderImage` in your parameter file in step with the live image before a template run (see the note under [Deploying a new release](#deploying-a-new-release)).

**Checking it.**

- _Settings_ shows an administrator whether the render service is configured and reachable.
- The platform's own check: `az containerapp revision list -n atlas-render -g "$RG" --query "[].{revision:name, health:properties.healthState, running:properties.runningState}" -o table` shows `Healthy` when the service's `GET /healthz` answers 200, which it does while its browser is up.
- From inside the environment, the way the app reaches it _(unverified)_: `az containerapp exec -n atlas -g "$RG" --command "node -e \"fetch(process.env.ATLAS_RENDER_SERVICE_URL+'/healthz').then(async r=>console.log(r.status, await r.text()))\""` prints `200` and `"ready":true`. From your own computer the address does not resolve: that is correct.
- The service's log (`log-atlas`) has a `listening` line at start and one line per picture job with its kind, status and duration; it never logs page content or the token.

**Replacing the token** (yearly, or when someone may have seen it). Both containers read it only when they start, so pictures fail with a refused call between the two restarts below. Do it outside working hours _(unverified)_:

```sh
az keyvault secret set --vault-name "$KV" --name atlas-render-service-token --value "$(gen)" --output none
az containerapp revision restart -n atlas-render -g "$RG" \
  --revision "$(az containerapp show -n atlas-render -g "$RG" --query properties.latestRevisionName -o tsv)"
```

Then start a new app revision so it reads the new value: [Changing a setting outside a deployment](#changing-a-setting-outside-a-deployment), with `--revision-suffix render-$(date +%Y%m%d)`.

**Turning it off.** Set `renderService` to `false` and run the template: the app loses the two settings and the token permissions are no longer created. The template never deletes, so remove the container and the old permissions by hand: `az containerapp delete -n atlas-render -g "$RG"`, and `az role assignment delete` for `id-atlas-render` and for `id-atlas-app` on the secret `atlas-render-service-token`.

### The convert service

The convert service turns an uploaded PDF, Word, PowerPoint or Excel file into a Personal draft: text, headings, tables and pictures, with an import report (docs/convert-protocol.md). It is a separate container, `atlas-convert`, running Docling on CPU with its layout, table and OCR models inside the image, so it needs no outbound access. Like the render service it has **no public address**, its own identity (pull its image, read its token, nothing else) and no database or sign-in secret, and only the app calls it. One copy always runs, so the models stay loaded. Without it, file import (in the app and through the assistants' `file_import`) answers that the deployment has no convert service; everything else works.

It is **off by default** because it needs its own hardware: the Consumption profile stops at 4 vCPU, so the template adds a dedicated workload profile `convert` for it, and a dedicated node is billed for every hour it runs, used or not. Check the price of the profile type in your region before turning it on.

| Where           | Setting                       | Value                                                                                                                                      |
| --------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `atlas`         | `ATLAS_CONVERT_SERVICE_URL`   | `https://atlas-convert.internal.<environment domain>`, set by the template (output `convertServiceUrl`): an origin, no path, never `http`. |
| `atlas`         | `ATLAS_CONVERT_SERVICE_TOKEN` | Key Vault secret `atlas-convert-service-token`.                                                                                            |
| `atlas-convert` | `ATLAS_CONVERT_SERVICE_TOKEN` | The same secret, read through the service's own identity `id-atlas-convert`.                                                               |
| `atlas-convert` | `ATLAS_CONVERT_MAX_JOBS`      | `convertJobs` (`2`): conversions at once; a further one is refused as busy (retryable).                                                    |
| `atlas-convert` | `PORT`                        | `8091`.                                                                                                                                    |

Template parameters: `convertService` (default `false`), `convertImage` (the `atlas-convert` image by digest), `convertProfileType` (`D8`: 8 vCPU and 32 GiB per node), `convertCpu` (`8.0`), `convertMemory` (`16Gi`), `convertJobs` (`2`), `convertMaxReplicas` (`1`, also the most nodes of the profile).

**The size is a plan, not a measurement.** 8 vCPU and 16 GiB per copy come from the engine bake-off on a laptop; the measurement on Azure belongs to pilot acceptance (DG-456, the item that collects the checks only the owner or a live system can do). The platform keeps part of each dedicated node for itself, so a full `8.0` vCPU may not fit on a `D8` node _(unverified)_. If the template run or the new revision reports that the resources do not fit, either set `convertProfileType` to `D16` or lower `convertCpu` (for example `7.0`) and `convertJobs` to `1`.

**Turning it on.**

1. Create the token, if Step 5 did not:

   ```sh
   gen() { openssl rand -base64 48 | tr '+/' '-_' | tr -d '=\n'; }
   az keyvault secret set --vault-name "$KV" --name atlas-convert-service-token --value "$(gen)" --output none
   ```

2. Copy the release's `atlas-convert` image (about 2.5 GB, most of it the models and the CPU build of PyTorch) into your registry by digest, as in Step 8, and take its reference:

   ```sh
   az acr import --name "$ACR" --source "$SRC/atlas-convert@sha256:<digest of atlas-convert>" --image "atlas-convert:$VERSION"
   CONVERT_IMAGE="$LOGIN_SERVER/atlas-convert@$(az acr repository show -n "$ACR" --image "atlas-convert:$VERSION" --query digest -o tsv)"
   ```

3. In `~/atlas-azure/main.parameters.json` set `convertService` to `true` and `convertImage` to `$CONVERT_IMAGE`. Copy the live app image and release into it first (see the note under [Deploying a new release](#deploying-a-new-release)), then run the template command of Step 9. It adds the profile `convert` to the environment, gives `id-atlas-convert` read access to the token secret only, starts `atlas-convert` on that profile, and starts a new app revision with the two settings _(unverified on Azure: no deployment has run it yet)_.

**Keeping it up to date.** A release that lists an `atlas-convert` image publishes a new one. When you deploy it, move `atlas-convert` to it by digest before the app rolls over (`scripts/deploy/convert-release.sh`, log line "Convert service atlas-convert on …"); a missing convert image, or a failed update, stops that deployment before the app changes. A deployment without `atlas-convert` is left alone. Keep `convertImage` in your parameter file in step with the live image before a template run.

**Checking it.**

- `az containerapp revision list -n atlas-convert -g "$RG" --query "[].{revision:name, health:properties.healthState, running:properties.runningState}" -o table` shows `Healthy` once the service's `GET /healthz` answers 200, which it does after every engine has loaded its models.
- The service's log (`log-atlas`) has one line per conversion with its job id, media type, size, page and picture counts, outcome and duration; it never logs the file name, the content or the token.

**Replacing the token** works like the render service's: set a new `atlas-convert-service-token`, restart the latest `atlas-convert` revision, then start a new app revision ([Changing a setting outside a deployment](#changing-a-setting-outside-a-deployment), with `--revision-suffix convert-$(date +%Y%m%d)`). Imports fail with a refused call between the two restarts.

**Turning it off.** Set `convertService` to `false` and run the template: the app loses the two settings, the token permissions are no longer created, and the profile `convert` is left out of the environment _(unverified: whether Azure removes a dedicated profile the template no longer lists)_. The template never deletes, so remove the container and the old permissions by hand: `az containerapp delete -n atlas-convert -g "$RG"`, and `az role assignment delete` for `id-atlas-convert` and for `id-atlas-app` on the secret `atlas-convert-service-token`. Check in the portal that no `convert` node is still billed.

### Inviting colleagues

Administrators can let in a colleague who is not in the eligibility group: _Settings → Administration → Users → Invite colleague_, search by name, then _Invite_. Then tell them: choose the person's row, then _Copy invitation_ in their details and send the message yourself, or _Send invitation email_ to have Atlas email the fixed invitation text from your own mailbox. The first time, Microsoft asks you to allow Atlas to send email for you; afterwards choose _Send invitation email_ again. Email works only with the default `delegated` directory access. The colleague signs in with their organization account as usual.

- Only enabled members of your own tenant can be invited; guests and disabled accounts are refused, at invite time and at every sign-in.
- _Cancel invitation_ removes the access again. Unless the person is also in the eligibility group, their sessions and API keys end at once.
- Inviting needs people search (below). Suspending someone works for invited people exactly as for group members.

### Email when sharing a folder

When you share a folder, Atlas emails each person you added from your own mailbox: who shared it, the folder, their role and where to find it in Atlas, with an _Open Atlas_ button. Groups, role changes and removals get no email. The first time, Microsoft asks you to allow Atlas to send email for you; Atlas then sends the waiting email when you are back. Email works only with the default `delegated` directory access; otherwise Atlas says it could not email the people, and you tell them yourself.

### Finding colleagues when sharing

People search is on by default: the share dialog finds colleagues by name through Microsoft Graph. If your tenant does not allow it, the dialog says search is unavailable and offers "Add by directory ID" instead. To switch it off, [change the setting](#changing-a-setting-outside-a-deployment) `ATLAS_ENTRA_PRINCIPAL_SEARCH=false`, and set `principalSearchEnabled` to `false` in your parameter file.

### Changing a setting outside a deployment

Production traffic is pinned to one named revision, so a changed setting starts a new revision **without traffic**; switch to it once it is ready _(unverified)_:

```sh
OLD=$(az containerapp show -n atlas -g "$RG" --query "properties.configuration.ingress.traffic[?weight==\`100\`].revisionName | [0]" -o tsv)
az containerapp update -n atlas -g "$RG" --set-env-vars NAME=value      # or --revision-suffix <name> to only reload secrets
NEW=$(az containerapp show -n atlas -g "$RG" --query properties.latestRevisionName -o tsv)
curl -s "https://$(az containerapp revision show -n atlas -g "$RG" --revision "$NEW" --query properties.fqdn -o tsv)/health/ready"
az containerapp ingress traffic set -n atlas -g "$RG" --revision-weight "$NEW=100" "$OLD=0"
```

Wait until the `curl` answers `"status":"ready"` before the last command. To undo, set the weights the other way round.

### Deploying a new release

A new release changes your installation only when you deploy it. The operations sequence is [Deploying a published release](release-artifacts.md#deploying-a-published-release); this section is the Azure form of it.

1. **Read the manifest** of the release (Step 7): the digests, the schema version, `migration.added`, `migration.previousReleaseRuns` and the contract changes.
2. **Copy the images** by digest into your registry (Step 8, and the render and convert images if you run them). Compare each digest with the manifest.
3. **Back up the database.** Use a fresh PostgreSQL point-in-time restore point, and run `run_job atlas-backup` so the git backup is current too.
4. **Stop the writers, if the release adds a migration.** Follow the checklist in [Fencing the writers](managed-deployment.md#fencing-the-writers): it names every container app and job the templates create, how to stop it and how to confirm it stopped. For the app: record its ingress settings (`az containerapp show -n atlas -g "$RG"`), disable the ingress (`az containerapp ingress disable -n atlas -g "$RG"`), then deactivate every active revision (`az containerapp revision list -n atlas -g "$RG"`, then `az containerapp revision deactivate -n atlas -g "$RG" --revision <revision>`), and confirm that `az containerapp replica list -n atlas -g "$RG" --revision <revision>` returns none for each. Turning off the ingress alone is not enough: each replica also files feedback and runs the daily jobs with no request. Do not use `--min-replicas 0` for this. The only scheduled job is `atlas-backup`: deploy outside its schedule and check that no execution of it is running (`az containerapp job execution list -n atlas-backup -g "$RG"`). Do not change its schedule with a template run here; step 7 says why a template run can put older images back. `atlas-admin` and `atlas-restore` run only when you start them. Atlas has no maintenance mode that does this. If the migration fails, leave the app fenced until the database is at a schema the version you start reads.
5. **Migrate and grant.** Point `atlas-migrate` at the new `atlas-ops` digest and run it, then `atlas-db-roles` (`run_job`, Step 10). Wait for **Succeeded** each time; on failure restore the job's previous image and stop.
6. **Roll out.** Move `atlas-render` and `atlas-convert` first with `scripts/deploy/render-release.sh` and `scripts/deploy/convert-release.sh`, and point `atlas-db-roles-init`, `atlas-backup` and `atlas-admin` at the new `atlas-ops` image. Then roll the Container App over by digest with `scripts/deploy/rollout.sh`: the new revision starts without traffic, the script checks `/health/ready` on its own address, and only then moves traffic (the commands under [Changing a setting outside a deployment](#changing-a-setting-outside-a-deployment) show the switch). On an app fenced in step 4 the script reopens it itself, as its first step: it confirms that no revision runs a replica (and stops, leaving the app fenced, if one does), then enables the ingress with the templates' settings (`--type external --target-port 8080 --transport http`; set `INGRESS_TYPE`, `INGRESS_TARGET_PORT` and `INGRESS_TRANSPORT` if you recorded others in step 4). The previous revision stays inactive, so no older release writes during the rollout. If the rollout fails before it is done, the script disables the ingress again. When its checks after the switch fail, the script moves traffic back only if the previous revision answers ready on the migrated database. Otherwise it disables the ingress, so the app is out of service, and names the recovery step: follow [Going back to the previous version](#going-back-to-the-previous-version).
7. **Keep the previous revision** active until you are satisfied. Record the new image digests and release in your parameter file: a later template run (Steps 3 and 9) sets the images and `releaseVersion` from it, so first copy the live digests and release into it (`az containerapp show -n atlas -g "$RG"`, and `-n atlas-render` for `renderImage`), or the template run puts an older version back.

`scripts/deploy/current-release.sh` prints which release serves and which one went before it. The reference kit in `edition-template/deploy/azure` does steps 5 to 7 in one script (`deploy/deploy.sh azure <digest>`, from a registry task in your own registry under its own managed identity, which you create with `release-task.yaml` of the kit); the kit deploys images that are already published and builds none. Whoever controls that identity can change what the app and the jobs run, so limit it to people you trust with production.

- A release **without a database change** switches with no interruption and the previous revision stays as the way back.
- A release **with a database change** (a new file in `server/managed/migrations/`) has a window in which the old version runs on the new schema; stopping the writers (step 4) keeps it short and harmless. Deploy such a release outside working hours.
- An upgrade that skips several releases (many schema versions at once) follows [Upgrading across many releases](managed-deployment.md#upgrading-across-many-releases): fence, back up, migrate once to the target release, verify, then reopen with `rollout.sh`. Rehearse it first on a restored copy of the production database.

### Going back to the previous version

After a release that changed **no** database tables, or only add-only migrations (the release note says so), deploy the previous release by digest the same way, or in an emergency switch traffic back directly (the previous revision stays active for this):

```sh
az containerapp ingress traffic set -n atlas -g "$RG" --revision-weight <previous revision>=100 <new revision>=0
```

After a fenced rollout (step 4) the previous revision is inactive. Activate it first (`az containerapp revision activate -n atlas -g "$RG" --revision <previous revision>`), wait until its replica runs and answers ready, then switch traffic as above.

After any other schema change, never switch traffic back to the old revision on the migrated database. Restore the backup taken before the migration to a **new** database server, point the previous version at it (the database URL secrets), start it there, and accept the loss of changes made after the backup; or fix forward with a newer release ([Deploying a release](managed-deployment.md#deploying-a-release)).

### The nightly backup

- Runs at 02:00 UTC (`backupSchedule`). A failed night is not retried automatically; the next night or a manual `run_job atlas-backup` catches up.
- Check it weekly at first: the backup repository's latest commit, or _Container Apps job atlas-backup → Execution history_.
- **Deleting a diagram in Atlas does not remove it from the backup repository's history.** Removing content from git history is a manual, deliberate operation on that repository.
- What the backup does **not** contain: permissions, accounts and earlier saved versions that were never published or proposed (git history keeps each night's current version from the first backup on). What the restore tool brings back is in the [restore inventory](managed-runbooks.md#restore-inventory).

### Restoring

| Situation                                        | What to do                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| One diagram was lost or damaged                  | Open it in the backup repository (it is plain YAML) and paste it into a new diagram in Atlas, or restore an earlier version from the diagram's own history in Atlas.                                                                                                                                                                                                                                                                                   |
| The database is lost, corrupted or badly changed | Use PostgreSQL point-in-time restore to a new server for a moment before the problem (`az postgres flexible-server restore`), point the database URL secrets at the restored server, run the three database jobs, and restart the app. Then set `postgresServerName` in your parameter file to the restored server's name, so later template runs keep it ([runbook 8b](managed-runbooks.md#8b-point-in-time-restore-of-the-database)). _(unverified)_ |
| Many diagrams must come back from git            | The restore tool brings chosen documents or a whole backup back as new versions or new documents, without overwriting anything ([runbook 8a](managed-runbooks.md#8a-documents-from-the-nightly-git-backup)). It has no Azure job yet. _(unverified)_                                                                                                                                                                                                   |

Restoring through the import makes every imported diagram a shared diagram owned by the person running it, including former private drafts. Tell the owners before doing it.

## Maintenance

| What                        | When                           | How                                                                                                                                                                                                                                                                          |
| --------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entra client secret         | Before it expires (1 year)     | Repeat Step 4c, then start a new revision so it reads the secret ([changing a setting](#changing-a-setting-outside-a-deployment), with `--revision-suffix secret-$(date +%Y%m%d)`).                                                                                          |
| Database passwords          | As your policy requires        | Replace the password secret and the matching URL secret together (Step 5), then `run_job atlas-db-roles-init` and start a new app revision ([changing a setting](#changing-a-setting-outside-a-deployment)).                                                                 |
| Backup deploy key           | Yearly, or when someone leaves | Create a new key (Step 6), add it, replace the secret, then delete the old deploy key on GitHub.                                                                                                                                                                             |
| Render service token        | Yearly, or when exposed        | [Replacing the token](#the-render-service).                                                                                                                                                                                                                                  |
| Render service image        | With every release you deploy  | Move `atlas-render` to the release's image; check the log line "Render service atlas-render on …" ([Keeping Chromium up to date](#the-render-service)).                                                                                                                      |
| Convert service token       | Yearly, or when exposed        | [Replacing the token](#the-convert-service).                                                                                                                                                                                                                                 |
| Convert service image       | With every release you deploy  | Move `atlas-convert` to the release's image when the manifest lists one (no release up to 0.1.0-rc.5 does: build it from `services/convert/Dockerfile`, `pnpm image:convert`, and rebuild it for security updates); check the log line "Convert service atlas-convert on …". |
| Cursor keys                 | Yearly                         | Prepend a new key: `k2:<new>,k1:<old>`; drop the old one a day later.                                                                                                                                                                                                        |
| API key pepper              | Never                          | Replacing it signs every personal API key out.                                                                                                                                                                                                                               |
| Base image security updates | Monthly                        | Deploy the newest release: it carries the updated base image.                                                                                                                                                                                                                |

## Moving into a network your IT team provides

An environment cannot join a network after it is created, so the move creates a new environment and recreates the app and the five jobs in it. The database server, its data, the Key Vault, the registry, the identities and their permissions, and the log workspace stay as they are. The app gets a new address (the environment's domain changes), so everyone signs in again and each AI assistant connection needs the new address.

1. Deploy the template with `existingAppsSubnetId`, `privateEndpointSubnetId`, `postgresEndpointSubnetId`, `keepPublicDataAccess=true` and a new `environmentName` (for example `cae-atlas-private`), with `deployWorkloads=false`. This adds the environment, the private endpoints and their DNS zones; the old environment keeps running. The endpoints may not answer for up to about 15 minutes after they are created; wait before step 2.
2. Export the app and each job (`az containerapp show`, `az containerapp job show`), add the new address's `/api/auth/callback` to the Entra app's **Web** redirect URIs, then delete the app and the jobs (their names must be free) and recreate them from the exports in the new environment (`az rest --method put` with API version `2025-02-02-preview`, after removing read-only and empty fields: the export carries fields that older API versions reject), with `ATLAS_PUBLIC_ORIGIN` and the `origin` and `callbackUrl` in `ATLAS_ADMIN_IDENTITY_CONFIG_JSON` changed to the new address. Set `publicOrigin` in your parameter file to match.
3. When `/health/ready` answers on the new address, deploy the template again with `keepPublicDataAccess=false`. That closes the public endpoints of the database and the Key Vault. Delete the database's `AllowAllAzureServicesAndResourcesWithinAzureIps` firewall rule by hand (the template no longer manages it; with public access off, `az postgres flexible-server firewall-rule` refuses, but `az rest --method delete` on the rule works), then remove the old redirect URI and delete the old environment.

The subnets need outbound internet access for sign-in, Microsoft Graph, the registry and the backup push. A Container Apps environment brings its own outbound route, so this works even with `defaultOutboundAccess` off and no NAT gateway; if a route table or firewall later blocks it, sign-in fails with "Sign-in is temporarily unavailable".

### Reading a secret when the Key Vault is private

With its public endpoint closed, `az keyvault secret show` and `set` from your own computer fail with `ForbiddenByConnection`. Open the vault for your address only, for as long as you need it:

```sh
MYIP=$(curl -s https://api.ipify.org)
az keyvault update -n "$KV" -g "$RG" --public-network-access Enabled --default-action Deny
az keyvault network-rule add -n "$KV" -g "$RG" --ip-address "$MYIP/32"
# … az keyvault secret show / set …
az keyvault network-rule remove -n "$KV" -g "$RG" --ip-address "$MYIP/32"
az keyvault update -n "$KV" -g "$RG" --public-network-access Disabled
```

The app and the jobs are not affected: they read the vault through its private endpoint.

## Troubleshooting

| Symptom                                                                     | Likely cause and check                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/health/ready` is 503                                                      | App log line `managed-services-composed` shows which part is `unconfigured` or `invalid` (store, identity, cursors). Then: admin consent, probe user in the group, the three database jobs succeeded, secrets exist.                                                                                                                                                                                                                                                                   |
| Sign-in ends on "Your account can't use Atlas"                              | The person is neither in the eligibility group nor invited, is a guest, or the account is disabled.                                                                                                                                                                                                                                                                                                                                                                                    |
| Sign-in ends on "Sign-in is temporarily unavailable"                        | Entra, Graph or the database could not be reached, or Entra refused the code exchange. The app log's `request-failed` line names Entra's `oauth` error and its numeric `entra` (AADSTS) codes: `invalid_client` with 700025 or 7000215 means the redirect URI is not under the **Web** platform or the client secret is wrong.                                                                                                                                                         |
| Nobody can sign in, readiness is red                                        | Delegated mode (default): the client ID, tenant or client secret is wrong. Application mode: `User.Read.All` is missing, is the delegated kind, or has no admin consent; or the probe user is not in the eligibility group. If people see "Need admin approval" at sign-in, an administrator must grant consent for the delegated permissions.                                                                                                                                         |
| Step 9 fails: a Key Vault secret could not be read                          | The new read permissions were not applied yet: wait five minutes and repeat Step 9. If it keeps failing, check that the secret exists with exactly the name from Step 4c, 5 or 6.                                                                                                                                                                                                                                                                                                      |
| A deployment fails before the traffic switch                                | The new revision never became ready or the migration failed; traffic stayed on the old version (if you stopped the writers, bring them back only on a schema the old version reads). Read the job or script log and the app log of the new revision.                                                                                                                                                                                                                                   |
| Story pictures, compare pictures or the PDF say there is no render service  | `renderService` was `false` or the template has not run since it was turned on; check _Settings_ and `az containerapp show -n atlas -g "$RG" --query "properties.template.containers[0].env[?name=='ATLAS_RENDER_SERVICE_URL']"`.                                                                                                                                                                                                                                                      |
| Pictures fail and the render service is "not reachable" or refuses the call | Check `atlas-render`'s revision health ([The render service](#the-render-service)). A refused call after replacing the token means one container still has the old value: restart it.                                                                                                                                                                                                                                                                                                  |
| File import says there is no convert service                                | `convertService` is `false` (the default) or the template has not run since it was turned on; see [The convert service](#the-convert-service).                                                                                                                                                                                                                                                                                                                                         |
| File import fails as busy or times out                                      | Every conversion slot of `atlas-convert` was in use, or the file is large; check its revision health and log ([The convert service](#the-convert-service)). Raise `convertJobs` only together with the size of the copy.                                                                                                                                                                                                                                                               |
| Backup job fails                                                            | Its log line names the step: database access, `git-*` (deploy key missing, no write access, host key) or limits (more than 20,000 documents or 1 GB: raise them with `az containerapp job update -n atlas-backup -g "$RG" --set-env-vars ATLAS_BACKUP_MAX_DOCUMENTS=<n> ATLAS_BACKUP_MAX_BYTES=<bytes>`; `backup-history-capacity-exceeded`: the review history passed 50,000 files or 2 GB, raise `ATLAS_BACKUP_MAX_HISTORY_FILES` or `ATLAS_BACKUP_MAX_HISTORY_BYTES` the same way). |

App and job logs are in the Log Analytics workspace `log-atlas` (_Container App → Monitoring → Log stream_ for live logs).

## Later (optional)

- **Custom domain** (for example `atlas.example.com`): add it with a managed certificate to the Container App, then change `publicOrigin` and the Entra redirect URI together.

## Open points

These are known and not yet built or not yet verified:

- A production deployment runs on Azure and is updated by its operator, but this guide has not been followed end to end on a new resource group since; commands marked _(unverified)_ are still unverified. Expect to adjust details during a new setup. Atlas's own release deploys nothing (owner decision 2026-12-05); the GitHub workflow Release artifacts is disabled (owner decision 2026-11-06), and only CI runs on GitHub, since the public launch (2026-12-02).
- No restore job for bulk re-import from the backup repository.
- Alerts and a budget are in the template but off by default: set `alertEmails` (and `budgetAmount` with `budgetStartDate` for the budget) and deploy again ([Monitoring and alerts](managed-deployment.md#monitoring-and-alerts)). They have not yet been deployed or seen to deliver an email.
- The health endpoints, sign-in and the AI assistant endpoint are not rate-limited at the network edge (gate G-AZURE); only Atlas's own per-key, per-person and per-process limits apply.
- The security sign-off for AI assistant access (G-HOSTED-MCP) and the live check of colleague search in your tenant (G-IDENTITY) are not recorded, although both are on by default.
- The two deploy identities (a deployment service principal and a deploying task's managed identity) get custom deploy roles instead of Contributor, each only on the resources a deployment touches and never on the restore job, but their actions and scopes have not yet been checked against Azure; a full deployment under them is in pilot acceptance. A deployment set up with Contributor keeps it until the template is run again with both identity IDs and the old Contributor assignments are removed by hand. Even with the narrower roles, whoever controls a deploy identity could change a job or the app it deploys and so read its secrets, and the image it sets for the migrations job runs in the next restore.
- Retention of the database backups (35 days) and of the backup repository is a placeholder until the retention decision (G-RETENTION).
