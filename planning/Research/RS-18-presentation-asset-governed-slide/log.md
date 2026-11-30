# Presentation asset: governed slide decks on reveal.js with a brand template Update Log

## 2026-10-31

* **Scope decisions S12–S22:** the owner answered guest sharing, reading pages, live revisions and
  revocation, notes visibility, session storage, external frames, offline delivery, the relation
  of stories to presentations, the kind rename, routes and the reuse scope through the question
  tool; recorded in [owner direction](notes/2026-10-31-storytelling-owner-direction.md).
* **Planning reconciliation:** [delivery plan](outputs/2026-10-31-storytelling-delivery-plan.md)
  (phases, dependency graph, first usable release, gates), [current state and reconciliation](outputs/2026-10-31-storytelling-current-state-and-reconciliation.md),
  [traceability matrix](outputs/2026-10-31-storytelling-traceability-matrix.md) and
  [decision register](outputs/2026-10-31-storytelling-decision-register.md). Items DG-287…DG-296
  allocated as proposals; DG-223…DG-230 carry proposal amendments; investigations in
  [RS-26](../RS-26-story-platform-investigations/topic.md). Nothing is approved for implementation.
* **Approval (evening):** the owner approved the delivery plan, DG-287…DG-296 and the amendments
  of DG-223…DG-230 through the question tool (S23) and confirmed P27 so that DG-229 stays in the
  first usable release (S24); recorded in the [decision register](outputs/2026-10-31-storytelling-decision-register.md).
  Items stay planned until briefed; RS-26 studies 1, 9 and 10 may start.

* **Reopened for interactive storytelling:** the owner expanded the goal to stories spanning slides,
  diagrams, illustrations, external demos and video, with selectable paths. Both Present and
  independent Explore, plus visual editing and AI assistance, are confirmed for the concept.
  Recorded in [owner direction](notes/2026-10-31-storytelling-owner-direction.md).
* **Draft concept:** [interactive stories](outputs/2026-10-31-interactive-storytelling-concept.md)
  defines scene/asset separation, contextual detours, actual visit history, native interactions,
  permissions, sharing, authoring and the proposed impact on the remaining slide roadmap.
* **Review artifact:** [interaction study](outputs/2026-10-31-storytelling-walkthrough.md) uses
  invented sample content, with a map/outline, two viewing modes and a local demo frame. It is
  not a product implementation. Prior research and golden fixtures are preserved; no roadmap
  item is revised or dispatched in this task.
* **Study verification:** 20 local browser checks passed, with desktop/phone and light/dark
  visual evidence. [Verification and limits](notes/2026-10-31-storytelling-study-evidence.md)
  distinguishes sample interaction proof from the product integrations still to be built.

* **Authoring refinement:** the owner requested the existing brand-ui flow canvas, focused slide editing, sequence reuse and interactive openings; live source updates are notification-only. Recorded S7–S9 and added [complete journeys](outputs/2026-10-31-story-authoring-and-reuse.md) plus an [actual-component study](outputs/2026-10-31-story-authoring-study.md). No product implementation or roadmap commitment.

* **Detailed UI/UX design:** following the owner’s request, added [Story Studio](outputs/2026-10-31-story-studio-interaction-design.md) with card/state specifications, expanded sections, contextual insertion, asset discovery, spatial versus route dragging, connection editing and recovery; [the third study](outputs/2026-10-31-story-studio.md) demonstrates the main authoring gestures using installed brand-ui primitives.

## 2026-10-24

* **Initialization**: Created research topic [topic.md](topic.md).
* **Owner interview**: 34 decisions P1–P34 recorded in [notes/2026-10-24-owner-interview.md](notes/2026-10-24-owner-interview.md).
* **Library landscape**: open-source slide engines compared; reveal.js 6 with Atlas primitives chosen — [notes/2026-10-24-library-landscape.md](notes/2026-10-24-library-landscape.md).
* **Brand enforcement**: patterns from slide tools, page builders and AI generators; eight-layer stack adopted (P25) — [notes/2026-10-24-brand-enforcement-patterns.md](notes/2026-10-24-brand-enforcement-patterns.md).
* **Concept output**: [outputs/2026-10-24-presentation-concept.md](outputs/2026-10-24-presentation-concept.md) with the proposed item split (items to be allocated after RS-16 and RS-17 work, P28).
* **Sample decks**: three the organization sales decks (127 slides) analysed — one layout carries 104 slides, 12–15 primitives cover everything; pilot changed to the 15-slide AI-analysis deck — [notes/2026-10-24-sample-decks.md](notes/2026-10-24-sample-decks.md).
* **Reference study**: six notes (governed template platforms, AI deck generators, docs-as-code dialects, live embeds/versioning/comments, browser editors, export/presenter) synthesised in [outputs/2026-10-24-reference-study.md](outputs/2026-10-24-reference-study.md); consequences folded into the concept §11a.
* **Template contract**: manifest from the organization master (tokens, type scale, fixed zones, 12 layouts with slot schemas, 14 primitives, dialect, 30 linter rules, pilot example, acceptance checklist) — [outputs/2026-10-24-template-contract.md](outputs/2026-10-24-template-contract.md); extracted master JSON and artwork in `.local/review/presentations/org-master/` (outside the bundle).
* **Fidelity spike**: eight pilot slides rendered on reveal.js 6 from the contract; look matches, story stepping as fragments, overflow gate catches real defects, print-pdf collapses fragments; corrections folded into the contract (engine CSS into the lowest cascade layer, reveal 6 API/plugin paths, self-hosted Inter) — [notes/2026-10-24-fidelity-spike.md](notes/2026-10-24-fidelity-spike.md); spike files in `.local/review/presentations/spike/`.
* **UI concept**: six-scene prototype and PLAN in `.local/review/presentations/` (create, editor, reference wizard, presenter view, template pin/compare, validation); summary and open points in [notes/2026-10-24-ui-concept.md](notes/2026-10-24-ui-concept.md).
* **Second-round decisions** P35–P46 (embed controls, thumbnails, presenting rights, template review, generic tokens, key phrase, eleven layouts, icon tones, tenancy, "the organization" only in content, server-side PDF/thumbnails, MCP write modes) recorded in the interview note and folded into the contract and concept.
* **MCP contract**: presentation_* tools, edit operations, diagnostic shape, `spec_guide kind presentation` text and the authoring-skill outline — [outputs/2026-10-24-mcp-contract.md](outputs/2026-10-24-mcp-contract.md).
* **Golden fixtures**: the pilot presentation (15 slides with the original notes) and 33 linter fixtures with `expected.json` in `tests/fixtures/presentations/` (outside the bundle).
* **Item drafts**: ten roadmap items PR-1…PR-10 in item form (finding, binding design, steps→checks, acceptance, out of scope) incl. the `.potx` importer spec inside PR-2 — [outputs/2026-10-24-item-drafts.md](outputs/2026-10-24-item-drafts.md); to allocate after RS-16/RS-17 work (P28).
* **Allocated**: the ten drafts became roadmap items DG-221…DG-230 (PR-1…PR-10, mapping in [outputs/2026-10-24-item-drafts.md](outputs/2026-10-24-item-drafts.md#allocated)); topic done.
