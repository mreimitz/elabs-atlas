# Present mode: presenter view, audience window, interruptions, detail and return Update Log

## 2026-11-07

- Criterion 12, timing rerun on quiet load: `node scripts/tests/story-present-timing.mjs` on wp/story `0d0be2231`, exit 0, 1-minute load 7.4 to 9.3 (not indicative). Worst against budget: audience scene change 31.4 ms (median 26.6) and beat 30.7 ms (median 28.3) against 45; presenter step 0.6 ms, audience apply 0.8 ms and transport 1.0 ms against 5 each. Evidence: `.review/story/DG-291-timing/present-timing.json` (not committed).

## 2026-10-31

* **Initialization**: Created roadmap item [item.md](item.md).
