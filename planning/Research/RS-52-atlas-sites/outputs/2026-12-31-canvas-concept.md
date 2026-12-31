---
type: "Research Output"
title: "Atlas Sites: canvas concept and prototype"
description: "The page-builder canvas for Atlas Sites as a click-through prototype with three screens (canvas, site, on the web), built on the decision record of 31 December 2026 and on the app's real shell and the neutral pack's tokens. Lists what the prototype shows, which choices in it are proposals the owner has not ruled on, what it leaves out, and how it was checked."
tags: ["research", "output", "RS-52"]
timestamp: "2026-12-31T19:43:09Z"
status: "review"
---

# Atlas Sites: canvas concept and prototype

The canvas spike of decision D33 in the [decision record](2026-12-31-sites-decision-record.md). The prototype is one file, [sites-canvas.html](prototype/sites-canvas.html): open it in a browser at 1280 pixels or wider. It has no dependencies and calls nothing.

The shell (icon rail, tab strip, toolbar with the hatched end, lime primary action) is drawn after the app as it is today, read from walk screenshots of 29 November 2026. Colours, radius and fonts are the neutral pack's token values, copied on 31 December 2026 as an example; in Atlas each is a theme token. The content is invented.

## 1. Three screens

| Screen | What it shows |
| --- | --- |
| **Canvas** | One page on a sheet. Select, drag, add, edit in place, edit in a dialog, set a section's layout and steps, show the YAML, show comments, switch width, light and dark |
| **Site** | The site's own page: pages as a tree of any depth, shared blocks, visitor numbers, and the snapshot with its release check |
| **On the web** | The same page as a visitor gets it: no script, native elements for questions and menus, at desktop and phone width |

## 2. What the canvas does, decision by decision

| Decision | In the prototype |
| --- | --- |
| D7 sections with named layouts | A page is a list of sections. A selected section shows four corner marks and one bar: drag, layout (one column, two columns, grid), spacing, alignment, duplicate, delete |
| D11, D12 steps per section | Spacing (compact, normal, roomy) and alignment (start, centre) sit in the section bar. A dimension line in the section's padding names the step and its size, and follows the change |
| D10 drag and drop | A block is dragged by its handle, within a section and across sections; a section by the handle in its bar. A line with end ticks shows where it lands |
| D13 text in place, the rest in a dialog | Every text on the page is typed where it stands. A double-click, the pencil or Enter opens the block's dialog; it sits beside the block and the page follows as you type. Cancel takes everything back |
| D13 proper controls | The dialog has tabs where a block has more than one subject (hero: Content, Layout, Buttons). Variants are chosen from small drawings. Lists add and remove items |
| D8 every asset a potential block | Chart, diagram view, illustration and whiteboard are shown; a document or story is a card with a lock that says it opens in Atlas. An asset is chosen from a list with kind, folder, owner's face and version |
| D5, D6 shared blocks | The call to action on the page is a shared block: it carries a chip ("Shared, on 9 pages"), its dialog says how far a change reaches, and the bar can detach it |
| Default 6, pins | The chart is pinned at an older version: a chip says so and the dialog offers to update the pin |
| D15 YAML as a toggle | A pane beside the canvas shows the stored page. The lines of the selected block or section are marked. Below it a meter counts characters against a budget and estimates tokens |
| D17 comments on blocks | A toggle shows a mark on each commented block; the mark opens the thread. The block bar starts a new one |
| D16 live editing | Faces of the people and the assistant on the page sit in the toolbar. "Play an assistant edit" has an assistant add a question to the FAQ, with its name on the block while it writes; undo takes it back |
| D19 all 19 kinds | The catalog dialog shows all 19 with a drawn thumbnail each, in groups (content, assets, shared, frame). Frame blocks are shown and not placeable: they are set once in the site |
| D23 any depth | The site's pages are a tree; the menu follows it. On the web the phone menu opens level by level through nested native elements |
| D24 static forms | On the web the FAQ is native `details` elements and the page carries no script |
| D25, D26, D28 address and search | The snapshot row shows an unlisted address on one content host, and a switch for search engines that starts off |
| D27 counting | The visitors tab shows page views per day, per page and by where visitors came from, and says how they are counted |
| D30 human-only | The release check names who confirms, and says an assistant can prepare it and only a person can confirm it |

## 3. Choices in the prototype the owner has not ruled on

Each is a proposal. They are listed so that none slips into the contract unseen.

1. **A short form in the YAML.** A section with the default layout, spacing and alignment and one block is written as the block alone, without a `blocks:` line. It saves three lines per simple section; it also gives one thing two spellings.
2. **A budget shown to people.** The source pane shows the page's characters against a budget (2,400 in the example) and an estimate in tokens. The budget itself is a contract fixture (rule 7 of the page language); whether authors see it is open.
3. **Comments as marks with a thread beside the block**, not the right-hand comments panel documents have. This fits "no side panel" on the canvas and differs from documents.
4. **Adding.** A plus appears on the line between two sections, and "Add a block" at the end of a section; a new block is moved by dragging. There is no plus between two blocks.
5. **The dialog sits beside the block** instead of in the middle of the window, so the block stays visible while it is edited.
6. **The site's page** has four tabs: Pages, Shared blocks, Visitors, On the web. Hiding a page from the menu is a switch on its row.
7. **The dimension line** for the spacing step. It shows the step's name and its size in pixels; the size is information, not a setting.

## 4. Not in the prototype

- The YAML pane is read-only here. In the product it is editable (D15).
- Only the Home page is drawn. The page picker and "New page" do nothing.
- Pricing, comparison, logo strip and quote are drawn and can be added, but have no dialog, or only a small one.
- The site header and footer are not edited here; the canvas says where they are set.
- Dragging pages in the tree, the review of a shared block, and the review of link cards in the release check are shown as controls without behaviour.
- No keyboard path for dragging. Selection, Enter, Delete, Escape and undo work from the keyboard.
- The picture a hero or image block shows is a placeholder drawing.

## 5. After the concept challenge

The owner decided later the same day that the launch is for signed-in readers only (D38 in the decision record). The "On the web" screen, the tab of that name and the release check for a snapshot therefore show v1. At launch the same check guards the two exports (D42), and the visitors tab shows Atlas's own view statistics without the "came from" list (D41). The prototype file was not changed.

The prototype file was extended later that day for records on a page; see the [plan](2026-12-31-records-on-a-page-plan.md), section 6.

## 6. How it was checked

Driven in Chrome 1440 by 900 with a script: select a section and a block, change the spacing step, edit through a dialog and cancel one, type in place, show the YAML and the comment thread, drag a block within its section, drag a section, undo both, add a whiteboard through the catalog and the asset list, switch to phone width and to dark, play the assistant edit, publish a snapshot through the release check, and open the phone menu on the web. Every step changed the model as expected, no script error was logged, and the screenshots of 19 states were read. Not checked: Firefox and Safari, touch, a screen reader.

# Citations

- [Decision record](2026-12-31-sites-decision-record.md), [code, format and static drawing note](../notes/2026-12-31-code-format-and-static-drawing.md).
- The app's look: [design description](../../../../DESIGN.md), the neutral pack's theme in `pack/neutral/theme/`, and walk screenshots in `.local/` (git-ignored, so named as text).
- [DG-648 Atlas Sites](/Roadmap/DG-648-atlas-sites/item.md).
