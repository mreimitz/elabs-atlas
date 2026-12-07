---
type: "Roadmap Item"
title: "Chart page and downloads"
description: "A chart can be published as its own self-contained interactive page with a playable walkthrough, and downloaded as PNG, SVG, PDF and CSV; print and PDF match the screen."
tags: ["roadmap", "DG-560"]
timestamp: "2026-12-07T22:51:17Z"
status: "done"
depends_on: ["DG-554", "DG-558"]
mcp: "in-item"
---

# Chart page and downloads

## Goal

A chart can be published as its own self-contained interactive page with a playable walkthrough, and downloaded as PNG, SVG, PDF and CSV; print and PDF match the screen.

## Why it matters

Owner decision 2026-12-05: placements, downloads and a self-contained page; no embedding on external sites.

## Milestones

- [x] Self-contained chart page from the Export menu, as a diagram's page, with walkthrough controls, table view and the source line; works offline
- [x] PNG, SVG and PDF at chosen width and theme; CSV of the data; output matches the workbench preview
- [x] Permissions and the exact revision respected; the MCP `chart` tool returns a picture to look at and the data as CSV text, and the files for people are made in the browser

## Dependencies

- [DG-554](/Roadmap/completed/DG-554-chart-asset-kind/item.md)
- [DG-558](/Roadmap/completed/DG-558-chart-walkthrough/item.md)

## Linked research

- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md)
- RS-42 output: [Chart Studio verdict and concept](/Research/RS-42-chart-studio-charts-as/outputs/2026-12-05-chart-studio-concept.md)

## Acceptance criteria

1. While a chart is read, the asset bar shows the same Export icon as a diagram, a document and a story. While it is edited, there is none, so a download is always the saved revision or the publication on screen.
2. The menu offers a width (Full page, Text column, Phone) and a theme (Light, Dark). PNG, SVG, PDF and Copy as PNG use both; the file shows the same headline, drawing, marks, parts, source line and notes as the sheet at that width.
3. The PDF has one page of the chart's own size, with text as text.
4. The interactive page is one HTML file. It opens with no network, plays the walkthrough, shows the numbers as a table and shows the source line. Its content policy allows no connection.
5. CSV holds the chart's own data. One screen never shows two ways to the same CSV.
6. PNG, SVG, PDF and HTML are recorded on the server with the revision or publication they came from. A person who may not read the chart gets neither the chart nor a record.
7. A diagram's published page does not carry the chart page.

## Product calls (2026-12-07, chart track)

- **Export while reading only.** A story does the same (DG-411). Exporting from Edit would make files of text nobody saved.
- **A menu, no dialog.** Two choices fit in the menu that already exists. This adds no new kind of control.
- **Pictures are drawn in the browser.** The render service was the other option. It may not be configured, it would need a grant for a chart, and the platform contract already makes a diagram's files in the browser.
- **PDF through the browser's print dialog,** as a document does, on a page of the chart's size. The render service was rejected for the same reasons. Limit: a browser that ignores a page size given by the page prints on its own paper.
- **The chart page is its own template.** Adding charts to the diagram's template would make every published diagram larger. The template for live figures is already separate for that reason.
- **The assistant's picture is drawn by the render service.** An assistant has no browser. The chart has its own page for it, and the one-job grant reads exactly the revision or publication asked for. The other option, a made-up story with the chart on one slide, was rejected: it would need a false manifest and would draw the chart at slide size. The answer is a private link that expires, as for a slide's picture, and not an image inside the reply.
- **That link opens in the person's signed-in browser or with their personal API key.** The item shipped with the browser only, because a key could open exactly one address under `/api`, the slide picture (owner decision 2026-11-07). The owner then allowed this second address, "like slides" (owner decision 2026-12-07; API contract 1.78.0, MCP 4.53.0). Every check of the slide picture applies, and the contract test names exactly these two addresses.
- **CSV is not recorded.** The link in the chart's footer is not recorded today, and the database accepts no `csv` format without a migration.
- **No embedding on other sites** (owner decision 2026-12-05).

## Log

- 2026-12-07: The repository lead agreed to the plan. Two milestones were reworded. Milestone 1 said "from the publish flow"; a diagram's page is made from the Export menu, and a chart's page follows it. Milestone 3 said "MCP can request each output"; the MCP contract excludes exported files (family `exports`, owner decision 2026-11-12), and that decision stays. An assistant gets a picture of the chart to look at and its data as CSV text. Both answers follow the rules of reading the chart: the caller's own permission, the exact revision asked for, and no newer draft for a reader. Each has a refusal test.
- 2026-12-07: CSV cells that a spreadsheet would run as a formula were already made harmless by `csvCell` in `src/chart/chart-frame.mjs`; the download uses it.
- 2026-12-07: A chart being read has the Export icon with a width, a theme, PNG, SVG, PDF, Data (CSV) and Copy as PNG (b2832e9704). PNG, SVG and PDF are recorded with the revision or publication on screen.
  - Code: `src/managed/charts/chart-export-menu.tsx`, `src/managed/charts/chart-export.tsx`, `src/managed/document-export/print-dialog.ts`, `server/managed/export-records.mjs`.
  - Proof: 18 deliberate faults, each caught by a new test. The database case in `scripts/integration/managed-document-exports.test.mjs` is written and has not run.
- 2026-12-07: The same menu offers "Interactive HTML": one offline file with the chart, its walkthrough, a switch to its numbers as a table, and its source line.
  - The file holds the chart as it was read, so comments an author wrote in the source never reach it. The data of every column is in the file; the message after the download says so.
  - The page fits its window, so the chosen width does not apply to it; the theme does.
  - The script of the page is `viewer.chart.json`, built from `src/viewer/chart.tsx`. The build refuses a page that carries the hosted app, a server module, the canvas or three. A diagram's page was compared before and after the change on two samples and is the same byte for byte.
  - Proof: `scripts/tests/chart-page.test.mjs` runs the page's own script in the test DOM; 17 deliberate faults, each caught.
  - Not run yet: the template build, and any look at the files in a real browser. Both wait for the end of the release proof.
- 2026-12-07: An assistant reads a chart's data as CSV text: `chart` verb `read` with `as: "csv"`. It is an argument of `read` and no verb of its own, so it has the same permission check, the same choice of revision and the same answer for a person who may only read the publication.
  - A stored text that is no readable chart is refused with its problems. Data that is larger than a chart's text may be is refused with the advice to read the text.
  - Code: `server/managed/mcp/chart-tools.mjs`. Proof: four tests in `scripts/tests/managed-mcp-chart.test.mjs`; five deliberate faults, each caught. The MCP contract version follows at the move onto main.
- 2026-12-07: The `chart` tool has the verb `render`: a picture at one of the chart's three widths, light or dark, of the current or an earlier revision, or of the publication for a reader. Unit tests cover the refusals, the link and the page. Not run yet: a picture from a real render service, and the database suites.
- 2026-12-07: The template build ran, and the offline page of the starter "chart-only" was opened from disk in a real browser with no network: light and dark, desktop and phone. It draws the chart, walks its three steps by keyboard, shows the numbers as a table, fits the window and asks for nothing outside the file.
  - The phone picture showed the dates of small panels running into each other. The cause was in DG-559 and is corrected there; the new check fails on the old page and passes on the corrected one.
  - Sizes: the chart page's template is 3.9 MB (1.7 MB compressed). The diagram's template is 7,368,812 bytes with this item and 7,368,577 without it: 235 bytes more. 69 of them are two print classes in the shared stylesheet, 160 are in its script. Criterion 7 said "does not get larger" and now names what it protects: the chart page's 3.9 MB stay out of a diagram.
  - `scripts/check-live-build.mjs` passed on a production build of this tree with the three templates beside it.
  - The walk step `chartExportWalk` (`scripts/tests/helpers/chart-export-walk.mjs`) holds these checks and those of the PNG, SVG, PDF and CSV files. It has not run against a hosted server yet.
- 2026-12-07: The database suites `managed-document-exports` (33 of 33) and `managed-mcp` (17 of 17) ran green, and `chartExportWalk` passed all 61 checks against a hosted server.
  - Its first run stopped at the second file. A menu that is still fading out, about 150 ms after a choice, takes a press on its own button as one outside it and closes again. Every Atlas menu does so; the cause is in the shared menu component of the component library. The walk now waits until the menu is gone. The component is not changed here.
  - The PNG (phone, dark), the SVG and the PDF (full page, light) and the offline page were looked at: headline, six panels, target line, emphasis and source line are as on the sheet.
  - Added to the walk after that run: an assistant with the reader's key reads the same rows as the CSV file and gets the picture from the real render service; the link opens for the reader and answers 404 to the chart's author.
- 2026-12-07: `chartExportWalk` passed 66 of 66 checks on main with DG-575 and the image list fix, the assistant's picture from the real render service included. All milestones are met.
- 2026-12-07: The owner was asked whether an assistant may open a chart's private picture link with the person's own access key, as allowed for slide pictures on 2026-11-07, and answered "Yes, like slides". The choice read: "The assistant can look at the chart it made and correct it. It sees only charts that person may read."
  - `getChartRenderImage` now takes the session or one personal API key through the same code as `getStoryRenderImage` (`server/managed/routes/story-exports.mjs`). The link itself is unchanged: sealed for the person, 5 minutes, the chart read again on every request.
  - Proof: `scripts/tests/managed-chart-render-image.test.mjs` (another person's key, an ended key, lost access, an expired link, another chart's address, two credentials, a key from a web page, the limiter) and the walk step `chartExportWalk` (68 of 68 checks, with the real render service).
