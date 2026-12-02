# Search modal: catalog and icon pickers search through the modal Update Log

## 2026-12-02

* **Note from DG-524 (lead 0c)**: `searchPicks` is deleted. A reference picker's Catalog view now searches the catalog in the browser through `catalogPicks` (`src/managed/reference-picker/model.ts`, `catalogCandidates` ranked), the same results as before, never the server. The identity picker's typed search (`searchIdentity`) also lists catalog entries through `catalogPicks`. Moving the catalog and icon pickers to the search window starts from there.

## 2026-12-01

* **Night stop (owner wind-down)**: not started; no branch, no parked SHA, no version change. Left: every milestone. It waits for DG-485, which waits for DG-515 (READY at `824ee2c0` on `wp/DG-515`; placeholder versions API 1.60.0 and MCP 4.28.0 renumber at its rebase after DG-493). Next step: after DG-485 is retired, read which server read the catalog and icon search needs (contract 3 names neither), and record its MCP disposition before dispatch.

## 2026-12-01

* **Initialization**: Created roadmap item [item.md](item.md).
