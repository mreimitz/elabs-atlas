---
type: "Roadmap Item"
title: "Brand template asset, manifest, class vocabulary and `.potx` importer"
description: "`presentation_contract` (PR-7) can be served from this asset; the pilot fixture validates against the published `corporate` 1.0.0; a minor republish re-renders presentations following latest, a major one lists diagnostics per presentation (P26)."
tags: ["roadmap", "DG-222"]
timestamp: "2026-10-25T14:03:30Z"
status: "done"
depends_on: ["DG-221"]
effort: "M (3–4 days)"
priority: "P1"
---

# Brand template asset, manifest, class vocabulary and `.potx` importer

## Goal

`presentation_contract` (PR-7) can be served from this asset; the pilot fixture validates against the published `corporate` 1.0.0; a minor republish re-renders presentations following latest, a major one lists diagnostics per presentation (P26).

## Why it matters

Realises the governed brand template owned by the brand team (P7, P9, P10, P31) with generic role tokens and no company names in code (P39, P44), semver freshness (P8, P26), per-surface icon colours (P42) and the .potx import as a hand-finished starting point (P11, P12).

## Milestones

- [x] `presentation-template` kind: manifest schema (`schema/presentation-template.v1.json`), parts, publication with semver → a manifest with a removed layout fails to publish as minor.
- [x] Class vocabulary build (`t-*`, `u-*`, `ic-*`, `pr-*`) from the manifest, emitted as one CSS file under `@layer content` and an `issued` list for the contract → the list is what L-102 checks; a class not in the list is rejected.
- [x] Layer order CSS and engine import (`@layer engine, tokens, base, content, layouts, fixed`) → spike correction 1 reproduced as a test (an unlayered rule cannot restyle the logo).
- [x] Icon inlining and recolouring per surface (`--pr-icon-base`, `--pr-icon-accent`, P42) → the three badge icons of the pilot render white+accent on dark and muted+accent on light (screenshot test).
- [x] `.potx` importer → run on the handed-over deck's embedded master; the draft manifest's zones match the sample-decks note within 2 px; the "not imported" list names the grouped quote marks.
- [x] The `corporate` template for the organization deployment authored from that draft and the spike's CSS, published 1.0.0 → the template preview page screenshots are reviewed by the owner.
- [x] Template preview page in the app (route under the template asset) → every layout and primitive visible on both surfaces.

## Linked research

- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)

## Item draft (RS-18 PR-2)

**Effort** M (3–4 days) · **depends on** PR-1.

**Finding.** The sample-decks note measured the organization master (zones, theme, text styles) and `.review/presentations/org-master/master-extract.json` holds the raw extraction; artwork files sit beside it. Document templates live in Public/Templates under folder-owner governance (D29); the catalog has a `design` section for brand artwork (RS-14).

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

## Hardened checks (next-wp run 2026-10-24-4)

Written by the orchestrator against the RS-18 concept §3–§5, the template contract (amended
2026-10-24), the MCP contract, the fidelity spike and the owner interview, before dispatch. Where a
check below is stricter than "Steps and checks", this section wins.

**Storage.** One stored document of kind `presentation-template` holds the whole template: the
YAML manifest with its HTML/CSS parts inline under `parts:` (no multi-file storage, no migration;
migration 039 already allows the kind). Artwork is referenced by catalog id (`design/<slug>`) or
Image asset (`asset:<id>`), never inlined.

1. **Kind, schema, semver.** `schema/presentation-template.v1.json` (JSON Schema 2020-12) validates
   the manifest: `template` name, semver `version`, canvas 1920 × 1080 only, `tokens` with exactly
   the role names of contract §2 as `#RRGGBB`, scale, surfaces, fixed zones (with `anchor`/`flip`
   for artwork), artwork, eleven-or-more layouts with the §5.1 slot schema, primitives with typed
   attributes, icon sets plus the source stroke colours that mark an icon's base and accent stroke,
   motion lists, contrast pairs, kinds and parts. A module (client-safe, no Node built-ins) parses
   and validates a manifest and derives the compiler contract from it. The derived contract of the
   `corporate` manifest equals `tests/fixtures/presentation-contract/corporate.mjs` (the generated
   `classes.issued` list and the icon list may be supersets of the fixture's), and the fixture runner
   over `tests/fixtures/presentations/` gives exactly `expected.json` with the derived contract
   in place of the hand-written one. Version rules: a publication's version must be greater than
   the previous one; removing or narrowing anything (layout, region, region budget, primitive,
   attribute, enum value, token role, fixed zone) requires a major bump; adding or changing values
   needs at least minor or patch. Tests: a manifest with a removed layout published as minor is
   refused with a reason naming the layout; the same as major is accepted; an added layout as minor
   is accepted.
2. **Class vocabulary.** Generated from the manifest (`t-` per scale step, `u-` utilities and
   ink roles, `ic-` icon sizes, `pr-` surfaces, fills and tones): one CSS text whose every rule sits
   inside `@layer content`, colours only as `var(--pr-…)`, and an `issued` list equal to the set of
   classes the CSS defines (test both directions). The compiler with the derived contract rejects a
   class outside `issued` with L-102.
3. **Layer order.** The stylesheet stack starts with `@layer engine, tokens, base, content, layouts,
   fixed;`, emits the manifest's token values as `--pr-<role>` custom properties in `@layer tokens`,
   and wraps any third-party CSS into `layer(engine)`. Browser test (Chromium): with an engine sheet
   carrying reveal's `* { font: inherit }` pattern and a content-layer rule aimed at the logo, the
   fixed logo's computed style is unchanged; a control run with the same rule unlayered does
   restyle it (proof that layering is what protects).
4. **Icons.** Inlining takes a catalog icon's SVG, replaces the manifest's declared base and accent
   source stroke colours with `var(--pr-icon-base)` and `var(--pr-icon-accent)`, and drops
   `<style>`, ids, scripts and event attributes. Surface classes set `--pr-icon-base` to
   `--pr-ink-inverse` on dark and `--pr-muted` on light, `--pr-icon-accent` to `--pr-accent` on both.
   Browser screenshot test: the pilot's three badge icons on both surfaces; sampled base-stroke
   pixels match ink-inverse (dark) and muted (light), accent-stroke pixels match the accent.
5. **`.potx` importer.** A server-only module turns a `.potx` or `.pptx` (bounded entry count and
   uncompressed size) into a draft manifest, artwork pieces with `anchor`/`flip` from `xfrm`, the
   PowerPoint layout names with a suggested Atlas layout each, and a "not imported" list (grouped
   shapes, effects, gradients). Theme colours map to roles by theme slot, never by value. An
   authenticated endpoint takes the upload and creates the draft template (unpublished) in a folder
   the caller may write. Unit tests run on a deck built in the test. A lead-run check on the
   handed-over pilot deck (kept outside the repository) confirms the zones of contract §4/§5 within
   2 px and that "not imported" names the grouped quote marks; the result goes into the log.
6. **`corporate` 1.0.0.** Authored as starter content (`workspace/templates/`), seeded and published
   1.0.0 by the starter seed; its artwork is the master's artwork extracted by the importer from the
   handed-over deck and stored in the catalog's design section (owner decision 2026-10-24, this
   run). Screenshots of the preview page for every layout on both surfaces are attached for the
   owner; the owner's review moves to DG-123.
7. **Preview page.** A route under the template asset renders every layout with sample content and
   every primitive on every surface the template allows, with fixed zones and artwork placed by
   `anchor`/`flip`, from the generated stylesheet stack. The hosted walk opens it and checks every
   layout and primitive id on both surfaces with no console error. The static slide renderer it
   needs (compiled tree → markup, no reveal) is built here; DG-223 reuses it under reveal.

**Acceptance wiring.** Inspection compiles a `presentation` against its template's latest
publication (or the `template-version` pin) and stores L-xxx issue codes; a template is validated
against the schema at inspection; approval enforces the version rules; a major publication returns
a migration report listing every presentation that follows the template with its diagnostics under
the new version; a server service and API route serve the derived contract by template name and
optional version (what DG-227's `presentation_contract` will call). Not in this item: the pin and
compare UI (DG-228), notifications to owners' inboxes, a template write tool over MCP (DG-227
decides; MCP keeps refusing template writes), measured lint L-201..L-203 and L-107 (DG-223).

**Binding.** No company name or colour literal in code, schema or tests outside fixtures and
starter/catalog content (reviewer greps the diff); `tests/fixtures/presentations/` unchanged;
nothing copied from `.review/presentations/spike/`.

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
