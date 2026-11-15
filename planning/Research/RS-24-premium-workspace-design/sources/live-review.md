---
type: "Source Reference"
title: "Live Atlas premium UX review, 31 October 2026"
description: "Preserved evidence from the owner-requested live review of document, diagram, search and responsive states; not a new verification run."
tags: ["research", "RS-24"]
timestamp: "2026-10-31T11:02:26Z"
status: "captured"
---

# Atlas premium UX review — 31 October 2026

## Verdict

Atlas has a coherent visual foundation and some well-composed editorial content. Its working surfaces do not yet meet a premium standard. The primary problems are space allocation, continuity between modes, inconsistent navigation, indistinguishable results, and the legibility of diagrams and previews. These are experienced during ordinary work, not only at unusual edge cases.

Subjective top-design rubric scores: typography 5.5/10; composition 4.5/10; motion and interaction 5.5/10; color and atmosphere 6/10; details and craft 4.5/10. Weighted score: approximately 5.2/10. These scores describe perceived craft in the inspected states, not functional correctness or overall production reliability.

## Scope and evidence boundaries

Live production browser review of:

- Analytics Cloud API reference (`https://<app-host>/#m/doc/88d5deca-01c2-4c61-82f2-bc9495cffc2a`): Web, Continuous and Pages readers; visual and Markdown authoring; source/preview layouts; comments; selection formatting; link popup; insert menu; reference picker; find and replace; artwork mode; export menu.
- Figure 1. Answers Assistant API surfaces (`https://<app-host>/#m/doc/3d5b6c65-5aa4-4baf-841c-c4e4b5f22762`): Technical and Visual lenses; node selection; referenced-diagram popup; YAML and Documentation editing surfaces; inspector and advanced fields; presentation; animation pause/resume; export menu.
- Maximizing Data Value in the Age of AI: Web reader, hero and Introducing data products section, in dark and light appearances.
- Global search: populated results, keyboard selection, preview, no results, desktop and narrow viewport. Desktop tabs and mobile overflow switcher.

Viewport samples: 1718×972, 1280×800 and 390×844. Findings use visual inspection, accessibility snapshots and selected DOM/computed-style measurements. Narrow viewport testing is not physical-device testing. Screenshots were examined in the browser session; this report does not contain a saved screenshot bundle.

No authored document or diagram content was changed. No replacement, insertion, publication or export was executed. Editors were exited. The requested document was left in Web reader mode with light appearance and the temporary viewport override removed.

Not verified: animation frame rate, reduced-motion behavior, network-throttled loading, full keyboard/screen-reader compliance, every contrast pair, saved-content behavior, generated exports, or every diagram type. Grammarly injected marks into the editor; those were excluded from product findings. Some loading states were transient, and are identified as such below.

## Priority definitions

- P1: blocks a credible premium-quality acceptance because it obscures content, navigation or identity during ordinary work.
- P2: substantial craft improvement; product remains usable but feels inconsistent, crowded or unfinished.
- P3: refinement after the P1/P2 foundations.

## Findings

### 1. P1 — Document authoring loses the space contest

At 1280×800, the library remains approximately 395px wide. With source, result and comments visible, the editable text area measured approximately 258px. The comments column is approximately 288px. The primary writing task receives less width than an empty comments panel. The title, table headers and API strings wrap heavily.

**Direction:** define minimum useful widths for authoring and preview. Collapse or overlay supporting panes when those widths cannot be maintained. Offer deliberate Write, Review and Preview arrangements.

**Acceptance:** at 1280px, the primary editor remains comfortably readable; opening comments cannot silently produce an unusable four-column arrangement. Tables preserve meaningful strings or provide explicit horizontal scrolling.

### 2. P1 — Diagram inspection makes the diagram miniature

At 1718px, the diagram editor gives approximately 680px to YAML, retains the 395px library, and adds a roughly 288px inspector. The remaining canvas is approximately 356px wide. Opening the inspector caused the displayed fit scale to settle at 35%. The title and legend occupy substantial areas while the actual diagram becomes difficult to read.

**Direction:** treat the canvas as the primary work surface. Make YAML a resizable secondary pane or alternate mode; reconcile library/inspector visibility with a minimum canvas area. Collapse incidental canvas furniture at constrained sizes.

**Acceptance:** selecting and inspecting a node does not require immediately zooming and panning to recover legibility. The selected node and its relevant relationships remain readable.

### 3. P1 — Web section navigation misrepresents the document hierarchy

The API document's Web navigation skips section 3, Cloud-assistants API. Subsections 3.1–3.4 appear in the section 2 dropdown. Following 3.1 reaches its content but leaves section 2 active. Continuous Contents correctly includes section 3. The same omission appears in the phone section menu.

The section 3 heading is inside a column container and renders smaller than its subsection heading. This is a useful reproduction detail, not a confirmed implementation diagnosis.

**Direction:** use one canonical heading hierarchy for all reader navigations, including nested content containers.

**Acceptance:** sections 1–6 and their children agree across Web, Continuous, phone navigation and active-section state. Parent heading styling remains stronger than child styling.

### 4. P1 — Reading position is lost between result modes

Switching from Web while reading subsection 3.1 to Continuous returned to the beginning; Pages returned to the cover. The mode switch changes both composition and position.

**Direction:** preserve a semantic reading anchor, such as the current heading/block, across representations.

**Acceptance:** changing Web → Continuous → Pages keeps the same content in view, with an explicit fallback only where mapping is impossible.

### 5. P1 — Search cannot reliably distinguish copies on phone

Searching Figure 1 returns two Answers Assistant API surfaces entries with the same visible title and folder label. Desktop keyboard selection reveals Public versus Personal only in the preview path. At 390px, that preview is absent, so the rows do not expose the distinction.

**Direction:** show scope plus distinguishing path/owner directly in every result row. Keep essential identity independent of preview availability.

**Acceptance:** a user can choose the intended Public or Personal item without opening it, on both desktop and phone.

### 6. P1 — Reference selection has ambiguous results and an unfitted preview

The Diagram or reference picker shows repeated identical names without enough origin information. The Figure 1 query also surfaces other numbered figures before exact title matches. Selecting a result produced an image approximately 619px tall in a preview area roughly 314px high, visibly cropping the bottom.

**Direction:** prioritize title matches, add provenance, and fit the entire reference initially. Provide explicit zoom/expand controls for inspection.

**Acceptance:** duplicate names are distinguishable in the result list; the complete selected figure is visible initially and its labels can be inspected through zoom or expansion.

### 7. P1 — Phone section navigation clips endpoint names

At 390px, the section menu has a 288px client width but a 413px scroll width. Long endpoint names extend beyond the visible row. One subsection label measured approximately 393px of content in a 264px row.

**Direction:** use a short human-readable section label with endpoint as a secondary line, or controlled wrapping. Make hierarchy and scrolling clear.

**Acceptance:** all labels remain readable without hidden horizontal content; the menu still fits the viewport and can be navigated by keyboard.

### 8. P2 — The document shell repeats identity and consumes attention

The long title appears in the app tab, document toolbar, section-navigation identity and hero. On phone, several truncated title bands precede the content. At desktop width, the API text runs across a roughly 1059px column in 14px body type.

**Direction:** maintain a compact workspace identity and a clear editorial title. Use a narrower prose measure, allowing diagrams and tables to span wider tracks.

**Acceptance:** the reader has one obvious content title; phone reaches useful content quickly; prose, tables and figures each have a suitable measure.

### 9. P2 — Toolbars require icon decoding

Document authoring presents separate Layout, Editor and Result mode groups with mostly icons. Diagram editing adds Lens, Detail, Direction, Node style, Layout, Re-layout, animation, visual layout, promotion and inspectors to the same row.

**Direction:** expose a small set of named modes and primary actions, with advanced controls in labeled contextual groups. Preserve tooltips and shortcuts as reinforcement.

**Acceptance:** first-time users can identify the current editing/viewing mode and the next relevant action without hovering over a row of similar icons.

### 10. P2 — Popovers do not consistently support the task behind them

Find and replace opens over the preview because its toolbar trigger sits beyond the source pane. Search highlights use vivid yellow/orange. The link editor is a small field-and-Apply popup with limited framing. Selection formatting can obscure the preceding heading. Reference previews and insertion menus use yet another composition.

**Direction:** standardize popover anatomy, anchoring and collision rules. Keep text-editing tools adjacent to the editable text; use clear titles, dismissal and scope.

**Acceptance:** opening a tool preserves the relevant content and selection, and the same class of popup uses consistent spacing, controls and keyboard behavior.

### 11. P2 — Visual authoring choices are presented as a text catalog

The Insert menu is a long list of layouts and artwork names, including variants such as Slide cover, right panel 2. These choices affect composition but have no visual thumbnail in the menu.

**Direction:** use a compact preview gallery with plain-language names and grouped categories. Keep text search for experienced users.

**Acceptance:** a writer can predict a block's appearance before inserting it.

### 12. P2 — Inspector copy reads like implementation documentation

The node inspector exposes raw reference paths and icon strings. Advanced fields contain long explanations of layout algorithms and filtering behavior; a Status hint includes DG-25, and Emphasis references layout_report. These occupy a narrow working panel.

**Direction:** lead with concise task language and progressive help. Use pickers for references/icons. Put algorithmic and schema detail behind Learn more or an explicit technical view.

**Acceptance:** common node changes can be understood from the label and one short hint; internal roadmap identifiers do not appear in user-facing help.

### 13. P2 — Referenced-diagram popup exposes storage identity

Clicking an HTTPS component preview opens a substantial popup with a raw UUID .yaml filename, a dense miniature sequence diagram, and repeated Used in titles. The object is technically represented but difficult to inspect or distinguish.

**Direction:** lead with the meaningful component name, scope and role. Use a fitted expandable preview and distinct usage locations; make technical identifiers secondary.

**Acceptance:** the popup answers what the component is, what it does, and where it is used without requiring interpretation of a storage filename.

### 14. P2 — Tab width is wasted while titles are truncated

At 1718px, the tablist is approximately 1219px wide, yet long-title tab elements measure 112px each. Several labels truncate early while a large area remains unused. The close buttons measure 24×24px and have neither accessible name nor title in the inspected DOM. Full-title hover tooltips do exist.

**Direction:** distribute available width intelligently, favor the active title, and name each close control Close [document title]. Preserve the working mobile overflow list, which wraps titles reasonably.

**Acceptance:** useful title information remains visible while space is available; all tab controls have meaningful keyboard and assistive-technology labels.

### 15. P2 — Dark atmosphere is coherent but visually compressed

Dark mode uses a consistent charcoal family, but library, editor, canvas and panel surfaces have weak role separation. Diagrams add dotted canvas texture, zone hatching, muted routes and small labels. Selecting a node dims unrelated context strongly. Light mode is clearer, but canvas labels remain small and the technical diagram still occupies a tall, right-weighted composition.

**Direction:** establish distinguishable shell, working surface and floating surface tones. Reduce background texture and maintain readable context during selection. Use accent deliberately for active state and focal relationships.

**Acceptance:** the primary work surface is obvious in a blurred/squint view; boundaries and meaningful relationships remain readable in both themes. Verify actual rendered contrast including opacity and selected/dimmed states.

This is a visual diagnosis, not a blanket WCAG failure assertion.

### 16. P2 — Motion has useful primitives but weak continuity

Sampled controls and edge strokes use 160ms custom-eased transitions. The command palette uses a 260ms custom-eased entrance. Flow animation has a working pause/resume control. Theme switching uses a prominent diagonal reveal. These are designed behaviors, not an absence of motion.

The larger problem is continuity: mode changes reset reading position, opening panels sharply changes canvas scale, and opening presentation rebuilds the view through loading. Brief initial states also show Nothing to draw yet / Write YAML while an existing diagram is loading.

**Direction:** prioritize stable content anchors, coordinated pane/canvas transitions, and loading states that preserve the object being opened. Keep decorative motion subordinate to work.

**Acceptance:** no misleading empty-state instruction appears while existing content loads; the user's focal content stays recognizable across reader/editor/presentation transitions. Validate reduced-motion behavior and frame timing separately.

### 17. P2 — Search previews underuse their space

The global search preview reserves a large area for a generic document icon even for a diagram. The results also include low-signal matches from catalog descriptions: Figure 1 highlights text fragments inside configured and a date containing 1. The empty state is only Nothing matches, with keyboard instructions still prominent on phone.

**Direction:** show a useful thumbnail or excerpt, separate direct title matches from incidental content matches, and offer a concise recovery action in empty states. Adapt shortcut guidance to input context.

**Acceptance:** the preview helps choose a result; exact title intent dominates incidental substring matches; phone users are not reliant on desktop shortcut instructions.

### 18. P2 — Page and artwork controls lose clarity in constrained layouts

Pages fits a full cover into a relatively small on-screen sheet, leaving the metadata tiny. After narrowing the editing workspace, Fit page was needed to recover the whole preview. Artwork mode adds a second Done action and a narrow instructional palette whose text truncates.

**Direction:** distinguish Fit page and readable zoom explicitly, preserve fit intent on pane resizing, and name nested exits according to their task, such as Finish artwork.

**Acceptance:** resizing a fitted page keeps it fitted; nested editing modes have unambiguous exit controls and readable guidance.

## What to preserve

- The editorial document's teal callout, illustrated feature grid, heading hierarchy and blue/green accents provide the strongest evidence of intentional composition.
- The compact mobile tab overflow menu wraps long titles and is more readable than the desktop tab strip.
- Comments filtering has clear From and Order groups with radio choices.
- Export menus are compact and appropriately separated.
- Source syntax highlighting is readable when given adequate width.
- Search supports keyboard movement and updates the selected item's path in its desktop preview.
- Diagram presentation removes the surrounding workspace successfully; its remaining improvement is diagram composition and legibility.
- The green brand accent and custom easing already provide a foundation worth refining.

## Recommended delivery order

### Pass 1 — Protect content and trust

Fix pane budgeting, heading hierarchy, position preservation, duplicate-result identity, reference preview fitting, mobile clipping and tab accessible names. Validate the exact reproduction documents at the three sampled widths.

### Pass 2 — Establish one workspace design language

Define labeled modes, a compact document header, intelligent tab widths, a shared popup anatomy, concise inspector copy, and a three-level surface hierarchy. Specify reading measure separately from wide media tracks. Validate empty, populated, selected, loading and keyboard-focus states in both themes.

### Pass 3 — Add the signature interaction

Make moving from an embedded document figure into its interactive diagram feel continuous: preserve the identity and focal region, reveal the relevant relationships, and provide an obvious return to the same reading position. This uses Atlas's actual strength—connected documents and diagrams—to create a memorable premium moment.

Prototype this interaction before implementation. Measure motion performance and reduced-motion behavior. The 10/10 target is exceptional clarity, continuity and craft in the core workflow, supported by distinctive editorial composition.

## Acceptance boundary

This review is complete as a design assessment of the listed surfaces. It is not a release sign-off or an implementation request. A future premium-quality sign-off should require all P1 findings resolved and side-by-side proof of desktop, laptop and phone layouts; light/dark; empty/populated/selected/loading states; keyboard navigation; and reduced motion. Use these exact documents as regression cases rather than replacing them with unusually short, tidy fixtures.
