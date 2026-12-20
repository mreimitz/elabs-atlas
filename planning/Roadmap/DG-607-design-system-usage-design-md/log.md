# Design system: usage, health and DESIGN.md export Update Log

## 2026-12-19

* **Initialization**: Created roadmap item [item.md](item.md).
* **Lead decision (2026-12-20, accepted by the supervisor)**: the Usage and export page builds only the DESIGN.md export row (download and copy). The prototype's CSS variables, design tokens (JSON) and brand pack rows are not drawn, since a control without a working action breaks the controls rule; the three formats go into one item, "export formats follow-up (to allocate at retirement)".
* **Gap recorded (2026-12-20, supervisor)**: against the prototype the page leaves out the "All N assets" link and the "pinned" share in the version legend (the read model has no asset list target and no pinned count), and the MCP card's draft line (role-name drafts belong to DG-608).
* **Build plan (2026-12-20)**: branch `wp/DG-607` on DG-606 `a69a344537`, edit-only during the night proof. Builder A (opus, platform-engineer): DESIGN.md writer and parser in `server/managed/design-md.mjs`, `GET /api/v1/design-systems/{system}/export?format=design-md`, MCP `design` read parts `usage` and `design-md`, schema, docs, skill reference, placeholder contract. Builder B (sonnet, experience-engineer): the Usage and export page and its walk asserts.
