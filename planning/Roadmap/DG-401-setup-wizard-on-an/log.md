# Setup wizard on an empty database Update Log

## 2026-11-29

* **Design prototype landed, unmounted** (owner decision 2026-11-29: design the screens now with stand-in data). New files under `src/managed/setup/` only: the token gate, the four steps (organization, sign-in with a provider dialog and test sign-in, email with a test message, first administrator), the fixed-by-environment field state, plain-word test success and provider errors, and "setup complete". Stand-in data lives in one typed module, `setup-fixtures.ts`, so the wiring swaps only that module. A standalone preview runs with `pnpm exec vite --config src/managed/setup/preview/vite.config.mjs` (127.0.0.1:6291). Nothing is reachable in the product; no milestone of this item is met by it. Checked: `scripts/tests/setup-wizard-model.test.mjs` 13/13 with a mutation proof, scoped typecheck, ESLint, Prettier, a keyboard and label pass in a browser. Reviewer: PASS.
* **Wiring brief**: [the fields per step and fifteen shapes the screens assume](../../Research/RS-35-open-source-distribution/outputs/2026-11-29-dg-401-setup-screens-wiring-brief.md). The largest gaps: no setup routes exist, the test sign-in before any person exists needs a redirect flow with the draft held on the server, the own-mailbox test has no signed-in sender, and how the first administrator's email binds to the one-time code is not designed.
* **Carry-overs for the wiring** (reviewer, non-blocking): the done sheet's "Settings live under Administration from now on" promises a surface that is not defined; "Restart Atlas to print a new one" assumes a token lifecycle the server must implement; `ATLAS_ADMISSION_POLICY`, `ATLAS_ADMISSION_DOMAINS`, `ATLAS_AUTH_EMAIL_PASSWORD` and `ATLAS_AUTH_REQUIRE_EMAIL_VERIFICATION` must exist in `server/managed/config.mjs` before the screens name them as fixed keys.

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
