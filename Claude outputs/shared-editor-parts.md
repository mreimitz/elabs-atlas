---
type: "Research Output"
title: "Atlas Sites: one shared set of editor parts for every Atlas editor"
description: "Takes up the owner's requirement of 31 December 2026 that all in-app editors of Atlas are built from one shared set of parts that look the same and mean the same across asset kinds. Maps every editor part of the Sites prototype to the shared kit proposed in RS-46, RS-47 and RS-49, names the seven parts Sites needs that the kit lacks, the words and rules that disagree today, and what changes in the Sites plan. A plan, not a design; nothing is built."
tags: ["research", "output", "RS-52"]
timestamp: "2026-12-31T23:03:44Z"
status: "review"
---

# Atlas Sites: one shared set of editor parts for every Atlas editor

## 1. The requirement

The owner, on 31 December 2026: "we must make sure we create a shared component set for all atlas in app editors. they should look the same and mean the same across all assets where possible." Recorded as D70 in the [decision record](2026-12-31-sites-decision-record.md).

It goes further than D14, which shared three parts between pages and documents. It covers every editor, and it asks for the same meaning, not only the same look: one word, one icon, one key and one state for the same thing everywhere.

## 2. What exists

| Where | What | State |
| --- | --- | --- |
| [RS-46](/Research/RS-46-shared-editor-shell/topic.md) | One editor frame: header, save status, the published and unpublished chip, the lock holder, undo and redo, the problems chip, Done | Proposal of 19 December with pictures; no roadmap item |
| [RS-47](/Research/RS-47-ui-states-feedback-undo/topic.md) | The state kit (error, empty, loading), the toast with Undo, and a sheet of fifteen shared candidates plus the user chip | Proposal; no roadmap item |
| [RS-49](/Research/RS-49-navigation-shared-surfaces/topic.md) | One model for actions in menus, one asset picker, one comment card, the history panel, compare | Proposal; no roadmap item |
| [RS-25](/Research/RS-25-diagram-element-edit-modal/topic.md) | An element of a diagram is edited in a modal with a live preview | Active research |
| `src/shell/`, `src/managed/editing/` | The asset bar, the dialog shell, the problems list, the save status | In the app. The asset bar and the dialog shell are enforced for every view (DG-454, DG-188) |

Two things are missing in those topics. They count nine or ten editors and name neither the **table editor**, which is built, nor the **page canvas**, the **record modal designer** and the **form**. And none has a roadmap item, so today nothing makes a new editor use them. The Sites prototype is the proof: it drew its own header, dialogs, menus and toasts.

**Corrected on 1 January 2027.** This plan was mapped to the three proposals and not to the editors themselves. The [inventory of editor parts in the code](../notes/2027-01-01-editor-parts-inventory.md) reads 584 component files and lists what is already shared, every small part by what a person does with it, and twelve more parts the set needs (its section 5). Where this plan and the inventory differ, the inventory is right.

## 3. The parts of the Sites prototype against the shared kit

| In the Sites prototype | Shared part | What to do |
| --- | --- | --- |
| The bar: path, state chip, undo and redo, Release | Editor header, state chip, undo and redo (RS-46) | Use the frame. One chip, with Atlas's words (section 5) |
| No Save button; "Saved" (D60) | The save status of RS-46 ("Saved 14:02", "Saving…" after 400 ms) | Use it as it is |
| The toast with Undo after a change of a record | The Undo toast (RS-47): reversible acts run at once and offer Undo | Use it as it is |
| The dialog on a double-click on a block | The element modal of a diagram (RS-25), the dialog shell | **One edit dialog** for "the selected thing": a block, a node, a field, a column |
| The catalog of blocks, the asset chooser, the table chooser | The asset picker (RS-49): search first, scope chips, insert with defaults | One picker; kinds of block are a scope |
| The marks for comments and the thread beside a block | The comment card and the comments panel (RS-49) | One card. Where it sits may differ by surface; what it shows may not |
| The list of changes of a site, the history of a record | The row of the history panel (RS-49): avatar, name, time, one line | Same row everywhere |
| "Reading as", Draft or Released | The view switch | Use it as it is |
| The YAML pane | The source editor of diagrams | Same editor; the character budget is an addition |
| The frame around a selected block, the grip, the mark where a block will land | The canvas viewport; selection in the diagram and the whiteboard | One look for "selected", "can be dragged" and "will land here" |
| People | The user chip | Use it as it is |
| The site's menu in the reading bar | The asset bar's slot | The host draws it (D48) |

## 4. Seven parts Sites needs that the kit lacks

Each is worth building only as a shared part, and each has a second user in Atlas today.

| New shared part | For Sites | Also for |
| --- | --- | --- |
| **Field control**: one control per type of column (text, number, date, choice, person, link) | The record modal, the form, the dialogs of blocks | The table's grid, a form of the tables track, filters |
| **Publish check**: what changed, what it reaches, who is told, one confirming button | Releasing a page, a record design, a site | Sending a table or a folder to Public, publishing a design system, approving a proposal |
| **Command menu**: every action on the selected thing, by keyboard | Blocks and sections (D56) | Nodes of a diagram, objects of a whiteboard, rows |
| **Source line**: who maintains what is shown, which version, live or not | Under charts, diagrams, key figures (D57) | Under a chart or a table view inside a document or a story |
| **Block state**: fine, held, waiting, broken, with one sentence and one way out | Blocks (audit, G1) | An embed in a document whose part was withdrawn |
| **Request card**: one person asks another for a yes, with what it covers | The table owner's consent (D54) | "Ask to edit" on a lock, an application to a project |
| **Budget meter**: characters used of those allowed | The YAML pane | Any source an assistant writes |

## 5. Where "the same meaning" is broken today

| | Sites says | Atlas says | 
| --- | --- | --- |
| The state readers see | Released; "Draft, changed since the release" | Published; "Published v3 · changes not published" |
| The act | Release | Publish, approve |
| Leaving an editor | Close (record modal designer) | Done |
| Keeping one version | Hold | Pin (DG-632) |
| Undoing someone's act | Take back | Restore (history), withdraw (a proposal), take back (a table in Public) |
| An action's place | Delete and Duplicate are in the toolbar and in the command menu | "An action appears in the toolbar or in a menu, never both" (RS-49) |
| Editing the selected thing | A dialog; no side panel (D13) | A modal for a diagram's element; "one inspector frame" and "one side-panel layout" are proposed in RS-49 |

The first two rows and the last two were decided (section 8). "Close" becomes "Done". Hold against pin, and the word for undoing someone's act, are open.

## 6. Rules proposed for every editor

1. An editor is made of shared parts. A part that exists in the set is not drawn again; a part that is missing is added to the set, with its second user named.
2. One vocabulary: a list of words, icons and keys for the acts all editors have (edit, done, undo, publish, discard, comment, history, insert, delete, duplicate, move). An editor adds words only for what it alone does.
3. One state chip per editor and per block, from one list of states.
4. A check in the gate: an editor that imports a local copy of a shared part fails, as the organisation-words guard fails on a name.
5. Every shared part has its states drawn once, its keyboard contract written once and its fixtures, so that the accessibility audit (D56) checks a part once and not once per editor.

## 7. What changes in the Sites plan

- The spec's section 5 says that the canvas, the record modal and the record modal designer are made of the shared set.
- The proposed roadmap gains one item before items 4, 5, 8 and 10: the shared editor parts, with the table editor as their first user that is already built. Not allocated.
- The prototype stays a drawing of behaviour. Its header, dialogs and words are not a second design system and are brought to the shared words once the owner has chosen them.
- RS-46, RS-47 and RS-49 each get one line that names the table editor, the page canvas and the form as editors they must cover.

## 8. Decided by the owner on 31 December

| | Decision |
| --- | --- |
| D71 | The shared set is built first, as its own work, with the table editor as its first user. |
| D72 | "Published" and "publish" everywhere; a site on the public web is "on the web" (D36). The prototype was brought to these words. |
| D77 | The command menu holds every action; the toolbar repeats up to four of them. This replaces "never both" for canvases. |
| D78, D79 | A block is edited in the one shared edit dialog, in documents and on pages alike; the document's Block panel gives way to it. Chart, slides and whiteboard keep their docked panel. |
| D80 | One view of a record: the modal. The table editor opens it in place of its slide-over. |

Still open: one word for undoing someone's act (take back, restore, withdraw), and "hold" against "pin", which is settled with DG-632.

# Citations

- [Decision record](2026-12-31-sites-decision-record.md), D13, D14, D56, D57, D60, D70 to D72, D77, D78; [prototype](prototype/sites-canvas.html); [plan audit](../notes/2026-12-31-plan-audit.md).
- [RS-46 prototypes and header spec](/Research/RS-46-shared-editor-shell/outputs/2026-12-19-prototypes.md); [RS-47 prototypes and spec](/Research/RS-47-ui-states-feedback-undo/outputs/2026-12-19-prototypes.md); [RS-49 prototypes and specs](/Research/RS-49-navigation-shared-surfaces/outputs/2026-12-19-prototypes.md); [RS-25](/Research/RS-25-diagram-element-edit-modal/topic.md); [DG-632](/Roadmap/DG-632-reference-pins/item.md).
- In the repository: `src/shell/asset-bar.tsx`, `src/shell/dialog-shell.tsx`, `src/shell/edit-problems.tsx`, `src/managed/editing/save-status.tsx`.
