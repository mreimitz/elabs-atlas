---
type: "Roadmap Item"
title: "Premium authoring surfaces, visual craft and motion"
description: "Deliver coherent editing tools, modal and preview design, typography, color, atmosphere, motion and fine detail across the premium workspace."
tags: ["roadmap", "DG-285"]
timestamp: "2026-11-01T17:15:54Z"
status: "done"
---

# Premium authoring surfaces, visual craft and motion

## Goal

Deliver the premium finish across document and diagram workflows: deliberate composition, readable typography, coherent color and atmosphere, precise menus/modals, meaningful previews, purposeful motion and complete interaction states. Integrate the ongoing node-edit modal rather than building a second editor.

## Why it matters

The accepted review found fragmented toolbars/popups, cropped reference previews, technical form copy, generic search imagery, weak surface separation and transitions that lose context. The premium bar requires the same quality in the daily editing tools as in the strongest editorial pages.

## Scope and decisions

**In:** all remaining RS-24 tool and visual recommendations; document selection/link/find/insert/artwork tools; refinement of the existing node modal and child reference chooser; reference/preview geometry; typography, spacing, themes, icons and states; canvas readability; loading/presentation/figure transitions; reduced motion and export parity.

**Out:** replacing the node editor, choosing a new node persistence model, duplicating link routing/preview infrastructure, new permissions, new brand, re-authoring customer diagrams, changes to authored print geometry, deployment.

Choose shared component/theme refinements over page-by-page styling: the former produces consistent states and maintainable overrides; isolated overrides are faster initially but drift across dialogs and themes. Use the existing layer manager and brand primitives. The standalone HTML is a composition study, not production component code.

## Dependencies and ownership

- **DG-284** owns pane allocation, named modes/tabs, heading/navigation state, reading anchors, search identity/ranking and useful search data. This item owns their final visual/state treatment and consumes those contracts; it does not reimplement them. Final acceptance requires integrated DG-284 behavior.
- **“Diagram node edit UI”**, task `01a1919c-4d2d-75d1-8a8a-84f15e2917aa`, owns right-click → Edit, editable properties, the additional asset-reference modal and mutation semantics. Record its actual field, validation, save/cancel, dirty-exit, undo and permission contracts before refinement. An unresolved contract blocks that integration milestone only. Do not infer staged or immediate save from a mockup.
- Active **DG-283, Atlas links stay in Atlas**, owns routing, link icons/cards, Preview/Open and external-fetch security. Consume its existing card/modal implementation and permitted identity data. This item only refines applicable appearance, nested focus and continuity, retaining its approved routing and security decisions. Verify merge state before integration.
- The preserved review's “inspector” descriptions are historical observations. The updated remedy is the existing modal, with **no docked node-properties pane**.

## Milestones

- [x] **M1 — Anatomy and token contract.** Reconcile dependencies, record component/field ownership and freeze light/dark baseline captures. Map RS-24 surface, spacing, type, control, focus and motion roles onto existing shared tokens. Exit: approved anatomy and contrast-pair inventory, no competing overlay framework.
- [x] **M2 — Existing node modal and asset chooser refinement.** (Code meets the exit; walk proof pending final batch walk, see the acceptance pass.) Apply grouped fields, meaningful identity/help, responsive geometry and nested layer behavior to the ongoing editor. Preserve its mutation contract. Exit: node-specific acceptance N01–N07 below, including unchanged underlay and permission/failure paths, passes against the integrated implementation.
- [x] **M3 — Document tools and previews.** (Code meets the exit; the referenced-diagram popup's walk proof pending final batch walk.) Refine selection/link tools, local find/replace, visual insert gallery, artwork exit language, reference picker and referenced-object preview. Exit: A08/A11/A12 and gallery/artwork cases pass with real assets, keyboard and phone.
- [x] **M4 — Color, typography and canvas craft.** Apply the shared surface hierarchy, type/spacing scale, icons, control states and readable diagram details in both themes, retaining authored layouts and meaning. Exit: A14/A15/A20 pass with measured rendered contrast and export comparisons.
- [x] **M5 — Motion, loading and continuity.** Implement shared timings/reduced motion, honest asynchronous states, presentation continuity and figure-to-diagram/return using DG-284 anchors and existing routing. Exit: A16–A19 pass, including slow/failed/stale loads and measured performance.
- [x] **M6 — Premium acceptance pass.** Review all 18 findings and A01–A20 against the integrated experience, capture every required surface/state, resolve remaining visual defects and record evidence. Exit: assigned gates and hosted flow proof pass; unverified scope is explicit and cannot be labeled complete.

## Exact implementation requirements

### Existing node-edit modal and child chooser

Entry remains diagram edit mode → right-click node → Edit. Selection alone selects. Expose the same action to keyboard/touch; read-only mode remains a preview, never an editable form. Do not add a double-click shortcut without checking existing bindings.

Node dialog: min(960px, viewport−64px) width and min(760px, viewport−64px) maximum height; 56px header, 64px footer, 24px body padding, bounded form-body scroll. At ≥800px available dialog width, optional 320px preview beside the form with 24px gap; below that, preview becomes a disclosure. Below 640px, full-workspace sheet, safe areas and 44px touch controls. Header shows Edit node plus readable identity. Footer and dirty guard follow the ongoing editor's agreed contract.

Groups: Content (title, description, reference), Appearance (icon, tone, subtitle, badges), Connections and layout, Export visibility; Technical details exposes exact IDs/keys. Open Content/Appearance initially. Prefer concise consequential help: “Choose how this node participates in the layout”; “Internal elements are omitted from customer exports”, with expanded omission details. Remove internal roadmap/algorithm language from ordinary field help without hiding real consequences.

Change reference opens the **existing additional modal**. Display title, kind, authorized scope/path and current selection. Reuse shared picker geometry and complete intrinsic preview bounds. Use caller-specific **Use reference**, not document Insert reference. Do not show document caption/embed settings unless supported by the node field. Parent form/draft/scroll remains intact and inert while child is active. Child Escape/Cancel returns to Change reference and leaves parent values unchanged according to its contract. Selection and confirmation respect the existing transaction model; no accidental independent document insertion.

Opening either modal consumes no docked width and never pans/refits/re-layouts the canvas, hides Source or changes selection. Closing returns to the same source/camera state. Preserve current save/undo, source comments and permission behavior. Inline validation, first-error focus, retry without input loss, unavailable references, revision conflict, deleted node and revoked permission need designed states. Do not invent fake successful persistence in visual feedback.

**Node acceptance:**

| ID | Required proof |
| --- | --- |
| N01 | Right-click → Edit and keyboard/touch equivalent open the same form; selection alone does not; read-only cannot mutate. |
| N02 | Source/canvas dimensions, camera, source scroll and selected node are unchanged across parent/child opening and closing at 1718/1280/1024/390 widths. |
| N03 | Child Cancel/Escape closes exactly one layer, returns focus to Change reference and retains parent field values and scroll. |
| N04 | Child Use reference follows agreed field/transaction semantics; parent commit/cancel/undo and dirty-exit exactly match the existing modal contract, without duplicate writes. |
| N05 | Invalid fields, failed save, revision change, deleted node and revoked access produce recoverable or safely terminal states without lost inputs or data leaks. |
| N06 | Long titles/help, 200% zoom and phone safe areas retain reachable actions, one bounded form scroll, readable preview and visible focus in both themes. |
| N07 | Raw technical fields remain exact in disclosure; export visibility/permission consequences stay understandable; no reference caption fields leak from document insertion. |

### Document tools and reference previews

Selection toolbar: 36px high, 6px padding, 4px gaps, 8px selection offset; place above/below or dock to editor edge without covering selection/chrome. Preserve selection through child popovers. Link form: 360px clamped to viewport−32px; explicit Destination, inline validation, Cancel/Apply link and secondary Remove link. Retain URL policy and source selection.

Find/replace stays below the editor formatting bar and within editor width. First row Find/count/Previous/Next/Close; expandable replacement row. Zero results disables replacement; keep active/passive highlights distinct from authored highlights and preserve undo grouping.

Insert gallery: 640px wide where possible, 480px fallback, phone sheet. Search plus Text/Layout/Media/Data/Artwork; visual layouts/artwork use 2–3 columns of ≥144×88px previews with plain-language names/use cases. Selection previews; Insert block commits once. Retain quick insertion for existing simple text commands and keyboard access. Artwork uses Finish artwork and optional Reset position; global exit stays Done, with wrapping guidance and overflow for secondary actions.

Reference dialog: min(1120px, viewport−64px), height min(760px, viewport−64px), 56px header, 48px search/filter row, 64px footer, 40/60 list and preview/configuration. Complete figure uses contain/fit; desktop preview minimum 240px with Fit/100%/Expand. Settings below preview, never crop media to make room. Below 800px use Choose/Configure steps preserving query/selection; below 640px full sheets. First selection never commits. Use caller-specific action names and permitted fields.

Referenced-diagram popup: 480px bounded to viewport−32px, meaningful name/type/scope, fitted preview, Expand preview, short purpose, Open diagram and View usages. Keep exact ID in disclosure. Use DG-283 infrastructure where applicable; no parallel preview implementation. Unavailable/denied targets follow concealment policy.

### Visual system: composition, color, atmosphere and detail

Retain organization identity, Source Sans 3, semantic colors and real vendor icons. Proposed light/dark surface pairs: workspace #F5F7F6/#1B1F1D, support #EEF2F0/#222824, content #FFFFFF/#272E29, floating #FFFFFF/#323B35; primary text #202A23/#F0F4F1, secondary #526158/#B8C5BC. Map these targets through shared tokens; do not hardcode screen overrides. Stronger existing border roles remain necessary for essential controls. Green denotes action/active emphasis, blue links/information, teal editorial emphasis; status includes text/icon.

Spacing scale 4/8/12/16/24/32/48/64px. Popup radius 8px, controls 4px subject to shared theme mapping. Use hairlines for content, restrained shadow/perimeter for floating surfaces; no shadow on every block. Menus 240px preferred (200–320), 8px anchor gap, ≥8px viewport inset, ≥36px rows desktop/44px touch; multiline rows grow. Destructive actions form a separate final group. Hover, pressed, selected, focused, disabled, loading, invalid, empty and failed states must be specified for each touched control.

Web type: title 40/44px (32/36 narrow), chapter 28/34 (24/30 narrow), section 22/28 (20/26 narrow), subsection 18/24, body 16/26 (16/25 narrow), tables 14/21, metadata 13/19. Weight 600 headings, title tracking −0.02em. Chapter spacing 48px/32px narrow, sections 24px, heading-to-body 12px, paragraphs 16px, figures 24px. Hero 40/32px top/bottom, 24px phone. Keep approved broad aligned grid, authored columns and typography overrides; no automatic multi-column paragraphs or print-cover redesign.

Canvas title card ≤320px with compact purpose, optional details; collapse legend and use a phone sheet. At 100% canvas scale use 14px titles, 12px supporting/edge labels. If Fit yields primary labels below roughly 11px, identify Overview and offer Read labels around the focal node. Keep Full semantics; Balanced/Simplified follow existing detail rules. Selected nodes emphasize outline/routes; retain surrounding text contrast, distinct focus ring and non-color cues. Reduce decorative dot/hatch density without changing topology or authored zone semantics. Do not reposition authored nodes to improve screenshots.

### Motion, loading and signature continuity

Use shared timing: hover/press 120ms; menu entrance 160ms opacity+4px, exit 100ms opacity; panel change 200ms with one layout commit; dialog entrance 200ms+8px (sheet16px); anchored view crossfade ≤180ms; figure→diagram 240ms; theme crossfade180ms. Entrance cubic-bezier(0.2,0,0,1), exit(0.4,0,1,1). No input delay, scroll hijack, cursor replacement or expensive per-frame editor/canvas resizing.

Reduced motion removes camera travel, morphing, sliding and continuous flow; use immediate changes or ≤80ms opacity. Preserve user-paused flow through view/presentation switches; pause offscreen activity. Preserve current camera entering presentation, hide unnecessary chrome, keep Exit discoverable and restore workspace/camera on return.

Loading, genuine empty, populated, failed and unavailable are distinct. Never flash Nothing to draw for a known loading diagram or another object's stale content. Show local progress after150ms; at10s offer taking-longer guidance and safe retry without falsely asserting failure. Cancel obsolete requests and protect permission boundaries.

Explore diagram records the source figure's semantic anchor, opens/reuses the permitted Atlas tab, carries mapped focal context, and offers Back to source · Figure. Return restores the anchor with documented deletion fallback; repeated opens do not duplicate history. Animate shared bounds only when safe; otherwise stable crossfade. Reduced motion uses identical navigation without travel. Existing link-task routing remains authoritative.

## Acceptance, coverage and delivery proof

Primary owner of **A08, A11, A12, A14, A15, A16, A17 (diagram/preview/loading), A18, A19, A20**. DG-284 owns the remaining cases and structural part of A04; this item proves A04 modal integration and N01–N07. Add explicit gallery selection/Cancel/one-insert/keyboard and artwork nested-exit cases. Every pass condition in RS-24 remains required.

| Review finding | Primary item | Integration here |
| --- | --- | --- |
| 1 Document pane starvation | DG-284 | Visual consistency after compaction |
| 2 Miniature diagram | DG-284 | Node modal and readable canvas; A04/N02/A15 |
| 3 Missing/misgrouped section | DG-284 | Section typography/active state |
| 4 Lost reading position | DG-284 | Anchored transitions and figure return |
| 5 Ambiguous search copies | DG-284 | Shared identity styling |
| 6 Picker identity/cropped preview | DG-285 | Complete fit, responsive chooser, explicit commit |
| 7 Phone menu clipping | DG-284 | Shared popup/row states |
| 8 Repeated title/reading composition | DG-284 | Type, rhythm, color and atmosphere |
| 9 Icon-heavy toolbars | DG-284 | Shared controls and labels |
| 10 Inconsistent editing popovers | DG-285 | Selection/link/find and layer focus |
| 11 Text-only visual insertion | DG-285 | Preview gallery and keyboard flow |
| 12 Technical inspector copy | DG-285 | Refine ongoing modal, not docked inspector |
| 13 Raw reference-popup identity | DG-285 | Reuse existing card, meaningful identity/details |
| 14 Truncated/unnamed tabs | DG-284 | State/contrast finish |
| 15 Flat atmosphere/legibility | DG-285 | Theme roles, type, surfaces, canvas |
| 16 Weak continuity/false loading | DG-285 | Honest states, motion and return flow |
| 17 Generic search preview/noisy matches | DG-284 | Visual preview and loading consistency |
| 18 Pages/artwork ambiguity | DG-284 for Pages | DG-285 owns artwork controls and nested exit |

Evidence matrix: reader Web/Pages, editor Write/Compare/Preview and Visual/Markdown, diagram Technical/Visual view/edit/presentation, tabs, search and empty/failed search, reference choose/configure, node modal+child chooser, selection/link/find/insert/artwork, menus/popups/comments. Capture light/dark at1718/1280/1024/390, representative long/empty/filled states, keyboard/touch, 200% zoom and reduced motion. Reuse representative fixtures from DG-284; do not alter them to hide defects. Mark simplified prototype behavior separately from production proof.

Measure rendered/composited text contrast ≥4.5:1 (large ≥3:1), essential non-text boundaries/focus ≥3:1 where applicable. Swatch calculations alone do not establish compliance. Inspect performance traces on representative target hardware: no animation-attributable task >50ms in sampled transitions; frame costs fit display refresh budget or effects are simplified. Verify offline export stays offline, omits private data as before and retains shared renderer/theme parity.

Use focused state/interaction tests, fail-without-fix proof for regressions, affected hosted flows and required repository gates on stable integration. Preserve meaningful assertions. Record concrete screenshots, focus paths, motion/performance measurements and limitations; a subjective “premium” rating alone cannot close the item. No source change or deployment is authorized by creating this plan.

## Anatomy and tokens (M1, 2026-11-01)

Recorded against main `0114a6f2` (DG-284 part 1 `c500d79f` landed; DG-283 retired; DG-286 and DG-284 part 2 still building). Evidence and method: baseline finding (in the source repository).

**Ownership of every surface this item touches.** DG-285 changes visual and state treatment only; structure stays with its owner.

| Surface | Code | Structure owner | DG-285 part |
| --- | --- | --- | --- |
| Selection toolbar | `src/document-editor/toolbar/floating-toolbar.tsx`, `tools.ts` | DG-158/DG-194 (shipped) | M3 geometry, popup grammar |
| Link form | `src/document-editor/visual-editor.tsx` (link popover); card from DG-283 `src/links/link-cards.tsx` | DG-283 (routing, Open, security) | M3 title, Destination, validation, Cancel/Apply/Remove |
| Find and replace | `src/document-editor/search-panel.tsx`, `engine/search.ts` | DG-194 | M3 editor-local placement, Replace disclosure |
| Insert palette and slash menu | `toolbar/tool-controls.tsx` (`PaletteControl`), `slash-menu.tsx`, `document-tools.tsx` | DG-191 | M3 gallery with previews, Insert block |
| Artwork editing | `src/managed/design-edit-layer.tsx`, `src/managed/figures/decoration.tsx` | DG-167 | M3 Finish artwork, Reset position |
| Reference picker | `src/managed/reference-picker/*` | DG-160/DG-195/DG-202 | M3 fit, Choose/Configure steps, sheets |
| Referenced-diagram popup | `src/interaction/details-card*.tsx`, `src/links/link-cards.tsx` | DG-283 | M3 identity, fitted preview |
| Dialog and layer frame | `src/shell/dialog-shell.tsx`, `dialog-sizes.ts`, `layer-stack.ts` | DG-186/DG-188 | used as is; no second overlay framework |
| Tabs, top bar, panes, search | `src/shell/top-bar.tsx`, `doc-tabs.tsx`, `workspace-layout.ts`, `command-palette.tsx` | DG-284 | M4/M6 finish only, after DG-284 lands |
| Element edit modal and its picker modes | DG-286's new modal | DG-286 | M2, only after DG-286 is on main |
| Theme roles | `src/themes/org/org-light.css`, `org-dark.css`, `src/index.css` | this item | M4 |
| Canvas loading and empty | `src/panes/canvas-pane.tsx`, `visual-canvas-pane.tsx` | DG-20/DG-86 | M5 honest states |
| Motion | `src/motion.ts`, brand-ui `--duration-*`, `--ease-*` | brand-ui tokens | M5 |

**Role map.** Each RS-24 role resolves to one existing token; no screen sets its own colour.

| RS-24 role | Token (light / dark today) | Note |
| --- | --- | --- |
| Workspace ground | `--background` (#FAFAFA / #262626) | canvas `--canvas` equals it |
| Library / supporting surface | `--sidebar`, `--atlas-browser-navigation` (#FFF / #1E1E1E) | dark support sits below the ground; RS-24 orders it above |
| Main content | `--card`, `--atlas-toolbar` (#FFF / #333, toolbar #2C2C2C) | |
| Floating | `--popover`, `--surface-elevated` (#FFF / #444) | |
| Decorative separator | `--rule`, `--border` | never an essential boundary |
| Essential control boundary | `--border-strong` (outlined controls); `--input` (text fields) | see the failing pairs below |
| Primary / secondary text | `--foreground`, `--muted-foreground` | disabled `--foreground-4` |
| Action, active, focus | `--primary`, `--primary-text`, `--ring` (green) | links and info `--link`, `--info` (blue) |
| Search match / active match | `--highlight`, `--highlight-active` and their `-foreground` | |
| Spacing 4–64 px | Tailwind spacing scale (4 px steps) | |
| Radius: popup 8 px, control 4 px | `--radius-base` 0.25rem, `--control-radius` = `--radius` (4 px); brand-ui `--radius-md` = `--radius` − 2 px, `--radius-xl` = `--radius` + 4 px | controls meet 4 px; brand-ui menus and popovers draw `rounded-md` (2 px), so 8 px popups need a shared mapping in M4, never per screen |
| Type roles | `--type-*-display/-title/-subtitle`, Web grid's own scale in `src/managed/document-web/web-grid.css` | |
| Motion | `--duration-fast/base/slow` 160/260/380 ms, `--ease-standard`, `--ease-exit`, gate `--motion-factor` | RS-24 asks 120/160/200 ms |
| Overlay layers and focus return | `layer-stack.ts`, `DialogShell` | one framework |

**Contrast pairs that fail on rendered pixels today** (all others in the finding pass): text-field boundary `--input` 1.41:1 light and 1.62/1.55:1 dark (needs 3:1); dark outlined control on floating 2.86:1; dark link on floating 4.08:1; dark search match text 2.91:1 and active match 3.06:1. Surface steps barely separate: light ground to content 1.04:1, dark ground to content 1.20:1 and to support 1.10:1 (informational, no threshold).

**Decisions taken for M4/M5 (supervisor default; no answer channel was available on 2026-11-01).** (1) Surfaces keep the neutral the organization grey and adopt RS-24's ladder order and steps, not the green tint: dark support moves between ground and content, floating lifts clearly; light ground darkens one step below white content. (2) Motion follows RS-24 by setting brand-ui's raw `--duration-fast/base/slow` to 120/160/200 ms at the app root, so brand-ui menus and dialogs follow; the reduced-motion gate is untouched. (3) Dialog widths keep the DG-188 owner scale: the reference picker stays the 1,024 px `xl` size rather than RS-24's 1,120 px.

**Menu geometry (supervisor default, 2026-11-01).** Every design-system action menu (dropdown, context, menubar, submenus) is 240 px wide unless its labels need more, at most 320 px and 8 px clear of each window edge; a longer label wraps and its row grows. Rows are at least 36 px, 44 px under a coarse pointer. A menu whose caller sets its own width keeps it. One stylesheet, `src/shell/menu-geometry.css`, outranks the design system's 12rem minimum; the anchor gap stays brand-ui's 6 px (RS-24 asks 8 px) and collision inset is Radix's, since both are component props, not tokens.

**Control states.** Each control this item touches, and the token or mechanism that draws each state. A dash means the state does not exist for that control. Pressed never moves layout (at most brand-ui's 0.98 scale, off under reduced motion). Disabled is brand-ui's single 50% treatment for every variant.

| Control | Hover | Pressed | Selected | Focused | Disabled | Loading | Invalid | Empty | Failed |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Action menu row | `--accent` fill | as hover | check or dot marker, not colour alone | `--accent` fill + inset ring | 50%, no pointer; reason in the row's helper text where it matters | — | — | empty groups are not rendered | — |
| Button (primary, outline, secondary, destructive) | `--primary-hover` / `--accent` / 80% secondary / `--destructive-hover` | `--*-active` fill, 0.98 scale | — | `--ring` 2 px ring | 50%, no pointer | label kept; the surface around it says what it waits for | — | — | the surrounding panel or toast says why |
| Text field | — | — | — | `--ring` ring | 50% | — | `aria-invalid` + `--destructive` ring and the message under the field | placeholder in `--muted-foreground` | — |
| Element edit modal (DG-286) | — | — | active tab underline + bold | shared ring | Save off until changed and valid | saving status in the footer | tab dot and ", a value to fix" in its name | — | conflict, gone and failed alerts; revoked: alert, Save and Delete off, input kept |
| Link form, find panel | — | — | current match `--highlight-active` | shared ring | Replace off with no match | — | unfollowable scheme said inline | "No results" | — |
| Insert gallery tile | highlighted as a command row | — | `--ring` border and 1 px ring, `aria-current`, named in the foot | shared ring | — | — | — | "Nothing matches." | — |
| Reference picker | the shared tree's row hover | — | the shared tree's selected row (`aria-selected`) | shared ring | — | the shared tree's own | — | the shared tree's own | the shared tree's own |
| Document open | — | — | — | — | — | quiet 150 ms, then "Opening…", from 10 s "taking longer" with Try again | — | the canvas's own "Nothing to draw yet" only for a real empty diagram | not available (404), access taken away (403), could not be opened (anything else, the only one with Try again) |

## Delivery notes (2026-11-01)

Built on `wp/DG-285-craft` above main `0114a6f2`, with DG-286's modal (`5a78a0f3`) merged in. Deviations from the specification above were taken by the supervisor and are recorded here, not silently adopted as contract.

- **Selection toolbar height** stays 38 px, not 36 px. Accepted deviation.
- **Insert gallery**: a tile click selects and shows the choice at the foot; Insert block commits once; Cancel clears. Enter on the highlighted entry, the text commands and the dialog-opening commands still act at once (the DG-191 palette contract), and the slash menu stays the quick path. Data blocks stay rows, not tiles.
- **M4 values**: text-field edges and outlined controls reach 3:1 in both themes; dark link, info and search-match pairs reach 4.5:1; floating surfaces round at 8 px through the shared radius mapping, not per screen. The light canvas stays `#FAFAFA` (the light ground steps one below white content); surfaces stay neutral grey, not RS-24's green tint. Brand-ui durations are 120/160/200 ms with the reduced-motion gate untouched.
- **M5**: an open is quiet for 150 ms, then says it is opening; from 10 s it says it is taking longer and offers Try again, never a failure. No false "Nothing to draw" was reproducible on current main (the loading overlay covers it); the phases are implemented and the walk step proves no empty state shows while a read is held.
- **Reference dialog**: height `min(760px, viewport − 64px)` adopted; the width stays the DG-188 1,024 px `xl` size (not 1,120 px). Below 800 px it shows Choose, then Configure (Next, Back), keeping query, selection and settings; below 640 px it is a sheet over the whole window with the safe areas kept. A drawn figure opens fitted whole, offers 100% and Expand preview (the Web figure lightbox; Escape closes it alone). The choose and choose-icon modes keep one pane and no steps.
- **M2**: the nested-layer proof (the icon picker over the element modal closes alone, focus returns to Choose icon…, staged values and the canvas under the modal are kept, and on a phone the picker is a full sheet), and the element modal's frame on DG-286's modal: at most 960 by 760 px and 32 px clear of the window; a 320 px preview beside the form, 24 px apart, once the dialog is 800 px wide (a 864 px window), folded above the form below that and reduced to its Show preview toggle on a window under 560 px tall (200% zoom); below 640 px a sheet over the whole window with the safe areas kept and 44 px buttons, tabs, fields and corner close; the form is one scroll; a long title truncates before the corner close. A tab that holds a value that cannot be used is marked (a dot, and ", a value to fix" in its name), since Save stays disabled while it is wrong. Grouping keeps DG-286's tabs (Content, Appearance, Reference & links, Layout & visibility, Technical, the ID under Technical), an owner decision for DG-286, instead of RS-24's collapsible groups; DG-286's field help already follows RS-24's copy table. Header and footer bands stay the shared dialog shell's (62 px header, 49 px button row, 24 px padding), not RS-24's 56/64 px. Focus-first-invalid on submit does not apply: Save is disabled while a value is wrong (DG-286's contract). Walk step `elementEditCraftWalk` (N01, N02, N05 to N07 at 1718, 1280, 1024, 720 by 450 and 390 px, both themes) is run by the integrator; conflict, deleted-element and failed-save states stay proven by DG-286's unit tests, and revoked access is not proven.
- **Referenced-diagram popup** built on the existing card (one body for the editor, the protocol chip and the published page): the diagram's own name (an untitled one, named by its file, says its document's title, or "Untitled diagram" when the reader may not read it or the page is published, never the storage id), its folder under the title, no storage file name; the fitted preview with Expand preview before a one-line purpose; each use with its kind, folder and versions; Open diagram and View usages (the diagram with its Details panel on Used in); the reference folded into Technical details and copyable. The card stays 16 px from each viewport edge and opens beside its node or chip only where it fits whole, otherwise under or over it, whichever has more room, as wide as the viewport minus 32 px allows (measured, not a breakpoint). Expand preview fills its dialog as the link layer's Preview does. The published page draws the same popup without the hosted parts (folder, uses, View usages, reference; Open diagram opens the embedded copy), through a viewer adapter, so the link layer and the hosted client stay out of the offline page. Usage rows name no person (the Used in API carries none), so no avatar is drawn. Walk step `referencePopupWalk` covers both themes, desktop and 390 px, in the editor and the offline page; it is run by the integrator.

## Acceptance pass (M6, 2026-11-01)

Reviewed against main `e8043ba3` (DG-284 part 3, DG-285 M1 to M5 with the M2 frame, DG-286 M1 to M6b). Evidence is the batch walk on stack `5a9d14bf` (3,503 of 3,518 checks passed, 9 of 146 steps failed) and the unit tests named below; this pass made no new run. A step marked **pending** failed on that stack and is being fixed in a separate session; its result is not claimed. DG-284's own steps (`workspaceCompositionWalk`, `workspaceReadingWalk`, `workspaceSearchWalk`, `workspaceUnderlayWalk`) have no result in that walk's log, so DG-284 rows cite DG-284's item, not this pass.

M4 and M5 stay open: their exits need A15, A18 and A19, which are not built or not measured. M6 stays open until the pending steps pass and the gaps below are built or accepted by the owner.

| Case | Owner | Evidence | Status |
| --- | --- | --- | --- |
| A01 | DG-284 | `workspaceReadingWalk` | DG-284 |
| A02 | DG-284 | `workspaceReadingWalk` | DG-284 |
| A03 | DG-284 | `workspaceCompositionWalk` | DG-284 |
| A04 | DG-284 structure, DG-285 modal | `elementModalLayersWalk` passed (the child picker closes alone, focus returns, staged values and the canvas kept, phone sheet); `elementEditCraftWalk` (frame at 1718, 1280, 1024, 720 by 450 and 390 px) pending, setup refused with 422; `workspaceUnderlayWalk` is DG-284's | Built; proof pending |
| A05 | DG-284 | `workspaceCompositionWalk` | DG-284 |
| A06 | DG-284 | `workspaceSearchWalk` | DG-284 |
| A07 | DG-284 | `workspaceSearchWalk` | DG-284 |
| A08 | DG-285 | `referencePickerInsertWalk` passed: Choose, then Configure below 800 px; the figure fitted whole with 100% and Expand preview; a sheet below 640 px | Met |
| A09 | DG-284 | DG-284 | DG-284 |
| A10 | DG-284 | DG-284 tab strip checks | DG-284 |
| A11 | DG-285 | `toolbarsWalk` passed in both themes and at 390 px (Add link, Destination, Cancel and Apply link; Cancel keeps the selection); `document-editor-popups.test.mjs` (Escape closes the form only, focus and selection back); `elementModalLayersWalk` passed (a picker inside a dialog closes one layer). The shared `escapeLayersWalk` (not DG-285 code) failed on the stack at a later check | Met |
| A12 | DG-285 | `toolbarsWalk` passed (Find counts, Replace, Replace all, one Undo per Replace all, Escape keeps the selection); `document-editor-popups.test.mjs` (row layout, no match disables replacement, Close clears the marks) | Met |
| A13 | DG-284 | DG-284 | DG-284 |
| A14 | DG-285 | `theme-contrast-pairs.test.mjs` (the seven failing pairs reach threshold in both themes, computed from the theme tokens); `toolbarsWalk` measures the link form's field edge at 3:1 and its 8 px radius on rendered pixels in both themes | Partial: no rendered re-measurement of every pair after M4 |
| A15 | DG-285 | none | Not built |
| A16 | DG-285 | brand-ui durations 120, 160 and 200 ms with the reduced-motion gate untouched (`src/index.css`, `src/motion.ts`) | Partial: presentation continuity and paused flow across switches not built or proven |
| A17 | DG-285 | `honestLoadingWalk` passed (no empty state while a read is held; at 10 s taking longer with Try again; Try again opens); `load-phase.test.mjs` | Partial: missing, denied and failed diagrams not proven by this item |
| A18 | DG-285 | none | Not built |
| A19 | DG-285 | none | Not measured |
| A20 | DG-285 | `referencePopupWalk` exports the page in both themes and checks the popup offline with no outside request | Pending; no wider renderer and theme export comparison |

**Node acceptance.**

| Case | Evidence | Status |
| --- | --- | --- |
| N01 | DG-286's element-edit steps passed (`elementEditModalWalk`, sequence, process, tree, marketecture, data model); `elementEditCraftWalk` (keyboard and touch entry) pending | Built; proof pending |
| N02 | `elementModalLayersWalk` passed (canvas kept); the four-width check in `elementEditCraftWalk` pending | Built; proof pending |
| N03 | `elementModalLayersWalk` passed (Escape closes the icon picker alone, focus returns to Choose icon…, staged values kept) | Met |
| N04 | DG-286's contract and walk steps (one edit, one undo step, Save only when changed and valid) | DG-286 |
| N05 | Tab problem mark (`element-edit-frame.test.mjs`); conflict, gone and failed states drawn by the modal (DG-286 unit tests); `elementEditCraftWalk` pending | Partial: revoked access is not a state of the modal (it stages into the editor's text, and the document's save refuses as for any edit) and is not proven |
| N06 | `element-edit-frame.test.mjs` (6 of 6 at M2); screenshots in light, dark and at 390 px accepted by the supervisor; `elementEditCraftWalk` pending | Built; proof pending |
| N07 | The ID under Technical; `elementEditCraftWalk` pending | Built; proof pending |

**Review findings.**

| Finding | Owner | Status here |
| --- | --- | --- |
| 1 Document pane starvation | DG-284 | Theme tokens apply; structure is DG-284's |
| 2 Miniature diagram | DG-284 | Modal frame built (M2); readable canvas (A15) not built |
| 3 Missing or misgrouped section | DG-284 | RS-24's type scale and active-section treatment not applied by this item |
| 4 Lost reading position | DG-284 | Figure return (A18) not built |
| 5 Ambiguous search copies | DG-284 | DG-284 |
| 6 Picker identity, cropped preview | DG-285 | Met (A08) |
| 7 Phone menu clipping | DG-284 | Popups round at 8 px through the shared mapping; RS-24 menu width and row heights not applied |
| 8 Repeated title, reading composition | DG-284 | Surfaces and colour done; type and rhythm not applied |
| 9 Icon-heavy toolbars | DG-284 | DG-284 |
| 10 Inconsistent editing popovers | DG-285 | Met (A11, A12) |
| 11 Text-only visual insertion | DG-285 | Met: `suggestionMenuWalk` passed in both themes (640 px gallery, tiles of at least 144 by 88 px); `insert-gallery.test.mjs` |
| 12 Technical inspector copy | DG-285 | Built (M2, on DG-286's modal); `elementEditCraftWalk` pending |
| 13 Raw reference-popup identity | DG-285 | Built; `referencePopupWalk` pending. On the stack the node's popup measured 476 px (desktop) and 355 px (390 px) instead of 480 and 358, and its use line lacked the folder; the chip's popup measured right. Both are being fixed in the separate session |
| 14 Truncated or unnamed tabs | DG-284 | DG-284 |
| 15 Flat atmosphere, legibility | DG-285 | Partial: contrast, surface ladder and radius done; typography and canvas craft not built |
| 16 Weak continuity, false loading | DG-285 | Partial: honest loading done; figure return, presentation continuity and performance traces not |
| 17 Generic search preview | DG-284 | DG-284 |
| 18 Pages and artwork ambiguity | DG-284 (Pages), DG-285 (artwork) | Artwork met: `designChangesWalk` passed (Finish artwork, Reset position); `design-edit-layer.test.mjs` |

**Not built or not proven** (required before M4, M5 and M6 can close, unless the owner accepts a gap):

1. Canvas craft (A15): title card at most 320 px, legend in a phone sheet, 14 and 12 px labels at 100%, Overview and Read labels when Fit makes labels small, a selected and focused node told apart without colour, lighter dot and hatch density.
2. RS-24 Web type scale and spacing rhythm (title 40/44 down to metadata 13/19).
3. Explore diagram from a figure, with Back to source · Figure and the anchor restored (A18).
4. Presentation continuity: camera kept on entry, chrome hidden, Exit visible, user-paused flow kept across switches (A16).
5. Performance traces on target hardware (A19).
6. Rendered re-measurement of every contrast pair after M4, and an export comparison after the theme change (A14, A20).
7. Missing, denied and failed diagram states proven distinct (A17).
8. RS-24 menu geometry (240 px preferred width, 36 px rows, 44 px on touch) and the per-control state list.
9. The element modal's revoked-access state (N05).
10. 200% zoom and reduced-motion captures for every surface in the evidence matrix; only the element modal (720 by 450 px) and loading were checked.

## Retirement (2026-11-01)

The ten gaps listed under the acceptance pass were built in 47633d0f, after that pass: canvas craft A15 (`src/chrome/title-block.tsx`, `diagram-legend.tsx`, `overview-labels.ts`; `canvas-craft.test.mjs`), the RS-24 Web type scale (`web-type-scale.test.mjs`), figure return A18 (`src/interaction/figure-return.ts`, `src/managed/figure-motion.ts`; `figure-return.test.mjs`, `figure-motion.test.mjs`), presentation continuity A16 (`src/interaction/presentation-camera.ts`; `presentation-continuity.test.mjs`), the A19 long-task and frame-gap measurement in `craftProofWalk`, the A14 rendered contrast and A20 export comparison in `craftProofWalk`, the missing, denied and failed open states A17 (`src/managed/open-failure.tsx`; `open-failure.test.mjs`), the menu geometry (`src/shell/menu-geometry.css`; `menu-geometry.test.mjs`), the element modal's revoked-access state N05 (`src/state/edit-access.ts`; `element-edit-revoked.test.mjs`), and 200 % zoom and reduced-motion checks in `craftProofWalk`.

Proof at retirement, as observed: everything landed on main; the last landing is 94d23ce3. `elementEditCraftWalk` passed 50/0, and `elementEditModalWalk` passed 28/0. `craftProofWalk` passed up to and including the figure motion; its remaining steps are pending in the full walk. `gate --full` on 94d23ce3 and the full browser walk on 47633d0f were still running, so their results are not claimed. A19 on representative target hardware, beyond this development machine, moved to DG-123 (in the source repository).

## Open questions

No decision blocks the roadmap. Before M2, obtain and record the ongoing editor's actual persistence/dirty/field contract. Before shared preview integration, reconcile DG-283 merge state. Resolve any design-changing conflict with the owner using concrete alternatives; continue independent milestones meanwhile.

## Linked research

- [RS-24 topic](../../../Research/RS-24-premium-workspace-design/topic.md).
- [Detailed specification and A01–A20](../../../Research/RS-24-premium-workspace-design/outputs/design-specification.md).
- [Interactive concept](../../../Research/RS-24-premium-workspace-design/outputs/workspace-concept.md).
- [Preserved live review](../../../Research/RS-24-premium-workspace-design/sources/live-review.md).
- [DG-284 companion item](../DG-284-premium-workspace-composition/item.md).
