---
type: "Research Note"
title: "Atlas Sites: audit of the plan for gaps and contradictions"
description: "An audit on 31 December 2026 of the consolidated spec, the decisions D1 to D69, both contract drafts and the records plan, read against each other and against Atlas's own contracts for publications, pins, tables, the inbox and live streams. Finds that the plan defines release, follow, hold and reach beside the model Atlas already has; lists decisions that later ones overruled without marking them, counts that disagree, and twenty-one rules that are missing, each with a proposed rule; and names what needs the owner."
tags: ["research", "note", "RS-52"]
timestamp: "2026-12-31T22:46:44Z"
status: "review"
---

# Atlas Sites: audit of the plan for gaps and contradictions

Read: the [consolidated spec](../outputs/2026-12-31-sites-spec.md), the [decision record](../outputs/2026-12-31-sites-decision-record.md) (D1 to D69 and the nineteen defaults), the [page contract](../outputs/2026-12-31-page-contract-draft.md), the [rights and record contract](../outputs/2026-12-31-rights-and-record-contract-draft.md), the [records plan](../outputs/2026-12-31-records-on-a-page-plan.md), and from the repository `docs/managed-platform-contract.md`, `docs/managed-mcp.md`, `docs/table-format.md`, the tables contract of RS-45 and the roadmap items the launch leans on. Every finding names its evidence. Nothing in the app was changed.

## 1. The plan stands beside Atlas's own model

The largest finding. Five things the plan defines already exist in Atlas or are planned there under another name. Built twice, they would disagree.

| | The plan says | Atlas has | Fix |
| --- | --- | --- | --- |
| F1 | "Edits are a draft; a person releases" (D50) | Every document is read as its head by authors and as its current publication by readers. A publication is made by a proposal and an approval, with the idempotency key, the pinned parts and the audit row in one transaction; approving one's own is allowed | **A release is the approval of the page's publication.** No second mechanism. "A person releases" becomes: an approval of a page, a site or a record design is refused for a key. In Public, the destination's reviewers release, as for any document |
| F2 | "Inside Atlas a page follows its assets" (D51); a hold keeps one block back (D66) | A publication pins its complete set of parts. Follow per reference, its marker, the "as approved" switch and the impact list are DG-632, planned, none of its 6 milestones done | **Follow and hold are DG-632's follow and pin.** Items 3, 4 and 12 of the spec depend on DG-632. The key `hold` is decided with DG-632's own spelling, not beside it |
| F3 | "Reach" counted from a reverse index (D53) | "Used in", the reverse reference index of the inbox, and DG-632's impact list | One index. The record stores its answer |
| F4 | A site has "owner, editors, readers" | Rights come from folders, single-asset grants and the parent document; Public takes no asset grants | A site is an asset; its pages are its children and follow it, as a chart's table follows the chart. Readers are whoever may read the site's publication. **One audience per site at launch; no rights per page** |
| F5 | Live editing "from the start" (D16: the build cannot start before DG-659) | DG-659 and DG-660 are planned, none of 27 milestones done | The spec's table names DG-660 only for item 6. Items 3 and 5 must name DG-659, or storage is built twice |

## 2. Contradictions inside the plan

| | Finding | Fix |
| --- | --- | --- |
| F6 | **Decisions overruled and never marked.** Default 6 (assets pinned at saving, pin or follow in v1) against D51. Default 7 (key figures typed at launch) against D55. Default 14 (visitors counted by the content host) against D41. Default 17 (the verbs `repin` and `publish-snapshot`) against D38 and D51. D19 (19 kinds) against D52 and D55. D20, D21 and D25 to D29 (the public web) against D38. Default 12 (templates "product page, partner microsite") against D37 and D39. D9 against D55 | A table "overruled by" at the top of the decision record. Done with this audit |
| F7 | **The number of kinds disagrees**: 19 (D19), 21 (D52), "fifteen new" (spec, sections 15 and 16) and 23 in the contract's checker. The checker is right: 6 exist, **17 are new** (16 for pages, `field` for record designs). "Table" under "assets shown" has no kind of its own; it is the list. Header and footer are no kinds since D48 | One list, in the spec. The library plan (LB-0) is for 17 kinds |
| F8 | **"The actions of D30" has no list.** The spec of 29 December named four (design approval, approving one's own proposal, release outside the organisation, access changes). The contracts added releasing a page, a record design and a table's buttons, exporting, asking, answering and taking back a request, holding and every way back. A change of a site's readers is in neither contract | One list in the spec, with the rule behind it: an act that reaches other people or cannot be undone |
| F9 | **The person's gate has a side door.** A page is released by a person only, but the assets it follows are not: `proposal_approve` is an MCP tool today, so an assistant can publish a chart anew and every hub that follows it changes at once | The owner's call (section 4) |
| F10 | **Two forms.** The form block of the page contract has six keys. The form of the tables track has `once`, `closes`, `after`, `hideNames`, fixed names and private answers, and its right to answer is decided on the form's publication | A page's form is a form of the tables track with the page's release as its publication: one store of answers, one set of rights. Inline with a subset of keys, or named by `ref` |
| F11 | The prototype says "whoever may read this request may comment". A window never writes (D64) | Through a window the comments and history of a record are not shown and cannot be written |
| F12 | **The plan draws its own editor.** The prototype has its own header, state chip, dialogs, menus, toasts and words ("Released", "Close", "Hold", "Take back") beside the shared frame, state kit and surfaces proposed in RS-46, RS-47 and RS-49, which have no roadmap item and do not name the table editor or the page canvas. The owner asked on 31 December for one shared set for all editors (D70) | The [shared editor parts](../outputs/2026-12-31-shared-editor-parts.md): a map of every part, seven parts to add to the set, the words and rules that disagree, and one roadmap item before the canvas |

## 3. Rules that are missing

| | Gap | Proposed rule |
| --- | --- | --- |
| G1 | **A block whose source broke.** An asset in the trash, a deleted view, a dropped column, a choice renamed while a figure's formula still names the old value, a deleted page that others link to. The second review round reported "wrong numbers, silently"; nothing since answers it | Every block has a state the server checks when either side changes: fine, held, waiting, broken. A broken block tells the reader plainly, is in "What needs you" for the page's editors and counted on the administrator's screen. A change on a table shows the pages it would break before it is saved |
| G2 | **What a release captures** while others type (D16 with D50) | The release names the revisions it was shown; if the draft moved, it is refused as stale. It releases the whole page and names who last changed each block |
| G3 | **The site's own changes**: menu order, main button, footer | A draft like a page, released as `site.release`. Releasing a new page releases its place in the menu |
| G4 | **Links between pages** are written by address | Old addresses redirect (default 10); the release check lists links that lead nowhere; deleting a page lists the pages that link to it |
| G5 | **Search inside Atlas** | Released pages are found by title and text by those who may read them. Drafts never. Rows are never indexed through a page |
| G6 | **How a reader finds a hub**, and what a hub is beside Atlas's Projects, Products and Home | The owner's call (section 4) |
| G7 | **Live pages against the stream limits.** A table stream is limited to 8 a person and 500 a server. A working page has three live blocks; a front page has hundreds of readers | One stream per open page that says only which blocks changed; the browser reads those blocks again. Above a number of open readers a page refreshes on focus and on a beat. Needs a spike and a statement budget for the page read, as every hosted read has one |
| G8 | **Rows through a block have no route.** An assistant of a person who reads through a window cannot read what that person sees | `GET /pages/{id}/blocks/{blockId}/rows` and the form's answer by block, one function for the browser and a key |
| G9 | **Rows per reader.** Views already filter by `@me` | A window on such a view serves each reader only their own rows. Through a window this is access control, because the reader has no other way to the table; for a reader of the table it stays a filter. To be said in the contract |
| G10 | **Notices need settings** (D57): which column is the person, which the due date, how many days before | They belong to the table like its buttons, with a draft and a release, off by default. The inbox's caps and per-person switches apply |
| G11 | **Trash, copy and move** of a page with a yes | The trash suspends a request and a window and a restore resumes them; removing for good ends them. A copy carries no yes. A move that adds readers is "wider" and is named in the move's preview |
| G12 | **An owner leaves** | A table without an owner sends its requests to the administrators' list of orphans; a site without one is flagged (D58) |
| G13 | **The full archive** holds "assets with history". Whose, and can it be read back? | Only assets the exporter may export, history only where they may read it. No import at launch, said plainly, with the format documented |
| G14 | **Privacy** (reading statistics, columns that hold people) is open with no gate | A gate before items 4 and 7, as an owner's step |
| G15 | **No measure of success** since the interviews fell away (D34) | Five counts from Atlas's own data: the share of blocks on released hub pages that follow an asset or read a table; requests to table owners answered within two working days; hubs opened by half their readers in a month; an assistant builds the reference hub inside the budget; no row reaches a reader without the right in the raw-request suite |
| G16 | **Nothing says a page is old.** Rivals do (section 5 of the [market position](2026-12-31-market-position-hubs.md)) | A "review by" date per page; overdue shows to editors and on the administrator's screen; a reader sees when the page was last released. An addition, not a correction |
| G17 | **Who comments on a released page** (D17 says comments on blocks) | Editors on the draft. Readers on a released block when the site's owner switches it on; the thread goes to the page's editors |
| G18 | **The critical path.** The launch leans on DG-590, DG-591, DG-593, DG-632, DG-659 and DG-660: 77 milestones, none done, plus 17 library kinds from one maintainer | D18 stands. Inside it, a first internal milestone: a read-only hub from the six kinds that exist, through the real release, follow and rights, before the canvas |
| G19 | **Performance** has no number: the page read, a list's page size, a window on a large table | With G7; "lists at scale" is already open |
| G20 | **The accessibility audit** (D56) has no owner and no date | An owner's step before item 16 |
| G21 | **Templates** name the public web | Four hub templates (team, product, project, account) and the page from a table |

## 4. For the owner

1. What a hub is beside Projects, Products and Home, and how a reader finds one (G6).
2. Whether an assistant may publish an asset that released hubs follow (F9).
3. Whether the proposed rules of section 3 are approved as a set.
4. The name: "Sites" also names the public-web publishing of a larger rival (market position, section 6).
5. The shared editor parts: built first or by Sites as the first user; one word for "published" or "released"; two rules that contradict each other (shared editor parts, section 8).

## 5. What the owner decided

Asked in two rounds of question cards on 31 December 2026 and recorded as D70 to D78 in [section 17 of the decision record](../outputs/2026-12-31-sites-decision-record.md).

- A site is the front page of a folder; Projects and Products link to it and Home lists the hubs a person can read (D73, for G6).
- Assistants may publish sites as well (D74, for F9). Which acts stay for a person was left to the author of this audit with the brief "make it easy to use and intuitive": none do; an assistant does what its person may do inside the scope of its key, and every act is recorded with the key (D75, for F8).
- All twenty-one rules of section 3 are approved, the two additions included (D77).
- The name stays Sites (D76).
- The shared editor parts are built first; "published" everywhere; one edit dialog in every editor (D70 to D72, D78, for F12).

The [consolidated spec](../outputs/2026-12-31-sites-spec.md) was rewritten as its second edition with all of this, and the decision record got its table "overruled by" (F6).

## 6. What was not audited

The library's code, the prototype's code, anything that needs the server running, and the costs. The roadmap counts were read from the items on 31 December 2026.

# Citations

- [Consolidated spec](../outputs/2026-12-31-sites-spec.md); [decision record](../outputs/2026-12-31-sites-decision-record.md); [page contract, draft 1](../outputs/2026-12-31-page-contract-draft.md); [rights and record contract, draft 1](../outputs/2026-12-31-rights-and-record-contract-draft.md); [spec of 29 December](../outputs/2026-12-29-sites-prd.md), section 8.4; [second review round](2026-12-31-second-review-round.md).
- [Tables contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md), sections 3.3 and 5; `docs/table-format.md` (the `@me` filter, `rows.own`).
- `docs/managed-platform-contract.md`: "Revisions, concurrency and publication", "Projects (DG-260)", "Products (DG-256)", "Changes of a table and who is in it (DG-589)" for the stream limits, "Owner inbox (DG-143)"; `docs/managed-mcp.md` for `proposal_approve`.
- [DG-632 pins on every reference](/Roadmap/DG-632-reference-pins/item.md); [DG-659](/Roadmap/DG-659-live-editing-contract/item.md); [DG-660](/Roadmap/DG-660-live-documents/item.md); [DG-590](/Roadmap/DG-590-table-forms-and-polls/item.md); [DG-591](/Roadmap/DG-591-table-downloads/item.md); [DG-593](/Roadmap/DG-593-table-in-other-assets/item.md).
