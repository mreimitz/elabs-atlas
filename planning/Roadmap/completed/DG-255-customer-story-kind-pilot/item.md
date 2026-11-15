---
type: "Roadmap Item"
title: "Customer-story document kind and pilot"
description: "A `customer-story` document kind (fields title, customer, industry, audience; sections Summary, Challenge, Approach, Results, What this means, Questions; main hero split), its template, the MCP guide update, and a recreation of the Acme Cinemas customer story as the pilot."
tags: ["roadmap", "DG-255"]
timestamp: "2026-10-31T01:01:01Z"
status: "done"
---

# Customer-story document kind and pilot

## Goal

A `customer-story` document kind (fields title, customer, industry, audience; sections Summary, Challenge, Approach, Results, What this means, Questions; main hero split), its template, the MCP guide update, and a recreation of the Acme Cinemas customer story as the pilot.

## Why it matters

The RS-20 references are customer stories; the pilot proves the roles together on a real document.

## Milestones

- [x] Kind and front-matter fields in `document-kinds.mjs` with `heroDefault: "split"`; template with starter sections.
- [x] `spec_guide` and `document_validate` cover the kind and the new roles.
- [x] Pilot: the Acme Cinemas story recreated in a workspace, checked in Web and Pages, light and dark.

## Acceptance criteria

Taken from the [contract](../../../Research/RS-20-web-document-presentation-role/outputs/contract.md) (it wins over the [concept](../../../Research/RS-20-web-document-presentation-role/outputs/2026-10-25-web-document-presentation-concept.md)) and the fixtures in `scripts/tests/fixtures/web-document-contract/`.

- Creating a customer story offers the kind's sections and a split main hero with the customer as eyebrow.
- The pilot document validates without diagnostics and prints.

## Dependencies

[DG-249](../DG-249-document-heroes-picture-backgrounds/item.md) and [DG-250](../DG-250-document-metrics-faq/item.md); the pilot also uses [DG-252](../DG-252-document-galleries/item.md) when it is in.

## Gates

- `pnpm gate` while working; `pnpm gate --full` once on the final commit.
- The contract adapter test `scripts/tests/web-document-contract.test.mjs` over every fixture in `scripts/tests/fixtures/web-document-contract/`: the keys this item owns pass, keys owned by later items run as `todo` naming their item. A fixture is never edited to make a test pass (contract §10).
- The affected hosted browser walk steps alone (`node scripts/tests/managed-e2e-browser.mjs --only <steps>`), light and dark.
- `brand-ui audit --strict` clean on the new views; tokens only (concept §7.2).
- Every bug fix carries a test shown to fail without the fix.

## Linked research

- [RS-20](/Research/RS-20-web-document-presentation-role/topic.md)
