# Reference picker dialog with hierarchy, search and preview Update Log

## 2026-10-26

* **Defect fixes after retirement** (on `wp/DG-195-figure-shell`, each shown failing without its fix): a Source insert on the empty last line keeps the file's trailing line break (`document-authoring-source-trailing-newline.test.mjs`, 2 of 5 fail without it); Source and Visual both spell a caption's quote `&#x22;` (`document-authoring-source-mention.test.mjs` test 5 got `&quot;` without it); the picker's caption hint says an empty caption shows nothing (`document-figures.test.mjs` test 21). The DG-195 walks (547/547 twice) include the picker steps.

* **Owner decision (option C)**: owner 2026-10-26: typed trigger = @ quick menu in both modes; dialog from toolbar and slash. A line @ in Source mode opens the DG-191 quick menu with the same reads and insert; no Browse all row; the other DG-139 Source suggestions are unchanged.

* **Close-out**: reads and forms audit (`reference-picker-forms.test.mjs`), Source @ round trip (`document-authoring-source-mention.test.mjs`), picker focus after a closing menu and after a narrowed search (each fix shown failing alone in the walk). Walk steps referencePickerInsertWalk, referencePickerSourceWalk and referenceMentionSourceWalk: 138/138 twice on base 46d07b4e; after the rebase onto b90feee3, 202/202 with mentionMenuWalk and blockPanelWalk.

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-03. 4 milestone(s) ticked. (task board waived)

## 2026-10-24

* **Test follow-up at merge** (`b2a3bed6`): `managed-workflow-read-models` test 12 spied on `SELECT * FROM revisions …`; the per-row revision read now names its columns, so the pattern accepts either form. Shown failing before the change on `e0a01eb3` and passing on main; `--from managed-workflow-read-models` then ran green.

* **Production loading fault, server part landed**: merged `wp/dg-160-server` (tip `cce8f69d`, ten commits) into `wp/ui-track-1` as `6cd538a9`; the milestone is met. A listing page now reads its documents in batches instead of about 22 sequential queries per candidate: a 45-document page drops from 1009 to 32 queries (`managed-listing-cost.test.mjs`). The prefetch measures each revision's size without hex-encoding its source, keeps one 4 MiB content allowance per scan call (7,600,136 batched source bytes before, 3,800,068 now), serves batched facts only with their batched row, and reads older schemas the upgrade suites seed. Evidence: orchestrator review of the diff; `pnpm gate` green; `pnpm gate --db` failed only `managed-mcp` subtests 15 and 16 (`public_get` timed out). Run alone, `managed-mcp` fails 15, 16 and 22 on the branch and 15, 16, 17 and 22 on the unchanged base, so the branch adds no failure. Full hosted walk runs once on the merged result.

* **Production loading fault, client part landed** (UI/UX track phase 1, wave A): merged `wp/dg-160-ui` (7533140a) into `wp/ui-track-1`. Recent items show at once; each full list (My documents, Library, Catalog) shows as soon as it answers; a list not finished 8 s after the load started shows "Could not load" naming it, and Retry asks again for the failed lists only. Recent titles after a reload are read through `readManagedDocument` (a gone document leaves Recent). Cause found: `GET /api/v1/documents?view=shared-drafts` runs one policy fact read per candidate in `server/managed/read-services.mjs` (about 12 ms each, 3.4–3.8 s for 250 documents); the dialog waited for every page of every list. Server-side scan fix is a separate branch. Evidence: model tests 14/14 with fail-without-fix (old model fails 8 of 14), walk `referencePickerLoadingWalk` 12/12 and `referencePickerWalk` 5/5 on a scratch dev server, lead's `pnpm gate` green on the first round (606d2071); on the final commit `pnpm gate` and `pnpm check` 5796/5799 with only the load-sensitive swimlane F3 timing test failing (passes alone at lower load). Full hosted walk not yet run.

## 2026-10-17

* **Initialization**: Created roadmap item [item.md](item.md).
