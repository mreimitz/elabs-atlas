# Phone hit areas in the shared top bar, story reader and document chrome (2026-12-19)

**Verdict: on a 390 × 844 phone, the controls a whiteboard draws reach 44 × 44 CSS px, but the
shared chrome around a board, a story and a document does not.** The top bar's Menu also sits partly
off the screen. The sizes are the same in Light and Dark.

DG-544's acceptance row G10 asks for controls of at least 44 px when a Reader reads `wb-walk`,
`story-wb` and `doc-embeds` on a phone. The lead decided on 2026-12-19 that the whiteboard launch
gate audits board-owned controls (the board's own walk and zoom controls, the lightbox, and what the
board embed draws inside a story or a document); the shared chrome below is tracked in
DG-616.

## Method

- Walk step `whiteboardAccessWalk` (`scripts/tests/helpers/whiteboard-access-walk.mjs`), part G10,
  run with `pnpm gate --walk -- --only whiteboardAccessWalk` on 2026-12-19 against a local hosted
  server (`pnpm dev`-equivalent walk server, test sign-in).
- Chromium at 390 × 844, touch and mobile emulation, as the Reader (read on the board, no access to
  the restricted source), once in Light and once in Dark.
- At each stop the walk lists every visible button, link, `[role=button]` and input. A control
  smaller than 44 × 44 passes only if all 8 points of a 44 px square on its centre hit it
  (`elementFromPoint`); a control covered at its centre is counted and skipped. "Takes n of 8" below
  is that count.
- Log: `node_modules/.cache/atlas-gate/logs/2026-12-19T18-56-34-373Z-walk.log` in the builder's
  worktree (not tracked).

## Results (identical in Light and Dark)

Sizes are CSS px, position is the control's top-left corner.

### Top bar, on the board, the story's opening and the document

| Control | Size | Position | Takes |
| --- | --- | --- | --- |
| Menu | 32 × 32 | -4, 12 (partly off the screen) | 0 of 8 |
| View only | 105 × 32 | 241, 12 | 2 of 8 |
| Document options (board, document) / More (story opening) | 32 × 32 | 354, 12 | 0 of 8 |

### Story opening (the story's start page)

| Control | Size | Position | Takes |
| --- | --- | --- | --- |
| Routes tab | 119 × 40 | 16, 166 | 2 of 8 |
| Scenes tab | 119 × 40 | 135, 166 | 2 of 8 |
| Flow tab | 119 × 40 | 255, 166 | 2 of 8 |
| Play Main | 32 × 32 | 16, 222 | 0 of 8 |

### Story reader (cover, the board scene's three steps, exploring the scene, the end)

| Control | Size | Position | Takes |
| --- | --- | --- | --- |
| Back to the story | 32 × 32 | 4, 12 | 0 of 8 |
| Presenter view | 32 × 32 | 314, 12 | 0 of 8 |
| More | 32 × 32 | 354, 12 | 0 of 8 |
| Flow of the story | 32 × 32 | 16, 801 | 0 of 8 |
| Go to stop (each dot) | 20 × 20 | 143, 807 | 0 of 8 |
| Pad Back | 36 × 36 | 258, 799 | 0 of 8 |
| Pad Up | 32 × 24 | 296, 793 | 0 of 8 |
| Pad Down | 32 × 24 | 296, 817 | 0 of 8 |
| Pad Next (Finish at the end) | 40 × 36 | 330, 799 | 0 of 8 |

### Document

| Control | Size | Position | Takes |
| --- | --- | --- | --- |
| Copy link to section | 32 × 32 | 338, 122 | 0 of 8 |

## What passed

- No horizontal page scroll on any of the three (scroll width 390 equals client width 390).
- The board's own controls, the lightbox's controls and the board embed's controls inside the story
  and the document reach 44 × 44.

## Limits

- Touch was emulated through the browser's developer protocol, not a real phone.
- One browser engine (Chromium). The sizes come from the shared components, so other engines are
  expected to match, but that was not measured.
