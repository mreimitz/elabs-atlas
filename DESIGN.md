---
name: Atlas
description: A calm, precise workspace for architecture diagrams, dressed in the organization theme.
colors:
  sprout-green: "oklch(0.545 0.149 150.2)"
  sprout-green-hover: "oklch(0.465 0.126 150.7)"
  sprout-green-pressed: "oklch(0.365 0.097 151.4)"
  sprout-green-text: "oklch(0.465 0.126 150.7)"
  link-blue: "oklch(0.488 0.163 255.5)"
  ocean-teal: "oklch(0.471 0.089 224.4)"
  sky-cyan: "oklch(0.772 0.131 191)"
  plum: "oklch(0.432 0.15 349)"
  graphite-ink: "oklch(0.371 0 0)"
  graphite-ink-soft: "oklch(0.464 0 0)"
  muted-ink: "oklch(0.49 0 0)"
  faint-ink: "oklch(0.673 0 0)"
  studio-ground: "oklch(0.97 0 0)"
  drafting-canvas: "oklch(0.985 0 0)"
  paper-white: "oklch(1 0 0)"
  tray-gray: "oklch(0.961 0 0)"
  hover-wash: "oklch(0.976 0 0)"
  hairline: "oklch(0.885 0 0)"
  card-hairline: "oklch(0.925 0 0)"
  rule: "oklch(0.94 0 0)"
  rule-strong: "oklch(0.805 0 0)"
  field-edge: "oklch(0.63 0 0)"
  flow-gray: "oklch(0.635 0 0)"
  flow-gray-weak: "oklch(0.72 0 0)"
  flow-navy: "oklch(0.373 0.086 251.7)"
  alert-crimson: "oklch(0.559 0.224 13.9)"
  alert-crimson-text: "oklch(0.474 0.189 13.2)"
  caution-orange: "oklch(0.681 0.184 48.5)"
  caution-orange-text: "oklch(0.539 0.179 37.5)"
  marker-yellow: "oklch(0.946 0.159 104)"
  marker-amber: "oklch(0.831 0.145 74.2)"
  dark-ground: "oklch(0.269 0 0)"
  dark-nav: "oklch(0.295 0 0)"
  dark-tray: "oklch(0.305 0 0)"
  dark-card: "oklch(0.321 0 0)"
  dark-raised: "oklch(0.385 0 0)"
  dark-hairline: "oklch(0.439 0 0)"
  dark-field-edge: "oklch(0.68 0 0)"
  dark-ink: "oklch(1 0 0)"
  dark-muted-ink: "oklch(0.851 0 0)"
  dark-sprout-green: "oklch(0.736 0.158 151)"
  dark-sprout-green-text: "oklch(0.785 0.131 152.8)"
  dark-link-blue: "oklch(0.77 0.115 245.7)"
  dark-alert-crimson: "oklch(0.675 0.187 7.8)"
  dark-caution-orange: "oklch(0.77 0.174 64.1)"
  dark-flow-gray: "oklch(0.59 0 0)"
  dark-flow-blue: "oklch(0.801 0.091 244.2)"
typography:
  display:
    fontFamily: "Source Sans 3, Inter, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: "2rem"
    letterSpacing: "0em"
  title:
    fontFamily: "Source Sans 3, Inter, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: "1.625rem"
    letterSpacing: "0em"
  subtitle:
    fontFamily: "Source Sans 3, Inter, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: "1.25rem"
    letterSpacing: "0em"
  body:
    fontFamily: "Source Sans 3, Inter, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: "1.25rem"
  caption:
    fontFamily: "Source Sans 3, Inter, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: "1.125rem"
  meta:
    fontFamily: "Source Sans 3, Inter, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: "1rem"
  eyebrow:
    fontFamily: "Source Sans 3, Inter, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: "1rem"
    letterSpacing: "0.04em"
  code:
    fontFamily: "Source Code Pro, ui-monospace, monospace"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: "1.375rem"
  kpi:
    fontFamily: "Source Sans 3, Inter, system-ui, sans-serif"
    fontSize: "2rem"
    fontWeight: 600
rounded:
  none: "0px"
  sm: "2px"
  control: "4px"
  floating: "8px"
  pill: "9999px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "6": "24px"
  "8": "32px"
  "12": "48px"
  "16": "64px"
components:
  button-primary:
    backgroundColor: "{colors.sprout-green}"
    textColor: "{colors.paper-white}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "8px 16px"
    height: "32px"
  button-primary-hover:
    backgroundColor: "{colors.sprout-green-hover}"
  button-primary-active:
    backgroundColor: "{colors.sprout-green-pressed}"
  button-secondary:
    backgroundColor: "{colors.tray-gray}"
    textColor: "{colors.graphite-ink}"
    rounded: "{rounded.control}"
    padding: "8px 16px"
    height: "32px"
  button-outline:
    backgroundColor: "{colors.studio-ground}"
    textColor: "{colors.graphite-ink}"
    rounded: "{rounded.control}"
    padding: "8px 16px"
    height: "32px"
  button-ghost-hover:
    backgroundColor: "{colors.hover-wash}"
    textColor: "{colors.graphite-ink}"
  button-destructive:
    backgroundColor: "{colors.alert-crimson}"
    textColor: "{colors.paper-white}"
    rounded: "{rounded.control}"
    height: "32px"
  input:
    backgroundColor: "{colors.paper-white}"
    textColor: "{colors.graphite-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    height: "32px"
  card:
    backgroundColor: "{colors.paper-white}"
    textColor: "{colors.graphite-ink}"
    rounded: "{rounded.control}"
  popover:
    backgroundColor: "{colors.paper-white}"
    textColor: "{colors.graphite-ink}"
    rounded: "{rounded.floating}"
  top-bar:
    backgroundColor: "{colors.paper-white}"
    height: "48px"
  side-nav:
    backgroundColor: "{colors.studio-ground}"
    width: "260px"
  badge:
    backgroundColor: "{colors.tray-gray}"
    textColor: "{colors.graphite-ink}"
    typography: "{typography.meta}"
    rounded: "{rounded.sm}"
---

# Design System: Atlas

## Overview

**Creative North Star: "The Drafting Table"**

Atlas is where technical staff lay out how systems fit together, so the interface behaves like a well-lit drafting table: a quiet gray ground, white sheets on top of it, fine hairlines, and one green pen. The diagram, the document and the catalog are the work. Chrome stays neutral and low so that content keeps the contrast, and every transition preserves the reader's orientation instead of performing.

The look is the organization's product theme, taken from its own design tokens and chart theme, not from its marketing. Surfaces are pure gray with no tint. Depth comes from a stepped ladder of grays and 1px rules rather than from shadows. Brand lives in precise details: the green focus ring, the 2px active bar in the navigation, the faint hairline stripes at toolbar ends and the paper-dot canvas.

Density is professional, not cramped. Controls are 32px tall, bars are 48px, and body text is 14px. A compact density exists for the Explorer and dense blocks. Light and dark themes are equal citizens, and every token below has a dark counterpart.

**Key Characteristics:**

- Neutral gray surface ladder with zero chroma; color appears only where it carries meaning.
- One accent, the brand green, reserved for primary action, active navigation, focus and success.
- Flat sheets separated by hairlines; shadows only on things that float.
- Small, square-ish corners: 4px on controls and cards, 8px on floating surfaces.
- Short, damped motion (120 to 200ms) that never decorates.
- Diagrams drawn in thin gray lines, with green kept for the single focal element.

## Colors

The palette is a gray drafting room with one green pen, a blue for links and a teal for editorial emphasis. All values are OKLCH and come straight from the active pack's theme files, which are normative.

### Primary

- **Sprout Green** (oklch(0.545 0.149 150.2), about #01873D): the primary button fill, the active navigation bar, the focus ring, selected states and success. In dark mode it lifts to oklch(0.736 0.158 151) with dark ink on top.
- **Sprout Green, deep** (oklch(0.465 0.126 150.7), about #006C31): hover fill for primary buttons, and the text-safe green for green words on white.
- **Sprout Green, pressed** (oklch(0.365 0.097 151.4), about #004C22): the active, pressed fill.

### Secondary

- **Link Blue** (oklch(0.488 0.163 255.5), about #015DB9): links and informational status only. Dark mode uses a lighter blue, oklch(0.77 0.115 245.7), for 3:1 against dark surfaces.

### Tertiary

- **Ocean Teal** (oklch(0.471 0.089 224.4), about #006580): editorial emphasis in whitepaper and Web blocks, and the first chart series.
- **Sky Cyan** (oklch(0.772 0.131 191), about #12CFC9) and **Plum** (oklch(0.432 0.15 349), about #87205D): second and third chart series, from the Sense Horizon chart theme. Never chrome.

### Neutral

- **Graphite Ink** (oklch(0.371 0 0), about #404040): body text and icons. The theme's text is a soft graphite, never pure black.
- **Muted Ink** (oklch(0.49 0 0), about #606060): secondary text, metadata and captions. **Faint Ink** (oklch(0.673 0 0)) is for placeholders and disabled labels only.
- **Studio Ground** (oklch(0.97 0 0), about #F5F5F5): the application background and the side navigation.
- **Drafting Canvas** (oklch(0.985 0 0), about #FAFAFA): the diagram canvas, a step lighter than the ground.
- **Paper White** (oklch(1 0 0)): cards, the top bar, toolbars, popovers and dialogs.
- **Tray Gray** (oklch(0.961 0 0), about #F2F2F2): tab strips, table headers, muted wells and secondary buttons.
- **Hairline** (oklch(0.885 0 0), about #D9D9D9): the default 1px border. **Card Hairline** (oklch(0.925 0 0)) edges cards; **Rule** (oklch(0.94 0 0)) divides lists.
- **Field Edge** (oklch(0.63 0 0), about #898989): input and outline-button borders, set to 3:1 against white so fields are findable.

### Status and diagram colors

- **Alert Crimson** (oklch(0.559 0.224 13.9)) fills destructive buttons and error states; its darker text rung is oklch(0.474 0.189 13.2).
- **Caution Orange** (oklch(0.681 0.184 48.5)) marks warnings; text uses oklch(0.539 0.179 37.5).
- **Marker Yellow** (oklch(0.946 0.159 104)) highlights search hits; **Marker Amber** (oklch(0.831 0.145 74.2)) marks the current hit.
- **Flow Gray** (oklch(0.635 0 0)) draws diagram edges; **Flow Navy** (oklch(0.373 0.086 251.7)) is the strong edge.

### Named Rules

**The One Pen Rule.** Green means "act here, you are here, or this is focused". It never decorates, never fills a large area, and never stands in for a heading color.

**The No-Tint Rule.** Surfaces are pure gray, chroma zero. A green-tinted neutral was proposed in research and was not adopted.

**The Words-With-Color Rule.** Status color always arrives with a word or an icon. Color alone never carries meaning.

## Typography

**Display Font:** Source Sans 3 (with Inter, then system sans)
**Body Font:** Source Sans 3 (with Inter, then system sans)
**Label/Mono Font:** Source Code Pro (with system monospace)

**Character:** One humanist sans does all the work, as in the organization's product. Hierarchy comes from size and a single step to semibold, never from a second display face. Source Code Pro appears wherever YAML, identifiers or code are shown.

### Hierarchy

- **Display** (600, 1.5rem, 2rem line): page titles such as a product or project page heading.
- **Title** (600, 1.25rem, 1.625rem line): dialog titles and section headings.
- **Subtitle** (600, 1rem, 1.25rem line): panel headers and card titles.
- **Body** (400, 0.875rem, 1.25rem line): all running UI text. Long-form documents use a readable measure of about 65 to 75 characters.
- **Caption** (400, 0.8125rem, 1.125rem line): helper text and secondary lines.
- **Meta** (500, 0.75rem, 1rem line): timestamps, counts and small buttons.
- **Eyebrow** (500, 0.75rem, 0.04em tracking): section labels. Uppercase is set at the call site, never by the token.
- **Code** (400, 0.8125rem, 1.375rem line): the YAML editor and inline identifiers.

### Named Rules

**The One Step Rule.** Weight moves between 400 and 600, with 500 only for small labels. Controls, active tabs and table headers are 600.

**The Zero Tracking Rule.** Headings and body run at 0 letter-spacing. Only eyebrows track out, by 0.04em.

## Layout

The shell is a 48px top bar over a 260px left navigation on the Studio Ground, with content on white sheets to the right. Tab strips and toolbars are also 48px, panel headers 48px, menu rows about 36px, and controls 32px.

Spacing runs on a 4px grid: 4, 8, 12, 16, 24, 32, 48 and 64px. A compact density shrinks the step to about 3.5px and type by 6.25% for the Explorer and dense blocks; a spacious density widens it for reading surfaces.

The Web view of a document uses one wide responsive column that every block shares, with the same left and right edges for text, figures and tables. Narrow text measures with wide breakouts were tried and rejected.

## Elevation & Depth

Atlas is flat by default. Depth is carried by the gray ladder: ground, then canvas, then white sheet, then raised popover, each separated by a 1px hairline. Cards carry only a faint small shadow under their hairline. Real shadows belong to surfaces that float above the work: menus, popovers, dialogs and drag previews. Dark mode multiplies shadow strength by 2.5 so floating surfaces still read on dark gray.

### Shadow Vocabulary

- **Field** (`box-shadow: 0 1px 2px 0 ink-3%, 0 0.5px 1px 0 ink-2%`): inputs, a barely-there lift.
- **Sheet** (`box-shadow: 0 4px 8px 0 ink-3%, 0 2px 4px 0 ink-2%, 0 1px 2px 0 ink-2%, 0 0.5px 1px 0 ink-1%`): cards.
- **Popover** (the medium stacked shadow plus a 1px edge at 5% black): menus, popovers and hover cards.
- **Dialog** (the large stacked shadow plus a 1px edge at 5% black): modal dialogs and sheets, over a 60% black scrim with no blur.

### Named Rules

**The Floating-Only Rule.** Only things that float above the work get a visible shadow. Diagram nodes and inline panels never get one.

**The No-Blur Rule.** Overlays dim with a flat 60% black scrim. There is no glass and no backdrop blur.

## Shapes

Corners are small and consistent. Controls, cards and inputs use 4px. Floating surfaces such as menus, popovers and hover cards use 8px, so they read as lifted sheets. Badges and small indicators use 2px. The active navigation bar and the sidebar indicator are full pills, 2px wide.

Borders are 1px everywhere. Toolbar ends carry faint diagonal hairline stripes, dialog headers sit on a dashed rule, and the diagram canvas uses a paper-dot grid. These textures are drawn in ink at 7% opacity and are the theme's only ornament.

## Components

### Buttons

Precise and restrained.

- **Shape:** gently squared corners (4px), 32px tall, 16px side padding, semibold 14px label.
- **Primary:** Sprout Green fill with white text. Hover darkens to the deep green, press to the pressed green and scales to 98%.
- **Hover / Focus:** color transitions run 120ms on the standard easing. Focus shows a 2px green ring with no offset gap.
- **Secondary:** Tray Gray plate, borderless, graphite text.
- **Outline:** ground-colored plate with a 1px Field Edge border.
- **Ghost:** no plate until hover, then a pale hover wash.
- **Destructive:** Alert Crimson fill with white text.
- **Disabled:** every variant fades to 50% opacity; no fill swap.

### Cards / Containers

- **Corner Style:** 4px.
- **Background:** Paper White on the Studio Ground.
- **Shadow Strategy:** the faint Sheet shadow under a hairline; see Elevation & Depth.
- **Border:** 1px Card Hairline.
- **Internal Padding:** 16px, or 24px on roomy pages.

### Inputs / Fields

- **Style:** white field, 1px Field Edge border at 3:1, 4px corners, 32px tall, Field shadow.
- **Focus:** 2px Sprout Green ring.
- **Disabled:** fades to 50% opacity, like buttons.

### Navigation

- **Top bar:** 48px, white, a hairline below.
- **Left navigation:** 260px on the Studio Ground. The active row gets a 2px green bar on its left edge; rows otherwise stay graphite.
- **Tabs:** underline style. The active tab is semibold with a 2px green underline; the strip sits on Tray Gray.

### Tables

Headers are semibold on Tray Gray. Rows stripe at 2% ink and wash to 3% ink on hover. Dividers are the light Rule.

### Diagram canvas

The signature surface. Nodes are white with a hairline and no shadow, groups sit on Tray Gray, and edges are thin Flow Gray lines with an open dot at their start. Green marks only the single focal element. Motion on flows is reserved for data movement: none, a pulse, or continuous, at three speeds.

## Do's and Don'ts

### Do:

- **Do** pull every color, radius, shadow and duration from the theme tokens, in both light and dark.
- **Do** keep green for primary action, active navigation, focus and success (The One Pen Rule).
- **Do** use 4px corners on controls and cards and 8px on floating surfaces.
- **Do** separate surfaces with 1px hairlines and the gray ladder before reaching for a shadow.
- **Do** pair every status color with a word or an icon.
- **Do** show a shared avatar, picture or initials, wherever a person's name appears.
- **Do** keep motion between 120 and 200ms, and honor reduced-motion settings.

### Don't:

- **Don't** tint neutral surfaces green or any other hue.
- **Don't** use the organization's marketing palette in the product; the chart palette is Ocean, Sky and Plum.
- **Don't** put shadows on diagram nodes, inline panels or every card in a grid.
- **Don't** use backdrop blur, glass or gradient fills.
- **Don't** add a second display typeface or decorative letter-spacing.
- **Don't** use pure black text; ink is graphite.
- **Don't** draw thick or colored flow lines by default; flows are thin and gray.
