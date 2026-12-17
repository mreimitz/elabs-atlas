---
type: "Research Output"
title: "Plan: one complete theme, operable by AI"
description: "Seven delivery steps that make one Design-area theme package carry every asset's design except the application look, and let a design owner's AI session take it from start to proposal with preview over MCP."
tags: ["research", "output", "RS-41"]
timestamp: "2026-12-06T12:00:00Z"
status: "review"
---

# Plan: one complete theme, operable by AI

## Target

The Design area holds one theme package per brand, in light and dark. The package is the whole design
of every Atlas asset: colours, fonts, artwork, design elements, the look of diagrams and
illustrations, and the story and document templates. Only the application look (the Atlas interface
itself) stays in the edition build.

A design owner's AI session can create or copy a package, fill it, preview real content with it in
light and dark, and submit it as a proposal. A person approves it and makes it the default in the
browser.

## Decisions already taken (owner, 2026-12-05)

1. The application look stays in the edition build. Everything else is part of the theme.
2. A theme and its story and document templates move as one package: one version number, one
   proposal, one impact report, one approval and one publication.
3. Starting a design, the authorized person chooses between a neutral empty design and a copy of the
   current published version.
4. Section design owners may change designs over MCP, not only administrators.
5. An AI session goes as far as proposal, preview and impact report. Approval and the tenant default
   stay with a person in the browser.
6. Fonts become files uploaded with the theme.
7. Catalog product icons stay in the catalog with their own upload; the theme package carries brand
   pictures only.

## The gaps today

### The theme does not hold everything

| Part | Today | Evidence |
| --- | --- | --- |
| Colours, artwork, logos, slide and document roles | In the theme | `server/managed/theme-schema.mjs` |
| Font files | Not in the theme. The theme names a font; the files ship in the edition build | Theme `fonts` are names only; files come from the pack |
| Diagram look (cards, lines, spacing, technical and visual styles) | Not in the theme. Only colours come from the theme; the shapes are the style profiles in the build | `src/style/profiles/`, the pack's `dialect.profiles` (`docs/organization-pack.md`) |
| Story and document templates | Separate designs with their own versions, proposals and approvals that name a theme | Story design `theme` field, document design `theme: base` start (`server/managed/document-design.mjs`) |

### The AI connection cannot do the job

1. A brand-new theme or document design cannot be written over MCP. New drafts are created shared
   (`server/managed/content-services.mjs`, the new-design create), while the MCP writes and artwork
   verbs accept only the caller's own private draft (`ownDraft` in
   `server/managed/mcp/design-tools.mjs` and `server/managed/mcp/design-area-tools.mjs`). No test
   writes into a new draft (`scripts/integration/managed-mcp-design-area.test.mjs`). Found by reading
   code; not reproduced on a running server.
2. No tool writes a document design. `document_write` accepts Markdown documents only
   (`server/managed/mcp/document-write-tools.mjs`).
3. Story designs have no empty start, only the PowerPoint import, which drops artwork.
4. A copy of a published design can only become its next version. Renaming it makes a major release of the
   same design, never a separate design.
5. Design writes over MCP are administrator-only, and they sit in a tool group that needs a client
   reconnect.
6. Artwork goes one piece per call, base64 through the model's context, at most 512 KiB.
7. `find` does not list design kinds.

### Nobody can test a draft

1. Stories, documents and diagrams render with published designs only. The 2027 update built
   throwaway local servers to see a draft.
2. The server PDF failed (422 `render-failed`), so PDFs were made by browser print.
3. Version-number rules answer only at approval.

### The theme cannot hold a rebrand's images

A corporate rebrand brings many images: logos, icons, design elements, backgrounds and photos. Read
on 2026-12-05:

| Limit | Today | Evidence |
| --- | --- | --- |
| Number of pieces | At most 64 per theme, logos included (logos are artwork keys) | `artwork` `maxProperties: 64` in `server/managed/theme-schema.mjs` |
| Formats | SVG and PNG only; no JPEG or WebP, so photos and large backgrounds do not fit | `DATA_URL` in `server/managed/theme-artwork-services.mjs` |
| Size | At most 512 KiB per piece (413 above) | `server/managed/theme-artwork-services.mjs` |
| Transport | One piece per call, as a base64 data URL in a JSON body; over MCP through the model's context | `POST /api/v1/documents/{documentId}/theme-artwork`, `server/managed/mcp/design-area-tools.mjs` |
| Order | A flat list of slugs; no kinds such as logo, icon, element or background | `server/managed/theme-schema.mjs` |
| Larger pictures | Image assets take JPEG and WebP up to 16 MiB, but they belong to one document and only a story design can name one (`asset:<id>`); a theme and a document design name theme artwork only | `server/managed/asset-kinds.mjs`, `server/managed/story-template-schema.mjs`, `server/managed/document-design-schema.mjs` |
| MCP pictures | The media stage takes base64 of at most 3 MiB; one MCP request is at most about 4 MiB | `server/managed/mcp/transport.mjs` |

Product icons in the catalog are a separate store with the same limits (SVG or PNG, 512 KiB, one per
upload, `server/catalog-core.mjs`). They describe products, not the brand, so they stay in the catalog
with their own upload (owner decision 2026-12-05).

## Delivery steps

The owner approved all seven steps as roadmap items on 2026-12-05: Step 1 is DG-546, Step 2 DG-547,
Step 3 DG-548, Step 4 DG-549, Step 5 DG-550, Step 6 DG-551 and Step 7 DG-552.

### Step 1: the AI connection works on every draft

Small and independent; it removes the refusals that pushed the 2027 work into the browser.

- Every new draft, empty or copied, is private to its author until proposed, as copied drafts already
  are. Alternatively, the MCP check accepts any draft the caller owns. Pick one; both close the gap.
- One write verb for every design kind (theme, story design, document design), with a dry run that
  returns diagnostics.
- Section design owners may write, upload and propose in their section; administrators everywhere.
  The same rule as the browser.
- Design writes move into the always-on tool group that already carries `design`, so no reconnect.
- `find` lists design kinds.
- Contract bump, documented rows in `docs/managed-mcp.md`, skill reference.

**Acceptance:** over MCP, a design owner creates an empty theme, writes it, adds a piece of artwork
and submits it, then does the same for a document design. Each new test fails without the change. An
administrator-only test still refuses a reader.

### Step 2: the theme package

The structural step. Do it before the open versioning screens of the design review and picker items
are finished, or that work is built twice.

- A package is a theme plus its story designs and document designs. It has one version number, one
  draft, one proposal, one impact report, one approval and one publication.
- Recommended storage: keep each member as its own document and add a package record that pins one
  revision of each member. Merging all members into one document would break existing references.
- Authors still choose a story design or a document design inside a package. Their content follows the
  package version; following and pinning move to the package level.
- Version rules apply to the package: if any member removes or narrows something, it is a major
  release.
- Migration: today's corporate theme and its designs become package 1.0.0, with every as-approved
  view unchanged.

**Acceptance:** one proposal holding a theme, two story designs and two document designs is reviewed
and approved in one step. A story and a document that follow the package change together. Existing
content looks pixel-identical before and after the migration, in light and dark.

### Step 3: start empty or copy the published package

- **Empty:** the neutral base theme with the base templates, for every kind, including story designs
  for the first time.
- **Copy:** the current published package as a draft of its next version. A copy may also take a new
  name and become a separate package, as the 2027 update needed next to the old design.
- The same two choices in the browser and over MCP.

**Acceptance:** both choices, for the package and for each member kind, in the browser and over MCP.
A renamed copy publishes next to the original without changing it.

### Step 4: fonts in the theme

- The theme carries font files (WOFF2 preferred) per family, weight and style, each with its source
  and licence. Product policy N6 (every shipped font recorded with its licence) changes so that a
  theme records its own fonts. The owner signs off the policy wording.
- Fonts reach every surface: canvas, stories, document pages, print and PDF, and the published viewer,
  which embeds them because it is self-contained.
- A missing or failing font falls back to the base font and says so.
- The application look keeps the edition build's fonts.

**Acceptance:** a theme with an uploaded font shows it in a story, a document PDF and a published
viewer opened offline. A theme without a licence record is refused at proposal.

### Step 5: the diagram look in the theme

Depends on the open item that makes diagrams and illustrations read every colour from the theme.

- The theme's `diagram` group gains the technical and visual style: card shape, lines, spacing and
  labels, the content of today's style profiles.
- The base theme carries the shipped profiles. An edition's own profiles become its base package's
  values instead of build files.
- A diagram's file is unchanged. Its style choice still says technical or visual; the theme supplies
  the look.

**Acceptance:** a theme that changes the visual style changes a standalone diagram on its theme, and
an embedded diagram in a story on that package, on screen, in the PDF and in the published viewer. A
diagram on another theme is unchanged.

### Step 6: the theme image library, bulk upload and bundle import

- The theme's images become a library: no fixed limit of 64 (a limit sized for a full rebrand,
  recorded in the contract), SVG, PNG, JPEG and WebP, a larger size limit for backgrounds and photos,
  and a kind for every piece (logo, icon, element, background, photo).
- Every template kind (story design, document design, the diagram look) names a library piece the
  same way, so no template needs a document's Image asset for brand pictures.
- Replacing a piece under the same slug changes every template that names it; the impact report lists
  them.
- Upload outside the model's context. The session sends the content hashes it needs; the server
  answers which it already has and returns short-lived upload links for the rest. The files then go by
  plain HTTP, never through the model. This covers artwork, fonts and template pictures.
- Bundle import: one manifest, listing the package members, their sources and file hashes, creates or
  updates a package draft in one transaction. The 2027 bundle's manifest is the model.
- Bundle export does the reverse, so an edition can keep its design in its repository.

**Acceptance:** 49 pieces of artwork and four font files reach a draft through one manifest call and
one upload pass. The model's context never holds file bytes. A theme holds 150 pieces, among them a
4 MiB JPEG background, and a document design and a story design both show it.

### Step 7: preview a draft

- Render chosen real content against a draft package, in light and dark, as page images or PDF, in the
  browser and over MCP: stories, documents, standalone and embedded diagrams, and illustrations.
- The design owner keeps the sample set (the planned template review stories), and the impact report
  uses it.
- The dry run reports the version the change needs ("this needs a major release") before approval.
- The server PDF must work for draft designs. The 2027 failure (422) is reproduced and fixed here.

**Acceptance:** a draft package previews three real stories, three documents and two diagrams in light
and dark without publishing. Each server PDF succeeds. A breaking change shows the major-release
advice in the dry run.

## Order

1. **Step 1** first; it is small and independent.
2. **Step 2** next; it decides the shape everything else fills. Then **Step 3**.
3. **Steps 4, 5 and 6** can run in parallel after Step 2.
4. **Step 7** last; it needs the package and benefits from all its contents.

Open design items this plan touches: the design review and impact item, the design picker and defaults
item, the item that makes slides follow the design contract, and the item that makes diagrams and
illustrations read the theme. Each needs its scope checked against Step 2 before it continues.

## End-to-end acceptance

Replay the 2027 corporate design bundle against a fresh hosted server with one design owner's key:

- one session, no browser step;
- one manifest call and one upload pass for every file;
- a package draft containing the theme (with fonts and diagram look), two story designs and two
  document designs;
- previews of real stories, documents and diagrams in light and dark, with server PDFs;
- a submitted proposal with its impact report.

A person then approves it and sets the default in the browser.

## Open questions

1. Which MCP clients can send files by plain HTTP? A client that cannot needs a fallback, such as
   today's base64 path for small files.
2. Settled (owner 2026-12-06): every older story or document design version that content still pins
   becomes a package version in the package history.
3. Do font licence records need a review step of their own, or is the proposal review enough?

# Citations

- [Atlas product policies](../../../../PRODUCT.md), policy N6 on fonts and licences.
- [Hosted MCP reference](../../../../docs/managed-mcp.md): design tools, tool groups, exclusions and
  contract 4.34.0.
- [Managed platform contract](../../../../docs/managed-platform-contract.md): design area, defaults,
  drafts, review and impact.
- [Organization pack](../../../../docs/organization-pack.md): build-time theme, fonts and style
  profiles.
- [One design home research](../../RS-27-design-home/outputs/2026-11-07-design-home-concept.md): the
  Design area concept this plan extends.
- Code read for the gaps: `server/managed/theme-schema.mjs`, `server/managed/theme-artwork-services.mjs`,
  `server/managed/asset-kinds.mjs`, `server/managed/story-template-schema.mjs`,
  `server/managed/document-design-schema.mjs`, `server/managed/mcp/transport.mjs`, `server/catalog-core.mjs`, `server/managed/content-services.mjs`,
  `server/managed/mcp/design-tools.mjs`, `server/managed/mcp/design-area-tools.mjs`,
  `server/managed/mcp/document-write-tools.mjs`, `server/managed/document-design.mjs`,
  `src/style/profile-schema.ts`, `scripts/integration/managed-mcp-design-area.test.mjs`.
- An edition fork's 2027 corporate design bundle and the session logs of its update (3 and 4 December
  2026), read but not copied here.
