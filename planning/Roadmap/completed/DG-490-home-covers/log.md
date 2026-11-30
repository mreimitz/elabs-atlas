# Covers for documents and stories Update Log

## 2026-11-30

* **Initialization**: Created roadmap item [item.md](item.md).

## 2026-11-30 (landing)

* **Owner decision**: a story cover shows the real slide picture through the existing scene thumbnail when it is visible, and a sketch of the slide otherwise.
* **Built**: one `AssetCover` for Home, the Explorer grid and tab previews; document cover in the document design's colours; story cover from the first slide, loaded when visible. Review: four rounds of findings (walk step setup, starter content, badge overlap, marker lines), all fixed.
* **Checks**: `pnpm gate` green (affected checks, 1268 s); walk step `assetCoverWalk` green (67 s); `pnpm words:check` clean. Twelve story covers: median 3598 ms on a loaded machine; see the finding `docs/findings/2026-11-30-dg-490-covers.md`.
* **Open**: the search preview does not exist until DG-482 (search modal) lands; the scene-picture path was not exercised (render service off in the throwaway server).

## 2026-11-30 (retired)

* **Landed**: on main as `e7c74e73`.
* **Owner decision**: close now and hand the search preview to search. The search-preview cover is a milestone of DG-482 (search modal), which reuses `AssetCover`.
* **Not verified**: the scene-picture path of a story cover (the render service is off in the throwaway walk server).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-04. 4 milestone(s) ticked. (task board waived)
