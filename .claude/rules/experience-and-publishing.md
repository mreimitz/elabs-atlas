---
paths:
  - "src/app.tsx"
  - "src/shell/**/*"
  - "src/home/**/*"
  - "src/panes/**/*"
  - "src/nodes/**/*"
  - "src/edges/**/*"
  - "src/layout/**/*"
  - "src/visual/**/*"
  - "src/style/**/*"
  - "src/story/**/*"
  - "src/interaction/**/*"
  - "src/viewer/**/*"
  - "tests/**/*"
---

# Experience and publishing

- The authored YAML remains the single source for technical and visual lenses. Lens switching, navigation, story playback, and read-only view must not mutate document text or history as a side effect.
- Keep layout and routing deterministic for the same input. Preserve nested zone bounds, exact endpoints, and stable camera behavior. Honor reduced motion and avoid layout or animation work for hidden/off-screen content where practical.
- Use published `@elabs-ai/components-*` packages first. `src/compat/` is an app-local bridge for missing published APIs; preserve its boundary and test before removing it. Theme and style profiles are data, with behavior shared across light/dark and lenses.
- For UI changes, inspect both themes, desktop and phone widths, keyboard path, focus, disabled/read-only states, and legibility without color. Use relevant real-browser checks from `tests/`; run mutating scenarios in an isolated checkout.
- Publishing must use the shared rendering path. Keep self-contained HTML offline, bounded, and sanitized; omit private notes/metrics as the publisher currently does. Verify authoring/export parity and reject unsafe or incomplete snapshots rather than silently dropping required content.
- When changing stories or viewer behavior, check authored steps, camera fit/follow, safe Markdown, export interaction, and no external network requests from offline HTML.
