---
type: "Roadmap Item"
title: "Registry entry, source grammar, compiler and validator"
description: "All 33 fixtures pass through the runner; the compiler's tree for the pilot is snapshot-tested; the parser is shared with the client bundle (no server-only code path)."
tags: ["roadmap", "DG-221"]
timestamp: "2026-10-24T20:06:16Z"
status: "done"
depends_on: ["DG-136"]
effort: "M (3 days)"
priority: "P1"
---

# Registry entry, source grammar, compiler and validator

## Goal

All 33 fixtures pass through the runner; the compiler's tree for the pilot is snapshot-tested; the parser is shared with the client bundle (no server-only code path).

## Why it matters

Realises the Markdown source with directives, positions as attributes and stable ids (P3, P14) and the vocabulary, schema and sanitizer layers of the enforcement stack (P5, P25) on which every other presentation item builds.

## Milestones

- [x] Registry entries with `inspect`, `references`, `fragments`, `flatten`, `ui` stubs → the kind checks in SQL and the API contract accept `presentation`; `diagram_write`/`document_write` refuse it naming `presentation_write`.
- [x] Slide splitter and header parser (`--- {#id layout=… }`), `::slot`, `:::box`, `::notes`, `==key phrase==`, `reveal`/`only`/`{.fragment}`, visibility flags; generated ids on save (`#s-`, `#b-`, `#e-`) → `tests/fixtures/presentations/pilot-ai-analysis.md` parses to 15 slides with the expected ids kept and no new ids on a second save (idempotence test).
- [x] Primitive vocabulary with typed attributes from the contract (§6), parent rules, budgets → every `L-004`, `L-006`, `L-008`, `L-009` fixture reports exactly its code.
- [x] Sanitizer for custom HTML (allowlist, class regex, no `style`/`id`/`on*`/`<svg>`), every removal a diagnostic → `L-101`…`L-105` fixtures.
- [x] Brand rules L-106…L-110 (tone count, key-phrase count, contrast pairs, fixed-chrome addressing) → their fixtures.
- [x] Reference rules L-301…L-303 with the harness seeding the README's assets → their fixtures; `valid-minimal` and the pilot report zero errors.
- [x] `expected.json` runner: for each file, codes/severities/slide/region must match exactly → the runner is part of `pnpm gate`.

## Linked research

- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)

## Item draft (RS-18 PR-1)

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
