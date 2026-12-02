# Live figures: assembly, hero response, turn and zoom Update Log

## 2026-12-02

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-02, DC-06. 0 milestone(s) ticked. (task board waived)

## 2026-11-30

* **Built** (one squash commit on main, `feat(DG-474)`): all seven milestones.
  * Engine in place: the reference engine and its licence in `src/illustration/live/vendor/`, three pinned to 0.160.0, notice in `NOTICE`; loaded only on demand (`load.mjs` dynamic import). Production build ends with `scripts/check-live-build.mjs`. Sizes on this machine: app entry closure 3,869,100 B gzip with neither three nor the engine; lazy mount chunk 210,549 B gzip; viewer template 2,284,529 B gzip; the published viewer's live code, a separate file fetched only by a page that shows a figure model, 226,417 B gzip.
  * Adapter, parity, runtime, canvas and published viewer, contract text: as in `docs/illustration-runtime.md` ("Live figures") and `docs/illustration-standard.md` (the spring and the live modes). Parity: 12 of 12 cases within the tolerances recorded in `docs/findings/2026-11-30-live-figure-parity.md` (three fixtures, light and dark, both hero looks).
  * Print, exports, a story's still frame, the measurement cover and a feedback screenshot show the still; a copied live figure reads as that still (no focus stop, group role or keyboard hint, the still named as a picture).
  * The API contract lists `GET /viewer.live.json` as `target-only`, like the viewer template.
* **UI audit**: `pnpm audit:ui` and the gate's UI audit run `scripts/audit-ui.mjs`, which leaves out only findings inside the vendored folder (its stylesheet's own colours; the folder stays byte-exact under its licence) and keeps every rule for Atlas's own code. The inline illustration component's release source pin is renewed after its compatibility review (with no live figure over it, its output is unchanged).
* **Browser proof** (hosted walk step `liveFigureWalk`, `pnpm gate --walk -- --only liveFigureWalk`): exit 0, 341.1 s, 78 checks. Pointer, keyboard, touch emulation and reduced motion on the three fixtures; Ctrl+wheel zooms the figure, not the canvas (control: on empty canvas it zooms the canvas); a one-finger drag turns the figure and leaves the canvas transform unchanged; WebGL off keeps the still; the published page with a figure works offline with 0 requests and 0 CSP violations; a page without a figure requests no live code.
* **Frame time on this machine** (headless Chromium, software WebGL, machine under other test load; no threshold): canvas, one figure p50 33.4 / p90 66.7 ms; published page, one figure 16.7 / 50 ms; six figures 100 / 166.6 ms (an earlier run with less load: 16.7 / 16.7 and 50 / 66.7 ms). Frames stop when nothing moves: 0 draws in 2 s after six figures.
* **Moved to DG-456**: a frame-time measurement on a named real phone (owner step).
* **Known limits carried**: the engine keeps its zoom private, so after an engine-side zoom reset the runtime did not see, one Escape may be swallowed; the managed image build does not run the live build check (the ordinary production build does); the development viewer plugin can pair template and live files from different builds (development only).

## 2026-11-29

* **Initialization**: Created roadmap item [item.md](item.md).
