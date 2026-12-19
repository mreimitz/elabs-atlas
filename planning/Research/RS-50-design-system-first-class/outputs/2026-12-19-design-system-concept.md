---
type: "Research Output"
title: "Design area as a first-class design system: concept and prototypes"
description: "Competitor comparison, information architecture, page-by-page prototypes, contract delta and draft roadmap items for turning the Design area into one page per design system."
tags: ["research", "output", "RS-50"]
timestamp: "2026-12-19T12:50:00Z"
status: "review"
---

# Design area as a first-class design system

**Status: a proposal.** Nothing here is implemented, and nothing here changes a current contract until a roadmap item does. The editable prototypes are on the Design canvas `https://claude.ai/artifact/UqTrtGcwHgrK5eS8ah5WRC` (section "RS-50", private to the owner). The JPEGs in `prototypes/` are its exports, taken 2026-12-19. Finding numbers refer to `docs/findings/2026-12-19-ui-audit-live.md`, round 3 (U-130 to U-141, root cause R13), and round 2 (U-121 to U-124).

## 1. The problem in one line

Atlas already stores a design system: the DG-547 design package, which is one theme plus its story and document designs, versioned and reviewed together. The Design area never shows it as one thing. People see four drawers of parts, small swatches with no values, a contrast failure hidden in a tab, artwork they cannot open, and no usage or export (R13).

## 2. What the others do

Summary of [the reference note](../sources/2026-12-19-design-system-products.md):

| Capability | Atlas today | Claude Design | Open Design | Canva Brand Kit | Supernova / zeroheight | Gamma |
| --- | --- | --- | --- | --- | --- | --- |
| One named object for the whole brand | Package exists in data, not in UI | Design system per organisation | Design System page per DESIGN.md | Brand Kit | Design system workspace | Workspace theme |
| Start from existing material | No | Code, decks, Figma, logos, fonts | DESIGN.md | Upload logos, colours, fonts | Figma, Storybook, code | PowerPoint import |
| Preview cards for colour, type, brand | Swatch rows | Yes | Swatch grid and live showcase | Category tiles | Token and doc blocks | Theme editor preview |
| Light and dark values together | Separate preview toggle | n/a | n/a | Colour themes | Figma modes | n/a |
| Default for new work | Yes (default theme) | Yes | Per project | Kit per team | n/a | Workspace default |
| Guard rails | Review before publish | n/a | n/a | Brand Controls restrict colours and fonts, approval before publish | Governance | None; existing files not updated |
| Machine-readable export | MCP `design` facade only | DESIGN.md, CSS, SKILL.md | DESIGN.md | n/a | Code exporters, MCP | n/a |

**Where Atlas can lead:** it already has versions, review, pinning and an MCP facade, which most of these tools lack. It also shows one system across slides, documents, diagrams and illustrations. The gap is presentation and exchange, not the model.

## 3. Information architecture

```
Design (home)                         one card per design system + reviews + owners
└── <design system>                   = DG-547 package; local navigation:
    ├── Overview                      brand hero, colours, type, logos, slides, documents, diagram look, health
    ├── Colours                       roles grouped; light | dark; HEX/OKLCH; contrast; used by
    ├── Type                          families as specimens; scale per surface
    ├── Logos                         variants per ground, clear space, sizes, downloads
    ├── Artwork                       grouped by kind; ground toggle; detail drawer with usage
    ├── Slides                        story design: layouts with slots, master, presenting, waiting screen
    ├── Documents                     document designs: families, pages, art placement
    ├── Diagrams                      diagram look: node, flow, zone and infrastructure styles
    ├── Usage and export              adoption by version and kind; health; DESIGN.md, CSS, tokens JSON, brand pack; MCP lines
    └── Versions                      history panel (RS-49 spec) with avatars, compare, restore
```

- The sidebar lists design systems under Design, not kinds.
- Design systems are an asset kind. Official ones live in the Design area. Others can live in any folder, and a folder can name a design system for everything below it ([scope concept](2026-12-19-design-system-asset-and-scope.md), DG-611).
- Editing any page opens the shared editor (RS-46 header) on a package draft, with *Propose for review* as the one primary action.
- "New theme" and "New draft" become one *New design system* action (start empty, copy, or import). *Edit* on an existing system starts its draft.

## 4. Pages

Each row pairs a live screenshot with the proposal.

| Page | Before | After | Answers |
| --- | --- | --- | --- |
| Design home | ![](prototypes/before-home.jpg) | ![](prototypes/after-home.jpg) | U-122, U-130 |
| Overview | ![](prototypes/before-themes.jpg) | ![](prototypes/after-overview.jpg) | R13, U-132 |
| Colours | ![](prototypes/before-theme.jpg) | ![](prototypes/after-colours.jpg) | U-123, U-131, U-132, U-137 |
| Type | ![](prototypes/before-theme-fonts.jpg) | ![](prototypes/after-type.jpg) | U-121, U-141 |
| Editing | ![](prototypes/before-new-theme.jpg) | ![](prototypes/after-editor.jpg) | U-133, U-139 |
| Artwork | ![](prototypes/before-artwork.jpg) | ![](prototypes/after-artwork.jpg) | U-124, U-135 |
| Slides | ![](prototypes/before-story-design.jpg) | ![](prototypes/after-slides.jpg) | U-124, U-136 |
| Usage and export | ![](prototypes/before-document-design.jpg) | ![](prototypes/after-usage.jpg) | U-134, U-138 |

### Rules the builder checks against

- **Every colour shows its value.** HEX by default with a copy button, OKLCH on request, light and dark side by side, grouped by role (Surfaces, Text, Accents, Status). Contrast is measured against the background the role is used on. *Overridden* is gone: a side note says what differs from the base system.
- **Every problem surfaces once, at the top.** The overview's Health block lists failing pairs and missing logos, each with one action ("Fix in a draft", "Upload").
- **Real content previews.** The editor previews the owner's own slides, documents and diagrams in Light, Dark or side by side. The impact line ("changes 142 assets; 6 pinned stay") shows before *Propose for review*.
- **The colour picker shows contrast while you pick,** and suggests the system's own colours first.
- **Artwork stays visible.** Thumbnails sit on a checkerboard or on a dark ground. Every card shows its usage, and opens a drawer with both grounds, anchoring, colours, usage, download and who added it (avatar).
- **Slides show their slots.** The selected layout is drawn large with title, body, footer and page slots, plus usage and the type it uses.
- **People appear with avatars** everywhere: owners on cards and the hero, reviewers, publishers, artwork authors, version entries.
- **Icon buttons with tooltips** for actions; one lime primary per page (*New design system*, *Edit*, *Propose for review*).

## 5. Contract delta (proposal)

- **UI:** routes `#m/design` (home), `#m/design/<system>` (overview) and `#m/design/<system>/<page>`. Existing theme, story-design and document-design addresses redirect to the matching page.
- **Read model:** one endpoint per system returns the package with members, resolved colours for both modes, contrast pairs, health items and usage counts by version and kind. The pages render from it.
- **Exports:**
  - `GET …/export?format=design-md|css|tokens-json|brand-pack`;
  - DESIGN.md follows the community layout read by Claude Design and Open Design (brand, colours, type, logos, rules);
  - tokens JSON follows the W3C design-tokens draft with both modes.
- **MCP:** `design` verb `read` gains `part` (`overview`, `colours`, `type`, `logos`, `artwork`, `slides`, `documents`, `diagrams`, `usage`, `design-md`). Verb `draft` accepts colour edits by role name. A row goes into `docs/managed-mcp.md` and the contract version is bumped (DG-330 rule).
- **Import (if the owner wants it):** start a system from DESIGN.md, a PowerPoint or a PDF. Colours, fonts and logos are extracted into a draft for review. Nothing publishes without review.

## 6. Roadmap items (allocated 2026-12-19)

1. **DG-603** **Design system read model and routes.** The package read endpoint, the redirects and the overview page. It depends on nothing new. It is the first slice and fits one batch.
2. **DG-604** **Colours and Type pages.** Role groups, modes side by side, values with copy, contrast matrix, type specimens and scale.
3. **DG-605** **Artwork and Logos pages.** Grouping, ground toggle, detail drawer, usage, downloads; logo variants.
4. **DG-606** **Slides, Documents and Diagrams pages.** Layout gallery with slots, document pages, diagram look.
5. **DG-607** **Usage, health and DESIGN.md export.** Adoption, health items with actions, DESIGN.md export and MCP `part=design-md`; CSS, token JSON and brand pack later (owner decision 3).
6. **DG-608** **Design system editor.** Shared header (RS-46), changed marks, contrast-aware picker, live preview of own content, impact before proposing.
7. **DG-609** **Start a design system from DESIGN.md, PowerPoint or PDF.** Import into a reviewed draft with "check this" marks (owner decision 2).
8. **DG-611** **Design system as an asset kind in folders; the nearest design system.** Design systems live in any folder; a folder names one for everything below it; resolution is own choice, nearest folder, workspace default. See [the scope concept](2026-12-19-design-system-asset-and-scope.md).
9. **DG-610** **On brand by default, off brand per asset.** On-brand pickers and checks for people and assistants, a per-asset off-brand switch, sharing unchanged, Public gated by an administrator setting (owner decision 4).

## 7. Owner decisions (2026-12-19)

1. **Name and structure: "Design system".** The DG-547 package is shown in the UI as a design system, with one overview page and local navigation. It replaces the four drawers, and old theme, story-design and document-design addresses redirect.
2. **Import: DESIGN.md, PowerPoint and PDF brand guides.**
   - Each import makes a draft for review; nothing publishes without review.
   - DESIGN.md maps directly to roles.
   - PowerPoint and PDF go through extraction. Every extracted value needs a "check this" mark the owner can confirm.
   - Draft item 7 is in scope. It splits into DESIGN.md first, then PowerPoint, then PDF.
3. **First export: DESIGN.md.** CSS variables, design-token JSON and the brand pack follow later. Draft item 5 ships DESIGN.md export together with the MCP `part=design-md` read.
4. **Guard rails: on brand by default, off brand per asset** (owner, 2026-12-19, 13:11).
   - Every asset stays on its design system's colours and fonts by default.
   - An author can switch one asset to off brand.
   - Off-brand assets can be shared with people as usual.
   - Administrators decide whether off-brand assets may be published to Public (proposed default: not allowed).
   - Details and refusal rules are in DG-610.

# Citations

- `docs/findings/2026-12-19-ui-audit-live.md` (this repository), rounds 2 and 3
- `planning/Research/RS-41-complete-theme-ai-operable/outputs/2026-12-06-theme-package-build-plan.md` (this repository)
- [Reference note](../sources/2026-12-19-design-system-products.md)
- Design canvas: https://claude.ai/artifact/UqTrtGcwHgrK5eS8ah5WRC (export of 2026-12-19)
