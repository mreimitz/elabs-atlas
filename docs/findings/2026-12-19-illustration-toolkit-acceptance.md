# Illustration toolkit: acceptance evidence (2026-12-19)

**Verdict: the standalone illustration toolkit meets the acceptance of DG-305 (versioned
standalone illustration authoring toolkit).** The three samples were built from an installed
authoring package outside the checkout. Each sample was captured in light and dark, at desktop
and phone width and at four times magnification on its joints. A separate reviewer agent found
no blocking problem in the 18 shots and noted two minor ones. In a real browser the keyboard
reaches a saved toolkit illustration, visits every declared part and nothing else, and resets on
Escape.

This finding supersedes the single engine receipt in
[the toolkit's documentation](../illustration-authoring.md) (2026-11-01, SVG SHA-256
`9d57c8d2…`). Later toolkit changes (DG-358, backup colours passed in; toolkit 1.1.0) changed
that SVG, so that receipt no longer binds the current build.

## How the pictures were made

- **Package**: `node scripts/authoring-package.mjs build` created the bundle, and
  `install <bundle> <profile>` installed it into a temporary profile outside the repository. The
  release was `1.8.0-aa8c2e83a33c…`. Only the installed copy was used after that.
- **Build**: the installed `scripts/illustration-author.mjs --sample <name> --out <dir>`, for
  `analytical-engine`, `dashboard` and `storage`. Building `dashboard` a second time into a new
  directory gave a byte-identical SVG.
- **Capture**: a throwaway Playwright script (Chromium) placed each SVG inline on a page. The
  page set the toolkit's own seven colour roles for the theme (`THEMES.light` and `THEMES.dark`
  from the installed `src/illustration/kit/file-palette.mjs`) and the background was the
  `paper` role. There were six shots per sample:
  - light and dark at a 1280 px viewport (drawing at most 960 px wide);
  - light and dark at a 390 px viewport (drawing at full width);
  - light and dark at device scale 4, cropped to the central half of the drawing at its native
    size, where the solids meet.
- **Review**: a separate read-only reviewer agent (the brand-ui visual reviewer) saw only the 18
  PNGs and these hashes. The builder did not review them. It judged legibility in both themes,
  clipping and collapse at 390 px, and gaps, slivers, doubled edges, z-order and fill bleed at
  4x.

## Receipts

Each receipt binds the review to the exact bytes reviewed; any later change to the geometry or
the input invalidates it. The "SVG" hash is the SHA-256 of `illustration.svg`, which equals the
sidecar's `authoring.svgHash`. The "input file" hash is the SHA-256 of the CLI's
`illustration.input.json` (the normalized input, pretty-printed). The "source" hash is the
sidecar's `authoring.sourceHash`.

| Sample            | SVG SHA-256                                                        | Input file SHA-256                                                 | Source hash (sidecar)                                              | Review                                      |
| ----------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------- |
| analytical-engine | `cdce4ccd39052c491d185f9d61a1343b8a6e801a2ac62e04183ecdda376ea3b1` | `84d25f4eb9cfd2518b7cf6c77f48661d4613997ea934499875a713b39c762858` | `11cd3423b08d0b3ddccddae1f6bf4a8d342976631ede3bca80a06c1f601860a8` | 6 of 6 OK                                   |
| dashboard         | `daf50aec6e10a6ffd18f839e317c87fc92b218468463afb540009bdd524e0bd5` | `49d2432b45a2db085db7f81002d95521c26400cf067db57d5222032482a3455a` | `753868a5dc8b51d4a2cf29419e4946e079dacf9dd72f22b337778b04459831d1` | 6 of 6 OK                                   |
| storage           | `4208214809ec179efa384fc21fd67a5cb5a500e7cc482c5f27c42800aa27fd07` | `5c0cb0dac9ec25b10587a674208f2f2b8667d936273330639c3f5a66eb7048f6` | `5a75140a746be2463fd44ead04fc5d2abac5cd1851d74f207f5077df4770485e` | 4 of 6 OK, 2 minor (4x joints, light, dark) |

**Reviewer verdict: PASS WITH NOTES, 0 blocking findings.** Its notes:

- **storage, 4x joints, light and dark (minor)**: the accent outlines of the disc stack's lower
  slices nearly touch. At the seams they read as a crowded, slightly doubled ring. It still
  reads as a stack; there is no gap and no wrong overlap.
- **Thin but legible (no finding)**: in dark, the outlines of the small parts (the socket
  strips and the key strip) are faint. The dashboard's sparkline is a thin stroke. At 390 px
  the fins, keys and disc slices are tight but distinguishable.
- **Clean**: every other joint (faces, sockets, pins, fins, plates). Nothing is clipped at 390
  px. The accent is visible and used sparingly in both themes.

A person's look at the same shots is a step of DG-456 (pilot acceptance).

## Keyboard and reset in a real browser

The walk step `illustrationAuthoringWalk` (`scripts/tests/managed-e2e-browser.mjs`) saves the
dashboard sample through MCP. It then opens the document holding it on the hosted canvas, in
light and in dark. Its keyboard checks now prove:

- the drawing is reached by Tab from the element before it;
- Home and the arrow keys visit every semantic part the build's sidecar declares, one at a
  time, and no decorative solid;
- each move is announced in the drawing's live region;
- Escape clears the active part and any playing part, and the next arrow starts again at the
  first part.

## Walk run

- **Green**: `pnpm gate --walk -- --only illustrationAuthoringWalk` on branch `wp/DG-305`
  (base `cf437e2d4e`), 50 of 50 checks, 55 s. The three keyboard checks passed in light and in
  dark. The visited parts were `dashboard`, `processor`, `connections`, the sidecar's three
  declared parts, all `prop`.
- **Fails without the behaviour**: the runtime's arrow-key list was cut short by one part
  (`.slice(0, -1)` in `src/illustration/runtime/attach.ts`), so the last part is never reached.
  The same step then failed on "arrow keys visit every declared semantic part" (21 of 22
  checks); the check it replaces, one arrow move to a different part, still passed. The
  runtime was then restored unchanged.
- **First run, before the green one**: the announcement check read only the runtime's fallback
  live region. The hosted canvas passes its own announcer, the inline figure's `aria-live` span
  beside the drawing. The check now reads either region; no product change.

## What this does not prove

- **Hosted load**: concurrent peak memory and latency of the hosted builder. The toolkit itself
  is measured in [the toolkit's documentation](../illustration-authoring.md); the hosted worker
  limits belong to the hosted builder (DG-306).
- **A person's review**: the receipts above are an agent's review of screenshots (DG-456).
- **Other inputs**: only the three samples are reviewed. Another input has its own geometry and
  gets its own receipt.
