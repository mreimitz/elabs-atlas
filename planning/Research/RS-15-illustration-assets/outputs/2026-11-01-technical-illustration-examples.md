---
type: "Research Output"
title: "Technical illustration examples: AI, analytics, dashboards and databases"
description: "Four interactive standalone visual studies using richer surface detail, semantic components and embedded Atlas theme tokens; research prototypes, not native production assets."
tags: ["research", "RS-15", "output"]
timestamp: "2026-11-01T12:45:07Z"
status: "review"
---

# Technical illustration examples

[Open the interactive gallery](2026-11-01-technical-illustration-examples.html).

## Scope and result

The owner requested proper examples of the revised primitive direction for AI, data, analytics, dashboarding and databases. This gallery contains four original synthetic technical explanations. It is an executable design study, not a product feature or a new native Atlas asset contract.

| Example | Recognizable objects | Explanation / interaction |
| --- | --- | --- |
| AI retrieval | Source documents, embedding processor, vector index, ranked passages, model, answer with citations | Six selectable components explain indexing, retrieval and grounded generation, including limitations. |
| Analytical engine | Query panel, planner, memory banks, processor pins, column segments, results | Six components; expanded spacing exposes the internal layers. These are software responsibilities shown as an assembly metaphor. |
| Dashboard | Browser surface, navigation, KPIs, bar chart, mix, table, metrics, filters, quality card | Four selectable groups distinguish the visible UI from its semantic model, context and provenance. Numbers are synthetic. |
| Database | Storage cylinders, B-tree page, durable log, read replica, recovery snapshot | Five components explain access and recovery; explicitly distinguishes a replica from a backup and mentions possible replication lag. |

Geometry uses a consistent 30-degree projection and projected face details. Gray contours and opaque neutral surfaces establish structure; `--chart-1` and `--chart-2` carry limited highlights. Full copies of the repository's registered organization light/dark theme styles are embedded in the file; no remote fonts, scripts or libraries are loaded. Theme values were read from the repository, not guessed from a reference screenshot.

## Standalone behavior and downloads

- Click a drawn component or its labelled list entry to inspect its explanation. Enter/Space activates a keyboard-focused SVG component. Next component advances the local explanation. Escape/Reset restores the rest view.
- The engine has expanded spacing; reduced motion makes its transform instantaneous.
- Detail zoom retains a readable drawing width in a locally scrollable canvas on small screens. Small face text is not claimed readable in fit-to-phone overview.
- Download standalone example saves one selected illustration with its local controls and explanations; no story or gallery session is required.
- Download static SVG saves the rest drawing with theme values. It is a conceptual static export, not a verified native Atlas import.
- Download builder retains the Python geometry and gallery generator. Reproduction requires this Atlas checkout for theme files and repository-relative output paths; it is not a standalone package installer.

The prototype uses its own bounded SVG construction helpers and HTML controls to explore the proposed language. It does not call the native kit, change its audit, or claim that proposed profile/assembly APIs already exist. Stable semantic component names exist in these examples; revision compatibility and native runtime adoption remain future work. No user asset was uploaded or published.

## Browser evidence

Local Chromium through the repository's existing Playwright installation; launch required tool-approved execution outside the filesystem sandbox. No dependencies installed. Evidence is under ignored `.evidence/technical-examples/`.

- Four desktop examples captured in light and dark; representative captures visually reviewed.
- All 21 component list selections produced exactly one selected component. Keyboard activation and Escape/reset exercised on every example.
- No observed page errors or external HTTP(S) requests in the main gallery test.
- Engine phone view at 390px has no page-wide horizontal overflow; detail zoom creates only local canvas scrolling.
- Reduced-motion transition duration is zero.
- Initial visual review found a crowded index/database placement and inadequate layer expansion. Source was corrected, regenerated and checked again.
- All four downloaded standalone HTML examples opened and advanced their own component selection with no page errors; each retained the dark theme. All six engine component bounds remain inside the expanded canvas. A downloaded static SVG opened successfully. Assembly guides follow the moved layers; engine peripheral panels imply no executable routing. Detailed receipt: `exports.json`.

Main interaction receipt:

```json
{
  "results": [
    {
      "i": 0,
      "parts": 6
    },
    {
      "i": 1,
      "parts": 6
    },
    {
      "i": 2,
      "parts": 4
    },
    {
      "i": 3,
      "parts": 5
    }
  ],
  "errors": [],
  "requests": [],
  "reduced": "0s",
  "overflow": false,
  "zoom": true,
  "standaloneTitle": "Planner + scheduler"
}
```

## Theme radii and line cleanup

Owner refinement: use actual theme corner rounding and cleaner linework. The examples now derive `--radius` from `--radius-base` and the brand-ui decoration factor. Controls use the organization theme's `--control-radius`; cards and projected solid profiles use the base radius. Surface detail uses the corresponding small/medium/large radius roles, clamped to valid geometry. Explicitly square motifs stay square. Rounded face clipping keeps surface artwork within its parent outline.

Both registered themes resolve controls/cards to 4px. A browser probe overriding the base to 8px changed the projected geometry; full decoration reduced it to zero. This verifies the radius is actually consumed, not merely named in CSS. The exported SVG resolves the current radius into its path geometry.

Removed the decorative ground grid, made routing continuous, standardized fine strokes to 1px and emphasis to 1.5px, and separated solid fill from rim paths. Shared top edges are no longer stroked once per adjoining face. Cylinder bands similarly draw their top rim once. Subpixel diagonal antialiasing is still expected; no pixel-perfect cross-browser claim.

Local browser checks passed for both theme radii, dynamic geometry, square decoration state, all four standalone downloads and expanded engine bounds. Refined light/dark captures and a phone capture are saved under the local evidence directory; receipt: `radii.json`.

## Limits and next evidence

No hosted import, native SVG safety-contract pass, production integration, live database, screen-reader, contrast measurement or cross-browser claim. The exported SVG contains prototype classes/styles rather than the current kit's seven-token contract. Dense surface text requires zoom. The custom construction approach proves visual intent only: production work must map approved recipes and states onto the native kit/runtime, preserve actual named-part contracts and independently verify theme/print/export parity.

## Owner quality review — not an accepted visual benchmark

The owner finds these examples raw compared with Anatomy and Iso-glow. Record that as a failed visual-quality gate, despite the functional checks below. The gallery currently proves selection, standalone packaging and theme/radius experiments; it does not prove the required craft or animation engine integration. Preserve it as comparison evidence. The next benchmark and correction are specified in the [system concept](2026-11-01-technical-illustration-system-concept.md#quality-correction-after-reference-comparison).

# Citations

- [Interactive examples](2026-11-01-technical-illustration-examples.html)
- [Revised system concept](2026-11-01-technical-illustration-system-concept.md)
- [Proposed authoring workflow](2026-11-01-technical-illustration-skill-redesign.md)
- [Earlier skill trials](2026-11-01-technical-illustration-skill-trial.md)
- Theme light (in the source repository) and theme dark (in the source repository)
- [Native illustration standard](../../../../docs/illustration-standard.md)
