# The diagram look in the theme Update Log

## 2026-12-19

### Plan: the look draws under the application's theme (lead decision 2026-12-19)

The lead held the retirement: with `followTheme` only `pills.enabled` draws, so the goal ("a
theme changes how its diagrams look and not only their colours") is not met in this edition.
Decision (lead, under the owner's repo delegation, in this item): under `followTheme` colours keep
following the application's theme, and every non-colour look field draws from the theme's look;
no first paint in the default look; D2 proves a non-colour field. D1 stays green.

- **Design A, chosen: only what the theme's look writes.** The profiles a theme's look is merged
  into carry that look (a symbol key, so no snapshot, schema or JSON sees it). Under
  `followTheme` a visual node or edge draws a non-colour field from it when the theme sets it and
  keeps today's drawing when it does not; a fixed profile draws the whole profile as today. A
  diagram on a theme without a look draws exactly as before, so D1 holds by construction.
- **Design B, rejected: draw the merged profile's non-colour fields.** The shipped values
  (radius 8, title weight 600, data width 2, ...) are not what the followTheme drawing uses
  today, so every diagram would move and D1 would fail.
- **Scope: the visual lens.** Its readers are `lane-panel-node.tsx` (zone radius, accent height),
  `capability-box-node.tsx` (title weight and alignment, item icons and bullets),
  `visual-flow-edge.tsx` and `build-visual-graph.ts` (flow width, dash, marker, arrowheads); pills
  already draw. The technical lens draws no profile field but colours: its zones take their
  radius from their kind (a cloud account rounder than an on-premises site) and its lines their
  dash from the flow's style, so one look radius or dash would erase that meaning. Recorded as a
  gap for the lead, not built.
- **First paint:** `StandaloneThemeScope` holds a hosted diagram's canvas until its theme is
  read (at most 3 s, then the default), and keeps the theme drawn while a changed `theme:` is
  read, so an edit does not blink.
- **Checks, each failing without its fix:**
  - unit (`theme-diagram-look.test.mjs`): a followTheme profile with a theme look draws the look's
    radius, title weight and flow width; without a look nothing; a fixed profile its own values.
  - unit (`standalone-diagram-theme.test.mjs`): a named theme whose read is pending draws nothing,
    then the theme once read.
  - walk (`themeDiagramLookChecks`): the theme also sets the visual lane radius to 0 and the data
    flow width to 5; the lane panel's radius and the flow's stroke width differ between the
    default and themed standalone diagrams and between the two slide pictures; the themed
    diagram's first draw shows no pill.
- **Run:** the two unit files, `audit-ui`, ESLint and Prettier on the touched files, then
  `pnpm gate --walk -- --only visualRoundTripWalk,themedDiagramWalk`. Fail: any check red.

### Result: the look draws under the application's theme

- Unit: `theme-diagram-look.test.mjs` 11/11 and `standalone-diagram-theme.test.mjs` 6/6; each new
  test fails with the product files at main (look test: AssertionError; hold test: the canvas drew
  before the read). The tests reaching the changed readers pass (visual-layout, card-lazy-boundary,
  visual-label-mode, visual-lens-legacy-parity, visual-protocols, visual-figures,
  visual-sole-member, publish-snapshot). Typecheck, ESLint, Prettier and `audit-ui` clean.
- Walk: `visualRoundTripWalk` (D1) green; `themedDiagramWalk` green in 178 s: first draw 0 pills,
  default radius 4px and flows 1.5px, themed radius 0px and flows 5px, the themed slide picture
  square with 5-pixel flows and the control's neither.
- Each new walk check fails without its fix: without any product change, "never draws the default
  look first" (1 pill group at first draw); without the shape change, the standalone radius and
  width check (themed radius 4px, flows 1.5px) and, with that check skipped in a throwaway copy,
  the picture check (a rounded lane, 0 wide flows).
- Gap: the technical lens still draws no non-colour look field (see the plan); it is the lead's
  call whether it needs an item.

### Plan: the owed walk (D1, D2)

- **Finding before building D2.** Both shipped profiles have `ground.followTheme: true`, and every
  colour, radius, weight and line width a look holds is drawn only when a profile does not follow
  the application's theme (`profile-paint.ts`, the visual nodes and edges). In this edition the one
  look field a diagram draws is `visual.pills.enabled`: whether a box's processes show as pills.
  The technical look draws nothing. A theme's look colours draw only in an edition whose profiles
  are fixed.
- **D2 check** (`themeDiagramLookChecks`, called from `themedDiagramWalk`): the walk's theme gains
  `diagram.visual.pills.enabled: false`. One architecture diagram whose box carries the process
  `replication` is published twice, once naming the theme. Pass when: the diagram without the
  theme shows the pill in its visual lens; the one naming the theme shows its boxes and no pill; a
  story on a control design draws the diagram on a slide (visual lens) with the pill in the
  picture; a story on the theme's design draws it with the box title and without the pill. A
  story's diagram scene draws the technical lens only, so the slide embed is the embedded case.
- **Run:** `pnpm gate --walk -- --only visualRoundTripWalk,themedDiagramWalk`. Fail: any check red.

### Result: D1 and D2 green

- **D1:** `visualRoundTripWalk` passed in 66 s, all 16 checks (gate walk log
  `2026-12-19T02-16-15-585Z-walk.log`).
- **D2:** `themedDiagramWalk` passed in 155 s, 56 of 56 checks, cleanup 16 deletions all 204 (gate
  walk log `2026-12-19T02-30-33-869Z-walk.log`). The two runs between were red on the check, not
  the product, and were fixed there:
  - The control story first named the corporate design; its save answered 422 `validation-failed`
    ("Template corporate does not exist or has no publication") in this `--only` run. The control
    is now the walk's own: the same theme without its `diagram:` group and a story design on it,
    seeded and published beside the others, so the only difference between the two pictures is
    the look.
  - The picture check first counted the word `replication`; the box's accessible name lists its
    processes (`Processes: replication.`, `capability-box-node.tsx`) with or without pills, which
    is right, so the check now counts the pill's text node (`>replication<`): 1 in the control
    picture, 0 in the themed one.
- **Observation, not a failure:** the standalone diagram naming the theme draws one pill at its
  first paint and drops it once the theme resolves (the check waits for that, up to 30 s). A
  diagram naming a theme briefly shows the default look before its own.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05, DC-07, DC-08. 3 milestone(s) ticked. (task board waived)

## 2026-12-18

* **Started** on main 464ee4893 (branch `wp/DG-550`; begun on 264ae3ea4 and moved forward when DG-549 landed); DG-547 and DG-324 are retired on main.

### Plan

Two designs were weighed for where a theme holds the look.

- **A, chosen: overrides of the shipped profile.** The theme's `diagram` group gains `technical` and
  `visual`, each a partial style profile (cards: `roles`, `owners`, `boxes`; lines: `flows`;
  spacing: `zones`, `layout.grid`; labels: `typography`, `pills`), merged key by key over the
  shipped profile of that lens, nearest layer first. Small to write, reviewable in a proposal's
  diff, and a theme that writes nothing resolves exactly as today.
- **B, rejected: a whole profile per theme.** Every theme would copy about 130 lines of profile to
  change one radius, and the diff of a proposal would hide the change.

Identity fields (`profile`, `schemaVersion`, `lens`, `title`, `extends`, `vendor`, `fidelity`,
`source`) are not writable; every merged profile passes the shipped profile's own validation.

Steps:

1. The profile rules move to a pure module the server can read; a look is validated against them.
2. The theme schema and theme validation accept `diagram.technical` and `diagram.visual`.
3. Theme resolution merges the look nearest first, present only when a layer writes one; the
   resolved content theme carries it, the published file validates it.
4. Every diagram drawn under a content theme (canvas, story stage, document, server PDF, published
   viewer) draws the merged profiles.
5. An edition's own profiles become its base package's look instead of replacing the profile
   files.
6. MCP: the design write accepts the new keys, the schema read lists them; documented row,
   skill reference, contract next minor.

### Pass/fail

| # | Check | Pass when | Proof |
| --- | --- | --- | --- |
| D1 | Base theme only | Every resolved profile deep-equal to today's, light and dark; the round-trip walk step unchanged | Unit test; walk `visualRoundTripWalk` |
| D2 | A theme changing the visual look | A standalone diagram on that theme and one embedded in a story on its package draw the changed look; a diagram on another theme does not | Walk check in `themedDiagramWalk` |
| D3 | An edition with its own profiles | Resolved profiles deep-equal to before, now from its base package | Pack check with a fixture pack |
| D4 | MCP design write of the look | Validated (a bad value refused with a diagnostic), stored, previewable | DB suite |
| D5 | A look naming an identity field or a wrong value | Refused by theme validation with the field's path | Unit test |

### Built (2026-12-18)

- **Look rules** — `src/spec/theme-diagram-look.mjs`, a pure module, holds what a look may hold: per lens (`technical`, `visual`) the groups `ground`, `typography`, `roles`, `zones`, `boxes`, `pills` and `flows`, with every field's kind and range. It also holds the check, the clean copy, the merge (nearest first, key by key, prototype keys skipped, nothing changed in place), the profile overlay, and `lookFromProfiles`, the diff of an edition's profiles against the shipped ones.
- **Writable fields** — the plan listed `schemaVersion`, `extends`, `vendor`, `fidelity` and `source` as identity fields. The shipped profiles have none of them, so the identity list that ships is the one the profiles have: `profile`, `title`, `lens`, `owners`, `vocabulary`, `typography.family`, `ground.followTheme` and `boxes.anatomy`.
- **Theme schema and validation** — `diagram.technical` and `diagram.visual` (`$defs/diagram-look`) are accepted. A wrong field or value is refused with a JSON-pointer path and a plain sentence, for example `/diagram/visual/zones/radius`: "diagram.visual.zones.radius must be a number from 0 to 32."
- **Resolution** — `mergeThemeLayers` merges the layers' looks over the base theme's look into `effective.diagramLook`. The key is absent when nothing sets a look. The content theme freezes and checks the look and keys its cache on it. `useResolvedStyle` draws `profilesWithLook(BUILTIN_PROFILES, look)` under every content-theme scope: canvas, story stage, document figures, print and PDF, design preview, and the published viewer.
- **API contract 1.100.0** — `EffectiveTheme.effective.diagramLook` is optional and additive. The effective theme's schema was closed (`additionalProperties: false`), so without this field a theme with a look broke the answer's contract. A unit test proves the field is needed: it fails without the schema change.
- **M2: edition profiles as base-package values** — the pack plugin's `dialectStyle` also answers `look`, the difference between the pack's profiles and the shipped ones, limited to look fields. `SHIPPED_BASE.diagramLook` is that look, and `BUILTIN_PROFILES` applies it, so an edition's own profile values now reach every theme as its base package's look. A pack value a look cannot hold, such as an `oklch()` colour, fails the build and is never lost.
- **MCP contract 5.1.0** — the `design` `write` verb says what the `diagram` group takes. There is no theme-schema read tool over MCP: the write description and its validation diagnostics are how a client learns the fields. The managed-mcp row, the skill reference (`pnpm mcp:reference`) and the capabilities fixture are updated.

### Deviations

- **The pack's profile files stay.** The pack's profile files are still read for the fields a look cannot hold (`title`, `owners`, `vocabulary`, `typography.family`, …). Removing them needs the partner pack changed, which is outside this repository. The look fields now reach the drawing through the base theme, as M2 asks.
- **`publishedStyle.resolved` is unchanged.** In the published file it is still checked against the shipped profiles. It is not what the viewer draws: the viewer draws under the snapshot's content theme, which carries the look.
- **No MCP schema read gained a field.** MCP has no theme-schema read; the item's "schema read lists it" is met by the write description and its diagnostics.

### Checks run (2026-12-18, base 464ee4893)

- Unit, the 28 reaching files (theme, content theme, design, pack, staging, packaging, boundary, snapshot, figures, MCP design tools): after the fixes, every file green. The copied-tree lists gained the new module and `src/style/profiles`, and the role list in `theme-css.test.mjs` skips the look.
- `scripts/tests/theme-diagram-look.test.mjs`, 10 tests: D5, D1 at unit level, D3 pack check and refusal, and the look reaching the content theme and the drawn profiles. The EffectiveTheme contract test fails without the schema field (exit 1) and passes with it.
- Contract and MCP: `managed-contract`, `managed-authoring-capabilities` (fixture rewritten, versions only), `managed-mcp-guide-size`, `managed-mcp-design-tools`, `managed-changed-since-visit`, `managed-illustration-figure`, `story-contract-theme`: green. `pnpm mcp:reference --check`: green.
- DB suite `managed-mcp-design-area`, 18 of 18, including the new D4 test.
- `pnpm typecheck`, ESLint on the changed files, Prettier, `node scripts/audit-ui.mjs`, `pnpm words:check` and `pnpm planning:check`: green.
- **Not run: the walk.** D1 (`visualRoundTripWalk`) and D2 (a check in `themedDiagramWalk`) are owed by day. The item stays active until they pass.

## 2026-12-05

* **Initialization**: Created roadmap item [item.md](item.md).
