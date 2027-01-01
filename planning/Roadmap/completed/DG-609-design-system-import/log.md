# Start a design system from DESIGN.md, PowerPoint or PDF Update Log

## 2026-12-31

* **Retirement check** on ccf6e810b. Milestone 1: round-trip tests in `scripts/tests/design-md.test.mjs` and the mapper test in `managed-design-import.test.mjs` (unit, run one file at a time on ccf6e810b, 2026-12-31, all passed); database test "DG-609 a DESIGN.md import into a folder keeps colours, type and scale" in `hosted-folder-design-systems.test.mjs` (test on main, green in the recorded `--db all` at 497cf479b).
* **Milestone 2**: colours, fonts and logos from the master are imported (`scripts/tests/design-import-pptx.test.mjs`, and "a PowerPoint import reaches the real deck reader of the format table" in `managed-design-import.test.mjs`; unit, run one file at a time on ccf6e810b, 2026-12-31, all passed). Layouts are not: `server/managed/design-import-pptx.mjs` lists their names as "Check this" marks only and the draft keeps no layout data.
* **Slide layouts moved** to [DG-652](/Roadmap/completed/DG-652-design-import-slide-layouts/item.md) and milestone 2 reworded (a move by the supervisor session, 2026-12-31, not a drop by the owner; the owner asked the same day for slide layouts to be built). Where a design system keeps layouts is an open design question, and the same file can already be imported as a story template over HTTP and MCP (`importStoryTemplate`; no browser screen calls it).
* **Stays active** until DG-608, its dependency, is retired.
* **Milestone 3**: `scripts/tests/design-import-pdf.test.mjs` (every value carries one check) and `managed-design-import.test.mjs`, unit, run one file at a time on ccf6e810b, 2026-12-31, all passed; database test "DG-609 open marks block publishing until a person confirms them; a save keeps them" (test on main, recorded green at 497cf479b).
* **Milestone 4**: "import calls the import service with the file as the route takes it" and the refusals in `scripts/tests/managed-mcp-design-area.test.mjs`, unit, run one file at a time on ccf6e810b, 2026-12-31, all passed. Each test and product file named above is unchanged since 497cf479b (`git log 497cf479b..HEAD`).
* **Moved** to DG-456: a real PDF guide with the convert service, and a real customer PowerPoint master.
* **Design imports over 5 MiB** are [DG-651](/Roadmap/DG-651-design-import-large-files/item.md); its first milestone confirms the need on a real customer master.
* **Gaps**: the refused row's "Confirm reading again" has no test, and no walk step covers the PDF import.

## 2026-12-20 — Decision (owner, colours equal to the start)

- Owner decision 2026-12-20: colours in an imported file that already equal the starting design are left as written, so an export followed by an import changes nothing; a file that sets a new accent still moves the highlight with it. The round-trip database case now also expects the new system's slide steps as started: the built-in base has no story design, so its file names no slide step, while every new design system starts with one (DG-548).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05, DC-07. 2 moved or dropped step(s) ticked. (task board waived)

## 2026-12-20

* **Progress**: started stacked on DG-608 (wp/DG-608 fad1a8ae0, which holds DG-607 and DG-611), orchestrator's go of 2026-12-20; owner decision 2026-12-06 allows stacked dependents. Contract numbers are placeholders (tool contract 5.999.0, API contract 1.999.0); real numbers are set at landing.
* **Decision**: how an import becomes a design system, lead decision 2026-12-20. An import starts a design system exactly as "Empty, from Base" does (the same start, in a folder or as a draft of an official one, the same name checks and refusals), with the imported values written into its texts. Nothing else is created on import. The imported file is not stored; only the texts and the pictures taken from it are.
* **Decision**: where the "check this" marks live, lead decision 2026-12-20. They are a list in the design system's own text (the package YAML), one entry per extracted value, naming the part, the value and where in the file it was found. The server refuses to propose or publish a system while the list has an entry, in the one review step both paths share, so a folder system that publishes without review still cannot publish an unchecked value. An entry is removed only by the person confirming it (a confirm request for people who may edit the system); an ordinary text save may neither add nor drop entries, through the app or MCP. Option B, a separate table, was not taken: it needs a migration and a second source of truth beside the YAML that already travels with the draft.
* **Decision**: which imports carry marks, lead decision 2026-12-20, from owner decision 2 of 2026-12-19. DESIGN.md maps directly to roles and carries no marks; what it cannot read is listed in the import report. Every value taken from a PowerPoint or a PDF carries a mark. A PDF is read through the convert service (DG-388); where that service is not set up, a PDF import is refused with its existing reason.
* **Decision**: MCP, lead decision 2026-12-20. The design tool gains an import verb (DESIGN.md text, or a PowerPoint or PDF file) with the same start, rules and marks, and its read answers the open marks. Confirming a mark stays a person's act in the app and is recorded as an MCP exclusion in the contract (owner decision 2026-12-05: an assistant stops at a proposal and a preview).

## 2026-12-19

* **Initialization**: Created roadmap item [item.md](item.md).

## 2026-12-20 — Decision (builder, D1)

- Import route `POST /api/v1/design-systems/imports` (operation `importDesignSystem`), beside the other design-system routes, rather than a new `CreateDesignDraft` branch: the body carries a file of up to 5 MiB and needs its own byte bound, report and refusals. It answers `{ system: DesignDraft, report }`, 201.
- Confirm route `POST /api/v1/design-drafts/{documentId}/checks/confirm` (operation `confirmDesignChecks`), body `{ keys: [{part, key}] | "all", expectedRevisionId? }`, 200 with the new document ETag; no If-Match, since the confirm names its marks. Refused for a personal API key (a person's act).
- The request's name and label win over the file's; the version starts at 1.0.0. Rules go into the theme text as comment lines (Atlas applies none). Document and diagram type steps are reported, never written (Atlas fixes them).
- Statuses: `import-unconfirmed` 409 conflict, `import-checks-confirm-only` 400 invalid-request, `import-format-unavailable` 422 validation-failed. A file past its bound is 413 payload-too-large, a file a reader cannot read 422 validation-failed.
- `sameChecks` compares `from` too: a save may not reword a mark.
- The person, place and names are decided (`startAllowed`, the check `startPackage` makes) before the file is read; a refused import reads nothing and stores no picture.
- A member design of a package cannot be proposed alone (`design-package-member`, DG-547), so the submit gate on the package's text covers imported member themes.
- MCP: the design read answers open marks as `checks` on the whole-text read of a design package (the part that fits: a system with marks has never been published, so its overview is not where they live).

## 2026-12-20 — Known gap (orchestrator's call)

- The import file stays at most 5 MiB decoded, carried as base64 in a JSON body (the 8 MiB JSON route bound). Larger decks need streaming uploads, which is a later item.

## 2026-12-20 — Decision (builder, D1 continued)

- MCP `design` verb `import` takes `newPackage {name, label}` (the draft verb's own argument), `folderId`, `basedOn`, `designMd` (the DESIGN.md text) and `file {format: pptx | pdf, data}`, not the route's flat `format`, `name`, `label` and `text`: those names are already the design tool's arguments with other schemas (preview's `format`, artwork-add's `name`, write's `text`), and one tool cannot hold one name twice. The tool builds the route's body from them.
- A file past its bound answers `request-too-large` (413), not `payload-too-large`: the platform's other 413s (the app's body limit, template imports) and the MCP code set use that code, so HTTP and MCP answer the same known code. Supersedes the 413 code in the decisions above.
- The import's picture store is a service option (`storeImportedPictures`, empty by default): deliverable D2's seam, and what lets a test prove a refused import stores nothing.
- `import` is not a long call yet and uses the generic retry key, as `draft` does; the lead decides `longCall` when the PDF reader (convert service) is wired.
- A personal API key's confirm is refused as not-found, as a key's other person-only requests are (Home, design transfers): `forbidden` has no route mapping and would have answered 503. The MCP hint and the contract text say the checks come on the read without part.

## 2026-12-20 — Decision (builder, D5)

- The format table now holds all three readers: `pptx` is the deck reader (in process), `pdf` reads the file through the deployment's convert service (the same one the file import uses), then the brand guide reader. The composition hands the content services that convert service.
- Pictures are stored in the theme artwork store (the same store as a theme's uploaded artwork), inside the start's own transaction, before the documents; the theme's save check counts them as held. Only pictures the theme text names are stored, each once; each new one gets a `theme-artwork.upload` audit row on the new theme. A start refused at any point, early or late, leaves no picture behind. Bounds: at most 24 pictures and 32 MiB together, each within its kind's size, an SVG inert, a raster picture a real PNG, JPEG or WebP; a picture left out is reported as not imported.
- Convert refusals keep the service's own answer, as the file import gives them: no usable service 503 `convert-unavailable` (not retryable, no Retry-After), a timeout 503 `convert-timeout`, a busy service 429 `capacity-exceeded` (both with Retry-After 30), a protected or empty file 422 `convert-encrypted` or `convert-no-content`, a service fault 500 `convert-failed`. Only bytes that are no PDF (the client refuses them before sending) are the file's 422 `validation-failed`, and the service's 415 is too, since the operation declares no 415.
- A reader's own refusal keeps its status and its words (they name the bound: too many layouts, too many pictures, pages); only a raw file past 5 MiB has the "larger than 5 MiB" sentence.
- A brand guide PDF gets 25 seconds to convert (the file import allows 120) and at most 120 pages, checked on the answer since the protocol carries no page limit. The client cuts the call at 40 seconds (deadline plus its transfer margin); the import route waits up to 55 seconds.
- MCP: the `import` verb is a long call (45 seconds), so a PDF's convert answer reaches the assistant rather than `timed-out`. A busy convert service answers `limit-reached` with its own hint, not the read budget's.

## 2026-12-20 — Known gap (orchestrator's call, D4 marks)

- The "Check this" marks, their Confirm buttons, "Confirm all" and the one count sit on the design system's own page (the package page), the one view that holds the package text. A design system with open marks cannot be published, so the published system's colour, type, logo, slide and overview pages never carry one and the published read gets no `checks` field. The theme editor's own rows (colours, type, logos) show no mark yet: that view reads the theme, not the package text. Marking those rows is a follow-up, to be named when this item retires.
- The browser walk step `designImportWalk` (written 2026-12-20, not yet run) proves a DESIGN.md import and a PowerPoint import: the deck is built from code (`helpers/presentation-deck.mjs`, about 6 KB) and uploaded in the dialog, the package page shows the Check this marks with one count, Submit package is blocked while marks are open, and Confirm all clears marks, count and block. A PDF import is proven by unit and database tests only (it needs the convert service).

## 2026-12-20 — Known gap closed (builder, D7: marks on the theme editor's rows)

- Supersedes the "theme editor rows show no mark yet" sentence of "Known gap (orchestrator's call, D4 marks)". A theme draft's page (the editor a person opens on an imported system's theme draft) now draws the same gray "Check this" badge (fill, no border) and the bare Confirm icon button ("Confirm <value name>") on the row of each open mark: a colour role, the heading and text fonts, the primary and inverse logo, and an artwork piece. A mark of scale steps, layouts or the brand name has no row in that editor, so it stays on the package page only.
- The marks are not in the theme draft's text but in its package draft's. The page reads them with requests that already exist: the draft's package answer (`getDesignDraftPackage`) names the package draft and its head, `getRevision` gives its text, `readPackageChecks` (the package page's reader) takes the marks, and a Confirm is the package page's own `confirmDesignChecks` on the package draft with that head as `expectedRevisionId`. No server change. After a confirm the page reads again, so the row's mark goes; the package page reads its own text on every visit, so its count follows.
- The count and "Confirm all" stay on the package page only; the editor adds no second count or banner and no new accent. Rows reach the marks through a context (`src/design/row-checks.tsx`), so a theme editor outside the draft page draws nothing extra. Which mark belongs to which row: `src/design/row-checks-model.ts` (a type use of Headings, Heading, Display or Titles is the display font and Text, Body, Body text or Copy the body font, as the import files them; a light logo is the primary, a dark one the inverse).
- Shown only to a person who may change the draft (the same read the impact line makes); a reader sees none on the editor and still sees them on the package page.
- Tested: `scripts/tests/design-row-checks.test.mjs` (row model and a rendered colour row). Fonts, logos and artwork rows share the same component and model but are not rendered in a test; no browser run.

## 2026-12-20 — Tests added (builder, D9)

- Supersedes the last sentence of "Known gap closed (builder, D7)": the heading font, text font, primary logo, inverse logo and artwork rows now have rendered tests in `scripts/tests/design-row-checks.test.mjs`. Each draws the mark and a Confirm button whose click hands over that row's mark, draws the mark without the button when the person may not confirm, and draws nothing without a mark. Removing the row's mark line in the theme editor or the artwork card fails them (tried for both).
- The walk step `designImportWalk` now also opens the imported system's theme draft while marks are open, checks that a row shows a mark, confirms that row, and checks that its mark is gone while the package keeps one mark fewer (and at least one). Written, not run: no browser or walk was started.

## 2026-12-20 — Fix (builder, D9: artwork marks keyed by the theme's slug)

- The PowerPoint reader keys an artwork mark by the picture's store slug (`master-hero`), but the theme names the piece by the slug its label gives (`hero`), so the mark never met its row. The mapper's checks loop (`design-import.mjs`) now rewrites an artwork mark's key to the slug the theme gave the stored piece, before the duplicate check, and drops a mark whose picture was left out (that skip is already reported). Other parts are unchanged (logo marks are keyed by ground).
- Tested in `scripts/tests/managed-design-import.test.mjs` (the new case fails without the fix and passes with it). The walk imports its deck with a real contrail picture (`deck({ realContrail: true })`; the default deck and the unit tests' counts are unchanged) and expects a mark on the theme editor's Artwork card. Written, not run.

## 2026-12-20 — Fix (builder, D9: a refused row Confirm reads again)

- `use-theme-checks.ts`: when a row's Confirm fails (a 409 after a newer save of the package), the hook now reads the package again as well as showing the error, so a mark that is already gone does not stay on the row. Read only: no test reaches the hook cheaply (it needs the managed client and a mounted page); the walk's row Confirm covers the success path.
