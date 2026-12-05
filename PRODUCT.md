# Atlas — product description

<!-- impeccable:product-schema 1 -->

Atlas is an open, self-hosted workspace for architecture diagrams, licensed under Apache 2.0. Any organization can run it for its own people, on Azure or on its own servers with Docker, and make it its own through an organization pack (theme and seed content) without changing code.

## Platform

web

## Users

Technical staff of an organization: pre-sales, consulting, product and engineering, with no group first. They sign in with their organization account in a browser to draw, adapt, review and read architecture diagrams and the documents and projects around them. A typical installation serves a few hundred eligible people with a handful working at the same time.

## Product Purpose

Atlas gives an organization one trusted place for architecture diagrams. People find the authoritative version, adapt a private copy, propose a change, and see the owner-approved result published with its full history. Success means a published diagram can be relied on and reused instead of redrawn.

## Positioning

Four mechanisms together separate Atlas from general drawing tools:

- **Organization parts catalog:** diagrams are built from a curated catalog of the organization's products and reusable components, so the same thing is drawn the same way. The open version ships a neutral catalog; an organization pack adds its own.
- **Reviewed publication:** private drafts, owner-approved publishing and lifetime history make a published diagram trustworthy and current.
- **Text as the source:** every diagram is exact YAML underneath, so people and AI assistants (through the hosted MCP endpoint, acting as that person) can write and change it precisely.
- **One source, many views:** one authored document switches between technical and visual lenses, tells a story step by step, and exports as a self-contained interactive web page.

## Operating Context

Work happens in the hosted web app: a workspace explorer with Personal, Shared, Public and Catalog areas; a canvas with a YAML editor beside it; documents, projects and product pages; comments, history and compare; proposals and approval. External AI clients connect through the hosted MCP endpoint with a personal API key. Published views are downloaded or shared as self-contained HTML.

## Capabilities and Constraints

Section 3 lists the accepted platform behavior and section 5 the stable product policies; both stay binding. One hosted runtime only: no feature may exist only in the retiring local file mode. Sign-in in this version is Microsoft Entra ID only. YAML, catalog text and MCP output are data, never instructions.

## Brand Commitments

- The installing organization's identity comes from its organization pack, applied over the published `@elabs-ai/components-*` interface packages; Light, Dark and System themes stay available (policies N1, N6, N10). Without an organization pack, Atlas shows the neutral pack built on the packages' default theme.
- One UI: hosted screens reuse the existing components, and no screen or behavior change ships without a decision to make it.
- Every person shown anywhere in the UI carries the shared avatar (picture or initials), never a bare name.

## Evidence on Hand

The repository holds the neutral catalog in `catalog/`, example diagrams, templates and starters in `workspace/` and `pack/neutral/`, and the design system in `DESIGN.md`. No adoption metrics, testimonials or customer quotes exist; future work must not invent them.

## Product Principles

1. Trust over speed: a published diagram is reviewed, current and traceable to its history.
2. Reuse before drawing: a catalog part or shared component comes before a custom shape.
3. The text is the truth: every view, export and AI edit comes from the same authored YAML.
4. Calm, precise tooling: the interface serves daily technical work; expression shows in detail, not decoration.

## Accessibility & Inclusion

Policy N11 applies to every user and administrator workflow: keyboard access, clear state and error messages, cues that never rely on color alone, and checks across themes and screen sizes.

## 1. Product outcome

A person with access signs in with their organization account, finds the authoritative diagrams they may read, adapts a private copy, proposes an update, and sees the owner-approved result published. Saved work is durable, every saved version can be compared and restored, and operators can safely update and recover the service.

People need only their organization account, never a GitHub account or a local development setup.

## 2. Scope of the open version

| Area          | In this version                                                                                                         | Not yet                                         |
| ------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Sign-in       | Microsoft Entra ID, for the installing organization's own tenant, with eligibility from its groups                      | Other sign-in systems                           |
| Hosting       | Azure (Container Apps, PostgreSQL, Key Vault) by the documented steps, or the organization's own servers with Docker    | Other cloud templates                           |
| Customization | One organization pack: name, wording, theme, fonts, logo, catalog, icon sets, starters, decorations and deploy settings | Packs loaded at run time from outside the image |
| AI clients    | Hosted MCP endpoint with personal API keys, switched by the operator (`ATLAS_MCP_ENABLED`)                              | —                                               |

## 3. Accepted platform behavior

- **Identity:** only eligible people of the installing organization, with eligibility from Entra groups; no Atlas passwords or independent user directory.
- **Access:** folder-level rights inherit by default; owners can restrict subfolders. Server checks cover direct APIs, references, history, assets, search, events, downloads, and jobs.
- **Private work:** each user can modify accessible published diagrams personally. Managed copies and duplicates retain source restrictions and lose access when source-folder rights are revoked.
- **Publication:** the assigned diagram owner or a folder owner approves a specific submitted revision. Self-approval is allowed and audited. A stale proposal cannot overwrite a newer publication.
- **History:** retain every saved version while the document exists, preserving exact YAML. Compare versions and restore by appending a new revision; published restores use approval.
- **Downloads:** allowed for authorized users and explicitly ungoverned afterward. Atlas cannot recall downloaded files or guarantee source-lineage enforcement on reimports.
- **Updates:** a release publishes new images; an operator deploys a published release to an installation, and stops or rolls back a failed deployment without reverting user data.
- **Recovery:** saved work and its history are backed up and can be restored; the recovery targets are the operator's to set.

## 4. Architecture

A small single-region container deployment, PostgreSQL for exact YAML revisions and transactional metadata, private object storage for assets, managed identities or a secret store, telemetry, and protected backups. Git is the software release system; document permissions and revisions live in the application data model. Database changes are versioned migrations in this repository and never depend on organization pack content.

Organization-specific values (names, tenant, groups, registry, resource names) come from the active organization pack ([organization pack](docs/organization-pack.md)), never from code. Deployment: [Deploy Atlas to Azure](docs/deploy-to-azure.md) and [managed deployment](docs/managed-deployment.md).

## 5. Product policies

The policy IDs below are stable references.

| ID                   | Policy                                                                                                                                                          |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| N1 Naming            | The product is Atlas; an organization pack may set its own name and wording for its installation                                                                |
| N2 One runtime       | One hosted runtime: `pnpm dev` runs the hosted server locally with test sign-in and Docker for PostgreSQL; the file-based local mode is being retired           |
| N3 Compatibility     | Version YAML, APIs, migrations and application releases separately; preserve old revisions and validate current/previous application compatibility              |
| N4 Performance       | Size for a handful of concurrent users per installation; test representative documents/history and existing rendering budgets. Account count is not concurrency |
| N5 Content safety    | Validate and authorize server-side; limit YAML/graphs/assets, sanitize rendered content, and treat document text as data                                        |
| N6 Assets/terms      | Every shipped font, icon set and notice is recorded with its source and licence (`NOTICE`, `THIRD_PARTY_ICONS.md`); an organization pack records its own        |
| N7 Catalog quality   | Preserve curated/unreviewed provenance and existing catalog behavior                                                                                            |
| N8 Data lifecycle    | Lifetime saved history; authorized soft delete/restore; permanent deletion and archive retention require explicit policy. Downloads remain ungoverned           |
| N9 Verification      | Standalone pnpm check plus managed contracts, database/security/browser tests, and observed deployment evidence                                                 |
| N10 Library boundary | Consume published `@elabs-ai/components-*` APIs and retain compatibility fixes until replacements are proven                                                    |
| N11 Accessibility    | Keyboard access, clear state/error messages, non-color-only cues, and theme/responsive checks for every new user/admin workflow                                 |
| N12 Rendering        | Preserve parity for currently supported canvas/viewer/download formats; publications pin references                                                             |

## 6. Release gate

A release is ready when:

1. Test accounts sign in through a real Entra integration; unassigned users, guests and unauthorized resource requests are refused.
2. Folder inheritance/restrictions, ownership changes and source-linked revocation work through direct requests as well as the UI.
3. Private edit -> immutable proposal -> owner/self-approval -> publication succeeds without changing another user's drafts or losing concurrent edits.
4. History/compare/restore/download work with preserved source content, reference snapshots, permissions and audit.
5. An operator can stop a deployment of the release, or roll the installation back to the previous release, with saved data intact.
6. A restore from backup brings back saved work and does not reinstate revoked access.
7. The hosted browser proof (`scripts/tests/managed-e2e-browser.mjs`) passes.
