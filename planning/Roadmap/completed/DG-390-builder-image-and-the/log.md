# Builder image and the atlas command Update Log

## 2026-11-24

* **Landed (next-wp run 2026-11-24-5).**
  - What landed:
    - the `atlas` command: `pack check`, `build`, `dev --pack`, `version`;
    - the external-database mode of `pnpm dev`, with the test and review-run guard on the shared dev database;
    - the `builder` stage, with the contract A3 contents and the A4 labels;
    - `pnpm smoke:builder`, run with `--network none`, plus an `atlas dev` step against a throwaway database;
    - `pnpm builder:parity`, the S1 comparison;
    - the ops smoke fixed for the staged `src` modules.
  - Reviews: D1, D3 and D4 passed in round 1; D2 passed after one fix round.
  - Proofs: the `image:*` builds, `image:labels`, `smoke:builder`, `smoke:managed` and `smoke:ops` all exited 0. `builder:parity` reported 2,723 files identical.
  - Moved: the S1 run on a second machine went to DG-456. The registry push stays with DG-391, and the test kit with DG-392.

* **Started (next-wp run 2026-11-24-5, base `f7f366f4`).** Assigned by the test supervisor after DG-389 landed. Lead decisions (the owner asked the orchestrator to decide how):
  - Three deliverables. D1: the `atlas` command (`scripts/atlas.mjs`), a thin wrapper over the existing scripts with `pack check`, `build`, `dev` and `version`, exit 0, 1 on a failed check, 2 on wrong usage. D2: `pnpm dev` gains an external-database mode that `atlas dev` uses: it takes the PostgreSQL connection from `ATLAS_DATABASE_URL` (never from the command line, so it stays out of process lists) and runs no Docker command. D3, after D1: the `builder` stage of the `Dockerfile` with the contents of contract A3 and the labels of A4, a smoke check that runs `atlas pack check`, `atlas build` and `atlas version` for the `acme` fixture inside the image with `--network none`, and the S1 comparison as a script.
  - The pack test kit (`/app/test-kit/`, contract B4) is built by DG-392 (pack contract 2), which depends on this item; the builder leaves it out until then. `atlas pack check` validates the pack as the application loads it today (contract 1) and runs the pack's own checks; checking the declared Atlas range is part of DG-392.
  - The manifest keeps `atlas-builder` optional: the registry release task does not build it until DG-391.
  - `atlas dev` listens on loopback only, as `pnpm dev` does; reaching it from outside a container is the caller's network choice, not a listen on all interfaces.
  - Supervisor bounds: images built locally only, at most once per image; never pushed or tagged for a registry; no Azure; no `pnpm gate`.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 3 milestone(s) ticked. (task board waived)

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
