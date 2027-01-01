---
type: "Research Note"
title: "Owner decisions for the governed reuse roadmap"
description: "Thirteen questions put to the owner on 1 January 2027 after the roadmap items DG-684 to DG-692 were written, with his answers, the options he did not choose, what each answer changes, and the readings taken from them. Three concern who stands behind an asset, three the reference rule and the hold, four confirm decisions that had been taken under his delegation and change an earlier rule."
tags: ["research", "note", "RS-53"]
timestamp: "2027-01-01T16:30:00Z"
status: "review"
---

# Owner decisions for the governed reuse roadmap

1 January 2027. After the nine roadmap items were written, four things were the owner's to settle. He asked for the order of delivery to be the last question and for the other three to be clarified first. They were put to him as ten questions with the arguments for and against each option, and three more that his answers raised. These are his answers.

## 1. Who stands behind an asset

| # | Question | Decided | Not chosen |
| --- | --- | --- | --- |
| 1 | The author stays the owner after approval. What does the approver keep? | **Full co-owner:** the approver can edit, publish and confirm like the owner | A record only (recommended); the right to take back only |
| 2 | Can a team be the owner? | **No, always one person** | A team with a named contact; a team alone |
| 3 | A review interval by default? | **None until a folder owner sets one** | 180 days in Public only; 90 days everywhere |

What the first answer costs, as it was put to him: it blurs "who stands behind this", and "Confirmed" no longer means the author looked. What it buys: nothing is taken from today's approvers, and two people can keep an asset current, which also covers an owner who is away.

## 2. The reference rule and the hold

| # | Question | Decided | Not chosen |
| --- | --- | --- | --- |
| 4 | DG-632 says parts of an approved spec keep the approved version; the decision of this morning says every reference follows, with a hold. Which is the one rule? | **Everything follows; approving a spec sets holds on its parts; a re-approval card lets them go** | Follow everywhere with no exception for specs; a default by kind as DG-632 was written |
| 5 | May the hold start before the DG-647 trial is decided? | **Yes, cut loose from DG-632** | Only "Hold all for today" before the trial; wait for the trial |
| 6 | The impact list of DG-632 and the reach of DG-691 are one thing. Where is it built? | **In DG-691** | In DG-686 with Lineage; in DG-632 |

Answer 5 changes the owner's rule of 22 December 2026 that the trial decides all reference work. The trial still decides DG-632.

## 3. Four decisions taken under delegation, now confirmed

Each changes an earlier rule. All four were confirmed as taken.

| # | Question | Decided | Not chosen | Earlier rule it changes |
| --- | --- | --- | --- | --- |
| 7 | May a number include assets the viewer may not open? | **Exact for owners and publishers, rounded for readers, names only for what is readable** | Exact for owners and only their own for readers; the contract rule for everyone | The contract's "no inaccessible total counts" |
| 8 | What does one hold cover? | **Every use of that part in the asset** | One block | "One block" of the Sites decision D66 |
| 9 | A new version removes a part others use | **Warned about and let through; users stay on the last version that had it** | Refused, as stories do today | The refusal for shared story sections |
| 10 | "Taken back" for "Withdrawn": how far? | **Everywhere: screen, contract, API and MCP** | On screen only; no rename | Names in the contract and in MCP |

What answer 10 costs, as it was put to him: a breaking rename for clients that read the old name.

## 4. Three follow-ups, asked the same day

| # | Question | Decided | Not chosen |
| --- | --- | --- | --- |
| 11 | "Hold all for today" ends by itself; D66 listed "a hold that ends by itself" as not chosen. Keep it? | **Keep it, ending by itself.** A hold on a single part stays until someone lets it go | Keep it until let go; drop "Hold all" |
| 12 | When a later version is approved by someone else, who is the co-owner? | **The current approver only** | Everyone who ever approved |
| 13 | A co-owner approves a version the owner did not write: "Confirmed" or "Published"? | **Confirmed, naming who** | Published until the owner confirms |

Answer 11 is an exception to D66. What answer 13 costs, as it was put to him: nearly every approved version reads "Confirmed" at once, and the author may never have looked.

## 5. Readings taken from the answers

These follow from the answers but were not asked. Each is written into the item it belongs to.

- **The backfill takes nothing away.** Where the approver is the owner today, the author of the first publication becomes the owner and the approver stays co-owner. (DG-688)
- **A reader's rounded figure** is exact up to five, then "about" and one significant digit. (DG-686)
- **A hold records who or what set it,** a person or an approval, from the first migration on, so the approval side of DG-632 needs no second mechanism. (DG-690)
- **The removed part is split in two:** the warning in the publish check belongs to DG-691; staying on the last version that had the part belongs to DG-690. Between the two, stories refuse such a version as today.
- **Sites follows answer 8.** A hold is stored beside the asset, not in a block, so the `hold:` key of a block in the page contract draft of RS-52 goes away when that contract is next worked on. The draft itself was not edited.

## 6. What was changed in the bundle

- Items: DG-686 (numbers), DG-688 (co-owner, one person, no default interval, the rename), DG-690 (the one rule, no longer behind DG-632, a removed part), DG-691 (the impact list, the warning).
- DG-632: the rule reworded to "approval sets holds", the impact list moved to DG-691, and it now needs DG-690 and DG-691 besides the trial.
- The delivery plan of governed reuse, the projects plan's row for DG-632, the Sites decision record (D66) and the Sites item's line on the hold.
- The lineage concept (section 8) and the explorer note (section 4) now say that the four decisions were confirmed.

## 7. Still open

- Where the plan goes in the ordered delivery. The owner asked for this last.
- The contract draft of this topic was written before these answers. Where it differs (the approver, the hold behind DG-632), the items are right.

# Citations

- This topic: [lineage concept](../outputs/2027-01-01-lineage-concept.md), section 8; [explorer note](2027-01-01-lineage-explorer-design.md), section 4; [first-release contract draft](../outputs/2027-01-01-first-release-contract-draft.md); [backend design](2027-01-01-lineage-backend-design.md), sections 6.5 and 8.1.
- Roadmap: [delivery plan](/Roadmap/plans/2027-01-01-governed-reuse-plan.md); [DG-686](/Roadmap/DG-686-lineage-mark-modal-list/item.md), [DG-688](/Roadmap/DG-688-standing-and-confirm/item.md), [DG-690](/Roadmap/DG-690-hold-a-part/item.md), [DG-691](/Roadmap/DG-691-reach-receipt-requests/item.md), [DG-632](/Roadmap/DG-632-reference-pins/item.md), [DG-647](/Roadmap/DG-647-project-picture-trial/item.md), [DG-648](/Roadmap/DG-648-atlas-sites/item.md).
- Sites: [decision record](/Research/RS-52-atlas-sites/outputs/2026-12-31-sites-decision-record.md), D51 and D66; [page contract draft](/Research/RS-52-atlas-sites/outputs/2026-12-31-page-contract-draft.md).
- The owner's answers were given in the session of 1 January 2027, in three rounds of questions.
