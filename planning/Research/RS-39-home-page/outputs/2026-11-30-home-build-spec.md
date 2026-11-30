---
type: "Research Output"
title: "Home: build specification"
description: "What an implementer needs beside the prototype to build Home: which source wins, the layout, the map from every example colour, type size, radius and hairline measure in the prototype to a theme token or an existing utility, the component each part is built from, where the controls differ from the prototype, the strings, the states, and the acceptance list."
tags: ["research", "output", "RS-39"]
timestamp: "2026-11-30T18:45:00Z"
status: "review"
---

# Home: build specification

For the Home items DG-487 to DG-495.

## 1. Sources, and which wins

1. The [prototype](./home-prototype.md) and the state images in `scripts/spikes/rs39/states/` are the target for **layout, order, content and wording**.
2. This specification is the target for **colour, type, radius, shadow, lines, components and controls**. Where the prototype's look and this specification differ, this specification wins.
3. `.claude/rules/ui-controls.md` and `DESIGN.md` win over both for anything they cover.
4. The [draft contract](./2026-11-30-contract-home-reads.md) is the target for data.

## 2. The rule on colours and CSS (owner ruling, 2026-11-30)

The colours in the prototype and in the state images are an example: the hosted light theme as read on 2026-11-30, and a dark set approximated from `DESIGN.md`. They are not the design.

- No hex, `rgb()`, `oklch()` or named colour literal, and no arbitrary Tailwind colour value (`bg-[#…]`, `text-[oklch(…)]`), in any file an item touches.
- No value read off the prototype or a state image: not a colour, not a font size, not a radius, not a shadow, not a line weight, dash or tick pitch.
- No new theme token and no new utility class in the theme. A role without a token or utility in section 4 is a stop condition, not a reason to add one.
- The hairline elements are drawn by the existing utilities and components (section 5). The prototype's own CSS for them is a stand-in and is not ported.
- The page is checked in every shipped theme, light and dark, at the end of DG-489.
- DG-489 adds the Home files to the scan of `scripts/tests/brand-literal-scan.test.mjs` (or a scan like it), so a literal fails a test.

## 3. Layout

Measures are steps of the spacing scale in `DESIGN.md`; none is a new value.

- **Page.** `PageGrid`, as today. The content column is the hairline rail width (`--hairline-rail-width`), with the padding the bands have today.
- **Hero band.** Today's `HeroWelcome` with the sign-in drawing. Changes: the description is replaced by the search field; the actions are New asset (accent) and "Start from a template" (bare, with the arrow); "Add starter content" leaves the hero (it becomes a Needs you row for administrators, DG-488). Its height is reduced so that, at 1440 by 900, the three Continue cards are fully above the fold; the drawing scales with it and still shows the source, the compile line and the four nodes. No border, rule or fill under the band.
- **Body.** Two columns in one band: main and side, the side about a quarter of the content width and never narrower than its content needs; the gap between them is the scale's largest step in use on the page. Below about 960 px of content width: one column, in the order of concept section 6.
- **Main column.** Announcement line; Continue (three cards in a row, wrapping to fewer rather than leaving one alone); Pinned (one row of tiles); Earlier (one card holding the filter row and the rows); New in Public (four cards).
- **Side column.** Needs you (a card); Since your last visit and Your published work (plain lists under a heading, separated by rules, no card).
- **Cards.** A cover over a body. The cover keeps one height per row. The body: one line of kind and place, the title (two lines at most), one state line.
- **Rows.** One height for every list row on the page (Earlier, Continue reading, New in Public as a list): icon, title, place or owner, state at the end. Text that does not fit is cut with an ellipsis, never wrapped.

## 4. The theme map

Left: what the prototype shows, by the name it uses in its file. Right: what the application uses. Class names are the ones already in use under `src/`.

### 4.1 Colour roles

| Role | Prototype stand-in | In the application |
| --- | --- | --- |
| Page ground | `--background` | `bg-background` |
| Card, field, top bar | `--card` | `bg-card` |
| Text | `--foreground` | `text-foreground` |
| Second-rank text, icons | `--muted-foreground` | `text-muted-foreground` |
| Card and field border | `--border` | `border-border` |
| Rule between list rows | `--rule` | `border-rule` |
| Search field edge | `--input` | the ui field's own border (`border-input`) |
| Accent control, progress, count of the accent | `--primary`, `--primary-foreground` | the accent `Button`; `bg-primary text-primary-foreground` |
| Accent text ("New for you", "Featured", "Updated since you read it", row actions) | `--primary-text` | `text-primary-text` |
| Tint behind the Needs you count and the active rail entry | `--primary-tint` (not a token) | `Badge` (ui) for the count; the sidebar's own active state for the rail. Do not mix a tint by hand |
| Cover ground, icon plates, skeleton | `--muted` | `bg-surface-muted`; `Skeleton` (ui) for loading shapes |
| Hairline elements | `--hairline-ink-strong` | never set directly: the utilities of section 5 ink themselves |
| Corner stripes | `--hairline-stripe-ink` (not a token) | `bg-hairline-stripes` |
| Cover pictures | `--chart-N`, `--standin-*` | not chrome: section 6 |
| Avatars | `--standin-*`, `--chart-N` | `PersonAvatar` |

The prototype's light example draws card borders with the same token as other borders. If a shipped theme makes a card border read as a hard line under the hero, that is a theme question for the owner, not a reason for a local value.

### 4.2 Type

| Role | In the application |
| --- | --- |
| Hero heading | as `HeroWelcome` sets it today |
| Hero eyebrow, slot-state captions | `text-eyebrow` |
| Section title (Continue, New in Public, Start here) | `text-title` |
| Block title (Needs you, Since your last visit, Your published work, card titles on Start here) | `text-subtitle` |
| Card title, row title | `text-body` in the medium or semibold weight the cover card uses today |
| Running text, row state | `text-body`, `text-caption` |
| Kind and place line, counts, dates | `text-meta` |
| Source in the drawing | the mono face, as today |

No font size, line height or letter spacing is set by value.

### 4.3 Shape and depth

- Corners: `rounded-md` (the theme's `--radius`) for cards, fields and plates; `rounded-full` for avatars and the count.
- No shadow anywhere on the page. Cards separate by border and ground.
- One border per thing (`ui-controls.md`): a row inside a bordered card has a rule above it and no border of its own; a tile with crop marks has no border.

## 5. The hairline elements

Owner ruling: they stay. Each is an existing part; none is redrawn.

| Element | What draws it |
| --- | --- |
| Dashed rails down the content column, the seam inked only where it meets a rail, the registration cross at the crossing | `hairline-rails` on each band, as today's Home bands. The hero band keeps `[--hairline-rails-top:none]`. The last band closes the page with its bottom seam |
| Tick ruler along the hero's top, fading to the end side | `SheetRuler` (`src/home/sheet-marks.tsx`), which uses `hairline-ticks-x` |
| Drafting arc, axis and dotted lines out of the hero's bottom-start corner | `DraftingMarks` (ui), anchored bottom-start, as `HeroWelcome` places it today |
| Dot ground of the hero, fading before the seam | `bg-dot-grid` with one of the theme's fade masks (`--deco-fade-*`, `--paper-fade`) |
| Diagonal stripes out of the hero's top-end corner | `bg-hairline-stripes` |
| Crop marks at the corners of a tile | `hairline-corners` |

**The join under the hero.** The hero band has no bottom border, and the band below has no top border and no different ground. What marks the join is the seam of `hairline-rails`: inked at the two rails with a cross, air in between. The first prototype had a full line here and the owner rejected it.

**Where crop marks go.** On tiles a person goes to: Pinned (DG-493) and Products (DG-492). On the new user's page, around the "Ask your assistant" card (DG-491), which marks it as the recommended path without a second accent control. Nowhere else.

## 6. Components

Reuse; build only what is missing.

| Part | Built from |
| --- | --- |
| Hero | `HeroWelcome`, `SignInDrawing`, `useHeroReveal` (as today) |
| Search field in the hero | the field that opens the search modal (DG-482 step 9 makes Home's search a caller of the modal). Until DG-482 lands: the ui field opening today's palette with its text. Placeholder and shortcut hint as the modal names them |
| Section headings | `SectionHeader` without an eyebrow |
| Continue and New in Public cards | `CoverCard`, `CoverFrame`, `DiagramCardPreview`, `FingerprintCover`; covers for documents and stories from DG-490, until then today's `CoverPlaceholder` |
| Item menu on a card | `ItemActionsMenu` with `homeMenuHandlers`, as today |
| Rows | one row component for the page; kind icon from `kindListIcon`; owner from `PersonAvatar` |
| Earlier filter | the ui segmented control or tabs already used for kind filters; not buttons |
| Needs you count | `Badge` |
| Announcement | one row with the ui icon button for Dismiss |
| Skeletons | `Skeleton` |
| A failed slot | `StatePanel` in its compact form, or the page's existing `Retry` part |
| Setup progress | the ui progress part if one fits four steps; else four plates in a grid with `bg-primary` and `bg-surface-muted` |
| Create, templates, import | `ManagedCreateDialog`, `browseCollection("templates")`, the file import flow (`src/managed/file-import-flow.ts`) |
| Connect an assistant | Settings, the MCP tab (`src/settings/mcp-tab.tsx`, `key-connect.tsx`) |

## 7. Controls: where the application differs from the prototype

`.claude/rules/ui-controls.md` decides.

- **One accent control on the page:** New asset in the hero. Nothing else is filled with the accent.
- **The prototype's outlined buttons are gray plates.** "Connect an assistant", "Browse templates", "Import a file", "Follow", "Try again" and "Hide this list" are drawn outlined in the prototype; the rule allows accent, gray plate and bare icon only. They are gray plates without a border, two words at most where the rule's label reason holds, else an icon with a tooltip.
- **Row actions** ("Reply", "Review", "See what changes", "Finish adding", "Open the thread") are text in `text-primary-text` inside the row, one per row. They are links, not buttons, and sit outside any toolbar.
- **Dismiss** on the announcement is a bare icon button with a tooltip.
- **"All recent", "Browse Public", "Inbox", "Statistics", "Edit pins", "All products", "All examples", "Board"** are plain links with the arrow where the prototype shows one.
- A state is shown once: a card's state line is the only place "unpublished changes" appears on Home.

## 8. Strings

As in the prototype, English, in the file's label object like today's `MANAGED_HOME_LABELS`. Dates are relative up to a week ("2 hours ago", "yesterday", "on Friday"), then a short date. Product and brand words come from the pack's wording (`src/pack/wording`), never from the prototype's sample text.

## 9. States

| State | Rule | Image |
| --- | --- | --- |
| Returning author | concept section 3 | `01-returning-light.png` |
| New user | concept section 3 | `02-new-user-light.png` |
| Reader | concept section 3 | `03-reader-light.png` |
| Narrow | content width under about 960 px | `04-narrow-light.png` |
| Quiet day, loading, one slot failed | concept section 6 | `05-states-light.png` |
| Dark | every state, in the shipped dark themes | `06`, `07` are an approximation only |

## 10. Acceptance

1. Layout, order and wording match the state images for the item's states.
2. Every colour, type size, radius and line on the page resolves to a theme token or a utility of sections 4 and 5; the literal scan passes with the Home files in it.
3. Switching between the shipped themes, light and dark, leaves no part of the page unreadable, no hairline element invisible and no hard line under the hero.
4. No straight line, border or filled bar between the hero and the first band.
5. One accent control. No outlined button. No bordered control inside a bordered card.
6. Each slot loads and fails on its own; a failed slot can be retried without reloading the page.
7. No horizontal scroll at 1440, 1100, 860 and 390 px.
8. Nothing on Home reads the browser's recent list; a second browser shows the same Continue row.

# Citations

- [Prototype](./home-prototype.md); state images `scripts/spikes/rs39/states/`.
- [Concept](./2026-11-30-home-concept.md); [draft contract](./2026-11-30-contract-home-reads.md); [owner review notes](../notes/2026-11-30-owner-review-of-home.md).
- `DESIGN.md`; `.claude/rules/ui-controls.md`; `src/index.css`; `node_modules/@elabs-ai/components-tokens/dist/themes.css` (the hairline utilities and their tokens).
- `src/home/landing-parts.tsx`, `src/home/sheet-marks.tsx`, `src/shell/sign-in-art.tsx`, `src/managed/managed-home.tsx`, `src/managed/person-avatar.tsx`, `src/managed/asset-kinds.ts`, `src/settings/mcp-tab.tsx`.
- `scripts/tests/brand-literal-scan.test.mjs`.
- Theme tokens as read from the hosted deployment's light theme on 2026-11-30.
