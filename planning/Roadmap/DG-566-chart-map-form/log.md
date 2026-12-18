# Map charts Update Log

## 2026-12-18

* **Owner decision**: Owner decision 2026-12-18 on borders: Atlas ships the de facto viewpoint only, Natural Earth's default lines, with three mitigations. Every map carries the source line "Borders: Natural Earth (de facto lines)"; disputed entities stay regions of their own under Natural Earth's codes (KOS, CYN, SOL, KAS); every border file records its viewpoint. No ISO set and no per-chart choice in the first version. The second landing is unblocked once the first is on main; the downloads stay outside the repository until that landing commits the generated files.
* **Licences**: Natural Earth is public domain. The pinned subdivision code reference (amckenna41 iso3166-2) is MIT and ships its notice in `NOTICE`. Debian iso-codes (LGPL) is used only to check codes while generating and is not shipped.
* **Landing A**: A chart can carry a `map` (layer, edition, scale, circles, region names, locator, frame), set from the inspector's Map section, from the source and from MCP `setMap`; MCP `read` answers it. The check `map-rows-unmatched` lists rows that name no region with the nearest name, and its Rename button writes the suggestions whose row is unchanged. The sheet, the published page and the downloads draw the regions when a border layer is served. No border layer is served yet, so the Create dialog and MCP `contract` list the filled map as later, no starter is offered, and the check reports that it did not run. MCP contract 4.81.0, API contract unchanged. The chart JSON Schema is 19,703 of its 20,480-byte budget after compaction, so no larger budget is proposed. Product calls are recorded in the [RS-42 concept](../../Research/RS-42-chart-studio-charts-as/outputs/2026-12-05-chart-studio-concept.md), "Map round".

## 2026-12-08

* **Groundwork**: Added the calculations a map chart needs: rows are matched to regions by code or name, with unmatched, ambiguous, missing and duplicate rows listed; a region with duplicate or ambiguous rows gets no value; a note is placed at a point inside its region. The library trial and the file proposal are in the [trial note](../../Research/RS-42-chart-studio-charts-as/notes/2026-12-07-filled-map-library-trial.md). Nothing in the app uses these modules yet, and no milestone is met. The owner's choice on disputed borders is open.

## 2026-12-05

* **Initialization**: Created roadmap item [item.md](item.md).
