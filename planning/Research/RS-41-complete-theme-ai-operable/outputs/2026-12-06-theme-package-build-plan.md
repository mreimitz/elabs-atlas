---
type: "Research Output"
title: "Build plan: theme package (DG-547)"
description: "Data model, migration, version rules, approval flow, resolution, browser and MCP slices, tests and commit split for the theme package, with the owner's decisions of 2026-12-06 and the lead's of 2026-12-06 and 2026-12-07."
tags: ["research", "output", "RS-41"]
timestamp: "2026-12-17T15:10:27Z"
status: "review"
---

# Build plan: theme package (DG-547)

Read-only analysis of `wp/DG-547` (a6babadbc, stacked on DG-546 b54138bf1, base dd4f1bb8d). The numbers were provisional; the rebase of 2026-12-17 set migration 138, MCP contract 4.58.0 and API contract 1.82.0.

## Decisions

Owner, 2026-12-06:

- **Approver.** An administrator or a person allowed to approve every changed member's section approves a package version.
- **Pins.** A pin freezes the whole package, theme included. Today a pinned story design still takes theme updates; after this item it does not. Nothing changes visibly at migration.

Design lead, 2026-12-06 (technical, reversible before landing):

- **Historic versions.** Older member versions that content still pins or is held back on become package versions numbered `1.0.0-pinned.N`. These sort below 1.0.0, so "latest" and "same major" never pick them, and the label marks them as history.
- **Members keep their own version line** (changed 2026-12-07 by the lead; until then members moved in lockstep with the package). Migrated members already have numbers above the package's: a story design at 2.1.0 cannot take version 1.0.1. A person still sets only one number, the package's. At submit the server keeps a changed member's version when it already passes its own check, and otherwise sets the smallest one that does.
- **Designs on `base`.** Story and document designs naming the built-in `base` theme join the tenant default package.
- **Placement.** Packages show inside Design › Themes, next to their theme. There is no new section.
- **Backfill trigger.** The one-time backfill runs as the next step of the existing starter design delivery. Until it runs, resolution behaves exactly as today.
- **Held-back follow content.** Following content held back on an older member major also gets historic package versions and a member-major guard. Without them P5 fails. This goes slightly beyond the settled "pinned" wording and is recorded here.

## 1. Data model

Recommended: the package is a new document kind, `design-package`. Its YAML holds `package`, `label`, `version`, `theme`, `story-designs` and `document-designs`. Drafts, revisions, proposals, reviews, publications, history, permissions, audit, idempotency, `published_read` and `publications_list` are reused unchanged. Register it in `server/managed/asset-kinds.mjs` with `proposalSlots: ["design-themes"]`, the theme's `refusedSlots` and a small `maxBytes`.

New tables (migration 138):

- `design_package_memberships(tenant_id, member_document_id PK, package_document_id, kind, name, joined_at)`
  - Append-only.
  - A member belongs to exactly one package.
- `design_package_members(package_publication_id, package_document_id, member_document_id, member_publication_id, kind, name, version, changed)`
  - PK `(package_publication_id, member_document_id)`.
  - Sealed with `seal_publication_child()`.
  - One row per member per package version.
- `design_package_draft_members(package_draft_document_id, member_document_id, member_draft_document_id)`
  - Append-only.
- `design_package_proposal_members(proposal_id, member_document_id, submitted_document_id, submitted_revision_id, expected_publication_id)`
  - Append-only.
  - The member snapshot taken at submit.
- `content_package_publications(publication_id, document_id, package_document_id, package_publication_id, name, version, pinned)`
  - Sealed.
  - The as-approved record for content approved after this item. The legacy records `content_theme_publications`, `document_publication_designs` and `story_publication_templates` stay in use and are still written.

Rejected options:

- **Relational package tables without a document.** These need their own review state machine, inbox, idempotency, audit, history and MCP verbs, roughly doubling the work.
- **The theme document as anchor.** The package version collides with the theme's own version, and a package on `base` has no anchor.

## 2. Migration 138 and backfill

`138-design-packages.sql`, first line `-- rollback: add-only`. Older code ignores the new kind and tables, as with 130 and 132. It does three things:

- adds `design-package` to `documents_kind_check` and to both display-metadata kind checks, by drop and add;
- creates the five tables with indexes, tenant RLS policies like 081, and seal triggers;
- leaves the checksums of earlier migrations unchanged.

The backfill is not SQL, because revisions and publications need the review services. It is an idempotent `backfillDesignPackages(tx, {tenantId, actor})` in `server/managed/design-package-backfill.mjs`, run after `seedStarterDesigns` (`server/managed/starter-content-services.mjs` near 691), with a `designPackagesWaiting(tx)` check. It runs per tenant, in one transaction:

1. **Group.** Each theme starts a package (name = theme name). Story and document designs join their theme's package. Designs with no theme, or with `base`, join the default theme's package.
2. **Package 1.0.0.** Publish the package YAML through an internal proposal (`publishHeadIn` pattern, `server/managed/review-services.mjs` near 2366), then write the members and memberships.
3. **Historic versions `1.0.0-pinned.N`.** One for each distinct pair of member publication and resolved theme publication that content pins exactly (`template-version:` / `design-version:`) or is held back on.
4. **Audit.** `admin.design-packages.backfill`, with counts.
5. **Orphans.** Member publications newer than the newest package row are appended as the next package version, using `requiredPackageBump`. This runs on every pass.

Pins and follows are translated by the resolver; old front matter is never rewritten:

- **Legacy member pin:** resolves to the package version that first included that member publication.
- **New pin:** the key `package-version:`, written only by new code.
- **Follow:** `selectPublication` on the package. Legacy content gets a member-major guard.

## 3. Version rules

These go in `server/managed/design-versions.mjs` (and `.d.mts`), reusing `summary`, `RANK` and `themeLink`.

`requiredPackageBump(previous, next)` returns `{bump, suggested, reasons}`. The bump is the largest of these:

| Change | Bump |
| --- | --- |
| A changed member | That member's `requiredDesignBump` (story designs via `requiredBump`), with reasons prefixed by the member |
| Member removed | Major |
| Package renamed | Major |
| Member added | Minor |
| Label changed | Patch |
| Nothing changed | Refused |

`checkPackagePublication({previousVersion, nextVersion, previous, next})` mirrors `checkDesignPublication`: the new version must be greater, at least the required bump, and not a pre-release.

Members keep their own version line (changed 2026-12-07 by the lead, because migrated members already have numbers above the package's). The server steps each changed member at submit, before the snapshot, so a reviewer sees exactly the bytes that get approved. The package's version is checked against the required bump and never raised silently. A member whose only difference is its version number counts as unchanged.

## 4. Draft, proposal, impact, approval

New module `server/managed/design-packages.mjs`, exporting:

- `parsePackage` and `validatePackage`
- `packageOf`
- `packageDraft`
- `memberDraft`
- `packageSnapshot`
- `publishPackageVersion`, also used by the backfill and the seed

**Draft.** `designDraft` (`server/managed/content-services.mjs`) gains a `packageId` route that makes a private draft of the package publication. Member drafts open lazily through `memberDraft` and are recorded in `design_package_draft_members`. "New draft" on a packaged member opens the person's package draft. Member drafts keep the existing section save policy (DG-326's section owners).

**Submit.** The service snapshots every changed member draft's head and `expected_publication_id`. An unchanged member is dropped. A package with no change at all is refused. A packaged member submitted on its own is refused with `design-package-member`.

**Impact.**

- `impactIndexes` (`server/managed/design-resolution.mjs`) takes a list of changed designs.
- `impactReport` (`server/managed/design-impact.mjs`) lists followers per changed member only:
  - a theme reaches stories, documents and diagrams;
  - a document design reaches documents on it;
  - a story design reaches stories on it.
- The answer adds `package` and `members` fields, plus content held back by a package major.

**Approval.** One transaction, in a `design-package` branch of `approve` (`review-services.mjs` near 3699, inside `withProjection`):

1. Lock the package and its members in document-id order.
2. Recheck every `expected_publication_id`. Any mismatch is a conflict, and nothing is written.
3. Publish each changed member through an internal member proposal with its existing checks (`checkDesignApproval`, or `checkTemplateApproval` with `templateMigrationReport`). Fan-out is held back.
4. Run `checkPackagePublication`.
5. Publish the package and write `design_package_members`.
6. Run fan-out once over the union of followers, and call `forgetPublication` for every member and the package.
7. Write one `proposal.approved` audit and outbox event for the package, plus the per-member publication audits.

The approver must be allowed to approve every changed member (owner decision). Approval happens in the browser only; `proposal_approve` refuses this kind, as DG-546 does for design kinds.

**Seed and release republish.** `seedStarterDesigns` and `republishStarterTemplates` (`server/managed/starter-seed.mjs` near 1988 and 1619) append a package version through `publishPackageVersion`.

## 5. Resolution

- **`src/spec/theme-resolution.mjs`**
  - `createDesignIndex` gains `packages`.
  - `contentLinks` reads `package-version`.
  - `resolveTheme` runs a package step first. It picks a package version, then takes the design and the theme from that version:
    - pin: the `package-version` key;
    - legacy pin: the introducing version;
    - as-approved: the recorded version;
    - follow: same major or latest, with the member-major guard.
  - `chain` gains a `package` entry.
  - With no packages in the index, the code path is identical to today.
- **Theme major inside a package** (lead, 2026-12-07, following from the owner's two decisions that a rebrand is one change and that a pin freezes the whole package, theme included). A theme major reaches content only through a package major, and then it reaches every design in the package. The first major is the major of the package's first release, 1 for every backfilled package.
  - Version in the first major: a design held on an older theme major stays held, also when it is changed and approved again in 1.x.
  - Version in a later major: the package's theme applies to every design that names it and pins no theme version itself.
  - Content with only legacy records counts as being on the first major. The member-major guard covers the first major and the historic `1.0.0-pinned.N` versions. When a later major exists, the `package` entry reports it in `heldBack`.
  - Pins and the as-approved view do not change. Diagrams and illustrations that follow a theme directly keep the theme-major rule.
  - A package approval resolves and records every changed design against the theme these rules give for the proposed version. When the theme changes, the unchanged designs are checked too, and the impact report covers the content on them.
- **`server/managed/design-resolution.mjs`**
  - Package versions load through `tx.designRecords.packagePublications`, inside the `MAX_DESIGN_PUBLICATIONS` bound.
  - `subjectApproved` reads `content_package_publications` first, then the legacy records. Never only the new records.
  - `recordApprovalDesigns` and `recordStoryTemplate` also write `content_package_publications`.
  - The `live` and `as-approved` views gain a `package` field.
- **Story compile**
  - `resolveTemplate` (`server/managed/story-templates.mjs`) resolves through the package.
  - The pin check at `story-compile.mjs:564` compares a `package-version` pin with the package version, and keeps the legacy comparison as it is.
- **Every reader of `template-version` / `design-version`** handles `package-version`, with a test that fails when one ignores it:
  - `story-compile`, `story-resolution`, `source-selection`, `story-waiting`, `content-compatibility`, `story-preview`, `design-fold`;
  - `scene-sources.ts`, `template-load.ts`, `story-front-matter.ts`.
- **`src/managed/document-export/designs/zones.ts`** (built in part 3): no route resolves a document's theme, so the pages choose the package version in the browser with the shared resolver (`selectPackageVersion`, then `resolveTheme` as the document). The entries come from the Design area's packages, or from the package's publications when the document is pinned; only the design and the theme that version froze are read. `loadPrintDesign`, the editor's artwork flags and the cover logo share this read. A design in no package resolves as before.

## 6. Browser (minimal)

- **Design area** (`src/design/design-model.ts`, `design-overview.tsx`): package cards in Themes, with members grouped.
- **New draft** (`src/design/new-draft-dialog.tsx`): opens the package draft.
- **Package draft page:** members with a "changed" mark, an Edit link per member, the version field with the suggested bump, and Submit package.
- **Review** (`src/reviews/proposal-entry.tsx`, `design-impact-model.ts`, `design-impact-report.tsx`): grouping by member only.
- **Properties** (`src/managed/design-properties.tsx`, `src/story-player/compare/template-pin.ts`): Pin writes `package-version:` and removes the legacy key in one undo step. DG-329 owns the final wording.

## 7. MCP slice

Contract minor, provisional 4.40.0.

- **`design` facade**
  - `area` gains `packages`.
  - `draft` takes `packageId`; a packaged member's `sourcePublicationId` answers its member draft with `packageDraftId`.
  - `read` and `write` add `design-package`. A dry run answers `packageBump`; this is P3's dry-run path.
  - `impact` carries the `package` and `members` fields.
- **Proposals**
  - `proposal_submit` takes a package draft.
  - `proposal_get` and `proposal_review` answer `packageMembers`.
  - `proposal_approve` still refuses, naming the browser.
- **Publications**
  - `published_read` and `publications_list` answer `members` on a package.
  - Member publications answer `package`.
- **Documentation**
  - `docs/managed-mcp.md`: the design row, the guide row, Versioning, and notes on the proposal and publication tools.
  - `guide.mjs`, `skill-sources.mjs`, `mcp/skills/atlas/SKILL.md` and `references/tools.md`, then `pnpm mcp:reference`.
- **API contract** 1.71.0 (provisional), with `docs/managed-platform-contract.md`.

## 8. Tests mapped to acceptance

- **Unit**
  - `scripts/tests/design-versions.test.mjs`: P3 and P2 bumps, member added or removed, label only, nothing changed, pre-release.
  - `scripts/tests/theme-resolution.test.mjs`: the package layer, the legacy-pin introducing version, the member-major guard, as-approved through both records, and no packages behaving as today.
  - New `scripts/tests/design-packages.test.mjs`: package YAML validation, and the pure `planPackageBackfill(facts)` (grouping, historic versions, `base`, orphans).
  - `scripts/tests/managed-mcp-design-area.test.mjs`.
  - `migration-rollback-marks.test.mjs` (P7).
  - The contract, capabilities and guide-size gate files, and `mcp:reference --check`.
- **DB suites**
  - New `managed-design-packages`:
    - P1, plus a forced member conflict that leaves nothing published;
    - P2;
    - P3 at approval;
    - P4 on the server side.
  - New `managed-design-packages-migration` (P5): resolution in the live and as-approved views and the rendered HTML hashes, light and dark, before and after 138 plus the backfill. Then rerun the backfill and add an orphan.
  - Extend `managed-theme-resolution`, `hosted-design-review`, `managed-mcp-design-area` (P6) and `managed-design-seed`.
  - Keep green: `managed-template-versions`, `managed-template-versions-migration`, `managed-template-proposal-review`, `hosted-design-area`, `hosted-design-defaults`.
- **Walk**
  - Extend `designReviewWalk` (P1) and `designAreaWalk`.
  - New `designPackageWalk`: P4 and P5 screenshots, light and dark.
  - Keep green: `reviewWalk`, `designPickerWalk`, `createTemplateWalk`, `storyDesignEditorWalk`, `documentDesignEditorWalk`.

## 9. Commit split

Each commit is green on its own.

1. **Storage, migration 138, backfill, version rules and resolution.** Server only, no UI and no MCP. Transitional rule: approving a packaged member alone appends the next package version.
2. **Package draft, submit, impact and atomic approval, plus the MCP slice and the contract documents.** This removes the transitional rule.
3. **Browser and walk steps.**

## 10. Risks

- **DG-326** shares the review UI files. Commit 2 lands the server fields first, and commit 3's review UI stays at grouping only.
- **DG-329** shares `design-properties.tsx` and `template-pin.ts`. Commit 3 touches only the pin key and one line; rebase before landing.
- **DG-340** changes the shipped corporate values. Its republish must go through `publishPackageVersion`, and P5 baselines must be captured on the same tree.
- **Sealed records.** Old content publications cannot gain package records, so old as-approved views depend on the legacy records forever.
- **Rollback window.** Older code can publish a member alone; the backfill appends it as an orphan on its next run.
- **Backfill size.** Bound it in batches like `STARTER_CONTENT_BATCH_MS`, within `MAX_DESIGN_PUBLICATIONS` (2000).
- **Cache.** Clear the package and every member on approval and on backfill.
- **Locks.** A fixed lock order prevents deadlocks with member drafts being saved.

# Citations

- [DG-547 item](../../../Roadmap/completed/DG-547-theme-package/item.md)
- [RS-41 plan](2026-12-05-complete-theme-plan.md)
- [Design versions](../../../../server/managed/design-versions.mjs)
- [Design resolution](../../../../server/managed/design-resolution.mjs)
- [Theme resolution](../../../../src/spec/theme-resolution.mjs)
- [Review services](../../../../server/managed/review-services.mjs)
- [Hosted MCP reference](../../../../docs/managed-mcp.md)
