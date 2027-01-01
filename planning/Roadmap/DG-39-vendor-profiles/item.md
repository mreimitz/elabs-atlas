---
type: "Roadmap Item"
title: "Vendor profiles from public material: SAP (repo), AWS, Azure, GCP technical + visual; Databricks pill set; the organization deck's 11 diagrams reproduced side by side"
description: "Vendor profiles from public material: SAP (repo), AWS, Azure, GCP technical + visual; Databricks pill set; the organization deck's 11 diagrams reproduced side by side"
tags: ["roadmap","DG-39","v2","V2","P2"]
timestamp: "2027-01-01T17:10:00Z"
status: "blocked"
priority: "P2"
release: "v2"
milestone: "Later"
track: "v2"
effort: "L (5 days)"
depends_on: ["DG-38"]
source: "planning/Research/RS-04-visual-lens/outputs/2026-09-27-visual-lens-concept.md, planning/Research/RS-05-style-system/outputs/2026-09-27-style-system-concept.md — style-system concept §1, §4, S6, S7"
deferred_by: "Owner decision 2026-10-02; professional organization internal platform first"
mcp: "n/a: profile data, no new capability"
---


# DG-39 Vendor profiles from public material

On hold (owner decision 2027-01-01): parked in "Later", outside the order of delivery ([implementation plan](/Roadmap/plans/2027-01-01-implementation-plan.md)). Status `blocked` stands for the hold, since a roadmap item has no `proposed` status; it comes back only when the owner lifts the hold. Its dependency on DG-83 was removed the same day: DG-83 exists neither as an open nor as a retired item in this repository.

> **V2 backlog — explicitly postponed by the owner on 2026-10-02.** This work starts after the internal platform release and is not a direct or indirect V1 launch gate. Its historical feature scope remains design input.

## Current scope — 2026-10-02

Additional vendor profile research/reproductions remain deferred. The shipped organization identity remains authoritative; this item does not authorize a multi-vendor shell.

The remaining historical feature specification below is design input, not an instruction to override [CURRENT.md](../plans/current.md).

Read both concept docs (`2026-09-27-visual-lens-concept.md`, `2026-09-27-style-system-concept.md`, decisions S1–S9) and `docs/verified-apis.md` first.

## Finding

- Public material only (S6). SAP's `btp-solution-diagrams` repo is machine-readable — mine it first; AWS container/category hexes are triangulated; Azure/GCP need visual inspection of published reference diagrams; brand hexes that disagree across sources stay out.

## Change

1. SAP first: extract colours, icon rules, templates from the repo → `sap-btp` (technical) + `sap-btp-solution` (visual), `fidelity: verified` where the repo states it.
2. AWS: `aws-reference` (verified containers + categories) and `aws-solution` (approximate, icon-tile anatomy, numbered steps).
3. Azure / GCP: approximate profiles from Well-Architected rules + published reference diagrams inspected in the browser (screenshots in the findings doc).
4. `databricks-medallion`: a pill vocabulary (BRONZE/SILVER/GOLD + literal colours) usable by any visual profile.
5. organization deck reproduction: the 11 diagrams as workspace examples with tuned `visual:` layers; side-by-side screenshots against the slides; deviations listed; the maintainer's on-brand acceptance.

## Acceptance

- Every profile validates against the schema, carries `fidelity` and `source`; the findings doc has a side-by-side per vendor; the 11 the organization reproductions accepted by the maintainer.

## Test / gate

When this deferred item is explicitly scheduled, revalidate its APIs and scope against the current standalone repository. Run `pnpm check`, focused tests, and real browser evidence appropriate to the change. Preserve local mode, existing organization presentation, and read-only diagram guards. Old monorepo/off-CI commands are not applicable.

## Scheduling boundary

This item remains open but is not a dependency of the Azure internal release. Re-harden before implementation; filing or retaining it does not authorize implementation, external publication, or changes in another repository.

## Original roadmap metadata

Preserved verbatim from `roadmap/v2/DG-39-vendor-profiles.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-39
title: "Vendor profiles from public material: SAP (repo), AWS, Azure, GCP technical + visual; Databricks pill set; the organization deck's 11 diagrams reproduced side by side"
status: planned
track: v2
priority: P2
effort: L (5 days)
depends_on: [DG-38]
touches:
  - profiles/{sap-btp,sap-btp-solution,aws-reference,aws-solution,azure-reference,azure-solution,gcp-reference,gcp-solution,databricks-medallion}.yaml (new)
  - workspace/examples/org-marketecture/*.yaml (new — the deck's 11 diagrams)
  - docs/findings/DG-39-fidelity.md (new — side-by-side per profile)
source: docs/2026-09-27-visual-lens-concept.md, docs/2026-09-27-style-system-concept.md — style-system concept §1, §4, S6, S7
release: v2
milestone: V2
deferred_by: Owner decision 2026-10-02; professional organization internal platform first
```
