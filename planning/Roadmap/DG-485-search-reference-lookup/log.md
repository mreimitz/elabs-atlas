# Search modal: reference lookup (insert mode) Update Log

## 2026-12-01

* **Night stop (owner wind-down)**: not started; no branch, no parked SHA. Done: the re-plan above and its server prerequisite, DG-515, READY at `824ee2c0` on `wp/DG-515` (target, whole documents, the part's line; DB suite `managed-search-ranked` green). Left: every milestone of this item. Versions: DG-515 carries the placeholders API 1.60.0 and MCP 4.28.0, which renumber at its rebase after DG-493 takes 1.59.0 / 4.27.0; this item is browser-only and bumps neither. Found in the DG-515 review: `partTypes: ["asset"]` alone also answers every other part type (the base statement's type list), so a whole-document search returns matching parts too. Next step: after DG-515 is retired, dispatch one builder on main's head with the four decisions above; its first task is to decide with the supervisor whether `asset` alone should mean whole documents only (a server change) or the picker keeps the part-less items itself.

## 2026-12-01

* **Stopped, re-planned**: lead 0c dispatched a builder on 93305a85; it stopped on stop condition 2 before writing code. The search route and the ranked search refuse `excludeIds` and contract 3 names no target, so a self-reference could only be filtered in the browser; whole assets are images only; the server's `directive` drops the part. Supervisor decisions (2026-12-01): (1) the server work is [DG-515](../completed/DG-515-search-reference-target/item.md), and this item depends on it; (2) this item writes the line from the picker's `directiveFor`, so the written line equals the preview, and adds a test that it equals the server's `directive` for the same part; (3) step 5 is narrowed: the body-insert callers (authoring aids, mention menu, block form) move to the modal, and the choose-only and identity callers move too when DG-515 answers whole documents; (4) widening the client's `objective` type to `reference` is in this item.
* **Deviation**: the catalog entry and icon pickers keep their own search, because the reference objective answers neither; [DG-516](../DG-516-search-catalog-icon-pickers/item.md) moves them.

## 2026-11-30

* **Initialization**: Created roadmap item [item.md](item.md).
