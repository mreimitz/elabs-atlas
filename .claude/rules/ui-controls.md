---
paths:
  - "src/**/*.tsx"
---

# Controls: fewer, quieter, one accent

Owner decision 2026-11-22. The UI was collecting buttons, panels and status marks with every item, in every button style the library offers. These rules stop that. The picture of them applied is `scripts/spikes/rs32/design/v2/`.

- One accent-filled control per screen: the most likely next step (reading a story: Play on the main route; editing: Done; in the reader: Next). Never two on one screen.
- The default control is an icon button without border or fill. Its name and its shortcut go in the tooltip, never on the button and never in a key chip beside it.
- A label on a button needs a reason: the icon alone would be guessed wrong, or the control is the accent action and a word is clearer (Done). Two words at most. A labelled control that is not the accent uses the gray plate without a border.
  - Exception (owner decision 2026-11-30, DG-397): on the personal sign-in page, "Sign in with a passkey" and "Sign in with Google" keep their full wording. They are the well-known sign-in phrases people look for, and Google's branding guideline asks for "Sign in with Google". No other label inherits this exception.
- Three button kinds only: accent, gray plate, bare icon. No outline buttons, no dark buttons, no dashed buttons, no text links inside toolbars. Fields, tabs and segmented controls are not buttons and keep their own style.
  - Exception (owner decision 2026-12-02, DG-484): the "Open tab" button in the search window's preview stays an outline button. No other button inherits this exception.
- One border per thing. No bordered control inside a bordered container, no bordered chip inside a button, no card around a group that a hairline already separates. A badge has a fill, not a border.
- A state is shown once. Before adding a badge, banner or status line, find where that state is already shown and use that place. Draft, saved and published state belong in the document bar only.
- A new control needs a place in the design target. If the target does not show it, do not add it: ask the owner.
- Adding a control names the control it replaces, or says why it replaces none. A view never ends an item with more controls than the target shows.
- The same action looks the same everywhere: one icon, one name, one shortcut. Never two entries to the same action on one screen.
- Every asset view (document, diagram, story, and any asset kind added later) draws its bar through `AssetBar` (`src/shell/asset-bar.tsx`): breadcrumb and state badges left, view switches middle, bare icon actions then More right. Never draw a bar of your own (DG-454; `scripts/tests/asset-bar.test.mjs` enforces it).
