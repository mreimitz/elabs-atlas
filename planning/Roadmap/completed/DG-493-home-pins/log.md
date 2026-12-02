# Pins: a person's own shortcuts on Home Update Log

## 2026-12-02

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-04, DC-07. 0 milestone(s) ticked. (task board waived)

## 2026-11-30

* **Initialization**: Created roadmap item [item.md](item.md).

## 2026-12-01 — dispatched

Dependencies retired on main (DG-489 retired at 9f383e7f). Dispatched by the lead as a next-wp batch-3 item on main `9f383e7f`, item branch `wp/DG-493`. Search stays on today's palette (DG-482 not retired).

Lead decisions at dispatch: pins are read and set on the `inbox` MCP facade, beside the notification settings; only folders and documents can be pinned (no area pins); reordering uses native drag with keyboard Move up and Move down, no new dependency; the disabled entry at eight pins says "You can pin up to eight. Remove one in Edit pins.", which the owner may reword.

## 2026-12-01 — built, checked, sent to the supervisor for landing

Built on `wp/DG-493` (reviewed by a read-only reviewer per deliverable; round findings fixed by the
builder and checked by the lead). Pins are stored per person on the server (`GET` and `PUT
/api/v1/me/pins`, at most eight, filtered by the person's current access so a lost folder or
document drops silently); every item and folder menu offers "Pin to Home" or "Unpin from Home";
Home shows the Pinned row under Continue, with crop marks from `hairline-corners` and an Edit pins
dialog to reorder (drag, or Move up and Move down by keyboard) and remove; MCP reads and sets pins
on the `inbox` facade (`pins`, `set-pins`), documented in `docs/managed-mcp.md`.

Numbering at landing, after main took migrations 121 and 122: the migration is
`123-home-pins.sql` (schema 123), the API contract 1.59.0 and MCP 4.27.0. DG-125 renumbers after
this lands.

Checks, run by the lead on the branch merged with main `d0c28209`:

- `pnpm gate`: one failure, `managed-packaging.test.mjs` ("Managed runtime dependency is not
  installed: @better-auth/scim"), caused by the worktree's stale install after the merge; after
  `pnpm install --frozen-lockfile` that file passed 23/23. Every other step was green.
- DB suites `home-pins` 11/11 and `better-auth` 22/22.
- Walk steps `homePinFromExplorerWalk`, `homePinReorderWalk`, `homePinAccessLostWalk`,
  `homePinNinthRefusedWalk`: green, 58 checks, 427 s.
- `pnpm dev:managed --ephemeral` at 1440x900, light and dark, three pins seeded for Alex Admin
  (screenshots on the lead's machine, `.local/evidence/DG-493/`): the row renders with crop
  marks, no page errors, no sideways scroll.

Compared with state image 01 (`scripts/spikes/rs39/states/01-returning-light.png`):

- "Edit pins" was drawn in the accent text colour; the design shows a plain neutral link like
  "All recent". Fixed after the screenshots: it now uses the shared `SlotLink` without arrow.
  Typecheck, lint and the `homePinReorderWalk` step ran again on the fix.
- "Pinned" uses Home's shared section heading, the same size as "Continue"; the state image shows
  a smaller label. Left as is: one heading style for every Home section; the owner may decide.
- With fewer than five pins the tiles share the row's width; the state image shows five tiles.
  By design (the row's tiles share the width and wrap only when narrow).
- The gap between Continue and Pinned follows Home's section spacing and is larger than in the
  state image.
- Not built here: the heading row with no pins (the row is absent, as the build specification
  says), and the theme switch in shipped themes other than the default pack theme.

Left: the supervisor lands it; then the night proof on merged main, then retire with
`/complete-roadmap --no-task-board`.
