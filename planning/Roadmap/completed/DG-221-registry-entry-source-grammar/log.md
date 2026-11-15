# Registry entry, source grammar, compiler and validator Update Log

## 2026-10-24

* **Initialization**: Created roadmap item [item.md](item.md).

* **Owner decision (next-wp run 2026-10-24-2)**: the three measured fixtures (`L-201-overflow`, `L-202-off-canvas`, `L-203-overlapping-boxes`, `stage: measured`) need the rendered DOM. DG-221's runner checks them for the static stage only (no other codes) and lists their measured expectation as pending; DG-223 owns switching the measured stage on and emptying the pending list.

* **Owner decision (next-wp run 2026-10-24-2)**: the pilot deck's real text wins over the template contract's budgets: card title 48, comparison left/right 32, comparison highlight 72. Tones and quote surfaces use role names (`accent`, `accent-2`, `dark`); muted ink on the dark surface is allowed at computed contrast ≥ 4.5:1; accent ink on the dark surface is allowed (key phrase). The template contract carries the amendment; DG-222's `corporate` manifest uses the same values.

* **Landed on integration (next-wp run 2026-10-24-2)**: DG-221-A (grammar, id pass, sanitizer, compiler, static validator, fixture runner) at `b9089dab`, reviewer PASS round 1, `pnpm gate` exit 0. DG-221-B (registry entries `presentation` and `presentation-template`, migration 039, stored-kind enums in the API contract, MCP refusals naming `presentation_write`, import refusal of both export roots, MCP tool contract 1.11.0) at `9a06122b`, reviewer FIX round 1 then PASS round 2, reviewer `pnpm gate` exit 0 in 296s. Inspection keeps both kinds `unvalidated` until DG-222 supplies the template contract.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-01, DC-08. 7 milestone(s) ticked. (task board waived)
