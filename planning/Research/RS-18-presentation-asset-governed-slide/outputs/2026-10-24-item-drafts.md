---
type: "Research Output"
title: "Presentation asset — draft roadmap items, ready to allocate"
description: "Research output of RS-18: ten DG item drafts for the Presentation asset (registry and compiler, brand template with .potx import, renderer on reveal.js 6, embeds, editors, export and visual gate, MCP and skill, kinds/starters/template compare, collaboration, pilot) in the roadmap item form — finding, binding design, steps with checks, acceptance, gate, out of scope — to be allocated with the engine after the RS-16 and RS-17 work (P28)."
tags: ["research", "RS-18", "roadmap", "drafts"]
timestamp: "2026-12-19T15:22:29Z"
status: "draft"
---

# Presentation asset — draft roadmap items

Not allocated (P28): tags are placeholders `PR-1…PR-10`; `new-roadmap` assigns the DG numbers
later and the orchestrator hardens each item against the source before dispatch, as the existing
items say. Every item reads the same four documents first:
[concept](2026-10-24-presentation-concept.md), [template contract](2026-10-24-template-contract.md),
[MCP contract](2026-10-24-mcp-contract.md), [fidelity spike note](../notes/2026-10-24-fidelity-spike.md);
the fixtures are in `tests/fixtures/presentations/`. Decisions are P-numbers of
[the owner interview](../notes/2026-10-24-owner-interview.md). Nothing in code names a company
or a colour (P44); the implementing agent that writes "the organization" or `#009845` outside the template
asset, catalog or starter content has made a mistake.

Delivery order and dependencies (concept §12): PR-1 → PR-2 → PR-3 → PR-4 → (PR-5, PR-6, PR-7, PR-8 in
parallel) → PR-9 (needs RS-17's comment items) → PR-10.

## Brief for the orchestrator (binding, owner 2026-10-24)

- **The spike is evidence, not implementation.** `.local/review/presentations/spike/` uses the old
  colour-named tokens and hand-placed geometry. The template contract and the manifest are the
  source; copying the spike's CSS into Atlas is a mistake.
- **Nothing in code names a company or a colour** (P39, P44). Role tokens and generic kinds only;
  "the organization" and `#009845` live in the template asset, the catalog and starter content.
- **Fixtures are the definition of done** for PR-1, PR-6 and PR-7: `tests/fixtures/presentations/`
  plus the byte-exact operation fixtures PR-7 adds.
- **Gate cadence** as the owner set it: iterate with `pnpm gate`, full browser and app checks once
  at the end of each item, not per step.

---

## PR-1 Registry entry, source grammar, compiler and validator

**Effort** M (3 days) · **depends on** the asset-kind registry of RS-10 §12 (DG-136…) · **blocks** everything below.

**Finding.** The registry lists `diagram`, `component`, `catalog-entry`, `doc`, `image`; the kind lists are already centralised (RS-10 §1). Document directives are parsed by `server/managed/document-references.mjs` (`::diagram`, `::story`, `::element`, `::image`, `:::chart`, `:::datatable`, `::include`, `::catalog`, `:::internal`, `:::guidance`, `:::columns`) and the parser is shared with the client.

**Design (binding).** Template contract §7 (dialect) and §8 (rules L-0xx, L-1xx, L-3xx); MCP contract §2.5 diagnostic shape. Two registry entries: `presentation` (referenceable, publishable, `fragments()` = slides and sections, `flatten()` = source with embeds resolved) and `presentation-template` (text asset: manifest + layout parts; referenceable by name; publishable; never embedded). The compiler is a pure function `compile(text, contract) → { tree, slides, diagnostics }`; the primitive tree is the only thing renderers see.

**Steps → checks.**
1. Registry entries with `inspect`, `references`, `fragments`, `flatten`, `ui` stubs → the kind checks in SQL and the API contract accept `presentation`; `diagram_write`/`document_write` refuse it naming `presentation_write`.
2. Slide splitter and header parser (`--- {#id layout=… }`), `::slot`, `:::box`, `::notes`, `==key phrase==`, `reveal`/`only`/`{.fragment}`, visibility flags; generated ids on save (`#s-`, `#b-`, `#e-`) → `tests/fixtures/presentations/pilot-ai-analysis.md` parses to 15 slides with the expected ids kept and no new ids on a second save (idempotence test).
3. Primitive vocabulary with typed attributes from the contract (§6), parent rules, budgets → every `L-004`, `L-006`, `L-008`, `L-009` fixture reports exactly its code.
4. Sanitizer for custom HTML (allowlist, class regex, no `style`/`id`/`on*`/`<svg>`), every removal a diagnostic → `L-101`…`L-105` fixtures.
5. Brand rules L-106…L-110 (tone count, key-phrase count, contrast pairs, fixed-chrome addressing) → their fixtures.
6. Reference rules L-301…L-303 with the harness seeding the README's assets → their fixtures; `valid-minimal` and the pilot report zero errors.
7. `expected.json` runner: for each file, codes/severities/slide/region must match exactly → the runner is part of `pnpm gate`.

**Acceptance.** All 33 fixtures pass through the runner; the compiler's tree for the pilot is snapshot-tested; the parser is shared with the client bundle (no server-only code path).

**Out.** Rendering, editor, MCP, PDF, the template asset's content (PR-2 supplies the `corporate` manifest; PR-1 tests against a fixture manifest with the contract's values).

---

## PR-2 Brand template asset, manifest, class vocabulary and `.potx` importer

**Effort** M (3–4 days) · **depends on** PR-1.

**Finding.** The sample-decks note measured the organization master (zones, theme, text styles) and `.local/review/presentations/org-master/master-extract.json` holds the raw extraction; artwork files sit beside it. Document templates live in Public/Templates under folder-owner governance (D29); the catalog has a `design` section for brand artwork (RS-14).

**Design (binding).** Template contract §2–§5: roles not colours (P39), eleven layouts, fixed zones with `anchor`/`flip`, artwork variants, surfaces, class vocabulary generated from the tokens (contract §4 layer 5), semver with minor/major semantics (concept §5). The template asset is text: `manifest.yaml` plus one HTML/CSS part per layout, edited with the normal source editor, proposed and approved like any asset; a **template preview page** renders every layout with sample content and every primitive on both surfaces. The `.potx` importer is a server job that produces a *draft* manifest and artwork uploads (P12): slide size, theme colour roles mapped to token roles by their theme slot, fonts, master and layout placeholder geometry in canvas px, background pictures as artwork with `anchor`/`flip` read from `xfrm`, layouts named after the PowerPoint layouts with a suggested mapping to the eleven Atlas layouts; everything else (grouped shapes, effects, gradients) is listed as "not imported" for the brand team.

**Steps → checks.**
1. `presentation-template` kind: manifest schema (`schema/presentation-template.v1.json`), parts, publication with semver → a manifest with a removed layout fails to publish as minor.
2. Class vocabulary build (`t-*`, `u-*`, `ic-*`, `pr-*`) from the manifest, emitted as one CSS file under `@layer content` and an `issued` list for the contract → the list is what L-102 checks; a class not in the list is rejected.
3. Layer order CSS and engine import (`@layer engine, tokens, base, content, layouts, fixed`) → spike correction 1 reproduced as a test (an unlayered rule cannot restyle the logo).
4. Icon inlining and recolouring per surface (`--pr-icon-base`, `--pr-icon-accent`, P42) → the three badge icons of the pilot render white+accent on dark and muted+accent on light (screenshot test).
5. `.potx` importer → run on the handed-over deck's embedded master; the draft manifest's zones match the sample-decks note within 2 px; the "not imported" list names the grouped quote marks.
6. The `corporate` template for the organization deployment authored from that draft and the spike's CSS, published 1.0.0 → the template preview page screenshots are reviewed by the owner.
7. Template preview page in the app (route under the template asset) → every layout and primitive visible on both surfaces.

**Acceptance.** `presentation_contract` (PR-7) can be served from this asset; the pilot fixture validates against the published `corporate` 1.0.0; a minor republish re-renders presentations following latest, a major one lists diagnostics per presentation (P26).

**Out.** The visual template designer (P10, later); pixel-faithful import.

---

## PR-3 Renderer on reveal.js 6, presentation page, presenter view

**Effort** M (3–4 days) · **depends on** PR-1, PR-2.

**Finding.** The spike (`.local/review/presentations/spike/`) renders the pilot's slides on reveal.js 6.0.2 with the contract's zones and primitives; it records the engine's pitfalls (plugin paths, instance API, controls off for renders, self-hosted Inter).

**Design (binding).** Concept §6; `@revealjs/react` behind one `SlideDeck` component so the fully custom renderer stays possible; canvas 1920×1080 from the manifest; fragments from `reveal`/`only`/`{.fragment}`/story stepping; curated transitions and `auto-animate` by `{#id}`; presentation page `#p/<id>/<slide-id>[/<step>]` full-screen with Esc overview; presenter window on reveal's notes plugin data with BroadcastChannel sync, `[click]` highlighting, elapsed/pace; `Present` for everyone who can read (P37); draft vs publication banner.

**Steps → checks.** 1. `SlideView` (tree → React) and `SlideDeck` (reveal) → the pilot renders 15 slides, hidden ones excluded, numbering per `uncounted`. 2. Fragments and story stepping → `steps.png`-style screenshot sequence for slide 3 matches the spike. 3. Presentation page and deep links → opening `#p/<id>/s-layer/2` lands on step 2. 4. Presenter window → notes highlight follows the step; timer runs; second window syncs both ways. 5. Fonts self-hosted; controls/progress off for renders.

**Acceptance.** Playwright run: all pilot slides screenshot without console errors; keyboard navigation and overview work; presenter window opens from the deck menu.

**Out.** Editing, PDF, thumbnails (PR-6).

---

## PR-4 Embeds and parts: diagram modes, document parts, presentation parts

**Effort** M (3 days) · **depends on** PR-3; reuses DG-139/DG-160 (reference picker) and the document figure pipeline.

**Design (binding).** Concept §7; contract §6 embed list; the four diagram modes (P16) — figure, stepping (one fragment per story step, callouts and targets per step, earlier steps dimmed), expand (compiler emits one slide per step, source keeps one directive), live (interactive canvas component in the region, prints the figure); `::include` sections re-levelled with provenance; `:::chart`/`:::datatable` unchanged; `::slide{ref= n=}` and `::presentation{ref=}` thumbnails in documents; `fragments()` for presentations (slides, sections) in `reference_search` (P29); placeholders for restricted and withdrawn parts (D9/D10); approval refuses drafts (D11); copies keep embeds live (P21).

**Steps → checks.** 1. Figure and live modes → the pilot's `s-paths` renders the fixture diagram. 2. Stepping and expand → `s-missing` shows 3 fragments; with `mode=expand` the deck gains 3 slides and `slides` lists them with derived ids. 3. Document parts and presentation parts → a document embedding `::presentation` shows thumbnails; a presentation embedding `::slide` of another renders it as a figure. 4. Reference wizard step "How it appears" (UI concept scene 3) in the existing dialog → four options with live preview. 5. Restricted/withdrawn placeholders and L-301/L-302/L-303 with real assets.

**Acceptance.** All embed modes screenshot-tested; the reference wizard records in the browser; the fixtures' seeded assets replaced by real ones in an integration test.

---

## PR-5 Editors: source, split and slides views; sorter; slot editing; box drag

**Effort** L (5 days) · **depends on** PR-3, PR-4; reuses DG-158…DG-165 (visual document editor) and DG-191/DG-193/DG-194 (menus, block handle, bubble toolbars).

**Design (binding).** UI concept scene 2 and `.local/review/presentations/PLAN-presentations.md` §2: source is the model, span-scoped splices keyed by ids (never a re-serialisation; idempotence test on the pilot); one live Milkdown editor on the focused slot; region outlines on hover; fixed chrome locked with hint and snap edges; box selection with handles, snap lines (region edges/centres, siblings, chrome; 8 px screen threshold, one snap per axis), `x y w h` read-out, arrow nudges; sorter strip of live scaled thumbnails lazily mounted, last build state (P36), drag to reorder, duplicate, hide; bubble toolbar on embeds and the panel both (P35); docked panel Slide · Validation · Notes; layout change re-assigns regions by name; one item menu (RS-16 C3); Escape layer stack (C1).

**Steps → checks.** 1. Views and panel shell → switching views keeps the slide. 2. Sorter with thumbnails and reorder → source order changes, ids kept. 3. Slot editing → typing in the title rewrites only the `#` line. 4. Box drag/resize with snapping → exactly one line of the source changes per drop (byte-diff test). 5. Layout picker → `layout=` rewritten, orphans flagged L-003. 6. Validation tab fed by PR-1 on save → the pilot with an injected error shows it with the fix action. 7. Browser recording of the whole flow for the owner.

**Acceptance.** The owner's scene-2 interactions work in the real app; the Markdown after a drag–edit–reorder session differs from the original only in the intended attributes.

---

## PR-6 Export and visual gate: server-side PDF and thumbnails, measured rules

**Effort** M (3 days) · **depends on** PR-3.

**Design (binding).** P45: one server-side Playwright pass renders slides to PNG (thumbnails, `presentation_render`) and prints the PDF (one slide per page, 16:9, fragments collapsed, hidden and `:::internal` dropped for customer audiences, export recorded with part versions, D22/D31) with reveal's `print-pdf` mode as the in-browser fallback; cache keyed by slide-content hash and template version; the measured rules L-201…L-204 run in that pass and feed the Validation tab and MCP; the spike's `shoot.py` is the reference implementation.

**Steps → checks.** 1. Render worker (jobs image) with Inter self-hosted → the pilot's 15 PNGs in < 10 s warm. 2. Overflow/collision/off-canvas measurement → `L-201`…`L-203` fixtures pass through the runner. 3. PDF with export record → 9 pages for the pilot (hidden excluded), fragments collapsed, bookmarks per slide. 4. Browser fallback → same page count via `?print-pdf`. 5. Thumbnail service for sorter, history and compare.

**Acceptance.** PDF of the pilot reviewed by the owner; fixture runner includes the measured rules; render cache hit rate visible in the ops log.

---

## PR-7 MCP tools, `spec_guide kind presentation`, authoring skill

**Effort** M (3 days) · **depends on** PR-1, PR-3, PR-6.

**Design (binding).** MCP contract §2–§4 verbatim: `presentation_contract`, `_read`, `_create`, `_write` (text or operations, `render`), `_validate`, `_render`, `_from_document`; `reference_search` kinds; the diagnostic shape; refusals and costs; the guide text with parser-checked examples; the `atlas-presentation` skill with the deployment's optional house-rules section (P44).

**Steps → checks.** 1. Tools over the shared compiler → `_validate` on every fixture returns `expected.json`. 2. Operations → each operation's fixture (before/op/after byte-exact); `text` and `operations` paths yield identical revisions. 3. `_render` through PR-6 with signed URLs → measured diagnostics returned. 4. Guide and prompts → examples parser-checked in a test, as the document guide. 5. Skill → a Claude session with the tools and the skill drafts the pilot's slides 1–5 from the outline with zero errors in ≤ 2 rounds (recorded transcript as evidence).

**Acceptance.** MCP contract §5 items 1–6.

---

## PR-8 Kinds, starters, template pin and compare, migration

**Effort** M (3 days) · **depends on** PR-2, PR-3, PR-6.

**Design (binding).** Kinds shipped generic (customer-pitch, solution-walkthrough, internal-update, from-document) with outlines, required fields, PDF style and `keyPhrase` role (P40); starters in Public/Templates with `{{placeholders}}` and `:::guidance` (P31, D29); Properties › Template (UI concept scene 5): Following latest / Pinned, what changed, Pin, Switch template, Open template; inbox entries on new template versions and major migrations (D24); Compare view under two template versions or two templates, side by side / overlay / changed only, built on RS-17's compare chrome (DG-214) with PR-6 thumbnails; template proposals reviewed by rendering N chosen presentations under old and new (P38).

**Steps → checks.** 1. Kinds and `from: outline` → create flow (scene 1) in the browser. 2. Starters → create from starter keeps placeholders listed as information. 3. Pin/follow and the approval record's template version → a minor republish changes the live page, not the as-approved view. 4. Compare → changed slides marked for the pilot under 1.0.0 vs a test 1.1.0. 5. Major migration → diagnostics per presentation in the inbox. 6. Template proposal review page → reviewer sees the chosen presentations under both versions.

**Acceptance.** Scenes 1 and 5 recorded in the real app; migration test with a removed layout.

---

## PR-9 Collaboration: comments on slides and areas, thumbnails in history and compare

**Effort** S (2 days) · **depends on** DG-203 (comments core), DG-207/DG-208 patterns, DG-212–DG-214 (history/compare), PR-4, PR-6.

**Design (binding).** P27: anchors `slide:<id>`, `element:<id>`, `rect:{slide,x,y,w,h}` in canvas %; the context menu's Add comment / Mark an area on slides; pins on the slide canvas; history entries with changed-slide thumbnails side by side; comment search covers presentations; MCP comment tools (DG-211) accept presentation anchors.

**Acceptance.** Parity proof against DG-218's checklist for the presentation kind.

---

## PR-10 Pilot: the AI-analysis deck recreated, owner fidelity review

**Effort** S (1–2 days) · **depends on** all of the above.

**Design (binding).** P32: `tests/fixtures/presentations/pilot-ai-analysis.md` loaded into the organization deployment with real referenced diagrams (the two fixture diagrams authored as real marketecture diagrams with a 3-step story), rendered, presented and exported; side-by-side sheet against the original deck's pages in `.local/review/presentations/`; owner review notes become either fixes or template changes (never code constants).

**Acceptance.** Owner signs off the fidelity sheet; every review finding is closed as a fixture, a template change or a rule.

---

## Not items (recorded as seams)

PPTX export and guest sharing for all assets (P2, later; the primitive-per-primitive emitter route of the reference study), live organization data on slides (P20), the visual template designer (P10), a phone remote for the presenter, real-time co-editing.

## Allocated

Allocated with `new-roadmap` on 2026-10-24 (DG-220 skipped: already held by the `wp/collab-1` branch).

- PR-1 → [DG-221](../../../Roadmap/completed/DG-221-registry-entry-source-grammar/item.md) Registry entry, source grammar, compiler and validator
- PR-2 → [DG-222](../../../Roadmap/completed/DG-222-brand-template-asset-manifest/item.md) Brand template asset, manifest, class vocabulary and `.potx` importer
- PR-3 → [DG-223](../../../Roadmap/completed/DG-223-renderer-on-reveal-js/item.md) Renderer on reveal.js 6, presentation page, presenter view
- PR-4 → [DG-224](../../../Roadmap/completed/DG-224-embeds-and-parts-diagram/item.md) Embeds and parts: diagram modes, document parts, presentation parts
- PR-5 → [DG-225](../../../Roadmap/completed/DG-225-editors-source-split-and/item.md) Editors: source, split and slides views; sorter; slot editing; box drag
- PR-6 → [DG-226](../../../Roadmap/completed/DG-226-export-and-visual-gate/item.md) Export and visual gate: server-side PDF and thumbnails, measured rules
- PR-7 → [DG-227](../../../Roadmap/completed/DG-227-mcp-tools-spec-guide/item.md) MCP tools, `spec_guide kind presentation`, authoring skill
- PR-8 → [DG-228](../../../Roadmap/completed/DG-228-kinds-starters-template-pin/item.md) Kinds, starters, template pin and compare, migration
- PR-9 → [DG-229](../../../Roadmap/completed/DG-229-collaboration-comments-on-slides/item.md) Collaboration: comments on slides and areas, thumbnails in history and compare
- PR-10 → DG-230 (in the source repository) Pilot: the AI-analysis deck recreated, owner fidelity review

# Citations

- [Presentation concept §12](2026-10-24-presentation-concept.md) — the ten-step split these drafts expand.
- [Template contract](2026-10-24-template-contract.md), [MCP contract](2026-10-24-mcp-contract.md), [fidelity spike](../notes/2026-10-24-fidelity-spike.md), [UI concept](../notes/2026-10-24-ui-concept.md), [sample decks](../notes/2026-10-24-sample-decks.md) — the binding designs each item points at.
- [Owner interview](../notes/2026-10-24-owner-interview.md) — P2, P10, P12, P16, P20, P21, P26–P28, P31, P32, P35–P46.
- Existing roadmap items DG-136…DG-165, DG-186…DG-218 in `planning/Roadmap/` — the document, UI-review and collaboration work the items depend on; item form after `planning/Roadmap/completed/DG-23-home/item.md`.
