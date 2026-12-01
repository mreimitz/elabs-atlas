---
description: Put the head of GitHub main live on Azure — show what changes, draft the release notes, run the gate, run the registry release task, report the result
argument-hint: "[status — only show what a release would put live]"
allowed-tools: Read, Grep, Glob, Edit, AskUserQuestion, Bash(git:*), Bash(pnpm:*), Bash(node:*), Bash(az:*), Bash(jq:*), Bash(curl:*)
---

Release Atlas to production (argument: `$ARGUMENTS`). Commits never go live by themselves: the
release task has no commit trigger, and this command is the only way a commit reaches production
(owner decision, 2026-10-11). It always releases the head of GitHub `main`, because the task
builds from the repository in the repository's deploy settings (`deploy/azure/settings.json`; `node scripts/pack-value.mjs repository.taskContext`). How the task works and how it was
set up: `docs/deploy-to-azure.md`, "Releasing".

## 0. Resolve the production target (read-only)

Do this before any later step. Do not run the release task, change traffic, or send a command
at a decommissioned host (listed below). These lookups read Azure. They do not deploy, migrate,
or change a resource. Keep each `--query` as written. Do not widen it, and do not pass
`--show-secrets`. Never print a Key Vault value.

The deploy values come from the organization pack that the normal selection rule finds
(`ATLAS_PACK`, else the only non-neutral pack, else `neutral`; `docs/organization-pack.md`,
"Deploy settings"). Do not set `ATLAS_PACK` for a release. Run these four commands as separate
calls; each prints one value, and it exits non-zero when the pack is missing, ambiguous or still
holds placeholders. Stop on any non-zero exit:

```bash
node scripts/pack-value.mjs azure.host
node scripts/pack-value.mjs azure.containerApp
node scripts/pack-value.mjs repository.taskContext
node scripts/pack-value.mjs azure.decommissionedHosts
```

Each call also prints `Organization pack "<id>" active (<how selected>)` on stderr. Show that
line to the operator in your report before anything else, so they see which pack decided the
target. Record the printed values as `HOST`, `APP`, `CONTEXT` and the decommissioned hosts. Shell
variables do not survive from one command to the next, so in every later command replace
`$HOST`, `$APP`, `$CONTEXT`, `$SUB`, `$RG`, `$ACR`, `$ACR_TASK` and `$PG` with the recorded
value, written out literally.

`HOST` is the recorded public host. Where it was recorded is in the pack's note
(`node scripts/pack-value.mjs azure.hostNote`, optional). This command has not checked that the
host still has traffic. Each decommissioned host printed above will not return: do not target
it, restore it, roll traffic back to it, or use it as a fallback.

Look up Container App `$APP`. That is the first label of the host, and this repository builds
origins as `https://atlas.<environment default domain>` (`docs/deploy-to-azure.md`). Stop if
the row you find has another name.

The pack also records the subscription, resource group, registry, task and PostgreSQL server
names noted beside the earlier host (`azure.subscription`, `azure.resourceGroup`,
`azure.registry`, `azure.registryTask`, `azure.postgresServer`). Decommissioning a host does
not say those resources are gone. Do not type them into a command. Use one only when the
lookup for the host above prints that same value.

```bash
az graph query --graph-query "Resources | where type =~ 'microsoft.app/containerapps' | where properties.configuration.ingress.fqdn =~ '$HOST' | project name, resourceGroup, subscriptionId" --query "data" -o json
```

Continue only when that result has one row and its `name` is `$APP`. If Resource Graph is
unavailable, stop and ask which subscription to search. Do not search by guessing a subscription
or resource group. Set `SUB` and `RG` from that row, and keep `APP`.

```bash
az containerapp show --subscription "$SUB" -g "$RG" -n "$APP" \
  --query "{fqdn:properties.configuration.ingress.fqdn, image:properties.template.containers[0].image}" -o json
```

Stop if `fqdn` is not `$HOST` or `image` is empty. Set `ACR` to the registry name in that image,
the label before `.azurecr.io`. Stop if the image is not on `azurecr.io`.

```bash
az acr task list --subscription "$SUB" -r "$ACR" \
  --query "[].{name:name, context:step.contextPath, file:step.taskFilePath}" -o json
```

If `context` is null for a row, read that task alone with the same fields:

```bash
az acr task show --subscription "$SUB" -r "$ACR" -n <name> \
  --query "{name:name, context:step.contextPath, file:step.taskFilePath}" -o json
```

Set `ACR_TASK` to the one task whose `context` is
`$CONTEXT`. Stop if there is not exactly one. Do not
assume the task's name; `azure.registryTask` in the pack records it for comparison only.

The database URL is the Key Vault secret `database-url` on the app (`infra/azure/main.bicep`).
Do not read it. A PostgreSQL server is not identified in this step. Step 2a resolves it only
when the release has new migrations, and only from a verified mapping or the owner's answer.

## 1. What would go live

1. `git fetch origin main`. Local commits that are not on GitHub `main` do not ship; pushing them
   needs the owner's approval first.
2. The live commit is `ATLAS_RELEASE_COMMIT` of the revision with 100 % traffic. Read the traffic
   weights and the two non-secret release env values:

   ```bash
   az containerapp ingress traffic show --subscription "$SUB" -g "$RG" -n "$APP" \
     --query "[].{revision:revisionName, weight:weight}" -o json
   az containerapp revision list --subscription "$SUB" -g "$RG" -n "$APP" \
     --query "[].{name:name, commit:properties.template.containers[0].env[?name=='ATLAS_RELEASE_COMMIT'].value | [0], version:properties.template.containers[0].env[?name=='ATLAS_RELEASE_VERSION'].value | [0]}" -o json
   ```

   The revision at weight 100 is the live one. Stop if these queries do not identify one such
   revision. Since DG-61 the commit value is the full SHA `/release` tested (step 3 passes it to
   the task, which records it); check it with `git rev-parse --verify <sha>^{commit}` and use it
   as `<live>`. A commit value `acr-run-<id>` means a release from before DG-61, started without
   a commit. Then `<live>` below is the head of `origin/main` that the previous release shipped:
   take that full SHA from the previous `/release` report or its release notes, and check it the
   same way. If it cannot be found or does not resolve, stop and ask the owner which commit is
   live. Never guess a ref, and never use `acr-run-<id>` as one.

3. Show `git log --oneline <live>..origin/main` in plain words (what users will notice), and list
   any new files in `server/managed/migrations/` — they run against the live database before
   the switch. Also check that no already-applied migration (numbered at or below the live
   schema) changed: `git diff --name-status <live> origin/main -- server/managed/migrations`
   must show only `A` lines, or the migrate job stops with `migration-checksum-drift`. Then run
   `pnpm compat:corpus --previous <live>` (a few minutes): exit 1 means the live version could not
   safely read what this release saves, so switching back would break documents; stop and tell the
   owner. Documents it lists as unreadable keep their text; mention them in plain words.
4. Nothing new: say so and stop. Argument `status`: stop here.
5. New migrations can be undone by switching back only when every one starts with
   `-- rollback: add-only` and the live release already contains DG-457 (readiness) and DG-496
   (the workflow's migrate and grants jobs); otherwise the previous version cannot serve the new
   schema (`docs/managed-deployment.md`, "Forward fix otherwise"). Tell the
   owner in plain words before the gate, and suggest a quiet time, because the old version may
   answer some requests with errors for a few minutes between the migration and the switch.

## 1a. Release notes

Settings → About Atlas shows `RELEASE_NOTES` in `src/settings/release-notes.ts`, newest first
(owner decision, 2026-10-14). Every release that changes something users notice gets an entry,
which the owner approves before the release runs.

Where the entry goes: upstream writes it into `src/settings/release-notes.ts`. A fork (a
`pack/<id>/fork.json` exists) writes it into its pack's release notes file instead, as an item of
`entries` (the file `product.releaseNotes` names in `pack/<id>/pack.json`;
`docs/organization-pack.md`, "Release notes"), never into `src/settings/release-notes.ts`,
which stays equal to upstream. The entry has the same fields, including `fixedFeedback`, and the
steps below apply to it unchanged; the merged history newest first is what About Atlas shows.

1. The newest entry may still have no `version`. If the live release name (step 1) is not in the
   notes yet, that entry describes the live release: set its `version` to the live name first.
   If the live name is already there, the entry is a draft for a release that never went live:
   rework it into the new entry below instead of adding a second one.
2. Draft the new entry at the top: `date` today in UTC, no `version`, a short `title`, and
   `changes` typed `new`, `improved` or `fixed`. Add `important` only when people must act or
   something they rely on changes. Write for the people who use Atlas: what they will notice,
   in full sentences, with no work-item codes, file names, commands or internal terms. Leave
   out what users never see (tests, docs, tooling). Nothing users would notice: no entry, say
   so, and skip to the gate.
   **Fixed feedback.** Propose the user feedback this release fixed: the `atlas-feedback`
   issues closed as completed since the live release went live (its day: the live name's
   time, else its entry's `date`), in the repository set under Settings › Administration ›
   Feedback (ask the owner when unsure):
   `gh issue list --repo <owner/name> --label atlas-feedback --state closed --search "reason:completed closed:>YYYY-MM-DD" --json number,title,body,labels --limit 200`.
   For each, add `{ feedbackId, issue, kind, title }` to the new entry's `fixedFeedback`:
   `feedbackId` from the body's `<!-- atlas-feedback:<id> -->` marker (no marker: leave it
   out), `issue` the number, `kind` `bug` for the `bug` label and `feature` for `enhancement`,
   and `title` the issue title, rewritten in plain language when it names internals. Skip an id an older entry already lists. These
   ship in the same entry: the first start of the release marks them fixed and tells each
   sender in Atlas, and an administrator may then email them (Settings › Feedback, Send fix
   notices). Show them in the approval preview as their own list.
3. Ask the owner with AskUserQuestion, the whole draft in the option preview (text written
   just before a question is not seen): "Approve and push" / "Change it" / "Release without
   notes". On approval, run
   `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/settings-ui.test.mjs`,
   commit the entry on `main`, push it to GitHub `main`, and `git fetch origin main` again so
   the gate and the release include it.

## 2. Gate

GitHub Actions is not running (billing), so this is the only gate (owner decision 2026-11-06;
on 2026-12-01 the owner kept the tests on this machine rather than in the registry task, DG-61).
Write down the full SHA of `origin/main` first; the gate tests exactly that commit, and step 3
releases only that commit:

```bash
SHA="$(git rev-parse --verify 'origin/main^{commit}')"
git worktree add --detach .claude/worktrees/release-check "$SHA"
pnpm -C .claude/worktrees/release-check install --frozen-lockfile
NODE_OPTIONS=--max-old-space-size=4096 pnpm -C .claude/worktrees/release-check check
git worktree remove --force .claude/worktrees/release-check
```

When the release has new migrations, also run the PostgreSQL suites in that checkout before
removing it (needs Docker; `pnpm check` does not run them):

```bash
pnpm -C .claude/worktrees/release-check build:managed
(cd .claude/worktrees/release-check && node scripts/test-managed-db.mjs)
```

A red gate stops the release; report the failing step. Never weaken a test to pass.

## 2a. Restore point (releases with new migrations)

Right before step 3, write down the UTC time and resolve the database this app uses. A single
PostgreSQL server in the resource group is not that mapping. Do not read the `database-url`
secret.

`infra/azure/main.bicep` publishes non-secret outputs `containerAppFqdn` and
`postgresServerName` on the deployment that created the app. Read only those:

```bash
az deployment group list --subscription "$SUB" -g "$RG" \
  --query "[].{name:name, fqdn:properties.outputs.containerAppFqdn.value, postgres:properties.outputs.postgresServerName.value}" -o json
```

If every `fqdn` is null, repeat the same fields for each deployment name. Do not print
deployment parameters:

```bash
az deployment group show --subscription "$SUB" -g "$RG" -n <name> \
  --query "{name:name, fqdn:properties.outputs.containerAppFqdn.value, postgres:properties.outputs.postgresServerName.value}" -o json
```

Keep a row only when `fqdn` is `$HOST` and `postgres` is non-empty. One such name: set `PG`
to it. None, or more than one distinct name: stop and ask the owner which server this app
uses. Do not guess.

After `PG` is set that way, or the owner has named it, confirm the server and its backup
window without printing secrets:

```bash
az postgres flexible-server show --subscription "$SUB" -g "$RG" -n "$PG" \
  --query "{name:name, fqdn:fullyQualifiedDomainName, version:version}" -o json
az postgres flexible-server show --subscription "$SUB" -g "$RG" -n "$PG" --query backup -o json
```

`earliestRestoreDate` must be older than the UTC time you wrote down. Put that time in the
report. It is the moment to restore to (point-in-time restore to a new server,
`docs/deploy-to-azure.md`, "Restoring") if the migrated database itself turns out to be wrong;
a code fault is fixed forward instead.

## 3. Release

```bash
az acr task run --subscription "$SUB" -r "$ACR" -n "$ACR_TASK" \
  --set commit="$SHA" --set subscription="$SUB" --set resourceGroup="$RG" \
  --no-logs -o tsv --query runId
```

`commit` is the SHA the gate tested (step 2). The task's first step compares it with the commit
it cloned from GitHub main and stops before building anything if they differ, which means main
moved after the gate: start again at step 1. Without `commit` the task refuses to run. The new
revision records that SHA as `ATLAS_RELEASE_COMMIT`. Pass `subscription` and `resourceGroup` too,
so the run does not depend on how a run-time value combines with the values the task was
created with.

Run this with your own `az login`: starting and polling the task needs
`Microsoft.ContainerRegistry/registries/scheduleRun/action` and `.../runs/read` on the registry.
The release role does not grant them and must not; a release identity never starts its own task.

Then poll `az acr task show-run --subscription "$SUB" -r "$ACR" --run-id <id> --query status -o tsv`
every 30 s in the background until it is `Succeeded`, `Failed`, `Canceled`, `Error` or
`Timeout` (a release takes about 10–15 minutes). Do not stream `az acr task logs` while it runs;
it does not return.

The task builds both images, migrates the database, then switches traffic only after the new
revision passes `/health/ready`, and moves traffic back if it fails afterwards.

## 4. Report

- **Succeeded:** the release name (`ATLAS_RELEASE_VERSION` of the revision now at 100 %), its
  commit, and `curl -s -o /dev/null -w '%{http_code}' "https://$HOST/health/ready"` (expect 200).
  Then set the new release-notes entry's `version` to the release name (and its `date` to the
  release name's UTC day if they differ), rerun the Settings test above and commit it on
  `main`. It ships with the next release; until then About Atlas shows the unnamed newest
  entry as the running release.
- **Anything else:** `az acr task logs --subscription "$SUB" -r "$ACR" --run-id <id> | grep -v -i "token\|password\|secret" | tail -60`,
  the failing step, and whether production changed. A failure before the traffic
  switch leaves production on the previous release.

Going back to the previous release, only when the owner asks and only if the release added no
migration: the previous revision of this same app stays active with 0 % traffic, so
`az containerapp ingress traffic set --subscription "$SUB" -g "$RG" -n "$APP" --revision-weight <previous>=100 <current>=0`.
That previous revision is the one this release just replaced. It is not the decommissioned
host. After a release with a migration, never switch back: the previous version requires the
exact old schema, so its readiness fails, its migrate and backup jobs refuse to run, and it
cannot read content kinds the new version created. Fix forward with a new release
(`docs/managed-deployment.md`, "Forward fix otherwise"; the add-only exception there is the
owner's call, never this command's).
