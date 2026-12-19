---
type: "Roadmap Item"
title: "Reusable sections: live references, nested reuse, inputs, repeated instances and maintenance"
description: "Insert a section of another story as a live reference that follows its source publication automatically: discovery through the reference picker and search, one entry and declared exits with an input schema, nested linked sections within the depth budget, the same section twice with correct per-instance return, per-instance inputs, informational notifications when the source changed, a publication-impact view for the source owner, and alias preservation or a new identity for breaking changes."
tags: ["roadmap", "DG-294"]
timestamp: "2026-12-19T17:03:53Z"
status: "done"
depends_on: ["DG-288", "DG-289", "DG-293"]
effort: "L (7–8 days)"
mcp: "in-item"
priority: "P1"
---

# Reusable sections: live references, nested reuse, inputs, repeated instances and maintenance

## Goal

Insert a section of another story as a live reference that follows its source publication automatically: discovery through the reference picker and search, one entry and declared exits with an input schema, nested linked sections within the depth budget, the same section twice with correct per-instance return, per-instance inputs, informational notifications when the source changed, a publication-impact view for the source owner, and alias preservation or a new identity for breaking changes.

## Why it matters

Owner decisions S9 and S22: references stay dynamic with notification only, no consumer Apply/Adopt gate, duplication is not the normal path, and full reuse is in the first usable release. Journey 6 depends on it entirely.

## Milestones

- [x] Insert a linked section from the picker; the story shows ownership and source; the reference resolves through the DG-288 resolver (browser test).
- [x] Nested and repeated instances return to the right place in Present and Explore (navigation unit tests on the return stack; browser tests walk one shared instance in Explore and through to its completion exit in Present).
- [x] Source republished with compatible exits: consumers use it on their next session; owners see the inbox entry; a breaking change is refused at approval unless aliases are kept or a new identity is chosen (DB test).
- [x] Publication-impact view lists consumers the owner may see; personalization inputs edited per instance in the studio.

## Linked research

- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)
- [RS-26](/Research/RS-26-story-platform-investigations/topic.md)

## Commitment

Approved roadmap commitment: the owner approved the storytelling delivery plan (RS-18 output "Storytelling delivery plan") on 2026-10-31 (decision S23). The item stays planned until it is briefed and starts only after RS-26 study 2 (nested reuse, contextual return, repeated instances) and study 3 (source compatibility, removed targets, publication impact) have closed. Owner decision S22 (2026-10-31) put full reuse — nested linked sections, per-instance inputs, exit compatibility and repeated instances — in the first release, overriding the single-level default that was recommended; this item carries that scope.

## User problem and resulting behaviour

The Architecture team maintains "How the platform works". A seller wants its "Platform essentials" sequence inside a customer story without copying slides that then go stale — the owner's words (S9): "notify me only, the whole idea is to keep references dynamic to avoid that people recreating assets over and over again."

After this item: in the source story, an editor selects a connected set of scenes and chooses **Make reusable section**; the boundary view shows the entry scene, the main continuation and the branch exits; crossing links are included, exposed as named exits, or left out, never silently pulled in; the section gets a name, purpose, declared exits (`complete` plus optional named exits), an input schema (typed text and asset-reference inputs only), an estimated duration and an audience. It is published through the story's ordinary publication review. In the receiving story, **Insert → Reuse section** opens the existing reference picker (`src/managed/reference-picker/`) filtered to published sections the person may read (no inaccessible titles, thumbnails or usage counts); **Use live section** inserts one instance card with ownership badge and source link; the author maps the exits (inserting between two connected scenes previews that the original successor becomes the `complete` destination), fills the declared inputs, and may expand the instance to inspect its route. The instance resolves the current approved publication of the source at each session start (DG-288 manifest, S14); a compatible republish flows through with one informational inbox entry per consuming story (**What changed / Open source / Preview my story**, no Apply button); an incompatible republish (exit removed or renamed, input made required) is refused at approval unless the source keeps a compatible alias or publishes under a new section identity. A section used twice, or nested inside another linked section, returns to the right origin because runtime identity is the instance path plus the source scene id (RS-26 study 2). "Make a copy" exists only as an explicit, labelled exceptional action that records provenance and allocates fresh ids; it is never the first or default choice.

## Scope

- Source side: section boundary definition in the DG-293 studio (selection → Create section → Publish as reusable), declared entry, exits, input schema, estimate, audience, thumbnail; preview with a temporary completion page; publication through the existing proposal and approval flow.
- Consumer side: picker discovery (search by title, owner, purpose; preview before insertion), insert as a live instance (follow model: latest approved publication; pin only when the author explicitly chooses, with the DG-137 pin budget), exit mapping with preview and cancel, per-instance inputs with validation ("required input missing" marks the instance incomplete; publication of the consumer is refused until filled; preview may use labelled sample data), local display label.
- Nesting and repetition: a linked section may contain linked sections within the resolver budgets (`server/managed/document-resolution.mjs`: includes nest at most 3 levels, resolved-bytes cap 2,000,000, at most 99 pinned targets); reference cycles are detected server-side and shown with the cycle path to authorised authors; the same section may be used twice in one story with distinct instance ids.
- Updates: `part-republished` / `part-withdrawn` inbox entries extended to story sections (DG-288 adds `story` to `PART_KINDS` in `server/managed/notification-services.mjs:166`); notifications aggregate per source publication, never one per scene; source drafts never propagate to published consumers.
- Compatibility at approval: the approval path validates the new publication's entry, exits and input schema against every known live consumer (impact validation); breaking changes are refused with the list of affected consumers the approver may see, or accepted when the source declares aliases for renamed exits or publishes as a new identity.
- Impact view on the source: "Used by" lists consuming stories the viewer may read, with the instance count and the exits each uses; inaccessible consumers are counted, not named.
- Explicit copy: "Make a copy (stops following the source)" with a confirmation that names the consequence, provenance recorded in the source, fresh local ids, internal edges rewritten, embedded asset references kept live, no access widening.
- Walk step `reusableSectionsWalk`.

## Exclusions

- Consumer Apply/Adopt gate, update approval queue, per-consumer pins by default (owner direction S9; duplication is never the normal reuse workflow).
- "Request a reusable section" messaging to the source owner (future collaboration affordance; must not imply an automatic send).
- Arbitrary expressions, scripting or per-slide overrides as inputs (first version: typed text and asset references only).
- Hiding, reordering or rewriting a source's internal scenes from the consumer (those are source edits, governed there).
- Cross-tenant or guest consumers (S12).
- Resolver mechanics, placeholders and the session manifest themselves: DG-288. Navigation return mechanics: DG-289. Readiness report: DG-295.
- Thumbnail rendering: DG-226 as amended.

## Dependencies and blocking decisions

- DG-288: resolver over the follow model, placeholders that leak nothing, `PART_KINDS` extension, session manifest with fixed revisions and immediate revocation (S14).
- DG-293: the studio surfaces (selection, Create section, chooser, instance card, inputs panel).
- DG-289: per-instance return stack (a direct dependency; DG-293 does not depend on DG-289).
- RS-26 study 2: instance identity, nesting depth and the return model; study 3: exit compatibility rules, removed-target behaviour and publication-impact validation; both must close before the item is briefed.
  - Study 2 decision ([note](../../../Research/RS-26-story-platform-investigations/notes/2026-11-06-study-2-nested-reuse-and-return.md)): DG-289 keeps an explicit, tab-local return stack of frames `{origin, beat, capture, routeIndex, via}` whose origin is the instance path plus the element id; Explore pushes one frame (refused at 8 frames), Return and Continue at a branch end pop one and hand its capture back to the scene, Go to, Map and a route switch clear the stack, Back restores the stack it had, a deep link starts with an empty stack and history, and a reload restores the stack from the tab only when every origin still resolves; Continue inside a reused section follows the section's own scene list, and a section that ends as a stop of the active route or enclosing section continues that sequence, its completion exit applying only when it was reached off the sequence (owner decision 2026-11-06); DG-294 names every instance by its instance path, maps exits per instance in the consumer's coordinates, keeps the include budget of 3 nested levels, and has the compiler report an exit that contradicts the route.
  - What it means here: the depth budget stays at 3 levels (the fixtures needed 2); the study's grammar proposals (`details:`, connections ending in `exit: <name>`, one completion exit name instead of both `done` and `complete`) go to DG-287 to confirm; `exit-route-mismatch` is a save-time warning, or a refusal if the owner picks the section's own exit for question 1.
- Owner decisions S9, S22, S14, S16, P29 (every asset kind exposes addressable parts through `fragments()` — sections become story fragments), DG-137 pins and D5 live/approved views.
- Blocking: none beyond the two studies; the depth budget for nested sections is taken from the existing include budget (3 levels) unless study 2 reports a different measured need.

## Module boundaries and contracts

- Section boundary, exits, input schema and instance wiring live in the story envelope (DG-287) and are compiled in `src/spec/` (React-free); the resolver in `server/managed/` (DG-288, built on `document-resolution.mjs`'s cycle, depth, budget and restricted handling) resolves instances; the studio and MCP share the same operations (DG-227).
- Server enforces: readability of the source publication per instance (reading the container never grants the source's assets), publication-time compatibility validation in the approval path (`proposal_approve` / folder publication approval), refusal codes (422 for an incompatible publication with the affected-consumer list filtered by the approver's rights), cycle and depth refusal at save.
- Notifications: `server/managed/notification-services.mjs` events `part-republished` and `part-withdrawn` for story parts, aggregated per publication; the inbox UI shows What changed / Open source / Preview my story.
- Picker: `src/managed/reference-picker/` gains a "Sections" source with the same reads and previews as documents; search uses the existing reference search.
- Runtime identity: `instancePath + sourceSceneId` (RS-26 study 2) carried in the DG-289 controller state; deep links name the instance path.
- Walk: `reusableSectionsWalk` under `walkSteps` in `scripts/tests/managed-e2e-browser.mjs`.

## UI states and recovery

| State | What the person sees and can do |
| --- | --- |
| Light / dark | Boundary view, picker rows, instance card and frame, inputs panel, impact view and inbox entries use brand-ui tokens; both themes screenshot. |
| Desktop | Instance card collapsed with ownership badge, source title, three miniatures and exit ports; expanded frame read-only with "Open source" and "Preview here"; inputs in the right panel. |
| Phone (≤ 480 px) | Insert from the outline; inputs editable; the instance's internals listed read-only; no horizontal page scroll. |
| Keyboard | Create section, picker, exit mapping and inputs operable without a pointer; the exit-mapping preview is a dialog with named options. |
| Empty | Picker with no published sections visible to the person: "No reusable sections you can read yet" with no hint of inaccessible ones; a source story with no section: Create section is the only action. |
| Populated | Instances expanded or collapsed, exits mapped, inputs filled; "Used by" on the source lists readable consumers. |
| Restricted (consumer cannot read the source publication or a transitive asset) | Instance card shows the placeholder status without title or miniature; Explore and Present show the DG-288 placeholder at that point and continue on the `complete` mapping; the inbox entry says only that a part is unavailable. |
| Failure: required input missing | Instance marked incomplete with the field named; consumer publication refused with that diagnostic; preview runs with labelled sample data. |
| Failure: selection crosses a boundary | Boundary view names the scenes and links outside; publishing the section is disabled until entry and exits are valid. |
| Failure: incompatible source publication | Approval refused with the affected consumers the approver may see and the two ways out (alias, new identity); the draft is kept. |
| Failure: source withdrawn or deleted | Neutral unavailable state on the instance and in sessions, inbox `part-withdrawn`, authorised recovery choices (replace, remove, keep as unavailable); never a stale cached publication labelled live. |
| Failure: reference cycle | Save refused with the cycle path shown to authors who may read every link in it; others see "a cycle through a part you cannot read". |
| Accidental edit of a linked section's internals | Prevented; the frame explains the scope and offers Open source; no new permission is granted. |
| Reduced motion | Expand and collapse without animation; same focus destinations. |

## Acceptance criteria

1. Boundary: in the pilot source story, a connected set with one internal branch and two exits becomes a section; a selection with a disconnected island is refused with the island named (browser test plus story diagnostic fixture).
2. Insert: the published section is found in the picker by title and owner, previewed, and inserted between two connected scenes; the preview names the original successor as the `complete` destination; cancel leaves the source byte-identical (browser test plus byte-diff).
3. No duplication: after insertion the consumer source holds one instance line with the section id and exit map; no scene body of the source is present (byte-diff test).
4. Inputs: a declared text input and an asset-reference input are set per instance; a required input left empty marks the instance incomplete and the consumer's publication is refused with that diagnostic (browser test plus DB test).
5. Twice and nested: the same section used twice and a linked section nested one level deep both return to the correct origin instance after completion and after an optional exit detour, in Present and in Explore (DG-289 unit tests on the return stack plus browser test).
6. Depth and cycles: a nesting beyond the include depth budget and a direct or indirect cycle are refused at save with the budget message and the cycle path respectively (DB test).
7. Compatible republish: the source publishes a change that keeps entry, exits and inputs; a consumer session started before the publication keeps its revision set (S14); the next session resolves the new publication; exactly one `part-republished` inbox entry per consuming story exists and it carries no Apply action (DB test plus browser test on the inbox).
8. Breaking republish: removing a referenced exit is refused at approval with the affected consumers; adding an alias for the renamed exit makes the same publication pass; publishing under a new identity passes and leaves consumers on the old identity (DB test).
9. Withdrawal: withdrawing the source publication produces `part-withdrawn` entries and the unavailable state in the consumer's studio, Present and Explore; no cached title or content remains (DB test plus browser test).
10. Impact view: "Used by" on the source lists only consumers the viewer may read and counts the rest (DB test with two principals).
11. Restriction: a consumer who may read the story but not a transitive asset of the section sees the placeholder and no title or thumbnail in picker, map, preview or inbox (DB test plus browser test).
12. Explicit copy: "Make a copy" requires confirmation that states updates stop, records provenance, allocates fresh ids and rewrites internal edges; the copy's embedded asset references still resolve live (byte-diff test plus DB test).
13. Read-only consumer: a person who may read but not edit the consumer story cannot insert; a person who may read the source but not edit it cannot publish a boundary on it (DB test; refused with the existing hosted save and publish refusals, 404 `not-found` for a save, the same as any reader's save, and the story is unchanged).
14. Authoring parity: boundary creation, insertion, exit mapping and input setting replayed as DG-227 MCP operations yield byte-identical revisions (fixture test shared with DG-227).
15. Timing: resolving a story with nested instances at the depth budget within the budgets RS-26 study 8 reports (DB measurement once budgets exist).

## Verification and evidence

- Local: envelope and operation fixtures for section, instance, exit map and inputs; story diagnostic fixtures for islands, cycles and depth.
- Database: criteria 4, 6–11, 13 and the approval-path validation in the managed DB suite (`pnpm gate --db`); a fresh worktree needs the managed engine built first (`build:managed`).
- Browser: criteria 1–5, 7, 9, 11, 12 on the hosted app, desktop and phone, light and dark.
- Hosted: walk step `reusableSectionsWalk` (publish a section in story A, insert it in story B, map exits, present B through the instance, republish A compatibly, check B's inbox entry has no Apply action).
- Production: none required; DG-456 records a live check if the owner asks.
- Observed: authoring study §12 demonstrations 2–5 and 7 performed with the owner on the real app and recorded in the item's log.

## Compatibility and migration

- No story content exists before DG-287 (S20); nothing migrates.
- Documents keep their `::include` / `::story` grammar and gain `::scene` / `::section` from DG-224 as amended (`server/managed/document-references.mjs`); a story section becomes a new addressable part through `fragments()` (P29) and a new directive is added only if the reference wizard needs it (decided with DG-224 as amended).
- Inbox: existing `part-republished` and `part-withdrawn` consumers (documents) are unchanged; stories are an additional part kind.
- Comment anchors are untouched (DG-229 adds `scene:<id>` later; anchors on a linked section's internals belong to the source).
- The diagram walkthrough and present mode are unaffected.

## Risks and assumptions

- Risk (owner-accepted scope): full reuse in the first release is the largest single slice after the studio; nested instances multiply the return-stack and resolver cases. Mitigation: RS-26 studies 2 and 3 produce the case tables the tests are written from; the item is not split further without the owner.
- Risk: publication-time impact validation needs a consumer index (which publications reference which section identity); DG-288 must provide it, otherwise breaking changes cannot be detected at approval.
- Assumption: the existing include depth budget (3) is enough for nested sections; study 2 confirms or adjusts it with a measured case.
- Assumption: the approval refusal for breaking changes is acceptable to source owners as an informational blocker with two exits (alias or new identity); the owner reviews the wording at design review.
- Risk: mixed brand templates between source and consumer — the source keeps its approved template and the consumer's brand policy validates compatibility (authoring study §7); if the policy refuses, the instance is marked, not restyled.

## Operations this item brings to MCP

This item brings one contract operation to MCP: `getStoryConsumers` (the "Used by" list of a story section). Slice S3 (2026-12-19) made it the `story` verb `used-by` (tool contract 5.23.0) and removed the planned coverage entry `story-sections`; `scripts/tests/managed-contract.test.mjs` now checks it as a covered operation of the `story` facade.
