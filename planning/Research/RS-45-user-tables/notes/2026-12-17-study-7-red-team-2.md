---
type: "Research Note"
title: "Study 7: attempt to break it, round two"
description: "The same reviewer checks the repairs and finds two that fail, with the fixes now in the concept."
tags: ["research", "note", "RS-45"]
timestamp: "2026-12-17T17:50:00Z"
status: "review"
---

# 7. Red team, round 2

Date: 2026-12-17. Paper of 17:45, prototype md5 `336ea891`. **RUN** = done in the prototype, **READ** = in repository or study; the rest is REASONED. No server, no two browsers.

**Verdict.** Most repairs hold. Two do not: the repair of B1 opens a new leak, and the new view as Eva shows private data.

## 1. New problems in the paper, worst first

**N1. Typing in a Personal document publishes.** Cyril opens his *original* report; its path says "Personal". Under "one home" it shows the live rows. He adds the column "Real reason for the delay". Added columns are live at once, so everyone reads it, and nothing warned him. Eva, contributor in his shared Personal folder, could change Public rows this way.
*Fix:* in the original the list is read-only: "This list is in Public. Open it". The Public version's rights always count.

**N2. Kept text is undefined after the first change.** Ada changes Brightline to Fern. Dan, who cannot open *Suppliers*, sees the old name (wrong) or the new one (a leak). Section 4 says he sees "Not available to you" instead. A kept name also survives erasing the supplier.
*Fix:* a new choice removes the kept text, and Dan sees "Not available" in that cell. Erasing a row erases kept texts.

**N3. Saving a view destroys a filter one cannot see.** Dan opens Bea's view without its Day rate filter, changes the order, saves for everyone. Her filter is gone.
*Fix:* saving keeps the parts he cannot see.

**N4. A row that left the copy cannot come back** (caused by my rule D5). Dan replaces Delta by mistake. Delta leaves the copy, and his undo needs data only Bea can open.
*Fix:* unused rows leave the picker at once, the copy at the next "Update".

**N5. A sharing change can start the jam.** It ends *all* remembered decisions, so everyone typing needs the slow full one at the same time.
*Fix:* decision 7 adds: "Tables depend on it; it comes first."

**N6. Columns while a request waits.** The paper is silent; the prototype locks them. In a shared table one sender blocks everyone for days.
*Fix:* columns may change, but are not in the request.

**N7. "Says who will see nothing"** tells a mere reader of *Suppliers* who has access there.
*Fix:* names only for someone who manages both tables.

## 2. Earlier findings

| Finding | State |
| --- | --- |
| B1, B4, B5, D5 | Repaired, but N1, N3, N2, N4 |
| B2 | Not for a Personal folder shared with contributors (READ, DG-75): Eva loses her rights. Move by default only if nobody else may change rows |
| B3 | Repaired (RUN). "Rows never appear in a review" now contradicts "the reviewer sees them" |
| D1 | Half. Section 2, the document table and the matrix still treat "in Public" as enough |
| D2 | Half. Missing: others added rows, a co-owner trashes it, another document uses it. Then offer a copy, and the Trash names its users |
| D4 | Half. A row that joins later has no date of its own |
| D7 | Columns yes, rows no: the row panel must list only rows "this person can open" |
| D10 | Half. A private copy for a proposal is missing: live rows, read-only |
| D3, D6, D8, D9, D11 to D15 | Repaired |

Could not break: stored numbers instead of log pins; the guarded statement itself (revoking an API key is a policy change too, READ `api-keys.mjs`); quoted cells, inner quotes, tabs and line breaks; "Use it", with undo.

## 3. Prototype (RUN)

P1 to P11 and P13 to P15 are repaired. P12 and P16 are half repaired (Q5, Q7), so section 9's "every defect" is not right yet.

| # | Steps | Result | Fix |
| --- | --- | --- | --- |
| Q1 | Publish Suppliers as a **fixed copy**, change a phone, look as Eva | She sees the new private phone | Show the stored copy |
| Q2 | Publish the plan, "everyone" may change rows; as Eva choose a supplier | She sees all six private suppliers, **publishes Fern's phone**, is offered "Add to Suppliers", opens the private row | Her picker and panel read only the copy |
| Q3 | Send, choose Fern, approve | No warning; Fern is then marked, without phone | Say "not in this request" |
| Q4 | Send, look for "Take it back" | Appears only after trying to change a column. Undo withdraws silently; Undo after taking back sends again | A visible button, outside Undo |
| Q5 | Publish Price = Days × Day rate | Price has no date | Same date as Day rate |
| Q6 | As Eva, delete a supplier in Public | "2 rows elsewhere", in a table closed to her | Count what she can open |
| Q7 | Column menu by keyboard, Escape | Focus lost | Back to the header |

## 4. Numbers

Sections 3 and 7 match studies 1 and 2, except:

| Paper | Study |
| --- | --- |
| From about 20 "such" edits a second sharing is refused | Measured with a lighter variant (11 round trips, not 15): 2 of 6 at 20, all at 30 |
| Names agree "and 40% match" | 40% exact **and** 60% with near matches |
| "Most frequent complaint about the market leader" | One forum thread; write "a known complaint" |
| Git backup brings back empty tables, VERIFIED | Derived, not run |
| 500 open grids, in a VERIFIED row | Judgement |


# Citations

- [One concept](../outputs/2026-12-17-one-concept.md), which this study feeds and which decides where studies disagree.
- Links to outside pages stand beside the statements they support.
