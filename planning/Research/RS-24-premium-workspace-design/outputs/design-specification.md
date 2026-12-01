---
type: "Research Output"
title: "Atlas premium workspace: detailed design specification"
description: "A proposed implementation specification for responsive composition, document and diagram workflows, identity, overlays, color, motion and acceptance, addressing the 18 live-review findings."
tags: ["research", "RS-24"]
timestamp: "2026-11-01T17:15:54Z"
status: "draft"
---

# Atlas premium workspace: detailed design specification

## 1. Purpose, status and design intent

This is the recommended design, allocated to two planned roadmap items, with implementation gates below. It is a proposal, not a description of shipped behavior. Dimensions below are normative starting values for implementation; visual proof with real content is required before final acceptance. The companion is an interactive composition study, not a replacement application or proof that production behavior is implemented.

**Intent: a calm, precise workspace where content remains legible and every transition preserves orientation.** The strongest existing editorial work supplies the direction: broad aligned layouts, confident typography, restrained organization green, teal editorial emphasis, and purposeful illustrations. Carry that quality into the everyday editing tools.

The user's request defines scope and the success bar. No unanswered question blocks completing this concept. Assumptions for the proposal: retain organization identity, Source Sans 3, the shared component library, the existing permission and saving models, and both technical and visual lenses. Product implementation and deployment are outside this task. Those assumptions are not approval to alter an existing brand contract or ship the proposal.

### Required outcomes

1. Writing and diagram work stay readable at 1280×800 without manual pane rescue.
2. A person can always tell which object, scope, view and editing state they are in.
3. Changing presentation or opening a panel preserves the current content and task.
4. Search and reference selection identify the correct object before it is opened.
5. Menus, dialogs, popovers and panels follow one predictable grammar.
6. Light and dark appearances separate workspace, content and floating controls clearly.
7. Every reviewed failure has a measurable acceptance case; aesthetics do not mask correctness gaps.

### Reconciliation with existing decisions

- Owner amendment, 31 October: node editing is already being designed as **right-click → Edit → node modal**, with an additional modal to choose/change an asset reference. This supersedes the docked node-properties proposal. Extend that work; do not implement a competing editor. Its commit/cancel, field eligibility and reference semantics remain owned by that task. The dimensions below are refinement targets, subordinate to its agreed behavior.


- Keep the approved broad Web column and consistent left/right edges. Do not restore a globally narrow 68-character reading column or reintroduce a permanently reserved margin track. Improve prose through typography, responsive panes and authored columns instead. This refines the earlier review's broad suggestion to narrow prose.
- Local source already exposes Web and Pages only; the reviewed deployment also exposed Continuous. Target Web and Pages. Preserve position through any transitional Continuous route while it exists, but do not reintroduce it.
- Keep neutral default diagram flows and the existing semantics of authored emphasis. Focus highlights are a temporary viewing state, not recoloring or rewriting the diagram.
- Keep existing keyboard, saving, draft recovery, permission and export contracts. Visual cleanup must not remove a safety or authorization boundary.
- The design changes the presentation of toolbar groups and pane priorities deliberately. It does not assume existing owner-approved control placement is an implementation accident.

## 2. Composition system and exact dimensions

All dimensions are CSS pixels at 100% browser zoom. Implement with shared size/spacing tokens and logical properties. Use the actual workspace/container width, not device detection. Browser zoom, translated labels and side panels can trigger compact arrangements even on a wide monitor.

| Element | Target | Range / rule |
| --- | --- | --- |
| Workspace tab bar | 48px high | Fixed; never scrolls with content |
| Action toolbar | 48px high | One row; named overflow when content does not fit |
| Web section bar | 40px high | Compact: one Contents control and current section |
| Expanded library | 280px wide | User resize 240–360px; larger Explorer remains a separate browsing surface |
| Collapsed navigation rail | 56px wide | Visible at compact desktop widths; phone uses a button |
| Comments / document context | 320px wide | 288–360px; one supporting right panel at a time |
| Node-edit modal | 960px preferred | Viewport minus 64px; full-workspace sheet below 640px; no canvas width allocation |
| Source pane for diagrams | 360px preferred | 320–520px; cannot shrink the canvas below its minimum |
| Document editor or comparison pane | 600px preferred, 480px minimum | Minimum includes 24px content padding per side; usable text ≥432px |
| Diagram canvas | 640px minimum when docked | Below this, remove a supporting pane or use a single-surface arrangement |
| Visible divider | 1px | 8px pointer hit region; keyboard resize in 16px steps |
| Control height | 32px desktop; 44px touch | Icons 16px, important toolbar icons 18px |
| Menu row | 36px minimum desktop; 44px touch | Multiline rows grow; no clipped fixed-height text |
| Panel header | 48px | Title left, named close action right |
| Spacing scale | 4, 8, 12, 16, 24, 32, 48, 64px | Use 8px within groups, 16px between related controls, 24px between sections |

**Resize priority:** primary content → explicitly opened contextual panel → source/comparison → library. The most recently requested working panel wins if two cannot coexist. Auto-compaction is temporary and separate from the user's saved layout preference.

Define `requestedLayout` and `effectiveLayout`. Never persist an automatically squeezed width as the user's preferred width. When space returns, restore the requested arrangement after a 32px hysteresis margin to prevent flicker near a threshold. Opening a panel must not move keyboard focus elsewhere; focus cannot remain inside a hidden pane.

### Document pane solver

Measure available width after the library and dividers. For comparison, require 480 + 1 + 480px. With a right inspector, require an additional 1 + 320px. First reduce the library from expanded to rail. If the arrangement still does not fit, temporarily replace comparison with the editor and requested inspector. Show a quiet, dismissible explanation: **“Preview is hidden while comments are open.”** Closing the inspector restores comparison if the user has not explicitly changed mode in the meantime. The visible mode selector always describes the effective arrangement.

| Viewport | Requested state | Effective composition |
| --- | --- | --- |
| 1718px | Compare + comments | 280 library + 1 + 558 editor + 1 + 557 preview + 1 + 320 comments |
| 1280px | Compare | 56 rail + 1 + 611 editor + 1 + 611 preview |
| 1280px | Compare + comments | 56 rail + 1 + 902 editor + 1 + 320 comments; preview temporarily hidden |
| 1024px | Compare | 56 rail + 1 + 967 editor; preview becomes an alternate surface |
| 390px | Edit | Full-width editor; library/comments are full-workspace sheets |

These examples have no hidden horizontal workspace overflow. Users can manually close the library to recover additional space. Merely resizing or inspecting never alters document content or undo history.

### Diagram pane solver

Node editing is an overlay, never an input to the docked pane solver. Opening it must not hide Source, collapse the library, resize/refit/pan the canvas or change the selection underneath. Closing it returns to the exact pre-modal camera, source scroll and selected node. A modal intentionally obscures the canvas; do not pan the graph to avoid it.

For Source, reduce the library first if needed to retain 640px canvas width. If Source and that minimum still cannot fit, use explicit Canvas / Source alternate surfaces. Use measured widths, not a hardcoded phone breakpoint. Comments remain a supporting panel and follow the general pane-priority policy; they are not a node editor.

| Viewport | Requested state | Effective composition underneath the modal |
| --- | --- | --- |
| 1718px | Source + Edit node | 280 library + 1 + 360 source + 1 + 1076 canvas; modal overlays unchanged workspace |
| 1280px | Source + Edit node | 56 rail + 1 + 360 source + 1 + 862 canvas; no automatic hiding of Source |
| 1024px | Canvas + Edit node | 56 rail + 1 + 967 canvas; Source available as an alternate surface |
| 390px | Edit node | Full-workspace modal; nested asset chooser is a second sheet; Canvas/Source state retained |

## 3. Shared shell, tabs and identity

### Tab strip

Keep pinned Home, document-kind icons, stable tab order and existing close guards. Start each document tab at its measured title width plus 56px for icon/padding/close, bounded to 144–280px; let the active tab grow to 360px. When space is limited, shrink inactive tabs to 120px and the active tab to 180px. Only then use overflow. Home needs 80px. Reserve measured utility/overflow width before allocation. Remaining space goes to truncated tabs, active first. Selecting a visible tab does not reorder tabs.

At less than 640px, show the active tab and a labeled **“Tabs · 4”** switcher. Its list uses full wrapped titles and a second location line when names collide. Keep Home available in that list. Show the active checkmark independently of color.

Close buttons: `Close “{title}”`, 32px target on desktop and 44px touch; 16px glyph. Reserve the target width even when the glyph is hidden until hover/focus, preventing title movement. Enter/Space activates; arrows/Home/End move through tabs; existing close shortcuts remain. After close, focus the selected neighboring tab. Do not add nested interactive controls inside a tab button.

### Object header

The tab carries the document title. The action toolbar carries a compact location/scope control, mode controls and actions. Remove its repeated full title. The article retains its complete editorial title. On phone, the active tab carries identity; the action bar does not repeat it again. The section menu begins with **“Overview”**, not another full title.

Use an optional published/draft badge only when backed by the actual object workflow state. Frontmatter editorial metadata must not impersonate publication status. In any header, card, search result or comment that names a person, use the shared PersonAvatar and readable name.

## 4. Document reader

### Web

Preserve the existing shared column calculation and inherited included-document grid. Titles, prose, bands, columns and figures share edges. No automatic multi-column conversion of ordinary paragraphs. Authored multi-column layouts remain authoritative.

Use this hierarchy for ordinary Web content, with existing authored design overrides retained:

| Role | Wide pane | Narrow pane below 640px |
| --- | --- | --- |
| Main title | 40px / 44px, weight 600, tracking −0.02em | 32px / 36px |
| Chapter | 28px / 34px, weight 600 | 24px / 30px |
| Section | 22px / 28px, weight 600 | 20px / 26px |
| Subsection | 18px / 24px, weight 600 | 18px / 24px |
| Body | 16px / 26px | 16px / 25px |
| Technical table | 14px / 21px | Same; scroll table if necessary |
| Metadata / caption | 13px / 19px | Same |
| Inline code | 0.9em of surrounding body | Same |

Use 48px before chapters, 24px before sections, 12px from heading to following content, 16px between paragraphs, and 24px around figures. Reduce chapter spacing to 32px in narrow panes. The hero has 40px top/32px bottom space on wide screens and 24px top/bottom on phone. Headings balance when practical; body text stays left aligned. Do not force one-line technical titles.

Tables get a named horizontal-scroll region if their intrinsic width cannot fit. Preserve endpoint strings with nonbreaking code; permit prose wrapping. Add a 16px edge fade only while more content exists in that direction, and show **“Scroll to see all columns”** once per table/session on touch. Keyboard users can focus and scroll the region. Avoid globally applying break-all to cell contents.

### Section navigation and outline

Build one canonical heading index from parsed document structure, including headings inside layout-only containers such as columns. A container must not demote a heading. Preserve explicit hidden-menu directives and existing content exclusions (FAQ prompts, decorative hero headings, restricted/internal content where excluded). Whole-document includes retain their grouping and include-instance identity. Do not flatten includes into an ambiguous set of duplicate headings.

Each entry carries document ID, include-instance path if applicable, stable heading ID, semantic level, source range for the current revision, display label and parent key. Explicit IDs win. Generated IDs follow the existing heading-ID contract, with deterministic duplicate resolution. Source offsets are revision-local locators, not durable identity.

Web groups, Contents, keyboard navigation and active-section highlighting consume this same index. On desktop, sections that cannot fit go into More; the active chapter remains visible by replacing the last visible nonactive chapter. Opening a chapter menu shows only its true children. On phone, Contents opens a 16px-inset sheet, with 44px minimum rows, 16px indentation per level and wrapping endpoint lines. No horizontal scrolling inside a menu.

Active state is a 2px green underline plus semibold label, with `aria-current`. Jump targets receive a consistent focus indicator only for keyboard navigation. Pointer navigation must not create a visually dominant browser-default rectangle around the heading.

### Web ↔ Pages continuity

Capture the first readable block below the sticky chrome as `{documentId, revisionId, includeInstance, headingId, blockKey, fractionalOffset}` before switching. Wait for the target representation to finish layout, map the anchor, then position it below the toolbar. Do not briefly reveal the cover and jump later. For Pages, resolve the block-to-page map after pagination and bring that page/anchor into view. If the exact block disappeared, use its nearest preceding visible heading; if none survives, use Overview and announce the fallback once.

Keep each mode's zoom independently. An explicit deep link wins over stored position. Preserve focus with the anchor; do not steal focus from the mode selector during a pointer switch. Back navigation and tab restoration use the same position object. No extra authored IDs are written merely by viewing.

### Pages

Keep authored page geometry, covers and print styles unchanged. Separate viewer controls from page design: labeled **Fit page**, **Fit width**, percentage, zoom in/out, and **Page 3 of 18**. Default first-time Pages to Fit width on desktop and phone; the chosen fit mode persists per document/session. Fit page is for overview. Recompute scale when a fit mode is active and the pane changes; preserve scale when zoom is manual. While pagination is pending, keep the last valid page with a local updating indicator. A changed cover composition is a content/template decision, not an automatic viewer fix.

## 5. Document editing

### Named layouts and local tools

Replace the three icon-only groups with:

- Layout: **Write · Compare · Preview**. Write is editor only; Compare is editor plus result; Preview is result only while remaining in the editing session.
- Editor-local switch: **Visual · Markdown**, only above the editable pane.
- Preview-local switch: **Web · Pages**, only above the preview/result pane.
- Global actions: **Comments**, save status, and **Done**. Export and secondary object actions move into a named More menu when space is insufficient.

The layout control occupies one stable toolbar slot; local switches belong to their pane headers. At narrow widths, Layout is one labeled dropdown showing its current value. Compare is unavailable when minimum panes cannot fit; show the reason without requiring hover. Do not show disabled icon groups whose context is absent.

The formatting toolbar is confined to the editor width. Keep block style, Bold, Italic, Link and Insert visible; move less frequent formatting into More formatting if needed. A keyboard shortcut remains available for every existing supported command. Fixed and selection toolbars share command definitions and active states.

The source/visual switch preserves selection and scroll by source mapping. Autosave semantics remain unchanged. Display actual **Saving…**, **Saved**, or **Changes not saved — Retry** state, never optimistic “Saved” based on a timer. Done retains existing flush/recovery guards. Read-only users see no editable controls.

### Selection and link tools

Selection toolbar: 36px high, 6px container padding, 4px gaps, 8px distance from selection, max width bounded by the editor. Position above the selection unless that covers sticky chrome or the selected text; then below. When neither fits, dock it at the editor edge. Keep focus/selection while entering a child popover. Escape closes the child first, then the selection toolbar; it never leaves edit mode as a side effect of closing a child.

Link popup: 360px wide, clamped to viewport minus 32px. Title **“Edit link”** or **“Add link”**, labeled **“Destination”**, one-line validation below the field, **Cancel** and **Apply link** footer. Existing links additionally offer **Remove link** as a secondary action. Support the current permitted internal/external link formats; validation must not widen the URL policy. Returning from Cancel restores selection and focus.

### Find and replace

Use an editor-local panel directly below its formatting toolbar. Width equals editor width; it never covers the result. Row one: Find, result count, Previous, Next, Close. Row two expands via **Replace** and holds replacement text, **Replace**, **Replace all**. Announce result count without reading every keystroke. Zero results disables replacement. Escape closes the find panel and returns to the editing selection.

Preserve the shared highlight semantics: passive match uses the theme highlight at a softer surface tint; active match uses a solid boundary and stronger fill. Keep text contrast after compositing. User-authored highlighted text remains visually distinguishable from search matches. Replacing text keeps existing undo grouping and save behavior; it is not part of this concept demonstration.

### Insert gallery and artwork

Insert becomes a 640px popover on wide editor panes, a 480px popover where possible, or a full-workspace sheet on phone. Search stays top; categories are **Text**, **Layout**, **Media**, **Data**, **Artwork**. Text insertion stays compact. Layout and Artwork use 2–3 preview columns, with 144×88px minimum thumbnails, plain-language name and one-line use case. Examples: **Cover with side panel**, **Two-column explanation**, **Numbered process**. Technical directive names remain searchable but do not lead the UI. Selecting an item previews it; the explicit **Insert block** button commits once. A keyboard shortcut can retain the existing quick-insert path for simple text blocks.

Artwork editing uses a local header **“Artwork”**, **Reset position** where applicable, and **Finish artwork**. The global session exit remains **Done**. Guidance wraps to two lines in narrow space; less frequent commands move into Artwork options. No duplicate ambiguous Done actions.

## 6. Diagram viewing, authoring and presentation

### Toolbar hierarchy

Keep a single global diagram toolbar. Primary controls are **Technical / Visual**, **Detail: Full**, **View options**, **Comments**, **Edit / Done**, and **Present**. Detail offers Full, Balanced, Simplified with a short explanatory subtitle. View options groups Direction, Node appearance, Flow motion and Legend. In editing, add **Source** as a visible toggle and a contextual **Edit node** action when a node is selected and put layout-changing controls in **Arrange**.

Separate personal viewing overrides from authored layout changes in labels and menus. In view mode, View options says **“For your view”**. In editing, Arrange says **“Changes this diagram”** and retains existing undo/save behavior. Re-layout is never triggered by opening a panel or changing the lens. Promotion is a secondary object command, not a persistent icon beside camera tools.

At under 960px, primary toolbar retains lens, Edit/Done and one **Options** menu. Canvas and Source use explicit alternate-surface controls when their minimum widths cannot fit. Edit node opens a modal in every viewport; touch has a visible action and does not require right-click. Long explanation strings are in menu descriptions, not tiny tooltips alone.

### Canvas composition and camera

Title card: compact by default—title and one-sentence purpose, max 320px wide. Put counts and sheet metadata behind **Details**. In editor mode, hide redundant title furniture unless expanded; the tab still identifies the object. Legend defaults collapsed, with a labeled 32/44px control. On phone, expand it into a sheet rather than covering nodes.

Keep a camera state per document/lens: center in world coordinates, zoom, last focal element and whether the user explicitly chose Fit. Opening/closing a panel preserves zoom and world-space focal point. If a selected node would be obscured, pan the minimum necessary into the safe area. Node-modal open/close never resizes, refits or pans the graph. Do not refit the graph automatically during any supporting-panel animation. Fit computes bounds against the free canvas rectangle after visible overlays, using 32px padding on desktop and 16px on phone.

Use 14px node titles, 12px supporting labels and 12px edge labels at 100% canvas scale. At small overview scales, suppress secondary label clutter in Balanced/Simplified view according to existing detail semantics; never silently remove authored content from Full view. If fit would make primary labels less than roughly 11px on screen, label the state **“Overview”** and offer **“Read labels”**, which zooms to a useful scale around the selected node or diagram focal region. Phone is an overview plus deliberate drill-in, not a claim that every node can be read at once.

Default routes remain neutral. Selecting a node accentuates its outline and connected routes. Unrelated nodes retain normal text contrast; reduce fill/border prominence rather than applying low opacity to the entire node. Selected and focused states differ: selected uses tinted fill/outline, keyboard focus uses the shared ring. Each relationship remains traceable without relying on green alone.

Reduce texture before changing topology. Retain meaningful zone ownership patterns, with lower visual density and distinct labels; reduce decorative dots to a single subtle canvas layer. Never overlay decorative hatching across text. Preserve authored diagram positions and deterministic layouts. The tall sample diagram may still require authoring changes later; the viewer must not secretly rearrange it to make a screenshot attractive.

### Node-edit modal: integrate the ongoing work

Entry: in diagram edit mode, right-click a node and choose **Edit**. Selection alone stays selection. Provide the same command through a visible selected-node action and keyboard-accessible context menu; do not invent a new double-click binding. View/read-only mode retains preview behavior and offers no mutation controls.

Desktop: width min(960px, viewport − 64px), height bounded by min(760px, viewport − 64px). Header 56px, footer 64px, 24px body padding. Keep header/footer fixed; the form body scrolls. At ≥800px available dialog width, a 320px contextual preview may sit beside the flexible form with a 24px gap. Below that, collapse the preview behind **Preview node**; below 640px use a full-workspace sheet with safe-area padding and 44px targets. Avoid nested scrolling inside each form group.

Header: **“Edit node”**, readable node title, close. Show ID under **Technical details**. Group common controls into **Content** (title, description, reference), **Appearance** (icon, tone, subtitle, badges), **Connections and layout**, **Export visibility**. The first two groups are initially open; others collapsed. Do not put all uncommon fields into one unstructured Advanced section.

Reference control shows the referenced item name, type, authorized location and **Change reference…**. This opens the ongoing task's additional asset-selection modal, using the shared picker geometry and identity rules in section 7. The parent form and scroll state remain intact and inert. Only the child is focusable. Child Cancel/Escape returns to Change reference without discarding the parent form. Child **Use reference** returns the chosen value to the parent according to the ongoing editor's agreed transaction model; it must never trigger an unrelated document insertion. Do not display document caption/embed options for a node-reference caller unless the field contract actually supports them.

Keep the existing modal task's commit/cancel and dirty-exit contract. This premium item does not choose between staged and immediate persistence. Before integrating, record that contract and reuse it: no new optimistic Saved state, duplicate write, lost draft or changed undo grouping. Validate fields inline, move focus to the first invalid field on submit, retain inputs after failure, and expose Retry only where safe. Handle the node being deleted, document revision changing, and write permission being revoked while either modal is open. The original task owns these mutation semantics; this item proves its presentation does not break them.

Icon control shows the actual icon, name and **Choose icon…**. Technical users can reveal the raw reference path and icon key. Keep copied values exact.

Example copy changes:

| Current kind of explanation | Proposed visible copy |
| --- | --- |
| Raw catalog/ws path grammar | “Use a catalog component or another diagram as this node.” |
| Layout Role algorithm paragraph | “Choose how this node participates in the layout.” + role-specific short hint |
| Status hint with an internal roadmap code | “Show the component's current operating state.” |
| Emphasis explanation naming validation internals | “Highlight this element as a focal point. Use one or two per diagram.” |
| Audience filtering algorithm | “Internal elements are omitted from customer exports.” + expandable “What is also omitted?” |

Detailed help must preserve all consequential behavior, especially export omission and permissions; simplify presentation without hiding consequences. Missing references, invalid values and read-only fields receive inline state and actionable guidance.

### Referenced-diagram popup

Use a 480px-wide object preview, bounded by viewport minus 32px and available height. Header: kind, meaningful name, scope/location; no UUID filename as the main subtitle. Body: fitted preview, **Expand preview**, one-line purpose. Footer: **Open diagram** and **View usages**. Usages show distinct scope/path and avatars where people are named. Technical ID is copyable in a disclosure. Escape/outside click dismisses only this popup, returning focus to the originating node/edge.

### Presentation

Enter presentation from the current lens and preserve the focal object. Fit only if no user camera/focal state exists or the user requests Fit. Keep the same rendered model available through the transition; show a local loading status if a fresh render is necessary. Hide library, authoring panels and unnecessary metadata. A small **Exit presentation** control stays discoverable; keyboard focus reveals controls immediately. Paused flow state remains paused when entering and leaving. Returning restores the prior workspace and camera.

## 7. Search and reference selection

### Shared object identity

Both surfaces use a shared identity view model: immutable object ID, kind, title, scope (Personal, Shared, Public), authorized breadcrumb segments, optional owner, publication status when authoritative, thumbnail state and match explanation. Deduplicate repeated hits for the same ID, not distinct objects with identical names. Never expose an unauthorized breadcrumb or owner through metadata or cached thumbnails.

Every row has two lines:

1. Kind icon + title, up to two lines when necessary.
2. **Public · Documents / Answers Assistant APIs** or **Personal · Documents / Answers Assistant APIs**. For shared content, show the shared owner with the common avatar where authorized.

When paths still collide, add the shortest distinguishing ancestor, then owner, then an ID suffix only as a last-resort identity detail. Do not invent a copy number from search order.

### Global search layout and ranking

Desktop dialog: width min(960px, viewport − 64px), max height min(720px, viewport − 64px). Header 56px; result list 60% and preview 40%; footer 40px. Preview contains a useful diagram thumbnail or document excerpt, full location and Open/Edit actions allowed by permissions. On phone below 640px, use a full-workspace search sheet with a 56px header, scrollable list and safe-area-aware footer. Essential identity stays in rows; an Info action can open result details as a second sheet. Touch does not display a permanent desktop shortcut strip.

Query behavior: 150ms debounce for remote text search, cancel obsolete requests, ignore stale responses, maintain selected ID across updates if it remains present. Announce loading locally. Rank in ordered tiers: normalized exact title, title phrase/prefix, all query terms in title, title plus authorized path, then body/comment/catalog content. Use whole-token/prefix matching for short query terms rather than incidental substring coincidences. Within a tier use documented relevance, then stable title/ID tie-break; do not silently boost a private duplicate above a public one solely because it is private.

Apply ranking across the backend candidate set before pagination, or clearly preserve the server ranking contract; sorting only a client page cannot establish global relevance. Reuse existing APIs where they expose sufficient identity and matches. If fields are missing, add optional backward-compatible response fields under existing server authorization; a separate endpoint is not assumed.

Group non-title matches under **“Matches in content”**, with one useful excerpt and highlighted terms. Do not render raw field names repeatedly. If the query has no results: **“No results for ‘…’”**, **“Try a shorter title or clear a filter.”**, and **Clear filters** only when filters are active. Keep retry distinct from no results. Network failure is not an empty state.

Enter opens selected result; the existing modified Enter edit shortcut remains. Arrow navigation updates preview without moving list scroll unnecessarily. Preserve selection while thumbnails load. Escape restores the initiating search control or selected text.

### Reference picker

Desktop dialog: width min(1120px, viewport − 64px), height min(760px, viewport − 64px). Header 56px; filters/search 48px; footer 64px. Content: 40% identity list, 60% preview/configuration. Both columns have independent bounded scrolling; header and footer remain fixed.

Preview uses the complete intrinsic figure bounds with contain/fit behavior. Its minimum height is 240px on desktop. Controls: **Fit**, **100%**, **Expand**. Caption, embed type and lens settings sit below the preview rather than reducing its height to an accidental strip. If vertical space is insufficient, settings collapse into a labeled section; no image is cropped to make room. Distinguish an illustrative thumbnail from the exact final embedded rendering where appropriate.

Below 800px, use two steps: **Choose reference → Configure reference** with a visible Back action preserving query and selection. Below 640px, each step is a full-workspace sheet. Footer action is **Insert reference** (or the caller's explicit Choose action). Nothing inserts on first selection. Cancel does not mutate content or undo history. Restricted/missing references have a designed error state and no misleading blank preview.

## 8. Overlay, menu and focus grammar

Use the existing component primitives and layer manager. Avoid creating a second popup framework.

| Surface | Anatomy | Size / placement | Close behavior |
| --- | --- | --- | --- |
| Action menu | Labeled groups, icon + label + shortcut | 240px preferred, 200–320px; 8px anchor gap, viewport inset ≥8px | Escape closes top layer; focus returns to trigger |
| Small input popover | Title, labeled field, inline help, actions | 360px preferred, viewport inset 16px | Cancel explicit; outside dismissal follows dirty-state contract |
| Object preview | Identity, fitted media, purpose, actions | 480px preferred, bounded height | Escape/outside; restore trigger |
| Supporting panel | Title, grouped controls, local scroll | 320px dock or full-workspace sheet; excludes node editing | Named close; preserve selection |
| Node editor + child asset chooser | Stable form, meaningful identity, bounded preview, explicit actions | Node editor 960px preferred; chooser per section 7 | Topmost layer only; preserve parent form, follow existing dirty/commit policy |
| Task dialog | Title/description, bounded body, footer | Shared small/medium/wide sizes; max 90dvh | Existing dirty-state guard; one primary action |

8px popup radius and 4px control radius are the proposed shape targets; confirm through shared theme tokens rather than isolated overrides. Separators have 8px vertical breathing room. Destructive commands use explicit verbs and a separate final group. Empty groups disappear. A disabled action shows a short reason in visible helper text when it matters, not hover alone.

Escape is consumed by the highest active layer. A menu inside a dialog closes first; the same key event cannot also exit editing or close the parent. Modal focus stays inside the modal; nonmodal popovers do not trap the whole workspace. Restore focus to a still-existing trigger or a documented nearby fallback. Inert hidden panes are removed from keyboard navigation. Visible focus uses one ring style across headings, tabs, controls and diagrams. Never remove an outline without providing the replacement.

## 9. Color, atmosphere and fine detail

Retain the organization primary green, semantic colors, Source Sans 3 and meaningful vendor iconography. Do not replace the brand with a fashionable palette. Refine surface roles through existing tokens, and add Atlas-scoped aliases only where the component library has no suitable role. This is a proposal for a theme refinement, not evidence that the current tokens are incorrect everywhere.

| Role | Proposed light target | Proposed dark target | Use |
| --- | --- | --- | --- |
| Workspace ground | #F5F7F6 | #1B1F1D | Behind content; low-chroma green-neutral tint |
| Library / supporting surface | #EEF2F0 | #222824 | Makes support visually secondary |
| Main content surface | #FFFFFF | #272E29 | Reader, editor, canvas base |
| Floating surface | #FFFFFF | #323B35 | Menus, popovers, dialogs |
| Decorative separator | #D6DDD8 | #4A574E | Nonessential division only |
| Primary text | #202A23 | #F0F4F1 | Content and control labels |
| Secondary text | #526158 | #B8C5BC | Supporting text, metadata |

These are visual target swatches, to be translated into the existing theme's color space and verified as pairs before acceptance. Keep current primary/action and semantic colors unless a measured contrast defect requires a controlled change. Decorative separator targets are not automatically sufficient for input boundaries: essential controls use a stronger existing border token that passes the relevant contrast check. Do not reduce text opacity to create hierarchy; choose a tested text token.

Depth is restrained: content uses a hairline boundary; floating surfaces add one soft shadow and a strong enough perimeter in dark mode. No shadow around every paragraph or diagram node. Rounded rectangles follow role, not arbitrary per-screen radii. Motion and depth must not distort precise alignment.

Green means primary action, active navigation and temporary focus emphasis. Blue retains links/information; teal remains editorial emphasis. Status always includes text/icon. Selected surfaces use an accent-tinted fill plus explicit border or marker. Avoid applying accent to every control simultaneously.

Maintain a single icon stroke system. Use recognizable supplied vendor symbols; eliminate generic placeholders only when a real safe thumbnail/icon is available. A missing thumbnail becomes a compact kind icon plus excerpt, not a large empty gray rectangle. Show loading placeholders only in the region that is loading.

## 10. Motion and continuity specification

Reuse the existing motion abstraction. Only add tokens where required; use the same timing across similar surfaces. No scroll hijacking, cursor replacement, magnetic controls, or text parallax is required for this workspace concept.

| Interaction | Duration | Motion | Focus / continuity |
| --- | --- | --- | --- |
| Hover, press, selection | 120ms | Color/opacity; press ≤1px if appropriate | No layout movement |
| Menu/popover entrance | 160ms | Opacity + translateY 4px→0 | Focus ready immediately |
| Menu/popover exit | 100ms | Opacity only | Input blocking ends with dismissal |
| Docked panel change | 200ms | One layout commit + transform/opacity visual interpolation | Preserve camera/selection; no per-frame refit |
| Dialog / sheet entrance | 200ms | Dialog 8px offset; sheet 16px, no large sweep | Focus follows layer contract |
| Document view switch | ≤180ms visual transition | Stable anchor and local crossfade after target layout | Same semantic content remains visible |
| Figure → diagram | 240ms | Shared figure bounds where safe, then controls | Same focal object, explicit return path |
| Theme switch | 180ms | Surface/color crossfade | Replace dramatic diagonal wipe |

Default entrance curve: cubic-bezier(0.2, 0, 0, 1); exit: cubic-bezier(0.4, 0, 1, 1). Do not add delays that postpone interaction. Never animate width/height of expensive editors/canvases frame by frame; commit measured layout once and animate a bounded visual layer only if that preserves input/focus. If a safe interpolation cannot be made, use an immediate layout change with preserved position.

Respect prefers-reduced-motion: no camera travel, shape morph, flow animation or sliding; use immediate state changes or ≤80ms opacity where helpful. Data and controls remain available with animation disabled. Pause continuous flow animation while hidden/offscreen; do not lose a user's pause setting. Entering a mode never automatically resumes paused animation.

### Loading contract

Model loading, ready-empty, ready-populated and failed separately. “Nothing to draw yet” appears only after successful parsing/loading of genuinely empty content. While opening a known diagram, preserve title and safe cached visual with **“Opening diagram…”**; do not expose another object's previous content under the new title. If no safe preview exists, use a proportionate skeleton. Delay a spinner by 150ms to avoid flashing; this must not delay rendering. At 10 seconds, show **“This is taking longer than expected.”** and a safe Retry action; distinguish timeout from confirmed failure. Stale requests cannot overwrite newer navigation.

### Signature interaction: document figure to diagram

1. User selects **Explore diagram** on an embedded figure. Record source document, revision, include instance, block anchor and scroll offset.
2. Resolve the permitted diagram and retain the figure's known visual until its interactive model is ready. Show local progress if necessary.
3. Open the existing diagram tab or create one. Carry the focal region and lens where mapping exists; never derive a wrong focus from pixel coordinates alone.
4. Display a compact **“Back to API reference · Figure 1”** return control. Browser Back is still coherent; do not stack duplicate history entries on repeated opens.
5. Return restores the figure and reading position. If source content changed, use the stable block/heading fallback described earlier and announce the change.

The 240ms shared-element effect is an enhancement, not a prerequisite to navigation. Fallback is a stable crossfade. Reduced motion navigates immediately with the same anchor contract. Do not animate private or stale snapshots across permission boundaries.

## 11. Implementation architecture and contracts

This section identifies inspected local ownership, not a promise that local source equals the reviewed production revision. Implementation must recheck current main and active work before editing. Extend the existing modules; do not create a parallel application shell.

| Responsibility | Existing ownership / entry points | Required change |
| --- | --- | --- |
| Pane allocation | `src/shell/diagram-shell.tsx`, `src/shell/document-workspace.tsx`, `src/managed/markdown-document-workspace.tsx` | Shared pure layout policy; requested/effective state; resizable minimums |
| Toolbar and tabs | `src/shell/top-bar.tsx`, `src/shell/doc-tabs.tsx`, `src/document-editor/document-view-controls.tsx` | Named modes, adaptive widths, accessible close names, measured overflow |
| Web reading | `src/managed/document-web/web-grid.css`, `document-hero.tsx`, `web-section-menu.tsx` | Typography/spacing and one consistent section model; preserve approved grid |
| Heading identity | `src/managed/document-web/web-menu.ts`, `src/managed/document-contents.ts`, `src/managed/document-heading-ids-extension.ts`, `src/document-editor/engine/heading-ids.ts` | Canonical structural heading index, include identity and mode anchors |
| Pages mapping | `src/managed/document-export/paged-layout.ts`, `src/managed/preview-view-store.ts` | Fit intent and anchor-to-page mapping without print-style changes |
| Editor tools | `src/document-editor/search-panel.tsx`, `toolbar/`, `slash-menu.tsx`, `media-editor.tsx` | Local tools, popup grammar, visual insertion choices, nested-exit copy |
| Reference picker | `src/managed/reference-picker/reference-picker-dialog.tsx`, `pick-preview.tsx`, `choose-preview.tsx` | Identity rows, fitted preview, responsive steps |
| Search | `src/shell/search-modal/search-modal.tsx`, `palette-model.ts`, `search-evidence.tsx`, `src/managed/full-text-search.ts` | Shared identity, meaningful previews, stable ranking and async state |
| Diagram surfaces | `src/panes/inspector-pane.tsx`, `canvas-pane.tsx`, `src/interaction/component-preview.tsx`, `presentation-view.tsx` | Integrate ongoing node modal instead of a new docked inspector; safe canvas fit, readable details and continuity |
| Shared overlays | `src/shell/dialog-shell.tsx`, `dialog-sizes.ts`, `layer-stack.ts`, shared components | Reuse focus/dismissal primitives and consistent anatomy |
| Color and motion | `pack/<org>/theme/`, `src/motion` | Theme-scoped role mapping, shared timings, reduced motion |
| Comments / identity | `src/comments/comments-panel.tsx`, `src/managed/person-avatar.tsx` | Pane policy integration and consistent people representation |

Internal state contracts to define before feature coding:

- `WorkspaceLayoutRequest`: task, available dimensions, preferred library/source/supporting-panel widths (node-modal geometry excluded), requested panes, last explicitly opened pane. Returns effective widths, hidden panes and reason. Pure, deterministic, no persistence or network access.
- `ReadingAnchor`: document/revision/include identity, stable heading/block key and relative position. UI session state; no authored-source mutation.
- `CanvasViewState`: document/lens key, world center, zoom, fit/manual intent and focal element ID. Independent of authored positions and undo.
- `ObjectIdentity`: existing server-authorized object identity and display context; no inferred access or hidden owner discovery.
- `OverlayIntent`: parent layer, trigger return target, dirty/commit policy and placement boundary. Adapt the existing layer manager rather than replacing it.

UI state storage is per workspace, user and document as appropriate. Clear it at sign-out and discard unauthorized/deleted targets. Store small IDs/geometry/preferences, not full private document bodies or unsanitized thumbnails in persistent browser storage. Keep server authorization authoritative. No schema or migration is assumed necessary until missing API fields are established.

## 12. Delivery sequence and definition of done

The owner requested roadmap allocation. Two planned items cover the complete proposal: [DG-284: composition, navigation and identity](../../../Roadmap/completed/DG-284-premium-workspace-composition/item.md) and [DG-285: authoring surfaces, visual craft and motion](../../../Roadmap/completed/DG-285-premium-workspace-craft/item.md). Their milestones and acceptance ownership are authoritative for delivery. Creating these plans does not start implementation or authorize deployment. The ongoing node-modal task owns its editor and mutation contract; the active Atlas links task owns link routing and its preview framework. Consume those implementations rather than duplicate them.

| Stage | Concrete deliverable | Depends on | Exit proof |
| --- | --- | --- | --- |
| A. Orientation and identity | Heading index, reader anchors, result identity, tab names | Current source/production reconciliation | Exact missing-section and duplicate-result cases pass |
| B. Workspace composition | Shared pane policy, named modes, camera preservation | State contracts | 1718/1280/1024/390 layouts meet minimums; no content writes |
| C. Tools and previews | Picker fit/steps, insert gallery, local find/link tools, node-modal refinement and nested reference selection | A/B, existing layer manager | Complete previews, correct focus/Cancel/Escape, keyboard paths |
| D. Visual system | Surface roles, typography, texture, shared component states | B/C stable anatomy | Light/dark and zoom visual comparisons; measured contrast |
| E. Continuity | Loading model, panel/view motion, figure exploration/return | A/B/D | Stable focal content, reduced motion, bounded performance |

Do not use a single broad restyling change to hide functional fixes. Keep regression tests attached to the behavior they protect, and use fail-without-fix proof for defect tests. Protect meaningful existing tests and fixtures. Source changes need repository gates and hosted proof; planning artifacts alone do not justify a full application gate.

### Required acceptance cases

| ID | Test / observation | Pass condition |
| --- | --- | --- |
| A01 | API document section 3 in Web, Contents and phone | Present once at correct level; children under it; active parent correct |
| A02 | Jump to 3.1, switch Web/Pages, return and switch tabs | Same semantic content restored; no cover/top flash; explicit deletion fallback |
| A03 | Compare + comments at 1718 and 1280 | Pane solver matches specified arrangement; no editor below 480px while docked |
| A04 | Source + node modal at 1718/1280/1024; full sheet at 390 | Underlay dimensions, camera and source scroll unchanged on modal open/close; child chooser returns to intact form; Canvas/Source alternate only when measured minimums require it |
| A05 | Resize repeatedly around a threshold and 200% browser zoom | No oscillation, focus loss or persisted auto-shrink; useful compact layout |
| A06 | Search identical Public/Personal titles on phone | Both identities distinguishable without opening; same-ID hits deduplicated only |
| A07 | Search Figure 1 and simulate slow/out-of-order requests | Title matches lead incidental matches; obsolete responses cannot replace results |
| A08 | Reference picker tall figure and small viewport | Complete initial preview; zoom/expand works; query survives Back; Cancel writes nothing |
| A09 | Phone section menu and API table | No clipped menu labels; table has intentional scroll affordance and keyboard access |
| A10 | Tab strip with 2, 5, 12 tabs and duplicate/long titles | Space used before overflow; stable ordering; meaningful close names/focus |
| A11 | Link popup inside selection toolbar; menu inside dialog | Escape closes exactly one layer; focus and source selection survive |
| A12 | Find/replace in narrow editor | Panel remains editor-local; zero results and undo behavior correct |
| A13 | Source/visual/preview and read-only transitions | No unintended source/history change; autosave failures remain recoverable |
| A14 | All relevant states in both themes | Normal text ≥4.5:1, large text ≥3:1; essential non-text indicators ≥3:1 where applicable; rendered/composited pairs checked |
| A15 | Nodes selected/unselected, dimmed context and keyboard focus | Relationship and text remain readable; selected/focused distinction works without color |
| A16 | Reduced motion and paused flow, including presentation | No continuous movement or camera travel; same information and navigation available |
| A17 | Diagram loading, true empty, missing, denied, failed | Correct distinct states; no false empty instruction, wrong-object content or data leak |
| A18 | Explore figure, change lens, return to source | Same source figure/anchor restored; existing diagram tab reused; history coherent |
| A19 | Interaction performance on representative target hardware | No animation-attributable main-thread task >50ms in sampled transitions; frame traces inspected against display refresh budget; simplify effects if they fail |
| A20 | Viewer and exported result after renderer/theme changes | Shared rendering parity; offline export remains offline and excludes private data as before |

The listed contrast and timing thresholds are acceptance targets, not claims about current compliance or measured future results. Use the actual reviewed API reference, its Figure 1, the editorial whitepaper, a composed document with repeated included headings, and a large/long-label diagram. Test clean-browser and extension-present states separately so injected marks are not mistaken for Atlas rendering.

## 13. Traceability to the accepted review

| Review finding | Design sections | Acceptance |
| --- | --- | --- |
| 1 Document pane starvation | 2, 5 | A03, A05 |
| 2 Diagram miniature after inspection | 2, 6 | A04, A15 |
| 3 Missing/misgrouped section | 4 | A01 |
| 4 Lost reading position | 4, 10 | A02, A18 |
| 5 Indistinguishable search copies | 7 | A06 |
| 6 Picker identity and cropped preview | 7 | A08 |
| 7 Phone menu clipping | 4, 8 | A09 |
| 8 Repeated title and reading composition | 3, 4 | A05, A09 |
| 9 Icon-heavy toolbars | 5, 6 | A03, A04, A13 |
| 10 Inconsistent editing popovers | 5, 8 | A11, A12 |
| 11 Text-only visual insertion | 5 | A08-style preview/Cancel checks plus keyboard gallery selection |
| 12 Implementation-heavy inspector | 6 | A04, A13 |
| 13 Raw reference popup identity | 6, 7 | A06-style identity checks, A11 |
| 14 Truncated tabs and unnamed closes | 3 | A10 |
| 15 Flat atmosphere and weak legibility | 6, 9 | A14, A15, A20 |
| 16 Weak continuity / misleading loading | 10 | A16–A19 |
| 17 Generic search preview / noisy matches | 7 | A07, A17 |
| 18 Pages/artwork control ambiguity | 4, 5 | A02, A05, A11 |

## 14. Concept approval and implementation boundary

The recommended specification is complete as a concept. Approval would establish these dimensions, behaviors and visual targets as the basis for implementation; it would not authorize deployment, content migration or changing access policies. The interactive companion illustrates the main compositions and responsive prioritization with sample content. It does not implement saving, real search, canonical heading extraction, pagination, camera transforms, full keyboard parity or the production performance guarantees.

Before each implementation milestone, recheck the existing roadmap for overlapping fixes, verify the current deployed revision against local source, and freeze a representative baseline for comparison. Any materially different product decision discovered then goes to the owner with concrete outcomes, after preparatory work makes the choice reviewable.

## 15. Verification of the concept deliverables

- Modal amendment verification: the revised companion was inspected in the browser for laptop right-click → Edit, nested Change reference, Escape returning focus to Change reference, and phone dark Choose/Configure → Use reference returning to the node form. Source remained present beneath the laptop modal. Exact modal-underlay geometry was not remeasured: browser measurement timed out, so numeric invariants remain implementation acceptance targets. The sample has no production persistence/camera.
- Both planning conformance layers pass. All local Markdown links in this research topic resolve.
- Browser inspection covered the light document reader, laptop editor with comments, dark diagram with the original properties proposal (historical, superseded by the modal amendment), phone search identities, phone reference choose/configure, and empty search.
- The laptop editor with comments measured 902px in the companion, matching the allocation example. Returning from comments restored the comparison content; no second width measurement is claimed.
- The phone reference configuration displayed the complete tall sample diagram, its identity and the explicit footer action. The sample does not perform insertion.
- Static contrast calculations for the proposed opaque text/surface swatches: minimum light primary 13.12:1, light secondary 5.79:1; dark primary 10.44:1, dark secondary 6.48:1. These cover only the listed swatches, not rendered production controls, semantic colors, composited states or every pair.
- The HTML is self-contained and embeds the font with its license. No application source file was changed. Full application tests were not run for this concept-only task.

# Citations

- [Preserved live review and its evidence boundaries](../sources/live-review.md).
- [Research topic and agreed task scope](../topic.md).
- [Existing broad Web grid](../../../../src/managed/document-web/web-grid.css).
- [Web menu extraction](../../../../src/managed/document-web/web-menu.ts) and [current document view controls](../../../../src/document-editor/document-view-controls.tsx).
- [Existing workspace pane composition](../../../../src/shell/document-workspace.tsx), [tabs](../../../../src/shell/doc-tabs.tsx), [search](../../../../src/shell/search-modal/search-modal.tsx), and [reference picker](../../../../src/managed/reference-picker/reference-picker-dialog.tsx).
- Light theme (in the source repository) and dark theme (in the source repository).
- [Earlier overlay/editor consistency review](../../RS-16-ui-ux-consistency-review/topic.md) and [Web document presentation research](../../RS-20-web-document-presentation-role/topic.md).
- [Interactive companion](./workspace-concept.html) and [companion scope](./workspace-concept.md).
