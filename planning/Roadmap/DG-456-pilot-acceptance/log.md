# Pilot acceptance: the steps only the owner or a live system can do Update Log

## 2026-12-31

* **Added from DG-607**: Claude Design and Open Design read an exported DESIGN.md.
* **Added from DG-609**: a real PDF brand guide with the convert service, and a real customer PowerPoint master.
* **Added from DG-611**: the owner's confirmation that folder editors may create folder design systems.
* **Added from DG-649**: the database roles phase on a live Neon project, with a password rotation and the grants phase; the owner's report of 2026-12-17 covers part of it.

## 2026-12-22

* **Added from DG-589 (retirement)**: live changes in tables switched on at a release (`ATLAS_TABLE_LIVE`), and a fresh assistant session reading table changes and handling a clash.

## 2026-12-21

* **Wording only**: the inventory milestone says steps were "handed to" pilot acceptance instead of "moved to", so the retire check (owner decision 2026-12-21: a step that says it moved must name an open item that names it back) does not read this item's own finished milestone as a move. Meaning unchanged.

## 2026-12-20

* **Added from DG-583 (retirement)**: the fresh assistant session over MCP for formula columns (add one with a condition and a date, fix a misspelt name from the diagnostics, sort by it), which needs a live hosted server and a new assistant session.
* **From DG-615 (retirement)**: no new box. The existing switch-on line for `ATLAS_TABLE_ERASURE` now also names DG-615's open conditions: shown-state entries erased with the row (DG-588), and answers in a table a person can no longer open (DG-590, or the owner accepts that an administrator erases those on request).
* **Added from DG-585 (lead call, 2026-12-20)**: two steps of the table editor that need a live system: 100,000 rows at 60 frames a second on a real machine, and a fresh assistant session defining a table's columns and views over the hosted MCP.
* **Added from DG-62 (milestones rewritten, supervisor decision 2026-12-20, option A)**: Azure region, tier and sizing measured with the load test on the live installation, together with the ten-session three-person load test against the live installation's sign-in (Production readings section). The release web image signs in only through a real identity provider, so the three-person run on the release image needs the live installation; DG-62 times a local image built from it with one person.
* **From DG-295 at its retirement**: journey 7 walked with the owner on the real app (DG-295's "Observed" verification) is owner-only and moves here as its own box, next to the live readiness check with a real external demo URL.
* **Added from DG-617 (retirement)**: the owner confirms that revoking every provisioning token does not switch SCIM off once the identity provider has written; a lead recommendation until then.
* **Added from DG-621 (retirement)**: the owner confirms the SCIM failed-authentication limit's numbers (20 a sliding minute per peer, 10000 peers remembered per replica), a lead recommendation until then. The proxy caveat is the existing trusted-proxy decision; no second box.
* **Pointer from DG-339 (retirement)**: no new box. The owner's workload sizes (DG-62 step 1; the step was tracked in DG-123 before this item) stay on the existing line, which now names DG-339 as a second source and its ten-session result (main `550dbc85e`, every route under the proposed 1000 ms p95 budget). The budget stays proposed until the owner decides.

## 2026-12-19

* **Added from DG-615 (table erasure, slice S2)**: an owner-only step: once the retention rules are approved (G-RETENTION) and a restore applies erasure receipts again (DG-615 milestone 5), the owner sets `ATLAS_TABLE_ERASURE=on`. Erasure is built switched off, like the DG-125 purge (owner decision 2026-12-19, 23:27).
* **Added from DG-400 (retirement)**: the owner confirms the SCIM provisioning-token limits (5 active; 1, 365 and 730 days), and a live check that the pilot identity provider's SCIM group push sends a group `externalId`.
* **Added from DG-294 (retirement)**: the authoring study's §12 demonstrations 2 to 5 and 7 with the owner on the real app, the item's observed evidence, which needs the owner. The live check on reusable sections was already listed.
* **Added from DG-594 (table history and restore)**: a fresh assistant session with only the hosted MCP and the served skill restores a table to an hour ago after a `dryRun` and reads one row's changes; the MCP suites prove each verb.
* **Added from DG-557**: the owner reviews the chart conversion on copies of real documents (its milestone 2), then sets the switch `ATLAS_CHART_CONVERSION=on`; the conversion job is built off by default (lead ruling 2026-12-19).

* **Added from DG-293**: whether the owner wants a per-scene conflict choice in the story studio; the studio ships the whole-story conflict state every hosted editor has (lead ruling 2026-12-19).

* **Added from DG-293 (retirement)**: creator usability sessions with the story studio, the item's observed evidence, which needs real creators.

* **Added from DG-343**: the old keys that list every tool group (production data, owner decision), the text-versus-structured-result measurement in live clients, and the owner decision on opening a diagram picture link with the personal API key (built switched off).

* **Added from DG-473**: the object-figure skill's evaluation per client kind (coding-capable, MCP-only) with a reviewer who sees only the figures, from the kit in DG-473's log; it needs real external clients and a person.

* **Added from DG-305**: a person's look at the illustration toolkit's 18 acceptance shots, against the receipts of the 2026-12-19 finding; the builder's evidence used a separate reviewer agent, not a person.

* **Added from DG-476 (figure styles on screen and in print)**: one step in "Other": a document with shader-style figures printed through a real browser's print dialog, and the owner's look at the machine proof. The walk proved print media, the render service's PDF and scene image, and the offline page.
* **Added from DG-584 (table row store and table kind)**: three steps: the nightly row dump as a scheduled Azure job with one restore drill (G-OPS; the deployment has no job or storage for it yet), the table targets through the API on production-sized hardware (Production readings; the reference run is this Mac with the database held to 2 CPUs and 4 GB), and a fresh assistant session over the hosted MCP for the table tools (Other).

## 2026-12-18

* **Added from DG-596 (formula language)**: two steps in "Owner review and judgement" (saving the conformance workbook in Excel; reading the conversion report from a production copy), one in "G-OPS" (the conversion on a production copy, then live), two in "Other" (a fresh assistant session over MCP; dark mode, phone width, paged view and PDF in a browser).
* **Added from DG-577 (source editor keeps the first typed character)**: one step in "Other": typing over a backward selection in real Firefox and Safari. DG-577 proved Chromium in the walk and read the other two from the code; this machine has no matching Firefox or WebKit build (lead decision 2026-12-18).
* **Added from DG-539 (whiteboard walkthrough and Story scene)**: one step in "Other": playing a walkthrough by touch on a real phone, in the board reader and in a Story. The walk used an emulated phone screen.
* **Added from DG-541 (whiteboard review and recovery)**: two steps in "Other": the touch review on a real phone, and the highlight, motion, focus and measured contrast on a real screen. The craft review judged still captures only.

## 2026-12-08

* **Added from DG-535 (whiteboard ink)**: the device session on a physical tablet with its pen, in "Owner review and judgement". DG-535 shipped with synthetic pen events and generated strokes only.

## 2026-12-06

* **Added from the retirement batch (lead decision 2026-12-06 under the owner's delegation of 2026-12-06)**: the look of the Design area and pickers (from DG-325, DG-329: no critic PASS was logged after their last correction); the routing evaluation with a real client (DG-304); the 192-cell comparison and the hosted 24-task guidance benchmark (DG-307, DG-333; the harness lives in the source repository); the production event-stream switch (DG-339). Already listed, so only noted: DG-81's owner steps (G-OPS), DG-382's live render proof (G-AZURE), DG-312's real mail (G-AZURE), DG-80's live drills (G-OPS); DG-371's follower and phone remote sit in DG-455.

## 2026-12-02

* **Added from DG-472 (figure model)**: the owner's review of the spike subject's named frames (Owner review and judgement). DG-472's milestone 4 asked for it; its log names no reviewer, so it is ticked on the unit tests and the human review moves here.

## 2026-11-30

* **Added from DG-401 (setup wizard, slice C1)**: the owner confirms that the first administrator is the identity of the passed test sign-in rather than a typed email address (Other section).
* **DG-399 deliverable B1 covers the negative SAML tests**: the G-IDENTITY line for them is removed. Local tests now run the real samlify validation of `@better-auth/sso` through the assertion consumer service against a provider on 127.0.0.1: unsigned, signed by another key, tampered after signing, replayed, unsolicited or answering another request, wrong audience or issuer, and XML signature wrapping (an injected assertion, a moved signature); each is refused and leaves no account. Interoperation with a real enterprise SAML provider stays here as its own G-IDENTITY line.

* **Added from DG-399 (single sign-on, deliverable A)**: the negative SAML signature tests (unsigned, foreign key, tampered, replayed), in the G-IDENTITY section; SAML stays off, every SAML route answering 404, until they pass.

* **Added from DG-81 (monitoring, slice 1)**: the alert recipients and budget, an alert delivery exercise on Azure, the live checks of the log tables and queries, named owners and escalation, and the owner's answer to the lead decision on daily jobs across replicas (G-OPS section).

* **Added from DG-64 (moved from DG-78)**: a full `/release` under the narrower deployer role (G-AZURE and G-DEPLOYMENT section). DG-78's other live steps (private endpoints, live what-if, monthly cost) were already here.

* **Added from DG-474, DG-113 and DG-393 (prepared before their retirement)**: a live figure's frame time on a named real phone (Other); DG-113 step 4, the MCP client config and the diagram skill on the hosted endpoint with a personal API key (Other); the edition template's smoke step on a working Docker engine, and its push and deploy-by-digest steps after a registry push (G-AZURE and G-DEPLOYMENT).
* **Moved from DG-397**: the Google browser leg of personal sign-in (a real Google OAuth client, invited and uninvited address). DG-397 retires with it named as a gap.
* **Added from DG-402 (deploy kit)**: the compose rollout on a real Docker engine, the Azure rollout of the neutral edition to a test environment, an edition registry-task run (checking that it runs the copied release scripts), in the G-AZURE and G-DEPLOYMENT section; a backup run and restore on both edition targets, in the G-OPS section.

* **Added from DG-471 (line figures)**: the owner's review of the line figures' contact sheet and of the recorded known limit (0.5 px lines lighter on ordinary-resolution screens); every other DG-471 check ran locally, including the hosted browser walk.

## 2026-11-29

* **Added from DG-465 (story render first call)**: a live cold first call of the story verb render answers within the 45 s long-call budget and the production proxy lets that answer through (Production readings section).

## 2026-11-24

* **Initialization**: Created roadmap item [item.md](item.md).

* **Created and filled (2026-11-24, supervisor session)**: owner decision 2026-11-24 in chat: the pilot acceptance item DG-123 never existed in this bundle (it stayed in the source repository at the 2026-11-15 import; its tag is only reserved in the registry), so it is created here. Inventory of 77 steps built from every tracked mention of DG-123. Live references repointed to DG-456: `.claude/CLAUDE.md`, both copies of the next-wp skill, `plans/current.md`, `plans/execution-guidance.md`, six `docs/` pages and the text of 14 active items. Logs, retired items and research notes keep "DG-123" as written history; read it as this item.

* **Added from DG-61 (release workflow pins)**: a run with the release workflow's SHA-pinned actions once the owner re-enables the GitHub workflows (G-AZURE and G-DEPLOYMENT section).

* **Added from DG-79 and DG-61 (release commit)**: a release records the real commit, and `/release` step 3's migration diff and previous-version check resolve it (G-AZURE and G-DEPLOYMENT section).

* **Added from DG-390 (builder image)**: the S1 comparison run on a second machine (reproducibility across machines), which one Mac cannot show (Other section). The registry push stays with DG-391.

* **Added from DG-391 (release scripts)**: the real release push to GHCR, the multi-platform build from 1.0.0 and the first run of the release-artifacts workflow on a fresh runner (G-AZURE and G-DEPLOYMENT section). The throwaway local-registry proof stays with DG-391.
