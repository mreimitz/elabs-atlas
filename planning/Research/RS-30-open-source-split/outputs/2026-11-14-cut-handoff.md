---
type: "Research Output"
title: "Open-source split: handoff prompts for the cut and the re-rooting"
description: "Two prompts to paste into new sessions after phases 1 to 5 and the cut rehearsal (DG-345 to DG-354): one for the session that creates elabs-atlas from the neutral snapshot (phase 6), one for the session that re-roots the source repository as a fork (phase 7), with the rehearsal's results and the decisions still open."
tags: ["research", "output", "RS-30"]
timestamp: "2026-11-14T13:47:53Z"
status: "review"
---

# Open-source split: handoff prompts for the cut and the re-rooting

Date: 2026-11-14. State of the source repository when written: phases 1 to 5 landed on main (DG-345, DG-346, DG-347, DG-348, DG-349, DG-350, DG-351, DG-352, DG-354) and the cut was rehearsed (DG-353). Nothing was pushed, released or written to another repository.

## What the rehearsal showed

`node scripts/export-neutral-snapshot.mjs --out <folder> --verify`, run on the DG-353 branch, wrote 5619 files and left out `pack/<org>/`, `planning/`, `docs/findings/`, `docs/releases/`, `Claude outputs/`, `.claude/handoff/`, `mcp/evaluation/` and the tests that read those folders (`scripts/history-checks/<folder>/`).

| Check on the export                             | Result                                                                     |
| ----------------------------------------------- | -------------------------------------------------------------------------- |
| Organization words                              | 0 hits; 13 files carried as recorded exemptions (see "Open decisions")     |
| File hashes against the organization source inventory   | 0 matches                                                                  |
| Secrets                                         | 0 findings; 21 recorded test sample values passed over                     |
| `pnpm install --frozen-lockfile`                | exit 0                                                                     |
| `pnpm gate` (10 steps, all 946 unit test files) | exit 0 in 363 s, 10269 tests, 0 failed, after the content engine was built |

One thing a fresh checkout needs that the gate does not do for it: `node scripts/build-managed-engine.mjs` before the first `pnpm gate`. Without it three unit test files fail to load `.managed/content-engine.mjs`. The same is true of a fresh worktree of the source repository today.

Not run on the export: the production build, the DB suites, the hosted walk, the Docker image and its smoke test, and a start of the app in a browser.

## Open decisions for the owner

1. **Thirteen files keep organization words in the neutral snapshot.** Six old database migrations (014, 015, 023, 061, 081, 093) and seven illustration kit and provenance files under `src/illustration/` are pinned by content hash in `pack/<org>/pack.json` (`guard.pinned`). Phase 6's check "the word check over files and history is empty" is not met while they ship. The migrations cannot change without breaking installed databases. The illustration files could be rewritten.
2. **The neutral base lacks content the product offers.** With no organization pack there is no story design and no slide artwork, no whitepaper document template, and no capability-tree or marketecture showcase starters; they exist only in the organization pack. A neutral install passes its tests, but those features have nothing to show. Decide which neutral versions elabs-atlas ships at the cut.
3. **Callout icons under a pack with no illustration icon set** report a bad reference; and core provenance pins name theme files inside the organization pack. Both are DG-356.
4. **Evaluation scripts.** `scripts/evaluate-authoring*.mjs` ship in the snapshot while their benchmark data and tests (`mcp/evaluation/`) do not.

## Owner answers (2026-11-14)

Asked in a the source repository session after the export of main at 1ed95408d passed `--verify` again (5619 files; words 0, hashes 0, secrets 0; 13 pinned files carried).

1. **The six old migrations** ship unchanged with their recorded exemption. The phase 6 word check is met as "0 hits outside the six pinned migrations".
2. **The seven illustration files** are cleaned in the source repository first, so both repositories hold the same text, then the snapshot is exported again: DG-356, which also takes the callout rule.
3. **Callout icons** under a pack with no illustration icon set: the icon stays required, and the freely licensed base line icons are accepted (DG-356).
4. **Neutral content**: simple neutral versions of the story design with slide artwork, the document template and the showcase starters, based on the default theme of the shared interface packages (`@elabs-ai/components-tokens`), built in the source repository before the cut: DG-357.
5. **Evaluation scripts** are left out of the open copy, through the export's own exclusion data (DG-357).

The cut waits until DG-356 and DG-357 are retired on main.

Status (2026-11-14, after the retirement): DG-356 landed as `736e0ea95` and DG-357 as `c8bf774bc`; both are retired. Two fixes of tests that DG-351's fixture moves broke landed beside them (`3a121c1ec`, `a179f5fda`). Proofs still owed by the supervisor on the source repository main, before or during the cut's own proof: `--db all` (DG-357 reaches 28 suites, eight run green), `build:managed`, `image:managed` and `smoke:managed` (the release design artwork now comes from the pack), the cost suites `managed-listing-cost` and `managed-mcp-call-cost`, and the walk. Under the neutral pack the walk steps `storyManifestWalk` and `storyEditorWalk` still need the organization pilot deck, so they fail in elabs-atlas until they get a neutral deck; expect that in phase 6 step 5. The drawing kit's standalone-file fallback colours (still organization green) are DG-358, owner decision 2026-11-14: after the cut, not a blocker.

## Prompt for the elabs-atlas session (phase 6, the real cut)

```text
Goal: create the neutral repository elabs-atlas from the rehearsed snapshot of the source repository. The
repository is private and is named elabs-atlas. Do not make it public; going public is phase 8.

Source: the source repository checkout at <source checkout>, main, read-only for
you. Read planning/Research/RS-30-open-source-split/outputs/2026-11-14-open-source-split-plan.md
(phase 6) and 2026-11-14-cut-handoff.md beside it first.

Steps:
1. In the source repository, read-only: `node scripts/export-neutral-snapshot.mjs --out <empty folder outside
   any repository> --verify`. It must print words 0, hashes 0, secrets 0, and pin only the six old
   migrations. Stop if it does not.
2. The open decisions were answered on 2026-11-14 ("Owner answers" in the handoff document) and
   DG-356 and DG-357 built them in the source repository. Confirm both are retired on main and that the
   export lists only the six old migrations as pinned. Stop if not. Ask the owner only what the
   answers do not cover.
3. Add what the snapshot does not carry: an Apache 2.0 LICENSE file and the licence field in
   package.json (the source repository has neither), a NOTICE file, a neutral README and product description,
   an empty planning bundle if the instruction package is kept, and check THIRD_PARTY_ICONS.md
   names every vendor icon set that ships.
4. One fresh commit, no history from the source repository. Create the private repository elabs-atlas and
   push that single commit.
5. Prove it on a clean clone, with no private credentials: `pnpm install --frozen-lockfile`,
   `node scripts/build-managed-engine.mjs`, `pnpm gate`, then the full proof (build, DB suites,
   hosted walk) and a start of the app with the neutral pack. Run the word check over the files
   and over the commit history. Re-enable no GitHub workflow without the owner's word.

Constraints: write nothing into the source repository. Microsoft sign-in only. A pack holds data and
styling only. No database migration may depend on pack content. Report what each check showed and
what was not verified.
```

## Prompt for the source repository session (phase 7, re-rooting as a fork)

```text
Goal: re-root the source repository so that its main is elabs-atlas main plus commits that add the organization pack
and the planning history. Do this only after elabs-atlas exists and its clean-clone proof is
green. Read planning/Research/RS-30-open-source-split/outputs/2026-11-14-open-source-split-plan.md
(phase 7 and "Rules that keep the fork healthy") and 2026-11-14-cut-handoff.md first.

Steps:
1. Agree a freeze with the owner: every other session's work, including the story branch, is
   landed or parked before you start. Record main's SHA.
2. Keep the old history: an archive branch at the recorded SHA. Delete nothing.
3. Build the new main: elabs-atlas main, then commits that add `pack/<org>/`, `planning/`,
   `docs/findings/`, `docs/releases/`, `mcp/evaluation/`, `scripts/history-checks/` and the other
   folders the export left out. The resulting tree must equal the recorded SHA's tree except for
   what phase 6 changed on purpose; show the diff and explain every line of it.
4. Add the fork-diff check to the gate: a file that differs from upstream outside `pack/`, the
   history folders and a short written allowlist fails.
5. Prove it: merge one new upstream commit and show zero conflicts; the test supervisor runs the
   full proof and the hosted walk with the organization pack; catalog output and rendered diagrams equal
   the existing baselines.
6. Changing what main points to, and any push, need the owner's explicit yes at that moment. No
   release to Azure until the owner asks; after the first release production must look unchanged.

Constraints: the organization pack keeps every id and theme name stored in production content (`qds-*`,
`org/*`, `org-generic/*`, theme names). No database migration is added in the fork. Write
nothing into elabs-atlas from this session; a needed upstream change is a handoff to that session.
```

# Citations

- Plan and phases: `planning/Research/RS-30-open-source-split/outputs/2026-11-14-open-source-split-plan.md`.
- Export script and its checks: `scripts/export-neutral-snapshot.mjs`, `scripts/export-neutral-snapshot.samples.json`, `scripts/tests/export-neutral-snapshot.test.mjs`.
- Guard words, allowed folders and pinned files: `pack/<org>/pack.json` (`guard`), `scripts/check-organization-words.mjs`, `docs/organization-pack.md`.
- Rehearsal results: the run of 2026-11-14 recorded in `planning/Roadmap/completed/DG-353-cut-rehearsal/log.md` and `planning/runs/2026-11-14.md`.
- Owner instructions: session of 2026-11-14 (repository private, named elabs-atlas; rehearsal only in this repository).
- Owner answers to the open decisions: session of 2026-11-14; items `planning/Roadmap/completed/DG-356-open-source-split-callout/item.md` and `planning/Roadmap/completed/DG-357-open-source-split-neutral-content/item.md`.
