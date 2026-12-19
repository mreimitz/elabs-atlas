---
type: "Research Output"
title: "User feedback of 20 November: cause and best solution per item"
description: "The ten items of the first outside review of Atlas (a colleague building a story through Claude Desktop and the Atlas MCP), each with its cause, the options, the recommended solution with acceptance criteria and its roadmap home; what was verified in the hosted app and what was not; a proposed order and the decisions left to the owner."
tags: ["research", "output", "RS-34"]
timestamp: "2026-12-19T16:10:38Z"
status: "review"
---

# User feedback of 20 November: cause and best solution per item

Date: 2026-11-21. Source: the Slack document "Atlas review" (ten notes, eight screenshots) written
by a colleague who built the story "Moving off Informatica PowerCenter - Discovery Story" on the
hosted instance through Claude Desktop and the Atlas MCP. Evidence: the code at commit 382ef9e, the
hosted instance on 2026-11-21 (one MCP call, one walk through a story's Map in the browser), and
public documentation and benchmarks read the same day. Nothing outside this topic folder was
changed; no gate was run. The roadmap items were allocated afterwards (section 6).

## 1. Summary

| # | Feedback | Cause | Recommended solution | Home | Size |
| --- | --- | --- | --- | --- | --- |
| 1 | Import a PDF, convert to Markdown | Not built | Layered: guidance for AI clients now; an optional private convert service for the app, engine chosen by a bake-off | new item | L |
| 2 | Approval prompt shows only a document id | Read and write tools take an id and nothing readable | Optional `title` argument that the server checks against the document | DG-343 | S |
| 3 | Story tools appear only after restarting Claude Desktop | New keys list `core` only; clients do not refresh a changed tool list | A `story` facade in `core`; group choice and a connection snippet when a key is created | DG-343 | M |
| 4 | "The render service is unavailable" | The Azure deployment has no render service | Deploy it (after the render-grant review); answer an unconfigured deployment as not retryable | DG-226 | M |
| 5 | "Reconnecting..." stays until Next Scene | The audience drops the frame that should clear it | The audience restores "connected" on any answer and probes before it shows the label | small fix | S |
| 6 | Notes field resets its size; right panel has a fixed width | Ten-row text area, remounted per slide; no sash on the panel | Field fills the panel; a sash on the panel's edge; notes strip under the stage later | DG-365 | S |
| 7 | Arrow keys or wheel to change scene in Edit Slides | Only the Previous and Next buttons exist | PageUp and PageDown always, arrows when nothing is selected, wheel as decided in D6 | DG-365 | S |
| 8 | A DRAFT label on every scene | Not built | A status stamp drawn by the design: automatic on exports of an unpublished version, optional when presenting | new item | M |
| 9 | Inspect button does not work | Not reproduced | Ask for the steps; make the button always answer; cover the excerpt card in the walk | RS-32 rework | S |
| 10 | Compare does not show the two scenes | Item 4: without pictures the tiles fall back to sketch cards | Fixed by item 4; then a lightbox with a before and after switch | DG-226, then new | S |

Two findings carry most of the weight. The hosted deployment has never had a render service, which
explains items 4 and 10 and blocks the PDF the reviewer wants in item 8. Item 5 is a defect with a
known cause and a small fix.

## 2. What was verified, and how

- **Hosted, live.** `story_render` on the story "Own the asset, rent the model" answered 503
  `render-unavailable` on 2026-11-21, the same answer the reviewer's screenshots show twice.
- **Hosted, live.** In that story's Edit, Map view at 1284 px, Inspect opened the Story panel for
  all 25 cards (slides, images, diagrams, a web demo, an illustration), each time from a closed
  panel. The story holds no document excerpt card, the kind in the reviewer's screenshot.
- **Code only.** Items 2, 3, 5, 6, 7 and 10: the cause is read from the code and matches the
  reviewer's description; none was reproduced in a browser.
- **Not verified.** Whether a render service was ever configured by hand outside `infra/azure`
  (the live answer says it is not there now); the browser conditions that start item 5; the
  converters of item 1 on Atlas's own documents.

## 3. The items

### 3.1 Import a PDF and convert it to Markdown

**Today.** Atlas has no import. The reviewer notes that Claude can already do it: convert on the
client, then `document_create`.

**What the converters can do.** PDF is the hard format: it stores glyph positions, not headings.
The published numbers (0 to 1, higher is better; speed in seconds per page):

| Engine | Overall | Reading order | Tables | Headings | Speed | Licence | Runs as |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OpenDataLoader, hybrid | 0.907 | 0.934 | 0.928 | 0.821 | 0.463 | Apache-2.0 | JVM plus a Docling backend |
| Docling | 0.882 | 0.898 | 0.887 | 0.824 | 0.762 | MIT | Python, layout and table models |
| Marker | 0.861 | 0.890 | 0.808 | 0.796 | 53.9 | GPL-3.0 | Python, models |
| OpenDataLoader | 0.831 | 0.902 | 0.489 | 0.739 | 0.015 | Apache-2.0 | JVM, rule based |
| MinerU | 0.831 | 0.857 | 0.873 | 0.743 | 5.96 | AGPL-3.0 | Python, models |
| PyMuPDF4LLM | 0.732 | 0.885 | 0.401 | 0.412 | 0.091 | AGPL-3.0 | Python |
| MarkItDown | 0.589 | 0.844 | 0.273 | 0.000 | 0.114 | MIT | Python |

The table is the OpenDataLoader project's own benchmark, so its ranking of OpenDataLoader needs an
independent check. The MarkItDown result does not depend on it: an independent academic benchmark
(READoc) also scores MarkItDown's heading structure near zero, where Marker and Docling score far
higher.

**MarkItDown, specifically.** It is the right tool for Word, PowerPoint, Excel and HTML, where the
source file carries the structure and MarkItDown keeps it. For PDF it returns clean text in reading
order with no heading levels and mostly broken tables. As the only engine of a PDF import it would
produce a flat document that the author has to restructure by hand. It works on the client route
only because the assistant repairs the structure afterwards.

**Constraints from Atlas.** The code is Apache-2.0, so GPL and AGPL engines are out. Atlas calls no
model and stores no model key; local layout models do not break that rule, but they add 4 to 9 GB
of image and at least 4 GB of memory per worker. Imports must work for one deployment per company
on small footprints (local Docker), so the converter has to be optional, as the render service is.

**Options.**

- A. **Client route only.** Guidance tells an AI client how to convert and create. No server work;
  nothing for a person without an assistant.
- B. **MarkItDown in a sidecar.** Small and permissive; good Office import; PDF import flat.
- C. **Docling (stock `docling-serve` image) as the sidecar.** Best structure and tables, also
  Office formats and scans; heavy, slow to start from zero.
- D. **OpenDataLoader for PDF plus MarkItDown for Office in one light sidecar,** with a Docling
  backed image as a drop-in for deployments that need tables and scans.

**Recommendation: A now, then D, with the default engine confirmed by a bake-off.**

1. Now: the served guidance (the document drafting guide and the authoring skills) gains an
   "import a file" recipe: MarkItDown for Office files, a layout-aware converter for PDF, repair
   the heading tree, attach pictures (DG-313), `document_create`. This is what the reviewer did.
2. A private **convert service**, built on the render service's pattern: its own container, no
   public ingress, a bearer token, both variables or neither, and every import feature answering
   503 `convert-unavailable` without it while web readiness never depends on it. The web server
   sends a file and gets Markdown, pictures and a report back. Atlas owns the protocol, so the
   engine behind it can change per deployment.
3. Before the default engine is fixed: run MarkItDown, OpenDataLoader and Docling over ten PDFs of
   the kinds Atlas will meet (a vendor whitepaper, a solution design with tables, a slide deck
   saved as PDF, a scanned page) and score heading tree, tables and reading order by hand.
4. What Atlas adds after any engine is where most of the value is: heading ids as every save
   assigns them (DG-317), pictures as the document's media, page furniture removed, a front matter
   line naming the source file, its hash, the engine and its version, and an import report (pages,
   tables, figures, pages the engine was unsure about). The result is a Personal draft, never a
   publication.
5. In the app: "Import a file" in the New asset dialog and a file dropped on a folder; the report
   shown once on the new draft.

**Acceptance criteria.**

- A text PDF of 20 pages becomes a draft whose heading tree matches the PDF's table of contents at
  the top two levels, with every table present as a Markdown table or named in the report.
- Without the service the import entry is shown as unavailable with one sentence, and nothing else
  in the app changes.
- No file leaves the deployment.
- The MCP disposition is named at intake (DG-330): an upload by bytes or address following DG-313,
  in the item or as a named follow-up.

**Not verified.** No converter was run for this paper. The licence of OpenDataLoader should be
re-read at adoption: one package index lists an older licence for it.

### 3.2 The approval prompt shows only a document id

**Cause.** Claude's approval card shows a tool's title and its inputs. `document_read`,
`story_render` and the other tools that act on one document take `documentId` and nothing a person
can read. `story_create` shows a title in the same screenshots only because the title is an input.

**Options.**

- A. Accept a path instead of an id. Paths are ambiguous and move; ids are the contract.
- B. An optional `title` input on every tool that acts on one document, described as "the
  document's title, shown to the person who approves this call".
- C. Change nothing and rely on the result. The person approves before the result exists.

**Recommendation: B, with a server check.** A label the model writes freely could show an innocent
title on a call that touches another document. So when `title` is sent, the server compares it
with the document's current title (case and surrounding space ignored) and refuses a mismatch with
`invalid-request` before any effect. The label then cannot lie: what the person approved is what
is touched. The served guide tells clients to send it; a client that omits it behaves as today.

**Acceptance criteria.** Every tool with a `documentId` input accepts `title`; a matching title
changes nothing in the answer; a mismatch writes and reads nothing; the contract version is bumped
and the tool table in `docs/managed-mcp.md` carries the argument. Check in Claude Desktop: the
approval card reads "Document id" and "Title".

### 3.3 Story tools appear only after restarting Claude Desktop

**Cause.** A new API key lists the `core` group only. `tools_enable` stores `stories` on the key,
but the endpoint declares `tools.listChanged: false` and its answer tells the client to reconnect.
Claude Desktop only re-reads the list on restart.

**Would announcing the change help?** Not reliably. Public issue reports through 2026 describe
Claude Desktop ignoring `notifications/tools/list_changed`, and Claude Code honouring it only in
part. A design that depends on the client refreshing its list fails on the client the reviewer
used. That leaves two designs that work everywhere: list what is needed from the start, or reach
it through a tool that is already listed.

**Options.**

- A. Move the six story tools into `core`. Simple; every connection pays for six more schemas.
- B. One `story` facade in `core` with a `verb` (contract, read, create, write, validate, render),
  as `find` already works. One schema; the six tools stay in the `stories` group for existing
  keys. This follows the owner decision of 2026-11-08 ("new entries as facades").
- C. Keep the groups and fix the first connection: the key dialog asks what the assistant will
  work on and prints the connection snippet with the matching `Atlas-Tool-Groups` header.

**Recommendation: B and C together.** B removes the reconnect from the story flow for every
client. C makes the remaining groups a choice at the moment a key is created, and it is the
get-started content the Settings page lacks today. DG-343 already holds the matching milestone
("Core finishes the flow").

**Acceptance criteria.** A fresh key in a fresh Claude Desktop connection creates, validates and
renders a story without `tools_enable` and without a restart. `tools/list` size for `core` is
recorded before and after. The key dialog offers the groups and shows a snippet for Claude
Desktop and Claude Code.

**Not verified.** The client behaviour comes from public issue reports, not from a test here.

### 3.4 "The render service is unavailable"

**Cause.** The render service exists in the repository (`render-service/`, built with
`pnpm image:render`) but the hosted deployment does not run it. `infra/azure` has no module for
it, the release task builds only the `atlas` and `atlas-ops` images, no variable sets
`ATLAS_RENDER_SERVICE_URL`, and `docs/deploy-to-azure.md` does not mention it. DG-226 is still
active and its owner decision of 2026-11-06 says the render grant "needs a security review before
it ships". The live call on 2026-11-21 confirms the answer.

**What it costs today.** An AI client never sees its slides (the reviewer's first story came out
with overlaps and was repaired blind). The measured rules L-201 to L-203 never run. Compare and
history show sketch cards instead of pictures (item 10). The story PDF cannot be made.

**A second, smaller defect.** An unconfigured deployment answers `retryable: true`
(`server/managed/composition.mjs`, `server/managed/mcp/story-tools.mjs`), the same answer as a
busy service. Claude retried, got the same answer and gave up. The two cases need two answers.

**Recommendation.**

1. Run the security review of the render grant that DG-226 asks for. It is the open gate.
2. Add the service to the deployment: a third image in the release task; a module beside
   `app.bicep` for a container app with internal ingress only and one replica kept warm; the token
   as a Key Vault secret; `ATLAS_RENDER_SERVICE_URL` and the token on the web app;
   `ATLAS_RENDER_ALLOWED_ORIGINS` on the service; a section in `docs/deploy-to-azure.md`.
3. Tell the truth when it is absent: without a configured service answer `render-unavailable`
   with `retryable: false` and the message "This deployment has no render service", and keep
   `retryable: true` for a busy or unreachable one. Show the state to administrators.
4. In the story guide: when render is unavailable, a client relies on `story_validate` (the text
   budget L-004 is checked without a renderer) and tells the person the slides were not seen.

**Acceptance criteria.** On hosted, `story_render` of a five-slide story answers pictures and
measured diagnostics within the call budget. A deployment without the service answers
`retryable: false` and a client does not retry. Compare and history show pictures.

### 3.5 "Reconnecting..." stays on the audience window

**Cause** (`src/story-player/present/channel.ts`). The audience shows the label after 1.5 s
without a message from the presenter, whose only regular message is a ping every 500 ms from a
timer. Two things follow:

- A browser slows timers in a page it considers hidden: to once per second at first, and for
  chained timers to once per minute later. A control window covered by a fullscreen audience
  window on the same screen is the likely case. The pings then stop arriving in time.
- The recovery is broken. While it shows the label the audience sends `hello` every 300 ms, and
  the presenter answers each one with the current frame. But the audience drops a frame whose
  sequence number is not newer than the last one before it reaches the line that restores
  "connected". A ping does not restore it either. Only a new frame does, which is the reviewer's
  "need to click Next Scene".

**Options.**

- A. Raise the 1.5 s limit. Does not survive once-per-minute timers.
- B. Run the presenter's ping from a worker or hold a Web Lock. Works, adds machinery.
- C. Let the visible window do the asking. The presenter answers `hello` from a message handler,
  which is not a timer. So the audience, whose timers run at full speed, can prove the presenter
  is alive on its own.

**Recommendation: C.**

1. In the audience, a repeated frame from the current presenter counts as heard and restores
   "connected" (the frame itself is still not applied twice). A ping restores it too when a frame
   is held.
2. On silence the audience first probes with `hello` and shows the label only when no answer
   arrives within a second limit. A slow presenter never shows a label; a closed or crashed one
   shows it after about 3 s.
3. The mirror case: while the audience is connected it sends a light heartbeat, so a presenter
   whose own timer is slow does not flash "No audience window" when it comes back.

**Acceptance criteria.** A channel test with a fake clock: the presenter's timer stopped for 90 s
while its message handler still answers; the audience never leaves "connected". A second test:
the presenter gone; the label appears within 3.5 s and clears on the first answer. Each new test
fails without the change (fail-without-fix proof). One browser run with the control window
covered for two minutes.

**Not verified.** That a covered control window is what the reviewer had; whether a browser can
also freeze the hidden control page outright, in which case option B's lock is the addition.

### 3.6 Speaker notes field and the right panel

**Cause.** The notes field is a text area of ten rows (`src/story-editor/story-panel.tsx`). The
panel body is keyed by the slide, so a size the person drags is lost on the next scene. The panel
itself is the published inspector panel with a fixed width; only the left sidebar has a sash
(`src/shell/sidebar-sash.tsx`).

**Recommendation.**

- Now: on the Notes tab the field fills the panel's height (no manual resize needed), and the
  panel gets the sidebar's sash on its left edge, with the same keyboard behaviour, a minimum of
  the current width and a maximum of half the window. The width is kept per person in the browser.
- With DG-365: notes move under the stage as a strip that can be collapsed and resized, as slide
  editors place them. A presenter's notes are then visible while editing any tab of the panel.

**Acceptance criteria.** Changing scene with the Notes tab open keeps the field's size and the
panel's width; the sash moves the edge by pointer and by arrow keys; a reload keeps the width.

### 3.7 Keys and wheel to change scene in Edit Slides

**Cause.** The Slides pane has Previous and Next buttons and no shortcut
(`src/story-editor/slides-pane.tsx`). Arrow keys are taken by a selected box, which they nudge
(`rect-layer.tsx`).

**Recommendation.**

- PageDown and PageUp change scene always, also while a box is selected. Home and End go to the
  first and last slide.
- Arrow Right and Down, Left and Up change scene when nothing is selected and the focus is not in
  a text field; with a selection they keep nudging. Escape clears the selection, so Escape then
  an arrow always works. This is how PowerPoint and Google Slides divide the keys.
- Wheel: over the filmstrip DG-365 adds, the wheel scrolls the filmstrip. Over the stage it is a
  decision (D6): PowerPoint changes slide on the wheel; a trackpad makes that easy to trigger by
  accident. If accepted: one scene per gesture, only with nothing selected, Ctrl or Cmd plus wheel
  stays zoom.

**Acceptance criteria.** A browser test walks a five-slide story forward and back by PageDown,
PageUp and arrows; with a box selected an arrow moves the box and PageDown changes scene; typing
in a slot never changes scene.

### 3.8 A DRAFT label on every scene

**Use case.** Share a story as PDF with colleagues who should see it is not final.

**What Atlas already knows.** Whether the version being drawn is the current publication or an
unpublished head. The export route already tells the two apart. So the label does not have to be
authored in most cases.

**Options.**

- A. A text box the author adds to every slide. No work in Atlas, and it will be forgotten on
  slide 9 and left in on the final.
- B. A front matter key alone (`stamp: Draft`). Explicit, but again the author's job to remove.
- C. A status stamp the design draws in its fixed chrome, set by state: on by default when an
  unpublished version is exported, off for a publication, with a switch in the export dialog; a
  front matter `stamp` only for other words ("Confidential", "Internal").

**Recommendation: C.** The stamp's look (corner tag, or a diagonal mark at low opacity for the
PDF) belongs to the story design, so it follows the theme and cannot cover a content region. When
presenting, it is shown only if the front matter asks for it; an audience should not read "Draft"
because the author forgot to publish.

**Acceptance criteria.** The PDF of an unpublished head carries the stamp on every page and the
PDF of the publication carries none, from the same source; the stamp is outside every content
region of every layout of the default design (a measured rule, as L-202 checks chrome); the export
record names whether the stamp was drawn. The PDF itself needs item 4.

### 3.9 The Inspect button

**Not reproduced.** On hosted, Inspect opened the Story panel for all 25 cards of a story at
1284 px. In the code it selects the card and opens the panel's Stop tab. Three things can make it
look dead:

- The panel is already open on that card. Nothing visible changes.
- The card kind in the screenshot, a document excerpt, was not in the tested story.
- The name and the icon. "Inspect" with a scan frame reads as "show me this content larger". The
  button opens a properties panel. A person who expects a preview of the excerpt sees no preview.

**Recommendation.** Ask the reviewer for the steps (which view, was the panel open, what was
expected). Independently: make the button always answer (focus moves to the panel's heading, and
an open panel pulses once); name it "Details" with the panel icon; give a card with a linked asset
a separate way to open that asset; add a document excerpt card to the story walk so this kind is
covered by a browser test.

**Acceptance criteria.** With the panel open on a card, pressing its button moves focus into the
panel. The walk presses the button on a document excerpt card and reads the panel's heading.

### 3.10 Compare versions does not show the two scenes

**Cause.** The compare view is built to show each version's scenes as pictures from the thumbnail
service, which is the render service. When there is no picture it falls back to the studio's
sketch card (`src/history/story-scene-tiles.tsx`), and that is what the screenshot shows: a title
and a rule, side by side, for every scene. Item 4 is the fix.

**Beyond the fix.** The reviewer asks for two thumbnails that enlarge. With pictures in place:

- A click on a pair opens a lightbox with both versions at full size and a switch (side by side,
  or one over the other with a slider), stepped with J and K as the list is.
- Later, with element identity (DG-366): the changed elements outlined in the picture, so a
  one-word edit on a dense slide can be found.

**Acceptance criteria.** On hosted, a changed scene shows two pictures; the lightbox opens from
the keyboard and the pointer; a restricted scene shows the server's placeholder in both sizes.

**Not verified.** The view was not opened on hosted; the cause is the documented fallback plus
the live answer of item 4.

## 4. Proposed order

1. **Small code changes, no decision needed:** item 5 (reconnect), item 4 point 3 (honest
   `retryable`), item 7 keys, item 6 field height and panel sash.
2. **Owner and deployment:** item 4 points 1 and 2. This also repairs item 10 and unblocks the
   PDF of item 8.
3. **One MCP round under DG-343:** items 3 and 2, with one contract bump.
4. **Features, each its own item:** item 8 (stamp), item 10 (lightbox), item 1 (bake-off, then
   the convert service).
5. **Item 9:** the question to the reviewer goes out now; the relabel rides with the stories rework (RS-32).

## 5. Decisions for the owner

- **D1.** Run the render-grant security review and deploy the render service now.
- **D2.** PDF import as layered above: guidance now, a convert service later, the default engine
  decided by the bake-off rather than fixed on MarkItDown. Also: keep the original file with the
  imported document, or discard it after conversion.
- **D3.** A `story` facade in `core` (recommended) or the six story tools moved into `core`.
- **D4.** The `title` argument refused on mismatch (recommended) or accepted as a plain label.
- **D5.** The draft stamp on by default for exports of unpublished versions.
- **D6.** The wheel over the stage changes scene, as PowerPoint does, or does nothing.
- **D7.** "Inspect" renamed to "Details".

## 6. Roadmap items allocated (2026-11-21)

The owner asked for the items after reading this paper; decisions D1 to D7 stay open and each item
names the milestone its decision gates.

| Item of this paper | Roadmap item |
| --- | --- |
| 5 | [DG-380](../../../Roadmap/completed/DG-380-audience-connection-probe/item.md) |
| 6 and 7 | [DG-381](../../../Roadmap/completed/DG-381-edit-slides-keys-notes-panel/item.md) |
| 4 (and the pictures of 10) | [DG-382](../../../Roadmap/completed/DG-382-render-service-in-deployment/item.md) |
| 2 and 3 | [DG-383](../../../Roadmap/completed/DG-383-mcp-story-in-core-readable-approvals/item.md) |
| 1, guidance | [DG-384](../../../Roadmap/completed/DG-384-import-recipe-for-ai-clients/item.md) |
| 9 | [DG-385](../../../Roadmap/completed/DG-385-story-map-card-details-button/item.md) |
| 8 | [DG-386](../../../Roadmap/completed/DG-386-story-status-stamp/item.md) |
| 10, full size | [DG-387](../../../Roadmap/completed/DG-387-compare-scenes-full-size/item.md) |
| 1, in the app | [DG-388](../../../Roadmap/completed/DG-388-file-import-convert-service/item.md) |

# Citations

- Slack document "Atlas review" (the organization's Slack workspace), ten notes and eight screenshots, read
  2026-11-21. The screenshots show Claude Desktop's approval card for "Document read" with a
  document id, the note that story tools appear after a reconnect, two failed `story_render`
  calls with `render-unavailable`, the "Reconnecting..." label, the Notes tab, an Inspect button
  on a document excerpt card, and the Compare versions dialog.
- Hosted Atlas, 2026-11-21: `story_render` on "Own the asset, rent the model" answered
  `render-unavailable`; Edit, Map view at 1284 by 1029, Inspect pressed on 25 cards.
- Code at commit 382ef9e: `src/story-player/present/channel.ts`, `audience-window.tsx`;
  `server/managed/mcp/groups.mjs`, `protocol.mjs` (`listChanged: false`), `story-tools.mjs`,
  `document-tools.mjs`; `server/managed/composition.mjs`, `config.mjs`,
  `render-service-client.mjs`; `render-service/start.mjs`; `infra/azure/main.bicep`,
  `infra/azure/release-task.yaml`; `docs/deploy-to-azure.md`, `docs/managed-mcp.md`,
  `docs/managed-policy.md`; `src/story-editor/story-panel.tsx`, `slides-pane.tsx`,
  `rect-layer.tsx`, `slot-budget.ts`; `src/shell/sidebar-sash.tsx`;
  `src/story-studio/studio-map.tsx`, `story-studio.tsx`; `src/history/story-scene-tiles.tsx`,
  `src/history/compare/visual-tab.tsx`; `LICENSE`.
- Roadmap: [DG-226](../../../Roadmap/completed/DG-226-export-and-visual-gate/item.md) (owner decision
  2026-11-06), [DG-343](../../../Roadmap/completed/DG-343-mcp-first-class-client/item.md),
  [DG-365](../../../Roadmap/completed/DG-365-slide-editor-shell/item.md),
  [DG-366](../../../Roadmap/completed/DG-366-element-identity/item.md),
  [DG-313](../../../Roadmap/completed/DG-313-mcp-picture-upload/item.md).
- OpenDataLoader project, "opendataloader-bench" (GitHub), results table read 2026-11-21: the
  scores, speeds and licences in section 3.1. Published by the vendor of one of the engines.
- "READoc: A Unified Benchmark for Realistic Document Structured Extraction" (arXiv 2409.05137),
  read 2026-11-21: MarkItDown's heading scores against Marker's and Docling's.
- Microsoft MarkItDown, README and PDF format notes, read 2026-11-21 (PDF text through
  pdfminer and pdfplumber, no OCR); Docling technical report (arXiv 2408.09869) and the
  `docling-serve` package page (image sizes, licence), read 2026-11-21; OpenDataLoader PDF README
  and the `@opendataloader/pdf` package page (Java 11, a JVM per call, hybrid mode), read
  2026-11-21.
- Chrome for Developers, "Background tabs in Chrome 57" and "Heavy throttling of chained JS
  timers beginning in Chrome 88", read 2026-11-21: timers in hidden pages at most once per second
  and, for chained timers, once per minute.
- Public issue reports on Claude Desktop and Claude Code and
  `notifications/tools/list_changed` (anthropics/claude-code issues 38324, 39901, 50339 and
  related), read 2026-11-21.
