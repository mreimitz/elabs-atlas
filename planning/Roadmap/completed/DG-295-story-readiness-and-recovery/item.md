---
type: "Roadmap Item"
title: "Story readiness and recovery: readiness check before presenting, failures during authoring and presenting"
description: "Tell an author before a session what will not work: unavailable or restricted scenes, unreachable demos, missing video, routes with unreachable stops, linked sections whose source changed or broke; and give every failure during authoring and presenting (rejected save, conflicting save, blocked demo, revoked scene) a visible state and a way back that keeps the story going."
tags: ["roadmap", "DG-295"]
timestamp: "2026-12-20T07:50:27Z"
status: "done"
depends_on: ["DG-291", "DG-292", "DG-293", "DG-294"]
effort: "S (2–3 days)"
mcp: "n/a: readiness check in the viewer, no new capability"
priority: "P1"
---

# Story readiness and recovery: readiness check before presenting, failures during authoring and presenting

## Goal

Tell an author before a session what will not work: unavailable or restricted scenes, unreachable demos, missing video, routes with unreachable stops, linked sections whose source changed or broke; and give every failure during authoring and presenting (rejected save, conflicting save, blocked demo, revoked scene) a visible state and a way back that keeps the story going.

## Why it matters

Journey 7 and the premium concept gate "Honest readiness": a presenter must trust the story before walking into a room, and the product must never leave a presenter or author stuck.

## Milestones

- [x] Readiness report per route from the resolver plus link-info and media checks, with each problem naming the scene, its class and the fix, run from the studio's Readiness tab and, for editors only, the story page's More menu (owner decision 2026-12-19); browser test on a story with every problem class: the readiness harness `scripts/tests/story-readiness-browser.mjs`.
- [x] Authoring recovery states (rejected save, kept edits conflict, invalid drop, unavailable asset) verified against the studio review gates.
- [x] Presenting recovery states (revoked scene, failed demo, missing video) verified against the Present and Explore items.
- [x] A hosted walk step covers readiness and one recovery per class.

## Linked research

- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)
- [RS-26](/Research/RS-26-story-platform-investigations/topic.md)

## Commitment

Approved roadmap commitment: the owner approved the storytelling delivery plan (RS-18 output "Storytelling delivery plan") on 2026-10-31 (decision S23). The item stays planned until it is briefed and starts only after RS-26 study 6 (cross-asset permissions, session manifest and revocation mid-session) and study 7 (media lifecycle and external-demo fallback) have closed; study 3 (removed targets) must have closed for DG-294, which this item builds on. This item consolidates the recovery rows that DG-291, DG-292, DG-293 and DG-294 each specify for their own surface into one readiness report and one proof.

## User problem and resulting behaviour

A seller opens "Platform story for Contoso" an hour before the meeting. Three things are wrong and none is visible today: a linked "Security essentials" section lost one scene to a revoked folder, the live demo URL now refuses framing, and a branch route ends at a scene that was deleted after the route was authored. The seller finds out in the room.

After this item: **Check readiness** in the studio header (DG-293) and, for editors only, in the story page's More menu (owner decision 2026-12-19, which replaces the Explore opening page entry of DG-292 and the presenter view's overflow entry of DG-291: the presenter view gets no new control) runs one report per route (default route first, then the named routes of S21) and lists, per problem, the scene, the class and the fix: *Unavailable* (deleted or withdrawn source: replace, remove, or keep as unavailable), *Restricted* (the presenter or the intended audience cannot read a transitive asset: ask the owner, remove), *Demo cannot be framed* (`GET /api/v1/link-info` reports the framing refusal: switch the scene to "opens in a new tab" or add a fallback picture), *Media missing* (video not yet uploaded, processing failed, or the fallback poster absent: study 7 states), *Unreachable stop* (a route names a scene with no connection from its predecessor: fix the route or the connection), *Source changed* (a linked section republished since the author last previewed: Open source, Preview my story — informational, never blocking, S9), *Over budget* (resolver depth, byte or pin budget exceeded: the budget named). The report says "Ready on this device" when it is empty, because the check cannot prove network reach or a second screen; it never says "Ready everywhere". During authoring, every rejected or conflicting save keeps the edits in the tab and shows the diagnostic with the scene named; an invalid drop snaps back with the reason; an unavailable asset is a placeholder with recovery choices, not a crash. During presenting, a revoked scene becomes the DG-288 placeholder and the band continues to the next scene; a failed demo shows the fallback picture and "Open in a new tab"; a missing video shows its poster and the explanation; the presenter is never thrown out of the story.

## Scope

- Readiness report service: runs the DG-288 resolver per route in check mode (no session created, S16), adds the DG-283 link-info check for every external-demo scene and the media status for every video scene (study 7), and reports per route and per scene with class, cause and fix; results are computed on request and not stored.
- Readiness UI: "Check readiness" in the studio's Readiness tab (DG-293) and, for editors only, in the story page's More menu (owner decision 2026-12-19; readers never see it, and the presenter view gets no new control: Present starts from the story page); a per-route list with "Open scene" and the fix action where one exists; "Ready on this device" wording; re-run after each fix. A route's readiness shows only in that list (lead decision 2026-12-19: the per-route badge in the route editor is dropped, since routes are built on the map and have no editor of their own, DG-413).
- Authoring recovery (DG-293 gates): rejected save (422 with diagnostics), conflicting save (409 with "kept edits" and compare), precondition failure (412), permission loss during editing (403, read-only mode with edits exportable), invalid drop (snap back with reason), unavailable asset (placeholder with replace/remove/keep).
- Presenting recovery (DG-291 and DG-292): scene revoked mid-session (placeholder, band continues, G-REVOCATION timings per `docs/managed-platform-contract.md`), demo blocked (fallback picture and new-tab link), video missing or failed (poster and explanation), resolver failure at session start (opening page explains and offers retry; the story does not start half-resolved).
- Proof: one fixture story that contains every problem class on at least one route, used by the browser test and the walk step `storyReadinessWalk`.

## Exclusions

- Readiness for guests or external viewers (S12: signed-in colleagues only).
- Steering, probing or scripting external demo frames beyond the link-info framing check (S17).
- Offline bundles or an offline readiness check (S18: PDF handout of the default route is the only offline form).
- Session storage, resume, "last checked" history or analytics (S16): the report is computed on request and discarded.
- Automatic repair (replacing or removing scenes without the author's choice); the report names fixes, the author applies them.
- Polls, co-presenting and recording.
- The individual surfaces' own recovery behaviours: DG-291 (Present), DG-292 (Explore), DG-293 (studio), DG-294 (sections) specify them; this item verifies them together and adds the report.

## Dependencies and blocking decisions

- DG-291 (presenter view overflow menu), DG-292 (Explore opening page), DG-293 (studio header, route editor, review gates), DG-294 (linked section states: source changed, withdrawn, incompatible).
- DG-288 resolver check mode and statuses (cycle, too-deep, over-budget, restricted, unavailable) — through DG-293/DG-294.
- DG-283 link-info (`server/managed/link-info.mjs`, framing check) for demo scenes — landed.
- RS-26 study 6: which revocation cases are detectable before a session and which only during one; study 7: media status vocabulary; study 8: budget figures the "Over budget" class reports.
- Owner decisions S9 (source changes are informational), S14 (revision set fixed at session start, revocation at once), S16, S17, S18, S21 (named routes are the unit of the report).
- Blocking: none beyond studies 6 and 7.

## Module boundaries and contracts

- `server/managed/`: readiness endpoint on the story resource (read permission on the story; returns only classes and scene ids the caller may read — a restricted transitive asset is reported as *Restricted* without its title); it composes the DG-288 resolver in check mode, `link-info.mjs` and the media status, and persists nothing.
- `src/spec/`: route reachability (unreachable stop) is a pure diagnostic over the envelope, shared by the studio gates and MCP `story_validate` (DG-227).
- Studio and Present UI: readiness list component shared by the DG-293 header, the DG-292 opening page and the DG-291 presenter view; account-storage (`src/managed/account-storage.ts`) holds only the collapsed/expanded state of the list.
- Recovery states are owned by their surfaces; this item adds the fixture story, the cross-surface browser test and the walk step `storyReadinessWalk` under `walkSteps` in `scripts/tests/managed-e2e-browser.mjs`.

## UI states and recovery

| State | What the person sees and can do |
| --- | --- |
| Light / dark | Report list, class badges and fix buttons on brand-ui tokens; both themes screenshot. |
| Desktop | Report as a side panel in the studio, as a section on the Explore opening page and as a dialog from the presenter view; one group per route, default route first. |
| Phone (≤ 480 px) | Report as a full-height sheet; fix actions that need the map ("fix the connection") open the outline instead. |
| Keyboard | "Check readiness" reachable from the header; each row focusable; Enter opens the scene, the fix action is a named button. |
| Empty (no problems) | "Ready on this device — N scenes on M routes checked just now"; no green "everything works" claim. |
| Populated | Rows grouped by route, ordered by position in the route; a scene with two problems lists both. |
| Restricted | Rows name the position and class only; no title, thumbnail or owner of the restricted asset. |
| Failure: report cannot run (resolver error, server unavailable) | "Readiness could not be checked" with retry; the story stays openable. |
| Authoring: rejected save | Diagnostics with scene named, edits kept, retry after fix. |
| Authoring: conflicting save | "Kept edits" banner, compare with the saved revision, choose keep or discard. |
| Authoring: permission lost | Read-only mode, edits exportable as the story text, Sign in again when the directory asks. |
| Presenting: scene revoked | Placeholder scene, band continues, presenter sees the class; audience view shows only the placeholder. |
| Presenting: demo blocked | Fallback picture and "Open in a new tab"; the story continues. |
| Presenting: video missing or failed | Poster and explanation; Next works. |
| Presenting: start fails | The story page explains, Retry; no half-resolved session. |
| Reduced motion | Report appears without animation; focus moves to the first row. |

## Acceptance criteria

1. The fixture story yields one row per problem class on the route that contains it (Unavailable, Restricted, Demo cannot be framed, Media missing, Unreachable stop, Source changed, Over budget), each naming the scene position and a fix; a clean route reports "Ready on this device" (browser test plus DB test on the endpoint).
2. The report is per route: a problem on a named route only appears under that route; the default route is listed first (unit test on the diagnostic plus browser test).
3. Restriction is honest: a second principal who cannot read the restricted asset sees the Restricted row without its title, and the endpoint response contains no restricted title or id (DB test with two principals).
4. The report persists nothing: after three checks the database holds no readiness or session rows for the story (DB test).
5. Source changed is informational: a republished linked section produces a row with Open source and Preview my story and no blocking state; the story can be presented without acting on it (browser test).
6. Demo framing: a scene whose URL refuses framing per `link-info` is reported with the switch-to-new-tab fix; applying the fix clears the row on re-check (browser test).
7. Each authoring recovery state (rejected save, conflicting save, precondition failure, permission lost, invalid drop, unavailable asset) is reproduced in the studio and leaves the edits recoverable (browser test; permission loss via the DB test's revocation path).
8. Each presenting recovery state (revoked scene, blocked demo, missing video, failed start) is reproduced in Present and in Explore and never ends the session or exposes restricted content (browser test, both modes).
9. Timing: the report for the RS-26 study 8 representative story has a median of at most 250 ms over five runs (DB measurement in `managed-story-readiness`). Study 8 sets no server budget, so the lead set this one on 2026-12-19.
10. MCP parity: `story_validate` (DG-227) returns the same Unreachable stop diagnostic the studio shows (fixture test shared with DG-227).

## Verification and evidence

- Local: diagnostic fixtures for unreachable stops and budget classes; the readiness fixture story under `tests/fixtures/` (name decided with DG-287's fixture layout).
- Database: criteria 1, 3, 4, 7 (revocation), 9 in the managed DB suite (`pnpm gate --db`).
- Browser: criteria 1, 2, 5–8 on the hosted app, desktop and phone, light and dark, Present and Explore.
- Hosted: walk step `storyReadinessWalk` (open the fixture story, run the check, read the seven classes, apply the new-tab fix, re-check, present through the revoked scene and the blocked demo).
- Production: DG-456 records one live readiness check on a story with a real external demo URL when the owner asks.
- Observed: journey 7 walked with the owner on the real app and recorded in the item's log.

## Compatibility and migration

- No stored data changes; the endpoint is read-only and additive.
- Document readiness is untouched (documents keep their placeholders from `src/managed/figures/embed-placeholder.tsx` and resolver statuses).
- The diagram walkthrough and DG-18 present mode are unaffected.
- The report vocabulary reuses the DG-288 resolver statuses so that a status added later appears in the report without a second mapping.

## Risks and assumptions

- Assumption: the resolver can run in check mode without creating a session; if DG-288 ties resolution to a session manifest, check mode must be added there (DG-288 must expose a check mode without a session; its scope today names only the readiness state on a 422, so this is added there before this item is briefed).
- Risk: "Ready on this device" may still be read as a guarantee; the wording is reviewed with the owner at design review (2026-10-27 rule) and the report lists what it does not check (network reach, second screen, audience devices).
- Risk: media status depends on study 7's vocabulary; until it closes the Media missing class has provisional states (not uploaded, processing, failed, poster missing).
- Assumption: route reachability can be computed from the envelope alone; a route through a linked section's internal exits needs the section's declared exits, which DG-294 publishes.
