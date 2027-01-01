---
type: "Roadmap Item"
title: "Pilot acceptance: the steps only the owner or a live system can do"
description: "One list of every acceptance step that no local check can prove (owner judgement, corporate approval, a live Azure server, real Entra groups, production readings), each named with the item it came from, so finished items can retire and nothing the owner must do is lost."
tags: ["roadmap", "DG-456"]
timestamp: "2026-12-31T12:15:00Z"
status: "active"
milestone: "Alongside"
mcp: "n/a: an acceptance checklist, no hosted capability"
---

# Pilot acceptance: the steps only the owner or a live system can do

## Goal

One list of every acceptance step that no local check can prove (owner judgement, corporate approval, a live Azure server, real Entra groups, production readings), each named with the item it came from, so finished items can retire and nothing the owner must do is lost.

## Why it matters

Items retire as soon as their milestones are met and gates are green (owner decision 2026-10-11); their owner-only and live steps move here. The earlier pilot acceptance item (DG-123) stayed in the source repository at the 2026-11-15 import, so moved steps had nowhere to land in this bundle (owner decision 2026-11-24: create it here).

## Milestones

- [x] Inventory: every step that another item's log or text handed to pilot acceptance (formerly DG-123) is listed here with its source item, grouped by gate (owner review, G-AZURE, G-IDENTITY, G-DEPLOYMENT, G-OPS, production reading).
- [x] Live instructions point here: CLAUDE.md, the next-wp skill, the plans and docs that name pilot acceptance cite this item instead of DG-123.
- [ ] Each listed step is done by the owner or on the live server and ticked with its evidence (date, release, finding), or dropped by an owner decision with a date.

## Inventory

Each line is one step that an item moved to pilot acceptance (formerly named DG-123). The source tag names the item whose log, text or Docu record moved it.

### Owner review and judgement

- [ ] A pilot presales user confirms figure fidelity and the override note's wording on a real solution design (from DG-138)
- [ ] The owner reviews a real customer PDF saved in Chrome and Edge, including the real print dialog and dark mode (from DG-141, DG-226)
- [ ] The owner reviews screenshots of the corporate template's preview page (from DG-222)
- [ ] The owner reviews the before and after look captures of the calm flow lines and the calm organization look (from DG-242, DG-244)
- [ ] The owner confirms the corporate theme 1.0.0 colour values and the DG-323 parity screenshots, and the look of the visual editor (from DG-323, DG-328)
- [ ] The owner reviews the board and pages of the Atlas project for design fidelity against the concept board, with screenshots (from DG-263)
- [ ] The owner confirms that release notes come from RELEASE_NOTES, not CHANGELOG.md (from DG-263)
- [ ] The owner answers the editing behaviours of the product page that were built as supervisor defaults (from DG-257)
- [ ] The owner confirms the read-limit numbers (4 concurrent, 500 waiting, 60 s) for attached images (from DG-151)
- [ ] The owner decides workload sizes for the load test, so the proposed 1000 ms p95 budget can be confirmed; DG-339's ten-session run of 2026-12-20 on a development machine kept every route under it (highest 791 ms) (from DG-62, DG-339)
- [ ] The owner decides HSTS subdomain scope, icon allowlist, media cache lifetime, `/api/version` contents and the prompt-injection stance (from DG-64)
- [ ] The owner decides which proxies the sign-in limiters trust for the client address: behind the edition kit's proxy or the Azure ingress every client shares one bucket, so one client can throttle every sign-in, the break-glass sign-in included (accepted risk until then; `docs/managed-threat-model.md`, password guessing row) (from DG-64)
- [ ] The owner confirms the corporate decisions that are still open (retention, operations and the other named gates) and records each with its accountable owner (from DG-71, DG-65)
- [ ] Three colleagues not briefed on the pilot story find the takeaway, enter a topic, return and name the next action, on desktop and phone, and the result is written as a finding (from DG-292)
- [ ] The reviewer of 2026-11-20 gives the steps for "Inspect does not work" on the story map, and the report is reproduced or closed (from DG-385)
- [ ] A real presenter on a projector uses an outside demo, and the demo framing against a real outside site is observed (from DG-290, DG-291)
- [ ] A live readiness check on a story with a real external demo URL, if the owner asks (from DG-295)
- [ ] Journey 7 (a presenter checks readiness before a session and recovers during it) walked with the owner on the real app and recorded in the DG-295 log (from DG-295)
- [ ] A live follow-up on the owner's story, if the owner asks (from DG-296)
- [ ] A live check of a shared story link, if the owner wants one (from DG-292)
- [ ] A live check on the reusable sections, if the owner asks (from DG-294)
- [ ] The owner performs the authoring study's §12 demonstrations 2 to 5 and 7 (shared sections: create, reuse, personalise, republish, copy) on the real app, and they are recorded as a finding (from DG-294)
- [ ] The revocation timing on the live tenant is observed once Present exists (from DG-288)
- [ ] The owner reviews the design of the story studio (from DG-293)
- [ ] The owner says whether a per-scene conflict choice is wanted in the story studio (Keep mine or Use theirs per scene); it ships with the whole-story choice every hosted editor has (from DG-293, lead ruling 2026-12-19)
- [ ] Creator usability sessions with the story studio as the studio design §12 asks (completion, misclicks, mistaken ownership edits, unexpected navigation, recovery success), recorded as a finding; usability targets are set after the first sessions (from DG-293)
- [ ] The owner's own recording for the story pilot is made (from DG-225)
- [ ] The owner reviews the named frames of the spike subject, the line compute store figure model (the assembly at a quarter, a half and three quarters and the hero in its click state, from `illustration_preview` with that model as `figure`); the unit tests prove them deterministic and correctly ordered, no person has looked at them (from DG-472)
- [ ] The owner approves the look of the Design area's read screens and of the story and document design and theme pickers against the approved prototype, from the screenshot sets of `designAreaWalk` and `designPickerWalk`; no design-critic PASS was logged after the last correction of either item (from DG-325, DG-329)
- [ ] On a physical tablet with its pen, the owner draws 10 strokes and erases 10 on `wb-representative` with the palm resting: no stray marks, frame intervals within the stylus target by camera count, the pen feels right, and Smart assist fits strokes drawn by hand; recorded in a finding (from DG-535)
- [ ] On the reference Android tablet, the whiteboard tablet session of launch row G2 as its [run sheet](/Research/RS-40-atlas-whiteboards/outputs/2026-12-19-whiteboard-tablet-run-sheet.md) describes: 40 measured cold opens per board and theme, the finger and pen gestures 20 times each, and the pen latency counted on 240 fps footage; the owner then sets the tablet thresholds from the numbers, recorded as a product call (from DG-544)
- [ ] On the deployed release, the whiteboard journey, its MCP twin, live and approved routes and the render-backed thumbnails, Story PDF and board export, with three real accounts, as the [deployed-build run sheet](/Research/RS-40-atlas-whiteboards/outputs/2026-12-19-whiteboard-deployed-run-sheet.md) describes (launch rows G5 to G8; proven locally by the walk and the DB suites) (from DG-544)
- [ ] The paired first-use study with six people, run by the owner or a named facilitator with the [study kit](/Research/RS-40-atlas-whiteboards/outputs/2026-12-19-whiteboard-paired-study-kit.md) and the two content sets; the result sheet and the owner's call on any missed target go into a finding (launch row G14) (from DG-544)
- [ ] The owner reads the whiteboard launch release notes, starting from the [draft](/Research/RS-40-atlas-whiteboards/outputs/2026-12-19-whiteboard-release-notes-draft.md), and answers its three points (merge named as shipped, a missed study target, an unmeasured tablet) (launch row G15) (from DG-544)
- [ ] The owner opens and saves the formula conformance workbook once in Microsoft Excel, so its cached values are Excel's own; then the cached-value reader is written and the conformance test re-runs against them (98 % or more, every difference listed) (from DG-596)
- [ ] The owner reads the chart formula conversion report from a copy of production before the conversion runs in production (from DG-596)
- [ ] The owner confirms the SCIM provisioning-token limits: at most 5 active tokens, valid 1 to 730 days, 365 by default; an answer changes two constants, the server's (`server/managed/provisioning-tokens.mjs`) and the screen's (`PROVISIONING_TOKEN_RULES`, `src/settings/provisioning-client.ts`), and the contract's numbers (from DG-400)
- [ ] The owner confirms the SCIM failed-authentication limit: 20 failed token checks per TCP peer in any sliding minute, then 429 with Retry-After, at most 10000 peers remembered per replica (lead recommendation; `SCIM_FAILED_AUTH_LIMIT` in `server/managed/identity-port/scim.mjs`). Behind a proxy every client shares the proxy's bucket until the trusted-proxy decision above is made (from DG-621)
- [ ] The owner confirms that SCIM stays in use once the identity provider has written: revoking or expiring every provisioning token does not switch admission back to single sign-on alone (lead recommendation; `createScimUse` in `server/managed/provisioning-tokens.mjs` reads any token's `first_write_at`, revoked and expired ones included) (from DG-617)
- [ ] The owner confirms that folder editors may create folder design systems (from DG-611)

### G-IDENTITY (real Entra, groups, sign-in)

- [ ] Sign-in with the organization's Entra works live, including from outside the corporate network and with a session surviving a deploy of a new release (from DG-72)
- [ ] An invitation sign-in works with real Entra and Microsoft Graph, and the Mail.Send consent is given once in the corporate tenant (from DG-130)
- [ ] Offboarding takes effect within the measured and agreed revocation window, with the security and identity co-sign-off recorded (from DG-73, DG-71)
- [ ] A real organization Entra company group is granted on a folder and seen enforced live in a second session (from DG-56, DG-73)
- [ ] Real directory behaviour is checked: group membership removal, account deletion and guest conversion (from DG-73)
- [ ] The real administrator group is confirmed in the live directory (from DG-80)
- [ ] The security sign-off for the hosted MCP endpoint (G-HOSTED-MCP) is recorded (from DG-82)
- [ ] Google sign-in on a personal sign-in deployment works in a browser with a real Google OAuth client: an invited address gets an account and an Atlas session, an uninvited one is refused and leaves no account (from DG-397; the browser proof covers password, passkey, sign-out, invitations and account deletion, but no Google client exists for tests)
- [ ] SAML single sign-on works with the organization's real enterprise SAML identity provider: metadata exchange, a signed assertion with the groups attribute, an admitted and a refused person (from DG-399; the negative tests against a local provider are covered by deliverable B1)
- [ ] Before a personal sign-in deployment turns email and password owner-only, the owner checks who still signs in with a password (the query in `docs/managed-identity.md`): those people keep only a passkey they registered, because Google under the same address is refused and no migration path is built (from DG-509, owner 2026-12-01: accept, pilot note)
- [ ] With the pilot's identity provider, its SCIM group push is checked to send a group `externalId`: Atlas matches the admission and administrator groups on `externalId` only, so without it nobody is admitted through single sign-on while SCIM is in use (the only sign is the `scim-group-unmatched` log line) (from DG-400)

### G-AZURE and G-DEPLOYMENT (live server, ingress, deployed checks, releases)

- [ ] The database and Key Vault move off public endpoints once IT allows a private network (from DG-78)
- [ ] A what-if of the infrastructure template against the live resource group reports no changes (from DG-78)
- [ ] A deploy with the reference Azure kit runs under the narrower deployer roles instead of Contributor on the resource group: after a redeploy with both release identity IDs (which needs Owner or User Access Administrator, to create the roles) and removing the old Contributor assignments by hand, a deploy passes with the three custom roles assigned per resource, never on the restore job. The same run settles what the template could not: whether `az containerapp list --resource-group` lists every app with the group-wide read alone, whether an update needs the secret-list actions, and whether a first run fails while the new assignments replicate (rerun then). The image a release identity sets on `atlas-migrate` still runs in the next restore; that residual stays with the operator's 15-minute session and signing out (`docs/managed-deployment.md`, "The release role") (from DG-64, moved from DG-78)
- [x] Closed by owner decision 2026-12-05 (DG-553): a release no longer runs on a live path; it publishes images locally and `pnpm release` refuses without a green proof stamp for the exact commit (from DG-61)
- [x] Closed by owner decision 2026-12-05 (DG-553): a release no longer deploys, so no registry task records a commit on a revision; the release record and manifest name the commit. Former check: a release records the real commit, and `/release` step 3's migration diff and previous-version check resolve it (from DG-79, DG-61; the same run answers what DG-61 could not check locally: whether the registry's clone keeps `.git`, whether the `azure-cli` step image has `git`, and how a run-time `--set` combines with values given at task creation. The commit step fails closed if either of the first two is missing)
- [ ] When the owner re-enables the GitHub workflows, a run uses the release-artifacts workflow's SHA-pinned actions (the deploying release workflow was deleted, owner decision 2026-12-05, DG-553) without a resolution error (from DG-61)
- [ ] On a live installation, a deliberately broken deploy of a release without a database change returns traffic to the previous version with no saved work lost (from DG-79)
- [ ] The ingress rate limit in front of `/mcp` is set and checked on the deployed server (from DG-82, DG-64)
- [ ] Every security check against a deployed environment is run (from DG-64)
- [ ] The MCP client check runs against the deployed server (from DG-82)
- [ ] Claude Code and Claude Desktop are checked against the new tool schemas and per-key groups on the live server (from DG-334)
- [ ] A fresh Claude Desktop key with the Stories group ticked creates, validates and renders a story, and the approval card shows the title (from DG-383)
- [ ] A Claude session with the tools and the skill drafts the pilot's slides 1 to 5 with zero errors in two rounds or fewer (from DG-227)
- [ ] The live evaluation through document_validate on the deployment is run (from DG-384)
- [ ] The hosted proof of the render service is run on a live installation running a release that contains it (from DG-382)
- [ ] The warm PNG render timing on the deployed render service is measured (from DG-226)
- [ ] The convert service size (planned 8 vCPU and 16 GiB) is measured on Azure, and its traffic is watched during a live import (from DG-388)
- [ ] A file import works on the live Azure server (from DG-131)
- [ ] Outbound reachability from Azure Container Apps for fetching a real public page is confirmed, with organization IT approval if needed (from DG-283)
- [ ] A plain click on a project page's Atlas link is checked on an https deployment (from DG-283)
- [ ] The earlier Azure address and real refusing outside sites behave the same on the deployed server (from DG-318)
- [ ] The live check of the bell, Used in and the Updated marker is done on a live installation running a release that contains it (from DG-143)
- [ ] Databases that applied the old migration 026 are reset, and the migration 030 checksum note on old development databases is handled (from DG-143, DG-145)
- [ ] The live check of promote, caption, approval into Public, Used in and no promote on a private copy is done (from DG-145)
- [ ] Migration 068 is run and checked on live Azure data (from DG-240)
- [ ] Migration 069 and the backup export are checked on live Azure data (from DG-151)
- [ ] Migrations 059, 060, 063, 064 and 065 are checked on real data on a live installation running a release that contains them (from DG-297, DG-298, DG-299, DG-300, DG-301)
- [ ] The live check, on an installation running a release that contains it, of tags and the backup export with tags is done (from DG-319)
- [ ] A live check of the editing, the phone Preview tab and presenting at a section is done on the live server (from DG-147)
- [ ] A live check of the hosted walk with the solid illustration and drawing checks is run (from DG-182, DG-183)
- [ ] A live check of the Edit chart button on a live installation running a release that contains it is done (from DG-176)
- [ ] A deploy to a live installation and the comparison of production search durations with the baseline are done (from DG-245)
- [ ] The animation proof A19 is run on representative target hardware (from DG-285)
- [ ] The corporate organization pack output is checked byte-identical against the pack, outside this checkout (from DG-358)
- [ ] Real mail delivery through Microsoft Graph Mail.Send reaches a mailbox: a sharing email, a sharer's own mailbox, a fix notice from an administrator and an announcement with its test (from DG-133, DG-301, DG-309, DG-312, DG-150)
- [ ] The live PDF timing and the pilot PDF with its page count are checked on the live server (from DG-226)
- [ ] A `pnpm release` run reads and pulls the previous release's `atlas-ops` tag from a real registry and passes the upgrade check with it (the workflow rollback, `--previous-ops`); the previous release must itself contain DG-496, so the first such run follows a release built after 2026-11-30, and below 1.0.0 a failed rollback check is reported, not enforced (from DG-497)
- [ ] A real release push: `node scripts/release/release.mjs` (or its steps) pushes the four images to the public registry (GHCR) with a registry sign-in. From 1.0.0 the images are linux/amd64 and linux/arm64 through a staging registry, and the release-artifacts workflow runs once on a fresh runner after the owner enables it (from DG-391)
- [ ] The edition deploy kit's compose rollout on a real Docker engine: a candidate that fails a check is refused and the app keeps its image and the env file; a good candidate is then switched and the app answers ready and its release (from DG-402)
- [ ] The same rollout's DG-522 steps on a real engine: the candidate, publishing no port, answers `/api/version` and `/health/ready` to `docker compose exec` with the image's Node.js; a second `deploy.sh compose` started meanwhile is refused naming the first, and the lock is gone after the first ends; an edition image's `/api/version` names its `edition` (from DG-522)
- [ ] The deploy kit's Azure target rolls the neutral edition out to a test environment with the owner's go-ahead, with the same result as today's rollout script (from DG-402)
- [ ] On a live installation, a run of an edition's registry task (which deploys an already-published release) (`deploy/azure/release-task.yaml`), checking that the task runs the copied release scripts (`deploy/azure/release.sh` and the others, byte-identical to Atlas's `scripts/deploy/`) (from DG-402)
- [ ] The edition template's smoke step (`edition-template/smoke.sh`) on a working Docker engine: the built tag's throwaway `deploy/compose` stack answers `/health/ready` and is torn down (DG-393 acceptance 5; the local run stopped at a hung certificate container) (from DG-393)
- [ ] The edition template's push and deploy steps live: `push.sh` pushes a C6 tag to a registry and prints its digest, and `deploy/compose/deploy.sh` deploys by that digest; the app container's image reference equals the `<image>@sha256:` reference the script compares, so far seen only with a stubbed docker (from DG-393)
- [ ] The edition template's compose stack with its host port published and the render service's outbound route open (the local proof made both networks internal, so neither was exercised), and build step 1 with a builder pulled by its registry digest, which needs a published builder (from DG-393)
- [ ] The frozen routing evaluation of at least 20 task prompts (24 in DG-304's benchmark) runs with a real client that is signed in, and every case resolves to the intended workflow or an ambiguity question with no unrelated write (from DG-304)
- [ ] The 192-cell comparison of the coding-capable and MCP-only authoring clients (broad skill against the focused package) runs with eligible client and model identities, with the benchmark and harness from the source repository, where the frozen task set and its adapters live; this checkout holds none of them (from DG-307)
- [ ] The hosted guidance benchmark of 24 tasks runs once against the hosted server from Claude Code and Claude Desktop with recorded transcripts, at least 20 of 24 completed within two rounds, and the finding is appended to `docs/findings` (from DG-307, DG-333)
- [ ] The object-figure skill's evaluation (DG-473 milestone 5), once per client kind: a coding-capable client with the installed authoring package (1.8.0 or later) and an MCP-only client through the hosted connector each run the three one-line object briefs and the explanation brief of the kit in DG-473's log, and record client, model, version and permissions; per brief the client sends the plan message with three concepts and no file, and after confirmation the saved figure model validates with no diagnostics and its named frames are checked; a person who sees only each saved figure, in both themes, names its object; the explanation brief gets an archetype with labels. Each result goes into DG-473's evidence table; an unrun client counts as not passed (from DG-473)
- [ ] A person looks at the illustration toolkit's 18 acceptance shots (DG-305): the three samples in light and dark at 1280 and 390 px and at 4x on their joints, recaptured from an installed authoring package as `docs/findings/2026-12-19-illustration-toolkit-acceptance.md` describes, and records agree or a finding against the receipts there (a reviewer agent found no blocking problem; the storage disc stack's crowded seams are its minor note). (from DG-305)

### G-OPS (logs, alerts, backups, restore timings)

- [ ] A timed restore of the live database into a test copy meets the one-hour and four-hour targets (from DG-80)
- [ ] An operator other than the runbook's author follows the restore runbook (from DG-80)
- [ ] A live backup run is observed (from DG-80)
- [ ] The nightly table row dump (`scripts/backup-table-rows.mjs`, operations image) runs as a scheduled job on Azure into storage that outlives the job and is not the backup repository, readable only by the job and the operator; one dump is restored into a copy with `scripts/restore-table-rows.mjs` (preview, then `--apply`) and two tables read back (from DG-584)
- [ ] The owner adds a second, read-only deploy key to the backup repository, stores its private key as the Key Vault secret `atlas-backup-git-read-key`, deploys with `restoreJob=true`, and one restore preview runs through `scripts/deploy/start-restore.sh` with the operator signed out of Atlas afterwards (from DG-80; runbook 8a precondition)
- [ ] A backup run and a restore on both edition targets: compose (`deploy/compose/backup.sh` from the cron line or the systemd timer) and Azure (the scheduled `atlas-backup` job), following `docs/managed-runbooks.md` section 8 (from DG-402)
- [ ] Restore evidence for pictures on the live Azure database is recorded (from DG-74)
- [ ] The retention periods (G-RETENTION) and the operations gate (G-OPS) are decided by the owner (from DG-65)
- [ ] The log sink and its retention are set up and checked (from DG-64)
- [ ] The monthly cost is recorded next to the owner's budget (from DG-78)
- [ ] The owner names the alert recipients (`alertEmails`) and, if wanted, the monthly budget (`budgetAmount`, `budgetStartDate`); the monitoring module deploys only then (from DG-81)
- [ ] The monitoring module is deployed with the named recipients, and its outputs (the alert rule names and the workbook name) are recorded with the installation's deploy (from DG-81)
- [ ] An alert delivery exercise on Azure: an injected job failure, a missing backup, a burst of 5xx answers and refused sign-ins, directory checks without an answer, a failed probe, a failed restore test and the storage alert each reach the named recipients with their runbook section, and each clears again (from DG-81 and DG-572)
- [ ] The owner sets how often a restore test must pass (`alertRestoreTestDays`, 90 days until then; one limit, and both kinds count by themselves: a test of the documents from the nightly backup and a test restore of the database), and one `--test` run and one `--record-database-test` run on Azure are recorded (from DG-572; runbook 9h)
- [ ] On the live workspace: the scheduled query rules accept their queries and the two-day window, the `ContainerJobName_s` and `RevisionName_s` columns exist, and the wording of a failed probe in the system log matches the probe alert, and the operations workbook shows its five panels (from DG-81)
- [ ] Named service, incident and backup owners, the escalation path, maintenance responsibility, secret rotation and patch cadence: the owner fills the placeholders of `docs/managed-runbooks.md` section 10 (from DG-81)
- [ ] The owner confirms the lead decision of 2026-11-30 that daily jobs on several replicas need no lease (per-day ledger plus the rollup's advisory lock), or asks for a lease (from DG-81)
- [ ] The owner names who may read the audit record; an administrator grants each named person's own database login the read-only `atlas_audit_reader` role and they export once with the runbook's `\copy` recipe on the live server ("Read the audit record" in `docs/managed-runbooks.md`; from DG-81)
- [ ] The owner reviews the line figures' contact sheet (both themes and schemes, plate widths 320 and 960 px, 4 times crops of every junction, in RS-15 outputs) and the known limit that 0.5 px lines read lighter than their targets on an ordinary-resolution screen (from DG-471)
- [ ] The chart formula conversion (`scripts/convert-chart-formulas.mjs`, in the operations image) runs on a copy of production with its proof, then live with `--apply` as `atlas_runtime`; no cloud job runs it, an operator runs it by hand per the runbook (from DG-596)

### Production readings (measurements on the live server)

- [ ] The table targets measured through the API on production-sized hardware (`pnpm bench:tables`): at 1,000,000 rows a page under 50 ms, a filter and sort under 1 s, a sum under 1 s; 1,000 single-cell edits a second for 60 s beside 20 sharing changes a minute; this Mac with the database held to 2 CPUs and 4 GB is the reference run (from DG-584)
- [ ] One day's production p95 of statements and dbMs per route is read with the documented query (from DG-336)
- [ ] Production p95 of the navigation areas, document list, document read and project page is under 150 ms over one day (from DG-337)
- [ ] Production p95 of document save is under 250 ms over one day (from DG-342)
- [ ] The 14-day telemetry check of find holds: p50 under 1 s and no empty page with a cursor (from DG-331)
- [ ] The 14-day live p50 of workspace_tree, component_list and diagram_write is under 3 s and the image_create error share under 2 percent (from DG-332)
- [ ] The owner's real folder of more than 50 documents publishes on production in batches (from DG-341)
- [ ] A cold first call of the story verb render on the live server answers with renders, not timed-out, within the 45 s long-call budget, and the production proxy lets a 45 s answer through (from DG-465)
- [ ] The production event stream is switched on: `ATLAS_EVENT_STREAM_ENABLED` is set at a release, and an idle page then issues no periodic API reads while the stream is up (from DG-339; DG-339 stays open)
- [ ] Azure region, tier and sizing measured with the load test on the live installation, and the 10-session three-person load test against the live installation's sign-in (from DG-62)

### Other

- [ ] A document with a figure in the Dots, Pencil and Walls styles printed through a real browser's print dialog (Chrome and Safari, to paper or the system PDF printer) shows each style as itself with no visible loss, and the owner looks at the results of the machine proof (the story PDF and scene image, the document PDF and the offline page in the evidence of the walk step `figureStylesWalk`) (from DG-476)
- [ ] A live figure's frame time measured on a named real phone (canvas and published page, one and six figures), recorded with the phone's name; this machine's headless readings are in DG-474's log (from DG-474)
- [ ] The project's MCP client config (`.mcp.json`) and the diagram-authoring skill (`.claude/skills/atlas-diagram`) point at the hosted endpoint with a personal API key, and the skill's flow is checked against the hosted server (DG-113 step 4, moved there from DG-112 step 4) (from DG-113)
- [ ] The owner confirms outbound fetching from production is allowed, if IT approval is needed (from DG-283, check)
- [ ] The page-error note: a design that always fails keeps the starter check retrying on every administrator Public visit, to watch in the pilot (from DG-328, check)
- [ ] The owner confirms the lead decision of 2026-11-30 that the setup wizard's first administrator is the person whose test sign-in passed (provider issuer and subject, cleared when the sign-in settings change), replacing the prototype's typed email address (from DG-401)
- [ ] The S1 comparison across machines: `pnpm builder:parity` run on a second machine for the same pack and commit reports an identical runtime file tree, so builder output is reproducible beyond one machine's Docker cache (from DG-390)
- [ ] The owner makes the `atlas-local` package on GitHub Container Registry public (0.1.0-rc.2 published it private; the other four are public), pushes main so the README's Compose link resolves, and one person on a clean Docker Desktop (Windows or Intel, and Apple silicon) follows the README prompt with no login (from DG-528)
- [ ] In real Firefox and Safari, typing over a line selected backwards (Shift+Home, then typing) in a document's Source editor keeps the first typed character; Chromium is proven by the walk step sourceTypeOverWalk (from DG-577)
- [ ] On a real phone, a whiteboard's review by touch: hold for the place menu, "Add comment here" and "Copy link here", the menu clear of the screen edge, touch targets of the menu and the pins large enough, and no keyboard hint shown (from DG-541)
- [ ] On a real screen, a whiteboard place link's highlight and its reduced-motion form, the comment pins' tooltips and focus rings, and the contrast of a removed target's pin and of the Light highlight in both themes (from DG-541; the craft review judged stills only)
- [ ] On a real phone, a whiteboard walkthrough in the board reader and in a Story: swipe to change steps, pinch and pan into Explore, "Back to step", and the caption's "More" (from DG-539; the walk used an emulated 390 px touch screen)
- [ ] A fresh assistant session with only the hosted MCP and the served skill writes a chart's share-of-month column with `ALLROWS`, a document with `:value` and `:calc`, a whiteboard sum over named stickies, and fixes a misspelt name from the warnings (from DG-596)
- [ ] In a browser, the formula editor, the document calculation card and the whiteboard calculation card in dark mode and at phone width, and the paged view and PDF of a document with calculations; the walks proved light mode at desktop width, the paged view and PDF by unit tests of the shared renderer (from DG-596)
- [ ] A fresh assistant session with only the hosted MCP and the served skill creates a table, adds and changes rows (one paste of many rows), reads a filtered page, comments on a row, copies the table with rows and empty, and shares it as Reader; the MCP suites prove each tool (from DG-584)
- [ ] A fresh assistant session with only the hosted MCP and the served skill restores a table to an hour ago after a `dryRun` and reads one row's changes; the MCP suites prove each verb (from DG-594)
- [ ] API keys created before MCP contract 1.36.0 list every tool group: count them in production, measure what their tool list costs, and the owner decides whether they move to the default set (from DG-343)
- [ ] In Claude Code and Claude Desktop with a live key, measure whether a tool answer may carry a shorter text part when its structured result is present (the MCP specification asks for the JSON in text for older clients); Atlas changes nothing until this is measured (from DG-343)
- [ ] The owner decides whether the personal API key may open a diagram's picture link from diagram_render, as it opens a slide's and a chart's; the support is built switched off, and a yes turns the switch on and adds the address to the contract test's list (from DG-343)
- [ ] The owner reviews the conversion of older charts on copies of real documents (DG-557 milestone 2: the rendered pictures before and after, every difference resolved or accepted), then sets the server switch `ATLAS_CHART_CONVERSION=on` (from DG-557)
- [ ] Owner only: after the retention rules are approved (G-RETENTION) and a restore applies the erasure receipts again (DG-615 milestone 5), the owner sets the server switch `ATLAS_TABLE_ERASURE=on`; until then no table row is erased, whatever a caller asks (from DG-615; built switched off, owner decision 2026-12-19). Switch on only when DG-615's open conditions also hold: a row's entries in shown states are erased with the row (DG-588), and a person can see and erase their answers in a table they can no longer open (DG-590), or the owner accepts that an administrator erases those on request
- [ ] With a live hosted server and a personal API key, a fresh assistant session that has only Atlas MCP and the served skill adds a formula column with a condition and a date to a table, fixes a misspelt column name from the diagnostics, and sorts by the column; the run is recorded in DG-583's log (from DG-583)
- [ ] The table editor scrolls a table of 100,000 rows at 60 frames a second on a real machine, measured with the browser's performance panel (from DG-585)
- [ ] A fresh assistant session with only the hosted MCP and the served skill adds, changes and removes a table's columns and views with `define`, and reads the result back; the MCP suites prove each operation (from DG-585)
- [ ] Live changes in tables are switched on: `ATLAS_TABLE_LIVE=on` is set at a release, and two people in one table see each other's change within a second; until then an open table asks for the changes every 10 seconds (from DG-589)
- [ ] A fresh assistant session with only the hosted MCP and the served skill reads the table changes since its last call, writes a cell another person changed and handles `cell-changed` (from DG-589)
- [ ] A fresh assistant session with only the hosted MCP and the served skill connects Orders to Suppliers, shows Day rate, adds up Days per supplier with the proof value, and colours overdue rows; the MCP suites prove each operation (from DG-586)
- [ ] A fresh assistant session with only the hosted MCP and the served skill creates a workbook from the Suppliers and orders template without one table, renames a tab and saves it as a template for itself; the MCP suites prove each operation (from DG-587)
- [ ] A fresh assistant session with only the hosted MCP and the served skill publishes a table that shows a private source, answers "leave out", and is refused when it omits an answer; the MCP suites prove each operation (from DG-588)
- [ ] On a live Neon project, `node scripts/db-roles-managed.mjs --phase roles` with `ATLAS_DB_PASSWORD_FORMAT` unset reports `passwordFormat` `plaintext`, creates the three login roles and the password-less `NOLOGIN` audit reader with no hand-made roles, a password rotation re-runs clean, and the `grants` phase then passes (from DG-649)
  - 2026-12-17: the owner reported that the roles phase of the pull request branch worked on their Neon deploy. Not yet recorded: the report's `passwordFormat`, whether the audit reader was created without a password, the rotation re-run and the `grants` phase. The box stays open until those are confirmed.
- [ ] Claude Design and Open Design each read a DESIGN.md exported from a design system (from DG-607)
- [ ] A real PDF brand guide imports into a design system on an installation with the convert service (from DG-609)
- [ ] A real customer PowerPoint master imports into a design system (from DG-609)

## Linked research

No linked research yet.
