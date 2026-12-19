# Diagram tool set for the shared toolbar shell Update Log

## 2026-12-19

* **S1 view mode** (built on 32fc014dcb): View options is a bare sliders icon, its name in the tooltip, and holds the detail level and the Flow animation switch, each once a control of its own in the bar; your own view shows as a small dot on the icon (said in words to a screen reader) and its reset is a menu entry, so the "Your view" text and the reset icon left the bar. On a template, Use this template is More's copy entry instead of a gray plate in the bar. The diagram's Export menu has two named groups, Picture (PNG, SVG, sheets, Copy as PNG, Transparent background) and Page (Interactive HTML and its privacy note). The compact bar's options menu gained the Flow animation entry. The published viewer keeps its segmented detail group. Unit tests: asset-bar, document-export-menu, managed-document-chrome (each new test failed without the change); walk steps updated: detailLevelWalk, flowAnimationWalk, craftProofWalk, starterWalk, workspaceCompositionWalk.
* **Owner decision**: the owner approved the RS-12 diagram tool set proposal (2026-11-23), answering its five questions as recommended: the 2026-10-10 editing decision is RS-25's right-click Edit dialog and add-from-right-click; Detail level, Flow animation and the layout controls fold into a View and a Layout menu; no add button, with an empty-canvas hint in edit mode instead; both Copy link entries stay; Source becomes the third centre view. Recorded in [the RS-12 note](/Research/RS-12-visual-document-editor/notes/2026-12-19-diagram-tool-set-owner-answers.md), with the inventory refreshed against main after DG-454. Milestone 1 is met; the item is active.
* **Slices** (plan sent to the supervisor; each lands alone): S1 view mode (View menu, Use this template into More, Export grouped); S2 edit mode (Layout menu, Source as the third view, Undo and Redo before Done, problems on Done only, empty-canvas hint); S3 story bar (one Present); S4 one action registry for the bar, the right-click menu and the narrow fold.

## 2026-10-17

* **Initialization**: Created roadmap item [item.md](item.md).
