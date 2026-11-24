---
type: "Roadmap Item"
title: "Story resolver, references and the session manifest"
description: "Resolve a story into a permission-checked, bounded graph (linked sections to depth and size budgets, cycle detection, restricted and withdrawn placeholders), record follow-mode pins at save, add the story kind to the part-change notifications, and produce a per-session manifest that fixes the resolved revision set when a session opens and applies access revocation at once."
tags: ["roadmap", "DG-288"]
timestamp: "2026-11-24T12:00:18Z"
status: "done"
depends_on: ["DG-287"]
effort: "M (4–5 days)"
mcp: "follow-up DG-227"
priority: "P1"
---

# Story resolver, references and the session manifest

## Goal

Resolve a story into a permission-checked, bounded graph (linked sections to depth and size budgets, cycle detection, restricted and withdrawn placeholders), record follow-mode pins at save, add the story kind to the part-change notifications, and produce a per-session manifest that fixes the resolved revision set when a session opens and applies access revocation at once.

## Why it matters

Owner decisions S9, S14, S15 and S22: live references with automatic updates, revisions fixed per session, revocation enforced immediately, notes readable by everyone who can read. Present, Explore, the handout and MCP all consume the manifest, so its contract decides whether the modes behave identically.

## Milestones

- [x] Resolver with budgets, cycles and placeholders over the follow-publication resolver; restricted parts reveal nothing beyond the authored fallback (test).
- [x] Session manifest route returns the fixed revision set, notes per S15 and a capability list per scene; a revocation during a session replaces the scene with a placeholder on the next request (DB test).
- [x] Story kind in PART_KINDS: part-republished and part-withdrawn reach story owners with the linked section named (DB test).
- [x] API contract rows and schema entries added; policy decision count per manifest measured and recorded.

## Linked research

- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)
- [RS-26](/Research/RS-26-story-platform-investigations/topic.md)

## Commitment

Approved roadmap commitment: the owner approved the storytelling delivery plan ([delivery plan](/Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-31-storytelling-delivery-plan.md)) on 2026-10-31 (decision S23). The item stays planned until it is briefed and starts only after RS-26 studies 3 (source compatibility and publication impact) and 6 (cross-asset permissions and revocation) have closed. Phase 1, second item; DG-289 and DG-294 wait for it.

## User problem and resulting behaviour

A story points at things it does not own: a linked section published by a colleague, a diagram, a document section, an image. The author wants those references to stay live so nobody recreates assets (S9), the presenter wants the story not to change under them in the middle of a conversation (S14), and the platform must never let a story show a reader something they may not open (concept §10). Today the document reference layer does this for Markdown documents ([document-resolution.mjs](../../../../server/managed/document-resolution.mjs): views `revision-live`, `revision-pinned`, `publication-live`, `publication-approved`), but it knows no story, no section and no session.

After this item:

- Saving a story records, for every linked section and every referenced asset, the follow-mode pin the document layer records for documents (DG-137): the approved publication followed live, or a pinned version when the author pinned it.
- Resolving a story walks linked sections to the same budgets documents use today, `includeDepth` 3, `embeds` 60, `resolvedBytes` 2,000,000, `sourceBytes` 4,000,000 ([document-references.mjs:335](../../../../server/managed/document-references.mjs)) and at most 99 pins per source ([document-resolution.mjs:124](../../../../server/managed/document-resolution.mjs)), rejects direct and indirect cycles, and marks each node `ok`, `restricted`, `withdrawn`, `missing`, `cycle`, `too-deep` or `over-budget`. A restricted or withdrawn node carries only the authored fallback text and no title, thumbnail, notes or child (concept §10, authoring §7).
- Opening a session (Present, Explore, rehearsal, handout) asks the server for a **session manifest**: the story at one revision or publication, every linked section and asset at the revision resolved at that moment, the reader explanation for every scene, presenter notes for every scene (S15: everyone who can read can present, so notes are in the manifest for every reader), and per scene the capabilities the reader's permissions allow (open the asset natively, show the fallback only, nothing). The manifest never changes within a session (S14); a new session resolves afresh.
- A loss of access during a session is applied at once (S14, G-REVOCATION): the next request for that scene's content answers with the placeholder, and a running session that re-reads the manifest sees the scene turned `restricted`. The browser side of "at once" is DG-289's job (no cached title or thumbnail survives the placeholder).
- When a linked section's source is republished or withdrawn, the owners of every story that links it receive the existing `part-republished` or `part-withdrawn` inbox event, naming the section (S9: inform, never gate).
- Nothing about a session is stored on the server (S16): the manifest is computed on request, logged only as a count and duration, and carries no identifier a later request could resume.

## Scope

1. **Reference recording at save.** The story compiler's `references` stage (DG-287 structure) lists linked sections (`story:<id>#section:<id>`), diagram, illustration, document excerpt and image targets; the save path records them through the document reference services the way `::include` and `::diagram` targets are recorded ([document-references.mjs:341](../../../../server/managed/document-references.mjs) `EMBED_DIRECTIVES` grows by `section`; study 3 may instead define a story-specific directive). Approval refuses a story whose linked section is a draft (as D11 refuses draft parts).
2. **Resolver.** `server/managed/story-resolution.mjs`, a pure module over the store interfaces the document resolver uses; input story structure + reader + view; output a resolved graph with node status, budgets charged and a diagnostic list in the `references` stage (L-301..L-303 codes gain story-specific siblings for `section` targets). Repeated instances of one source section resolve once and are instantiated per instance id.
3. **Exit compatibility (study 3, S22).** A linked section's declared exits are matched against the source's current exits at resolution; a missing exit yields a `references` diagnostic and the consumer's connection from that exit is suspended (the scene shows "this path is no longer offered"), never silently retargeted (authoring §7).
4. **Session manifest route.** `GET /api/v1/stories/{id}/manifest?view=revision-live|revision-pinned|publication-live|publication-approved` returns `{ story, title, revisionId, publicationId, resolvedAt, scenes[], sections[], routes[], connections[], diagnostics[] }` (amended 2026-11-06: the response carries no `view`, since the caller knows the view it asked for and each readable scene's `revisionKind` tells draft from publication; presenter notes and capabilities move onto each readable scene, so the top-level `notes[]` and `capabilities[]` are gone and a placeholder carries neither; each readable scene also carries `revisionKind`, `draft` or `publication`, so the slide adapter can show a Draft strip; the one typed contract is `src/story-player/manifest.ts`); read-only; `Cache-Control: no-store`; errors per the contract (`docs/managed-platform-contract.md`, 404 non-leaking). A `publication-approved` view uses the approval's recorded dependency set (concept §10).
5. **Scene content fetches.** Every per-scene fetch the adapters later make (DG-290) authorizes the owning revision again at the resource boundary, so a revoked asset fails there regardless of the manifest held in the tab (concept §12).
6. **Notifications.** `PART_KINDS` at [notification-services.mjs:166](../../../../server/managed/notification-services.mjs) gains `story`; the events name the source story, never the changed section (owner decision 2026-11-06, no schema change), and an entry is withheld from an owner who may not read the source (study 3).
7. **Contract and schema.** Rows for the manifest route and the events in `docs/managed-platform-contract.md`; schema entries regenerated.
8. **Measurement.** The DB test records the number of policy decisions and store reads per manifest on the pilot story and on the RS-26 study 8 representative story; the numbers go into study 8's report, not into this item as budgets.
9. **Check mode.** The resolver runs over a story without creating a session manifest and returns, per route, the readiness classes DG-295 lists (unavailable, restricted for a named reader, over budget, unreachable stop) as data; nothing is written, no session is opened. DG-295's report is a view over this call.

## Exclusions

- Navigation, return stacks, tab state: DG-289. Rendering of placeholders in the stage: DG-290. The studio's impact view and the breaking-change refusal at approval: DG-294. Readiness report: DG-295.
- Per S16 no session row, no progress, no resume token, no analytics. Per S12 no guest principal in the manifest. Per S17 no external-frame state in the manifest. Per S18 nothing for offline delivery beyond what the PDF (DG-226) reads from the same resolver.
- Document embeds of story parts (`::scene`, `::story` thumbnails in documents): DG-224 (amended).

## Dependencies and blocking decisions

- Items: DG-287 (story structure and ids), DG-137 (pins, done), DG-139 and DG-160 (reference picker and part references, done), D5 views and D9/D10 placeholders of the document reference layer (shipped).
- Studies: RS-26 study 3 (the exit-compatibility rule and whether `section` is an embed directive or a story directive) and study 6 (the per-scene capability list and the exact server-side meaning of "at once" relative to the 10-minute browser check and the delegated-access deviation in G-REVOCATION) are closed (2026-11-06).
  - Study 3 decision ([note](../../../Research/RS-26-story-platform-investigations/notes/2026-11-06-study-3-section-compatibility.md)): DG-288 resolves linked sections through the follow model, and DG-294 checks a section's interface (section id and exit names) at the source story's approval against its previous publication: an added exit, changed scenes or a rename with an exit alias are accepted; a removed exit or section without an alias is refused with a reason unless published as a new story; Trash gives consumers a `withdrawn` placeholder and the existing part-withdrawn event, restriction gives a `restricted` placeholder and no event, and a compatible republish sends linking story owners an informational part-republished entry, never an Apply gate; `section` is a `story:` front-matter reference recorded in `reference_edges`, not an embed directive.
  - Study 3 consequence: scope 1 does not grow `EMBED_DIRECTIVES`; the story kinds join `PART_KINDS` and the part-event recipient query (today `d.kind='doc'` only) in `server/managed/notification-services.mjs`, the DG-132 move lockout counts stories that link a source, the story kind declares `references: "follow"`, and the story placeholder gets its own wording instead of "Last approved title shown". Scope 6's neutral "a linked section" inbox entry is replaced by the shipped rule: an entry the owner may not read is withheld (not listed, not counted).
  - Study 3 consequence: repeated instances charge one embed each, the source text once per distinct revision and resolved bytes once per distinct (revision, section), which confirms the budget assumption.
  - Study 6 decision ([note](../../../Research/RS-26-story-platform-investigations/notes/2026-11-06-study-6-session-manifest.md)): DG-288 fixes the revision set at session start (alternative (a)), re-authorizes every scene fetch at the resource boundary, replaces unreadable scenes with placeholders that carry only the scene id, a status and the author's fallback text, and applies a recorded loss at the reader's next request: losing the story's own folder closes the session, losing a scene's folder turns that scene into a placeholder while the rest continue; notes are part of the story and follow its read permission (S15); the browser's window for a scene already on screen is U3 and blocks DG-289's tab test, not DG-288.
  - Study 6 consequence: per-scene capabilities are `show` and `open-in-atlas` for readable asset scenes, `show` for text and demo-frame scenes, fallback only for restricted ones; video stays provisional until study 7. A restricted scene's notes are dropped with its content. A loss the directory detects first reaches Atlas within the 10-minute browser check, or at the next sign-in under the delegated-access deviation.
- Owner decisions: S9 (notify only), S14 (fixed per session, revocation at once), S15 (notes for all readers), S16 (nothing stored), S22 (full reuse: nested, inputs, exits, repeated), P37 (everyone who can read may present).
- Platform window (no longer blocking this item, study 6): the server applies a recorded loss at the next request, which this item's revocation test asserts. The browser window in `docs/managed-platform-contract.md` line 103 ("within the eventual agreed window") is owner question U3, awaiting owner with options next step and at the latest 10 minutes (study recommendation), a check about once a minute, or next step only; it is recorded in G-REVOCATION before DG-289's tab test is written.

## Module boundaries and contracts

- New pure module `server/managed/story-resolution.mjs` (+ `.d.mts`); imports the store interfaces and `document-resolution.mjs` helpers, never Vite middleware or the filesystem services (`server/managed/` boundary).
- New route file `server/managed/routes/story-manifest.mjs` registered in `routes/index.mjs`; reads only; CSRF not needed (GET).
- `server/managed/notification-services.mjs`: `PART_KINDS` and the event payload for `story`.
- `server/managed/story-compile.mjs` (DG-287): the `references` stage lists story targets.
- Contracts: manifest JSON shape in `schema/managed-api.v1.json` (`StoryManifest`); event payload documented beside `part-republished`; L-3xx codes for sections in the diagnostics list.
- Server enforcement: permissions per node at resolution; approval refuses drafts; budgets refuse rather than truncate; the placeholder shape is the only thing a restricted node returns.

## UI states and recovery

No new UI. What becomes visible through later items:

- The placeholder node (consumed by DG-290): neutral text "Content unavailable" plus the authored fallback, identical for restricted, withdrawn and missing to a reader who lacks access; distinguished for the owner in the studio (DG-293).
- Diagnostics in the preview page and at save: `references` entries for sections, with the repair hint "pin an older version or remove the link".
- Inbox events: the existing inbox rows, with "story" as the container kind.
- Failure: a manifest request that hits a budget returns 422 with the diagnostic list; the client shows the readiness state (DG-295) rather than a half story.

## Acceptance criteria

1. A story linking a section at depth 4, or resolving past 60 embeds, 2,000,000 resolved bytes or 99 pins, returns the same statuses the document resolver returns for the same budgets, and nothing below the refused node is read (database test asserting store read counts).
2. A direct cycle (A links B links A) and an indirect one through three stories each produce one `cycle` status and one diagnostic, and the manifest still returns the rest of the story (database test).
3. For a reader without access to a linked section's source, the manifest contains for that section exactly `{ id, status: "restricted", fallback }` and no title, thumbnail, notes, scenes or exits (database test comparing the JSON keys).
4. Two sessions opened before and after a republish of a linked section receive different `resolvedAt` and section revision ids; re-reading the first session's manifest with its `revisionId` and `resolvedAt` is not possible, because no session identifier exists (database test: the route has no session parameter).
5. After the test revokes folder access, the next scene fetch answers the placeholder and the next manifest for the same story shows `restricted`, within the same test transaction (database test). The browser-side cache behaviour is DG-289's criterion.
6. Notes are present in the manifest for a reader with read access only, and absent for nobody who can read (database test, S15).
7. A republish of a source section creates `part-republished` for the owner of each linking story, naming the source story (owner decision 2026-11-06); the entry is withheld from an owner who may not read the source (study 3) (database test).
8. Approval of a story whose linked section is a draft is refused with the existing draft-part code (database test).
9. The manifest route appears in `docs/managed-platform-contract.md` and the schema; `pnpm check` passes with regenerated schema.
10. Policy decisions and store reads per manifest for the pilot story and the study 8 story are printed by the DB test and copied into the RS-26 study 8 note.

## Verification and evidence

- Local: unit tests for `story-resolution.mjs` with an in-memory store (statuses, budgets, cycles, repeated instances, exit mismatch).
- Database: a new managed DB suite `story-manifest` (run by `pnpm gate --db` and `node scripts/test-managed-db.mjs --suite story-manifest`) covering criteria 1–8 and 10; it needs the managed engine built (`build:managed`) like the other suites.
- Browser: none in this item.
- Hosted: one walk step `storyManifestWalk` that signs in as a reader, opens the pilot story's manifest URL through the app's API client and asserts the kind label and a restricted placeholder for a section the reader cannot open (rule one-hosted-ui).
- Production: none. The revocation timing on the live tenant is a DG-123 observation once Present exists (DG-291).

## Compatibility and migration

- The document reference tables and events are reused; no new table unless study 3 finds the embed directive model insufficient, in which case a migration adds a story reference table and the DB suite covers it.
- The DG-137 pin rules and the D5 views keep their meaning; a story's pin is a document pin on a story kind.
- Existing documents that embed `::story` (a diagram walkthrough) are unaffected; the directive name stays, the new story kind's parts get their own directive names (`::scene`, `::section`) in DG-224.
- No session data to migrate (S16).

## Risks and assumptions

- Risk: the document resolver's budgets were set for documents; a story with sixty native scenes may need different numbers. Mitigation: study 8 measures before any number is changed; this item keeps the document numbers.
- Risk: "at once" revocation competes with the delegated-access deviation in G-REVOCATION (a session continues on its last successful check when no token is held). Mitigation: study 6 states which checks are server-side positive losses (folder access removed, suspension) and are therefore immediate regardless of directory availability; the test covers those only.
- Assumption: S15 means notes travel to every reader; no separate confidential-notes field exists (concept §8 recommends a separately permissioned reference for confidential guidance; not in scope).
- Assumption: repeated instances of one section do not multiply budget charges beyond one resolution per source (study 3 confirms the charging rule).
