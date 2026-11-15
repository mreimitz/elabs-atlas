# Atlas links open in Atlas tabs, with link icons, hover preview and Preview/Open Update Log

## 2026-10-31

* **Initialization**: Created roadmap item [item.md](item.md).

* **Built and reviewed** (next-wp run 2026-10-31): three deliverables on `wp/DG-283`: the guarded server link-details fetch and relaxed picture and frame policy (security review in `docs/findings/2026-10-31-dg283-link-details-security.md`), the link layer (Atlas or outside classification, icons, hover card with Preview and Open, Preview modal), and its wiring into documents, the document editor, diagram detail cards, story captions, project pages and figures. Reviewer verdicts: server PASS after two fix rounds; link layer PASS; wiring PASS after one design fix round and one code polish round (design review round 2 PASS). Last `pnpm gate` on `705e1af9`: 216 s, exit 0; walk steps `atlasLinksWalk` and `blockEditorShellWalk` 156/156. A project-page Atlas link is proven in jsdom only (project links accept https addresses only; the walk runs on http): moved to DG-123.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-03. 5 milestone(s) ticked. (task board waived)
