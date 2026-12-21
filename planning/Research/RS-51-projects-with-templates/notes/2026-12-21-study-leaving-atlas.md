---
type: "Research Note"
title: "Study: leaving Atlas freely"
description: "What can leave Atlas today, in which formats, what is lost, and a hybrid export with a round-trip test."
tags: ["research", "note", "RS-51"]
timestamp: "2026-12-21T20:00:00Z"
status: "review"
---

# Leaving Atlas freely

Research note, 2026-12-21. Read-only on the repository. Paths are relative to the Atlas checkout.

**The promise to test:** an organisation, or one person, can take all of its work out of Atlas, in
open formats, without Atlas running, and open it in other tools or bring it back.

## 1. What can be taken out today

There are four ways out. Only the first is open to ordinary users. The second and third need an
operator with database credentials.

1. **Downloads in the browser, one asset at a time.** These come from the Export menu
   (`src/io/export-menu.tsx`). Each download is recorded (`server/managed/export-records.mjs`).
2. **The operator export.** This is a command-line tool, `scripts/export-managed.mjs`
   (`server/managed/operator-export-services.mjs`). It acts as one signed-in person and writes the
   exact stored text of everything that person may author. It adds `atlas-export-manifest.json`,
   and with `--include-history` every saved version is included. `scripts/import-managed.mjs`
   reads the result back. A database suite already proves that an export imported into a fresh
   database gives the same sequence of revisions, byte for byte (`docs/managed-storage.md`,
   "Importing history").
3. **The nightly backup** (`scripts/backup-nightly.mjs`, `server/managed/backup-export-services.mjs`).
   It covers the whole organisation and writes to a private git repository: readable YAML and
   Markdown, plus JSON files beside them for comments, tags, blocks, publications, proposals,
   review history, images, theme fonts and catalog history. Table rows go into a separate dump,
   one JSON object per line (format `atlas-table-rows` v1, `server/managed/table-rows-dump.mjs`).
   `scripts/restore-managed.mjs` puts all of it back.
4. **MCP, acting as the person.** An agent can read every kind of asset, single saved versions
   and table rows. There is no export verb. Bulk history export over MCP stays excluded by
   owner decision of 2026-11-12 (`docs/managed-mcp.md`).

| Asset | Browser download (any reader) | Operator export | Nightly backup | What is lost on the way out |
| --- | --- | --- | --- | --- |
| Diagram, component, catalog entry | YAML source; PNG, SVG and interactive HTML (`src/managed/menu-entries.tsx`) | YAML | YAML | Only permissions. The HTML file also carries the source text (`src/viewer/create-snapshot.ts`). |
| Markdown document | PDF, and "Markdown (zip)": one flattened `.md` file plus figures and images (`src/managed/document-export/markdown-export.ts`) | Markdown source | Source, plus blocks and images | The browser zip is a reading copy, not the source: stored front matter is dropped, included documents are inlined, and `ws/` references become plain text or pictures. |
| Story | PDF of one route (`src/story-player/export/story-pdf.ts`) | `.md` | `.md` | Users get no source. The PDF loses the interaction. |
| Whiteboard | PNG or PDF (`src/whiteboard/export/board-export.ts`) | YAML | YAML plus media | Users get no source. Placed assets are `ws/<id>` references. |
| Chart | PNG, SVG, PDF and data as CSV (`src/managed/charts/chart-export-menu.tsx`) | YAML | YAML | Little: the CSV is open and the YAML is documented. |
| Table | **Nothing yet.** Interactive page, Excel, CSV and PDF are planned (`planning/Roadmap/DG-591-table-downloads/item.md`, status planned) | Definition only | Definition, with rows in the row dump | Rows leave only as operator JSON lines, never as CSV. |
| Image | Not checked | No ("an export holds no pictures") | Yes (`document-images/`) | Users can leave with images only one at a time, if at all. |
| Project file | No | Not imported again (`scripts/import-managed.mjs` refuses projects) | Under `projects/` | The round trip is broken for projects. |
| Comments | No | No | JSON with pictures | Users cannot take comments out. |
| History | One version at a time (UI, MCP `history_snapshot`) | Every version (`--include-history`) | Published and proposed versions, plus one snapshot each night in git history | Unpublished versions in between, from the backup. |
| Approvals and publications | No | No | Yes (`review-history/`) | Lost in every user-facing path. |
| References between assets | Flattened | `ws/<id>` ids, re-linked by the importer within one run | Same | They do not resolve outside Atlas: ids, not file paths. |
| Permissions, grants, owners | No | No | No ("not exported: … permissions") | **Lost in every path.** |

**Strengths.** The source formats are plain text and are described by published JSON Schemas:
`schema/arch-diagram.v2.schema.json`, `whiteboard.v1.json`, `chart.v1.json`, `table.v1.json`,
`story-template.v1.json` and `theme.v1.json`. The backup is readable without Atlas. Every
export and import runs as a dry-run plan first, with a digest.

## 2. Gaps

- **G1. No self-service bulk exit.** A person, or an administrator without database access, cannot
  download a folder, a project or the whole workspace. Notion, Confluence and Jira all offer that
  button (section 5).
- **G2. Two kinds can only leave as pictures or PDF.** For tables (no download at all) and for
  stories and whiteboards, users can never get the source.
- **G3. References are ids.** A `ws/<id>` reference means nothing to any other tool.
- **G4. Permissions are never exported.** After an exit, nobody knows who was allowed to see what.
- **G5. The only round trip ever tested goes back into Atlas.** No exit into another tool has
  been tried.
- **G6. Atlas checks OKF v0.1, which is two versions behind.** Its own research-bundle rules
  (`server/managed/research-bundle.mjs`) still require a v0.1 `# Citations` heading.

## 3. Project export, the repository mirror, and import

### Options

| | A. Pure OKF v0.3 bundle | B. Atlas export folder (manifest-led) | C. Hybrid: plain folder, OKF-conformant (recommended) |
| --- | --- | --- | --- |
| Shape | `.md` concepts with `type`; everything else as assets | The current export and backup layout plus `atlas-export-manifest.json` | The B layout, with every `.md` carrying OKF front matter (`type` and `x-atlas-*` keys) and a root `index.md` holding `okf_version` and `license`; tables as CSV plus their definition YAML (optionally a Frictionless `datapackage.json`); an SVG or PNG beside each diagram or whiteboard |
| Readable elsewhere | Markdown yes; YAML assets are opaque | Yes, but the manifest is Atlas-only | Yes: Markdown viewers, spreadsheets, browsers, OKF readers |
| Fidelity on re-import | Needs `x-` keys for ids, pins and `depends_on` | Highest (the importer already exists) | As high as B: the manifest carries ids and hashes |
| Risk | The standard has moved home twice, made breaking changes and has no tagged release | Atlas defines its own format (lock-in by format) | Small. In OKF only `type` is required, so conformance costs little |
| Effort | New writer and reader | Extend the existing CLIs into a user route | Extend B, plus front matter, CSV and pictures |

The **repository mirror** (`plan/`) should be option C, written continuously, one way only, and
pinned to a SHA. Then the exit is not an event: every commit already is one. In the browser, a
project export is the same writer, run on demand.

### Importing our own planning bundle (the first case)

| In the bundle | In an Atlas project | Fit |
| --- | --- | --- |
| `item.md` front matter: title, status, `depends_on`, `mcp`, tags | A row in Items with a status choice and a link column for dependencies, plus the item page | Clean |
| Milestone checkboxes | Rows in Milestones, linked to the item | Mostly clean; the evidence text stays inside the line |
| DG, RS and DC numbers (`planning/tag-registry.json` ranges) | Atlas has document ids and no human number | **Needs design**: a key column plus a number range in the plan rules |
| `log.md` item logs | Decision and evidence rows, or a log document | **Gap**: the Markdown import skips every `log.md` and `index.md` (`server/managed/markdown-import-plan.mjs`) |
| Retired items (`Roadmap/completed/`, `Docu/DC-*`) | Status done plus a delivery-record document | Partial: the move into `completed/` becomes a status change |
| Research topics (`topic.md` with notes, outputs and sources) | A research-bundle document (`server/managed/research-bundle.mjs`) or a folder of documents | Mostly clean |
| 160 images (114 jpg, 46 png) | Image assets | **Gap**: the importer takes `.md` files only and merely lists the other paths (`src/managed/markdown-import.ts`) |
| Prototypes (20 html, 52 mjs, 12 jsx) | No Atlas kind | **Gap**: keep them as attached files, or leave them in the repository and link to them |
| 1,687 root links (`/Roadmap/…`) and 3,856 relative `.md` links | `ws/` links | Partial: only relative links are rewritten. OKF v0.3 defines a leading `/` as the bundle root, so supporting it is small |
| 2,421 Markdown files | At most 1,000 per import | **Gap**: split the import or raise the limit |

### Round-trip test

1. **Fixture.** Use two fixtures. One is a neutral synthetic project with every feature: dependencies, a retired item, a log, research with an image and a prototype, decisions, table rows, a whiteboard and history. The other is `planning/` frozen at one SHA.
2. **Import** into a fresh database: dry run, then apply with the plan digest.
3. **Export** with the option C writer.
4. **Diff**, with every difference named in a loss ledger:
   - files present;
   - Markdown bodies byte-identical except for the declared link rewrites;
   - front matter compared key by key;
   - tables compared cell by cell as CSV;
   - images compared by SHA-256;
   - the dependency edge set identical;
   - counts per status identical;
   - every link resolves;
   - the export passes an OKF v0.3 check and `okf.py validate`, run in a scratch copy.
5. **Fixed point.** Re-import the export and export again. The second export must be
   byte-identical to the first.
6. **Exit check.** Open the export in a plain Markdown viewer and a spreadsheet, with Atlas off.

## 4. Is OKF the right exchange format?

| Fact (from the web, fetched 2026-12-21) | Source |
| --- | --- |
| The latest version is v0.3, now at `open-knowledge-format/open-knowledge-format`. The `knowledge-catalog/okf` folder that our profile links to is a "frozen snapshot" (v0.2). | https://github.com/open-knowledge-format/open-knowledge-format ; https://github.com/GoogleCloudPlatform/knowledge-catalog/blob/main/okf/README.md |
| v0.3 makes only `type` required. Root `index.md` may carry `okf_version`, `title` and `license`. It adds `x-<producer>-<name>` keys, and `superseded_by` with `status: deprecated`. It has no named conformance levels and one conformance test (§11.1). Wikilinks are not links. A leading `/` resolves from the bundle root. | https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md |
| From v0.1 to v0.2, `generated.at` replaced `timestamp` and `sources` replaced the `# Citations` section. Our items still use `timestamp`. | same, Appendix B |
| There are no tags or releases. The last commit was 2026-12-09, by two committers. No major adopter is confirmed: DataHub imports OKF, and GitBook says it is "OKF-ready". | repository commits; https://docs.datahub.com/docs/standards/okf |

The alternatives each fit one kind of asset, not the whole room:

| Format | Fits |
| --- | --- |
| Obsidian-style Markdown with front matter (https://obsidian.md/help/properties) | Notes (it uses wikilinks) |
| Backlog.md (https://github.com/MrLesk/Backlog.md) | Tasks |
| Frictionless Data Package (https://datapackage.org/standard/data-package/) | Tables |
| Excalidraw JSON (https://plus.excalidraw.com/docs/sdk/codebase/json-schema), tldraw `.tldr` (https://tldraw.dev/reference/tldraw/TldrawFile) | Whiteboards |
| Mermaid C4 (https://mermaid.js.org/syntax/c4.html), Structurizr DSL (https://docs.structurizr.com/dsl) | Diagrams |

**Verdict.** Use OKF as the envelope, because conformance costs little, but do not depend on it.
Inside the envelope, keep Atlas's own documented YAML as the full-fidelity copy. Add the common
formats beside it (CSV, SVG and PNG; later optional Mermaid, Excalidraw or Structurizr
converters), so another tool can read the content even where it cannot round-trip it.

## 5. How competitors let you leave

| Product | Exit | What is left behind |
| --- | --- | --- |
| Notion | Whole workspace as Markdown and CSV, HTML or PDF | Comments only in HTML; one database view; you "can't instantly recreate your workspace" (https://www.notion.com/help/export-your-content) |
| Confluence Cloud | Space as XML, HTML, PDF or CSV; site backup | Comments not in PDF or HTML; partial user and group settings (https://support.atlassian.com/confluence-cloud/docs/create-a-site-backup/) |
| Linear | Workspace CSV (administrators), API | No attachments, no comments in the CSV (https://linear.app/docs/exporting-data) |
| Jira Cloud | Backup zip (`entities.xml` plus attachments) | Automations, apps, Assets (https://support.atlassian.com/jira-cloud-administration/docs/export-issues/) |
| Figma | `.fig` local copy, one file at a time | No history, no comments; proprietary format (https://help.figma.com/hc/en-us/articles/8403626871063-Save-a-local-copy-of-files) |
| Miro | Image, PDF, CSV and `.rtb` backup | Not verified: the help page refused automated fetches |

Nobody exports permissions. Atlas's nightly backup already keeps more than any of them (review
history, approvals and comments as data), but only for operators. A self-service open export would
be a real differentiator.

## Recommendation

1. Build option C as one writer with two outlets: a user and administrator **Export** for a
   folder, a project or the whole workspace (this closes G1, G2 and G3), and the repository
   `plan/` mirror.
2. Put the round-trip test in place before the project feature, with the synthetic fixture as a
   database suite and `planning/` as a manual proof.
3. Move the profile to OKF v0.3 (`x-atlas-*` keys, `superseded_by`, root links), separately from
   the product work.
4. Close the import gaps first in order of value: root links, images, `log.md`, then the file
   limit.

## Open questions for the owner

1. Should a person export everything they can **read** (publications included), or only what
   they author, as the operator export does today?
2. Should permissions leave as a readable "who could see what" file, or deliberately not at all?
3. Do DG, RS and DC style human numbers become a project feature, or remain only a text column?
4. Are prototypes (HTML, JSX) Atlas content, or do they stay in the repository with a link?
5. Is the OKF v0.3 envelope acceptable while the standard has no release, or should Atlas define
   its own layout and only offer OKF as an option?
6. Must the `plan/` mirror carry comments and approvals, or only the current approved text?

# Citations

- [Topic](../topic.md) and the [prototypes](../outputs/prototypes/) with their [renders](../outputs/renders/).
- Repository paths named in the text are read at commit 497cf479b or later on main; links to outside pages stand beside the statements they support.
