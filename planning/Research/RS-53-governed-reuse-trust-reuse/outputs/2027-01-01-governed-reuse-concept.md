---
type: "Research Output"
title: "Governed reuse: gaps, logical issues and a concept"
description: "Turns reuse of assets in other assets into a capability of its own: every asset says who stands behind it, whether it is current and where it is used; an assistant has to look before it builds; a change reaches its users by one rule with a preview, a record and a way back. Lists 13 gaps and 12 logical issues found in the repository and on a live installation, a concept in four parts that builds on what Atlas already has, a proposed order of work, and eight decisions for the owner as questions, four of them taken on 1 January 2027. Nothing is allocated or built."
tags: ["research", "output", "RS-53"]
timestamp: "2027-01-01T12:40:00Z"
status: "review"
---

# Governed reuse: gaps, logical issues and a concept

Asked for by the owner on 1 January 2027: make reuse a capability only Atlas has, uncover the gaps and logical issues, look at what is built, and bring ideas that hit the market. Evidence is in the two notes: [market value of reuse](../notes/2027-01-01-market-value-of-reuse.md) and [built today and a live probe](../notes/2027-01-01-built-today-and-live-probe.md). "Row n" and "Pn" below point into the second note. Proposals are judgments. Nothing here is decided, allocated or built.

**Read first:** [Reuse people feel](2027-01-01-reuse-people-feel.md). It reorders this concept around the three moments when reuse pays a person back; this paper stays as the depth on gaps, logical issues and mechanisms.

## 0. Summary

1. **The owner's thesis.** Assistants tend to build from scratch instead of reusing what exists. That costs money, and it leaves nobody able to tell which of many good-looking assets is current, checked and true. In Atlas, experts own their assets and keep them current, and everyone else builds on them.
2. **Atlas has the plumbing and lacks the judgment.** References across kinds, pins, Used in, change notices, linked copies and ranked search are built. What is missing is everything that lets a person or an assistant choose the right asset and trust it: who stands behind it, whether it is still true, how much it is used.
3. **The live probe shows the thesis failing on Atlas itself.** A one-word search returned the same document twice, in Public and in Personal, with nothing to tell them apart (P1). A search that timed out said no document matches (P4). The ranking can put a fresh duplicate above the original (L6).
4. **The concept has four parts:** trust that can be read, reuse first, change that travels, and proof. Most of it extends what exists. Four decisions the owner took for pages on 31 December 2026 (D51, D53, D57, D66) already answer the hardest questions for one kind; the proposal is to make them the rule for every kind.
5. **What would be new on the market** is the combination, and one thing nobody else has at all: a server that makes an assistant look before it builds.

## 1. Gaps

| # | Gap | Evidence | Consequence |
| --- | --- | --- | --- |
| G1 | No sign that an asset is still true. The states are draft and published; published never lapses | Rows 3 and 4; P2, P3 | An asset approved long ago looks as good as one confirmed yesterday |
| G2 | No named expert. In Public the owner is the person who approved the publication, not the author. Only products list their people | Row 15 | Notices and the owner's face point at the approver |
| G3 | Search does not know trust. It ranks by text, by the last update and by a small gain for a publication; a hit shows no use count and no confirmation | Row 11; P5 | Look-alikes cannot be told apart |
| G4 | Nothing looks before it builds. No create call or dialog answers with similar assets that exist. The reuse order is a skill rule for diagram elements only | Row 12; P6; a search of `src` and `server/managed` found no similar-asset check | Duplicates are made without anyone noticing |
| G5 | A failed search reads as an empty library | P4 | The assistant builds |
| G6 | Copies do not show as copies. The origin is stored and a private copy hears about updates, but search lists a copy as an equal hit, and the origin neither lists nor counts its copies | Row 8; P1 | Forks multiply unseen |
| G7 | "Pinned" has five meanings, and the item that fixes it waits on a trial of another feature | [DG-632](/Roadmap/DG-632-reference-pins/item.md), [DG-647](/Roadmap/DG-647-project-picture-trial/item.md) | Nobody can predict what a reader sees |
| G8 | Only some users of a part are told. Owners of documents and stories get a notice; owners of diagrams and components that use the part get none. "What needs you" has no row for a changed part | Rows 6 and 17 | Changes pass unnoticed |
| G9 | Impact is one level deep, without totals, and for content it comes after the change. The report that must be read before approval exists for designs only | Rows 5 and 14 | An owner cannot see what a change reaches before making it |
| G10 | An asset cannot be retired. It stays or goes to the trash; only components can be replaced in their users | Row 13 | Old and new live side by side, or users break |
| G11 | Reuse cannot be measured. No figure counts references, copies, or what assistants do | Row 16; P7 | The central claim of the product cannot be shown |
| G12 | Trust ends at the export. A download is an ungoverned copy by contract; no stamp with source, version and date was found in the contract | Contract, export rules (`acknowledgeUngoverned`) | Outside Atlas nobody can tell how old a file is |
| G13 | An assistant cannot ask for the approved set of an asset and its parts in one call | DG-632, last milestone | It may build on a version nobody approved |

## 2. Logical issues

These are contradictions in the concept as it stands, not missing features.

| # | Issue |
| --- | --- |
| L1 | **The first sentence of the product and the behaviour disagree.** `PRODUCT.md` says that when the owner updates a chart, every asset that references it shows the update. In fact it depends on the view: a story's default view follows, a document's approved view does not (row 4). The owner's own example, a product manager updates one scene and every story shows it, is true in one view and false in another |
| L2 | **Following and trusting pull against each other.** If a reference follows, someone else changes what I published under my name, unseen. If it keeps its version, my asset shows what the expert has already corrected. Neither is the truth by itself. A third element is needed: the change says what kind it is, and the user of the part can hold it |
| L3 | **"Published" means approved once, not true now.** It never lapses. On the probed installation most of Public is draft (P2). The one trust mark Atlas has is too weak and barely used |
| L4 | **The owner is not the expert.** The thesis says experts own their assets. In Public the owner is the approver (row 15) |
| L5 | **Reuse raises the cost of a quiet owner.** One source nobody keeps current is out of date in every asset that uses it, and it looks official there. Without a sign of currency, reuse is riskier than copies |
| L6 | **The ranking favours the rebuild.** A fresh draft gains up to 20%. A year-old approved original gains 10% for being published and about 3% for recency. With the same text match, an assistant's new duplicate ranks above the original that ten assets use (row 11; 1.20 against 1.13) |
| L7 | **The principle says "reference, never copy"; the easy path is the copy.** One call copies. Improving the original takes a copy, a change and a proposal, because Public is production. People and assistants take the short path |
| L8 | **An assistant sees only what its person may read.** Assets in someone's Personal area are invisible to everyone else, so they are built again. Reuse first works only on what is shared, so the library grows only if publishing is easier than keeping |
| L9 | **"One update, everywhere" is not true inside diagrams.** A diagram pins its components and the diagrams it links, never follows, and its owner gets no notice (rows 3 and 6) |
| L10 | **The product says reuse is the reason it exists, and no figure shows reuse** (G11) |
| L11 | **The fix for the core waits on something else.** DG-632 depends on the trial of the project picture (DG-647) |
| L12 | **Pages already have the answer, and only pages.** D51, D53, D57 and D66 settle following, the way back and "maintained by" for Sites. If they stay a rule for pages, "pinned" gets a sixth meaning |

## 3. The concept

One sentence: **every asset says who stands behind it, whether it is current and where it is used; an assistant has to look before it builds; a change reaches its users by one rule, with a preview, a record and a way back.**

### A. Trust that can be read

| # | Proposal | Builds on |
| --- | --- | --- |
| A1 | **Standing.** One mark per asset, worked out from facts and never typed: Draft, Published, Confirmed, Needs review, Replaced, Withdrawn. Shown wherever an asset appears: search, pickers, embeds, cards | Publication state, the trash, the state mark of the shared editor parts ([DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md)) |
| A2 | **Confirm.** The maintainer confirms "still true" with one action, in the app or over MCP. Atlas keeps who and when. A review interval is set per folder and inherited. When it runs out the standing turns to Needs review, the asset stays usable, and a row appears in What needs you. Publishing a new version counts as confirming | The Needs list, the inbox, the daily email; rules per folder as decided for live editing (not built). Seen elsewhere: page verification with a period, a notice when it lapses and a mark in search, sold on the higher plans (market note, section 4) |
| A3 | **Maintained by.** (Changed by decision 2 in section 7: the owner is the one who stands behind an asset; no separate role.) As proposed: a named person or team stands behind an asset, apart from the owner and the approver. Set on a folder or a product and inherited; shown with the face; receives the notices and the Needs rows | The people list of a product (the owner decided on 26 October 2026 that listed product managers get an owner's notices, [RS-22](/Research/RS-22-products-area/topic.md); not checked in the code), owner handover, the people parts, D57 |
| A4 | **Evidence beside the mark.** Used in so many assets of so many owners; read so many times in 30 days, by people and by assistants | The Used in index, view figures |
| A5 | **Trust travels.** An embed shows a quiet mark when its source needs review or was replaced. An export carries source, version, date and standing | Placeholders for restricted parts, the export record |
| A6 | **The same fields in every MCP answer**: standing, confirmed when and by whom, maintained by, used in, copy of, replaced by | The `find` item, every read |

### B. Reuse first

| # | Proposal | Builds on |
| --- | --- | --- |
| B1 | **Search by trust.** Standing and use count weigh more than recency; recency counts from the last confirmation, not the last write; a copy is folded under its origin | `server/managed/search-query.mjs`, Lineage |
| B2 | **Look-alikes on create.** Every create, in a dialog or over MCP, answers with the closest assets that exist and their standing. For an assistant, a near-duplicate of a Published or Confirmed asset is answered `similar-exists` until the call names what it looked at or says why it does not fit. The server holds the rule, not the prompt | The part index and word lexicon of search; the acknowledgements Atlas already asks for (`editLive`, `acknowledgeLockout`, `acknowledgeUngoverned`). Needs a spike on real data: a wrong refusal costs trust |
| B3 | **One reuse order for every kind**, served by `guide` and the skills: reference the whole, reference a part, ask the maintainer for a change, make a linked copy, build new | The diagram reuse order |
| B4 | **A failed search never reads as empty.** On a timeout the answer says only that | The `find` answer (check main first: P4 is from an older build) |
| B5 | **Ask instead of rebuild.** "Close, but out of date" or "missing X" becomes one call that opens a request on the asset for its maintainer, visible to the next person who finds it | Comments, assigning a comment, the Needs list |
| B6 | **Copies are variants.** A copy is listed and counted under its origin, shows how far it has drifted, and offers to propose its change back or to become a reference again | Lineage, "The original was updated", reconcile |
| B7 | **A duplicate list for library owners**: groups of near-identical assets, with merge or replace. Computed from the search index, since Atlas calls no model; an outside assistant reads the same list over MCP | The search index |

### C. Change that travels

| # | Proposal | Builds on |
| --- | --- | --- |
| C1 | **One rule for every reference.** Inside Atlas a reference follows the latest published version. An export and an approved record fix what they show. Whoever uses a part may hold it at an earlier version on their asset, and is reminded while a newer one exists | D51 and D66, taken for pages, made the rule for every kind. DG-632 with a new scope |
| C2 | **A change says what it is.** The publisher chooses correction or change of meaning. A correction flows with a notice. A change of meaning flows too, and each owner of a using asset gets a card with before and after and one action to hold | The major, minor and patch steps of story templates |
| C3 | **Impact before publishing**, for every asset that is used: what the change reaches over several levels, by owner, with samples; Approve after the report was read | The design impact report (DG-326); Used in |
| C4 | **Everyone who uses a part is told**: owners and maintainers of diagrams, components, whiteboards and pages too, with one row in What needs you per changed part | The part notices and their queue |
| C5 | **One record** of every followed change, hold and export, with the person, the assistant session and the assets reached, and the way back | D53, for the whole installation |
| C6 | **Replace, not only trash.** "Replaced by X" keeps the old asset readable, marks it wherever it appears, and gives its users one action to switch | Component replacement in batches |
| C7 | **A quiet maintainer.** After the interval and a grace period the folder's owners get the row. When a person leaves, what they maintained is listed for handover | Orphaned-folder recovery, owner handover |
| C8 | **The approved set in one call** for assistants | DG-632, last milestone |

### D. Proof

| # | Proposal |
| --- | --- |
| D1 | **Reuse figures** per installation, folder and asset, in the app and over MCP: share of published assets used at least once; references per asset; share of references between different owners; copies against references made per month, by people and by assistants; share of assistant-made assets that reference something; time from a source change until its users are current; share of assets confirmed |
| D2 | **A baseline first.** One read of the reference index on the hosted installations, before anything is built, so the rules fit the graph that exists (P7 suggests it is thin) |

## 4. What would be unique

Each part exists somewhere. Component content management has where-used and review, for one kind and for technical writers. The design tool has libraries whose updates are staged, for one kind. One workspace product has page verification that lapses, and synced blocks without review. The open artifact workspaces take any assistant and are self-hosted, and have no references between artifacts. No product read for this topic or for [the Sites comparison](/Research/RS-52-atlas-sites/notes/2026-12-31-governed-composition-market.md) combines reuse across kinds with separate owners, a currency mark that lapses, change with preview, record and way back, and any assistant on a server the organization runs.

B2 is the part nobody was found to have at all: the server, not the prompt, makes an assistant look before it builds. It is the same move as the theme lock in Sites, applied to reuse.

A claim for the owner to word: Atlas is where an assistant looks before it builds, and can tell what is true.

## 5. Proposed order of work

Not allocated. Contracts and spikes come before items.

| Step | Content | Size | Before it starts |
| --- | --- | --- | --- |
| 1 | Baseline and first figures (D2, a first cut of D1) | Small | Nothing |
| 2 | Trust fields: maintained by, confirm, standing, in the app and over MCP (A1, A2, A3, A6) | Large | Decisions 2 and 3; a contract for the fields |
| 3 | Search by trust, honest timeouts, copies folded (B1, B4, part of B6) | Medium | A ranking spike on the duplicate cases of the probe |
| 4 | Look-alikes on create and one reuse order (B2, B3) | Medium to large | Decision 4; a spike on thresholds with real assets |
| 5 | One rule for references, notices to everyone, impact, record (C1, C3, C4, C5, C8) | Large | Decisions 1 and 7; DG-632 rewritten |
| 6 | Replace, variants, duplicate list, quiet maintainer (C6, B6, B7, C7) | Medium | Steps 2 and 5 |
| 7 | Kinds of change, trust on embeds and exports, ask the maintainer (C2, A5, B5) | Medium | Steps 2 and 5 |

## 6. Decisions for the owner

| # | Question | Options | For | Against |
| --- | --- | --- | --- | --- |
| 1 | What does a reference do inside Atlas by default? | **a. Follow the latest published version, with a hold** (D51 and D66 for every kind; recommended) | Matches the product's promise and the owner's example; one rule for people and assistants | A published asset changes without its owner acting; needs C2 to C5 to be safe |
| | | b. Keep the approved version until the user of the part accepts | Nothing changes under a name unseen | "Change once" becomes "change once, then many people click"; outdated content stays on show |
| | | c. By kind, as today, written down (DG-632 as it stands) | Least change | People and assistants must learn a table of rules; pages already differ |
| 2 | Who stands behind an asset in Public? | **a. A maintainer, apart from owner and approver, inherited from folder or product** (recommended) | Names the expert; works for teams; matches D57 | One more role to explain |
| | | b. The owner, and approving no longer moves ownership to the approver | No new role | Changes what "owner" means in access rules |
| | | c. Nobody named; the folder's owners | Nothing to build | L4 stays |
| 3 | Does "still true" run out? | **a. Yes: confirm, with a review interval per folder; lapsed assets say Needs review and stay usable** (recommended) | The only way currency can be read; answers L3 and L5 | Work for maintainers; an interval set too short produces noise |
| | | b. Confirm without an interval | Light | A confirmation from two years ago looks like one from today |
| | | c. No confirming; work currency out from views and publications | No work for anyone | Activity is not truth (P3) |
| 4 | How firm is reuse first for assistants? | **a. The server answers `similar-exists` once and wants an acknowledgement, for matches with Published or Confirmed assets** (recommended) | The only form an assistant cannot skip; unique on the market | A wrong match annoys; needs tuning |
| | | b. The create answer lists look-alikes and never refuses | No wrong refusals | An assistant may ignore it |
| | | c. Guidance in the skills only | Cheapest | Works only for clients that load the skills |
| 5 | Where do the firm rules apply? | **a. Public, and shared folders that switch them on; Personal stays free** (recommended) | Drafting stays fast; rules sit where assets are shared | Two modes to explain |
| | | b. Everywhere | One mode | Slows private drafting |
| 6 | What happens to Copy? | **a. Stays, and copies show as variants under their origin** (recommended) | Keeps a familiar action; makes forks visible | Does not stop copying |
| | | b. As a, and an assistant must give a reason to copy a Public asset | Pushes towards references | Another refusal to tune |
| | | c. As today | Nothing to build | L7 stays |
| 7 | May the reference rule start without waiting for the DG-647 trial? | **a. Yes** (recommended) | The core no longer waits on another feature | DG-632 must be rewritten first |
| | | b. No | Keeps the plan of 22 December 2026 | L11 stays |
| 8 | Should Atlas's message lead with trust and reuse first? | To be worded with the owner | | |

## 7. Decided by the owner on 1 January 2027

Asked as four questions with the options of section 6. Decisions 5 to 8 are open.

| Decision | Taken | What follows |
| --- | --- | --- |
| 1. References | **a. Follow the latest published version, with a hold.** | D51 and D66 become the rule for every kind. C1 stands as written; C2 to C5 are what makes it safe and belong to the same work. DG-632 is to be rewritten on this rule |
| 2. Who stands behind an asset | **b. The owner stays the author; approving no longer moves ownership to the approver.** (Not chosen: a separate maintainer; folder owners only.) | A3 changes: there is no maintainer role. "Maintained by" in this paper and in D57 means the owner. Confirming (A2), the notices (C4) and the Needs rows go to the owner. To settle in the contract: what the approver keeps; what happens to assets already in Public whose owner is the approver; whether a team can be an owner (today an owner is one person); which access rules read the owner (`document.owner.manage`, owner handover) |
| 3. Still true | **a. Confirm, with a review interval per folder.** | A2 stands as written, with the owner confirming. To settle: the default interval and the grace period |
| 4. Reuse first | **a. The server answers `similar-exists` once and wants an acknowledgement.** | B2 stands as written. The threshold spike on real assets comes first |

## 8. Limits

- The probe is one installation on an older build with one active owner. P4 and the ranking in L6 must be checked on main before work is planned on them.
- No user was asked. Whether maintainers will confirm, and whether consumers accept following by default, is untested.
- B2 and B7 depend on how well similar assets can be found without a model. That is a spike, not a given.
- The market figures are mostly vendors' own.

# Citations

- This topic: [market value of reuse](../notes/2027-01-01-market-value-of-reuse.md), [built today and a live probe](../notes/2027-01-01-built-today-and-live-probe.md).
- [DG-632 Pins on every reference](/Roadmap/DG-632-reference-pins/item.md), [DG-647](/Roadmap/DG-647-project-picture-trial/item.md), [DG-676](/Roadmap/DG-676-shared-editor-parts-ground/item.md).
- [Sites decision record](/Research/RS-52-atlas-sites/outputs/2026-12-31-sites-decision-record.md) (D51, D53, D57, D66), [market comparison for Sites](/Research/RS-52-atlas-sites/notes/2026-12-31-governed-composition-market.md).
- Repository files: `PRODUCT.md`, `docs/managed-platform-contract.md`, `docs/managed-mcp.md`, `server/managed/search-query.mjs`.
