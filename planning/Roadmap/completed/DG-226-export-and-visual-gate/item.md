---
type: "Roadmap Item"
title: "Export and visual gate: server-side PDF and thumbnails, measured rules"
description: "PDF of the pilot reviewed by the owner; fixture runner includes the measured rules; render cache hit rate visible in the ops log."
tags: ["roadmap", "DG-226"]
timestamp: "2026-11-24T09:49:52Z"
status: "done"
depends_on: ["DG-223"]
effort: "M (3 days)"
mcp: "follow-up DG-335"
priority: "P1"
---

# Export and visual gate: server-side PDF and thumbnails, measured rules

## Goal

PDF of the pilot reviewed by the owner; fixture runner includes the measured rules; render cache hit rate visible in the ops log.

## Why it matters

Realises the PDF handout (P1, P23, P24) and the server-side Playwright pass for PDF, thumbnails and MCP renders (P45), and runs the visual-gate layer of the enforcement stack (P25).

## Milestones

- [x] Render worker (jobs image) with Inter self-hosted → the pilot's 15 PNGs in < 10 s warm. (2026-11-24: the worker is the private render service with Inter installed from the token package, `render-service/Dockerfile`; the warm timing on the deployed service is a live measurement and moves to DG-123.)
- [x] Overflow/collision/off-canvas measurement → `L-201`…`L-203` fixtures pass through the runner. (2026-11-24: `scripts/tests/presentation-fixtures.test.mjs` and the measured runner `scripts/tests/presentation-measured-browser.mjs`.)
- [x] PDF with export record → 9 pages for the pilot (hidden excluded), fragments collapsed, bookmarks per slide. (2026-11-24: one page per route scene, hidden excluded, fragments shown, outline per section and scene in `scripts/tests/story-print-browser.mjs` and `scripts/tests/render-service.test.mjs`; export record in `scripts/tests/managed-story-exports.test.mjs`; walk `storyExportWalk`. The pilot's own PDF and its owner review move to DG-123.)
- [x] Browser fallback → same page count via `?print-pdf`. (2026-11-24: the print page without `render` opens the print dialog; its PDF has one page per sheet, `scripts/tests/story-print-browser.mjs`.)
- [x] Thumbnail service for sorter, history and compare. (2026-11-24: map, history and compare pictures, log 2026-11-07; `::scene` parts in `src/managed/figures/story-part.tsx`.)

## Linked research

- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)

## Item draft (RS-18 PR-6)

**Effort** M (3 days) · **depends on** PR-3.

**Design (binding).** P45: one server-side Playwright pass renders slides to PNG (thumbnails, `presentation_render`) and prints the PDF (one slide per page, 16:9, fragments collapsed, hidden and `:::internal` dropped for customer audiences, export recorded with part versions, D22/D31) with reveal's `print-pdf` mode as the in-browser fallback; cache keyed by slide-content hash and template version; the measured rules L-201…L-204 run in that pass and feed the Validation tab and MCP; the spike's `shoot.py` is the reference implementation.

**Steps → checks.** 1. Render worker (jobs image) with Inter self-hosted → the pilot's 15 PNGs in < 10 s warm. 2. Overflow/collision/off-canvas measurement → `L-201`…`L-203` fixtures pass through the runner. 3. PDF with export record → 9 pages for the pilot (hidden excluded), fragments collapsed, bookmarks per slide. 4. Browser fallback → same page count via `?print-pdf`. 5. Thumbnail service for sorter, history and compare.

**Acceptance.** PDF of the pilot reviewed by the owner; fixture runner includes the measured rules; render cache hit rate visible in the ops log.

## Brief for the orchestrator (binding, owner 2026-10-24)

Every item reads the same four documents first: [concept](../../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-24-presentation-concept.md), [template contract](../../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-24-template-contract.md), [MCP contract](../../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-24-mcp-contract.md), [fidelity spike note](../../../Research/RS-18-presentation-asset-governed-slide/notes/2026-10-24-fidelity-spike.md); the fixtures are in `tests/fixtures/presentations/`. Decisions are P-numbers of [the owner interview](../../../Research/RS-18-presentation-asset-governed-slide/notes/2026-10-24-owner-interview.md).

- **The spike is evidence, not implementation.** `.review/presentations/spike/` uses the old
  colour-named tokens and hand-placed geometry. The template contract and the manifest are the
  source; copying the spike's CSS into Atlas is a mistake.
- **Nothing in code names a company or a colour** (P39, P44). Role tokens and generic kinds only;
  "the organization" and `#009845` live in the template asset, the catalog and starter content.
- **Fixtures are the definition of done** for PR-1, PR-6 and PR-7: `tests/fixtures/presentations/`
  plus the byte-exact operation fixtures PR-7 adds.
- **Gate cadence** as the owner set it: iterate with `pnpm gate`, full browser and app checks once
  at the end of each item, not per step.

Draft tags in this text: PR-1 = DG-221, PR-2 = DG-222, PR-3 = DG-223, PR-4 = DG-224, PR-5 = DG-225, PR-6 = DG-226, PR-7 = DG-227, PR-8 = DG-228, PR-9 = DG-229, PR-10 = DG-230.

## Amendment 2026-10-31 (approved by the owner on 2026-10-31, decision S23)

Proposed by the storytelling delivery plan ([delivery plan](/Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-31-storytelling-delivery-plan.md), table "Amendments to DG-221..DG-230"). Owner decisions S18 (PDF handout of the default route is the only offline form) and P24 (PDF is enough) fix what the export covers once a story has scenes of every kind and more than one route.

**Recommendation.** Keep the render worker, the measured rules and the thumbnail service. Define the PDF as the handout of the story's **default route** (S21): one page per scene in route order, each non-slide scene rendered as its adapter's static fallback (DG-290: the authored camera view for a diagram, the excerpt for a document section, the image, the poster plus destination link for a demo, the poster plus summary for a video), fragments collapsed, hidden scenes excluded, bookmarks per section and scene. Named routes other than the default are not exported in the first release; the export record names the route and the revision or publication it was rendered from. Thumbnails serve the studio, history, compare and the `::story` part (DG-224 amended) and must never leak a restricted scene: the service renders with the requesting person's rights and returns the placeholder image for a scene they may not read.

**Scope that stays.**

- Render worker (jobs image) with Inter self-hosted: the pilot's PNGs in the time the binding brief sets (milestone 1); the count becomes the number of scenes on the pilot's default route.
- Overflow, collision and off-canvas measurement through the fixture runner (milestone 2); applies to slide scenes; a native scene is measured by its static fallback's fit, not by slide rules.
- PDF with export record (milestone 3), now for the default route with static substitutes; bookmarks per section and scene.
- Browser fallback through `?print-pdf` (milestone 4), same page count and the same substitutes.
- Thumbnail service (milestone 5) serving the DG-293 outline and map, history and compare, extended to native scenes through the DG-290 static fallback and to the `::scene` / `::section` parts (DG-224 amended).

**Scope that moves.** Nothing moves out. Interactive offline delivery (a self-contained HTML of a story) stays excluded (S18). Rendering of the non-slide scenes themselves is DG-290's static fallback contract; this item consumes it.

**New dependencies.** DG-226 keeps DG-223 and gains DG-287 (routes and the default route in the envelope), DG-288 (the manifest the worker renders from, with the requester's rights) and DG-290 (static fallbacks). The worker renders from a manifest fetched as the requesting person, never as a service identity, so a restricted scene is a placeholder page in the handout as well.

**Acceptance additions.**

1. The pilot story's PDF has one page per scene of the default route in order, with the DG-290 static substitutes for the diagram, excerpt, image, demo and video scenes, and bookmarks per section (fixture test comparing page count, bookmark tree and the substitute captions).
2. A story with a second named route exports the default route only; the export record names `route: default` and the revision or publication id (fixture test).
3. A requester who may not read one scene's target gets a placeholder page with no title or thumbnail of the restricted target in the PDF and the placeholder image from the thumbnail service (database test).
4. `?print-pdf` on the story page yields the same page count as the worker for the pilot (browser test).
5. The thumbnail route answers `Cache-Control: no-store` and `404` for a story the requester may not read, never a cached image (database test).

**Verification additions.** The PDF and thumbnail cases join the managed DB suite that covers exports; the walk step `storyExportWalk` downloads the pilot story's PDF in the hosted app and checks the page count and one bookmark (rule one-hosted-ui). The restricted-page case is run once with a second signed-in test person.

**Status.** Amendment approved by the owner on 2026-10-31 (S23 in the RS-18 decision register); the brief of 2026-10-24 stays binding as amended here. The item stays planned until it is briefed.

## Owner decision 2026-11-06: where the renderer runs

The headless browser that draws slide pictures, the PDF and thumbnails runs as a **separate private
service**: its own small always-on container with no public ingress, one replica kept warm. The web
server hands it a short-lived render grant scoped to one job and one requesting person, so the
service reads the manifest with that person's rights and never as a service identity. The render
grant needs a security review before it ships. `docs/managed-platform-contract.md` ("Browser export
materialization", which today says there is no server-side browser and no PDF) is updated in the
same change that adds the service.

## Owner decision 2026-11-20: every route, the version being read

User requests asked for a PDF of every story. The owner extends the export and replaces the
default-route-only line of the 2026-10-31 amendment (S18, S21: "Named routes other than the default
are not exported in the first release"):

- **Any route can be exported.** `POST /api/v1/stories/{id}/pdf` takes an optional `route`; without
  one it prints the default route, as before. An unknown route is refused.
- **Two ways in.** The top bar's Export menu on a story asks which route (the main route listed
  first and chosen). "Download PDF" beside a route the person has already chosen on the story page
  (its opening and its route map) exports that route with no question.
- **The version the person is reading.** A reader of the published story gets the publication; an
  author on the draft (the story page's `revision-live` view or the studio, which saves first) gets
  the head revision, sent as `revisionId`.
- **Not exported:** an approved publication that is not live and a pinned older revision. The
  dialog says so and the story page shows no Download PDF button there; the server renders only
  the live publication and the head revision.
- **MCP:** unchanged. The story PDF (`createStoryPdf`) stays in the contract's `exports` exclusion
  (owner decision 2026-11-12, DG-343): exported files are made and downloaded in the browser, and
  an MCP client reads the source instead. The new `route` field adds no MCP tool.
