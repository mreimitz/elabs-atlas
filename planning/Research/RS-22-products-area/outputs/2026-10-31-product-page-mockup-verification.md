---
type: "Research Output"
title: "Product page mockup: verification and frame inventory"
description: "Recorded browser and build proof for the four product-page concept frames; explicitly separate from live product implementation."
tags: ["research", "RS-22"]
timestamp: "2026-10-31T17:13:57Z"
status: "draft"
---

# Product page mockup: verification and frame inventory

## Deliverables

- [Self-contained interactive mockup](./product-page-concept.html).
- [Design specification and integration handoff](./2026-10-31-product-page-editorial-concept.md).
- Full light frame: `.evidence/product-page-concept/full-light.png` (local only, ignored by Git).
- Full dark frame: `.evidence/product-page-concept/full-dark.png` (local only, ignored by Git).
- Sparse light frame: `.evidence/product-page-concept/sparse-light.png` (local only, ignored by Git).
- Phone light frame: `.evidence/product-page-concept/phone-light.png` (local only, ignored by Git).

Screenshots and build source are local evidence, ignored by Git; the HTML and design documents are the durable planning deliverables. The HTML embeds its script, styles and font resources, including the Source Sans license. It uses illustrative assets and no Atlas API calls. The external review controls are not proposed product tabs.

## Verified in this task

- Production build of the isolated mockup passes with installed React and Atlas component packages. No package installation or application-source change.
- Strict brand-ui static audit of the authored mockup component passes: zero style issues, zero content-slop findings. This is not a rendered contrast audit.
- Full light and full dark frames rendered in the browser with the actual organization themes.
- Desktop measurement at 1440px: main content 976px, facts 264px, no document horizontal overflow.
- Main figure, documentation, presentation and gallery measured identical left/right coordinates in the final desktop view: 272.5 / 1248.5px at the restored browser width. The absolute position depends on the pane; equality is the invariant.
- Full dark DOM check: exactly one product-icon element, five Avatar elements, organization dark theme active, no horizontal overflow.
- Sub-products initially show six; Show all (8) reveals both Data Gateway and the organization Catalog. Show fewer restores the initial list.
- Sparse reader frame contains only page identity, summary and header actions/navigation; no asset, facts or people placeholders. Maintainer review switch reveals the quiet missing-default lines, including documentation.
- Actual browser viewport 390×844: document width 390px, product frame width 390px, one content track of 350px, five avatars. Full-page screenshot includes content then facts, with no sideways scrolling.
- Inline Next slide shows the second slide. Present opens the existing Dialog with that same selected slide; Escape closes it.
- Illustration Expand opens an existing Dialog; Escape closes it.
- Temporary browser viewport override was reset after inspection. Final interactive view returns to Full · Light, first slide.

## Limitations

- No production product rendering, saving, permissions, scoped picker, draft lock, reference counts, real deck rendering or live navigation was exercised. Mockup dialogs explicitly explain those boundaries.
- The illustrative phone slide uses compact re-composition; real presentation integration must retain authored slide ratio and existing viewer controls, as stated in the design handoff.
- Dense illustration text is an overview on phone. Production needs the existing zoomable figure lightbox; this sample only demonstrates expansion.
- No complete keyboard/screen-reader audit, rendered contrast matrix, physical-device test, 200% browser-zoom run or animation/performance trace was performed. Long-summary and maximum-list/gallery states are specified for implementation, not claimed as tested here.
- The build reports two existing token-CSS SVG fragment resolution warnings (`%23g` / `%23b`). Rendering succeeds; this does not establish a production bundle/performance pass.
- Existing concurrent storytelling changes in the shared checkout were preserved. No commit, merge or deployment was performed.

# Citations

- [Design specification](./2026-10-31-product-page-editorial-concept.md).
- [Products topic](../topic.md).
- organization light theme (in the source repository) and organization dark theme (in the source repository).
