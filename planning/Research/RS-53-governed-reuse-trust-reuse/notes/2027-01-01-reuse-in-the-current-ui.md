---
type: "Research Note"
title: "Where reuse shows up in the current Atlas screens, and the workflows through them"
description: "Maps every piece of the moments concept and of lineage onto the screens Atlas has today: Home, the New asset dialog, search, an asset page and its bar, the Details panel, a story, the Publish dialog and the Inbox. For each place it says what is there now and what changes, then walks four workflows through those screens and lists what leaves the screen. Based on a read-only look at the hosted installation on 1 January 2027 and on the interface code on main. No new page and no new navigation entry is needed."
tags: ["research", "note", "RS-53"]
timestamp: "2027-01-01T17:40:00Z"
status: "review"
---

# Where reuse shows up in the current Atlas screens, and the workflows through them

1 January 2027. The owner asked, after the [moments concept](../outputs/2027-01-01-reuse-people-feel.md): "check Atlas itself, where should all of this show up? How does it blend into the current UI? How is the workflow?"

## 1. How this was checked

- **The running product.** The hosted installation, signed in as the owner in the browser pane of his desktop app, read only. Opened: Home, the New asset dialog, search, one document, its More menu, its Details panel, its Publish dialog (closed without publishing), the Inbox, one story, the Explorer. Nothing was created, changed, published or updated. The one tab opened in Atlas was closed again. The hosted build is older than main.
- **The code on main**, for what the hosted build may not have yet: the Home slots (`src/managed/home/`), the reference picker (`src/managed/reference-picker/`), story readiness (`src/story-player/page/story-page-readiness.tsx`, `src/story-studio/readiness-panel.tsx`, `src/managed/story-readiness-model.ts`), the pins notice (`src/managed/stale-pins.ts`), the copy notice (`src/managed/source-update-model.ts`), Used in (`src/managed/used-in-panel.tsx`, `details-panel.tsx`).
- The local development server was not running and was not started.
- The screenshots are not filed: they show real content of the installation. An annotated page with them was given to the owner directly.

## 2. The finding in one sentence

**Every piece lands on a screen people already use. No new page, no new entry in the navigation rail, and four things leave the screen.**

Atlas already has the right homes. Most of them show a weaker version of the same thing today.

## 3. Screen by screen

| Screen | Place on it | Today | Then |
| --- | --- | --- | --- |
| **Home** | Search box | One box; results by words and date | Confirmed and much-used first; a copy folds under its original |
| | Needs you | Reviews, threads, locks, and more | Three new kinds of row: a request on one of your assets; an asset due, with "Still true"; "3 parts changed in a deck you present" |
| | Since your last visit | What changed in documents you read | Also the parts that changed inside your own decks and documents |
| | Your published work | Already reads "2 views in the last 30 days · used in 5 assets" | Becomes the weekly note: new uses and by whom, times shown, open requests. "Used in 5 assets" opens Lineage |
| | Earlier › By assistant | Lists what an assistant made | Unchanged; an assistant's reused parts show their source line there too |
| **New asset dialog** | Name | A plain field | Atlas looks while you type |
| | Preview pane, above the name | A preview of the empty template | "Already in Atlas": up to three assets with owner, standing, "used in 9", and Use it, Start from it, Ask the owner |
| | Start from | Picks a template | "Start from it" fills this existing field with the chosen asset |
| | Create | Creates | Stays and is always enabled |
| **Search** | State column of a row | "Draft" on nearly every row | The standing stamp and "used in 9" |
| | Two rows for one asset | The Public asset and a Personal copy look identical | The copy folds under the original: "1 copy" |
| | Preview header | Kind, state, date, owner | Adds the lineage mark and when the owner last confirmed |
| | Actions | Open, open in a tab, edit, copy link | Adds "Use in…" to place a found asset without opening it |
| **Reference picker** (in the editors) | The list | Search and a tree | Ranked the same way as search, with the stamp on each row |
| **An asset page** | Header line | Owner, "Draft · Version 0.1", date | The same stamp with the new standings; for the owner it is also Confirm |
| | Asset bar | Edit, Comments, Export, More | The lineage mark joins the bar, left of Edit. It opens Lineage |
| | An embedded part | Sometimes a note "Draft, only you see this" | One source line under every reused part: owner, standing, follows or held |
| **Details panel** | Used in tab | A flat list, reached through More as its twelfth item | Renamed Lineage: parts and uses as a list, with "Open the map" |
| | Its empty state | "Not used in any diagram or document you can see" | The empty state that acts |
| | Details tab, for a folder | Owners, area, access | Adds "Review every … days", the folder interval of the owner's decision |
| **A story** | Notice in the asset bar | "3 embeds changed since this revision pinned them" | "3 parts changed since you last showed this", with who, what, and a before and after |
| | Button beside it | Update pins: all or nothing, no preview | "See the changes" and "Hold all for today" |
| | Play | Starts the presenter | Runs the readiness check and adds one line: "3 of 4 parts confirmed". Never blocks |
| | By, Updated | Owner and date | Adds the standing and the lineage mark |
| **Story studio** | Readiness panel | Checks every route; one class is already "Source changed" | Adds "needs review" as a class, with "Ask the owner" |
| **Publish dialog** | Above "What changed" | Says only whether an earlier version exists | One line: "Reaches 14 assets of 6 people. 2 hold an older version." with "See where" |
| | Publish now | Publishes and closes | Publishes, then leaves the receipt where the dialog was |
| **Inbox** | Entries | Design updates and reviews, one row each | The same row for a request, the weekly note, and parts that changed in your deck |
| **Explorer** | Cards and rows | Owner, kind, date | Adds the stamp and "used in"; the filter tree of the explorer note can reuse the Explorer's left column |

## 4. The workflows

| Who | Step 1 | Step 2 | Step 3 | Step 4 | Step 5 |
| --- | --- | --- | --- | --- | --- |
| Someone builds | Home › New asset | Types a name; "Already in Atlas" lists three | Use it | The editor opens with the part placed and its source line | Or, inside an editor: Insert a reference, ranked the same way |
| An assistant builds | Calls create over MCP | Atlas answers once: what exists, and the call that uses it | Uses it, or gives a reason | The asset appears on Home under Earlier › By assistant | A reason lands in the owner's Needs you |
| Someone presents | Home › Needs you: "3 parts changed in Product keynote" | Opens the story; the note sits in the asset bar | See the changes, or Hold all for today | Play: one readiness line | Presents |
| An expert publishes | Edits the asset | More › Publish…: the reach line | Publish now: the receipt | Home › Your published work and the Inbox: uses, requests, what is due | Update it or Still true; whoever asked is told |

The map is one press away in each: the mark in the asset bar, "used in 5 assets" on Home, "See where" in the Publish dialog and on the receipt.

## 5. What leaves the screen

- "Used in" as an item of the More menu, and the Used in tab as a flat list.
- "3 embeds changed since this revision pinned them" and "Update pins", for the kinds that follow.
- "The original was updated" as a separate pattern for copies; it becomes one case of the same note.
- "Draft" as the only state a search row can show.

## 6. What this corrects in the earlier papers

| Earlier statement | What the product shows |
| --- | --- |
| The moments concept lists the check at Present as new | Story readiness exists (DG-295) with a "Source changed" class. The check at Present is one more line in it |
| The weekly note is described as new | Home already has "Your published work" with views and "used in N assets". The note extends that slot and repeats in the Inbox |
| "Changed since you last showed it" needs a new surface | The pins notice already sits in the story's asset bar. It is reworded and given a preview and a hold |
| The filter tree needs a new panel | The Explorer has a left column and a details column already |

## 7. Seen on the hosted build, unrelated to this feature

Reported because they were on the screens looked at. The hosted build is older than main, so some may be fixed.

- Home: "Could not load what needs you" and "Could not load New in Public", both with Try again.
- The New asset dialog showed "Loading…" in the preview pane and in "Start from" for several seconds.
- Search for one common word returned the same title twice, once in Public and once in Personal, both "Draft", with the same date.

## 8. The lineage view: a very large modal

**Owner decision, 1 January 2027:** "my intention is to make the lineage view a very large modal so we can open it up everywhere as an overlay." This replaces section 2b of the [experience design](2027-01-01-lineage-experience-design.md), where the asset became its own centre inside its tab. It fits the product: the Explorer, Search and the New asset dialog are very large modals already.

| Question | Answer |
| --- | --- |
| How it shows up | A modal of the Explorer's size over whatever is open. Header: the word Lineage, the asset it is about, Map or List, Close. Body: the map, with the reading line at the bottom. The page underneath does not change while a person walks |
| Its small form | The Lineage tab of the Details panel (today "Used in"): parts, then uses, then "Open the map" |
| Its address | It keeps its own address, so refresh, Back and a shared link work, as the experience design asked |
| Closing | Esc or Close returns to exactly where the person was. Opened from Search, the Explorer or the Publish dialog, it takes that modal's place and returns to it; two large modals are never stacked |
| Open, from inside | "Open" closes the modal and opens the asset. "Open in a tab" keeps the modal, as Search does |
| The filter tree | The left column of the modal, in the second release, as the Explorer has its tree there |

### Every way in

| From | Where | What happens |
| --- | --- | --- |
| The mark in the asset bar | Every asset, reading and editing | Click or L |
| More › Lineage | Every asset | Replaces "Used in"; opens the list |
| Details panel › Lineage tab | Every asset | "Open the map" |
| The source line under a reused part | Documents, stories, boards | Opens on that part |
| "Used in 5 assets" on Home | Your published work | Opens on that asset |
| The preview in Search | Any result | The mark |
| An item in the Explorer | Cards, rows, the item menu | "Lineage" |
| "3 parts changed" in a story bar | Stories you present | Opens with those parts lit |
| "See where" | The Publish dialog and the receipt | Opens with the version's journey |
| A request or the weekly note | Inbox | Opens on the asset it is about |
| MCP | Assistants | The same answers as calls |

### What a person can do from it

The words are those of the experience design, section 4. An action a person may not take is not drawn; whatever reaches others can be taken back.

| Who | Actions |
| --- | --- |
| Anyone who can read the asset | Open, Open in a tab; Lineage (look from this card); open and close ends; select a card for the sentence; Compare; Ask the owner; Use in… (place this asset in one of yours); copy a link |
| On a part of your own asset | Hold at a version; Let go; Hold all for today; Replace with its successor |
| On your own asset | Confirm; Publish… (the dialog with the reach line); Watch the last version travel; Take back; Replace for everyone |
| On someone else's use of your asset | See whether it follows or holds and since when; ask them to follow again. Nothing else |

Not from here: editing content, moving or renaming, changing access, making someone else follow.

New with this section: **Use in…** on any card, so the map is also a place to reuse from; and the rule that large modals replace each other instead of stacking.

## 9. Limits

- One installation, one person's view (an administrator), one pass. A reader or a member of another team may see different menus.
- The editors were not entered, to avoid taking a lock; the reference picker and the studio's readiness panel are described from code.
- The places are proposals. No layout was drawn on the real screens beyond numbered pins.

# Citations

- This topic: [Reuse people feel](../outputs/2027-01-01-reuse-people-feel.md), [lineage concept](../outputs/2027-01-01-lineage-concept.md), [explorer note](2027-01-01-lineage-explorer-design.md), [experience design](2027-01-01-lineage-experience-design.md).
- Code on main: `src/managed/home/` (`needs-slot.tsx`, `since-slot.tsx`, `published-slot.tsx`, `earlier-slot.tsx`), `src/home/create-dialog.tsx`, `src/shell/search-modal/`, `src/managed/reference-picker/reference-picker-dialog.tsx`, `src/shell/asset-bar.tsx`, `src/managed/details-panel.tsx`, `src/managed/used-in-panel.tsx`, `src/managed/stale-pins.ts`, `src/managed/story-readiness-model.ts`, `src/managed/publish-step.ts`, `src/managed/inbox-button.tsx`, `src/explorer/`.
- The hosted installation was read on 1 January 2027; its screens are not in the repository.
