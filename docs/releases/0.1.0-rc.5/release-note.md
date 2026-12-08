# Atlas 0.1.0-rc.5

## Version and build

- Version: 0.1.0-rc.5 (rc)
- Build: 1.261208.154055
- Commit: f539e646c8a8eca2c88f426f3a18d3cafc3c2000

## Migration

Schema versions 130, 131, 132, 133, 134, 135, 136 and 137 are added. The previous release (0.1.0-rc.4) keeps running against the migrated database.

## Contract changes

- Pack contract: breaking: pack test kit 2.0.0 removes SHIPPED_SLIDE_KINDS, StoryPlaceholderList, StorySlideKind, StoryStarterPicker and storyPlaceholders from the Vite surface story-create-entry; a pack check that imports one must drop it. The wording key erd.createNote is no longer read and is harmless if set. The pack contract stays 2 (contract 2 accepted).
- Hosted API: added: 1.81.0 adds the kinds whiteboard and chart, a chart's render image, charts that belong to a parent (local-copy, move-to-library), document placements and the How to build visit; no path is removed.
- MCP contract: added: 4.57.0 adds the tools whiteboard and chart and their API key groups, which each key must allow, chart placement in documents, stories and whiteboards, and design read and write for design owners. An assistant can no longer approve a design proposal, or publish a folder that creates or changes a story design; a person does this in Atlas.
- Environment keys: none.

## Changes

# Whiteboards and charts

- How to build opens on a new account’s first workspace visit. Browse finished Atlas examples and copy the prompts into a connected AI agent. Open the guide any time from the sidebar above Reviews & Trash.
- The Create window is new: choose what to make and how to start, and see a live picture of the result in its design before you create it.
- Create a whiteboard, blank or from a starter, and edit it in the browser: sticky notes, text, shapes, connectors and named frames, with undo and redo. Changes save by themselves. On a phone, whiteboards are read-only.
- Put charts, diagrams, documents, stories, single scenes and images on a whiteboard. Drag them from the Explorer, choose Add Atlas asset, or paste Atlas links and image files. Each tile shows the latest or the approved version. Readers without access see a placeholder without a name.
- Arrange a whiteboard exactly: objects snap to the grid, to each other and to guides, sizes and positions can be typed, and a selection can be tidied with a preview. Lines are clean or sketched, and solid, dashed or dotted.
- Draw on a whiteboard with a fine pen, marker or highlighter, and erase whole strokes. Turn on Smart assist and rest at the end of a stroke to make it a clean line, arrow or shape; one undo brings your stroke back. A whiteboard takes up to 300 strokes.
- Create a chart from a starter, pasted data, or a CSV or Excel file, then edit it on its own page. Set what each column is used for and calculate new columns. A chart can combine several drawings, key figures and text, and the editor lists what is still missing.
- Edit a chart on the chart itself: click a series, an axis or the headline to change it. Add reference lines, ranges and notes, drag them into place, and set the period shown with the bar under the chart. Notes are for line charts.
- Tell a chart step by step: each step chooses the series, the period, the focus and the notes. Readers click through the steps on the chart’s page and in documents, and a story can have a chart as a scene.
- Place a saved chart in a document, on a story slide or on a whiteboard, or make a chart that belongs to one of them. Such a chart is read, published and trashed together with its parent, and can move to the library later.
- Export a chart as PNG, SVG, PDF, CSV data or one interactive page that works offline. Readers can also see a chart’s numbers as a table.
- AI assistants connected to Atlas can create, edit and manage whiteboards and charts, draw on a whiteboard, mark a chart, and place charts in documents, stories and whiteboards. Allow the new Whiteboards and Charts groups on a personal API key to use them.
- Design owners of a section can edit its themes, story designs and document designs through a connected AI assistant. A person approves the proposal in Atlas; an assistant can no longer approve it.
- Basic document designs can also set the weight and colour of contents rows, draw a light aside with a border, print a fixed line on the cover, and place the cover title.
- Reviews and Trash are one page with two tabs, opened from one entry in the sidebar.
- Existing charts look slightly different: series names in a description take the colour of their series, and line charts now draw grid and axis title settings they ignored before.
- In a document's Web view, every figure, table, diagram and column section now lines up with the text, and body text is a little smaller. Diagrams appear without a grey card; open one to see it large.
- A story’s PDF now draws the charts and diagrams placed on its slides. Before, it showed only their captions.
- Stacked area charts in documents now match their value axis, and area charts set to percent show shares. Existing documents are corrected without an edit.
- Stacked bar charts show their full height instead of being cut off at the top.
- Pictures attached to a document now appear in bands, cover pictures, quotes and image blocks for every reader.
- A design that has been released many times can be proposed and approved again, up to 32 releases in a row.

## Verification limitations

This release candidate is commit f539e646c8a8eca2c88f426f3a18d3cafc3c2000. No single complete run passed without a failure. Each failure was corrected or repeated by name:

- Complete code checks on edc12c91cd: 17,002 of 17,023 tests passed, 3 failed and 18 were skipped. The 3 were outdated tests. They were corrected, and a second run on the release commit covered what had changed and what had failed: 223 of 1,469 test files, 2,570 tests passed, none failed, 1 skipped, with the interface audit and the production build.
- Complete database checks on edc12c91cd: 188 of 189 files passed. `hosted-catalog-routes` failed once when a test person signed in, and passed when run alone on the same code. The cause was not found.
- Complete hosted browser walk on c73abc8cda: 296 of 299 steps passed. The other 3 were corrected in the tests and passed when repeated by name, one on 1c906e9626 and two on the release commit. In one of them the browser had ended a page after 20 reloads in a row; why it did so is not explained.
- Speed on the release commit, one representative whiteboard in the light theme, headless Chromium: opening p95 987.7 ms, frames p95 16.8 ms, feedback p95 34 ms. Opening Atlas at the bare address: p95 774 ms. The machine was slightly busier than the measuring tool's limit for a baseline. A very large whiteboard and the dark theme were not measured.
- Images: all five were built for `linux/amd64` and `linux/arm64`, and the five native image smokes passed. The upgrade check from 0.1.0-rc.4 passed, including that release's own migrate and grants jobs on the migrated database.

Not tested: Safari and Firefox, a real phone, real touch, a real tablet with a pen, screen readers, an assistant's chart picture with a running render service, and whether a person who was given only one document can open its published version.

Limits to know before installing:

- Going back to 0.1.0-rc.4: it runs on the migrated database, but it has no whiteboards, and it knows charts only inside documents, not as assets of their own.
- The operator restore and import tools refuse charts, stories and whiteboards, although the backup file contains them. Recovering those needs a database restore.
- The images of one whiteboard together with its text may take 12 MB. A whiteboard takes 300 strokes, and a stroke 2,000 points.
- A whiteboard cannot yet be placed in a document or a story, presented, or exported as a picture or PDF.
- A story's PDF export is refused if a part placed on a slide changes while the PDF is drawn.
- Notes on a chart work on line charts only. Charts written directly in a document still open in the older chart dialog.

This candidate does not establish complete production readiness. The consuming edition must run its own compatibility and export checks.

## Image digests

- atlas: sha256:834b0d3bff30ef5e8c3d14a03570098f331bd6c562b017689ab9e95b8fbec68c
- atlas-ops: sha256:c1ee00a150f07bee9560acfb215a0ee4bb73096cdbb005f9130984b50e89065c
- atlas-render: sha256:444f4fff9104575df7d5f11358c728e47c764b7360025bc33c3bc6676f89eb61
- atlas-builder: sha256:53aa6f231b636d4fb29b24d1026e5c1567a17078a5458876477e9cf7dddd092a
- atlas-local: sha256:6301fd82c9a653c95694a4bbe679db7fb27566db1f4477efd8089b38c914769e
