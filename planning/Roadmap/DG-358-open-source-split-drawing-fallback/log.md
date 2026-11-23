# Open-source split: neutral backup colours in drawing files Update Log

## 2026-11-23

* **Design question and owner answer**: the backup colours are not only in the kit's file palette. The drawing toolkit closure (`src/illustration/authoring/provenance-v1.mjs`, "immutable release-1.0.0 source closure; changes require compatibility review") pins `file-palette.mjs`, `icon-core.mjs` and `profiles-v1.mjs` by hash, every authored sidecar embeds those pins, and the standalone authoring package (`mcp/authoring-package.json`) ships the same files with no pack beside them. So the item cannot change the colours without a new toolkit version. Owner answer, verbatim: (paraphrased; the verbatim answer names the organization) the green is the organization's branded colour, needed for its corporate design; the colours must follow the theme of the presentation and be adjustable. Resulting scope: the organization green stays the branded design; a drawing file takes its backup colours from the theme in use (the pack's content theme by default, the presentation's theme when one is chosen), so a theme change adjusts them. This needs toolkit 1.1.0 (re-recorded pins, package version bump) and an independent compatibility review. No code yet; the item stays planned for a fresh session.

## 2026-11-14

* **Initialization**: Created roadmap item [item.md](item.md).
