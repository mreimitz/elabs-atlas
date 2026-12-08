---
type: "Research Output"
title: "Create dialog: building plan for the live sheet"
description: "Nine tasks that turn the approved concept into the new Create window: the five previews proved first, then the shell, the pure models, the gallery, the sheet, the swap for all five types at once, and the hosted walk."
tags: ["research", "output", "RS-43"]
timestamp: "2026-12-07T23:35:00Z"
status: "draft"
---

# Create Dialog Live Sheet Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the layout of the one Create dialog with a window in which a person picks a picture, sees the real result beside it and names it there, the same way for diagrams, documents, stories, whiteboards and charts.

**Architecture:** `src/home/create-dialog.tsx` keeps its exports and props, so no entry point changes, and becomes a thin assembly of new parts in `src/home/create/`. Two pure models decide everything (what the gallery shows; which text Create writes and what is still missing), and the preview draws that same text with the renderers Atlas already has. The old window stays in use until Task 8 replaces it for all five types in one commit.

**Tech Stack:** React, TypeScript, Vite, `@elabs-ai/components-ui`, Tailwind theme tokens, lucide icons; `node --test` with jsdom and `runnerImport`; Playwright.

**Spec:** [Create dialog concept: the live sheet](./2026-12-08-create-dialog-concept.md), approved by the owner on 2026-12-08. "§" below means its sections. Where this plan and the concept differ, the concept wins. Choices marked **(plan)** are this plan's own.

**Base:** `07a92b7af7` (`land/DG-579`), named by the release lead. It already holds item DG-579, so Task 1 can allocate this item there without a collision; on main it would collide, which is why this plan is not in a roadmap item yet. Before landing: `git rebase --onto main 07a92b7af7`.

## Global Constraints

- No server, YAML, dialect or MCP change (§13). No new types, starters or chart forms (§2).
- One component for every entry point, hosted mode only. Published components first; colours, sizes and radii from theme tokens.
- Window 1024 wide, `min(648px, 100dvh - 32px)` high, the same for every type. Columns 160 / flexible / 424. From 861 to 1000 px: 140 / flexible / 350 and two tiles per row. At 860 px and below it fills the screen.
- Create is the only accent control. The chosen tile has an ink ring. One hairline between columns; the sheet is the only bordered thing. No Cancel, no outline button.
- Name is required, and no error appears while the person is choosing.
- Create writes exactly the previewed text. Until a name is typed the text is made with "Your title".
- Only the sheet renders live, never the tiles. Each renderer loads when its type is first shown.
- Fade 120 to 200 ms, at once with reduced motion. Phone: controls 44 px high, inputs 16 px.
- Exact texts: "New asset", "New template", "New component", "Search all types", "Nothing matches “…”.", "Your title", "Name this diagram" (document, story, board, chart), "Type a name first", "Opens as an empty canvas", "Example figures", "Fits your data", "Taken from the file", "Atlas turns the file into a private draft", "Choose file", "Uses example figures. Put yours in after creating.", "Loading…", "Did not load", "Try again", "Choose a design", "Plain", "Pasted, 12 rows". The button always reads "Create".
- `src/managed/charts/chart-insert-dialog.tsx` keeps its layout and behaviour.
- Builder rules: own worktree with `pnpm install`; one check at a time; no `pnpm gate` before READY; no `git stash`; never stop a process you did not start; never use port 6181; the dev server for checks is `pnpm dev:managed --ephemeral`. Walk steps and dev servers run only in a slot from the supervisor.
- Files of other sessions: the rest of `src/chart/` (DG-556) and the rest of `src/whiteboard/` (DG-535). Read them, do not change them; `src/chart/form-captions.ts` is new and this item's.
- Commits below are on the item's branch. It lands as one squash commit through the supervisor, with the old window never mixed with the new.

## Review Focus

1. **Enter pressed right after typing the name**, before the preview has redrawn: the saved title is the full name, not "Your title" or half of it. (Task 8)
2. **Fast changes of document, or closing while pages are still being laid out**: nothing is left in the page, and a document's Pages view behind the window looks the same afterwards. (Task 1)
3. **A template a renderer cannot draw**: the preview area says so, and the window stays usable. (Task 7)
4. **Enter that confirms a word in a Japanese or Chinese input method**, in Name or search: it does not create and does not choose. (Task 8)
5. **Enter pressed twice, or Create double-clicked**: one asset. (Task 8)

## File map

| File | Responsibility |
| --- | --- |
| `src/shell/dialog-sizes.ts`, `dialog-shell.tsx` | The frame and the new `sheet` variant |
| `src/home/create/labels.ts` | Every text of the window |
| `src/home/create/gallery-model.ts` | Pure: tiles, groups, search |
| `src/home/create/draft-model.ts` | Pure: the draft, its text, the missing thing, folder rules |
| `src/home/create/use-create-draft.ts` | Loading, state, submit |
| `src/home/create/tile-drawings.tsx` | Static drawings for documents, stories, whiteboards, chart forms |
| `src/home/create/type-list.tsx`, `gallery.tsx` | Left and middle column |
| `src/home/create/choice-cell.tsx`, `title-block.tsx`, `sheet.tsx` | Right column |
| `src/home/create/own-start.tsx` | The file place and the paste field |
| `src/home/create/preview/{diagram,document,story,whiteboard,chart}-preview.tsx`, `preview/index.tsx` | One renderer per type, loaded lazily |
| `src/chart/chart-create-model.mjs`, `.d.mts` | Own data as a table; a house template's own text |
| `src/home/create-dialog.tsx` | Public types, `CreateDialog`, the assembly |

---

### Task 1: The roadmap item, and proof of the five previews

**Files:**
- Create: `src/home/create/preview/` (six files above), `tests/create-preview/index.html`, `tests/create-preview/main.tsx`, `scripts/tests/create-preview-browser.mjs`
- Pattern: `tests/story-create/create-harness/` and `scripts/tests/story-starters-browser.mjs`

**Interfaces:**
- Consumes: `compileText`, `CompiledPreview`; `layoutPrintDocument`; `useStoryTemplate`, `useLiveSlides`, `SlideCardPicture`, `storyScene`, `CardSchematic`; `WhiteboardView`; `loadChart`, `ChartSheet`.
- Produces:
  ```ts
  type AssetType = "diagram" | "document" | "story" | "whiteboard" | "chart";
  interface PreviewProps { text: string; name: string; onSettled?: (ms: number) => void }
  const PREVIEWS: Record<AssetType, React.LazyExoticComponent<React.ComponentType<PreviewProps>>>;
  ```
  Each root carries `data-slot="create-preview-picture"`, `data-type` and, once drawn, `data-settled`. Each is `inert` and fills its positioned parent.

- [ ] **Step 1: Allocate the item.** Make a worktree and branch at `07a92b7af7`, confirm `HEAD` and that `planning/Roadmap/` holds DG-579, run `pnpm install --offline --frozen-lockfile`, and bring the RS-43 files over. Then:
  ```sh
  python3 .claude/okf/okf.py new-roadmap --title "Create window: the live sheet" \
    --goal "A person picks a picture of what they want, sees the real result beside it and names it there, the same way for all five types." \
    --why-it-matters "The owner judged today's dialog terrible on 2026-12-07 and approved this design on 2026-12-08." \
    --research RS-43 \
    --mcp "n/a: the window changes how a person chooses a start; every create it offers exists in MCP or is unchanged"
  ```
  Copy the seven points of §14 into the item as milestones, link this plan, and run `okf.py sync-indexes` and `validate`. Expected: no finding.
- [ ] **Step 2: Write the failing browser check.** The harness page takes `?type=&start=` and draws one preview 424 px wide from text made by the existing functions (`textFor`, `documentPreview`, `storyStartText`, `whiteboardStartText`, `newChartText`), never from a saved asset.
  ```js
  for (const { type, start } of EVERY_BUILT_IN_START) {
    await open(type, start);
    await expect(page.locator(`[data-type="${type}"][data-settled]`)).toBeVisible();
    assert.ok((await picture.boundingBox()).height > 100, `${type}/${start} draws`);
    assert.equal(await picture.locator(":focus").count(), 0);
  }
  // Review Focus 2
  const before = await pageStyleCount();
  await switchDocuments(5, { everyMs: 50 });
  await unmountPreview();
  assert.equal(await pageStyleCount(), before);
  assert.equal(await page.locator('[data-slot="document-print-surface"]').count(), 0);
  ```
- [ ] **Step 3: Run it.** `node scripts/tests/create-preview-browser.mjs`. Expected: FAIL, the previews do not exist.
- [ ] **Step 4: Implement the document preview first.** One `AbortController` per run; a new text aborts the older run; the last page stays until the next is ready; every finished layout is cleaned up when it is replaced or the preview unmounts. Only the first page is shown, scaled to the width.
- [ ] **Step 5: Implement the other four.** Story: the first scene large, then the route as a strip of `CardSchematic` sketches with detours; a first scene that is not a slide shows its sketch large. Blank whiteboard: the empty dotted surface. Empty architecture: the kind's illustration, faded, with "Opens as an empty canvas".
- [ ] **Step 6: Run it again.** Expected: PASS for every built-in start, with the layout time of each document starter printed.
- [ ] **Step 7: Try it in hosted Atlas.** With `pnpm dev:managed --ephemeral`, mount the document and story previews behind a temporary, uncommitted route. Check two things: changing the design changes both pictures, and a document's Pages view open behind looks identical in a screenshot before and after.
- [ ] **Step 8: Record the result in the item's log:** layout times, and each type as faithful or not. A type that cannot be drawn faithfully shows its static drawing until it can (§8); tell the owner before going on if that is a document or a story, because goal 2 depends on them. If a document starter takes more than 2 seconds, its redraw pause in Task 7 becomes 800 ms **(plan)**.
- [ ] **Step 9: Commit** `feat: draw a new asset's preview from unsaved text`.

### Task 2: The shell's three-column variant

**Files:**
- Modify: `src/shell/dialog-sizes.ts`, `src/shell/dialog-shell.tsx`
- Test: `scripts/tests/dialog-shell-sheet.test.mjs` (create), `scripts/tests/dialog-shell-migrated.test.mjs`

**Interfaces:**
- Produces:
  ```ts
  const CREATE_DIALOG_PX = { width: 1024, height: 648, gutter: 16, fullFrom: 860, narrowUpTo: 1000 };
  const CREATE_DIALOG_CLASS: string; // literal classes, like SEARCH_DIALOG_CLASS
  function createDialogFrame(viewport: { width: number; height: number }):
    { width: number; height: number; columns: [number, number, number] | null; tilesPerRow: 2 | 3 | null };
  // DialogShell
  variant: "sheet"; title: string; side: ReactNode; children: ReactNode; sheet: ReactNode;
  actionsStart: ReactNode; error?: string | null; primary: DialogShellAction;
  ```

- [ ] **Step 1: Write the failing tests.**
  ```js
  assert.deepEqual(createDialogFrame({ width: 1456, height: 821 }),
    { width: 1024, height: 648, columns: [160, 440, 424], tilesPerRow: 3 });
  assert.equal(createDialogFrame({ width: 1456, height: 600 }).height, 568);
  assert.deepEqual(createDialogFrame({ width: 1000, height: 821 }).columns, [140, 478, 350]);
  assert.equal(createDialogFrame({ width: 861, height: 821 }).tilesPerRow, 2);
  assert.deepEqual(createDialogFrame({ width: 860, height: 700 }),
    { width: 860, height: 700, columns: null, tilesPerRow: null });
  ```
  In jsdom, for `variant="sheet"`: the dialog is named by its title; it has exactly one Close and one `dialog-shell-primary` and no secondary button; while `busy`, Esc and Close do not call `onOpenChange`; `error` is drawn with `role="alert"` directly before the actions.
- [ ] **Step 2: Run** `node --test scripts/tests/dialog-shell-sheet.test.mjs`. Expected: FAIL, `createDialogFrame` is not exported.
- [ ] **Step 3: Implement both.** Below 861 px the order is title and Close, `side`, `children`, `sheet`, actions; the sheet's preview shrinks first and the actions never leave the screen.
- [ ] **Step 4: Run** the new test, then `dialog-shell-migrated.test.mjs`. Expected: PASS. Every other variant is unchanged.
- [ ] **Step 5: Commit** `feat: a dialog shell with three columns and one action`.

### Task 3: What the gallery shows, and search

**Files:**
- Create: `src/home/create/gallery-model.ts`, `src/home/create/labels.ts`
- Test: `scripts/tests/create-gallery-model.test.mjs`

**Interfaces:**
- Consumes: `KIND_LABELS`, `KIND_BEST_FOR`, `listStarters`, `DOCUMENT_KIND_CHOICES`, `BLANK_CHOICE`, `STORY_STARTERS`, `whiteboardStarts`, `CHART_FORMS`, `CHART_QUESTIONS`, `FORM_CAPTIONS` (private in `chart-create.tsx` today: move it to `src/chart/form-captions.ts` and import it there, so that the model stays free of React), `searchForms`, `formFit`.
- Produces:
  ```ts
  interface Tile { key: string; type: AssetType; id: string; label: string; line: string | null;
    refusal: string | null; startId?: string; template?: DocumentTemplate }
  interface TileGroup { id: string; label: string | null; tiles: Tile[] }
  interface GalleryData { types: readonly AssetType[]; starters: readonly StarterEntry[];
    whiteboardTemplates: readonly DocumentTemplate[]; chartTemplates: readonly DocumentTemplate[];
    profile: TableProfile | null; storyRefusal(id: StoryStarterId): string | null }
  function galleryGroups(type: AssetType, data: GalleryData): TileGroup[];
  function searchGallery(query: string, data: GalleryData): TileGroup[];
  ```
  `key` is `"<type>:<id>"`, and `"diagram:<kind>/<startId>"` for a hit on a diagram start.

- [ ] **Step 1: Write the failing tests.**
  ```js
  const keys = (groups) => groups.flatMap((g) => g.tiles.map((t) => t.key));
  assert.equal(galleryGroups("diagram", data)[0].tiles.length, 7);
  assert.equal(keys(galleryGroups("document", data))[0], "document:blank");
  assert.deepEqual(new Set(keys(galleryGroups("chart", data))),
    new Set(CHART_FORMS.filter((f) => f.buildable).map((f) => `chart:${f.id}`)));
  assert.equal(galleryGroups("chart", withHouseTemplate).at(-1).label, "Templates");
  assert.equal(galleryGroups("chart", withProfile)[0].label, "Fits your data");
  assert.equal(galleryGroups("story", refusing).flatMap((g) => g.tiles).length, 3); // dimmed, not gone
  assert.equal(searchGallery("waterfall", data)[0].tiles[0].key, "chart:waterfall");
  assert.equal(searchGallery("bridge", data)[0].tiles[0].key, "chart:waterfall");
  assert.deepEqual(searchGallery("zzzz", data), []);
  ```
  Also: a form with two questions is in both groups with one key, and once in search; an exact name ranks before starts-with, before contains, before a match in a line or question, and the group with the best match comes first; a search for a template's name returns its kind and `startId`; a type missing from `data.types` appears neither in the gallery nor in search.
- [ ] **Step 2: Run** `node --test scripts/tests/create-gallery-model.test.mjs`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** both functions and `labels.ts` with the exact texts above.
- [ ] **Step 4: Run** it again, then `chart-create-model.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: one gallery and one search for all five types`.

### Task 4: A chart from the person's own table or a house template

**Files:**
- Modify: `src/chart/chart-create-model.mjs`, `src/chart/chart-create-model.d.mts`
- Test: `scripts/tests/chart-create-model.test.mjs`

**Interfaces:**
- Produces:
  ```ts
  function readTable(table: PastedTable): { table: PastedTable | null; profile: TableProfile | null; error: string };
  function newChartText(input: { …today's fields; table?: PastedTable | null }): { text: string; error: string };
  function houseChartText(input: { template: string; table: PastedTable | null; name: string }): { text: string; error: string };
  function readChartFile(file: File): Promise<{ table: PastedTable | null; error: string }>;
  ```
  `readTable` holds the two rules `readPasted` has today (two columns or more, one row or more), and `readPasted` calls it. `table` wins over `pasted`. `readChartFile` loads `chart-upload.mjs` on first use and takes `firstFilledSheet`.

- [ ] **Step 1: Write the failing tests.**
  ```js
  const pasted = "Month,Orders\n2025-01,120\n2025-02,135";
  const { table } = readPasted(pasted);
  assert.equal(newChartText({ form: "line", table, name: "Orders" }).text,
    newChartText({ form: "line", pasted, name: "Orders" }).text);
  const card = houseChartText({ template: HOUSE_CARD, table, name: "Pace" });
  assert.equal(loadChart(card.text).chart.form, loadChart(HOUSE_CARD).chart.form);
  assert.match(card.text, /a comment only the house template has/);
  assert.equal((await readChartFile(csvFile(pasted))).error, "");
  assert.equal((await readChartFile(workbook([EMPTY, pasted]))).table.rows.length, 2);
  assert.notEqual((await readChartFile(new File(["x"], "a.pdf"))).error, "");
  ```
  Also: a drawn house template with a table draws that table; `newChartText` without `table` returns the same text as before for every buildable form.
- [ ] **Step 2: Run** `node --test scripts/tests/chart-create-model.test.mjs`. Expected: FAIL, `houseChartText` is not exported.
- [ ] **Step 3: Implement.** A card template returns its own text with the new title. Any other goes through `newChartText` with the template's own form.
- [ ] **Step 4: Run** it again. Expected: PASS, old tests included: they prove the insert dialog's texts did not change.
- [ ] **Step 5: Commit** `feat: a new chart takes a table or a house template as it is`.

### Task 5: The draft: one text, one missing thing

**Files:**
- Create: `src/home/create/draft-model.ts`
- Test: `scripts/tests/create-draft-model.test.mjs`

**Interfaces:**
- Consumes: Tasks 3 and 4; `textFor`, `documentPreview`, `setDesignName`, `documentPreselection`, `storyStartText`, `starterInForce`, `preselectedDesign`, `whiteboardStartText`.
- Produces:
  ```ts
  interface Draft { type: AssetType; name: string; description: string; pickedFolder: string | null;
    diagram: { kind: DiagramKind; startId: string }; document: { choice: DocumentChoiceId; startId: string; design: string | null; file: File | null };
    story: { starter: StoryStarterId; slideKind: string | null; design: string | null };
    whiteboard: { startId: string }; chart: { form: string; arrangement: ChartStarterId; templateId: string | null;
      data: { from: "sample" | "paste" | "file"; table: PastedTable | null; error: string } } }
  type Missing = { what: "loading" | "file" | "data" | "design" | "text" | "name"; reason: string };
  function draftText(draft: Draft, loaded: Loaded, name: string): { text: string; error: string };
  function missingThing(draft: Draft, loaded: Loaded): Missing | null;
  function chooseTile(draft: Draft, tile: Tile, loaded: Loaded): { draft: Draft; say: string };
  function folderFor(draft: Draft, loaded: Loaded): string;
  function previewNote(draft: Draft): string | null;
  function windowTitle(draft: Draft, role: CreateRole | null, folderRole: CreateRole): string;
  ```
  `Loaded` is what the target has returned so far, each part `"loading"`, `"failed"` or its value.

- [ ] **Step 1: Write the failing tests.**
  ```js
  // §9: the first missing thing counts
  assert.equal(missingThing(empty, stillLoading).what, "loading");
  assert.equal(missingThing(fileStart, ready).what, "file");
  assert.equal(missingThing(pasteWithoutRows, ready).what, "data");
  assert.equal(missingThing(storyNoDefault, severalDesigns).what, "design");
  assert.deepEqual(missingThing(empty, ready), { what: "name", reason: "Type a name first" });
  assert.equal(missingThing(named(documentDraft), designsFailed), null);
  assert.equal(missingThing(named(storyDraft), designsFailed).what, "design");
  // §7
  assert.equal(previewNote(cardFormWithData), "Uses example figures. Put yours in after creating.");
  assert.match(previewNote(pieWithTwelveRows), /may not fit: it needs/);
  // §4
  assert.equal(windowTitle(diagramDraft, null, "template"), "New template");
  assert.equal(windowTitle(diagramDraft, "component", "diagram"), "New component");
  assert.equal(windowTitle(storyDraft, "component", "diagram"), "New asset");
  ```
  Also: `draftText` equals today's function for every built-in start of every type; the name, description and added data survive every `chooseTile`; a picked folder the new type refuses falls back to that type's default and an allowed one stays; a new design that cannot draw the chosen story starter moves the starter and returns a sentence in `say`; choosing a refused starter changes nothing and returns its reason; a house template chooses its own form.
- [ ] **Step 2: Run** `node --test scripts/tests/create-draft-model.test.mjs`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** Reasons the concept does not word **(plan)**: "Choose a file first", "Add your data first", "Choose a design first"; a text that cannot be written counts after the design and before the name, with Atlas's own sentence as its reason. A name of spaces only is no name.
- [ ] **Step 4: Run** it again. Expected: PASS.
- [ ] **Step 5: Commit** `feat: one draft decides the new asset's text and what is missing`.

### Task 6: Types, gallery and drawings

**Files:**
- Create: `src/home/create/type-list.tsx`, `gallery.tsx`, `tile-drawings.tsx`
- Test: `scripts/tests/create-gallery.test.mjs` (jsdom, harness as in `create-dialog-name-press.test.mjs`)

**Interfaces:**
- Consumes: Task 3; `KindIllustration`, `DocumentKindIllustration`.
- Produces:
  ```ts
  function TypeList(p: { types: readonly AssetType[]; value: AssetType; onChange(type: AssetType): void }): JSX.Element;
  function Gallery(p: { groups: TileGroup[]; query: string; onQuery(q: string): void; chosenKey: string;
    onChoose(tile: Tile): void; onDone(): void; tilesPerRow: 2 | 3 | null; searchRef: Ref<HTMLInputElement> }): JSX.Element;
  function TileDrawing(p: { tile: Tile; className?: string }): JSX.Element;
  ```
  Slots for tests: `data-slot="create-types"` with `data-type`; `data-slot="create-gallery"` with `data-tile="<key>"`.

- [ ] **Step 1: Write the failing tests.** Types and gallery are one tab stop each; arrows move and choose across chart groups; Enter in search calls `onChoose` with the first hit and then `onDone`, and with nothing typed only `onDone`; the first Esc clears the field and does not reach the dialog, the second does; no hit shows `Nothing matches “zzzz”.`; a refused tile has `aria-disabled="true"` and its reason as its line; fewer than four tiles make two per row; every tile of every type has a drawing.
- [ ] **Step 2: Run** `node --test scripts/tests/create-gallery.test.mjs`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement the two columns.** Radio groups with a roving tab stop. A chart form under two questions shows its ring at both places; only the one the person chose is the checked radio **(plan)**.
- [ ] **Step 4: Draw the tiles** with viewBox `0 0 120 80` and `currentColor`, in the style of `document-kind-illustrations.tsx`: the story starters, the whiteboard starts, and one drawing for each buildable chart form. A house template uses its cover where the product has one, otherwise its form's drawing or a plain board.
- [ ] **Step 5: Run** the test again. Expected: PASS.
- [ ] **Step 6: Look at every drawing** on one harness page in light and dark at tile size, and fix what is unclear in one pass.
- [ ] **Step 7: Commit** `feat: the gallery of the create window`.

### Task 7: The sheet

**Files:**
- Create: `src/home/create/choice-cell.tsx`, `title-block.tsx`, `own-start.tsx`, `sheet.tsx`
- Test: `scripts/tests/create-sheet.test.mjs` (jsdom)

**Interfaces:**
- Consumes: Tasks 1, 4 and 5.
- Produces:
  ```ts
  interface Choice { id: string; label: string; group?: string }
  function ChoiceCell(p: { label: string; value: string; choices: Choice[]; state?: "loading" | "failed";
    onChoose(id: string): void; onPeek(id: string | null): void; onRetry?(): void }): JSX.Element;
  function TitleBlock(p: { draft: Draft; loaded: Loaded; locked: boolean; nameRef: Ref<HTMLInputElement>;
    onChange(draft: Draft): void; onPeek(draft: Draft | null): void }): JSX.Element;
  function Sheet(p: TitleBlockProps & { shown: Draft; onFile(file: File): void; onPaste(text: string): void }): JSX.Element;
  ```
  Slots: `create-preview`, `create-name`, `create-note`, and `create-cell` with `data-cell="start|description|design|slides|data|arrangement"`.

- [ ] **Step 1: Write the failing tests.**
  - The cells of each type are exactly those of §6; a whiteboard has only the name.
  - A cell with one choice is text without a button; eleven choices have a search field in the menu and ten do not.
  - Arrow keys in a menu call `onPeek(id)`; Esc calls `onPeek(null)` and not `onChoose`.
  - A card form shows "Example figures" and no Arrangement; a house template has no Arrangement.
  - "A file" for a document disables Name, which reads "Taken from the file", and hides Design; a dropped file reaches `onFile`.
  - Data that cannot be read shows the reader's sentence in the preview area; twelve pasted rows read "Pasted, 12 rows".
  - Designs: failed reads "Did not load" with Try again; none reads "Plain" for a document, and for a story the preview area names who manages the designs.
  - Review Focus 3: a renderer that throws shows its reason in `create-preview`, and Name can still be typed in.
  - The preview has `role="img"` and a name with the form, the start and the design.
- [ ] **Step 2: Run** `node --test scripts/tests/create-sheet.test.mjs`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** The preview draws `shown`, which is the peeked draft or the draft. Typing in Name redraws after 300 ms **(plan)**; every other change at once. The error boundary resets when the text changes. The preview area has a fixed height, so the title block never moves.
- [ ] **Step 4: Run** it again. Expected: PASS.
- [ ] **Step 5: Commit** `feat: the sheet with the live preview and the name`.

### Task 8: The new window replaces the old one

**Files:**
- Create: `src/home/create/use-create-draft.ts`
- Modify: `src/home/create-dialog.tsx` (body replaced, exported types kept), `src/managed/create-target.ts`, `src/home/story-create-start.tsx`, `src/home/document-create-start.tsx`, `src/whiteboard/create-start.tsx`, `src/managed/story-starters.ts`, `docs/organization-pack.md:307`, `docs/dialect-v2.md:1733`, `docs/component-lifecycle.md:5`
- Test: `scripts/tests/create-window.test.mjs` (create, replaces `create-dialog-name-press.test.mjs`), `create-dialog.test.mjs`, `document-create-from-template.test.mjs`, `managed-document-create.test.mjs`, `story-create-start.test.mjs`, `managed-action-host.test.mjs`, `tree-reorder.test.mjs`, `organization-pack-sweep.test.mjs`, `scripts/tests/helpers/pack-test-kit-exports/surfaces-vite.mjs`

**Interfaces:**
- Consumes: everything above; `CreateDialogProps` and `CreateTarget` as they are.
- Produces: `useCreateDraft(props): { draft, loaded, shown, missing, pending, failure, choose, change, peek, submit }`, and the same `CreateDialog` export.

- [ ] **Step 1: Write the failing tests** with the fake target of today's test, extended to all five types.
  ```js
  // Review Focus 1
  await type(nameField, "Quarterly review"); press(nameField, "Enter"); await settle();
  assert.equal(created.length, 1);
  assert.match(created[0].text, /Quarterly review/);
  // Review Focus 4
  press(nameField, "Enter", { isComposing: true });
  press(searchField, "Enter", { isComposing: true });
  assert.equal(created.length, 0);
  // Review Focus 5
  press(nameField, "Enter"); press(nameField, "Enter"); click(createButton);
  assert.equal(created.length, 1);
  // §14.4
  for (const step of everyChoiceAndBlur) { await step(); assert.equal(alerts().length, 0); }
  ```
  Also:
  - Create without a name is focusable, has the description "Type a name first", creates nothing and moves focus to Name; each other missing thing moves focus to its place.
  - For every built-in start, the created text equals the text the preview received. A diagram is compared through `textFor` with the `WriteInput` the target received.
  - Opening focuses search; with a preset kind, name or role it focuses Name; at 390 px it focuses the window.
  - Cmd or Ctrl with Enter creates from the gallery, and not from an open menu.
  - Esc after peeking at another start creates with the old one.
  - While creating, the fields are locked and nothing closes the window. A failure shows its reason above the folder, keeps every field and returns focus to Create, for all five types.
  - From a catalog entry the link is written in any folder, and not for another type. A preset component role stays in every folder.
- [ ] **Step 2: Run** `node --test scripts/tests/create-window.test.mjs`. Expected: FAIL on the title "New asset".
- [ ] **Step 3: Implement.** `submit` computes the text from the current draft, never from the delayed preview, and takes a lock in a ref before its first `await`. The folder is `FolderPicker` in a gray plate with its trail as the tooltip.
- [ ] **Step 4: Run** it again. Expected: PASS.
- [ ] **Step 5: Remove what lost its reader** (§12): the YAML disclosure, `KIND_COPY`'s facts and notes with `erd.createNote`, the placeholder list with `storyPlaceholders` and its labels, Cancel, the shortcut button, `useTouchAfterPress`, the helper sentences, the old pickers, and `nameHint`, `savesAs` and `location` on the targets. Before each, `git grep` the name in `src`, `server`, `mcp`, `scripts`, `tests` and `docs`; what another screen reads stays. `chart-create.tsx` stays for the insert dialog.
- [ ] **Step 6: Update the tests and docs listed above.** A test changes the name it looks for, never what it proves. Delete only the two strip tests in `create-dialog.test.mjs` and the three error tests that Step 1 replaces.
- [ ] **Step 7: Run, one after another:** each test file listed, `pnpm typecheck`, `node scripts/audit-ui.mjs`, `pnpm words:check`, `pnpm planning:check`. Expected: each passes.
- [ ] **Step 8: Commit** `feat: the create window shows what you will get`.

### Task 9: The browser proof

**Files:**
- Create: `scripts/tests/helpers/create-window.mjs`
- Modify: `scripts/tests/managed-e2e-browser.mjs`, `helpers/whiteboard-create-walk.mjs`, `helpers/chart-create-walk.mjs`, `story-starters-browser.mjs`, `design-picker-browser.mjs`, `settings-browser.mjs`, `managed-ux-readiness-walk.mjs`, `tests/design-picker/main.tsx`, `tests/story-create/create-harness/harness.tsx`

**Interfaces:**
- Produces: `createWindow(page): { dialog, type(type), tile(key), search(words), cell(name, option), name(text), folder(trail), create() }`, used by every walk that creates something.

- [ ] **Step 1: Write the helper** and move the 17 walks to it: `parityWalk`, `documentWalk`, `documentTemplateWalk`, `researchBundleWalk`, `imageAssetWalk`, `whitepaperWalk`, `customerStoryWalk`, `createDialogWalk`, `createTemplateWalk`, `searchModalWalk`, `escapeLayersWalk`, `fileImportWalk`, `publicEditWalk`, `storyStartersWalk`, `designPickerWalk`, `whiteboardCreateWalk`, `chartCreateWalk`. Where a walk read the YAML in the dialog, it now reads the saved text from the server.
- [ ] **Step 2: Extend `createDialogWalk`** with §14:
  - At 1456×821 the window's box and Name's top and left are equal for all five types.
  - Keyboard only: type "waterfall", Enter, a name, Enter; the chart opens.
  - For each type, the saved text is the previewed one; another design changes the picture of a document and of a story.
  - At 390×667 all five types are created, and `document.documentElement.scrollWidth` is 390.
  - A screenshot of each type in light and dark, on desktop and phone.
  - Closing returns focus to the control that opened the window.
- [ ] **Step 3: List the checks with a time estimate for each**, then run the 17 steps by name in small groups: `pnpm gate --walk -- --only createDialogWalk,createTemplateWalk`, and so on. Expected: each passes. After a fix, run only the failed step again.
- [ ] **Step 4: Run the four browser scripts** listed under Files, one after another, and `create-preview-browser.mjs`. Expected: PASS.
- [ ] **Step 5: Look at all 20 screenshots** beside the [prototype](./create-dialog-prototype.md): one accent control, one border, no text cut off, readable without colour. Check reduced motion and the phone with its keyboard open by hand. Fix in one pass.
- [ ] **Step 6: Hand over.** Tick the item's milestones with their evidence, write the log, make one squash commit on main's head, and send READY to the supervisor with the SHA and what ran. Say that the server on port 6181 needs a restart after landing. The full walk is the supervisor's, as the proof that concludes the item.

## Coverage

| Concept | Task |
| --- | --- |
| §4 window | 2, 5 (title) |
| §5 gallery, search | 3, 6 |
| §6 sheet | 5, 7 |
| §7 file, own data, house template | 4, 5, 7 |
| §8 previews | 1, 7 |
| §9 states | 5, 7, 8 |
| §10 keyboard, phone | 2, 6, 8, 9 |
| §11 entry points | 8 |
| §12 removals | 8 |
| §14 acceptance | 8, 9 |

# Citations

- [Create dialog concept: the live sheet](./2026-12-08-create-dialog-concept.md) and its [prototype](./create-dialog-prototype.md).
- `src/home/create-dialog.tsx`, `src/home/starters.ts`, `src/home/document-create-start.tsx`, `src/managed/story-starters.ts`, `src/whiteboard/create-start.tsx`, `src/chart/chart-create.tsx`, `src/chart/chart-create-model.mjs`, `src/chart/chart-upload.mjs`, `src/shell/dialog-shell.tsx`, `src/shell/dialog-sizes.ts`, `src/managed/document-export/print-document.tsx`, `src/managed/remembered-pages.ts`, read at `11a1f3258b`.
- `scripts/tests/create-dialog-name-press.test.mjs`, `scripts/tests/managed-e2e-browser.mjs`, `scripts/tests/helpers/chart-create-walk.mjs`.
- `.claude/rules/ui-controls.md`, `.claude/rules/one-hosted-ui.md`, `.claude/rules/experience-and-publishing.md`.
