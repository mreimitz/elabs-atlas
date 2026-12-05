# The browser walk hung in the deck-rebuild step (2026-12-05)

**Verdict: the hosted browser walk on main at d8150e617 stopped making progress inside
`deckRebuildWalk`, in the loop that opens each of the 20 fixture slides in Present, and stayed
there for about 3 hours 17 minutes until the test supervisor stopped it. The cause is not known.**
No code changed for this finding.

## What happened

- Run: `ATLAS_PROOF=1 pnpm gate --walk`, started 17:14 CET in a worktree pinned at d8150e617.
  Its gate log is `node_modules/.cache/atlas-gate/logs/2026-12-05T16-14-42-974Z-walk.log` in
  that worktree (machine-local, not tracked).
- 116 steps passed before it. One step had already failed (`documentReaderLayoutWalk`, an
  expectation about the inspector at 1280 pixels; recorded separately).
- `diagramFrameWalk` passed at 18:18. `deckRebuildWalk` then wrote its three setup lines, the
  last being "Setup: Deck rebuild: the 20-slide fixture story is saved (201)". The log did not
  change again.
- At 21:35 the gate process and the walk process had each run 4 hours 20 minutes and were at
  0% CPU. The headless browser's CPU was not sampled. The gate was stopped with SIGTERM (exit
  130); the hosted-mode child and the browser exited with it.
- While it hung, the walk held the machine's gate lock, so another session's single DB suite
  waited about 259 minutes.

## Where in the step

After the setup lines, `deckRebuildWalk` (`scripts/tests/managed-e2e-browser.mjs`) opens a new
page and, for each of the 20 slides: navigates to `#blank`, navigates to the slide with
`&present`, reloads, waits up to 60 s for the slide text (a failure there is caught, not
thrown), waits 800 ms, reads the text and saves a screenshot. It logs nothing until all 20 slides
are done. One of those calls did not return.

## Not known

- Which slide and which call hung. The loop prints no per-slide line, so the log cannot tell.
- Whether this is the step or the machine. This step passed in 161 s in the walk at 610cfc7dc
  earlier the same day. Between the two commits the only changes under `src/` and the walk
  script are the release-notes text in `src/settings/release-notes.ts` and the document reader
  walk expectations.

## What would tell next time

A log line per slide in the Present loop, and a bound on the step (or on each call in it), would
turn a silent hang into a failure that names the slide and the call.
