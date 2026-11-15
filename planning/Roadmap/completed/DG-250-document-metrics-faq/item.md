---
type: "Roadmap Item"
title: "Metrics and FAQ blocks for documents"
description: "The `metrics` (CSV tiles) and `faq` (headings as questions) containers as contract §1 defines them, drawn on the web with brand-ui `MetricCard` and `Accordion`, printed as a stat tile row and a Q/A list, and written into the flattened Markdown export."
tags: ["roadmap", "DG-250"]
timestamp: "2026-10-28T17:23:40Z"
status: "done"
---

# Metrics and FAQ blocks for documents

## Goal

The `metrics` (CSV tiles) and `faq` (headings as questions) containers as contract §1 defines them, drawn on the web with brand-ui `MetricCard` and `Accordion`, printed as a stat tile row and a Q/A list, and written into the flattened Markdown export.

## Why it matters

Customer stories and product descriptions lead with numbers and answer questions; today authors fake both with tables and headings.

## Milestones

- [x] Grammar: `metrics` (raw CSV via `parseBlockCsv`, at most 8 records) and `faq` (wrong-type warning without a heading; headings keep ids and are flagged `inFaq`).
- [x] Web views: `MetricCard` in `MetricGrid` (card and rule tones); FAQ accordion (questions as anchors) and list.
- [x] Print blocks per contract §7 and the flattened Markdown export.
- [x] Hosted walk step in light and dark.

## Acceptance criteria

Taken from the [contract](../../../Research/RS-20-web-document-presentation-role/outputs/contract.md) (it wins over the [concept](../../../Research/RS-20-web-document-presentation-role/outputs/2026-10-25-web-document-presentation-concept.md)) and the fixtures in `scripts/tests/fixtures/web-document-contract/`.

- The metrics and faq rows of fixtures `01-roles-parse` and `02-roles-diagnostics` pass.
- A link with a question's id opens that FAQ answer.
- Metrics with 4 columns take the `full` track on a wide container (role table).

## Dependencies

[DG-247](../DG-247-web-presentation-grid/item.md).

## Gates

- `pnpm gate` while working; `pnpm gate --full` once on the final commit.
- The contract adapter test `scripts/tests/web-document-contract.test.mjs` over every fixture in `scripts/tests/fixtures/web-document-contract/`: the keys this item owns pass, keys owned by later items run as `todo` naming their item. A fixture is never edited to make a test pass (contract §10).
- The affected hosted browser walk steps alone (`node scripts/tests/managed-e2e-browser.mjs --only <steps>`), light and dark.
- `brand-ui audit --strict` clean on the new views; tokens only (concept §7.2).
- Every bug fix carries a test shown to fail without the fix.

## Linked research

- [RS-20](/Research/RS-20-web-document-presentation-role/topic.md)
