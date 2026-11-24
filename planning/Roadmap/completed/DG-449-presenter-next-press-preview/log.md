# Presenter Next press preview draws demo scenes Update Log

## 2026-11-24

* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05. 0 milestone(s) ticked. (task board waived)

## 2026-11-23

* **Implemented (branch `wp/DG-448`, second commit)**: two causes. The Next press frame laid a demo's thumbnail-service picture over its glyph and title in a filled layer; without a render service the picture never comes, so the filled layer was the empty grey box (a video and a document excerpt showed the same box). Now the picture's layer has no fill of its own, and a demo draws through the presenter's still preview adapters: the demo adapter's new `still` mode (`src/story-player/adapters/demo.tsx`, set by the story route's `previewAdapters` through the registry's `still` option) draws the poster card alone, the poster picture when it is in Atlas, the title and the site it opens, with nothing to press and no frame. Proof: the media harness's new `previews=1` page draws the Next press frame for all seven native kinds with the thumbnail service answering 503, and `scripts/tests/story-media-browser.mjs` asserts each frame shows content, each demo is its poster card with no control, and only the Atlas poster is drawn (light and dark, evidence `next-press-previews-*.png`). The slide in that page has no reader, so it proves only that a slide that cannot be drawn says "Preview unavailable"; drawn slides are covered by the presenter walk steps. The walk step storyScenesWalk checks the demo's card in the presenter at the diagram's last step. Fail-without-fix: with `presenter-previews.tsx` at main the harness fails ("the Next press frame of excerpt (document-excerpt) shows content, not an empty box", `visible: false`); with the fill fix but without the demo card it fails ("demo's Next press is its poster card"); with the fix it passes. Checks on `ff552cae`: `pnpm gate` passed (affected checks, 375 of 1124 unit tests, 647 s); `pnpm gate --walk -- --only storyScenesWalk` green in 47 s; the media harness passed all 21 checks. Milestone ticked.

* **Initialization**: Created roadmap item [item.md](item.md).
