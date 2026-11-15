---
type: "Research Output"
title: "Projects area: implementation contract"
description: "The binding contract for DG-260 to DG-263: the profile-descriptor key table for the project kind and its diagnostics, server checks, folder rules, the board query, applications, follows and notifications, the releases-document grammar, the ::project directive, MCP tools and refusals, migrations and the fixtures in scripts/tests/fixtures/profile-descriptor/project/. It wins over the concept; where it is silent, the RS-22 contract's shared sections apply."
tags: ["research", "RS-23", "contract"]
timestamp: "2026-10-26T12:30:00Z"
status: "final"
---

# Projects area: implementation contract

Binding for DG-260…DG-263; the [concept](2026-10-26-projects-area-concept.md) explains, this file decides. Shared mechanics (pure inspection shape, server check codes, kind-registry fields, search, pins, refusals, migration patterns) are the [RS-22 contract](../../RS-22-products-area/outputs/contract.md) §2–§4, §7, §8, §11 and §13, applied to the `project` kind; this file states only what differs. Fixtures: `scripts/tests/fixtures/profile-descriptor/project/NN-*.yaml` with `NN-*.expected.json` (§12).

## 1. The profile-descriptor inspector and the key table

One inspector, `profile-descriptor.mjs`, takes a **key table** per kind (`profile-kinds.mjs`). The table lists each key with its type, limits, enum, and for a reference key its role and allowed target kinds. The RS-22 product table is one entry of the same registry (added by DG-256). The `project` table:

| Key | Required | Type and limit |
| --- | --- | --- |
| `name` | yes | text 1–200, not blank |
| `slug` | yes | `^[a-z0-9][a-z0-9-]{0,63}$` |
| `type` | yes | enum `software, extension, mcp-server, demo, story, research, other` |
| `stage` | yes | enum `planning, building, testing, released, archived` |
| `summary` | no | text ≤ 280 (the card's two lines) |
| `archivedReason` | no | text ≤ 500; only with `stage: archived` (else `unknown-prop`) |
| `image` | no | `ws/<uuid>`, role `image`, target kind `image` (SVG or raster) below the folder |
| `about` | no | `ws/<uuid>`, role `about`, target kind `doc` below the folder |
| `releases` | no | `ws/<uuid>`, role `releases`, target kind `doc` with front matter `kind: release-notes` below the folder |
| `gallery` | no | ≤ 64 `ws/<uuid>`, role `gallery`, target kind `image`, no duplicates |
| `owner` | yes | `{subject}` one known active person |
| `contributors` | no | ≤ 256 `{subject, since: YYYY-MM-DD}`, no subject twice, never the owner |
| `links` | no | ≤ 32 `{label 1–80, url https only ≤ 2,000, kind: github|sharepoint|docs|site|other}` |
| `tags` | no | ≤ 32 of `^[a-z0-9][a-z0-9-]{0,31}$`, no duplicates |
| `products` | no | ≤ 32 `ws/<uuid>`, role `product`, target kind `product` (anywhere readable) |
| `related` | no | ≤ 64 `ws/<uuid>`, role `related`, any kind but `catalog-entry` and `presentation-template` (anywhere readable) |
| `attributes` | no | as RS-22 §1 |

Diagnostics and `references` as RS-22 §2; `not-in-enum` covers `type`, `stage`, `links[i].kind` and a non-https url (`bad-ref` for a url that is not a URL); `since` that is not a date is `wrong-field-type`.

## 2. Server checks (beyond RS-22 §3)

| Check | Code | Rule |
| --- | --- | --- |
| Below the folder | `ref-invalid` | `image`, `about`, `releases`, `gallery[i]` must be below the project folder (no nesting, so "below" is the folder and its plain sub-folders) |
| Readable anywhere | `ref-missing` | `products[i]`, `related[i]` the caller may read |
| Owner is a co-owner | — (side effect) | saving a project file whose `owner` is not a `folder-owner` of the folder adds that grant in the transaction; only an existing co-owner or an administrator may set `owner` (else 403 `forbidden`) |
| Contributors | 400 `invalid-request` | `contributors` may not be written through the text or `project_set`: the apply flow (§5) and *Add person* (`PUT …/contributors`, co-owners only) write it; a text save that changes it is refused naming the key |
| Stage | — | `stage` is written by `PUT …/stage` (§4) and by the text save; a text save by a non-member is refused like any other write |
| No nesting | 409 `conflict` | a project folder may not contain a project folder; a project file may not be created below another project |
| Releases kind | `ref-invalid` | `releases` must name a document whose front matter has `kind: release-notes` |

Title follows `name`; rename and move as RS-22 §5; folder publication as RS-22 §5 (slug must be free).

## 3. Folder and slot

Slot `public-projects`, name "Projects", icon `FolderKanban`; the eighth fixed Public child (after Products in `PUBLIC_AREA_CHILDREN`; DG-260 ships it before Products' slot exists, so the order is "after Catalog" until DG-256 inserts Products before it). `Folder.profile` `{kind: "project", documentId, name, slug, iconDocumentId|null, stage, type}` on a project folder (and the same field carries `kind: "product"` later). Groups do not exist: `POST /api/v1/folders` below Public/Projects is 400 unless it is the `createProject` transaction.

## 4. DTOs and routes (`x-work-item: DG-260`, board routes `DG-261`, flows `DG-262`)

```ts
ProjectCard = { folderId, documentId, name, slug, type, stage, summary, iconDocumentId|null,
  coverDocumentId|null, owner: SubjectDisplay, contributorCount, followerCount, tags: string[],
  products: {documentId, name, iconDocumentId|null}[], lastRelease: {version, date}|null,
  lastActivityAt, draft: boolean, publicationId|null }
ProjectResolved = { document, etag, revisionId, publicationId|null, project: { …all keys of §1 resolved:
  image/about/releases/gallery as ProductAsset|ProductPicture (RS-22 §6), owner and contributors as SubjectDisplay with since,
  products as ProjectCard.products, related as ProductAsset[], links, tags, attributes },
  applications: { open: Application[] } (owner and co-owners only; others get `open: []`),
  following: boolean, followerCount, diagnostics }
Application = { id, projectDocumentId, applicant: SubjectDisplay, note, createdAt, status: "open"|"approved"|"declined"|"withdrawn", decidedBy|null, decidedAt|null, comment|null }
```

| Route | Operation | Rule |
| --- | --- | --- |
| `GET /api/v1/projects?q&type&tag&product&owner&scope=all|mine|contributing|following&archived=true|false&stage&limit&cursor` | `listProjects` | `ProjectCard[]` the caller may read, sorted by `lastActivityAt` desc; `mine` adds the caller's Personal projects as `draft: true`; the search service answers `q` through the same index as search; cursor as the document list |
| `GET /api/v1/projects/{documentId}` | `getProject` | `ProjectResolved` with `ETag` |
| `POST /api/v1/projects` | `createProject` | `{parentFolderId, name, slug, type, summary?}` → 201 `{folder, document}`; creates the folder, the file (`stage: planning`, `owner` = caller) and the caller's `folder-owner` grant; the parent is a folder below the caller's Personal › Documents (anyone), or Public/Projects (administrators only; decision 21: everyone else drafts in Personal and publishes the folder) |
| `PUT /api/v1/projects/{documentId}` | `setProject` | the §1 keys except `contributors` and `stage`, with `If-Match`; one revision through the preserving YAML path |
| `PUT /api/v1/projects/{documentId}/stage` | `setProjectStage` | `{stage, reason?}` with `If-Match`; owner, co-owners (and administrators); on a Public project writes the revision **and** publishes it in the same transaction (self-approved, audited `project.stage`), revision summary "Moved to <Stage>"; on a Personal draft only the revision |
| `PUT /api/v1/projects/{documentId}/contributors` | `setProjectContributors` | `{subjects}` co-owners only; grants follow (added for new, removed for dropped) |
| `PUT /api/v1/projects/{documentId}/owner` | `setProjectOwner` | `{subject}` by the owner (to a co-owner) or an administrator (to anyone; the grant is added) |
| `POST /api/v1/projects/{documentId}/applications` | `applyToProject` | `{note ≤ 1,000}`; 409 when the caller has an open one or is a member; writes `project-application` entries for owner and co-owners |
| `GET /api/v1/projects/{documentId}/applications?status=` | `listApplications` | co-owners: all; the applicant: their own |
| `POST /api/v1/projects/{documentId}/applications/{id}/decision` | `decideApplication` | `{decision: "approve"|"decline"|"withdraw", comment?}`; approve (co-owners) adds the grant and the `contributors` entry with `since` today in one transaction and writes `project-application-approved` for the applicant; decline likewise with the comment; withdraw by the applicant; a decided application is 409 |
| `PUT /api/v1/projects/{documentId}/follow` / `DELETE …/follow` | `followProject`, `unfollowProject` | per-person row; members are implicit followers and cannot unfollow |
| `GET /api/v1/projects/{documentId}/uses` | `listProjectUses` | as RS-22 `listProductUses` without the sub-products flag |

## 5. Applications and follows: storage

- `project_applications(id, project_document_id, applicant_subject_id, note, status, created_at, decided_by, decided_at, comment)`; one `open` row per (project, applicant) by partial unique index; status transitions open → approved | declined | withdrawn only; rows are kept (history).
- `project_follows(project_document_id, subject_id, created_at)`; members are not stored as follows (they are implied by grants) so `followerCount` = follows ∪ members.
- Notification events added to the `notification_entries` CHECK: `project-application` (actionable: the entry carries the application id; the inbox renders Approve / Decline calling §4's decision route), `project-application-approved`, `project-application-declined`, `project-release` (a publication of the `releases` document: followers and members except the publisher), `project-stage` (a published stage change: followers and members except the mover). Email and digest per DG-210; Mute per asset applies.

## 6. The releases document

A document of kind `doc` with front matter `kind: release-notes` (added to the document-kind enum of DG-140 with required field `title` only; export style `internal-report`). Body grammar for the timeline: each `## <version> — <date>` heading (version `^v?[0-9][0-9A-Za-z.\-]*$`, date `YYYY-MM-DD`; the dash may be `—`, `–` or `-`) opens a release; bullets below it are its changes; a bullet starting with `**New**`, `**Improved**` or `**Fixed**` maps to the change type, else `improved`; text between heading and bullets is the release's note. Headings that do not match are shown as a release without version or date, in document order. `releasesFromDocument(markdown)` is pure (`src/settings/releases-from-document.ts`) and feeds the changelog block of `about-tab.tsx`. *Add release* inserts `## <next version> — <today>` with one empty bullet at the top of the body (next version = the last version with its final number incremented, else `v0.1.0`). The card's `lastRelease` is the first release of the current publication of the document.

## 7. The board (DG-261)

- Columns: `planning`, `building`, `testing`, `released`; `archived` shown only with `archived=true`, dimmed, after Released.
- Sort inside a column: `lastActivityAt` desc (the latest of: publication of the project file, publication of its `releases` document, a `project-stage` event). No manual order.
- Filters are query parameters of `listProjects`; the filter state persists in `localStorage` under `atlas.projects.filters` (try/catch, cleared on account change).
- Drag: the Explorer's drag encoding; drop rules in `src/managed/stage-drop.ts` (pure): a card lifts only when `ProjectCard.permissions.setStage` is true (added to the card); a drop calls `setProjectStage` with the card's `etag`; a stale etag re-reads and retries once; an Archived drop asks for the reason in a small dialog.
- The Mine toggle sets `scope=mine`; draft cards open the Personal page and show the ribbon; a draft has no Follow.
- Phone (≤ 480px): one column at a time with a stage tab row; no drag; the page's stepper (owner, co-owners) or the kebab moves the stage.
- List view: the Explorer list over the same `ProjectCard[]` with columns name, type, stage, owner, last release, last activity, tags.

## 8. The `::project` directive

`project: { keys: ["ref", "show", "internal"], required: ["ref"], enums: { show: ["card", "name"] } }`; `ref` a `ws/` reference to a project file, pin kind `project`; `card` renders the board card (without hover actions) linking to the Project page; `name` the name as a link. PDF draws the card; the Markdown zip writes `**<name>** (<type>, <stage>) — <summary>` with the logo file beside it. `reference_search want: "project"` returns `::project{ref="ws/<id>"}`.

## 9. MCP

| Tool | Input | Output |
| --- | --- | --- |
| `project_list` | the `listProjects` parameters | `{items: ProjectCard[], nextCursor}` |
| `project_get` | `{documentId}` | `ProjectResolved` (+ `viewUrl`) |
| `project_create` | `{parentFolderId, name, slug, type, summary?}` | `{folder, document, etag}` |
| `project_set` | `{documentId, etag, …§1 keys except contributors and stage}` | `ProjectResolved` |
| `project_stage_set` | `{documentId, etag, stage, reason?}` | `ProjectResolved` |
| `project_apply` | `{documentId, note}` | `Application` |
| `project_application_decide` | `{documentId, applicationId, decision, comment?}` | `Application` |
| `project_follow` | `{documentId, follow: boolean}` | `{following, followerCount}` |
| `project_release_add` | `{documentId, version?, date?, changes: [{type?, text}]}` | the releases document's new etag and revision (creates the document when the project has none) |

Refusals as RS-22 §11 with the sentence "This is a project file, not a diagram or a Markdown document: use project_get and the project_* tools." `workspace_tree` lists `project` in Public/Projects' `proposalKinds` and marks project folders with `profile`. `spec_guide kind: "project"` returns §1, §2 and §6 with one full example.

## 10. Search

`searchIndexText` for `project`: title `name`; body `slug`, `summary`, `type`, `stage`, `tags`, link labels, attribute keys and values. The board's `q` uses the same index.

## 11. Migrations

- `045-projects-slot.sql` (pattern 036): `public-projects`.
- `046-project-kind.sql` (pattern 030): stored kind `project`, pin kind `project`, the `export_parts` name; plus `project_applications`, `project_follows`, and the five notification events in the `notification_entries` CHECK.
- Products later: `047-products-slot.sql`, `048-product-kind.sql` (renumbered from RS-22 §13).
- Document kind `release-notes`: no migration (front matter is content).

## 12. Fixtures

`scripts/tests/fixtures/profile-descriptor/project/`, run by `scripts/tests/managed-profile-descriptor.test.mjs` with the `project` key table; expected `{valid, diagnostics: [{code, path}], references: [{id, role}]}`.

| Fixture | Proves |
| --- | --- |
| `01-full-valid` | every key; references in order (image, about, releases, gallery, products, related) deduplicated |
| `02-minimal-valid` | `name`, `slug`, `type`, `stage`, `owner` |
| `03-missing-required` | `missing-field` for `type`, `stage`, `owner.subject` |
| `04-enums` | `not-in-enum` on `type`, `stage`, `links[0].kind`, an http url, a bad tag |
| `05-archived-reason` | `archivedReason` on a non-archived project is `unknown-prop`; on an archived one valid |
| `06-contributors` | duplicate subject `duplicate-id`, owner listed as contributor `duplicate-id`, `since` not a date `wrong-field-type` |
| `07-bad-refs-and-limits` | `bad-ref` on a non-ws `about`, 33 tags `out-of-range`, 65 gallery items contribute no references |
| `08-releases-grammar` | not a descriptor fixture: `scripts/tests/fixtures/release-notes/*.md` with expected `ReleaseNote[]` for `releasesFromDocument` (versions with and without dates, typed and untyped bullets, a non-matching heading, an empty document) |

Database tests (`scripts/integration/managed-projects.test.mjs`): each §2 row; createProject in Personal and in Public by an administrator; stage set on a Public project publishes in one transaction and writes `project-stage` to a follower and not to the mover; application lifecycle including the one-open rule, approve adding grant and contributor atomically, decline with comment, withdraw; follow and unfollow; `listProjects` scopes and the Mine overlay never showing another person's draft; folder publication of a project folder rewriting its references.

# Citations

- [Concept](2026-10-26-projects-area-concept.md), [reuse spikes](../notes/2026-10-26-reuse-spikes.md), [RS-22 contract](../../RS-22-products-area/outputs/contract.md)
- `src/settings/release-notes.ts`, `src/settings/about-tab.tsx`, `src/managed/drop-move.ts`, `server/managed/image-descriptor.mjs`, `server/managed/document-references.mjs`
- `docs/managed-platform-contract.md` (DG-126, DG-134, DG-140, DG-143, DG-154, DG-181, DG-204, DG-210), `docs/managed-mcp.md`, `docs/managed-storage.md`
