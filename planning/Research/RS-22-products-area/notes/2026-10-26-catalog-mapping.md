---
type: "Research Note"
title: "Spike: mapping catalog/org entries to products"
description: "Catalog mapping for RS-22: what the 66 catalog/org entries are (current, legacy, vendor), which carry their own SVG icon, and the seed tree DG-259 creates; finds that no analytics-cloud entry exists for the parent product."
tags: ["research", "RS-22", "spike"]
timestamp: "2026-10-26T10:10:00Z"
status: "final"
---

# Spike: mapping catalog/org entries to products

Read from `catalog/<org>.yaml` and `public/icons/org/` on main at `15d4acd8`.

## What is there

- 66 entries: the vendor entry `org`, 51 current products and 14 tagged `legacy` (LegacyView and its Publisher and Governance Dashboard, Staige, DataTransfer, Forts, Sense on Kubernetes, Insight Bot, Data Integration Open Studio, Data Integration CDC, the organization Catalog, NodeGraph, Data Integration MDM, Big Data Index).
- 42 entries draw their own SVG from `public/icons/org/<slug>.svg`; the other 24 draw a `org-generic/*` icon (the 549-icon collection, also SVG). Either way *Create product from catalog entry* has an SVG to copy into the product's Image asset (decision 12), so no entry blocks it.
- `catalog/parts/<org>.yaml` (2 gateway presets) and `catalog/parts/<org>-capabilities.yaml` (33 marketecture tiles) are parts, not products: they stay as they are and never bind.

## Finding: the parent product has no catalog entry

There is no `analytics-cloud` entry. `cloud` is **Analytics Cloud**, `cloud-government` is Analytics Cloud Government, and the platform itself is only the vendor entry `org`. The seed tree therefore binds its leaves and leaves the parent unbound, or the release catalog gains a `analytics-cloud` entry first. Recommendation for DG-259: add `analytics-cloud` (Analytics Cloud, the platform; icon `org/org`'s mark or a dedicated SVG) to `catalog/<org>.yaml` in the same item, delivered to existing tenants through the startup correction mechanism of `docs/managed-catalog.md`, so that the parent product also drives an icon diagrams can use. A product may stay unbound (`catalog` is optional), so nothing breaks without it.

## Seed tree (decision 14: only the example hierarchy)

```text
Products
├─ Analytics                      (group)
│  └─ Analytics Cloud                  → catalog/<org>/analytics-cloud (new entry, see above)
│     ├─ Answers Assistant             → catalog/<org>/answers         (own SVG)
│     ├─ Analytics           → catalog/<org>/cloud           (own SVG; entry name "Analytics Cloud")
│     └─ Automation Service            → catalog/<org>/automate        (own SVG)
└─ Data Integration               (group)
   └─ Data Integration Cloud           → catalog/<org>/data-integration-cloud    (own SVG)
```

Each seeded product gets its product file with `name`, `slug`, `summary` (the entry's description), `catalog`, `defaults.icon` (an Image asset made from the entry's SVG) and `attributes.help` (the entry's `docs`); no people, no gallery, no documentation or presentation defaults. The seed is a starter group like the DG-109 ones (`STARTER_GROUP_SLOTS` gains `products: "public-products"`), delivered once per tenant and recorded in `starter_deliveries` (schema 34).

## Candidates for the next round (not seeded)

Natural sub-products of Analytics Cloud beyond the three: `cloud-catalog`, `data-products`, `trust-score`, `data-flow`, `automl` (Prediction Service), `insight-advisor`, `reporting-service`, `alerting`, `embedded-analytics`, `mcp-server`. Natural children of Data Integration Cloud: `data-integration-pipeline-designer`, `data-integration-data-preparation`, `data-integration-data-stewardship`, `data-integration-data-inventory`, `data-integration-api-services`, `data-integration-management-console`, `data-gateway`. Client-managed products (`sense-enterprise`, `replicate`, `compose`, `enterprise-manager`, `nprinting`, `data-integration-studio`, `data-integration-data-fabric`) would form a third group. All reachable with *Create product from catalog entry*; the tree is the maintainers' call.

# Citations

- `catalog/<org>.yaml`, `catalog/parts/<org>.yaml`, `catalog/parts/<org>-capabilities.yaml`, `public/icons/org/`, `public/icons/org-generic/`
- `docs/managed-catalog.md` (startup corrections), `server/managed/folder-services.mjs` (`STARTER_GROUP_SLOTS`)
- [DG-109](../../../Roadmap/completed/DG-109-hosted-copies-and-starter-content/item.md)
