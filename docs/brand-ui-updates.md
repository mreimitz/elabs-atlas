# Updating brand-ui in Atlas

Atlas pins its brand-ui packages to one exact version. Keep `src/compat/` and `patches/` until a reviewed package release replaces the specific APIs and fixes they provide.

The editor patch (`patches/@elabs-ai__components-editor@6.1.0.patch`, DG-157) keeps the Markdown editor's slash menu inside the window: without room below the caret line it opens above the line, and if it fits on neither side it takes the roomier side and scrolls. Remove it once a package release places the menu inside the window itself.

The charts patch (`patches/@elabs-ai__components-charts@6.1.0.patch`, DG-555) draws a stacked area on the value axis beside it. The published package makes that axis for the single values and builds a second scale for the stack in `Area`, so a stack of 160 stood at the label 100. Atlas gives the axis the range of the sums (`stackDomain` in `src/chart/chart-value-scale.mjs`, for chart sheets and for chart blocks in documents), and with the patch a stack on the zero line uses the chart's axis when that axis spans it; every other case is as published. Remove it once a package release does this itself; `scripts/tests/chart-stacked-area.test.mjs` fails without it.

The same patch corrects stacked bars (DG-557). The published package has two ways to place the parts of a plain stack (`stacked`). The quick one is right only for standing bars with amounts of zero or more: lying bars were drawn one behind the other instead of on each other, a negative amount pulled the next part over its neighbour, and a value stood at the end of the bar instead of in its part. With the patch such a stack takes the package's second way, the layout it already uses for percent and middle-line stacks, and keeps its rounded end there. A standing stack of positive amounts without values is drawn as published. This also corrects the older chart blocks in documents, which draw from the same package. Remove it once a package release does this itself; the three measuring tests in `scripts/tests/chart-stacked-bars.test.mjs` ("every part of a stack …", "a lying stack in a document's own chart block …", "a value stands in the middle of its own part") fail without it.

The same patch also keeps a waterfall inside its drawing (DG-557). The published package takes the range of the value axis from the upper edge of each bar only, so a bar that went below zero could run over the names of the steps. With the patch the lower edge counts too; a waterfall that stays above zero is drawn as published. Remove it once a package release does this itself; "a waterfall that goes below zero …" in `scripts/tests/chart-lying-bars.test.mjs` fails without it.

The same patch also makes a still drawing stand at once (DG-557). Atlas asks for one with the package's own `StaticChartPreviewProvider`: board pictures, exported files, print, less motion, and a chart while it is edited. The published package stops only some entrances there, so a radar, funnel, pace, pie, donut, gauge, ring, candlestick or scatter chart still grew for one to two seconds, and the cells of a heat grid or calendar faded in one by one. With the patch nothing grows or fades in inside that provider; outside it every entrance is as published. Remove it once a package release does this itself; "no frame for longer than the quiet time …" and "the forms that grow or fade in on a page stand at once in a picture" in `scripts/tests/whiteboard-tiles-draw.test.mjs` fail without it.

The same patch also lets a waterfall set one step apart (DG-563). The package's automatic chart hands every other family the selection states of a host, which grey the marks a story leaves out; for the waterfall it dropped them, although the waterfall itself paints them. With the patch it passes them on, so a waterfall with no step set apart is drawn as published. Remove it once a package release does this itself; "a heat grid sets one cell apart, a waterfall one step" in `scripts/tests/chart-emphasis-drawing.test.mjs` fails without it.

## 6.0.0 adoption (2026-10-01)

Atlas pins its five component packages and CLI to 6.0.0. The [flow release notes](https://github.com/mreimitz/elabs-components/releases/tag/%40elabs-ai%2Fcomponents-flow%406.0.0) add the node card, port, tone, type, and edge primitives used by Atlas, so `src/compat/flow/index.ts` now forwards the published package. The local flow source remains for comparison, while the definition module, Monaco worker setup, and dependency patches remain active pending separate reviews.

The [UI release notes](https://github.com/mreimitz/elabs-components/releases/tag/%40elabs-ai%2Fcomponents-ui%406.0.0) add `@elabs-ai/components-ui/definition`, improve theme transition handling, and expand chart locale and zoom behavior. The [tokens release notes](https://github.com/mreimitz/elabs-components/releases/tag/%40elabs-ai%2Fcomponents-tokens%406.0.0) make saved motion preferences effective on first render. Atlas does not use the chart package, and its diagram dialect still uses the local definition implementation.

The full `pnpm check` passes. An example diagram was inspected in Bright and Dark, with Dark retained after reload.

## 6.1.0 adoption (2026-12-20)

Atlas pins all nine packages (`ai`, `charts`, `cli`, `data`, `editor`, `flow`, `icons`, `tokens`, `ui`) to 6.1.0. The release notes list one real change, a charts minor: `DensityScatterChart` takes `shapeBy.colors`, a fixed colour per value of the shape column. Atlas does not use that chart. The other packages list only dependency bumps or "No changes". A comparison of the published 6.0.0 and 6.1.0 files confirms this: `ai`, `data`, `editor`, `flow`, `icons`, `tokens` and `ui` differ only in `package.json`. The CLI differs in its manifest, its definitions and its MCP script, for the new chart exports. The charts package was rebuilt, so its bundle file names changed.

Compatibility decisions:

- **Editor patch: kept, unchanged.** The editor's files are byte-identical, so the slash menu still needs it. It is renamed to the new version.
- **Charts patch: kept and ported.** Each of its twelve hunks finds its unchanged original text in exactly one 6.1.0 bundle file; five of the seven files have new names. The ported patch changes exactly the same lines. Because the original text is still there, 6.1.0 has not fixed any of the behaviours the patch corrects.
- **`src/compat/`: kept.** The flow and UI packages are unchanged.
- **Tokens:** the token list is unchanged. `pack/*/theme/tokens.generated.json` and the theme schema now name the 6.1.0 contract.

U1–U3, the upstream asks recorded in DG-148, are still absent from the 6.1.0 editor.

## Refresh the agent tools

The official Claude Code plugin is `brand-ui@brand-ui` at project scope. Its skills include `brand-ui`, `brand-ui-migrate`, `brand-ui-audit`, and `brand-ui-update-theme`. The last skill updates a brand theme from new brand material; it does not upgrade npm packages.

The project `.mcp.json` connects the hosted `info`, `search`, `docs`, and `tokens` tools. The plugin's bundled stdio MCP expects the library source checkout, and its Storybook MCP needs a running Storybook; Atlas uses the hosted MCP and the installed CLI. Codex has the same official plugin and a `brand-ui-hosted` MCP connection in the local user configuration. Restart an already open agent session after refreshing plugins.

```sh
claude plugin marketplace update brand-ui
claude plugin update brand-ui@brand-ui --scope project
codex plugin marketplace upgrade brand-ui
codex plugin add brand-ui@brand-ui
```

## Adopt a published package release

Choose one published version and confirm that all six Atlas packages exist at that version before updating. The CLI must match the component version so its `search`, `docs`, and `audit` use the corresponding manifest. Because Atlas pins exact versions, an ordinary `pnpm update` within the existing range will not move them.

```sh
pnpm up @elabs-ai/components-cli@X.Y.Z \
  @elabs-ai/components-editor@X.Y.Z \
  @elabs-ai/components-flow@X.Y.Z \
  @elabs-ai/components-icons@X.Y.Z \
  @elabs-ai/components-tokens@X.Y.Z \
  @elabs-ai/components-ui@X.Y.Z
pnpm exec brand-ui info
pnpm check
```

Replace `X.Y.Z` with the selected published version. Review the release notes and real props through MCP `docs` or `pnpm exec brand-ui docs <Component>` before changing call sites. Compare each compatibility module and patch with the new package, remove only code made redundant by verified package behavior, then repeat the checks and inspect affected screens in light and dark. Stop at a reviewable diff if a package API, patch, or visual behavior needs adaptation. The existing browser scripts that set `brand-ui-theme` need alignment with the app's theme storage key (`<theme.storagePrefix>-theme`) before they can serve as two-theme release evidence.

## Charts and data packages (DG-162, 2026-10-18)

Atlas adds `@elabs-ai/components-charts` and `@elabs-ai/components-data` at exactly 6.0.0, the same version as the other component packages, with no patch or override at the time (the charts patch above came with DG-555); include both when adopting a later release. The document data table block draws the published `DataTable` from the data package on screen (sorting, paging, compact density), and Tailwind scans its distribution through an `@source` line in `src/index.css`. On paper the block is a plain table with every row, because the print view has no controls.

The chart block does not draw the published chart components. They measure their container and animate their marks (visx and motion), so the same data does not give the same drawing in the editor, the paged view and the PDF. Atlas draws one deterministic SVG in-house (`src/document-editor/blocks/chart-svg.tsx`) with the brand chart tokens (`--chart-1` to `--chart-12`, `--chart-foreground`, `--chart-grid`), so a theme change still follows the brand. The charts package stays installed at the pinned version for a later screen-only use; revisit this choice if a release offers a static, unanimated render.
