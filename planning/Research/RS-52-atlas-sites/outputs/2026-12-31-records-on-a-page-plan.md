---
type: "Research Output"
title: "Atlas Sites: records on a page, plan and prototype"
description: "Plan for working pages in Atlas Sites (v1): list, record and form blocks bound to an Atlas table, key figures that read a table, a record that opens in a modal, rights taken from the table, a page made from a table in one step, and what an export shows. Builds on the tables that exist (DG-583 to DG-589, DG-594, DG-596). Lists nine proposed work packages, not allocated, and six proposals the owner has not ruled on."
tags: ["research", "output", "RS-52"]
timestamp: "2026-12-31T20:28:59Z"
status: "review"
---

# Atlas Sites: records on a page, plan and prototype

Owner, 31 December 2026: "we need all of that, so start planning and building mockups", and on the sentence "it stays short of a CRUD application builder": "also this". Follows D44 and D45 of the [decision record](2026-12-31-sites-decision-record.md).

**Reading taken.** People and assistants can build a working application in Atlas: pages that list, show, add, change and delete the rows of Atlas tables. It is built from governed parts and holds no code. The owner confirmed this reading the same day (D46): applications without code. Declared workflow steps and custom code per site were offered and not chosen.

The prototype is the same file as before, [sites-canvas.html](prototype/sites-canvas.html), extended: a second page "Requests", a "Read" screen, and "New page, from a table" on the site screen.

## 1. The model

- **The database is the Atlas table.** Rows, column types, views, links between tables, formulas, 90 days of changes and row rights exist (see section 8). A site gets no store of its own.
- **An application is a site.** No new asset kind: a site whose pages hold data blocks. A page can mix them with every other block.
- **Four parts** read or write a table: the key figure, the list, the record and the form.
- **Rights come from the table.** A page can offer less than the table allows, never more.

## 2. The page language

```yaml
title: Requests
address: /partners/requests
sections:
  - spacing: compact
    blocks:
      - key-figures:
          table: ws/tb-requests
          items:
            - value: '=COUNTIF({status}, "<>Done")'
              label: Open
  - list:
      table: ws/tb-requests
      view: open
      columns: [request, partner, status, owner, due]
      can: [open, add, change, remove]
      tools: [search, filter]
      actions: [done, take]
  - layout: two columns
    blocks:
      - form:
          table: ws/tb-requests
          title: Ask the partner team
          questions: [request, partner, kind]
          button: Send
      - record:
          table: ws/tb-rota
          fields: [contact, backup, hours]
```

The Requests page of the prototype is 1,257 characters, about 314 tokens. A short list of plain values is written on one line (`columns: [a, b]`), which this plan adds to the rules of the page language.

| Part | Keys | Notes |
| --- | --- | --- |
| `key-figures` with `table` | `value` is a formula in the one formula language (DG-596) over `{column}` | Without `table` the value is typed, as at launch |
| `list` | `table`, `view`, `columns`, `can` (`open`, `add`, `change`, `remove`), `tools` (`search`, `filter`), `actions`, `as` (`rows`, default, or `board`) | Reads a view of the table; it does not copy the view |
| `record` | `table`, `row` (a row id; left out, the first row of the view), `fields` | One row as a card |
| `form` | `table`, `title`, `intro`, `questions`, `button` | Adds a row; the first question is required |

## 3. The record, in a modal (D45)

- Opens over the page from a list row or a board card. One field per column, with the control of its type: text, choice as pills, person with faces, date, link as a picker with "open this partner".
- Tabs: Details; one tab per table that points here (a partner shows its requests); History (the row's changes, 90 days).
- A linked record opens in the same modal, with Back.
- Buttons: the table's actions that still apply (the first is the primary button), delete as an icon with a question in the footer, Close.
- A reader without the right to change rows sees the same modal with plain values and one line that says why.

## 4. Rights, live changes, export

| Subject | Rule |
| --- | --- |
| Changing rows | `table.rows.write` of the tables contract, section 5. `can` on the list can only take away |
| Sending the form | `form.answer` of the tables contract, section 5: whoever may read the form may add a row with it and gets no right on the table. Corrected after the [five reviews](../notes/2026-12-31-five-reviews.md); the first prototype had tied the form to `table.rows.write` |
| A page made from a table | Offers only what its maker may do on that table |
| A reader who may not open the table | The block shows a locked note, as documents do for a closed source |
| Live | The list follows the table's change stream (contract, section 6.3). A row another person changed is marked for a moment with their face |
| Two people, one field | The second writer is asked, as in the table editor (`cell-changed`) |
| Export (static ZIP), later the snapshot on the web | The rows as they were, with the date. Search, filter, buttons and the form are left out; the form says it works in Atlas |
| Assistants | Everything a person can do here, over MCP, with the person's rights (owner rule of 18 December) |

## 5. A page from a table

"New page" offers: empty, from a template, from a table. From a table, Atlas makes key figures (one per value of the first choice column), a list with up to five columns, and a form, and opens the page on the canvas. An assistant does the same in one call. This is the step that makes it an application builder: a table becomes a working page in one action, and from there it is a page like any other.

## 6. What the prototype shows

| Screen | Added |
| --- | --- |
| Record modal (new) | The modal on the canvas, see section 10 |
| Site in Atlas (new) | Three ways to show a site inside Atlas, see section 11 |
| Canvas | The page picker switches pages. The list, record and form blocks are in the catalog under "Data", marked v1. The list's dialog has five tabs: Data, Columns, Readers can, Tools, Layout. The YAML pane shows the page above |
| Read (new) | The page as a signed-in reader uses it: search, filter, sort, open a record, change fields, run an action, add and delete a row, send the form. "Reading as" switches between a contributor and a reader. "Play a colleague's change" shows a live change |
| Site | "New page", from a table. The tabs follow D38 and D41: "Readers" for Atlas's own view statistics, "On the web" marked v1 |
| On the web | The same page as an export shows it: rows as they were, no tools |

A third script drives the modal designer (section change, field dialog, remove, add, drag, YAML, the live modal after the change) and the three ways of section 11, also without a script error. Checked by a second script in Chrome at 1440 by 900 and 430 wide: 30 steps over these flows; every step changed the tables as expected, the key figures followed, and no script error was logged. The first script (canvas, site, web) still passes. Not checked: Firefox, Safari, touch, a screen reader.

Not in the prototype: dragging a card on the board, the question to the second writer, a locked block for a reader without the right to read, formulas beyond COUNTIF and COUNTIFS, more than three tables.

## 7. Proposed and not decided

1. **Buttons are defined on the table** (`actions`), so the table, every page and assistants share them. A page chooses which to show.
2. **Each change is kept as it is made**, as in the table editor. The modal has no Save button.
3. **Delete from a page** is possible when the list allows it, with a question in the footer and restore from the table for 90 days.
4. **The board** as a second layout of the list.
5. **A "Read" view of a page inside Atlas** with an eye icon on the canvas, and a pencil back.
6. **A record in a modal has no address of its own** in this plan. A link to one record would need one.

## 8. What it builds on

| Item | State on 31 December 2026 |
| --- | --- |
| Row store, table editor, links and colour, workbooks, publishing, live changes, history, formula language (DG-584, DG-585, DG-586, DG-587, DG-588, DG-589, DG-594, DG-596, DG-583) | Done |
| [DG-590](/Roadmap/DG-590-table-forms-and-polls/item.md) forms and polls | Active. The form block on a page should be the same form, placed |
| [DG-593](/Roadmap/DG-593-table-in-other-assets/item.md) tables in documents, stories and charts | Active. Its list in a document and the list block of a page should be one part |
| [DG-648](/Roadmap/DG-648-atlas-sites/item.md) Atlas Sites | The launch comes first; this is v1 (D44) |

## 9. Proposed work packages

Not allocated; the tool gives the numbers when the owner asks for the items. Order as listed.

| | Package | Depends on |
| --- | --- | --- |
| 1 | Contract for data blocks: the four parts, `can`, the one-line list form, refusals, fixtures with a character budget | Sites page contract |
| 2 | Key figures and list that read a table (this is the "table bindings" of the spec) | 1, DG-593 |
| 3 | The record modal, reading: fields by type, linked record, related tables, history | 2 |
| 4 | Changing, adding and deleting rows from a page, with the table's rights and the second-writer question | 3 |
| 5 | The form block, as a placed form | 1, DG-590 |
| 6 | Actions on a table (new in the tables contract), shown in the table editor, on pages and over MCP | 4 |
| 7 | A page from a table, in the interface and over MCP | 2, 5 |
| 8 | Live changes on a page | 2, live documents (DG-660) |
| 9 | Export states of the four parts | 2, 5, static drawing |

## 10. The record modal is designed on the canvas

Owner, 31 December 2026, on the first version of this prototype: "I miss the canvas to design the modal for detail records."

- **One canvas, two things to design.** The record modal is laid out on the same canvas as a page, with the same sections, named layouts (one column, two columns, grid), spacing steps, drag and drop, text in place, a dialog on double-click, undo and the YAML toggle. Its blocks are the table's fields, plus heading and text.
- **The sheet is the modal** at its real width, with its title, tabs and footer drawn as a frame. Tabs for related tables and for history are added by Atlas; the buttons in the footer are the table's actions.
- **A field** shows the control of its column type. Its dialog sets the column, a label of its own, one line of help, and two rules: required, and read-only in this modal.
- **"Add a field"** offers the columns not yet in the modal, and heading and text.
- **Entry:** the list's dialog has a tab "Record" with "Design the modal".
- **The live modal follows the design**: after a change on the canvas, the record a reader opens shows the new order, labels, help and rules.

```yaml
table: ws/tb-requests
record:
  - spacing: compact
    blocks:
      - field: request
  - layout: two columns
    spacing: compact
    blocks:
      - field: status
      - field:
          key: owner
          label: Who has it
          rules: [required]
      - field: due
      - field: partner
  - spacing: compact
    blocks:
      - field: notes
```

Decided (D47): **the design belongs to the table**, so every list on every page, the table's own editor and assistants open the same modal. A design per list, and an override per list, were offered and not chosen.

Not in the prototype: designing the tabs, a different layout for adding a row, fields shown only under a condition.

## 11. A site inside Atlas

Owner, the same day: "if a site is opened within Atlas it is kind of weird that the site has its own icon, menu etc. while Atlas has the same structure. We need a better concept here."

The cause: the site header was drawn as part of the page, inside a shell that already has a mark, navigation and a toolbar. The proposal: **the site's brand, menu and main button are data of the site, and the host draws them.** In an export, and on the web from v1, the host is the page and they are drawn as its header. In Atlas the host is the shell. The prototype shows three ways, switched with "Site in Atlas" in its top bar:

| Way | What a reader sees in Atlas | For | Against |
| --- | --- | --- | --- |
| **One bar** | The tab's toolbar is the site's bar: name, menu to any depth, main button, then Atlas's own icons. The page starts with its content | One structure; nothing is drawn twice; uses the dropdowns Atlas has | A hub looks less like a website of its own inside Atlas |
| **Tree** | The site's pages are a tree in a panel beside the rail, with the folder's other assets; the toolbar is the usual breadcrumb | No new part; any depth is natural | It is the author's view of a folder, not a designed hub; costs width |
| **Full view** | Atlas's shell is gone; the site is drawn with its own header as in the export; a small Atlas control in the corner leads back, to editing and to "reading as" | The site keeps its identity and matches the export | Readers leave Atlas's navigation; two modes to learn |

On the canvas the header is no longer part of the sheet in the first two ways; it is set in the site.

Decided (D48): One bar is how a site opens in Atlas, and the Full view is a command for presenting. The tree is not built.

# Citations

- [Decision record](2026-12-31-sites-decision-record.md), sections 10 and 11; [canvas concept](2026-12-31-canvas-concept.md).
- [Tables contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md), sections 3.1, 3.3, 5, 6.2 and 6.3; [tables plan](/Roadmap/plans/2026-12-18-user-tables-plan.md); table mockups in `Research/RS-45-user-tables/outputs/mockups/` (list in a document, edit in place, what a respondent sees).
- [Pages always on theme](/Research/RS-44-artifact-type-coverage/outputs/2026-12-17-pages-always-on-theme.md).
