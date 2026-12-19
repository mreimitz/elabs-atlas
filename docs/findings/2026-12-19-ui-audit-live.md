# UI audit of the live Atlas instance (2026-12-19)

**Verdict: Atlas has a strong identity, but it does not yet hold together as one system.** Body text
contrast, icon labels, focus traps and reduced-motion support are good. The problems are systemic,
not one-offs:

- the Explorer's density setting multiplies font sizes, which gives fractional sizes;
- the dark sidebar uses a muted token meant for light surfaces;
- lime is used for *state* (focus, switches, the primary path) at 1.3–1.4:1 contrast;
- a z-index leak puts the feedback button over every dialog;
- error, loading and disabled states come in 3–5 variants each;
- template placeholders leak into user-facing views;
- folders, administration and settings live in modals that have no address.

Impeccable audit health: **10/20 (Acceptable, significant work needed)**.

| # | Dimension | Score | Key finding |
|---|---|---|---|
| 1 | Accessibility | 2 | Sidebar muted text 2.29:1; lime focus ring and switch-on 1.4:1; tooltips swallow Escape |
| 2 | Performance (observed) | 2 | Blank first paint (~1 s); Pages view ~5–7 s "Laying the pages out"; 503 bursts under 4 concurrent sessions |
| 3 | Responsive | 2 | Not verifiable here (window maximised, see Limits); panels shrink-wrap and wrap tabs instead of adapting |
| 4 | Theming | 2 | Fractional density type; off-theme blue/teal accents; five selected-state styles; dark-mode surfaces merge |
| 5 | Implementation integrity | 2 | `{{title}}` and `{#s-doe}` leaks; "diagram" wording on every asset kind; duplicated status everywhere |

## Method

The audit ran on https://atlas.elabs-ai.com in the owner's real Chrome on 2026-12-19, between
10:51 and 11:20 CET. There were five passes, each in its own tab:

- impeccable audit (contrast and type measured with injected JS: computed style, oklch converted to sRGB, alpha composited);
- top-design (visual craft);
- lean-ux (structure, flows, hypotheses);
- microinteractions (states, keyboard, motion);
- ui-ux-pro-max (design-system rules).

Source tags: **[I]** impeccable, **[T]** top-design, **[L]** lean-ux, **[M]** microinteractions,
**[P]** ui-ux-pro-max. A finding seen by several passes lists all of them. Nothing was saved,
published, created or changed. Every dialog was closed with Escape or Cancel.

### Limits

- **Backend outage during the audit.** Search (⌘K) returned "Search is unavailable right now" from the first try. From about 10:55, `/api/v1/search`, `/documents/*/revisions`, `/lock`, `/visit`, inbox, trash, proposals and activity returned 503 intermittently, with "Atlas could not reach its database" (refs b3812473, 7fb51bbf, b6002d36, 5bede9b4, 56ebe769, 1f20ab44). Recovery needed a full page reload. This was not root-caused; four review sessions ran in parallel, so check pool and capacity separately (see U-01).
- **Not covered:** edit mode (it takes a lock on production), whiteboard, chart and illustration editors, history compare (saved versions never loaded), the Design area (Themes, Artwork, Story designs), and an inbox or trash with real content.
- **Narrow viewports not tested:** the Chrome window is maximised, so `resize_window` left `innerWidth` at 1758.
- **Dark mode:** simulated in one tab only (`data-theme="dark"`); the stored preference was not touched.

## Root causes (fix these first; each one clears many findings)

### R1. Density multiplies font sizes

`src/explorer/explorer.tsx:280` (also lines 872 and 906) sets `data-density="compact"`. In
`@elabs-ai/components-tokens/dist/themes.css`, `[data-density]` sets `--type-factor` (0.9375
compact, 1.0625 spacious), and every `--text-*` becomes `calc(x * factor)`.

- Result: 11.25 / 13.125 / 18.75 px in the Explorer, and 12.75 / 14.875 / 21.25 px for spacious. These sizes are off the pixel grid, render blurry on Windows, and make the same component look different inside and outside dialogs.
- Explorer controls come out 15 / 21 / 25 / 26 / 28 px tall.
- **Fix:** density changes spacing and control height only, never font size. If compact needs smaller type, step down whole tokens (body 14→13, meta stays 12). [I][T][P]

### R2. Light-theme muted token on the dark sidebar

- Affected text: "asset library", "Nothing is shared with you yet.", "No diagrams", and the sidebar error text (`src/managed/navigation.tsx:153,164,180`, `text-meta text-muted-foreground`).
- Measured: oklch(0.5 0.012 257) on oklch(0.3 0.021 257) = **2.29:1** (needs 4.5:1).
- **Fix:** add `--sidebar-muted-foreground` ≈ oklch(0.745 0.008 257); that value is already used for "Atlas workspace" and gives 6.06:1. [I][T][P]

### R3. Lime carries state at 1.3–1.4:1

Lime oklch(0.875 0.148 116.5) is used for:

- the focus halo;
- the switch-on track (1.42:1, thumb 1.36:1);
- the selected Appearance card border, and checked radios;
- the lens toggle outline;
- the diagram's "Primary data path" stroke (≈1.3:1 on #f4f5f6).

All of these fail the 3:1 requirement for non-text contrast (WCAG 1.4.11).

**Fix:** keep lime as a *fill* behind dark text (primary buttons, 11.6:1). For strokes, rings, tracks and borders use a dark accent of oklch(0.44–0.55 0.14 116.5). Focus ring: 2px solid oklch(0.4 0.06 116.5), 2px offset, with lime as optional decoration. [T][M][P]

### R4. z-index leak

The Send-feedback (lightbulb) wrapper is `fixed z-100`; Radix overlays are z-50. The button
stays bright and clickable over every dialog backdrop: ⌘K, Explorer, Properties, Access,
Settings, New asset, How to build, and inside the catalog part sheet next to its close X. This
breaks the modality of those dialogs.

**Fix:** a z-index scale (base 0, sticky 10, FAB 30, popover 40, overlay/dialog 50, toast 60), or
`inert` on the FAB while any `[role=dialog][data-state=open]` exists. [I][T][L][M][P]

### R5. No shared state kit

- Errors come in five designs:
  - a pink card with an "ERROR" eyebrow, icon and title;
  - a plain sentence with an outline button;
  - a grey card with "Retry";
  - an inline line;
  - a ⌘K list row.
- One failure is often shown several times: Trash shows 3 messages, Reviews 2, an Explorer card 2, and search shows its error in both the list and the footer.
- The button says "Retry" in some places and "Try again" in others.
- Loading shows a blank canvas in one place, "Opening the story…" plus "Loading…" in another, and "Laying the pages out…" plus "Loading…" in a third.
- Disabled controls give no reason, and use `pointer-events:none`, so no tooltip can appear.

**Fix:** one small kit:

- `ErrorState size=inline|panel`: icon, cause, a small reference, one secondary "Try again";
- type-shaped `Skeleton`, shown after a 150–200 ms delay;
- a `DisabledReason` tooltip on an `aria-disabled` control (New asset › Create already does this right);
- a `SavedTick` for settings that save instantly.

[I][T][L][M][P]

### R6. Template content leaks into live views

| Where | What shows |
|---|---|
| Home Continue cards; Explorer template cards | `{{DATE}} {{title}} {{promise}}` |
| Story Flow tab | `{{title}}`, `{{demo-title}}`, `{{next-step}}` |
| Story player | `{{date}}`, `{{demo-setup}}` |
| Whitepaper web view | `{{CATEGORY}}`, `{{title}}`, `{{subtitle}}` |
| Pages view footer | `{{title}} \| 1` |
| Project page release title | `Next release — 2026-12-08 {#s-doe}` |

**Fix:** render placeholders as styled ghost chips everywhere, the way Pages view already shows
"Title" and "Subtitle", and strip heading anchors from display text. [I][T][L][P]

### R7. Places without an address

- Folders open the Explorer as a full-screen modal that repeats the sidebar tree. The URL does not change, Back does not close it, and a folder cannot be linked.
- Settings is a modal that holds 13 sections, from personal settings to the whole administration console (Users, Statistics, Feedback, Announcements, Sign-in, Audit).
- An unknown route (`#m/products`) silently renders Home.

**Fix:** folders and Settings/Admin become routed pages; unknown routes show "not found". [I][L][P]

## Findings by area

Severity: **P0** blocks the task · **P1** major or a WCAG AA failure · **P2** minor · **P3** polish.

### Platform and backend

- **U-01 P0. Backend 503s and DB loss under light concurrency.**
  - What happens:
    - Search failed on every try in the first pass.
    - About 20 minutes in, Home lost the user's name ("Welcome to Atlas") and the footer showed "Account details unavailable".
    - `/api/health` returned 401.
    - Per-block "Try again" did not recover anything; only a full reload did.
    - Deep links fell back to Home while the address bar kept the document URL.
  - What to do: investigate the connection pool and capacity, retry 503s automatically (300 ms, then 1 s), and show one app-level outage banner with one retry. [I][L][M][P]
- **U-02 P1. Deep links pick the diagram shell before the type is known.**
  - A project and a document open as a "Diagram" tab with the diagram toolbar, then switch.
  - **Fix:** a neutral skeleton until the type is resolved; use the asset title for the tab. [I][M][P]

### Global shell

- **U-03 P1.** Sidebar muted contrast: see R2. [I][T][P]
- **U-04 P1.** Feedback FAB above every overlay: see R4. [I][T][L][M][P]
- **U-05 P2. Lime frame around the whole content area after navigation.**
  - Programmatic focus on `#diagram-workspace` draws `outline: 1px solid oklch(0.4 0.06 116.5)` around the content area after every route change.
  - **Fix:** `outline:none` on the `tabindex=-1` landing target. [P]
- **U-06 P2. Tab strip labels.** Four tabs can all read "Diagram", and the Catalog route shows a "Home" tab. **Fix:** name the tab after the asset or route title, with a truncation tooltip. [P]
- **U-07 P2. Heading structure.** Pages have two H1s (the breadcrumb H1 at 14px plus the page H1), and Catalog has none. **Fix:** make the breadcrumb a `nav`/`ol`, with one H1 per route. [P]
- **U-08 P2. Page-title scale differs per page.**
  - Home 36/400; story 32/600; document 30/600; Catalog and How to build 24/600; Settings, Reviews, Projects and Design 20/600.
  - Left gutters also differ (x = 261 / 326 / 347).
  - **Fix:** one PageHeader component, with one H1 token and one gutter. [I][T][P]
- **U-09 P2. Top-bar tooltips.** The Inbox (bell) and Theme buttons have no tooltip while the lightbulb has one. The document zoom controls use the native `title`. Tooltips stay visible after the pointer leaves or the page scrolls. **Fix:** one Tooltip component (delay 400–500 ms, skipDelay 300 ms, close on pointerleave and scroll). [M][P]
- **U-10 P1. Escape is swallowed by tooltips.** ⌘K, the part sheet and How to build need 2–3 presses to close. **Fix:** don't call `preventDefault` in the Tooltip's `onEscapeKeyDown`; show tooltips on focus only for `:focus-visible`. [M]
- **U-11 P2.** The skip link reads "Skip to diagram" on every page. **Fix:** "Skip to main content". [M][P]
- **U-12 P2. Date formats.** Four formats are in use: "Dec 17, 2026, 3:43 PM", "17 Dec 2026", "17 December 2026", and the native `dd.mm.yyyy`. **Fix:** short and long `Intl.DateTimeFormat` presets. [P]
- **U-13 P3. Motion consistency.** 31 of about 60 visible buttons have no transition; the rest use 120–160 ms `cubic-bezier(.2,0,0,1)`. **Fix:** apply the 120 ms colour transition to tree rows and cards too. [M]
- **U-14 P3. Dark mode (simulated).** The sidebar and canvas are nearly the same near-black, with no edge between them. There are no contrast failures. [T]

### Home (`#home`)

- **U-15 P1.** Raw `{{DATE}}/{{title}}/{{promise}}` thumbnails: see R6. [I][T][L][P]
- **U-16 P1. No single primary job on the page.**
  - Two search fields (sidebar and hero).
  - Three inbox-like surfaces (Needs you, Since your last visit, the bell).
  - A large animated decoration takes the top-right third.
  - **Fix:** one search; one "Needs you" list shown only when it has items; contain the hero. [L]
- **U-17 P2. Heading weight is inverted.** The welcome H1 is 36/400, lighter than the 20/600 section titles. Sibling sections mix 20/600 ("Continue", "New in Public") and 16/600 ("Earlier", "Needs you", "Your published work"). **Fix:** one section-title token (18/600); the H1 at 600. [I][P]
- **U-18 P2. Hero decoration bleeds into content.** The ruler, crop marks, "SCALE 1:100" and the compass run under "Continue" and "All recent"; dashed frame corners reappear at the page bottom. "01 / YOUR ATLAS" has no 02. **Fix:** clip the motif to the hero band (keep the hairline elements, contained). [T][L][P]
- **U-19 P2. The "Earlier" location column is ragged.** It starts at x=794 on some rows and x=812 on others. **Fix:** one CSS grid (`1fr 220px 160px`). [I][T]
- **U-20 P2. Small text links.** "Statistics", "Inbox", "All recent" and "Browse Public" are 12px links with 16px-tall hit areas. **Fix:** at least a 24–28px target. [P]
- **U-21 P2. Lowercase titles.** "Your published work" lists "corporate" and "Parts: generic" in lower case. "Needs you 0" shows a zero badge (hide it at 0). [I][T]
- **U-22 P2. Diagram previews.** The "New in Public" diagram card stays on "Loading diagram preview…". Templates and Explorer cards say "Diagram preview unavailable", while the side panel renders the same item. [L]
- **U-23 P1. "Start from a template" lands in the shared Templates folder.** Clicking a card there opens the shared template itself, one click from editing it. **Fix:** a template picker (the New asset dialog with the template preselected). [L]
- **U-24 P3.** The ⌘K kbd chip is 11.2px (0.7rem), off the scale. [I][P]

### Search ⌘K

- **U-25 P1.** Unavailable on every try in pass 1 (see U-01). The error shows twice (list and footer), and the filters stay active while search is broken. [I][L]
- **U-26 P2. Highlighted matches fail contrast.** 13px oklch(0.5) text on the yellow mark is 3.95:1. **Fix:** foreground token inside `<mark>`. [P]
- **U-27 P2. Weight does no work in the palette.** 116 of 138 text nodes are weight 500. The primary "Open" label is 12px under 14px titles. "RECENT 5" uppercase sits beside "Jump back in" sentence case. Match-dot buttons are 5px tall. [I][P]
- **U-28 P3. Escape and retry details.** With a query typed, Escape clears it, but the footer still says "Esc close". "Try again" moves focus out of the input. The two sort/format icons (T, ⇅) have no visible labels. [I][M]

### Explorer modal (folders)

- **U-29 P1.** Fractional type: see R1. [I][T][P]
- **U-30 P1.** Modal with a duplicate tree and no address: see R7. [I][L][P]
- **U-31 P2. Two lime primaries.** "New" and "Access…" are both lime, and "Access…" also sits directly above an "Access" tab. **Fix:** make Access secondary. [I][L][P]
- **U-32 P2. Folder cards repeat themselves.** Each says "Folder" (or "Vendor") three times: thumbnail, meta and icon. Every template card carries a "Published" badge, and dates are cut off ("Dec 17, 2026, 3:…"). **Fix:** compact rows or cards for folders; show the badge only when it differs. [I][T][P]
- **U-33 P2. The details panel contradicts the view.** It shows "0 folders, 0 documents" while 14 folders are visible, or while loading failed. **Fix:** show "—" during loading or an error. [T][P]
- **U-34 P2. The item panel has 6 tabs that wrap onto 3 rows** in 287px (Details, Saved versions, Published versions, Used in, Activity, Access). **Fix:** a select or overflow menu, or a panel at least 360px wide. [T][L]
- **U-35 P2. List view table.** The numeric "Entries" column is left-aligned and uses proportional digits; the Vendor column repeats Name. **Fix:** `text-align:end` plus `tabular-nums`. [P]
- **U-36 P2. Empty Products folder.** It shows six equal outline buttons and no primary action. **Fix:** "New product" as the primary action; the rest in a menu. The tree says "No diagrams" for a folder of products. [I][L][P]
- **U-37 P3. Catalog "New" menu has one item** ("New folder…"). **Fix:** make it a direct button. [M]

### Diagram viewer

- **U-38 P1. The primary data path is nearly invisible.** The lime stroke is ≈1.3:1: see R3. [T]
- **U-39 P2. The title card covers the stage band** ("Data sources", "Ingestion"). "Transformation & an…" is truncated, and about 40% of the canvas is empty below. **Fix:** reserve top inset in fitView; let stage labels wrap. The same happens in Present. [I][T][L][M][P]
- **U-40 P1. The visual lens reads as a different diagram.**
  - It regroups content into "Sources / Targets", drops the five-stage story, and repeats "Services / Outside boundary".
  - Boxes have half-empty bottoms, every item uses the same generic cube icon, and edge labels float off their edges.
  - The lens switch cross-fades both layouts at about 300 ms.
  - **Fix:** fade out 120 ms, then fade in 180 ms. [T][L][M]
- **U-41 P2. Disabled controls without a reason.** In the visual lens, Faithful, Balanced, Simplified and View options are disabled with `pointer-events:none` and no tooltip; Legend disappears. **Fix:** `aria-disabled` plus "Only in the technical view". [L][M][P]
- **U-42 P2. The More menu has 15–17 items.**
  - Watch and Mute sit side by side with no state shown.
  - Access, Saved versions and Suggest are hidden there, while Pause animation gets a top-level slot.
  - "Move to Trash…" is not styled as destructive.
  - The Home card "…" menu has a different, ungrouped set of 11 items.
  - **Fix:** one action model: Open/Copy · Rename/Properties/Access · Watch (checkbox) · Move/Versions · Trash (red, last). Promote Share and History to the toolbar. [I][T][L][M][P]
- **U-43 P2. Toolbar.** 13 icon buttons and no primary action. Lens toggles do not set `aria-pressed`. A "More" tooltip stays over menus after Escape. [I][L][P]
- **U-44 P3. View options popover hierarchy is inverted.** The title "For your view" is 13/400 grey, while its section labels are 12/600. [I][P]
- **U-45 P3. Properties shows only the theme.** It is a box inside a box inside a blue callout, has two close controls (X and "Close"), and the content jumps while loading. **Fix:** flatten it, or rename it "Theme". [I][T][P]
- **U-46 P1. Focus is lost after the "How do you want to edit?" dialog.** `activeElement` becomes BODY. **Fix:** `onCloseAutoFocus` → the Edit trigger. [M]
- **U-47 P2. Present mode** has no visible way out and no hint that Escape exits. [L]

### Access and Suggest dialogs

- **U-48 P1. Copy says "diagram" for every asset kind** ("Who can open a diagram…", "The diagram owner…") on stories and documents. **Fix:** use the asset-kind noun everywhere. [L]
- **U-49 P1. Personal-story Access contradicts itself.** It lets the user add Readers but also says "only its author can see it until submitted". "General access" has no content under it. The owner shows as "Co-owner ▾". [L]
- **U-50 P2. Hierarchy and dead end.** Section heads ("People with access") and row names are both 16/500. The read-only Access dialog has no link to the folder's access. **Fix:** heads 14/600 muted; rows 14/500; an "Edit access on the folder" link. [I][T][L]
- **U-51 P1. Suggest changes makes "Submit anyway" the lime primary** while it warns that two stops are empty, and it does not mention unfilled placeholders. **Fix:** primary = "Fix stops". [L]

### Document

- **U-52 P1. Pages view opens at 55%.** Body 14px renders at 7.8px, guidance at 6.6px and footnotes at 5.5px. **Fix:** fit-width for one page, at least 80% (100% from 1440px). [I][T][L]
- **U-53 P1. Footer artwork collides with text.** On Whitepaper page 2 the speed-line art is drawn over the footnote, and the page-1 streak crosses the page edge. **Fix:** a reserved footer band below the text layer, clipped to the page. [I][T][P]
- **U-54 P2. Web view uses 13+ sizes**, including 12.75, 15, 17/300 and 18. **Fix:** document scale 14/16/18/24/30; lead 18/400 (never 300); body 16 at about 65ch (now about 74ch). [I][T][P]
- **U-55 P2. Duplicated status in the document.**
  - The loading state stacks two lines ("Laying the pages out…" and "Loading…").
  - "Updated 17 December 2026" appears at the top and the bottom.
  - "About Atlas" is labelled Draft while Home lists it as "New in Public · version 1".
  - The Pages cover shows a different date.
  [I][L][P]
- **U-56 P2. Comments toggle state.** It reports `aria-pressed=true` while the panel shows Contents. The Web/Pages switch is two unlabelled icons, and the chosen view is not kept in the URL. [M][L]
- **U-57 P3. Smaller details.**
  - The table of contents loses its 01–06 numbering in Pages.
  - Only "About the authors" has a rule under its heading.
  - "Previous in Templates" is inset 13px from the text column.
  - The zoom readout says "55 %".
  [P]

### Story

- **U-58 P1. Raw placeholders and mismatched slide names.** Flow shows raw placeholders while Routes and Scenes show "Slide / Slide". There are two "New slide" entries, and nothing says which placeholders are still unfilled. **Fix:** a "3 fields to fill" chip. [T][L][P]
- **U-59 P2. Header and controls jump between tabs.** The header moves 20–40px sideways between Routes, Scenes and Flow. Play is a lime icon in one tab and a "Play" button in another. The route strip clips its 5th card without a fade, and a "1–4 of 7" pager competes with the scroll. [T][L][M][P]
- **U-60 P2. Step badges fail contrast.** White on #6f757d is 4.45:1 at 12px. Other text issues: "Main · Main", a "Main" badge next to the name "Main", and "On all 1 routes". [T][M][P]
- **U-61 P2. Ambiguous header pills.** "Template" (a label), "Use this template" (a button) and "Current saved version" (a status) look alike. [T]
- **U-62 P2. The player keeps the light app chrome around dark slides.** There are large vertical gaps on slide 1, and "This page cannot be shown here" appears twice on the web scene. **Fix:** a full-bleed dark stage. [T]

### Projects and Products

- **U-63 P2. Raw values in the card footer.** It shows the raw build "1.261206.75929" in bold, "1 fo…" truncated, and "13 d". [I][L]
- **U-64 P2. Too many controls for one project.** Eight filter and toggle controls in three different heights (32/34/36) sit above a board with one project. The toggles show no pressed state. Board/List sits on its own row. [I][L][P]
- **U-65 P2. Drag only.** The board can only be rearranged by dragging; cards are plain divs with no keyboard alternative. "Following" never reads "Unfollow". **Fix:** "Move to stage ▸" in the card menu. [M]
- **U-66 P2. Project page duplicates information.**
  - "Owner · co-owner" is redundant.
  - "Released" appears in both the meta line and the stepper.
  - A "Used in" panel shows on a project.
  - The About text is copied from the "About Atlas" document.
  [L]
- **U-67 P2. Products and Projects are built differently.** Products is a plain folder in the Explorer, while Projects has its own board page. [I][L]

### Catalog

- **U-68 P2. Every card repeats the section.** Cards repeat the "GENERIC" eyebrow and the "Part" tag in the Generic section, and use decorative monogram tiles with crop marks. **Fix:** drop eyebrows and tags inside vendor sections. [T][L][P]
- **U-69 P2. Control and text sizes in the part sheet.** The toolbar mixes 32px ("Curated") and 28px (Public/Mine) heights. The part sheet is 13 of 21 nodes at 12px. "Create component" is primary where "use in a diagram" (Copy YAML) is the likely job. [L][P]
- **U-70 P2. Two clear buttons** in the search: the native WebKit × plus the custom ×. **Fix:** `::-webkit-search-cancel-button{-webkit-appearance:none}`. [M]

### Reviews and Trash

- **U-71 P2. Two unrelated jobs share one nav item.**
  - The H1 duplicates the breadcrumb.
  - Two nested tab bars use the same pill style.
  - The list column is about 210px next to a huge empty pane.
  - The page opens on "To review 0" while "Mine 20+" has the content.
  **Fix:** separate Reviews and Trash; page tabs vs a segmented filter; open on the tab that has items. [I][L][P]
- **U-72 P2. Trash copy and controls.**
  - Developer copy: "All available Trash pages checked; each list uses the selected sort."
  - The sort select is truncated ("Recently deleted …").
  - The search is 36px tall against 32px elsewhere.
  - An empty Trash still shows 4 filters.
  [I][L][P]

### Settings and administration

- **U-73 P1. Settings is a 13-section modal with no addresses.** See R7. Personal is one long scroll of profile, passkey, appearance, editor, 8 notification switches, feedback and API keys. [I][T][L][P]
- **U-74 P1. API keys are in the wrong place.** They live under Personal, while the MCP tab says "Create a key under Personal → API keys". **Fix:** move the keys into MCP connection. [L][P]
- **U-75 P1. Switch-on state fails contrast** (1.42:1): see R3. Instant-save settings give no "Saved" confirmation, while Feedback has its own Save button. **Fix:** a SavedTick for instant controls, with rollback on error. [M][P]
- **U-76 P2. The read-only Display name looks like a disabled input.** It is drawn at 50% opacity (~3.4:1). **Fix:** plain text. [I][T][L][P]
- **U-77 P2. Button label sizes.** Labels come in 12px (Replace picture, Add passkey, Test connection, Save settings), 14px (Close, Select, Invite) and 16px (inputs). [P][M]
- **U-78 P2. Users tab.**
  - It shows "Loading…" twice.
  - The counts show 0 while loading or after an error.
  - The error card sits under live filter chips.
  - The table is 370–431px wide in a 657px pane.
  - There are five filter chips for one user.
  [I][T][L][P]
- **U-79 P2. Announcements and Feedback tabs.**
  - Announcements shows a full email form under "Email isn't available on this server". Its own actions are cut off by the scroll area, beside a modal "Close".
  - Feedback admin: disabled Save with no reason, "No token set" under a Replace button, and a placeholder that reads like a value.
  [T][L][M][P]
- **U-80 P3. Tab-by-tab details.**
  - Shortcuts repeats rows for alternative key combinations, and its kbd chips are 11.2px.
  - The Sign-in tab holds one sentence.
  - Access shows a raw UUID and a third "Sign out".
  - About tags a past date as "Next release".
  - Audit mixes date formats ("12.12.2026" vs `dd.mm.yyyy`).
  - Tab names don't match their section titles ("About Atlas" vs "Version").
  [L][M][P]

### Other dialogs and panels

- **U-81 P2. New asset dialog.**
  - It opens after about 1s with no pressed state, and the preview stays on "Loading…".
  - The field hierarchy jumps: Name 20/600, labels 12/400 grey.
  - The disabled Create is 2.97:1, with `cursor:pointer` at opacity .5.
  - The where-to-save chip is easy to miss, and the Story preview shows `{{promise}}`.
  [T][L][M][P]
- **U-82 P2. Send feedback panel.**
  - Send is enabled with an empty Title.
  - The toolbar mixes 14px and 12px labels.
  - The Title placeholder is truncated.
  - Bug / Feature request has no clear selected state.
  [I][M][P]
- **U-83 P3. How to build header.**
  - The modal title (14/400) duplicates the H2 inside it.
  - The close X sits about 12px below "Connect agent" and is a 24px target.
  - The prompt box clips mid-sentence.
  - An off-theme blue subtitle sits on the cover slide.
  [I][T][M]
- **U-84 P3. Inbox popover.** Its title is 13/400 grey, weaker than the body, and "No notifications." has no link to the full inbox. [P]

## Proposed system (from the ui-ux-pro-max pass, matches DESIGN.md roles)

| Role | Size / line | Weight | Use |
|---|---|---|---|
| display | 36/44 | 500 | Home hero only |
| title-1 | 28/36 | 600 | Page H1, document and story title |
| title-2 | 20/28 | 600 | Dialog title (document H2 24/32) |
| title-3 | 16/24 | 600 | Section and card-group heads |
| body | 14/20 | 400 | UI body, menus, cells (document body 16/26) |
| meta | 12/16 | 500 | Captions, badges, kbd; eyebrow +0.04em |

Retire 11.2, 11.25, 12.75, 13, 13.125, 15, 17 and 18.75 px. Never use weight 300.

- **Controls:** sm 28px with a 12px label; md 32px with a 14px label (default); lg 36px with a 14px label in dialog footers. Icon buttons 28 or 32px.
- **Variants:** one lime primary per surface; outline secondary; ghost toolbar; destructive red, always last behind a separator.
- **Selected or on state:** oklch(0.44–0.55 0.14 116.5).
- **z-index scale:** as in R4.

## What works well

- **Contrast:** light-theme text reaches 11–13.7:1, muted text 5.7–6:1, and dark mode has no contrast failures.
- **Accessibility basics:**
  - Every icon button sampled has an `aria-label` (0 of 30 missing on Home), and tooltips carry shortcut hints ("Edit E", "Technical view (L)").
  - Radix focus traps hold, and focus returns correctly from most dialogs.
  - Settings is a proper vertical tablist.
- **Motion:** reduced motion is handled thoroughly (`--motion-factor`, a view-transition guard), and the motion tokens are consistent.
- **Strong screens:**
  - **New asset:** chart types grouped by the question they answer, a live preview, and a disabled Create that says why.
  - **How to build:** tabs by outcome with ready prompts; the most editorial screen.
  - **Document reader:** a good measure, a numbered table of contents with scroll-spy, and a reading-progress bar.
  - **Suggest changes:** it checks content before review.
  - **⌘K** (when it works): facets, a preview pane, and a keyboard legend.
  - **Feedback tool:** screenshot annotation.
- **Identity:** the lime accent on dark text, the dark sidebar and the drafting-grid motif are distinctive. The Home hero (YAML → diagram → story) is a real signature moment.

## Suggested order

1. **P0** U-01 backend capacity and app-level outage handling.
2. **R1–R4** as one token and system pass in `components-tokens` and the app: density, sidebar muted, dark accent for state, z-index scale.
3. **R5** state kit (ErrorState, Skeleton, DisabledReason, SavedTick), then replace the variants.
4. **R6** placeholder rendering everywhere.
5. **P1 structure:** routed folders and Settings/Admin (R7), API keys into MCP, the Pages default zoom, the footer art collision, and the asset-kind nouns in Access and Suggest.
6. The remaining P2s by area; P3 polish last.

---

# Round 2: editors, history, Design area and live states (2026-12-19, 11:30–11:50)

The owner chose "production, carefully" with the same four lenses. Each agent edited only scratch
assets it created in Personal (`zz UI audit – <lens> – <kind>`), viewed Public assets without
editing them, and did not publish, share, submit, change settings or permanently delete anything.
There were **no 503s or database errors in round 2.**

Source tags: **[T]** top-design, **[L]** lean-ux, **[M]** microinteractions, **[P]** ui-ux-pro-max.
Each tag is followed by that lens's own finding numbers (T2-nn, L2-nn, M-nn, N-nn).

### Limits (round 2)

- **No second user,** so these weren't tested: the inbox with real items, review items arriving for you, and two people contending for the edit lock.
- **No file upload,** so image/figure upload and crop weren't tested.
- **Drag-and-drop of story scenes** couldn't be driven synthetically.
- **Dark mode** wasn't switched, because theme changes were out of scope.
- **Not reached:** the standalone chart editor (by three of the lenses), and the Document designs and Story design detail tabs.

## Root causes (round 2)

### R8. There is no shared editor frame

The six editors each have their own:

- **save feedback:**
  - "✓ Saved" in story, whiteboard and chart;
  - nothing at all in the diagram, document and illustration editors, beyond a ● dot on the tab that isn't in the tab's accessible name;
  - ⌘S is intercepted but nothing visible happens.
- **draft and publication state:** no editor shows Draft/Published or who holds the edit lock.
- **undo/redo position:** top-left in diagram and document, top-right in story, a second pair in the slide toolbar, mid-palette in the whiteboard.
- **undo announcements:** only the whiteboard says what was undone ("Undid: Move 1 object").
- **how problems are shown:** an icon inside the primary Done button, a list on hover only, messages cut off.
- **mode on creation:** diagram, document and story open in edit mode; whiteboard and chart open in view mode.
- **shortcut hints:** in the whiteboard and document menus, not in the diagram menu.

**Fix:** one `EditorHeader`, used by every editor, containing:
- breadcrumb;
- save status (Saving… / Saved / Not saved · N problems, `role=status`, `aria-live=polite`);
- a state chip (Draft / Published vN / Unpublished changes);
- who holds the lock;
- undo/redo with announcements;
- the problems chip;
- Done.

New assets always open in edit mode.

[T T2-01,02,21][L L2-04,05,29][M M-04,08,25,26][P N-02,34,35]

### R9. Confirm and Undo are the wrong way round

- **Reversible actions ask for confirmation:** Move to Trash gets a red button plus a confirm dialog.
- **Irreversible actions happen at once:**
  - deleting a comment reply: no confirmation, no Undo;
  - deleting a scene: instant, though the header Undo can bring it back.
- **The Trash toast has no Undo** and disappears in under 4 s.
- **Pending states only dim the button to 50%,** with no label or spinner.

**Fix, as a rule:** never confirm; always offer Undo for at least 8 s (pausing while hovered or focused). Confirm only what can't be undone. Pending buttons show a verb ("Moving…", "Posting…"). [T T2-28][L L2-23][M M-15,18,19][P N-46]

### R10. Canvas views shrink text with no minimum

- **Diagram editor:** auto-fit zoom of 0.60 gives about 7 px text; with the inspector open, 0.366 gives about 4.4 px.
- **Compare previews:** 0.258 zoom, about 3 px.
- **Story flow designer:** 0.7–0.8 zoom, about 8.4–9.6 px.
- **Document Pages view:** 55% (U-52).

**Fix:** a minimum fit zoom (about 0.75), or a rule that text never renders below 9–12 px on screen, with panning instead of shrinking. [T T2-20][L L2-10][P N-04,12,33]

### R11. Four "selected" looks, one of them off-theme blue

The selected or "on" state appears as:

- a blue tint (hue 242): history rows, filter chips, slash menu, Insert reference, reviews list, Source/Inspector toggles;
- a lime border;
- a pale-lime fill (chart tiles);
- white with a shadow (segmented controls).

Other unrelated hues on top: olive for node selection, teal for callouts and the "Shared" badge, and emerald for status pills (where state and events use the same pill). This extends R3.

**Fix:** one selected token in dark lime, and a status palette defined by role. [T T2-11, pattern 2][P N-05,23,40]

### R12. Validation blocks the wrong things and misses the right ones

- **It refuses to save:** a story list with too few items stays "Not saved". Pressing Enter can't add an item, and the only fix offered is "Show in Source".
- **It misses unfilled placeholders:** a slide still full of `{{slide-2-items-1}}` reports "No problems".
- **It rejects the app's own output:** the catalog picker writes a ref that Monaco then flags as `ref-missing` until the next edit.
- **It hides the error:** the "Showing the last valid diagram" banner is drawn behind the canvas, so it's never visible.
- **It points the wrong way:** with invalid YAML, the empty canvas says "Write YAML in the editor".

**Fix:**
- always save drafts and mark them invalid, never block saving;
- report placeholders as warnings with a jump-to link;
- resolve catalog refs before validating;
- show the stale-canvas banner above the canvas, with "N problems, first on line X [Go to error]".

[T T2-03,18][L L2-01,03][M M-10][P N-01,03,30]

## Findings, round 2 (U-85 onwards)

### Diagram editor

- **U-85 P1. The stale-canvas banner is invisible.** It is drawn behind the canvas, so the canvas silently shows old content while the YAML is invalid (R12). [P N-01]
- **U-86 P1. Escape on the canvas leaves edit mode** with no confirmation or toast, and silently releases the lock. **Fix:** Escape only deselects or closes popovers; leave edit mode with Done or ⌘↩. [M M-01]
- **U-87 P1. A dragged node can't be undone, and Undo reverts something else.** Dragging in Auto layout isn't added to the undo stack, so the next Undo quietly reverts an earlier title edit instead. **Fix:** every visible change is one undo step; dragging in Auto either is blocked or switches to Manual with a toast. [M M-03]
- **U-88 P1. Adding the first part is hidden.**
  - The only way is the right-click item "Add node here…", and nothing points to it.
  - After choosing a part, a second modal opens with 5 tabs; its header shows the raw id and its preview a generic cube.
  - **Fix:** an "Add part" button in the empty state and the toolbar, inserting directly with an Undo toast.
  
  [L L2-03, L2-13]
- **U-89 P2. The problems list hides inside Done.**
  - Shown only as a ⊗ or ⚠ icon on the lime Done button, with the list on hover only; messages are cut off after two lines.
  - Its copy says "A shared diagram is saved only while it has no errors" on a Personal diagram.
  - **Fix:** a separate problems chip you can click, with full messages.
  
  [T T2-03][M M-10][P N-03]
- **U-90 P2. Connections attach to an invisible box.** Each node has an invisible 189×130 box around its ~60 px tile, and arrows attach to that box. They end as short stubs 55–65 px away from the tiles. Selecting a node shows dashed outlines around every neighbour's invisible box, in view mode too. [T T2-06]
- **U-91 P2. Inspector hierarchy is inverted.**
  - The "Advanced" disclosure is 16/600, bigger than the panel title (14/600).
  - The Ref help is 7 lines of 13 px text with literal `<vendor>/<folder>` syntax.
  - Ref and Icon are free-text fields with no picker.
  - The Title field stays empty even when the YAML sets a label.
  - Field labels have a line height equal to their font size.
  
  [T T2-07][L L2-14][P N-06]
- **U-92 P2. YAML editor annoyances.**
  - Monaco boxes the en dash in the user's own asset title as an "ambiguous character".
  - Pressing Enter accepts a suggestion that overwrites the typed value (`"1"` → `0`).
  - Selecting a node scrolls the YAML sideways, cutting off line starts.
  - **Fix:** turn off `ambiguousCharacters` for strings; `acceptSuggestionOnEnter: "off"` on values; word wrap on.
  
  [T T2-04][L L2-15][M M-09,27,28]
- **U-93 P2. The YAML title and the asset name drift apart.** After a title edit, the canvas and browser tab show hyphens while the sidebar, history and compare keep the en dashes. [T T2-05]
- **U-94 P2. The right-click menu is inconsistent.**
  - "Add comment" has no icon, so its text starts at a different x from the rest.
  - No shortcuts are shown.
  - The header shows the node's id, not its title.
  
  [T T2-09][M M-11]
- **U-95 P2. Leaving edit mode disturbs the view.** The selected node stays selected in view mode, and zoom jumps from 0.84 to about 2×. Opening Comments re-zooms the canvas and cuts off the Documentation toolbar with no overflow menu. [L L2-17][T T2-31]
- **U-96 P3. Smaller diagram-editor issues.**
  - In the node dialog, "Keep editing" after a discard prompt drops focus to the page body.
  - Double-clicking Edit enters and immediately leaves edit mode, because Edit and Done share one spot.
  - The Undo/Redo tooltips leave out their shortcuts.
  
  [M M-12,25,35]

### Document editor

- **U-97 P1. Charts inserted into a document can't be edited or found again.**
  - The block has no "Edit chart", and double-click only selects it.
  - The only route to the chart editor is "Move to library".
  - The chart isn't listed under the document's Blocks or Media, and search can't find it.
  
  [L L2-02][M M-07,33][P N-26]
- **U-98 P1. Insert chart draws the wrong chart type.**
  - Choosing "How did it change?" → Line with monthly data draws horizontal grouped bars, because pasting data silently overrides the chosen type.
  - Every one of the 14 cards says "Fits your data", and a disabled "Coming next" card is shown.
  - The chart stays blank for 3–5 s with no loading state.
  
  [L L2-11][M M-24][P N-21]
- **U-99 P1. Inserted charts aren't accessible.** The lime series is about 1.4:1 against white, the SVG has no role or label and no data table, and the legend sits above the plot taking about 80 px. [P N-22]
- **U-100 P1. The "/" menu has no basic blocks.**
  - 35 entries, 16 of them artwork, with Chart 33rd.
  - No Heading, List or Table: "/head" finds only "Call to action", "/list" only "Feature list".
  - Typing `##` silently makes a level-3 heading.
  - Screen readers don't hear the highlighted entry (no `aria-activedescendant`), and different entries share icons.
  - **Fix:** a Basic group first, artwork collapsed into one "Artwork…" entry, matches ranked on the label.
  
  [L L2-06][M M-06][P N-20]
- **U-101 P2. The editor's type scale is flat.** The title and every section heading are both 24/600, and every section is an H1 (8 H1s in one document). Body text is 15 px and the whole scale spans only 1.6:1. The title field stores nothing and changes from dark to grey as it loads. [T T2-15][L L2-07][P N-17]
- **U-102 P2. Selection toolbars cover the content they act on.**
  - The text bubble menu covered the heading above the selection.
  - The figure toolbar has 10–12 unlabelled icons and covers the line above.
  - The block handles are 22 px, flush against the sidebar, and the actions button is named ": actions".
  - The "+" button sits about 200 px away from its line.
  
  [T T2-14][L L2-19][P N-18,19][M M-32]
- **U-103 P2. Inserting a reference opens two dialogs in a row.** "Insert" opens "Edit figure", which leaves 209–236 px of empty space under its buttons, and its footer moves between tabs. The caption from step 1 doesn't carry into step 2. Insert reference has 9 filter tabs on 2 rows, and its catalog results cut titles to "Azur…". [T T2-13,32][L L2-12,13][P N-25]
- **U-104 P2. Draft content isn't set apart clearly enough.**
  - Embedding a draft only says "Draft — readers will not see this" in grey 12–13 px.
  - Guidance boxes are drawn in the Pages output.
  - Automatic spacing blocks show up as dashed "Empty line" rules.
  - A blank document opens with 3 pages (cover, contents, body).
  
  [T T2-17][L L2-05,19][P N-24]
- **U-105 P2. The Callout block looks off-theme.** It inserts a 40 px "sparkles" icon and 20 px teal-blue text, with no container. [T T2-16]
- **U-106 P3. Smaller document-editor issues.**
  - "Updating pages…" stayed for more than 60 s after one edit.
  - An empty line has no "Type / for blocks" hint.
  - "Copy anchor link" is disabled with no reason.
  
  [L L2-19][M M-23,32][P N-27]

### Story editor

- **U-107 P1. Validation blocks saving a slide.** Editing a list can leave the slide on "Not saved", with an error in internal wording ("items area needs more items"). Enter adds a line break, not a new point, and the only fix offered is the YAML source (R12). [L L2-01]
- **U-108 P1. One scene has up to five names:**
  - "Slide / Slide" on the story map;
  - "Slide 2" in the slide list;
  - `{{slide-2-items-1}}` in the flow;
  - "Scene 2 · Slide" in the inspector header;
  - "Slide 2 of 6" in the panel.

  Also: the Deep dive route is numbered 1, 2, 3, 5, 4, 6; every slide is listed once per route; and validation ignores unfilled placeholders. [T T2-18][L L2-09][P N-30]
- **U-109 P1. The slide has no visible edge.**
  - It's white on an equally light stage, with no shadow or border.
  - Entering text edit changes line spacing (about 22 px → 20 px).
  - The Layout picker's thumbnail is an empty box, and "Region items" is a heading with nothing under it.
  - An over-long title grows upward out of the slide.
  - Selecting a text box doesn't switch the inspector to it.
  
  [T T2-19][P N-31,32][M M-34][L L2-27]
- **U-110 P1. "Earlier" and "Later" in the scene menu do nothing.** They are the keyboard alternative to dragging, and focus falls to a generic element. [M M-05]
- **U-111 P2. The flow designer is drawn at 0.7–0.8 zoom.**
  - Labels render at about 8–10 px, with about 250 px of empty space above the cards.
  - The route shows as "Main · Main" and "Main main · 6", with two "+" buttons.
  - "Back to the story map" goes to the wrong tab.
  - "Delete scene" is a 28 px button 2 px from Duplicate, with no Undo toast.
  
  [T T2-20][L L2-10][P N-33][M M-18]
- **U-112 P2. Story-page details.**
  - The title is 32 px with a max width of 491 px, so it wraps while 926 px sit free.
  - The editable prompts are 3.15:1 against the background.
  - "Saved" stays on screen while you type, changing only when the field loses focus.
  
  [P N-28,29][M M-08]

### Whiteboard, chart and illustration

- **U-113 P1. The illustration starter shows empty grey squares** where its icons should be, and nothing reports a problem. "Start from: Blank" opens a sample instead of a blank canvas. YAML lines are clipped without wrapping. Its arrows stop about 4 px short of the boxes. [T T2-22][L L2-22][P N-37]
- **U-114 P2. Whiteboard.**
  - It opens in view mode, with no call to action.
  - Rulers are on by default.
  - Sticky notes have no colour option.
  - Coordinates show sub-pixel values (X 190.42).
  - Resize handles are about 8 px.
  - Frame titles are about 4:1 against the frame.
  - Tool tooltips leave out their shortcuts.
  
  [T T2-21][L L2-21][M M-20][P N-35]
- **U-115 P2. Chart editor.**
  - 75 delete buttons are always visible.
  - The help text is cramped.
  - Section headings (12 px grey) are weaker than the labels under them.
  - Orphaned "{ }" buttons.
  - The headline defaults to the asset name.
  - Tile descriptions are 13 px, and two chart types share an icon.
  
  [T T2-08,23][L L2-28][P N-23]
- **U-116 P3. New asset dialog details.** The Name field is 20/600 while other fields are 14 px; the whiteboard form leaves a gap where "Start from" would be; the Blank document preview is an empty box with no caption. Right after Create, the new tab's preview card gets stuck open over the toolbar. [P N-36][M M-02]

### History and Compare

- **U-117 P1. The Compare dialog changes height per tab** (about 910 → 515 → 760 px) and re-centres. The tab bar jumps 90–250 px under the cursor, so all four agents mis-clicked. The next click often lands on a "Removed" stat card, which is a hidden filter. **Fix:** a fixed height with internal scrolling, anchored to the top. [T T2-12][L L2-08][M M-13][P N-14]
- **U-118 P2. Compare content.**
  - Each timestamp appears 3 times.
  - The disclaimer about the "dependency list… (format 2)" appears twice.
  - "0 Removed" shows in red.
  - Three identical lowercase "warning:" lines give no detail.
  - Titles and raw ids are mixed, and "->" and "→" both appear.
  - The visual previews render at 0.258 zoom, with the legend covering half of each pane.
  - Escape drops focus to the page body.
  - The text diff is 12 px and doesn't wrap.
  
  [T T2-12][L L2-08][M M-14][P N-12,13,15]
- **U-119 P2. The history panel.**
  - Its 6 tabs wrap onto 3 rows; the filter chips wrap, and selecting a chip changes its weight and width.
  - "Current draft" (a state) and "Resolved 1 comment" (an event) use the same emerald pill.
  - A single published version is labelled both "Current draft" and "Published as v1".
  - Every entry reads "Edited in Atlas" or "No description".
  - The timeline dots have no legend.
  - The footer cuts the date ("From Dec 19, 202…").
  - Checkboxes are 16 px, and assets with one version still ask you to "Tick two versions".
  - Saved and Published versions are two separate menu items.
  - **Fix:** one History entry; summaries built from the diff ("+2 nodes, +2 flows").
  
  [T T2-11][L L2-18][M M-29][P N-09,10,11,16]

### Comments

- **U-120 P2. Comment behaviour.**
  - After Resolve, the thread stays under "Open" and the count stays at 1.
  - The hint says "Ctrl+Enter posts" on a Mac, though ⌘↩ is what works; Post shows no pending state.
  - The reply byline wraps ("Manuel Reimitz ·" / "now"), and Reopen overlaps "#1".
  - Resolved pins stay on the canvas as struck-through cards (seen by one agent).
  - The canvas card and the panel card look different: blue vs lime accent, 3 sizes in one card.
  - The composer's context line is 12 px, smaller than its labels.
  - "Add comment" is only in the right-click menu.
  
  [T T2-10][L L2-16][M M-16,17][P N-38,39,40]

### Design area

- **U-121 P1. Atlas uses three typefaces.** The app chrome is the system font; the "Corporate" theme names Source Sans 3, which isn't loaded, so it falls back to the system font; the "Corporate" story design uses Inter. **Fix:** load the theme fonts and decide whether the app chrome uses the brand typeface. [T T2-24]
- **U-122 P2. The Design hub's hierarchy is inverted.**
  - The four main cards have 14/500 titles, while two secondary panels are H2 at 16/600.
  - The subpages have no H1, and every browser tab reads "Atlas · Design".
  - Themes offers both "New theme" and "New draft" side by side.
  
  [T T2-25][L L2-25][P N-41,43]
- **U-123 P2. Theme detail.**
  - All 16 tokens are marked "Overridden".
  - The white "Surface" swatch is invisible on white.
  - Swatches are labelled with raw `oklch(…)`, with no hex and no copy button.
  - The Dark preview shows no change.
  - Cards animate width and height, which is expensive.
  
  [T T2-26][L L2-25][M M-30,31][P N-42]
- **U-124 P3. Artwork and story-design detail.**
  - White artwork sits on white cards.
  - "Deck corner ticks" is cropped at the top.
  - The 16 artworks aren't grouped.
  - A published master shows a broken logo placeholder.
  - A 220 px side rail holds a single sentence.
  
  [T T2-27][P N-44,45]

### Live states (Trash, Reviews, toasts, tabs)

- **U-125 P1. The Trash toast has no Undo and disappears in under 4 s.** It also covers content (see R9). [M M-19][P N-46]
- **U-126 P2. Trash rows are labelled wrongly.**
  - Personal items carry a blue "Shared" badge next to "Restore to: Personal".
  - Illustrations are typed "Diagram".
  - No retention time is shown.
  - The confirmation button is red, though the action is reversible.
  
  [T T2-28][L L2-23][P N-47]
- **U-127 P2. Review detail.**
  - The URL doesn't change when you open a review, so it can't be linked.
  - For a new file, the side-by-side diff gives half the width to an empty "before".
  - "Changed metadata $" shows a raw JSON-path root.
  - Each card has its own group header repeating its title.
  
  [T T2-28][L L2-24][P N-48]
- **U-128 P2. Smaller live-state issues.**
  - The lock icon in the sidebar has no tooltip or name, and a padlock reads as "being edited", not as a private draft.
  - The sidebar's context menu doesn't say which item it acts on.
  - The in-app tabs shrink to four identical "zz UI audi…" labels, and Home scrolls into overflow.
  
  [T T2-29][M M-21,22][L L2-20]
- **U-129 P3. Smaller state issues.**
  - The Activity chart is blank with no "No views" message.
  - The Comments button says it's pressed while its panel is closed; view switches don't say which option is pressed.
  - The ⌘K × button didn't close the palette on the first click.
  
  [T T2-30][L L2-26][P N-49,50,51]

## What works well (round 2)

- **Chart-name validation is exemplary:** `aria-invalid`, `role=alert`, focus kept on the field, and the error clears as you type.
- **Whiteboard:** shortcuts declared, an undo announcement ("Undid: Move 1 object"), a save pill, and an empty-canvas hint.
- **Theme detail:** an AA/AAA contrast badge on every token.
- **Compare:** clear Structured and Text views, J/K to step through changes, and a copyable link.
- **History:** "Restore as new draft", and a sticky footer that explains why Compare is disabled.
- **Node edit dialog:** live preview, a discard guard, and focus returned to the node after saving.
- **Slide titles:** a character budget with inline over-budget feedback.
- **Insert chart:** starts from the reader's question.

## Suggested order (round 2)

1. **R8 shared editor frame.** One component fixes about 15 findings.
2. **R12 validation** (U-85, U-107, U-108, U-113), then **R9 Undo policy** (U-125, toasts, deleting replies and scenes).
3. **P1 blockers:** editing a chart in a document (U-97), Insert chart drawing the wrong type (U-98), first part in a diagram (U-88), Escape leaving edit mode (U-86), dragged nodes and undo (U-87), the scene menu (U-110), the Compare height (U-117), fonts (U-121).
4. **R10 minimum text size on canvases and R11 one selected token,** together with R1–R4 from round 1.

## Scratch assets created in round 2 (all in Personal)

These need to be trashed by the owner, or kept as fixtures.

| Lens | Diagram | Document | Story | Whiteboard | Chart | Illustration |
|---|---|---|---|---|---|---|
| top-design | yes (resolved comment) | yes | yes | yes | yes | **in Trash** |
| lean-ux | yes (resolved comment) | yes | yes (from Walkthrough template) | yes | yes (moved to library) | **in Trash** |
| microinteractions | yes (resolved comment, deleted reply) | yes | yes | **in Trash** | yes (inside the document) | yes (left edit mode via Escape) |
| ui-ux-pro-max | yes (resolved comment) | yes | yes | **in Trash** | yes (inside the document) | yes |

All are named `zz UI audit – <lens> – <kind>`.

---

# Shared components: where hand-rolled UI per asset type causes the findings

Method: a code read of `src/` (796 `.tsx` files, about 300k lines) on 2026-12-19, comparing it
with the exports of `@elabs-ai/components-ui` (the brand-ui library, imported in 593 places).
The counts are file counts from `grep`, so they are indicative, not exact. **The rule behind every
candidate below:** reuse what brand-ui or Atlas already has, and build only what is missing.

## What already exists but is barely used

| brand-ui export | Atlas files using it | What Atlas builds by hand instead |
|---|---|---|
| `ErrorState` / `LoadingState` | 0 / 0 | `StatePanel` is used in 88 files, but 27 of the 44 files that print "Try again" don't use it. There are also 7 local failure components (`LoadFailure`, `LoadFailureLine`, `OpenFailurePanel`, `SlotFailure`, `StudioFailed`, `DesignError`, `PartError`) and 13 local skeletons. |
| `EmptyState` | 4 | About 30 files write their own "… yet" empty text. |
| `RevisionTimeline`, `ChangeReview*` | 0 | `history/timeline-entry.tsx`, `history/compare/*` and `managed/revision-body.tsx`. |
| `SideDock`, `SplitPanel` | 0 | The diagram inspector, Comments, History and the document panel each have their own panel frame, and their 6 tabs wrap (U-34, U-119). |
| `PageShell`, `SectionHeader` | 0, 4 | Page titles are sized differently on every page (U-08). |
| `Toolbar`, `ViewToolbar` | 5, 1 | Each editor has its own top bar: `shell/top-bar.tsx` (2,823 lines), `managed/document-chrome.tsx`, `story-studio/story-studio.tsx`, `chart/chart-editor.tsx`, `whiteboard/editor/tool-row.tsx` and the three design editors. |
| `SegmentedField`, `ToggleGroup` | 9, 45 | 48 files set `aria-pressed` by hand, plus local toggles (`ChartViewSwitch`, `DetailLevelToggle`, `ErdDetailToggle`, `FrameToggle`, `CommentsToggle`…). |
| `ConfirmDialog` | 13 | Destructive actions are handled inconsistently (R9). |
| `Kbd`, `KeyboardShortcuts` | 6, 1 | Shortcut hints are missing from the diagram menus, and comments say "Ctrl+Enter" on a Mac. |
| `StatusBadge` | 15 (`Badge` in 91) | The same pill is used for both states and events (U-119); "Shared" is shown on Personal items (U-126). |
| `FilterChip` | 1 | Filter chips wrap, and selecting one changes its width (history, Insert reference, search). |
| `CommandDialog` | 0 | ⌘K is its own build. |

## Candidates to share

1. **`EditorShell` / `EditorHeader` (new, in Atlas; built on brand-ui `Toolbar`).** It covers R8 and about 15 findings.
   - **Slots:** breadcrumb · save status · state chip (Draft / Published vN / Unpublished changes) · lock holder · undo/redo · problems chip · mode switches · panel toggles · Done.
   - **Reuses:** `managed/editing/save-status.tsx` (497 lines), which exists but is used only by `document-chrome.tsx` and `document-view.tsx`. `shell/top-bar.tsx` and `chart/chart-editor.tsx` print their own "Saved" strings.
   - **Used by** 9 editors: diagram, illustration, document, story studio, slide editor, whiteboard, chart, and the theme, story-design and document-design editors.
   - **Contract:** new assets open in edit mode; Escape never leaves edit mode; ⌘S shows "Saved".
2. **`useEditorHistory` + `UndoRedo` + `UndoAnnouncer`.** Undo/redo is built by hand in 24 files, including two separate copies in the story editor.
   - The whiteboard's "Undid: Move 1 object" live region becomes the shared announcer.
   - A drag commits one undo step in every editor (U-87).
3. **`ProblemsChip` + `ProblemsList`.** It merges `shell/edit-problems.tsx`, `shell/problem-row.tsx`, `story-editor/validation-tab.tsx`, `panes/issues-panel.tsx`, `managed/story-readiness-list.tsx`, the problems in `interaction/element-edit-modal.tsx`, and the chart formula problems.
   - Open by click or keyboard, full messages, jump to the source.
   - Placeholder warnings are added in one place (R12).
4. **State kit: brand-ui `StatePanel` / `ErrorState` / `EmptyState` / `LoadingState`.** Replace the 7 local failure components, 13 skeletons and about 30 inline empty texts.
   - One verb ("Try again"), one message per region.
   - A type-shaped skeleton with a 150–200 ms delay.
   - An app-level outage banner, for U-01.
5. **`useUndoableAction` + an action toast.** It sets the confirm-or-Undo policy in one place (R9): Undo for 8 s, paused on hover; `ConfirmDialog` only when the action can't be undone.
   - It replaces the story studio's own `studio-toast` and the 80 files that call `toast` with their own durations and actions.
6. **`AssetActions` model.** One list of actions per asset type, used to build:
   - the card "…" menu;
   - the More menu (`managed/menu-entries.tsx`);
   - the sidebar row menu;
   - the diagram context menu.

   The menus are grouped, with destructive actions last and red, and keyboard shortcuts shown (U-42, U-94, M-22). `DropdownMenu` and `ContextMenu` are used in 84 files.
7. **`Inspector` frame (`InspectorSection`, `Field`, `HelpPopover`).** About 11 inspectors are built by hand: `InspectorPanel`, `IllustrationInspector`, `ChartInspector`, `SceneInspector`, `BoardInspector`, `FlowRouteInspector`, `FlowLinkInspector`, `TableColumnInspector`, `EditorProperties`, `LazyDirectiveInspector`, `BlockPanel`.
   - One type scale: section 12/600, label 13–14/500, help 12. This fixes U-91 and U-115.
   - Help text goes into a popover; pickers are used instead of free-text refs.
8. **`AssetPicker` shell (brand-ui `Command` + `FilterChip` + a preview pane).** About 14 pickers are built separately: `AssetPicker`, `CatalogChooser`, `ImagePicker`, `FolderPicker`, `PublicFolderChooser`, `DesignPicker`, `LayoutPicker`, `ReferencePickerPanel`, `FlowChooser`, `RouteChooser`, `RoutePicker`, `StudioChooser`, `PeoplePicker`, plus the add-node picker.
   - The shell has search, scope chips that don't wrap, a list with the title first, a preview with name and description, and a footer that inserts with defaults (no chained dialog, U-103).
9. **`CommentThread` / `CommentCard`.** There are 7 comment surfaces: `BoardComments`, `DiagramComments`, `DocumentCommentOverlay`, `PreviewCommentOverlay`, `CatalogCommentsPanel`, `ProposalThreads`, `PictureCommentsProvider`, with `comments/thread-view.tsx`.
   - One card, one accent, a byline that doesn't wrap, and the platform's shortcut label.
   - Resolve moves the thread out of Open immediately (U-120).
10. **`CanvasViewport` controls + minimum zoom (R10).** Zoom and fit are built separately in `paged-view.tsx`, `figure-lightbox*`, `whiteboard-study/study-surface.tsx`, `story-studio/studio-map.tsx`, `history/story-scene-tiles.tsx` and the React Flow canvases.
    - One control bar (zoom out · % · zoom in · Fit width · Fit page).
    - A minimum on-screen text size of about 9–12 px.
11. **`ViewSwitch` (brand-ui `ToggleGroup` / `SegmentedField`).** Every Web/Pages, Technical/Visual, Story/Slides/Source, Editor/Result and Board/List switch.
    - `aria-pressed` comes from the real state, one selected style (dark lime, R3/R11), and labelled icons.
12. **`PageHeader` (brand-ui `PageShell` + `Breadcrumb`, which are used in 0 and 9 files).**
    - Breadcrumb as navigation, one H1 token (28/600), actions on the right, one page gutter, a specific browser-tab title.
    - Used by Projects, Reviews, Trash, Design, Settings and folder pages (U-07, U-08, U-25/122).
13. **`HistoryPanel` / `Compare` on brand-ui `RevisionTimeline` + `ChangeReview`.**
    - The dialog has a fixed height (U-117).
    - Zero counts in neutral colours.
    - Summaries built from the diff.
14. **`StatusChip` by role, plus `AssetKindChip`.** A state (Draft, Published vN, Private) is a solid chip, an event (Resolved, Edited) an outline chip, and the asset kind is always right (U-119, U-126).
15. **`ScrimSafeLayer`.** The feedback lightbulb is placed on a z-index scale and made inactive while a dialog is open (R4). One fix, not a component per surface.

**Expected effect:** about 60 of the 129 findings come from shapes 1–8. Building these eight first
replaces roughly 40 hand-rolled implementations with eight shared ones, and the asset kinds still
missing (tables, presentations, forms) get them for free.

**Next step:** read each candidate's current code before allocating roadmap items. The line counts
above say where the duplication is, not how hard it is to merge.

## Round 3: the Design area (2026-12-19, about 12:25)

Walked live in the owner's Chrome, read only: the Design hub, Themes, the Corporate theme (all five tabs, Light and Dark preview), Artwork, the Corporate story design (Layouts, Presentation, Waiting screen, Preview, Versions), the Whitepaper document design, and the New theme and New theme draft dialogs. Both dialogs were closed with Escape, so nothing was created. Round 2 findings U-121 to U-124 still hold and are not repeated. The concept and prototypes are in research topic RS-50.

### Root cause R13. The design system has no face

DG-547 models a design package (one theme with its story and document designs), but the Design area still shows four separate drawers: Themes, Artwork, Story designs and Document designs. Nothing in the UI says "this is the Corporate design system". So nothing shows its whole look at once, where it is used, how healthy it is, or how to take it elsewhere. Every page repeats part of the theme in its own layout, instead.

- **U-130 P1. The hub shows kinds, not systems.**
  - Four cards for kinds sit above two mostly empty panels ("Nothing waits for review", "No one is named yet") that take a third of the screen.
  - The default system, its owners, its version and its usage appear nowhere.
  - **Fix:** one card per design system with a brand board, owners (avatars), usage and the last publisher. [R13]
- **U-131 P1. Colours are hard to read and impossible to take away.**
  - The theme's Brand tab shows each colour as a 32 px swatch pair with no value.
  - The document design shows values as raw `oklch(…)` with no HEX and no copy button.
  - Colours are not grouped by role.
  - Light and dark values are never shown with their names.
  - **Fix:** a colours page grouped by role, with light and dark side by side, HEX values (OKLCH on request), copy buttons and used-by counts.
- **U-132 P1. The one failing contrast pair is hidden.**
  - "Infrastructure", 2.8:1 against a 3:1 graphics threshold, shows only as an orange chip inside the Diagrams tab.
  - Neither the hub nor the theme summary mentions it.
  - **Fix:** a Health block on the overview, and a contrast-pairs matrix on the colours page.
- **U-133 P2. Dark preview changes only the illustration.** The slide, document and diagram previews stay the same, so the dark values cannot be judged (extends U-123).
- **U-134 P2. Logos are placeholders.** "Atlas's own logo" is drawn as text in a box, on both light and dark. No logo file, size, clear space or download is shown.
- **U-135 P2. Artwork is a gallery with no detail.**
  - Clicking a card opens nothing.
  - There is no usage, no download, no anchoring information and no search or filter.
  - Kinds are only a caption under each card.
  - White artwork disappears on white (U-124).
- **U-136 P2. Story design pages are uneven.**
  - The sidebar says "corporate" but the title says "Corporate".
  - Versions is a single 12 px row.
  - Waiting screen is an empty canvas.
  - The Layout panel is 220 px wide and holds one sentence.
  - Layouts are listed in a thin rail with no usage or slot information.
- **U-137 P2. The document design repeats theme colours.** It shows them again, marked "Inherited from Corporate", with contrast for three of the four.
- **U-138 P2. There is no usage and no export.**
  - No page says which stories, documents or diagrams use which version.
  - Nothing exports the system as DESIGN.md, CSS variables or design-token JSON, although the MCP `design` facade can read it.
- **U-139 P3. Two creation dialogs, both thin.**
  - "New theme" and "New draft" are separate dialogs.
  - New theme shows "Theme id: —" and says it can never change, before anything is typed.
- **U-140 P3. The feedback button is lit above the dialog scrim** on Themes (R4, seen again).
- **U-141 P2. Type is one sample line per role.** There is no type scale per surface, no weight list and no specimen. The licence note sits at the bottom of the brand tab.

**Proposed direction (RS-50):** present the design package as "the design system". Give it one overview page, with local navigation: Colours, Type, Logos, Artwork, Slides, Documents, Diagrams, Usage and export, Versions. Editing happens in a shared editor with a live preview of real content in light and dark.
