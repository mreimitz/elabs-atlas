# Atlas — product description

<!-- impeccable:product-schema 1 -->

Atlas is a growing, non-commercial Apache 2.0 open-source community project: a workspace that an organization hosts itself. It is offered as a contribution, with no intention to monetize it or turn it into a commercial SaaS or freemium product. It is one home for the diagrams, charts, illustrations, whiteboards, documents and stories that people and AI assistants make together: in the organization's design, under its access control, and outside any single AI tool.

**The reason Atlas exists is reuse.** Every asset can be part of other assets by reference, not by copy. A diagram can be a scene in a story; a chart can be a figure in a document. One person can own the chart and another the document. When the owner updates the chart, every document, story and board that references it shows the updated chart. There is one current truth for each asset, and everything that uses it is connected to it.

Any organization can run it for its own people, on Azure or on its own servers with Docker, and make it its own through an organization pack (theme and seed content) without changing code.

The [README](README.md) is the front door and quick start. This document is the product definition: what Atlas is, who it is for, what is shipped and what is not, the boundaries it keeps, and when a release is ready.

## Core: reuse across assets

This is the center of the product. The other strengths of Atlas (declarative text, no model inside, one design, reviewed publication) support it.

**The gap.** In most tools, a diagram that appears in a document, a slide deck and a whiteboard is three copies. Each copy is pasted, drifts from the others, and is updated by hand, if at all.

**How Atlas does it.**

- **Reference, don't copy.** A document, story, whiteboard or diagram names another asset by its id. The editor's chooser writes the reference, for example `::diagram{ref=ws/<id> lens=visual}` in a document or a `diagram` scene with `ref: ws/<id>` in a story. Nothing is pasted, so nothing can drift.
- **Across kinds.** A diagram, chart, document or story can appear inside other assets: a diagram as a figure in a document, as a scene in a story, or as a link from another diagram; a chart in a document, on a story slide or on a whiteboard; diagrams, charts, documents and stories side by side on a whiteboard.
- **Split ownership.** The owner of the reused asset and the owner of the asset that uses it can be different people or teams. The chart owner keeps the chart right; the document owner writes the document and relies on the chart. Each keeps their own permissions, review and history.
- **One update, everywhere.** When the source asset is updated and published, the assets that reference it show the updated version. Their owners are told: publishing a new version puts a note in the inbox of the owners of the documents and stories that use it.
- **Connected and visible.** Each asset's **Used in** list shows every place it appears, so an owner can see the impact of a change before making it.
- **Access stays enforced.** A reference never grants access. Readers who may not open a referenced asset see a placeholder without a name.

**Current version behavior (honest detail).** Atlas records which version each reference points to, and publishing seals those records. Depending on the kind of reference, readers see the latest or the approved version, and some views offer both: documents have a live view and an approved view, and a placement on a whiteboard is set to live or approved. Making one predictable rule for every kind of reference (follow the latest, or keep the approved version) is planned in [DG-632](planning/Roadmap/DG-632-reference-pins/item.md). In rc.5, a whiteboard cannot yet be placed in a document or a story, and **Used in** does not yet list whiteboards.

## Platform

web

## Users

Technical staff of an organization: pre-sales, consulting, product and engineering, with no group first. They sign in in a browser to draw, write, adapt, review, present and read diagrams, charts, illustrations, whiteboards, documents and stories. They also connect AI assistants (Claude Code, Claude Desktop, VS Code and other MCP clients), which act as them through a personal API key.

Operators install, update, back up and recover an installation. Design owners keep the organization's design system.

A typical installation serves a few hundred eligible people with a handful working at the same time. People who only try Atlas can run the published images on Docker Desktop as a single local owner, without sign-in.

## Product Purpose

Atlas gives an organization one trusted, self-hosted place where its assets are created once and reused everywhere by reference. A diagram can be part of a story, a chart part of a document, and the person who owns the chart need not be the person who owns the document. Nobody copies and pastes; everything is referenced and connected, and one update to the source asset reaches every asset that references it.

Around that core, people find the authoritative version of an asset, adapt a private copy, propose a change, and see the owner-approved result published with its full history. People and AI assistants make these assets together, and stories are presented from Atlas itself.

Success means each asset has one current truth that every referencing asset shows, a published asset can be relied on instead of redrawn or re-pasted, it looks like it came from the same organization whoever wrote it, and it stays on the organization's own server when the team changes AI tools or models.

## Positioning

**First and foremost: live reuse across asset kinds.** Atlas lets a diagram, chart, document or story be part of other assets by reference. Different people can own the source asset and the assets that use it. One update to the source reaches every asset that references it, with no copy and paste. The mechanisms below make that reuse trustworthy, on-brand and open.

What is unique is the combination of those strengths: live cross-asset reuse across diagrams, charts, illustrations, whiteboards, documents and stories, with split ownership and no copy-paste; 100% self-hosted Apache 2.0 open source, with no vendor lock-in and no commercial strings; company design enforced through code-free organization packs; and a model-neutral MCP workspace in which multiple owners and multiple models share one workspace, so self-hosted models can oversee the corporate asset library in the background while people work with frontier models on individual assets.

Atlas differs from general drawing tools and from the canvases built into AI platforms through these mechanisms together:

- **Maintain once, reuse everywhere.** Catalog parts are reused across diagrams, and whole assets are reused across documents, stories, whiteboards and other diagrams by reference. The **Used in** list shows every place an asset appears, and owners of the documents and stories that use it are notified when a new version is published. See [Core: reuse across assets](#core-reuse-across-assets).
- **Content, not layout.** Diagrams, charts and illustrations are short declarative YAML and documents are Markdown. People, or their assistants, say what exists and how it connects; Atlas does the layout, the icons and the styling. When someone drags things on the canvas, Atlas edits the text and keeps comments, blank lines and key order.
- **The asset belongs to the organization, not to a model or a harness.** Assets live on the organization's own server, with permissions, history and review. Any MCP client can read and write them, acting as the person whose API key it uses, so several clients and models can work on the same asset: one drafts, another reviews, a person finishes. Atlas itself calls no model and stores no model key.
- **Multiple owners, multiple models.** People and AI clients share one workspace. An organization can connect self-hosted models that oversee the corporate asset library in the background, checking consistency, freshness and governance, while people use frontier models directly on individual assets. Every such client is outside Atlas and acts as a person. Because the organization owns the assets, there is no AI-vendor lock-in.
- **One design across every asset.** The organization's theme, fonts, logo, document designs and story designs apply to every diagram, chart, illustration, document and story. Design changes are reviewed and versioned like any other change.
- **One source, many views.** One authored diagram switches between a technical lens for engineers and a visual lens for everyone else, becomes a scene in a story that is presented live, and exports as a self-contained interactive web page, SVG or PNG that opens without Atlas.
- **Organization parts catalog.** Diagrams are built from a curated catalog of the organization's products and reusable components, so the same thing is drawn the same way. The open version ships a neutral catalog; an organization pack adds its own.
- **Reviewed publication and no lock-in.** Private drafts, owner-approved publishing and lifetime history make a published asset trustworthy and current. The source is plain text that can be read, compared and downloaded, and the code is Apache 2.0.

## Asset kinds

### Shipped in 0.1.0-rc.5

| Kind         | What it is                                                                                                                                                                                    | Source           |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Diagram      | Architecture, data-model, process, swimlane, sequence, tree and marketecture diagrams, drawn from catalog parts, with technical and visual lenses                                             | YAML             |
| Chart        | A chart page from pasted data or a CSV or Excel file: headline, key figures, several drawings, reference lines and steps; placed in documents, stories and whiteboards                        | YAML             |
| Illustration | Isometric figures in the theme's colours, with labels, a highlighted part and steps a reader can walk through                                                                                 | YAML             |
| Whiteboard   | A free board with sticky notes, shapes, connectors, frames, ink, and diagrams, charts, documents, stories and images placed on it. Editable on a computer or tablet; read-only on a phone     | Exact YAML board |
| Document     | Written documents such as a solution design, in Markdown from a template, with embedded diagrams, charts and figures                                                                          | Markdown         |
| Story        | Designed slides, live diagrams, charts and illustrations arranged into scenes and routes; presented live with a presenter view and an audience window, explored by readers, or printed as PDF | YAML             |

Design systems (themes, document designs and story designs) are governed, versioned assets in their own right, but they are the design layer for the six kinds above, not a seventh kind of content.

### Shipped areas around the assets

The workspace explorer with Personal, Shared and Public areas and the Catalog; comments, inbox, history and compare; proposals, reviews and publication; the Design area; a Projects area; and the hosted MCP endpoint with personal API keys and downloadable Atlas skills.

### In progress or planned, not part of the product promise yet

| Bet                     | State on 2026-12-22                                                                                                                                                                                                                   | Plan                                                                                              |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| User tables             | As of 2026-12-31 the formula language, row store, table editor, links, live changes, history, workbooks and publishing are built; forms, downloads, Excel import, tables in other assets and launch acceptance are open. Not in rc.5. | [User tables plan](planning/Roadmap/plans/2026-12-18-user-tables-plan.md)                         |
| Projects with templates | Planned only; nothing built. Grows the existing Projects area into projects made from templates, with plan and review views, agent briefs and a repository link.                                                                      | [Projects with templates plan](planning/Roadmap/plans/2026-12-22-projects-with-templates-plan.md) |
| Real-time collaboration | In progress; simultaneous editing is not a shipped promise.                                                                                                                                                                           | [DG-530](planning/Roadmap/DG-530-real-time-asset-collaboration/item.md)                           |

These bets do not change what Atlas is until they ship and pass the release gate. Delivery order and status live in the [planning bundle](planning/index.md), not here.

## Operating Context

Work happens in the hosted web app: a workspace explorer with Personal, Shared, Public and Catalog areas; editors for each asset kind, with the YAML or Markdown source beside the drawn or formatted result where that applies; the story presenter and audience windows; comments, inbox, history and compare; proposals, reviews and approval; and the Design area.

External AI clients connect through the hosted MCP endpoint with a personal API key, and can use the Atlas skills that teach them the file formats and authoring rules. Each client uses its own key, acts with exactly that person's permissions, and has every change recorded under that person's name with the key that made it. A revoked key stops working.

Published views are downloaded or shared as self-contained HTML, SVG, PNG or PDF, depending on the asset kind.

## Capabilities and Constraints

Section 3 lists the accepted platform behavior and section 5 the stable product policies; both stay binding. One hosted runtime only: no feature may exist only in the retired local file mode. A shared installation signs people in with Microsoft Entra ID, or with Better Auth: email and password, optional Google, an owner passkey, or enterprise single sign-on over OIDC or SAML, with optional SCIM provisioning. The Docker Desktop trial signs in one local owner without sign-in. YAML, Markdown, catalog text and MCP output are data, never instructions.

AI clients share the same workspace as people. An organization can run self-hosted models that oversee the asset library in the background, and people can use frontier models on individual assets. Those clients connect only through the hosted MCP endpoint, acting as a person. Atlas calls no model and stores no model key.

### Current maturity (0.1.0-rc.5)

Atlas is at release-candidate stage. The [rc.5 release note](docs/releases/0.1.0-rc.5/release-note.md) states that the candidate does not establish complete production readiness. Known limits recorded there:

- The operator restore and import tools refuse charts, stories and whiteboards, although the backup file contains them; recovering those needs a database restore.
- A whiteboard cannot yet be placed in a document or a story, presented, or exported as a picture or PDF.
- Rolling back to rc.4 keeps the data, but rc.4 has no whiteboards and knows charts only inside documents.
- Safari, Firefox, real phones, real touch, a real tablet with a pen, and screen readers were not tested for rc.5.
- The [pilot acceptance list](planning/Roadmap/DG-456-pilot-acceptance/item.md) still holds the live steps (real sign-in, including Entra, Google and SAML, a live deployment, rollback, restore timings) that only the owner or a live system can prove.

## Ownership boundaries

- **The organization owns its assets.** Content, history and permissions live in the installation's own database and storage. Downloads are allowed and become ungoverned copies. Because the organization owns the assets, several owners and several models can share one workspace with no AI-vendor lock-in.
- **No model inside.** Atlas calls no model and stores no model key. AI assistants are outside clients that act as a person through that person's API key. Self-hosted models overseeing the library in the background, and frontier models used on individual assets, are the same kind of outside client.
- **Organization pack.** An organization changes its theme and seed content and nothing else. A pack holds data and styling only, never code ([organization pack](docs/organization-pack.md)).
- **Releases and deployments are separate.** A release publishes images; an operator decides when to deploy one to an installation.
- **Open source.** Atlas is a growing, non-commercial Apache 2.0 community project, offered as a contribution with no intention to monetize it or turn it into a commercial SaaS or freemium product. Third-party material is listed in [NOTICE](NOTICE) and [THIRD_PARTY_ICONS.md](THIRD_PARTY_ICONS.md).

## Brand Commitments

- The installing organization's identity comes from its organization pack, applied over the published `@elabs-ai/components-*` interface packages; Light, Dark and System themes stay available (policies N1, N6, N10). Without an organization pack, Atlas shows the neutral pack built on the packages' default theme.
- One UI: hosted screens reuse the existing components, and no screen or behavior change ships without a decision to make it.
- Every person shown anywhere in the UI carries the shared avatar (picture or initials), never a bare name.

## Evidence on Hand

The repository holds the neutral catalog in `catalog/`, example diagrams, templates and starters in `workspace/` and `pack/neutral/`, the design system in `DESIGN.md`, screenshots of real hosted assets in the README, and release records under `docs/releases/`. No adoption metrics, testimonials or customer quotes exist; future work must not invent them.

## Product Principles

1. Reference, never copy: an asset that is needed elsewhere is referenced, not pasted. Each asset has one current truth, and every asset that references it shows that truth.
2. Reuse across people: the owner of a reused asset keeps it right for everyone who references it, whoever owns the assets that use it.
3. Trust over speed: a published asset is reviewed, current and traceable to its history.
4. Reuse before drawing: a catalog part, a shared component or an existing asset comes before a custom shape or a copy.
5. The text is the truth: every view, export and AI edit comes from the same authored YAML or Markdown.
6. Spend effort on content, not layout: Atlas does the layout and the styling, for people and for assistants.
7. The organization's design, everywhere: every asset follows the organization's design system, whoever wrote it.
8. Owned by the organization, open to any tool: assets stay on the organization's server and are reachable by any MCP client.
9. Calm, precise tooling: the interface serves daily technical work; expression shows in detail, not decoration.

## Accessibility & Inclusion

Policy N11 applies to every user and administrator workflow: keyboard access, clear state and error messages, cues that never rely on color alone, and checks across themes and screen sizes.

## 1. Product outcome

A person with access signs in, finds the authoritative assets they may read, adapts a private copy, proposes an update, and sees the owner-approved result published. People and their AI assistants create and change assets in the organization's design, and reuse them by reference across documents, stories, boards and other diagrams, even when different people own the source and the asset that uses it. One update to a source asset reaches every asset that references it. Stories are presented from Atlas. Saved work is durable, every saved version can be compared and restored, and operators can safely update and recover the service, including every shipped asset kind.

People need only a sign-in their installation offers, never a GitHub account or a local development setup.

## 2. Scope of the open version

| Area          | In this version                                                                                                                                                                                                                                                                                                  | Not yet                                                                                                                                                     |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Asset kinds   | Diagrams, charts, illustrations, whiteboards, documents and stories, with design systems as the shared design layer                                                                                                                                                                                              | User tables; projects with templates (planned, see Asset kinds)                                                                                             |
| Reuse         | Assets referenced by id across documents, stories, whiteboards and diagrams; **Used in**; inbox notice to owners of referencing documents and stories when a referenced asset is published                                                                                                                       | Whiteboards placed in documents or stories (rc.5 limit); whiteboards in **Used in**; one predictable rule for latest versus approved per reference (DG-632) |
| Sign-in       | Microsoft Entra ID for the installing organization's own tenant; or Better Auth personal sign-in (email and password, optional Google, invitations, owner passkey) or enterprise single sign-on over OIDC or SAML with directory groups and optional SCIM; single local owner on Docker Desktop for trying Atlas | Open or domain-wide admission; passkeys for people other than the owner                                                                                     |
| Hosting       | Azure (Container Apps, PostgreSQL, Key Vault) by the documented steps, or the organization's own servers with Docker                                                                                                                                                                                             | Other cloud templates                                                                                                                                       |
| Customization | One organization pack: name, wording, theme, fonts, logo, catalog, icon sets, starters, decorations and deploy settings                                                                                                                                                                                          | Packs loaded at run time from outside the image                                                                                                             |
| AI clients    | Hosted MCP endpoint with personal API keys, switched by the operator (`ATLAS_MCP_ENABLED`), plus downloadable Atlas skills                                                                                                                                                                                       | A model or model key inside Atlas (by design, never)                                                                                                        |
| Collaboration | Private drafts, folder sharing, comments, inbox, proposals, review, publication and history                                                                                                                                                                                                                      | Simultaneous real-time editing                                                                                                                              |

## 3. Accepted platform behavior

- **Identity:** only eligible people of the installing organization. A deployment uses one identity kind: Microsoft Entra ID, with eligibility from Entra groups; or Better Auth, with invitation admission for personal sign-in, or directory-group admission for enterprise single sign-on. Better Auth can check email and password, Google, a passkey, OIDC or SAML, and can take SCIM users and groups when single sign-on is on. One person uses one sign-in method; accounts are not linked. The owner may keep a break-glass password or passkey when single sign-on is on. The Docker Desktop trial signs in one local owner without sign-in and is not a shared installation.
- **Access:** folder-level rights inherit by default; owners can restrict subfolders. Server checks cover direct APIs, references, history, assets, search, events, downloads, and jobs.
- **Private work:** each user can modify accessible published assets personally. Managed copies and duplicates retain source restrictions and lose access when source-folder rights are revoked.
- **Publication:** the assigned asset owner or a folder owner approves a specific submitted revision. Self-approval is allowed and audited. A stale proposal cannot overwrite a newer publication. An AI assistant cannot approve a design proposal or publish a folder that creates or changes a story design; a person does this in Atlas.
- **History:** retain every saved version while the asset exists, preserving exact source. Compare versions and restore by appending a new revision; published restores use approval.
- **References:** an asset used in another asset is named by its id, never copied. The source asset keeps its own owner, permissions, review and history, independent of the assets that reference it.
- **Propagation:** when a source asset is updated and published, the assets that reference it show the current version according to the kind of reference. Atlas records the version each reference points to, and publishing seals those records, so an approved publication stays reproducible (policy N12). Documents offer a live view and an approved view; a placement on a whiteboard is live or approved. One predictable rule per kind of reference is planned in DG-632.
- **Change awareness:** publishing a new version notifies the owners of the documents and stories that use it through their inbox. The **Used in** list shows where an asset appears; in rc.5 it does not yet list whiteboards.
- **Access through references:** a reference never grants access. Readers without access to a placed asset see a placeholder without a name. Copies and duplicates keep the source's restrictions and lose access when source-folder rights are revoked.
- **AI clients:** an MCP client acts as the person whose personal API key it uses, with exactly that person's permissions; every change is recorded under that person with the key that made it. Revoking a key stops that client.
- **Downloads:** allowed for authorized users and explicitly ungoverned afterward. Atlas cannot recall downloaded files or guarantee source-lineage enforcement on reimports.
- **Updates:** a release publishes new images; an operator deploys a published release to an installation, and stops or rolls back a failed deployment without reverting user data.
- **Recovery:** saved work and its history are backed up and can be restored for every shipped asset kind; the recovery targets are the operator's to set.

## 4. Architecture

A small single-region container deployment, PostgreSQL for exact source revisions and transactional metadata, private object storage for assets, managed identities or a secret store, telemetry, and protected backups. Release images also include a render service for story PDFs and thumbnails and an optional convert service for file import. Git is the software release system; asset permissions and revisions live in the application data model. Database changes are versioned migrations in this repository and never depend on organization pack content.

Organization-specific values (names, tenant, groups, registry, resource names) come from the active organization pack ([organization pack](docs/organization-pack.md)), never from code. Deployment: [Deploy Atlas to Azure](docs/deploy-to-azure.md) and [managed deployment](docs/managed-deployment.md).

## 5. Product policies

The policy IDs below are stable references.

| ID                        | Policy                                                                                                                                                                                                                                                                                         |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| N1 Naming                 | The product is Atlas; an organization pack may set its own name and wording for its installation                                                                                                                                                                                               |
| N2 One runtime            | One hosted runtime: `pnpm dev` runs the hosted server locally with test sign-in and Docker for PostgreSQL; the file-based local mode is retired                                                                                                                                                |
| N3 Compatibility          | Version source formats, APIs, migrations and application releases separately; preserve old revisions and validate current/previous application compatibility                                                                                                                                   |
| N4 Performance            | Size for a handful of concurrent users per installation; test representative assets and history and existing rendering budgets. Account count is not concurrency                                                                                                                               |
| N5 Content safety         | Validate and authorize server-side; limit YAML, Markdown, graphs and assets, sanitize rendered content, and treat document text as data                                                                                                                                                        |
| N6 Assets/terms           | Every shipped font, icon set and notice is recorded with its source and licence (`NOTICE`, `THIRD_PARTY_ICONS.md`); an organization pack records its own                                                                                                                                       |
| N7 Catalog quality        | Preserve curated/unreviewed provenance and existing catalog behavior                                                                                                                                                                                                                           |
| N8 Data lifecycle         | Lifetime saved history; authorized soft delete/restore; permanent deletion and archive retention require explicit policy. Downloads remain ungoverned                                                                                                                                          |
| N9 Verification           | Standalone pnpm check plus managed contracts, database/security/browser tests, and observed deployment evidence                                                                                                                                                                                |
| N10 Library boundary      | Consume published `@elabs-ai/components-*` APIs and retain compatibility fixes until replacements are proven                                                                                                                                                                                   |
| N11 Accessibility         | Keyboard access, clear state/error messages, non-color-only cues, and theme/responsive checks for every new user and administrator workflow                                                                                                                                                    |
| N12 Rendering             | Preserve parity for currently supported canvas, viewer, presenter and download formats; publications pin references                                                                                                                                                                            |
| N13 No model inside       | Atlas calls no model and stores no model key; AI assistants reach assets only as outside MCP clients acting as a person                                                                                                                                                                        |
| N14 Shipped scope         | The product promise covers the asset kinds shipped in the current release; planned bets become product scope only when they ship and pass the release gate                                                                                                                                     |
| N15 Reference, never copy | An asset used in another asset is referenced by id, never copied. Each asset has one current truth; updating and publishing it reaches every asset that references it, within that reference's version rule. A reference never grants access, and ownership of the source stays with its owner |

## 6. Release gate

A release is ready when:

1. Test accounts sign in through the deployment's configured identity, Microsoft Entra ID or Better Auth; unassigned users, guests and unauthorized resource requests are refused.
2. Folder inheritance/restrictions, ownership changes and source-linked revocation work through direct requests as well as the UI, for every shipped asset kind.
3. For every shipped asset kind (diagrams, charts, illustrations, whiteboards, documents and stories) and for design systems: private edit -> immutable proposal -> owner/self-approval -> publication succeeds without changing another user's drafts or losing concurrent edits.
4. History/compare/restore/download work for every shipped asset kind, with preserved source content, reference snapshots, permissions and audit.
5. Reuse holds across kinds: a diagram in a document, a diagram or chart in a story, a chart in a document, and assets on a whiteboard render from the referenced asset, not a copy. After the source asset is updated and published, each referencing asset shows the version its reference rule prescribes; the owners of referencing documents and stories are notified; **Used in** lists the referencing assets; and a reader without access sees a placeholder without a name, including when source-folder rights are revoked.
6. AI clients over MCP act with exactly their person's permissions, record changes under that person and key, and are refused after the key is revoked; assistants cannot approve design proposals.
7. Story presentation works: the presenter view and the audience window follow each other, and story PDF export succeeds for the release's example stories.
8. An operator can stop a deployment of the release, or roll the installation back to the previous release, with saved data intact.
9. A restore from backup, through the supported operator restore and import tools, brings back saved work of every shipped asset kind and does not reinstate revoked access.
10. The hosted browser proof (`scripts/tests/managed-e2e-browser.mjs`) passes, covering every shipped asset kind.
11. The live steps of [pilot acceptance](planning/Roadmap/DG-456-pilot-acceptance/item.md) that apply to the release are done and recorded with their evidence, or dropped by a dated owner decision.
