---
type: "Research Note"
title: "Study: reuse, which version counts"
description: "Pin or follow for references between assets, which version an agent builds against, and how a change shows its impact."
tags: ["research", "note", "RS-51"]
timestamp: "2026-12-21T20:00:00Z"
status: "review"
---

# Reuse in Projects: which version counts

Question: a spec, project page, story or template part shows another asset by reference (diagram, mockup, decision, catalog part, table block). The asset changes. Does the reference keep the approved version or follow the latest? Which version does an agent build against? How does a reader see the change and what it affects?

Citations are repo paths. "Contract" means `docs/managed-platform-contract.md`; line numbers are approximate (the file moves often).

## 1. Today

Atlas already pins almost everything. When you save, the server records which revision or publication each reference points to. Publishing seals those pins. What differs by kind is whether readers can switch to "live", and who hears about a change.

| Reference kind | Pinned | Follows latest | As-approved snapshot | Change and impact visible |
|---|---|---|---|---|
| Catalog part in a diagram | Yes. Immutable snapshot in the revision manifest; a later edit resolves only newly used references (contract "Catalog and exact source selection", ~240-248; `docs/dialect-v1.md` §2.3) | No. Reads never use the mutable catalog head | Yes, through the publication | Pin index exists (`catalog_reference_edges`, `docs/managed-storage.md` ~1012). Diagram owners get no part-change notice (contract ~858) |
| `ws/` diagram or component in a diagram | Yes. New references are pinned at save, inherited pins are kept (`src/managed/hosted-references.ts` header; contract ~82) | No. Moves and renames never re-resolve | Yes | Used in lists it (contract DG-143, ~842-852). The stale-pin list explicitly leaves out diagram view blocks; a diagram-level "update pins" was not found |
| Embed in a Markdown document (`::diagram`, `::include`, `::chart-asset`, `::whiteboard`, `::project`, images) | Yes. Derived on every save: current readable publication, else an authorable head, else the parent's pin; at most 99 (contract DG-137, ~791) | Optional reader view `live` (contract DG-137 D5, ~793) | Yes. Publication view `approved` reads the sealed pins; `live` flags `changedSinceApproval` per part | Writers and proposal reviewers see `stalePins`; "Update pins" is a re-save; MCP `document_write repin: true` (contract ~291-310). Doc owners get `part-republished` / `part-withdrawn` in the inbox (~854-864); readers get "changed since your last visit" marks (~866-875) |
| Document block (`::block`) | Yes. The document revision pins the block revision (contract DG-165, ~1185-1201) | Only in the editor, which draws the latest block revision | Yes | Delete is soft; old revisions still show the block |
| Local override of an included part | Records the source hash (contract DG-138, ~795) | No | Yes | `override.sourceChanged` flags drift |
| Story to scenes, shared sections, assets | Yes for envelope items, sections and asset scenes; slide-body embeds are not pinned (contract DG-288, ~830) | Views `revision-live` and `publication-live` | Views `revision-pinned` and `publication-approved`; approval refuses a story pinned to a draft | Stale pins for stories since contract 1.71.0 (~307) |
| Story to its story template | Per-document `template-version` pin; otherwise the story follows the highest readable version (contract DG-228 D3, ~835-839) | Yes, by default | Approved story publication records the resolved template version (`docs/managed-storage.md` ~1307-1316) | Template proposal review compiles up to 5 stories under old and new version. Inbox `template-published`, Needs row `template-update` (~890) |
| Placement on a whiteboard | No pin. Each placement says `live` or `approved` (contract DG-537, ~805) | `live` | `approved` = current publication, not a recorded one | Edges are written, but a board is not yet listed in Used in (`docs/managed-storage.md` ~928) |
| Table rows (future workbook Items, Decisions) | No. Rows are unversioned; publication readers get 404 until DG-588 (contract ~1437-1566) | Planned: a table list in a document is live (`planning/Roadmap/DG-593-table-in-other-assets/item.md`) | Planned: a chart freezes its numbers "as of" with an update icon (`planning/Roadmap/completed/DG-588-table-publishing/item.md`) | Planned Used in for tables |

Related rules: publication pins the complete dependency closure in one transaction, and a pin to a never-published revision is refused with 409 (contract ~79). Component "Replace" refuses documents that pin another version, "because its existing instances would change silently" (~133-153). The "What needs you" list (`GET /me/needs`, MCP `inbox needs`, ~877-902) has one drift row today: story template updates.

## 2. Gaps for the project concept

1. **No single "approved closure" for an agent.** A sealed publication holds the pins, but no call answers "the full set of parts, versions and hashes this approved spec was approved against". An agent today would have to walk the reference views itself.
2. **Drift reaches few people.** Inbox notices go only to owners of documents. Stale pins show only to writers. Diagram and component owners hear nothing. "What needs you" has no row for "a part under your approved spec changed", so Home "Waiting on you" cannot show it.
3. **One word, five meanings.** Pinned (embeds, blocks, charts, catalog), per-placement live/approved (whiteboards), follow-plus-record (story templates), planned live (table lists). An agent and a reader need one rule per kind they can predict.
4. **Decisions and items live in table rows, which have no versions.** A spec cannot pin "decision 14 as decided" until rows publish.
5. **Impact is one level deep and partial.** Used in answers "who uses this one target", not "what under this spec changed". Whiteboards are missing from it. There is no transitive query.
6. **No project template versions.** Only document copies from a template exist, with no lasting link. The story template machinery is the nearest model.
7. **Unreadable or deleted parts** show as withdrawn or restricted, and a recorded version the reader lost is "left out, never replaced". For an agent this must be an explicit stop, not a gap in the brief.

## 3. Options

| | A. Approval freezes a copy | B. Follow latest, approval records versions | C. Pin per reference, default by kind |
|---|---|---|---|
| Idea | On approval, the spec stores a resolved copy of every part | Readers always see the latest; approval writes down what was current and flags drift | Every reference carries a mode (`approved` or `live`); each kind has a default; approval seals the versions either way |
| Agent brief / MCP returns | The frozen copy, self-contained | Latest parts, plus a drift list the agent must interpret | The sealed closure for `approved` references (id, version, content hash, status); `live` references marked "context only, not an instruction" |
| Drift shown | Nowhere; the copy never changes | Everywhere: item page badge, Home row for every change | Home "Waiting on you" row for owners of affected approved specs; item page "changed since approval" per part with old/new compare |
| Impact | Not needed | Reverse index over all kinds, recomputed on each change | Same reverse index, transitive, filtered to specs whose `approved` pins are behind |
| Template part updates | Copy again by hand | Parts change under live projects | Project records template version per part; an update arrives as one proposal with a preview over sample projects (story template pattern) |
| Deleted or unreadable part | Copy survives, can leak withdrawn content | Spec silently loses content | Spec shows "blocked for agents" naming the part; never substituted |
| Cost | Storage grows; breaks "change once, every use follows"; copies of restricted content need fresh permission checks | Cheap to build, but an agent can build against an unapproved diagram, which breaks the trust rule | Most work: one mode field, the closure call, a new Needs kind, wider Used in. Most pieces already exist (sealed pins, `changedSinceApproval`, `stalePins`, `repin`, story-template review) |

## 4. Comparable tools

- **Figma libraries**: a published change shows as an update; each file's editors review and accept it, so a file stays on the old version until accepted ([Figma help](https://help.figma.com/hc/en-us/articles/360039234193)). Closest to C.
- **Notion synced blocks**: one block, edited anywhere, changes everywhere; no versions; losing access to the original hides the content ([Notion help](https://www.notion.com/help/synced-blocks)). Pure B without the record.
- **Confluence excerpt include**: documented as always current, but users report it pointing to a fixed version ([community thread](https://community.atlassian.com/forums/Confluence-questions/Make-Excerpt-Include-macro-always-use-the-latest-current-version/qaq-p/1662677)). Shows the cost of unclear semantics.
- **Git submodules**: the parent records one exact commit; moving it is a deliberate commit ([Pro Git](https://git-scm.com/book/en/v2/Git-Tools-Submodules)). Lockfiles work the same way. Model for the agent closure.
- **Copier**: a project records template version and answers; an update replays the old template, then the new one, and keeps local edits ([Copier docs](https://copier.readthedocs.io/en/latest/updating/)). Model for template parts.
- **Backstage**: the scaffolder creates once and does not track projects; Red Hat's distribution adds template versions and owner notices ([Red Hat Developer Hub](https://docs.redhat.com/de/documentation/red_hat_developer_hub/1.8/html/customizing_red_hat_developer_hub/configuring-templates)). A warning about what happens without a link.

## 5. Recommendation

**Option C, with these defaults.** Most of it exists already.

- Spec to diagram, mockup, decision or block: `approved`. The approved spec publication is the agent's contract.
- Project page cards and lists (Home, Where it stands): `live`, with an "as approved" switch, as documents have today.
- Template parts: pinned to a template version; updates offered part by part as one proposal.
- MCP gains one answer: "approved closure of spec S" (parts, versions, hashes, status). Any part withdrawn, unreadable or not yet versioned makes the spec "blocked for agents" with the reason.
- A part changing under an approved spec adds a Home row for the spec owner and the item's people. "Update pins" on a spec means re-approval, not a silent re-save.
- Extend the Used in index to whiteboards and tables and add a transitive query, so the item page can say "these 3 specs and 2 items are affected".
- Decisions referenced by specs need versioned rows first; until DG-588 lands, a decision referenced from a spec should live as a document or block.

## 6. Open questions for the owner

1. Should Home and Where it stands show live parts by default, or as approved?
2. Before table rows have versions, may a spec reference a decision row at all, or must decisions be documents?
3. When a pinned diagram changes, who re-approves the spec: its owner, the diagram's owner, or whoever owns the item?
4. Should a small change to a part (a typo, a patch-level template change) still block agents until re-approval?
5. May an external agent ever read live (unapproved) parts, marked as context only?

# Citations

- [Topic](../topic.md) and the [prototypes](../outputs/prototypes/) with their [renders](../outputs/renders/).
- Repository paths named in the text are read at commit 497cf479b or later on main; links to outside pages stand beside the statements they support.
