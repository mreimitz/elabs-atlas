# Chart editor: brand-ui charts from a spec, edited in a modal Update Log

## 2026-10-26

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-03. 1 milestone(s) ticked. (task board waived)

## 2026-10-25

* **Print probe on the owner's machine** (`scripts/tests/document-print-probe.mjs` on main `b6e70518`): 104 of 106 checks pass, including both chart checks (bars print at full height; the chart fits the text width). The two failures are DG-166's whitepaper chapter-artwork checks ("a chapter opener's page carries data-lines"), not this item's; likely stale since DG-178 (`8ca5ba69`) moved the artwork to a `design/data-lines` reference — flagged to the owner. The hosted walk part waits for the merged phase 1 + phase 2 walk.

## 2026-10-24

* **Edit chart fixed** (UI/UX track phase 1, wave A): merged `wp/dg-176-ui` (17e609ac) into `wp/ui-track-1`. Cause: a modal Radix dialog calls `hideOthers` (`aria-hidden` package), which keeps every `[aria-live]` region visible; the chart's navigator status is one, so it walks into `.ProseMirror` and sets `data-aria-hidden` / `aria-hidden` on the headings, paragraphs and columns beside the chart. ProseMirror's DOM observer reads those attribute changes as outside edits, joins them into one dirty range that covers the chart, and recreates the chart's node view, which drops its open dialog. It shows in a document with more than one block around a chart (the review's documents), not in a lone-chart test document. Fix: `src/document-editor/engine/modal-markers.ts` skips only the dialog's own markers in front of the view's mutation reader (prosemirror-view 1.42.6 internal `domObserver.registerMutation`; warns once if it is missing, installs once, undone on destroy); other `aria-hidden` changes are still read. Evidence: unit test `document-editor-modal-markers.test.mjs` with the real `hideOthers` (fails 2 of 4 without the fix, 4/4 with); walk step `twoChartEditWalk` in a document published to Public / Documents fails without the fix (dialog never opens) and passes 8/8 with it; lead's `pnpm gate` green. Not explained: the production report of the button showing `aria-expanded="true"`; confirming Edit chart on production after the next release is a live step for DG-123. The open hosted-proof milestone stays, so the item stays active.

* **Production fault**: the UI/UX review ([RS-16](/Research/RS-16-ui-ux-consistency-review/topic.md)) found that Edit chart opens nothing on production. The review blamed a stale deploy; the production document-pane chunk does contain the editor, so the fault is in code at run time. Added an open milestone; the cause is not yet diagnosed. DG-196 (chart editor as stepper) waits for it.

## 2026-10-18

* **Initialization**: Created roadmap item [item.md](item.md).

* **Built**: grammar head (`splitChartBody`, `chart-head.mjs`), client spec builder and brand-ui drawing on every surface, the chart editor modal wired to "Edit chart", unit tests, the by-hand browser probe (16 checks green in Playwright Chromium), contract text and the hosted e2e step. The hosted walk and the print probe remain to be run on the owner's machine.
* **Scale**: added the `scale` chart (the whitepaper's overage figure) on the bar engine with an Atlas overlay; probe now 18 checks green.
* **Review fixes** (Codex, PR #12): exact `---` separator, `legend.show` type check, scatter notes match the numeric x, scale segment keys carry the source row and gaps get spacers, the lazy chart chunk is tracked on paper surfaces, the Source drawer keeps a ragged text and reports it, a column rename carries its series colour and references, the method note shows in the preview, value labels only where a renderer reads them, the histogram sample has a label column, the hosted check counts painted marks, the modal stacks below `lg`.
