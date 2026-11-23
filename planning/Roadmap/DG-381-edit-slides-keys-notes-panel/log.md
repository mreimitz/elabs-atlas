# Edit Slides: scene keys, notes that keep their size, a resizable story panel Update Log

## 2026-11-23

* **Landed on main as fdfe0302** (supervisor, 2026-11-23), squashed from `wp/DG-381` 5359e68d on c138d81e. Accepted without a gate on the final head; the item stays active for the wheel milestone (decision D6, owner).
* **Built on `wp/DG-381`** (base 7be5002a): the scene keys are divided in `scene-keys.ts` (Page Down and Page Up always, Home and End, the arrows only with nothing selected; a field, a slot being edited and the source editor keep every key; a control with its own arrows keeps them, and a control that uses Page Down or Page Up itself, the tabs and the slider, keeps those too; a held key moves one scene) and read by one window listener in `slides-pane.tsx` while Edit is open. The Notes field fills the panel through a flex chain and no longer resizes by hand, so its size is the panel's on every scene. The docked story panel has a left edge (`story-panel-edge.tsx`, the sidebar sash's `createSashDrag` fed a mirrored pointer, a focusable separator: Left widens, Right narrows by 16 px, Home 288 px, End half the window); the width is kept per browser under `atlas.story-panel.width.v1` (`story-panel-width.ts`, guarded). `docs/keyboard.md` has an "Edit, Slides" section. Tests: `story-edit-keys.test.mjs` (key division, width arithmetic, storage, the mounted panel's edge, width kept across a scene and a remount, the Notes chain); walk step `slideKeysWalk` (five scenes walked by the keys, a selected box nudged and Page Down, keys in a slot, the Notes field's size on two scenes, the edge's keys and drag, the width after a scene and a reload, light and dark pictures). The wheel milestone stays open for decision D6 (owner). Supervisor lands it; gate and walk results go in the READY.

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
