# Search modal: reference lookup (insert mode) Update Log

## 2026-12-01

* **Stopped, re-planned**: lead 0c dispatched a builder on 93305a85; it stopped on stop condition 2 before writing code. The search route and the ranked search refuse `excludeIds` and contract 3 names no target, so a self-reference could only be filtered in the browser; whole assets are images only; the server's `directive` drops the part. Supervisor decisions (2026-12-01): (1) the server work is [DG-515](../DG-515-search-reference-target/item.md), and this item depends on it; (2) this item writes the line from the picker's `directiveFor`, so the written line equals the preview, and adds a test that it equals the server's `directive` for the same part; (3) step 5 is narrowed: the body-insert callers (authoring aids, mention menu, block form) move to the modal, and the choose-only and identity callers move too when DG-515 answers whole documents; (4) widening the client's `objective` type to `reference` is in this item.
* **Deviation**: the catalog entry and icon pickers keep their own search, because the reference objective answers neither; [DG-516](../DG-516-search-catalog-icon-pickers/item.md) moves them.

## 2026-11-30

* **Initialization**: Created roadmap item [item.md](item.md).
