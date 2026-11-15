---
type: "Research Note"
title: "Reference study — browser slide editors and Markdown round-tripping"
description: "PPTist, tldraw, Excalidraw, Polotno, OnlyOffice/Collabora, React drag/resize/snap libraries, per-slot ProseMirror, Slidev source write-back, GitLab/MDXEditor round-trip failures, thumbnails, lock tiers."
tags: ["research", "RS-18", "reference-study"]
timestamp: "2026-10-24T19:00:00Z"
status: "final"
---

# Browser-based slide / visual editors: architectures, libraries and UX patterns (as of 2026-10)

Scope note: survey of open-source and notable closed browser slide/design editors, React drag/resize/snap libraries, per-region rich-text editing, bidirectional Markdown sync, thumbnail generation, and snap/lock UX, aimed at a React editor whose single source of truth is a Markdown file. Licence and maintenance facts below were checked against primary sources (npm registry metadata fetched 2026-10-24, repo LICENSE files, vendor docs). Where a vendor's internals are undocumented (Pitch, Gamma, Google Slides, Canva, Figma Slides) that is stated as a gap rather than guessed.

## KQ1. How do existing editors (PPTist, Polotno, tldraw, Excalidraw, Penpot, OnlyOffice/Collabora, Slides.com, Pitch, Gamma, Canva, Figma Slides) model elements, selection, transforms, snapping, z-order, grouping and undo?

### Takeaway
The open-source editors converge on one model: a flat array of JSON element records per page with `left/top/width/height/rotate` in a fixed logical coordinate space, a selection = list of element ids, snapping computed from other elements' edges/centres with a ~5–8 px threshold, grouping via a `groupId`/`groupIds` field rather than a nested tree, and undo via either whole-document snapshots (PPTist) or transaction marks (tldraw/ProseMirror). PPTist (Vue, AGPL-3.0) is the closest open reference for a slide editor and, notably, already embeds ProseMirror per text element and html-to-image; tldraw and Excalidraw are the best-documented references for snapping and ordering.

### Cited Findings

**PPTist (Vue 3 + TypeScript, AGPL-3.0)**
- Stack: Vue 3 + TypeScript "without UI component libraries"; licence AGPL-3.0 with paid commercial licensing available from the author; an older Apache-2.0 version is no longer maintained — [PPTist README](https://cdn.jsdelivr.net/gh/pipipi-pikachu/pptist@master/README.md)
- Element types: text, image, shape, line, charts (bar/column/line/area/scatter/pie/donut/radar), table, video, audio, LaTeX; features list "magnetic alignment of elements" for move and scale, alignment to canvas or other elements, even distribution, gridlines, rulers, grouping, marquee multi-select, layer ordering, and "History (undo, redo)"; PPTX import ~85 %+ fidelity, export ~95 %+ — [PPTist README](https://cdn.jsdelivr.net/gh/pipipi-pikachu/pptist@master/README.md)
- Coordinate system: logical canvas 1000 × 562.5 px, origin top-left; every element has `id, left, top, width, height`; text elements add `rotate, opacity, lock, groupId, link, outline, fill, shadow`; the scale factor is actual viewport width / 1000, and "thumbnails and the presentation view are described as the same concept at different actual sizes" — [PPTist doc/Canvas.md](https://github.com/pipipi-pikachu/PPTist/blob/master/doc/Canvas.md); same rules restated for AI generation in [AI_PPT_SCHEMA.md](https://raw.githubusercontent.com/pipipi-pikachu/PPTist/master/doc/AI_PPT_SCHEMA.md) ("logical width fixed at 1000, height 562.5, rotation centre is the element centre")
- Text editing engine: package.json lists `prosemirror-commands, -dropcursor, -gapcursor, -history, -inputrules, -keymap, -model, -schema-basic, -schema-list, -state, -view` plus `html-to-image`, `vuedraggable`, `pinia`, `dexie`, `pptxgenjs`, `pptxtojson`, `echarts` — [PPTist package.json](https://raw.githubusercontent.com/pipipi-pikachu/PPTist/master/package.json)
- Per-element ProseMirror: `ProsemirrorEditor.vue` creates one `EditorView` per text element being edited and emits `editorView.dom.innerHTML` (debounced) as the element's `content` string; it compares old/new HTML (stripping `style=""`) to avoid no-op updates — [ProsemirrorEditor.vue](https://raw.githubusercontent.com/pipipi-pikachu/PPTist/master/src/views/components/element/ProsemirrorEditor.vue)
- Snapping algorithm (`useDragElement.ts`): `sorptionRange = 5` logical px; for every other element on the page it collects top/bottom/horizontal-centre and left/right/vertical-centre lines (rotated elements and lines get their rotated bounding range via `getRectRotatedRange`), adds the canvas edge and centre lines, de-duplicates with `uniqAlignLines`, then during drag compares target min/max/centre against each line and, if within range and not already "adsorbed" on that axis, snaps and pushes an `AlignmentLineProps {type, axis, length}` entry for rendering; drags shorter than the range are treated as mis-operations (click, not drag) — [useDragElement.ts](https://raw.githubusercontent.com/pipipi-pikachu/PPTist/master/src/views/Editor/Canvas/hooks/useDragElement.ts)
- Undo/redo: a Pinia `snapshot` store writes full deep-copied `slides` JSON snapshots into IndexedDB via Dexie (`db.snapshots.add`), keeps a `snapshotCursor` and a hard `snapshotLengthLimit = 20`, truncates the redo tail on new edits, and stores the slide `index` with each snapshot so undo restores page focus (issue #27) — [snapshot.ts](https://raw.githubusercontent.com/pipipi-pikachu/PPTist/master/src/store/snapshot.ts)
- Slide sorter: `vuedraggable` list with `animation=200`, autoscroll, section headers, keyboard/multi-select; thumbnails are `<ThumbnailSlide :size="120" :visible="index < slidesLoadLimit">` — [Thumbnails/index.vue](https://raw.githubusercontent.com/pipipi-pikachu/PPTist/master/src/views/Editor/Thumbnails/index.vue)

**tldraw (React SDK, custom licence with watermark)**
- Model: shapes are records in `editor.store` alongside pages, bindings, assets and editor state; all records are JSON-serialisable; selection is a list of ids driving transform handles/copy/delete; undo uses `editor.markHistoryStoppingPoint('label')` and `editor.run(fn, { history: 'ignore' })`; locked shapes can be bypassed with `ignoreShapeLock: true` — [tldraw Editor docs](https://tldraw.dev/sdk-features/editor)
- Snapping: two systems, bounds snapping (edges, centres, corners, plus gap snapping: "gap centre" and "gap duplication", measured per axis only between shapes overlapping on the perpendicular axis) and handle snapping; off by default, enabled while holding Ctrl/Cmd, or always-on in "snap mode" where Ctrl disables it; threshold `editor.options.snapThreshold` = 8 screen px regardless of zoom; `SnapManager.getIndicators()` returns point and gap indicators which the UI draws as SVG overlays, merging collinear points into one line; per-shape customisation via `getBoundsSnapGeometry`, `canSnap()`, `getHandleSnapGeometry` — [tldraw Snapping docs](https://tldraw.dev/sdk-features/snapping)
- Licence: watermark must remain and licence-key validation must not be interfered with; removing the watermark requires a Business License; commercial use and bundling are allowed but the SDK cannot be redistributed as a standalone product — [tldraw licence](https://tldraw.dev/legal/tldraw-license); npm `tldraw` 5.5.2 published 2026-10-02, licence field "SEE LICENSE IN LICENSE.md" — [npm registry](https://registry.npmjs.org/tldraw)

**Excalidraw (React, MIT)**
- Element record fields include `opacity, angle (radians), version, versionNonce, index: FractionalIndex | null, isDeleted, groupIds (ordered deepest→shallowest), frameId, boundElements, link, locked`; the `index` is "a string in a fractional form defined by rocicorp/fractional-indexing … used for ordering in multiplayer scenarios, such as during reconciliation or undo / redo. Always kept in sync with the array order by `syncMovedIndices` and `syncInvalidIndices`" — [packages/element/src/types.ts](https://raw.githubusercontent.com/excalidraw/excalidraw/master/packages/element/src/types.ts)
- Frames: each frame's children must precede the frame in the elements array or rendering/clipping may be wrong; the renderer relies on this ordering for optimisation — [dev-docs frames.mdx](https://github.com/excalidraw/excalidraw/blob/master/dev-docs/docs/codebase/frames.mdx)
- Licence MIT — [LICENSE](https://raw.githubusercontent.com/excalidraw/excalidraw/master/LICENSE); npm `@excalidraw/excalidraw` 0.18.1 published 2026-04-20 — [npm registry](https://registry.npmjs.org/@excalidraw/excalidraw)

**Polotno SDK (React + Konva, commercial)**
- "Built on Konva.js, by the same author"; React-first composable components (`PolotnoContainer, SidePanel, Workspace, Toolbar`); "one open JSON schema" shared by editor, API and renderer; the programmatic API exposes "the same store object that the editor uses"; licensing is one commercial licence quoted on scope/volume ("low hundreds to 20-30k+"), 30-day trial key on dev server, production use requires a paid licence, optional source-code licence; exports JSON/PNG/JPEG/PDF/PPTX/GIF/MP4/HTML/SVG — [Polotno info page](https://polotno.com/ai-info-page); npm `polotno` 4.18.0 published 2026-10-22, licence "SEE LICENSE IN LICENSE.md" — [npm registry](https://registry.npmjs.org/polotno)

**Office-suite editors**
- ONLYOFFICE DocumentServer: AGPL-3.0 — [LICENSE](https://raw.githubusercontent.com/ONLYOFFICE/DocumentServer/master/LICENSE)
- Collabora Online: MPL-2.0 — [COPYING](https://raw.githubusercontent.com/CollaboraOnline/online/master/COPYING)
- Penpot: MPL-2.0 — [LICENSE](https://raw.githubusercontent.com/penpot/penpot/develop/LICENSE)
- reveal.js (engine behind Slides.com): MIT — [LICENSE](https://raw.githubusercontent.com/hakimel/reveal.js/master/LICENSE)

**Closed editors**
- Gamma: described by its founder as a "ProseMirror/Tiptap-based editor" built over about a year, launched from private beta 2022-08-17; the thread gives no architectural detail — [ProseMirror forum showcase](https://discuss.prosemirror.net/t/showcase-gamma-a-presentation-editor-built-in-prosemirror/4834)
- Canva lock model: full "Lock" fixes position, style and content; "Lock position only" fixes position and style but keeps content (text/photo in frame) editable; whole pages can be locked; locked elements show a lock icon in the floating toolbar; duplicating a page keeps lock states; in Brand Templates the recommended pattern is position-lock text boxes/frames and fully lock logos/backgrounds — [Canva help](https://www.canva.com/help/lock-and-unlock-elements/)
- Figma Slides: users have requested lock/pin on slides since Oct 2024; a user reported (Oct 2025) that locking is available only by switching to "Design mode" in the toolbar; no staff confirmation of Slides-mode locking — [Figma forum thread](https://forum.figma.com/suggest-a-feature-11/locking-or-pin-elements-on-slides-27347)

### Inferences
- A slide editor needs far less than a whiteboard: a fixed logical canvas (PPTist's 1000 × 562.5 convention maps cleanly to 16:9) with CSS `transform: scale()` for every view (editor, thumbnail, presenter) avoids per-view layout code entirely.
- Snapshot-undo (PPTist) is trivial to implement when the model is small JSON; for a Markdown-backed editor the equivalent is snapshotting the Markdown string (or the parsed AST) per committed gesture, which also keeps undo in step with the text source.
- Fractional indexing (Excalidraw) matters only for concurrent multi-user editing; for a single Markdown file, document order in the source *is* z-order, which is simpler and diff-friendly.
- tldraw's gap-snapping and "snap mode toggle" semantics are the most complete documented spec and worth copying even if the library is not used.

### Gaps
- No public engineering documentation was found on Pitch's editor internals (searches for Pitch ClojureScript/rendering blog returned nothing relevant), Gamma's document model (one ProseMirror doc per deck vs per card), Google Slides, Canva's or Figma Slides' element model. Treat any claim about those internals as unverified.
- OnlyOffice/Collabora/Penpot internals (canvas vs DOM rendering, snapping) were not examined beyond licence; they are heavyweight office/design suites unlikely to be reused as components.

## KQ2. Which React libraries for drag/resize/snap and sortable slide strips are maintained in 2026?

### Takeaway
Based on npm registry publish dates checked 2026-10-24, `react-rnd`, `react-draggable`, `interactjs`, `react-konva/konva`, `@atlaskit/pragmatic-drag-and-drop` and `@dnd-kit` are alive; `react-moveable` has had no npm release since 2023-12 and should be treated as unmaintained despite its superior snapping feature set. For a DOM-rendered slide (needed for ProseMirror text regions) the practical choice is a thin custom pointer-event transform layer plus a hand-rolled align-line algorithm (PPTist's is ~300 lines), with dnd-kit sortable or pragmatic-drag-and-drop for the slide strip.

### Cited Findings
- npm latest versions and publish dates (registry fetched 2026-10-24): `react-moveable` 0.56.0 (2023-12-03, MIT); `react-rnd` 10.5.3 (2026-03-10, MIT); `react-draggable` 4.7.2 (2026-09-16, MIT); `@dnd-kit/core` 6.3.1 (2024-12-05, MIT); `@dnd-kit/sortable` 10.0.0 (2024-12-04, MIT); `interactjs` 1.10.28 (2026-08-01, MIT); `react-konva` 19.3.2 and `konva` 10.9.0 (both 2026-10-15, MIT); `@atlaskit/pragmatic-drag-and-drop` 4.0.0 (2026-09-24, Apache-2.0) — [npm registry](https://registry.npmjs.org/react-moveable) (and sibling package URLs)
- The daybrush/moveable monorepo's `packages/react-moveable/package.json` still reads version 0.56.0, matching the 2023 npm release — [moveable package.json](https://raw.githubusercontent.com/daybrush/moveable/master/packages/react-moveable/package.json); licence MIT — [LICENSE](https://raw.githubusercontent.com/daybrush/moveable/master/LICENSE)
- react-moveable Snappable API (for feature reference): `elementGuidelines` (snap to other elements' edges; `center`/`middle` off by default), `verticalGuidelines`/`horizontalGuidelines` (fixed lines), `snapThreshold` (default 5), `snapDirections`/`elementSnapDirections`, `snapGap` (default true: snaps the gap between target and another element), `isDisplaySnapDigit` (show distance), `bounds`/`innerBounds`, `maxSnapElementGuidelineDistance`, and a `snap` event reporting which guidelines/gaps matched — [Moveable.Snappable docs](https://daybrush.com/moveable/release/latest/doc/Moveable.Snappable.html)
- Slidev (Vue) implements its own drag/resize/rotate in `useDragElements.ts` without a library: it keeps centre-based `x0,y0,width,height,rotate`, rounds and serialises to `left,top,width,height[,rotate]` — [useDragElements.ts](https://github.com/slidevjs/slidev/blob/main/packages/client/composables/useDragElements.ts); UX: double-click to start dragging, arrow keys nudge, Shift keeps aspect, click outside to stop — [Slidev draggable docs](https://sli.dev/features/draggable)
- PPTist implements drag/align without a library (see KQ1) and uses `vuedraggable` (SortableJS) for the thumbnail strip — [Thumbnails/index.vue](https://raw.githubusercontent.com/pipipi-pikachu/PPTist/master/src/views/Editor/Thumbnails/index.vue)

### Inferences
- Konva/react-konva is the only actively maintained "full canvas" option, but canvas rendering conflicts with the requirement to host a ProseMirror editor per text region (contenteditable must be DOM). Polotno solves this by overlaying a DOM textarea while editing, which is more complexity than a DOM-first slide editor needs.
- react-rnd gives drag+resize handles out of the box but has no built-in snap lines; its `dragGrid`/`bounds` props are not equivalent to element-to-element alignment. Pair it with a custom align-line hook (port PPTist's `useDragElement` logic: collect edge/centre lines of siblings + canvas, 5 px threshold, one snap per axis) or write the pointer logic directly (Slidev's approach, ~400 lines).
- For the sorter strip, dnd-kit sortable is the most commonly used React choice; pragmatic-drag-and-drop (Atlassian, actively released) is the alternative if dnd-kit's slower release cadence (last release Dec 2024) is a concern.

### Gaps
- No 2025–2026 third-party benchmark comparing these libraries was found; the maintenance assessment rests solely on npm publish dates and repo version fields.
- GitHub issue/commit activity for react-moveable could not be checked (GitHub API blocked in this session); it is possible the maintainer publishes under another tag, but the `latest` dist-tag is 2023.

## KQ3. Text editing inside a positioned block: per-region ProseMirror/Tiptap/Milkdown editors vs one document, and performance with many editors

### Takeaway
Both documented production patterns exist: PPTist mounts a ProseMirror `EditorView` per text element only while that element is in edit mode (otherwise rendering static HTML), while Gamma builds the whole deck as one ProseMirror/Tiptap document. ProseMirror's author calls instances "lightweight" and says the cost of many editors is UX seamlessness, not performance; Tiptap's own guidance says React node views are the expensive part, so the per-region approach with lazy mounting is sound for slides.

### Cited Findings
- marijn (ProseMirror author) on multiple editor instances: instances are "lightweight"; no hard limit is mentioned; splitting one editor into several "mainly adds complexity in making the user experience feel seamless across them, rather than causing technical problems" — [ProseMirror discuss thread 4082](https://discuss.prosemirror.net/t/what-is-the-relative-cost-of-an-editor-instance-is-there-a-limit/4082)
- Tiptap performance guide: isolate the editor in its own component; use `useEditorState` with a selector for targeted re-renders; set `shouldRerenderOnTransaction: false` (v2.5+) with `immediatelyRender`; React node views "must render synchronously" and mounting a React component per node "can be expensive, especially if you have many instances" — prefer plain HTML node views; no specific guidance on multiple editor instances — [Tiptap performance guide](https://tiptap.dev/docs/guides/performance)
- Tiptap offers an official "Multiple editors" experiment page — [tiptap.dev/experiments/multiple-editors](https://tiptap.dev/experiments/multiple-editors) (content not fetched)
- PPTist pattern: one `EditorView` per text element being edited, output serialised as `innerHTML` into the element's `content` string; non-edited elements render the stored HTML statically — [ProsemirrorEditor.vue](https://raw.githubusercontent.com/pipipi-pikachu/PPTist/master/src/views/components/element/ProsemirrorEditor.vue)
- Gamma: whole editor is "ProseMirror/Tiptap-based" (no detail on doc granularity) — [ProseMirror forum](https://discuss.prosemirror.net/t/showcase-gamma-a-presentation-editor-built-in-prosemirror/4834)
- Milkdown is "built on top of … ProseMirror, Y.js, and Remark" and is entirely plugin-driven — [Milkdown guide](https://milkdown.dev/docs/guide/using-milkdown); `@milkdown/core` and `@milkdown/crepe` 7.22.3 published 2026-10-10, MIT — [npm registry](https://registry.npmjs.org/@milkdown/core)
- Tiptap 3.32.0 (`@tiptap/core`, `@tiptap/pm`, `@tiptap/markdown`) published 2026-10-13, MIT — [npm registry](https://registry.npmjs.org/@tiptap/core)

### Inferences
- Recommended pattern: render every slot as static HTML (or a read-only React tree) and mount a single live editor only for the focused slot (PPTist's approach). This bounds live `EditorView` count to 1–2 regardless of deck size and sidesteps the Tiptap node-view cost.
- A single-document-per-deck model (Gamma-style) is a better fit for *flowing* card decks where blocks reflow; for *positioned* slots on a fixed canvas, per-slot documents map 1:1 to Markdown sections/containers and make the Markdown writeback local to one region.
- Cross-editor UX seams to handle explicitly (per marijn): shared undo stack, keyboard navigation between slots (Tab/arrow at edges), consistent toolbar/active-mark state via a shared selector, and copy/paste of rich content across slots.

### Gaps
- No quantitative benchmark of N simultaneous ProseMirror/Tiptap editors on one page was found; the forum thread has no numbers.
- Tiptap's "multiple editors" experiment page was not fetched; it may describe shared-state patterns.

## KQ4. Bidirectional sync with a Markdown source: how do Milkdown, Tiptap-Markdown, MDXEditor, Obsidian Live Preview, Slidev's editor, Marp VS Code (etc.) round-trip, and what are the known failure modes?

### Takeaway
Only two documented approaches keep a Markdown file as the single truth without reformatting churn: (a) Slidev's editor, which never re-serialises the document but rewrites only the changed token (a `v-drag="…"` directive or `dragPos` frontmatter entry) via regex into the original text, and (b) Obsidian-style live preview, which edits the source text directly in CodeMirror and decorates it. Full parse→edit→serialise round-trips (GitLab Content Editor, MDXEditor, Tiptap Markdown) are documented to lose comments, escape markers, collapse undo history and corrupt unsupported syntax; the Tiptap Markdown docs state outright that comments "may be lost".

### Cited Findings

**Slidev (surgical rewrite, MIT)**
- Positions are stored either in slide frontmatter `dragPos: { name: "Left,Top,Width,Height,Rotate" }` referenced by `v-drag="'name'"`, or inline as `v-drag="[L,T,W,H,R]"` / `pos="L,T,W,H,R"`; Slidev "use[s] regex to update the position value in the slide content", and the docs warn that if inline values cause problems you should switch to frontmatter positions; height may be `NaN`/`_` for auto-height — [Slidev draggable docs](https://sli.dev/features/draggable)
- Implementation: a watcher on `[x0,y0,width,height,rotate]` builds `posStr = [x0-w/2, y0-h/2, w].map(Math.round).join()` + height (`,NaN` for directive, `,_` for component when auto) + `,rotate` only when non-zero, brackets for the directive form; the updater slices the slide's `[startLine,endLine]` section from the file and runs `section.replace(/<(v-?drag-?\w*)(.*?)(\/)?>/gi, …)` to set/replace `pos="…"` (`RE_POS_ATTR = /pos=".*?"/`) or `section.replace(/(?<![</\w])v-drag(?:=".*?")?/gi, …)` for the directive; if the target is not found it throws "is not found in the markdown source"; the patch (either `content` or `frontmatter.dragPos`) is applied to local state immediately and saved to the dev server after a 500 ms debounce with `skipHmr: true`; the whole path is gated on `__DEV__ && __SLIDEV_FEATURE_EDITOR__` — [useDragElements.ts](https://github.com/slidevjs/slidev/blob/main/packages/client/composables/useDragElements.ts)
- `@slidev/cli` 53.0.0 published 2026-09-16, MIT — [npm registry](https://registry.npmjs.org/@slidev/cli)

**Marp (preview only, no writeback)**
- Marp for VS Code previews Marp Markdown like the built-in Markdown preview, highlights the active slide from cursor position, and adds IntelliSense (completion, hover, diagnostics, quick fixes) for Marpit directives in frontmatter or HTML comments; it offers no WYSIWYG editing — [marp-vscode README](https://raw.githubusercontent.com/marp-team/marp-vscode/main/README.md); `@marp-team/marp-core` 4.4.0 (2026-07-17), MIT — [npm registry](https://registry.npmjs.org/@marp-team/marp-core)

**Tiptap Markdown (beta, MarkedJS)**
- `@tiptap/markdown` is a beta "early release" that uses MarkedJS as lexer; each extension supplies parse and render handlers; helpers `createBlockMarkdownSpec`/`createInlineMarkdownSpec` build custom syntax; embedded HTML is parsed through Tiptap's HTML parser; documented limitations: "Comments are not supported, and may be lost if Markdown replaces a document that contains them", and tables allow only one child node per cell — [Tiptap Markdown docs](https://tiptap.dev/docs/editor/markdown); the community `tiptap-markdown` 0.9.0 was last published 2025-09-08 — [npm registry](https://registry.npmjs.org/tiptap-markdown)

**MDXEditor (Lexical + mdast)**
- "Accepts and emits markdown as a string" with no HTML intermediate; built on Lexical; parsing uses the MDAST family; plugins add import/export visitors and Lexical nodes — [MDXEditor overview](https://mdxeditor.dev/editor/docs/overview); on every state change the Lexical tree is converted to an mdast tree and serialised with `toMarkdown`, with stylistic options (`toMarkdownOptions`, default `listItemIndent: 'one'`) — [MDXEditor markdown processing](https://mdxeditor.dev/editor/docs/markdown-processing); `@mdxeditor/editor` 4.3.3 (2026-10-13), MIT — [npm registry](https://registry.npmjs.org/@mdxeditor/editor)
- Failure mode observed in the Drupal AI module: MDXEditor on a plain-text field stored headings and list markers escaped (`\# Test`, `\* Unordered list item`, `\1. Ordered list item`) instead of converting them to structure — [Drupal issue 3586454](https://git.drupalcode.org/project/ai/-/work_items/3586454)

**GitLab Content Editor (ProseMirror) — documented round-trip corruption**
- Toggling rich-text ↔ source repeatedly with *no edits* stripped `<details>/<summary>`, turned fenced/indented code blocks into paragraphs, removed `**bold**`/`*italic*` markers, multiplied backslashes on each toggle, produced orphan `</details>` tags and stray fences, and once reduced a field to an empty `<details>` block; a single Cmd+Z after a toggle removed all content because the switch replaces the entire document as one transaction; the server-side REST/`/markdown` path rendered the same content correctly, isolating the fault to the browser parse/serialise round-trip — [GitLab issue 607833](https://gitlab.com/gitlab-org/gitlab/-/issues/607833)

**Serialiser ecosystem**
- `mdast-util-to-markdown` 2.2.0 (2026-10-03, MIT); `remark-stringify` 11.0.0 (2023-09-18, MIT); `@lexical/markdown` 0.52.0 (2026-09-28, MIT) — [npm registry](https://registry.npmjs.org/mdast-util-to-markdown)

**Obsidian Live Preview**
- Obsidian's Live Preview is implemented on CodeMirror 6 and plugin authors extend it with CodeMirror decorations/widgets rather than a separate rich-text model; the Obsidian forum discusses using "a Decoration instead of a markdown code block postprocessor" and custom "CodeMirror block widget[s]" — [Obsidian forum: Decoration vs postprocessor](https://forum.obsidian.md/t/using-a-decoration-instead-of-a-markdown-code-block-postprocessor/79718/1); [Obsidian forum: custom CodeMirror block widget](https://forum.obsidian.md/t/how-to-create-custom-codemirror-block-widget/36132); Live Preview shipped in desktop v0.13.8 (2021-12-09) — [Obsidian changelog](https://obsidian.md/changelog/2021-12-09-desktop-v0.13.8/)

### Inferences
- The robust architecture for "source of truth is text" is **span-scoped rewriting**, not whole-document re-serialisation: parse the Markdown with position info (remark/micromark give `position.start/end` offsets on every mdast node), keep a map slot-id → source span, and on a WYSIWYG edit serialise *only that slot's* subtree and splice it into the original string. Everything outside the span (comments, unknown directives, frontmatter ordering, blank lines) is untouched by construction. Slidev proves the pattern for attributes; mdast positions extend it to text content.
- Layout/position metadata should live in a dedicated, machine-owned syntax (frontmatter `dragPos`-style map, or a `{left=… top=…}` attribute block on a container directive) so the editor can rewrite it with a deterministic regex/replace and humans editing the text never need to touch the body. Slidev's own docs prefer the frontmatter form over inline because inline regex rewriting is fragile.
- For the rich text inside a slot, the GitLab incident shows that any serialiser must be tested for idempotence (`serialize(parse(x)) == x` for the subset you emit) and that unknown syntax must round-trip as opaque raw nodes, never be dropped. Choosing mdast (`mdast-util-to-markdown`) as the serialiser lets you pass `toMarkdownOptions` to fix bullet char, emphasis char and list indent once, which eliminates the most common reformatting churn (`*` vs `-`, `_` vs `*`).
- Undo should be modelled on the Markdown string (or per-slot AST), not on the ProseMirror history of the live editor, or mode switches will collapse history exactly as in GitLab's bug.
- Marp and Obsidian show the "text-first" alternative: edit source with live decorations. It is the right choice for a code-editor pane next to the WYSIWYG canvas (Marp-style diagnostics for directives are a good UX addition) but not a replacement for drag/resize on a canvas.

### Gaps
- Typora, StackEdit, Notion export and Pitch/Gamma markdown handling were not researched in this pass (tool budget); no primary sources collected.
- Milkdown's documented round-trip guarantees (if any) were not found on the fetched pages; the Crepe README and the "using milkdown" guide contain no fidelity statement.
- MDXEditor's error-handling / "source mode fallback" pages exist in its navigation but were not fetched; whether it keeps unknown MDX nodes as raw source is unconfirmed.

## KQ5. Thumbnails: generating slide thumbnails from a React tree, and performance patterns

### Takeaway
Both open-source slide editors examined (PPTist and Slidev) render thumbnails as **live, scaled-down instances of the same slide component** (CSS `transform: scale()` with `transform-origin: 0 0`) rather than rasterising images, and they handle large decks by lazy-mounting (PPTist loads 50 thumbnails, then +20 every 600 ms). Rasterisation (html-to-image / modern-screenshot) is used only for export, where monday.com measured html2canvas at 21 s vs ~7 s for the SVG-foreignObject libraries on 10 widgets, with CORS images and tainted canvases as the dominant failure modes.

### Cited Findings
- PPTist `ThumbnailSlide`: outer box `width: size; height: size * viewportRatio`, inner `.elements` box at full logical size `viewportSize × viewportSize*ratio` with `transform: scale(${scale})`, `scale = size / viewportSize`, `transform-origin: 0 0`; the slide scale is `provide`d to child elements; when `visible` is false a "loading…" placeholder is rendered instead — [ThumbnailSlide/index.vue](https://raw.githubusercontent.com/pipipi-pikachu/PPTist/master/src/views/components/ThumbnailSlide/index.vue)
- PPTist lazy load: `useLoadSlides` starts with `slidesLoadLimit = 50` and, while slides exceed the limit, raises it by 20 every 600 ms until all are mounted — [useLoadSlides.ts](https://raw.githubusercontent.com/pipipi-pikachu/PPTist/master/src/hooks/useLoadSlides.ts); the strip passes `:size="120" :visible="index < slidesLoadLimit"` — [Thumbnails/index.vue](https://raw.githubusercontent.com/pipipi-pikachu/PPTist/master/src/views/Editor/Thumbnails/index.vue)
- PPTist's doc states thumbnails, editor and presentation are "the same concept at different actual sizes" using the same scale factor — [PPTist Canvas.md](https://github.com/pipipi-pikachu/PPTist/blob/master/doc/Canvas.md)
- Slidev: `SlideContainer` computes `scale = min(width/slideWidth, height/slideHeight)` (or a forced `slideScale`), sets `--slidev-slide-scale`, and applies `transform: translate(-50%,-50%) scale(var(--slidev-slide-scale))` to a fixed-size slide box; the overview page and quick-overview panel render each slide as `<SlideContainer :width="overviewCardWidth"><SlideWrapper …/></SlideContainer>` — i.e. live scaled renders — [SlideContainer.vue](https://raw.githubusercontent.com/slidevjs/slidev/main/packages/client/internals/SlideContainer.vue); [pages/overview.vue](https://raw.githubusercontent.com/slidevjs/slidev/main/packages/client/pages/overview.vue); [QuickOverview.vue](https://raw.githubusercontent.com/slidevjs/slidev/main/packages/client/internals/QuickOverview.vue)
- PPTist depends on `html-to-image` (`^1.11.13`) for export — [package.json](https://raw.githubusercontent.com/pipipi-pikachu/PPTist/master/package.json); npm: `html-to-image` 1.11.13 (2025-02-14), `modern-screenshot` 4.7.0 (2026-04-16), `html2canvas` 1.4.1 (2022-01-22, stale) — [npm registry](https://registry.npmjs.org/modern-screenshot)
- monday.com engineering (10 dashboard widgets): html2canvas >21 s and CPU/memory heavy; dom-to-image-more ~7 s but failed silently/added scrollbars/cut content; modern-screenshot (fork of html-to-image, itself a fork of dom-to-image) ~7 s and more robust for CSS/fonts/SVG; cross-origin images are blocked by CORS in every library (they prefetch to base64 with a 1×1 transparent fallback), tainted canvases must be removed before export, scrollable content is captured at visible size only, and iframes render blank — [monday.com engineering blog](https://engineering.monday.com/?p=11028)

### Inferences
- For a React editor: render `<SlideView slide={…} scale={thumbW/1000} interactive={false} />` inside a `content-visibility: auto` / IntersectionObserver-gated list. This gives pixel-identical thumbnails for free, updates synchronously with edits, and costs only DOM nodes; use the PPTist-style staged mount for decks over ~50 slides. Pointer events must be disabled and heavy embeds (iframes, charts) swapped for lightweight placeholders at thumbnail scale.
- Rasterised thumbnails (html-to-image/modern-screenshot into an offscreen container, cached as blob URLs keyed by slide content hash) are worth it only for (a) export/share previews, (b) remote/collaborative previews, or (c) decks with hundreds of embed-heavy slides; expect ~0.5–1 s per capture at scale and CORS preprocessing for images.
- Avoid html2canvas (no release since 2022, slowest in the only benchmark found).

### Gaps
- No public documentation on how Google Slides, Pitch, Gamma or Canva generate filmstrip thumbnails was found; searches returned only unrelated results.
- No benchmark specifically of "live scaled React subtree vs image thumbnails" was found; the inference above rests on the two open-source implementations and general DOM cost reasoning.

## KQ6. Snap/helper-line and "fixed element" lock UX (Canva locks, Figma lock, Keynote masters)

### Takeaway
Three lock tiers appear across products and map cleanly onto a layout-plus-slots editor: (1) template/master objects that are not selectable at all (Keynote masters), (2) "lock position only" where geometry is fixed but content is editable (Canva's model, exactly the header/footer-slot case), and (3) full lock. Snap UX converges on edge/centre/canvas lines with a 5–8 px threshold, gap/equal-spacing snapping, a modifier key to toggle, and on-screen distance digits.

### Cited Findings
- Keynote: objects added directly to a master "become part of the background and can't be edited on individual slides"; to make master content editable per slide you mark it "Define as Text Placeholder" / "Define as Media Placeholder"; placeholders carry type tags so content migrates to the matching placeholder when a different master is applied; "Allow layering" lets slide objects sit beneath master objects; an object placeholder (table/chart/gallery) gives the first such object the placeholder's size and position — [Keynote help: master slides](https://help.apple.com/keynote/mac/9.0/en.lproj/tan7a2b69972.html)
- Canva: "Lock" (position, style, content) vs "Lock position only" (content editable, e.g. swap text or photo in a frame); page-level lock; lock icon shown in floating toolbar; keyboard cycling of page lock states (Alt/Option+Shift+L); Brand Template guidance: position-lock text/frames, fully lock logos and backgrounds — [Canva help](https://www.canva.com/help/lock-and-unlock-elements/)
- Figma Slides: lock/pin on slides is a top user request since Oct 2024 (accidentally moving backgrounds, protecting templates for non-designers); a user reports locking is reachable only via "Design mode"; staff gave no commitment — [Figma forum](https://forum.figma.com/suggest-a-feature-11/locking-or-pin-elements-on-slides-27347)
- tldraw: snapping off by default, Ctrl/Cmd to snap, or "snap mode" always-on with Ctrl to disable; 8 screen-px threshold independent of zoom; gap-centre and gap-duplication snapping; SVG overlay indicators with collinear merging; redundant gap indicators pruned; indicators cleared on drag end; per-shape `canSnap()` opt-out and custom snap points — [tldraw Snapping](https://tldraw.dev/sdk-features/snapping)
- tldraw: locked shapes are excluded from editing unless `ignoreShapeLock: true` — [tldraw Editor](https://tldraw.dev/sdk-features/editor)
- react-moveable: `snapGap` (snap equal gaps), `isDisplaySnapDigit` (show the snap distance), `bounds`/`innerBounds` constraints, `elementGuidelines` with per-element `className` for styling the lines — [Moveable.Snappable](https://daybrush.com/moveable/release/latest/doc/Moveable.Snappable.html)
- PPTist: elements carry a `lock` field; alignment lines are drawn 50 px beyond the matched range on each side (`axis: {x: min-50, y: value}, length: max-min+100`); canvas edges and canvas centre are always snap targets; only one snap per axis per frame (`isHorizontalAdsorbed`/`isVerticalAdsorbed`) — [useDragElement.ts](https://raw.githubusercontent.com/pipipi-pikachu/PPTist/master/src/views/Editor/Canvas/hooks/useDragElement.ts); [Canvas.md](https://github.com/pipipi-pikachu/PPTist/blob/master/doc/Canvas.md)
- Excalidraw elements have a boolean `locked` field in the shared element record — [types.ts](https://raw.githubusercontent.com/excalidraw/excalidraw/master/packages/element/src/types.ts)

### Inferences
- For "fixed header/footer elements" the right model is Keynote's: layout-owned regions are rendered from the layout definition, are *not* elements in the slide's own list, and are not hit-testable; a Canva-style "position-locked but content-editable" tier covers layout slots whose text the author fills but cannot move. A third, author-set `lock` on free elements completes the set.
- Locked/layout elements should still act as **snap targets** (their edges and centres feed the guideline set) even though they cannot be dragged, which is what tldraw's `canSnap()` vs lock separation enables.
- Snap UX spec to adopt: 5 px logical (PPTist) or 8 screen px (tldraw) threshold; targets = sibling edges + centres, canvas edges + centre, equal-gap; one snap per axis; magenta/brand guideline overlay that extends slightly beyond the matched elements; show distance digits for gaps; Alt/Option temporarily disables snapping (tldraw inverse of Ctrl-to-snap is the more common slide-editor convention; both are documented).

### Gaps
- Figma's official documentation of lock semantics in Figma Slides was not retrieved; only forum evidence.
- No Google Slides / PowerPoint smart-guide documentation was consulted (out of scope for sources list; behaviour widely known but uncited here).

## KQ7 (synthesis). Recommended React stack and architecture for the "source of truth is text" editor

### Takeaway
Build a DOM-rendered slide (fixed 1000 × 562.5 or 1920 × 1080 logical canvas scaled by CSS transform) whose React tree is derived from a Markdown AST with source positions; edit text per slot via a single lazily-mounted Tiptap/ProseMirror instance; move/resize with a small custom pointer layer plus a PPTist-style align-line hook; reorder with dnd-kit sortable; thumbnails as live scaled `<SlideView>`; and write back to the `.md` with span-scoped splices (Slidev pattern) so comments, unknown syntax and formatting outside the edited span are preserved by construction.

### Cited Findings
- All component-level facts above (Slidev regex rewrite, PPTist per-element ProseMirror and scaled thumbnails, tldraw snapping semantics, Tiptap node-view cost, Tiptap Markdown comment-loss caveat, GitLab round-trip corruption, Canva/Keynote lock tiers, npm maintenance dates) — see KQ1–KQ6 citations.

### Inferences
- **Model**: `Deck = Markdown string + parsed mdast (with positions) + derived SlideModel[]`. Each slide section (`---` separated) → `{ layoutId, slots: { [slotName]: { span, mdast subtree } }, freeElements: [{ id, span, geometry }] }`. Geometry lives in slide frontmatter (`pos: { id: "L,T,W,H,R" }`, Slidev-compatible) or in a container-directive attribute block; never inside body text.
- **Writeback**: every editor operation produces a list of `{span, replacementText}` splices applied to the current string (right-to-left to keep offsets valid), then re-parse. This is cheap (micromark is fast on slide-sized documents) and guarantees untouched regions are byte-identical. Validate with an idempotence test suite (`splice(parse(md)) === md` for untouched docs).
- **Rich text per slot**: Tiptap 3 (MIT, active) with `@tiptap/markdown` only for *inline* content serialisation of the focused slot, or mdast-based serialisation via `mdast-util-to-markdown` with fixed `toMarkdownOptions` (bullet `-`, emphasis `_`, strong `*`) to avoid churn; because `@tiptap/markdown` is beta and drops comments, keep comments/unknown nodes outside slot spans or carry them as raw nodes.
- **Drag/resize/snap**: custom pointer-event layer (≈ Slidev's 400 lines) + align-line hook (≈ PPTist's 300 lines), or `react-rnd` for handles plus the same hook; do not depend on react-moveable (stale since 2023). Layout-owned header/footer regions are not elements (Keynote model) and are rendered from the layout; slot elements are "position-locked, content-editable" (Canva model); free elements get an author `lock`.
- **Sorter**: dnd-kit sortable (or pragmatic-drag-and-drop) over a virtualised/lazily mounted list of live `<SlideView scale>` thumbnails; reorder = move the slide's text section span within the string.
- **Undo**: snapshot the Markdown string per committed gesture (PPTist-style ring buffer; 20–50 entries is ample for slide-sized files), independent of the live ProseMirror history, to avoid the GitLab mode-switch collapse.
- **Embeds/pickers**: insert as container directives or fenced blocks with a known name (`::: embed{src=…}` / ```` ```org ````) so they are opaque spans to the text pipeline and rendered by a React component registry; Marp-style directive diagnostics in a side code pane are a cheap UX win.

### Gaps
- No existing open-source React project was found that implements exactly "Markdown-as-truth + positioned WYSIWYG slots"; Slidev (Vue) is the only one doing source rewriting from a visual drag, and only for geometry, not text. The text-span splice approach is therefore an inference from mdast positions plus Slidev's pattern, not an observed production system.


# Citations

- Every finding above carries its source URL inline; the notes were produced by the reference study of 2026-10-24 and are synthesised in [the reference-study output](../outputs/2026-10-24-reference-study.md).
