# Research bundle walk: Create writes no design line Update Log

## 2026-11-23

* **Cause (walk expectation, not product)**: Create names a document design only when the tenant has a published document design (`src/home/create-dialog.tsx`: `docDesign` comes from `documentPreselection` over the designs read; with none, the preview text, which is what Create posts, carries no `design:` line, by design: "a document can: it prints plain"). The walk's starter content publishes the document designs, but `researchBundleWalk` was registered as `admin(researchBundleWalk)` without the `starter` setup that the other document-design steps (`documentTemplateWalk`, `whitepaperWalk`, …) declare. Run alone, its tenant has no document design, so the DG-329 check (`kind: research` / `design:` / `type: Research Topic`) failed; in the whole walk an earlier step had added the starter content.
* **Evidence**: `pnpm gate --walk -- --only researchBundleWalk` on main 8a9e9bcd without the fix: exit 1 in 39 s, the stored head `"---\nkind: research\ntype: Research Topic\n…"`, and the step stopped at that check (its later checks never ran alone). With the fix (`admin(researchBundleWalk, starter)`): green in 68 s, every check of the step.

## 2026-11-22

* **Initialization**: Created roadmap item [item.md](item.md).
