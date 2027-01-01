---
type: "Research Note"
title: "Asset lineage in Atlas: the experience, screen by screen"
description: "Specialist design pass for asset lineage from the product design perspective: the name and the mental model (parts on the left, uses on the right, a change travels, a tick stops it), every surface with a wireframe and the parts it reuses (the mark in the asset bar, the Lineage view, the travel, the publish check, marks on embeds and in search, the change card), cards and lines at three sizes, actions and their words, states, motion, accessibility, the copy deck, what it removes from the interface, the prototype brief with twelve acceptance criteria, and eleven owner questions."
tags: ["research", "note", "RS-53"]
timestamp: "2027-01-01T13:40:00Z"
status: "review"
---

# Asset lineage in Atlas: the experience, screen by screen

Product design pass for RS-53, 1 January 2027. Read-only: nothing in the repository was changed.

**How to read this.** FACT means I read it in the repository (file named) or in a mockup sheet. JUDGMENT means it is my proposal. Everything under "Surface by surface" is JUDGMENT unless marked. Colours are never named as values: every colour is a theme token, and the words "amber", "green", "blue" below name token roles (warning, the pen, a note), as the editor-parts sheets do.

**Not done.** I did not run the app. I read code, the editor-parts sheets 1, 2, 3, 8, 9 and 10, the contract draft, the Ink people prototype (text only), the RS-53 concept and its built-today note. I did not read the body of `src/story-studio/studio-map.tsx` beyond its header and its accessibility hooks, nor `src/interaction/reference-card.tsx`.

---

## 0. The design in ten lines

1. The feature is called **Lineage**. Its two sides are called **Made of** and **Used in**. Nobody ever reads "upstream", "dependency", "node" or "graph".
2. One sentence to hold: **"Parts are on the left, uses are on the right, and a change travels from left to right."**
3. One new mark in the asset bar, a dimension line: `3 ├───●───┤ 14`. It replaces one tab, one notice and one button.
4. The mark opens the Lineage view. The asset itself shrinks into the centre of the map. Close, and it grows back.
5. The map is drawn in columns on the existing flow canvas. It groups what is fine and shows what is not.
6. A publication travels as a small token along each line, lands on each asset that uses it, and **parks at a tick** where someone holds an older version. A parked token is the resting sign for "a newer version waits here".
7. Publishing shows the reach by owner, with faces, in the publish check that is already specified. No new dialog.
8. Inside other assets, the source line under an embed is the one place that says where a part comes from and how it stands.
9. Every picture has a table. The List view is the same data, is the phone view, and is what a screen reader uses.
10. It removes more than it adds: the Used in tab, the stale-pins notice, Update pins, the "original was updated" notice as a separate pattern, three wordings of "used in", and four of the five meanings of "pinned".

---

## 1. Name and mental model

### Decision: "Lineage" for the view, "Made of" and "Used in" for its sides

| Candidate | For | Against | Verdict |
| --- | --- | --- | --- |
| **Lineage** | One word. The owner's own pitch ("data lineage is commodity, asset lineage is new"). People who sell and build data products know the word and know it means "where this comes from and where it goes". It names a category. | Jargon for someone outside data work. The contract already uses `lineage` for a copy's origin (FACT: `src/managed/guards.ts:249`, `ManagedDocument.lineage`; `src/managed/source-update.tsx`). | **Chosen**, as the name of the view and the command |
| Made of / Used in | Plain. "Used in" exists today (FACT: `src/managed/used-in.ts`, `USED_IN_LABELS.menu`). | Two phrases cannot name one view, one icon or one key. Says nothing about time or trust. | **Chosen for the two sides** |
| Trace | Short. | Sounds like debugging. | No |
| Family tree | Friendly. | Cute. The owner already called a sketch cute. Wrong for parts and uses. | No |
| Reach | Good for the right side. | Names half. | Kept as the noun for the publish step: "Reaches 14 assets" |
| Bill of materials, Where-used | Exact. | Engineering and ERP words. | No |

The clash with the contract's `lineage` is turned into a gain: the copy origin becomes one line in the Lineage view ("Copy of"), so the word gets wider instead of getting a second meaning.

The label is one string. An organization that dislikes the word changes it in its pack.

### The model a user holds

> **Parts on the left, uses on the right. A change travels from left to right. A tick stops it.**

Three questions, three directions:

| The question | Where the eye goes | What answers it |
| --- | --- | --- |
| Can I trust this? | Left | Every part with its standing and its owner's face. Anything not fine is drawn on its own and never folded away |
| What do I reach? | Right | Every use, grouped by owner, with faces and counts |
| Has my change arrived? | It moves | A token per line. Landed, or parked at a hold |

A second axis, used sparingly: **up and down is the same idea over time.** The original a copy came from sits above. Copies, and what replaced an asset, sit below. Across is composition. Down is succession. Two axes, two meanings, never mixed.

Words that never appear in the UI: upstream, downstream, dependency, node, edge, graph, pin, pinned, repin, closure, hop. "Pin" has five meanings today (FACT: RS-53 concept, G7). After this there are two words: **follows** and **held**.

---

## 2. Surface by surface

### 2a. The lineage mark in the asset bar

**Purpose.** Say on every asset, in about 90 px, how much it is built from and how much is built on it, and whether anything on the way in needs attention. Open the Lineage view.

**When it appears.** On every asset view, reading and editing, in the `tools` slot of `AssetBar`, right of the stamp and the version (FACT: `src/shell/asset-bar.tsx` has the slots `location`, `state`, `tools`, `views`, `actions`, `after`; sheet 3.1 draws "Published v3" in reading).

**What it is.** A **dimension**, one of the six drafting marks: "How much and how far. A size, a spacing step, what a change reaches" (FACT: sheet 1, with the example "Reaches 3 pages"). It is drawn like the budget line of sheet 8.5: a hairline, a tick at each end, mono capitals.

```
Public / Pricing / Price table    ▪ CONFIRMED   P5     3 ├────●────┤ 14        Read  Edit        ✎  ☰  ⋯
└ location ─────────────────────┘ └ state, once ─┘     └ the lineage mark ┘    └ views ─┘     └ actions ┘
                                                        made of       used in
```

| State | Drawing | Tooltip (the words are never only in the tooltip when something is wrong) |
| --- | --- | --- |
| Rest | `3 ├────●────┤ 14` | Made of 3 parts. Used in 14 assets of 6 owners. Lineage (L) |
| A part needs attention | `1 NEEDS REVIEW · 3 ├╌╌╌╌●────┤ 14` The left half is dashed, the three words are amber | Price table needs review. Owner: Dana Reviewer |
| You hold a part | `3 ├──┃─●────┤ 14` A tick on the left half with a hollow token beside it | You hold Price table at publication 4. Publication 5 exists |
| Someone holds this | `3 ├────●─┃──┤ 14` A tick on the right half | 2 of 14 are held at an earlier publication |
| Just published | The right half draws from the centre, the number runs `0 of 14` to `12 of 14`, then settles to `14` | Publication 5 reached 12 of 14. 2 are held |
| Counts not complete | `3 ├────●────┤ 50+` | At least 50. Atlas stopped counting. Open Lineage for all |
| Nothing either way | `├╌╌ ● ╌╌┤` Open dashed ends, no zeros | Nothing is built on this yet. Lineage (L) |
| Loading | The hairline only, no numbers | |
| Could not count | `├────●────┤ ?` | Lineage could not be counted. Try again |

Rules:

- It is one control: a bare button, no border, no plate, no icon beside it (`.claude/rules/ui-controls.md`: "One border per thing", "The default control is an icon button without border or fill"). The drawing is the icon.
- It does not repeat the asset's own standing. The stamp says that, once (FACT: contract 8.1, "An asset's state shows once on a screen, in the bar"). The mark speaks only about parts and uses.
- Words appear on it only when something is wrong. Fine is quiet.
- In a narrow bar it drops the hairline and keeps `3 · 14`; on a phone the same.

**How it relates to what exists.**

| Existing | Verdict | Why |
| --- | --- | --- |
| The Used in tab of the Details panel (FACT: `src/managed/used-in-panel.tsx`, `details-panel.tsx`; a plain list of title, kind, "Latest version" or "Published version") | **Replaced.** The tab goes. The List mode of the Lineage view is its successor | The same question must not have two answers. The list today has no owner, no standing and no total (FACT: `UsedInEntry` in `guards.ts:5741` carries id, kind, title, latest, published and nothing else) |
| The source line under an embed (FACT: sheet 8.3 and contract 8.3, "new, nothing draws it", built in DG-679) | **Kept, and made the single-line face of lineage.** | The mark speaks for the whole asset. The source line speaks for one part, at the place where that part shows. The view is the map. Three scopes, one fact each, no repeats |
| The Used in lines of a hover card (FACT: `src/managed/used-in-card.tsx`, first five uses) | **Kept**, reworded, with "Lineage" as its last line instead of "All uses" | A hover card is where a quick look belongs |
| The stale-pins notice and Update pins in the document bar (FACT: `src/managed/stale-pins.ts`) | **Removed** | With "follows by default", an embed is never stale by accident. What remains is a hold, and the mark shows it |

**Parts reused.** `AssetBar` slot; the dimension mark; `WithTooltip` (`src/shell/with-tooltip.tsx`); the stamp's amber for the three words.

**Left out on purpose.** No separate "Lineage" button. No badge with a count beside the button. No second mark for "used in" elsewhere on the page. No sparkline of reuse over time.

---

### 2b. The Lineage view

**Purpose.** One picture that answers the three questions for one asset.

**When it appears.** From the mark, from the key L, from the command menu ("Lineage"), from any "Used in N" count anywhere in Atlas, and from a record row of a publication. It has its own address (`#m/doc/<id>&view=lineage`) so Back, refresh and a shared link work, as the story's route map does (FACT: `src/story-player/explore/route-map.tsx`, "Its own link makes refresh and the browser's Back work").

**How it opens: the asset becomes its own centre.** The bar stays. Its views and actions fold away and the Lineage tools take their place, with the mechanism the bar already has for a drilled-in diagram (FACT: `AssetBarProps.folded` and `after`). The content sheet shrinks to the centre card in 200 ms; parts arrive from the left edge, uses from the right. Esc or Close reverses it. The person never leaves the asset, so the stamp, the breadcrumb and the face of whoever edits stay where they are.

**It is the existing flow canvas, not a second graph view.** FACT: Atlas bridges the flow library at `src/compat/flow/index.ts` (`@elabs-ai/components-flow` 6.1.0), and the story map is built on its `CanvasShell` (`src/story-studio/studio-map.tsx`). The library already has what Lineage needs:

| Need | Already there (FACT, `node_modules/@elabs-ai/components-flow/src/`) | Enhancement needed (JUDGMENT) |
| --- | --- | --- |
| Canvas, pan, zoom, keyboard focus, selection | `canvas-shell`, `zoom-controls`, `flow-mini-map` | None |
| A card that is the node | `flow-node-card` (tone, selection, focus proxied) | A level of detail by zoom: detailed, compact, dot. The story map already has a compact zoom of its own (`CompactTitle`); lift that into the shared layer |
| Groups with a live count and a collapse button | `flow-group-node` (`aria-expanded` button, child count badge) | A face in the header |
| A dashed "add here" slot | `flow-placeholder-node` | None. It is the empty state |
| Columns left to right | `flow-layout` (`layoutFlow`, direction `LR`) | Fixed lanes (see the rules below) |
| Counts on a line | `flow-weighted-edge` with `EdgeLabelPill` and `withWeightedEdgeAria` | An end mark "tick" for a hold |
| **A marker that travels along a line** | `flow-edge-tokens`: `FlowEdgeTokens`, "the presentational primitive behind process replay", driven by the parent, still under reduced motion | Two token looks (filled while it travels, hollow when parked) and the land easing on arrival |
| A legend | `legend` | None; opened from the tools, off by default |

What Atlas must not do: copy the 5,822 lines of the story map. What it should do: put the generally useful pieces the story map wrote for itself (one Tab stop with arrow keys, `rovingOrder`; announcements; the restricted card; the compact card) into a small shared layer that both the story map and Lineage use. That is the "enhance it" the owner asked for.

#### Wireframe: the owner of a much used part looks at it

```
┌──────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ Public / Pricing / Price table   ▪ CONFIRMED  P5    LINEAGE              Map  List        ◫  ◐  ▷     ✕      │ the bar
│                                                                          ‾‾‾                                 │ (tick under Map)
├╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┤
│ ╷ ' ' ' ' ╷ ' ' ' ' ╷ ' ' ' ' ╷ ' ' ' ' ╷ ' ' ' ' ╷ ' ' ' ' ╷ ' ' ' ' ╷ ' ' ' ' ╷ ' ' ' ' ╷ ' ' ' ' ╷ ' ' ' '  │ tick ruler
│ MADE OF · 3                          ┊              ┊                     USED IN · 14 · 6 OWNERS            │
│ ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·┊·  ·  ·  ·  · ┊·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  │ dotted grid
│                                      ┊              ┊                                                        │
│ ┌────────────────────────────┐       ┊ ⌜          ⌝ ┊        ┌─────────────────────────────┐                 │
│ │ ▦ Regions            P12   │○─────▸┊ ┌────────┐   ┊   ○───▸│ (MK) Milan Keeper · 6       │├ 23            │
│ │ (TN) Tara N.   ▪ CONFIRMED │       ┊ │ drawing│   ┊  ╱     │      6 of 6 follow         ⌄│                 │
│ └────────────────────────────┘       ┊ │ of the │   ┊ ╱      └─────────────────────────────┘                 │
│                                      ┊ │ asset  │   ┊╱       ┌─────────────────────────────┐                 │
│ ┌────────────────────────────┐       ┊ └────────┘  ○┊───────▸│ ▤ Q1 pitch            P9    │                 │
│ │ ▦ Currency rates      P3   │○─────▸┊ Price table  ┊╲       │ (You)            ▪ PUBLISHED│                 │
│ │ (BA) Ben A. ▪ NEEDS REVIEW │       ┊ (DR) Dana    ┊ ╲      └─────────────────────────────┘                 │
│ └────────────────────────────┘       ┊ Reviewer     ┊  ╲     ┌─────────────────────────────┐                 │
│                                      ┊ P5 · 2 d ago ┊   ○──◦┃│ ▤ Partner deck        P4    │                 │
│ ┌ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─┐       ┊ ⌞          ⌟ ┊ HELD AT 4 (LW) Lena W.     ▪ PUBLISHED│                 │
│   1 CONFIRMED PART          ⌄ ○─────▸┊              ┊   ╲    └─────────────────────────────┘                 │
│ └ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─┘       ┊      ╎       ┊    ╲   ┌─────────────────────────────┐                 │
│                                      ┊      ╎ COPY  ┊     ○─▸│ (DR)(TN)(BA) 3 owners · 4   │                 │
│                                      ┊   ┌──┴─────┐ ┊      ╲ └─────────────────────────────┘                 │
│                                      ┊   │2 copies│ ┊       ╲┌/////////////////////////////┐                 │
│                                      ┊   └────────┘ ┊        ○ 3 you cannot open           │                 │
│                                      ┊              ┊        └/////////////////////////////┘                 │
│ ┼                                    ┊              ┊                                               − 80% +  │
│ ▷  ╷P1    ╷P2    ╷P3    ╷P4    ┃P5        PUBLICATION 5 · 2 DAYS AGO · REACHED 12 OF 14 · 2 HELD             │ publication ruler
└──────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
 (XX) is a face drawn by PersonFace.  ○ open dot where a line leaves.  ▸ arrowhead where it lands.  ┃ a tick: a hold.
 ◦ a parked token.  ⌜ ⌟ crop-mark corners: this asset.  ├ 23 a dimension stub: reaches 23 more.  //// hatch.
```

#### Layout rules

1. **One asset in the centre. Always.** The view has no mode without a centre. There is no library graph.
2. **Columns, never a force layout.** Five lanes: −2, −1, this, +1, +2. Left is made of. Right is used in. Lines only run left to right.
3. **An asset is drawn once**, in the lane nearest to the centre. A second path to it is named in its hover card ("also through Regions"), not drawn as a crossing line.
4. **Group what is fine, show what is not.** This is the rule that kills the hairball and serves trust at the same time.
   - Left: parts that need review, are replaced, taken back, held or draft are drawn as single cards. The fine ones (Confirmed, Published) stay single up to five, then fold into one group "6 confirmed parts".
   - Right: uses are grouped **by owner** from the eighth use on. Your own assets are never folded and come first. A use that holds an older version is drawn on its own, outside its owner's group, so every tick is visible.
   - More than eight owner groups: the smallest fold into "5 owners · 9", drawn with a `FaceStack` and its count (FACT: sheet 9.1, "the stack ... a count").
5. **Two lanes out only where it matters.** Lane −1 and +1 are drawn. Lane ±2 is a **dimension stub** on a card: `├ 23` means "reaches 23 more". Exception: a path that leads to a part that is not fine is drawn through, as far as three lanes. A problem is never behind a count. That is what "one part that needs review is visible on everything downstream" means on screen.
6. **At most 40 cards.** Anything beyond is a group or a stub. "List" shows every row.
7. **Room, not density.** Lanes stand 120 px apart so a tick and its word fit on a line. Cards in a lane stand 12 px apart.
8. **Restricted assets are one hatched card per side**, with a number and nothing else (see section 3).

#### The drafting elements

- The canvas is the dotted grid (FACT: the utility `bg-dot-grid`, which like every `hairline-*` utility named below lives in `node_modules/@elabs-ai/components-tokens/dist/themes.css`; "the diagram canvas uses a paper-dot grid", `DESIGN.md`).
- Lanes have no boxes and no background. The centre lane is marked by **two dashed rails** running the height of the canvas (FACT: `hairline-rails`).
- Lane names hang from a **tick ruler** across the top (FACT: `hairline-ticks-x`; `SheetRuler` in `src/home/sheet-marks.tsx`), in mono capitals.
- A **registration cross** sits where the left rail meets the publication ruler (FACT: `RegistrationTarget` in `src/home/sheet-marks.tsx`). It is where a replay starts.
- **Crop-mark corners** in ink mark the centre card: "Selected. Four corners in ink and the name of the thing; never a coloured box" (FACT: sheet 1; `hairline-corners`).
- Between the bar and the canvas there is the bar's dashed rule, no solid divider.
- No card has a shadow (FACT: `DESIGN.md`, "Diagram nodes and inline panels never get one").

#### Tools in the bar while Lineage is open

Five controls, all bare icons except the view switch, which is words on a tray with a tick under the open one (FACT: sheet 3.2).

| Control | Tooltip | Key |
| --- | --- | --- |
| Map · List | (words, no tooltip) | Left, Right |
| ◫ | How far: 1 step · 2 steps · 3 steps | [ and ] |
| ◐ | Only what needs attention | A |
| ▷ | Watch publication 5 travel | Space |
| ✕ | Close Lineage | Esc |

Zoom is at the bottom right of the canvas as on every canvas: Fit, minus, the number, plus; Mod+0 fits (FACT: contract 5.6). The legend opens from the command menu and is closed by default: the lines must be readable without it.

**The one accent.** While reading: none (FACT: contract 3.1, "at most one accent control, and none while reading"). If you own the centre asset and it says Needs review, the accent is **Confirm**, in the bar's next-step place. Nothing else in this view is ever filled with the pen.

#### Walking the lineage

Enter or a double-click on a card makes it the centre. The card glides to the middle, the old centre glides to its side, the rest re-flows. The address changes, so Back returns. This is the main way to go deeper; expanding lanes is the second.

#### States

See section 5.

#### Left out on purpose

- No whole-library view and no "show everything" switch.
- No side panel. A selected card shows four tools above it and the hover card that exists; everything else is in the command menu (FACT: contract rule 7, D77).
- No thick or coloured lines for volume (FACT: `DESIGN.md`, "Don't draw thick or colored flow lines by default"). Volume is a number.
- No drag to rearrange. Lineage is a picture of facts, not a drawing.
- No kind filter and no owner filter as controls. Click an owner group to see only that owner; Esc clears it.
- No thumbnails on cards other than the centre. The hover card draws the asset (question Q9).

---

### 2c. Watch a change travel

**Purpose.** Answer "has my change arrived?" by showing it arrive. This is the moment to demo.

**When it plays.**

| Trigger | What happens |
| --- | --- |
| You publish | The publish check closes into a toast: "Published Price table to 12 of 14 assets. 2 are held. **Take back**" (FACT: sheet 8.4 wording pattern). The lineage mark in the bar runs once. If Lineage is open, the map plays |
| ▷ or Space in Lineage | The latest publication of the centre asset plays again |
| A tick on the publication ruler | The map shows the state after that publication, at once, without motion. ▷ then plays that one |
| A row in the record of changes ("publication 5 · reached 12 of 14 · 2 held") | Opens Lineage at that publication |
| Someone else publishes a part while you look | The token travels live, once, from that part. (FACT: the server has an event stream, `server/managed/event-stream.mjs`; whether it can carry this is for the backend pass) |

**What it looks like.**

1. The centre card's version turns from P4 to P5 the way a stamp turns: the old word leaves upward, the new one arrives from below.
2. One token leaves the open dot of each line on the right, 60 ms apart from top to bottom (FACT: the same stagger as the publish check, sheet 9.5).
3. A token that reaches a card **lands**: one small overshoot, then the card's version turns and a tick line flashes under it for one beat. A token that reaches an owner group makes its count run: "0 of 6" to "6 of 6".
4. A token that reaches a hold **stops at the tick**. It turns hollow and stays. The line beyond the tick stays empty.
5. The ruler's summary writes itself: `PUBLICATION 5 · REACHED 12 OF 14 · 2 HELD`.
6. Cards reached through a group or a stub (lane +2) are counted, not animated one by one.

**At rest afterwards.** Nothing moves (FACT: sheet 2, "Motion that lasts means something is happening"). What remains:

- every version reads the new number;
- **a hollow token parked at each tick**, with the stamp `HELD AT 4` beside it. This is the standing sign for "a newer version waits here", on the map, on the lineage mark, and on the source line;
- the summary on the ruler.

**Letting go of a hold** releases the parked token: it travels the last stretch and lands. Holding draws the tick across the line with one stamp-like press and pulls the token back to it. Both are the same object in two places, which is what makes "hold" understandable without a word of help.

**Honesty rule.** The travel is a replay of the record, not a progress bar. Inside Atlas a followed change is there at once. So the whole play lasts at most 2.4 s, whatever the size, and the numbers it ends on are the record's numbers. It never pretends to wait.

**Controls, all on one line: the publication ruler.** A tick ruler along the bottom edge with one long tick per publication of the centre asset, the current one in ink with the pen's tick under it. ▷ at its left. No speed control, no loop, no scrubbing handle in version one: click a tick, press play.

```
 ▷   ╷ P1     ╷ P2     ╷ P3     ╷ P4     ┃ P5          PUBLICATION 5 · 2 DAYS AGO · REACHED 12 OF 14 · 2 HELD
                                          ‾
```

With more than twelve publications the ruler shows the last twelve and a stub `├ 31` at its left.

**Other facts travel the same way**, with the same token and no new motion: a confirmation (the amber leaves each line it touched), a replacement, a taking back. One grammar: what changes at a source goes out along its lines.

**Parts reused.** `FlowEdgeTokens` (FACT: tokens at `progress` 0 to 1, "the parent owns progress"), the stamp's turn, the toast with the way back, the diagram flow's existing `pulse` (FACT: `src/particles/profiles.ts`: a flow's motion is `none`, `pulse` or `continuous`).

**Left out on purpose.** No confetti, no glow, no trail, no sound. No per-card "updated" badge afterwards: the version number is the state, said once.

---

### 2d. Publishing: "this reaches..."

**Purpose.** Before a change leaves, show who gets it.

**When it appears.** In the publish check, the part that is already specified for every publication (FACT: contract 9.5 and sheet 9.5: "what changed, who sees it, what is not ready, and the way back. A warning never blocks; only a broken reference does"; its buttons read Cancel and Publish). Lineage adds **lines to that check**, not a dialog.

```
┌───────────────────────────────────────────────────────────────────────┐
│ Publish Price table                                  PUBLICATION 5    │
│ ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌ │
│ ✓  2 rows changed, 1 column added                                     │
│    SEE WHAT CHANGED                                                   │
│ ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌ │
│ ●─▸ Reaches 14 assets of 6 owners          (MK)(You)(LW)(DR)(TN)+1  ⌄ │
│    12 FOLLOW · 2 HELD AT AN EARLIER PUBLICATION                       │
│                                                                       │
│      ●──────▸ ▪▪▪▪▪▪   (MK) Milan Keeper        6                     │
│       ╲─────▸ ▪▪       (You)                    2                     │
│        ╲───◦┃ ▪        (LW) Lena Wirth          1   HELD AT 4         │
│         ╲───▸ ▪▪▪◦     3 owners                 4   1 HELD AT 3       │
│          ╲──▸ ///      3 you cannot open                              │
│ ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌ │
│ ⚠  1 part needs review                                          Ask   │
│    CURRENCY RATES · OWNER BEN ADLER · YOU CAN PUBLISH ANYWAY          │
│ ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌ │
│ ✓  Publishing confirms it is still true                               │
│    NEXT REVIEW BY 1 APRIL                                             │
│                                                                       │
│ You can take this back.                          Cancel   [ Publish ] │
└───────────────────────────────────────────────────────────────────────┘
```

- The reach line is closed by default: one sentence, one row of faces. The chevron opens the fan.
- The fan is the right half of the Lineage map at its smallest level (dots), drawn by the same component, one row per owner, your own assets first. A row opens that asset. It is not a second design: it is Lineage, cropped.
- On **Publish** the dialog folds into the toast, and the fan's lines are the lines the tokens then run on. The picture you read before is the picture that moves after.
- Publish is the one accent. It is ready from the start; nothing here blocks (FACT: sheet 9.5, "the button is ready from the start").
- A part of this asset that needs review is a warning with one way out (Ask). It does not block.

**States.** No uses: the line reads "Nobody uses this yet" in muted ink, no fan, no warning tone. Counting stopped: "Reaches at least 50 assets". Could not count: "Reach could not be counted. Publishing still works." with Try again. Restricted: counted in the total and drawn as the hatched row.

**Parts reused.** The publish check (today: `src/managed/publish-folder-dialog.tsx`, `publish-to-public.tsx`, `publish-steps.tsx`, `tables/publish-table.tsx`, FACT: contract 9.5), `FaceStack`, the dimension mark, the wording of the design impact line, which already says "Publishing this changes N assets that follow the latest version; M are pinned and stay" (FACT: `src/design/draft-impact-line.mjs`).

**Left out on purpose.** No "I have read this" tick box. No list of all fourteen titles by default. No separate impact report page. The choice "correction or change of meaning" from the concept (C2) is not drawn here until the owner decides it (Q5).

---

### 2e. Trust marks: on embeds, in search, in pickers

One rule for all three: **fine is quiet, and a problem is said once, at the part.**

#### On an embed inside another asset: the source line

The source line is "one mono line on a dashed rule, always in the same place" under any block that shows something else (FACT: sheet 8.3, with three drawn states: live, "Held at 4", "a newer publication exists · see what changed"). Lineage adds the owner's face (the owner decided for pages that such blocks show "maintained by, updated on", FACT: D57) and the standing when it is not fine.

```
 ┌──────────────────────────────────────────────────────────────────────┐
 │  [ the embedded table, diagram, scene or chart ]                     │
 │╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌│
 │ ▦ PRICE TABLE · P5 · LIVE                                       (DR) │   fine
 │ ▦ PRICE TABLE · P4                           ◦ ▪ HELD AT 4      (DR) │   you hold it; P5 waits
 │ ▦ PRICE TABLE · P5 · CHANGED 2 DAYS AGO    SEE WHAT CHANGED     (DR) │   followed, not yet looked at
 │ ▦ CURRENCY RATES · P3                        ▪ NEEDS REVIEW     (BA) │   its owner has not confirmed
 │ ▦ PRICE LIST 2025 · P9                  ▪ REPLACED · USE PRICE TABLE │   a successor exists
 │ ▦ OLD TERMS                                       ▪ TAKEN BACK       │   readers see the block state "Source is gone"
 └──────────────────────────────────────────────────────────────────────┘
```

- In editing, the line is always there.
- In reading, a fine line shows only on hover or focus of the block. A line that carries Needs review, Replaced or Taken back is always shown. A reader must be able to see that a figure is not vouched for.
- Click or Enter on the line opens Lineage with that part selected.
- The asset's own stamp never changes because of a part. A deck with one part under review is still Published. The lineage mark in its bar carries "1 NEEDS REVIEW". One place per fact.

#### In search results

FACT: a hit row today draws a `StateDot` for draft or copy and the owner's face with `PersonFace` (`src/shell/search-modal/result-preview.tsx`), and the reference preview says "Used in N places" (`labels.ts:215`).

```
 ▦  Price table                      Public / Pricing      (DR)   USED IN 14     ▪ CONFIRMED
    ↳ 2 copies                                                                              
 ▦  Price table (copy)               Personal              (You)                 ▪ DRAFT · COPY
 ▦  Price list 2025                  Public / Archive      (BA)   USED IN 3      ▪ REPLACED
```

- The stamp takes the place of the state dot. One mark, not two.
- "USED IN 14" is a mono count in the row, not a badge. It is the evidence beside the mark.
- A copy is folded under its origin ("↳ 2 copies"), so the duplicate the live probe found (FACT: RS-53 note, P1) reads as one asset and its copies.
- The preview pane shows the lineage mark (`3 ├──●──┤ 14`) where it shows "Used in N places" today, and it opens Lineage.

#### In pickers and on create

FACT: the asset picker is specified as one dialog whose results show "where it lives and its version" and whose button reads Add (contract 10.1, sheet 10.1).

- Each row gains the stamp and the count, as in search. Results are ordered by standing and use before recency (that is the ranking work of the concept, B1).
- A Replaced row offers its successor in place: the row's second line reads "REPLACED BY PRICE TABLE" and Enter adds the successor.
- A Needs review asset can be added. Its stamp travels with it onto the source line.
- The server's "similar exists" answer (decision 4) is shown with exactly these rows, in the create dialog: the look-alike, its owner's face, `USED IN 14`, `▪ CONFIRMED`, and **Add** as the accent in place of Create. The reason to reuse is visible: fourteen others already do.

**Left out on purpose.** No trust score, no stars, no percentage, no coloured left border on cards. A standing is a word.

---

### 2f. The receiving side: a part of my asset changed

**Purpose.** The owner of a using asset sees what changed in their asset, judges it, and can hold.

**Where they hear of it.** Three existing places, no new one:

1. **Needs you** on Home and the inbox (FACT: `HOME_PAGE_LABELS.needsTitle` is "Needs you", `src/managed/home/page-model.ts`; the inbox already has `part-republished` and `part-withdrawn` rows, `src/managed/inbox.ts:159`). One row per changed part, not per asset: "Price table changed in 3 of your assets".
2. **The source line** under the block: "CHANGED 2 DAYS AGO · SEE WHAT CHANGED".
3. **The record of changes** of their asset, with the row the sheet already draws: "Price table was followed to publication 5 · Changed 2 blocks here · Hold at 4" (FACT: sheet 9.3, word for word).

All three open the same card.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ CHANGED IN Q1 PITCH · 2 DAYS AGO                                         ✕  │
│ (DR) Dana Reviewer published Price table, publication 5                     │
│      "Adds the Scale tier. Prices for 2027."                                │
│ ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌ │
│ BEFORE · P4                           NOW · P5                              │
│ ┌────────────────────────────────┐    ┌────────────────────────────────┐    │
│ │ the block as Q1 pitch showed it │    │ the block as Q1 pitch shows it │    │
│ └────────────────────────────────┘    └────────────────────────────────┘    │
│ SHOWN IN 2 PLACES HERE · SCENE 4 · SCENE 9                                  │
│ ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌ │
│ It already shows. You can hold publication 4 here.        Ask    Hold at 4  │
└─────────────────────────────────────────────────────────────────────────────┘
```

- Before and after are drawn **as my asset shows them**, not as the part's own page. That is the only comparison the receiving owner cares about. The comparison view exists (FACT: `CompareResult` from `src/managed/history-panel.tsx`, already used by `source-update.tsx`).
- The card has the anatomy of the request card (FACT: sheet 9.4: who, what exactly, who gains, the way back) because it is the same kind of moment, turned round: something already happened, and here is the way back.
- **No accent.** The change has arrived; the common next step is to do nothing. "Hold at 4" is a gray plate. Closing the card marks the change as seen and clears the Needs you row.
- After Hold: the stamp on the source line rolls to `HELD AT 4`, a toast says "Holding Price table at publication 4 in Q1 pitch. **Undo**", and the tick appears on the line in Lineage with its parked token.
- A taken-back or replaced part uses the same card with one different action: "Replace with Price table" (a gray plate), or nothing to do.

**Left out on purpose.** No approval step ("accept the change"): the owner chose follow by default, and an accept button would turn "change once" into "change once, then many people click" (FACT: RS-53 concept, decision 1, option b, not chosen). No banner across the asset.

---

### 2g. Home and the library

Three small changes, no new section.

| Place | Today (FACT) | Change |
| --- | --- | --- |
| Home, **Needs you** | Rows for reviews, mentions, replies, takeovers, applications, template updates (RS-53 note, row 17) | Two new row kinds: "Price table changed in 3 of your assets" (opens the card of 2f) and "Confirm Price table is still true · due in 5 days" with **Confirm** as the row's action |
| Home, **Your published work** | "112 views in the last 30 days · 2 open comments · used in 3 assets" (`src/managed/home/published-slot.tsx`, `published-model.ts`) | "used in 3 assets" opens Lineage. Nothing added |
| Explorer and library rows | State badges | The standing stamp in place of the draft badge; a sort "Most used" |

No library-wide map. No "trending" shelf. A reuse figures page for administrators (the concept's D1) is numbers, not a graph, and is not part of this design.

---

## 3. Cards and lines at three sizes

### A card

The zoom decides the size. The card keeps its place; only what is written on it changes.

```
DETAILED  (zoom 85% and more)  232 × 64               COMPACT (45 to 85%)  168 × 32         DOT (under 45%, fans)
┌──────────────────────────────────────────┐          ┌───────────────────────────┐
│ ▦  Currency rates                   P3   │          │ ▦ Currency rates   (BA) ◧ │         ◧
│ (BA) Ben Adler           ▪ NEEDS REVIEW  │          └───────────────────────────┘
└──────────────────────────────────────────┘
```

| Place | Detailed | Compact | Dot |
| --- | --- | --- | --- |
| Kind | 16 px line icon, top left. The kind's word is in the accessible name, not on the card | The icon | None |
| Title | 14 px semibold, one line, cut with an ellipsis, whole in the hover card | 13 px, one line | None |
| Version | Mono `P3`, top right: the publication the asset is at | None | None |
| **Face** | `PersonFace` 20 px with the owner's name in 13 px muted beside it. The face is decoration here, the name is text | `PersonFace` 16 px standing alone, so it carries the name for assistive technology (FACT: `src/managed/person-face.tsx`, "One that stands alone says so (`standalone`) and carries the name") | Dots stand in a row that begins with the owner's face |
| Made by an assistant | A spark badge on the corner of the owner's face: the existing kind "assistant with its person" (FACT: sheet 9.1). The owner stays the face: the person stands behind it, the assistant made it | The same badge | None |
| **Standing, once** | The stamp, bottom right: a square dot and mono capitals on a light plate, no border (FACT: contract 8.1, D83) | The stamp's square alone, in a shape per standing (below) | The same shape, 10 px |
| Reaches further | A dimension stub outside the card: `├ 23` | The stub | None |
| Selected | Four crop-mark corners and the focus ring by keyboard. Never a coloured box | The same | The row is selected, not the dot |

Hierarchy: the title is the only semibold text. Everything else is 13 px muted or 11 px mono. Two sizes of type and one mono on a card, no more.

**The centre card** is larger (264 × 136): a small drawing of the asset, its title, the owner's face at 24 px with the name, and "P5 · 2 days ago". It carries **no stamp**: the bar above has it, and a state is said once.

**Standing shapes**, so that the compact and dot sizes never rely on colour:

| Standing | Shape | Token role | Stamp word |
| --- | --- | --- | --- |
| Draft | Hollow square | Ink | DRAFT |
| Published | Filled square | The pen | PUBLISHED |
| Confirmed | Filled square with a notch cut by a tick | The pen | CONFIRMED |
| Needs review | Half filled square | Warning | NEEDS REVIEW |
| Replaced | Square with a chevron through it | Muted | REPLACED |
| Taken back | Square struck through | Muted | TAKEN BACK |

The sixth standing is called Withdrawn in the concept. The approved vocabulary says "Take back ... never Withdraw", and the stamp "Taken back" already exists (FACT: sheet 1 and sheet 8.1). I use **Taken back** (Q4).

**An owner group** (collapsed): `(MK) Milan Keeper · 6` on the first line, `6 of 6 follow` in mono on the second, a chevron to open. It has no stamp: a group has no standing. If any member is not fine, that member is drawn outside the group.

**A restricted asset is counted, never named.** One hatched card per side: "3 you cannot open". No title, no kind, no face, no owner, no standing, no version, and it is never split by owner, because a split would tell who. Hatch is the mark for "a thing you may not change" (FACT: sheet 1). The server already answers a number only, "never an ID, a title or a kind" (FACT: `server/managed/used-in-services.mjs`, `unreadableCount`), and the wording exists: "N more that you cannot open" (FACT: `used-in.ts`). A token travels to it and it is part of "12 of 14".

### A line

A line always runs from the part to the asset that uses it: left to right, the way a change goes. It is one thin gray line with a small open circle where it leaves and a small arrowhead where it lands, as every flow in Atlas (FACT: `DESIGN.md`, "edges are thin Flow Gray lines with an open dot at their start"; the story map, "kinds told by head and dash, green only for the selected one").

| Relation | Line | End | Word on it | Meaning |
| --- | --- | --- | --- | --- |
| **Follows** | Solid | Arrowhead | None. The default is silent | Shows the latest publication |
| **Held** | Solid up to a **tick** drawn across it just before the using asset. Empty beyond | The tick. A hollow token parks at it when a newer publication exists | Stamp `HELD AT 4` at the tick | The owner of the using asset chose an earlier publication |
| **Behind** | Solid, then dotted for its last third | Hollow arrowhead | `2 BEHIND` in amber mono | Shows an older publication and nobody chose that: an approved record, or a reference made before the one rule. Should become rare; see the note |
| **Copy of** | Dashed, vertical, from the original down to the copy | None | `COPY` at the original's end | A separate asset made from this one. If the original moved on, a hollow token parks on it, as at a hold |
| **Replaced by** | Solid, vertical, from the old asset down to the new | Double chevron | `REPLACED BY` | The owner named a successor |
| Selected | The same line in the pen colour | | | The only green line on the canvas |

Three channels, each with one job: the **stroke** says whether the change gets through (solid, dotted, dashed), the **end** says how it stops (arrowhead, tick, none), and a **word** appears only for an exception.

Note on "behind": with "follows by default, with a hold" there should be no accidental lag inside Atlas. I keep a style for it because diagrams pin their components today and never follow (FACT: RS-53 concept, L9), so the state exists until the reference rule is rebuilt. If the backend pass can make it vanish, delete the style.

Note on dashes: the flow library uses a dashed stroke for an edge that runs against the layout (FACT: `flow-weighted-edge`, `variant: "back"`). Lineage has no such edge, so dashed is free to mean "copy". The two never appear on one canvas.

---

## 4. Actions from the map, and their words

Every action is a named command in the command menu (Shift+F10) and reachable over MCP (FACT: contract rule 11). A selected card or line shows at most four of them as bare icons above it (FACT: D77). An action you may not take is not drawn.

| Action | Word | On | Who | Where it also lives | Note on the word |
| --- | --- | --- | --- | --- | --- |
| Go to the asset | **Open** | Card | Anyone who may read it | Everywhere | Existing |
| Make it the centre | **Lineage** (tooltip: "Show its lineage") | Card | Anyone who may read it | Enter, double-click | The feature's own name; no new verb |
| See what changed | **Compare** | Line, card | Anyone who may read both publications | The change card, the source line | Existing (FACT: Compare in `source-update.tsx`) |
| Keep an earlier publication | **Hold at 4** | A line into an asset you may edit | Editors of the using asset | The change card, the source line, the record row | New verb, but not a new word: the owner's decision D66 says "a hold", the stamp "Held at 4" and the record action "Hold at 4" are on the sheets (FACT: sheets 8.1 and 9.3). The fourteen words leave other verbs free (FACT: contract section 4) |
| End a hold | **Let go** | A held line | Editors of the using asset | The source line's stamp | From the sheet's own sentence: "Stays on publication 4 until let go" (FACT: sheet 8.1). Not "Release", which the vocabulary forbids for another meaning, and not "Unpin" |
| Say it is still true | **Confirm** | The centre card, a Needs you row | The owner of the asset | The bar's accent when it needs review; MCP | New verb from decision 3. One word. The toast: "Confirmed Price table. Next review by 1 April. **Take back**" (it reached others, so Take back, not Undo) |
| Ask about a part | **Ask** (tooltip: "Ask Ben Adler") | Card | Anyone who may comment | The publish check's warning, the change card | Opens a comment on the asset, assigned to its owner, with where you came from. Reuses comments and assigning (FACT: owner decisions of 31 December: assigning a comment is in). Not "Request", which is the request card's word |
| Name a successor | **Replace** (dialog title: "Replace Price list 2025 with...") | The centre card | The owner | The command menu | "Replace" is listed among the free verbs (FACT: contract section 4). It opens the one asset picker |
| Switch to the successor | **Replace** ("Replace with Price table") | A line from a replaced part, the source line | Editors of the using asset | The change card | The same word on both sides: the owner replaces it for everyone, a user replaces it here |
| Open a lane or a group | **Show more**, **Show less** | Stub, group | Anyone | Right arrow, Left arrow | Existing pair (FACT: `NEWEST_CHANGES_LABELS.more` and `.less` in `src/managed/newest-changes.tsx`) |
| Play | **Watch** (tooltip: "Watch publication 5 travel") | The ruler | Anyone | Space | |
| Leave | **Close** | The view | Anyone | Esc | Of the fourteen: it changed nothing |

The four shown above a selected card, in this order: Open, Lineage, Ask, and the one that fits the moment (Hold at 4, Let go, Confirm or Replace).

Ways back (FACT: contract rule 10, "what reaches others says so and can be taken back"):

| Act | Toast | Way back |
| --- | --- | --- |
| Hold | Holding Price table at publication 4 in Q1 pitch. | Undo |
| Let go | Q1 pitch follows Price table again. Now at publication 5. | Undo |
| Confirm | Confirmed Price table. Next review by 1 April. | Take back |
| Replace (owner) | Price list 2025 is replaced by Price table. 3 owners are told. | Take back |
| Publish | Published Price table to 12 of 14 assets. 2 are held. | Take back |

---

## 5. States

### Empty: it uses nothing and nothing uses it

This is the most common state on a real installation today (FACT: RS-53 note, P7: three sampled assets were used in none, one and one). It must sell reuse, not apologise.

```
│ MADE OF                          ┊  THIS          ┊                          USED IN            │
│                                  ┊                ┊                                             │
│   ┌ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ┐    ┊ ⌜            ⌝ ┊    ┌ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ┐             │
│     ＋ Add a part             ╌╌╌┊  Price table   ┊╌╌╌   ＋ Use it in...                        │
│   └ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ┘    ┊  (DR) Dana R.  ┊    └ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ╌ ┘             │
│                                  ┊ ⌞            ⌟ ┊                                             │
│                                                                                                 │
│                 Nothing is built on this yet.                                                   │
│                 Use it in another asset and it stays one source. Change it here once            │
│                 and every asset that uses it shows the change.                                  │
```

- The two dashed slots are the flow library's placeholder card (FACT: `flow-placeholder-node`, a real button, "a clickable affordance that grows the graph"). They are real actions, not decoration.
  - **Add a part** opens the asset picker and adds the chosen asset to this one (shown only to someone who may edit it).
  - **Use it in...** opens the picker over your own assets and adds this asset to the chosen one (shown when the asset is published; for a draft the slot reads "Publish it so others can build on it" and the bar's accent is Publish).
- One headline and two sentences, left aligned on the grid, under the rails. No illustration, no mascot, no "Get started".
- The ruler is there, with the publications the asset already has. An asset with history but no uses still shows a true picture.
- A reader who can do neither sees the centre card and the headline only, and no slots.
- When the first line is drawn (someone uses it), it draws from the centre outward and the slot on that side gives way to the card. The empty state turns into the map without a jump.

### Thin: one or two lines

- Cards stay at the detailed size and the view opens at 100%, not fitted to a tiny cluster. Rails, ruler and grid carry the sheet; two cards on a drafting sheet look intended, not broken.
- A side with nothing on it shows its one dashed slot, if the person can act, else nothing. Never an empty lane with a "none" label.
- The publication ruler is the second half of the picture: with one use, "PUBLICATION 5 · REACHED 1 OF 1" is still the answer to "has it arrived?".

### Huge fan-out

- By owner from the eighth use. More than eight owner groups: the rest fold into one group of owners with a `FaceStack`. Held uses and your own assets stay single.
- The header says the whole: `USED IN · 214 · 31 OWNERS`.
- List shows every row, paged as today (FACT: `USED_IN_PAGE_LIMIT = 50`, "Load more").
- A travel animates the groups, not 214 tokens.

### Loading

- The centre card is there at once; the asset is already on screen.
- Each side shows three skeleton cards in place, breathing at 1.2 s (FACT: sheet 8.2), then the real cards fade in over them in 120 ms without moving.
- The lineage mark in the bar shows its hairline without numbers until the counts are known.

### The count stopped (cap reached)

- FACT: the server stops a scan on a budget and says so (`USED_IN_LABELS.budgetStop`: "Atlas stopped looking before finding more items. Load more to continue."), and the design impact line says "at least" when a count is not complete.
- The header reads `USED IN · AT LEAST 200`. The last card of the lane is a stub: `├ Show more`. Never a number that looks exact.

### Timed out

- FACT: loaders give up after 8 seconds with "Could not load" and Retry (`LOADER_TIMEOUT_MS = 8000`, `used-in-panel.tsx`).
- The side that failed shows one hatched card: "Could not load what uses this. **Try again**". The other side stays.
- It must never read as empty. A search that timed out and said "no match" is one of the failures this topic started from (FACT: RS-53 note, P4).

### Restricted

- The hatched card with a number (section 3). If everything on a side is restricted: the card alone, "Used in 3 assets you cannot open".
- If the person may not read the centre asset, there is no Lineage: the usual "Content unavailable" (FACT: `EXPLORE_LABELS.restricted`).

### Offline

- The last map stays, drawn in muted ink, with the bar's own offline state (FACT: sheet 3.1, "Offline · 3 waiting"). No second offline notice.
- No tools show above a selected card. Watch replays what is known.

### Reading an older publication of the centre

- Clicking a tick on the ruler shows the map as it was. The header says `AS OF PUBLICATION 3` in the note colour, and the pen's tick sits under P3. Esc or a click on the newest tick returns.

---

## 6. Motion

Only the named presets: `--t-fast` 120 ms, `--t-base` 160 ms, `--t-slow` 200 ms, `--ease-standard`, and `--ease-land`, the one overshoot for what lands (FACT: contract section 5, D86; `src/index.css:1502`). Rules kept: leaving is faster than arriving; a part arrives from where it belongs; only position, size and opacity move; nothing loops (FACT: sheet 2).

| Moment | What moves | Preset | Reduced motion |
| --- | --- | --- | --- |
| Open Lineage | The content sheet shrinks to the centre card. Rails draw from the centre outward. Ruler ticks drop 90 ms later, as a tick line's do. Cards arrive from their side 14 ms apart | `--t-slow` for the sheet, `--t-base` for the rest, `--ease-standard` | The map is there at once |
| Close | The same, reversed and faster | `--t-fast` | At once |
| Select a card | Corners travel 8 px inward; the tools follow 40 ms later | `--t-base` (FACT: contract 5.3) | At once |
| Open a group or a lane | The group's frame grows from the group card; members arrive 14 ms apart; the lane re-flows once | `--t-base`; the re-flow `--t-slow` | At once |
| Make a card the centre | The card glides to the middle, the old centre to its side; nothing else moves until they have arrived | `--t-slow`, `--ease-standard` | The new map replaces the old |
| **A change travels** | A token runs along each line, 60 ms apart top to bottom. One line takes 480 ms. The whole play is capped at 2.4 s; on a large map the stagger shrinks to fit | The diagram flow's existing `pulse`, once, driven through `FlowEdgeTokens` (question Q6: it is longer than 200 ms and needs the owner's yes as a named motion, like the face's 480 ms ring) | No tokens. Versions, parked tokens and the summary appear at once |
| **Arrival** | The token lands with one overshoot. The card's version turns like a stamp: the old number leaves upward, the new arrives from below | `--ease-land` for the token, `--t-slow` for the number | The new number is there |
| A group is reached | Its count runs in steps: "3 of 6", "6 of 6" | `--t-fast` per step | The final count |
| **A hold stops it** | The token slows into the tick and turns hollow. No bounce | `--ease-standard`, no overshoot: it did not land | A hollow token at the tick |
| Hold (the act) | The tick is pressed across the line as a stamp is: 125% to full, one spring. The stamp `HELD AT 4` rolls in | `--ease-land`, `--t-slow` | At once |
| Let go | The tick lifts. The parked token fills, travels the last stretch and lands | `--t-fast`, then the travel | At once |
| Confirm | The stamp in the bar rolls from NEEDS REVIEW to CONFIRMED. On the map, the amber leaves each line it touched, in travel order | `--t-slow`; the travel preset | At once |
| The lineage mark after publishing | Its right half draws from the centre; its number runs | `--t-slow` | The final number |
| Source line | Draws from the left when the block first shows (FACT: sheet 8.3) | `--t-slow` | At once |

What does not move: nothing pulses while it waits. A parked token is still. A Needs review stamp does not blink. A line does not flow. The map at rest is a drawing.

Smart, with restraint: the three morphs (sheet to centre card, fan in the publish check to the map's right side, parked token to travelling token) each reuse one object in two places. That is what makes the feature feel like one thing.

Both motion switches apply: the system's reduced-motion setting and Atlas's own `data-motion-pref`, through the gated tokens (FACT: contract section 5). `FlowEdgeTokens` already jumps instead of gliding under reduced motion (FACT: its source).

---

## 7. Accessibility

Target: WCAG 2.2 AA for reading and acting.

### Keyboard

The map is one Tab stop, with arrow keys inside it, as the story map (FACT: `studio-map.tsx`, "The cards and edges are one Tab stop with arrow keys between them (`rovingOrder`)").

| Key | Does |
| --- | --- |
| L | Open Lineage from any asset |
| Tab | Bar tools, then the map, then the publication ruler, then zoom |
| Left, Right | Move along a line: towards Made of, towards Used in. A line is a stop between two cards, so a hold can be reached |
| Up, Down | Move within a lane |
| Home | Back to the centre card |
| Enter | On a card: make it the centre. On a group or a stub: open it. On a line: Compare |
| Space | Watch |
| Shift+F10 or Menu | All commands of the selection (FACT: contract section 6) |
| O | Open the asset |
| H | Hold, or Let go, on a selected line |
| [ and ] | Fewer steps, more steps |
| A | Only what needs attention |
| Mod+0 | Fit |
| Esc | Clear the selection, then clear "as of publication", then close Lineage. It backs out one layer at a time (FACT: contract section 6) |

No action needs a drag (2.5.7). Panning has arrow keys with the map focused and nothing selected. Every target is at least 24 by 24 px (2.5.8): the tick of a hold has a 24 px hit area, and dots are not targets, their row is.

### The non-visual equivalent: List

List is not a hidden fallback. It is the second view of the switch, it is the phone view, and it is what the Used in tab becomes.

```
 Price table · Lineage                                                   Map  List
 ──────────────────────────────────────────────────────────────────────────── ‾‾‾‾
 MADE OF · 3
 Asset             Kind     Owner              Standing         Shows     Follows
 Currency rates    Table    (BA) Ben Adler     ▪ NEEDS REVIEW   P3        Follows
 Regions           Table    (TN) Tara Nolan    ▪ CONFIRMED      P12       Follows
 Tier names        Table    (DR) Dana Reviewer ▪ CONFIRMED      P2        Held at 1 · P2 exists

 USED IN · 14 · 6 OWNERS                                    sorted: yours first, then by owner
 Asset             Kind     Owner              Standing         Shows     Follows       Through
 Q1 pitch          Story    (You)              ▪ PUBLISHED      P5        Follows
 Partner deck      Story    (LW) Lena Wirth    ▪ PUBLISHED      P4        Held at 4
 Pricing page      Page     (MK) Milan Keeper  ▪ PUBLISHED      P5        Follows       Price block
 ...
 3 more that you cannot open

 COPIES · 2          REPLACED BY · none
```

- Real tables with column headers and a caption. Rows are links. "Through" names the path for an asset two steps away, so the depth of the map is in the table too.
- The same actions, from the same command menu, on a row.
- The publication ruler becomes a select: "As of publication 5".

### Announcements

One polite live region, as the story map has (FACT: `studioActions.announce`). Tokens are hidden from assistive technology, as the library already does (FACT: `FlowEdgeTokens` is `aria-hidden`, "the consumer owns the text alternative").

| Moment | Said |
| --- | --- |
| Lineage opens | Lineage of Price table. Made of 3 parts, 1 needs review. Used in 14 assets of 6 owners, 2 held. |
| A card gets focus | Currency rates, table. Owner Ben Adler. Needs review. Part of Price table, follows, publication 3. |
| A line gets focus | Partner deck holds Price table at publication 4. Publication 5 exists. |
| Watch ends | Publication 5 reached 12 of 14 assets. 2 are held. |
| Hold | Holding Price table at publication 4 in Q1 pitch. |
| A group opens | Milan Keeper, 6 assets shown. |
| Timed out | What uses Price table could not be loaded. |

Each line carries an accessible name of its own, set on the edge object the way the library asks (FACT: `withWeightedEdgeAria`; React Flow's default is only "Edge from n1 to n2").

### Contrast and colour

- A standing is always a word or a shape. Colour never carries it alone (FACT: `DESIGN.md`, "The Words-With-Color Rule").
- Stamp text on its plate, and all mono capitals: at least 4.5 to 1. Lines, ticks and the open dot against the canvas: at least 3 to 1, checked in light and dark and in each theme. The hatch and the dotted grid are decoration.
- Held, behind and follows differ by stroke and end mark, so they read in grey.
- Focus is the 2 px ring; selection is the four corners. A card that is both shows both (FACT: `flow-node-card`, "Selection and focus are two signals").

### Phones

Read-only, as everywhere. A phone gets the lineage mark as `3 · 14`, the List view, the source lines, the change card with before and after stacked, and the summary "Publication 5 reached 12 of 14. 2 are held." No map, no Hold, no Confirm. (Question Q10 asks whether Confirm should be the one exception.)

---

## 8. Copy deck

### The mark in the bar

| Key | Text |
| --- | --- |
| Tooltip, rest | Made of 3 parts. Used in 14 assets of 6 owners. Lineage (L) |
| Tooltip, singular | Made of 1 part. Used in 1 asset. Lineage (L) |
| Tooltip, nothing | Nothing is built on this yet. Lineage (L) |
| On the mark, a part needs review | 1 NEEDS REVIEW |
| On the mark, you hold | 1 HELD |
| Tooltip, you hold | You hold Price table at publication 4. Publication 5 exists. |
| Tooltip, held by others | 2 of 14 are held at an earlier publication. |
| Count not complete | 50+ · tooltip: At least 50. Atlas stopped counting. |
| Could not count | Lineage could not be counted. Try again |

### The view

| Key | Text |
| --- | --- |
| Name, command, tooltip | Lineage |
| Lane, left | MADE OF · 3 |
| Lane, centre | THIS |
| Lane, right | USED IN · 14 · 6 OWNERS |
| Lane, right, one owner | USED IN · 4 · 1 OWNER |
| Group, fine parts | 6 confirmed parts |
| Group, an owner | Milan Keeper · 6 |
| Group, second line | 6 of 6 follow / 5 of 6 follow · 1 held |
| Group, several owners | 5 owners · 9 |
| Stub | ├ 23 · tooltip: Reaches 23 more. Show more |
| Restricted | 3 you cannot open / Used in 3 assets you cannot open |
| Copies | 2 copies |
| Line words | HELD AT 4 · 2 BEHIND · COPY · REPLACED BY |
| Tool: steps | How far: 2 steps |
| Tool: attention | Only what needs attention |
| Tool: watch | Watch publication 5 travel |
| Tool: close | Close Lineage |
| As of | AS OF PUBLICATION 3 |
| Ruler summary | PUBLICATION 5 · 2 DAYS AGO · REACHED 12 OF 14 · 2 HELD |
| Ruler summary, none | PUBLICATION 5 · 2 DAYS AGO · NOBODY USES IT YET |
| Legend title | What the lines mean |

### Standing (stamps and their one-line meaning, for the legend and tooltips)

| Stamp | Tooltip |
| --- | --- |
| DRAFT | Not published. Only people who can edit see it. |
| PUBLISHED | Published by Dana Reviewer on 3 December. Not confirmed since. |
| CONFIRMED | Dana Reviewer confirmed it is still true on 12 December. Next review by 12 March. |
| NEEDS REVIEW | Last confirmed on 2 September. Its owner, Ben Adler, has been asked. You can still use it. |
| REPLACED | Replaced by Price table on 1 December. |
| TAKEN BACK | Taken back by Dana Reviewer on 1 December. Readers no longer see it. |
| Made by an assistant | Made by an assistant for Dana Reviewer. Dana stands behind it. |

### Actions

Open · Lineage (Show its lineage) · Compare · Hold at 4 · Let go · Confirm · Ask (Ask Ben Adler) · Replace (Replace with Price table) · Show more · Show less · Watch · Close · Try again

### Empty and thin

| Key | Text |
| --- | --- |
| Headline | Nothing is built on this yet. |
| Body | Use it in another asset and it stays one source. Change it here once and every asset that uses it shows the change. |
| Slot, left | Add a part |
| Slot, right | Use it in... |
| Slot, right, draft | Publish it so others can build on it |
| Uses nothing, is used | Made from scratch. Used in 4 assets. |

### Problems

| Key | Text |
| --- | --- |
| Timed out, right | Could not load what uses this. Try again |
| Timed out, left | Could not load what this is made of. Try again |
| Stopped | Atlas stopped counting at 200. Show more |
| Offline | (the bar says Offline; nothing more) |

### Publish check

| Key | Text |
| --- | --- |
| Reach | Reaches 14 assets of 6 owners |
| Reach, second line | 12 FOLLOW · 2 HELD AT AN EARLIER PUBLICATION |
| Reach, none | Nobody uses this yet |
| Reach, not complete | Reaches at least 50 assets |
| Reach, failed | Reach could not be counted. Publishing still works. Try again |
| Part warning | 1 part needs review |
| Part warning, second line | CURRENCY RATES · OWNER BEN ADLER · YOU CAN PUBLISH ANYWAY |
| Confirming | Publishing confirms it is still true |
| Confirming, second line | NEXT REVIEW BY 1 APRIL |
| Footer | You can take this back. |
| Buttons | Cancel · Publish |

### Source line

▦ PRICE TABLE · P5 · LIVE · ▦ PRICE TABLE · P4 + HELD AT 4 · ▦ PRICE TABLE · P5 · CHANGED 2 DAYS AGO + SEE WHAT CHANGED · + NEEDS REVIEW · + REPLACED · USE PRICE TABLE · + TAKEN BACK

### Change card

| Key | Text |
| --- | --- |
| Eyebrow | CHANGED IN Q1 PITCH · 2 DAYS AGO |
| Who | Dana Reviewer published Price table, publication 5 |
| Columns | BEFORE · P4 / NOW · P5 |
| Where | SHOWN IN 2 PLACES HERE · SCENE 4 · SCENE 9 |
| Footer | It already shows. You can hold publication 4 here. |
| Buttons | Ask · Hold at 4 |
| Replaced variant | Price list 2025 was replaced by Price table. / Replace with Price table |
| Taken back variant | Old terms was taken back. Readers see nothing there. |

### Home, inbox, record, search

| Place | Text |
| --- | --- |
| Needs you, a part changed | Price table changed in 3 of your assets |
| Needs you, confirm | Confirm Price table is still true · due in 5 days |
| Needs you, overdue | Price table needs review · used in 14 assets |
| Record, you published | Dana Reviewer published Price table · publication 5 · reached 12 of 14 · 2 held · Take back |
| Record, a part followed | Price table was followed to publication 5 · changed 2 blocks here · Hold at 4 |
| Record, a hold | Milan Keeper holds Price table at publication 4 · Let go |
| Record, confirmed | Dana Reviewer confirmed it is still true · next review by 12 March |
| Search row | USED IN 14 · ↳ 2 copies |
| Picker, replaced | REPLACED BY PRICE TABLE |
| Create, similar exists | Price table already exists. 14 assets use it. / Add · Create anyway |

One count wording everywhere: "used in N assets". Today there are three (FACT: "Used in 1 place" in `labels.ts`, "used in 3 assets" in `published-model.ts`, "Documents that use this one" in `used-in.ts`).

---

## 9. What this replaces or removes

| Today (FACT, with its file) | After |
| --- | --- |
| The **Used in** tab of the Details panel, a list of titles (`used-in-panel.tsx`, `details-panel.tsx`) | Gone. The Details panel has one tab fewer. Lineage, List view |
| The **stale-pins notice** in the document bar, "1 embed changed since this revision pinned it", and the **Update pins** button (`stale-pins.ts`) | Gone. A state and a button leave the bar; the lineage mark takes the room |
| **"The original was updated"** with Compare and Reconcile, a pattern of its own on private copies (`source-update.tsx`) | The same Compare, reached from the "Copy of" line and its parked token. One pattern for "something newer exists" |
| The search hit's **state dot** (`result-preview.tsx`) | The stamp. One mark |
| **Three wordings** of the use count (`labels.ts`, `published-model.ts`, `used-in.ts`) | One |
| Separate lists of uses for a whiteboard part (`src/whiteboard/editor/part-uses-view.tsx`), a product (`src/managed/product/product-uses.ts`) and a story's shared sections | The same List, filtered to that part. To be confirmed by reading those three views |
| The design draft's **"See impact"** line (`draft-impact-line.mjs`, `design-draft-page.tsx`) | The reach line of the publish check, same wording, same fan |
| The inbox rows `part-republished` and `part-withdrawn` as bare lines (`inbox.ts`) | Rows that open the change card |
| "Pinned", "pin", "repin", "Latest version", "Published version" as words on screen | "Follows" and "Held at N" |
| "All uses" at the foot of the hover card (`used-in.ts`) | "Lineage" |

Added to the screen: one mark in the bar; lines in a dialog that is already planned; a face and a stamp on a source line that is already planned. Nothing else is new chrome.

---

## 10. Prototype brief

The owner judges hands-on and prefers a working prototype. The brief is for **one HTML file**, no build step, opened by double-click, that he can drive himself.

### Ground rules

- One file. SVG for lines and tokens, plain CSS and a small script. Fonts: Source Sans 3 and Source Code Pro, as the sheets.
- **Every colour is a custom property in one `:root` block.** A switch in the corner offers: neutral light, neutral dark, and one strongly different example theme. If any colour fails to change, the prototype fails.
- A second switch: reduce motion.
- The drafting marks are drawn as on sheet 1: tick ruler, dashed rails, crop corners, dotted grid, hatch, registration cross. The sheets' classes (`.m`, `.stamp`, `.c`, `.tk`, `.dot`, `.hatch`, `.fc`) are copied as they are.
- Faces are the Ink faces: initials on a wash, a ring in the person's hand, the assistant as a square with a spark.
- A header line says: "Prototype · example colours from the neutral theme", as every sheet does.
- Fully usable by keyboard.

### Data: one believable world

A product team and a presales team share assets. Dana Reviewer and Milan Keeper are the sheets' own people; the sheets give the others only as initials (TN, BA, LW), so their full names here are made up.

| Asset | Kind | Owner | Standing | Note |
| --- | --- | --- | --- | --- |
| **Price table** | Table | Dana Reviewer | Confirmed, publication 4, about to publish 5 | The centre of most scenes |
| Currency rates | Table | Ben Adler | Needs review | A part of Price table |
| Regions | Table | Tara Nolan | Confirmed | A part |
| Tier names | Table | Dana Reviewer | Confirmed | A part, made by an assistant for Dana |
| Q1 pitch | Story | You (Milan Keeper) | Published | Uses Price table in two scenes |
| Partner deck | Story | Lena Wirth | Published | Holds Price table at 4 |
| Pricing page, Offer template, Renewal deck, three more | Page, document, stories | Milan Keeper and three others | Published | Fill the fan to 14 |
| 3 restricted | | | | Counted only |
| Price table (copy) | Table | You | Draft | A copy, two publications behind |
| Price list 2025 | Table | Ben Adler | Replaced by Price table | For the picker scene |
| New launch scene | Scene | You | Draft | Uses nothing, used nowhere: the empty state |

### Scenes, in priority order

A plain strip of scene names sits outside the product frame. Each scene starts from a real screen, never from a blank canvas.

| # | Scene | The viewer does | Must show |
| --- | --- | --- | --- |
| 1 | **Publish and watch it arrive** | As Dana, presses Publish in the publish check | The reach line with six faces; the fan opens; Publish; the dialog folds into the toast; the map plays: tokens leave 60 ms apart, land, versions turn to P5, one token parks at Lena's tick, the group count runs to 6 of 6, the summary writes itself. Then: everything still. Space plays it again |
| 2 | **Can I trust this?** | As Milan, opens Q1 pitch and presses the lineage mark, which reads "1 NEEDS REVIEW" | The sheet shrinks into the centre card. Price table is on the left, Confirmed, with Dana's face. Behind it, drawn through, Currency rates, Needs review, with Ben's face. The fine parts are folded. Ask opens a comment to Ben |
| 3 | **A part of my asset changed** | As Milan, opens the Needs you row | The change card with before and after as Q1 pitch shows them. Hold at 4. The tick is pressed onto the line, the token pulls back and parks, the source line rolls to HELD AT 4, the toast offers Undo. Let go releases it |
| 4 | **The empty state** | Opens New launch scene's Lineage | Two dashed slots, the headline, the two sentences. "Use it in..." adds it to Q1 pitch: the first line draws itself and the slot gives way |
| 5 | **A huge fan-out** | Switches the data to 214 uses of 31 owners | At most 12 cards on the right, owner groups with faces, a group of owners, the restricted card, "AT LEAST 200". A group opens. List shows all rows |
| 6 | **Walk the lineage** | Double-clicks Currency rates | It glides to the centre; its own parts and uses arrive. Back returns |
| 7 | **List, and a phone** | Switches to List; narrows the window | The two tables, the same actions. Under 640 px: only the list and the summary line |
| 8 | **Search and pick** | Opens the picker and types "price" | The Confirmed original with USED IN 14 on top, its copy folded under it, the Replaced one offering its successor |
| 9 | **Confirm** | As Ben, opens Currency rates: the accent in the bar is Confirm | The stamp rolls to CONFIRMED; in Q1 pitch the "1 NEEDS REVIEW" on the mark is gone |
| 10 | **Problems** | A switch: loading, timed out on one side, offline | Skeletons in place; the hatched "Could not load" card on one side only; the muted map |

If time is short, scenes 1 to 4 are the prototype. Scene 1 alone is the pitch.

### Acceptance criteria

I would judge it by these, in this order.

1. **Ten seconds each.** A person who has never seen it answers, looking at scene 2 and scene 1 without the legend: which part should worry you and who owns it; how many assets a publication reached; which one did not get it and why. Under ten seconds each.
2. **One state, once.** On every scene, no fact is written twice on one screen. Checked by listing every stamp and every count per scene.
3. **One accent.** At most one filled control per screen, none while reading. Counted per scene.
4. **Bar discipline.** With Lineage open the bar holds five controls. The asset bar gains one mark and loses the stale-pins notice and Update pins.
5. **Theme proof.** Switching theme changes every colour. A search of the file finds no colour value outside `:root`.
6. **Motion budget.** Nothing but the travel lasts longer than 200 ms. The travel ends within 2.4 s at 14 and at 214 uses. Nothing moves at rest. Only position, size and opacity are animated. 60 frames a second with 40 cards on a laptop.
7. **Reduced motion.** With the switch on, no element moves, and the end state of every scene is the same as with motion.
8. **No hairball.** The 214 scene draws at most 40 cards and no crossing lines. Every held use and every part that is not fine is visible without opening anything.
9. **Keyboard.** Every action of section 4 is done without a pointer. Focus is always visible. The map is one Tab stop.
10. **The empty state acts.** Scene 4 offers a real next step that works in the prototype, and turns into the map without a jump.
11. **It looks like Atlas.** Held next to sheet 8 and sheet 9, it is the same hand: hairlines, ticks, corners, mono capitals, stamps without borders, no card shadows, no rounded white tiles, no numbered eyebrows, no arrows on buttons.
12. **Faces.** No person's name appears without their face. No face is drawn in any way other than the Ink face.

---

## 11. Open questions for the owner

Each is his to decide. My pick is marked.

### Q1. What is the feature called on screen?

| Option | For | Against |
| --- | --- | --- |
| **a. "Lineage", with the sides "Made of" and "Used in"** (my pick) | Your word. One word for the view, the key and the pitch. Plain words where people read the answer | A person outside data work meets a new word once |
| b. "Made of and used in" | Plain throughout | No short name for the view, the command or the story you tell |
| c. "Reach" | Strong for publishers | Says nothing about trust, the left side |

### Q2. Where does the lineage mark live?

| Option | For | Against |
| --- | --- | --- |
| **a. In the asset bar, beside the stamp, and the stale-pins notice and Update pins leave** (my pick) | On every asset, always in one place. The bar ends with fewer parts than today | One more mark in the bar on assets that never had stale pins |
| b. A thin line under the bar | More room for words | A new strip on every screen. You ruled against more rows |
| c. Only in the Details panel | Nothing new in the bar | Hidden behind a click. Not a first-class feature |

### Q3. How far does the map draw by default?

| Option | For | Against |
| --- | --- | --- |
| **a. One step each way, and always through to any part that is not fine** (my pick) | Calm. A problem is never hidden. Fits thin installations | A healthy deep chain needs a click to see |
| b. Two steps each way | Shows more of the structure at once | Hairball risk on real libraries; more to load |

### Q4. The sixth standing: "Withdrawn" or "Taken back"?

| Option | For | Against |
| --- | --- | --- |
| **a. "Taken back"** (my pick) | Matches the fourteen words ("never Withdraw") and the stamp that already exists | The concept paper and the MCP field would say one thing and the screen another, unless the paper follows |
| b. "Withdrawn" | Matches the concept paper | Breaks your own vocabulary ruling of today |

### Q5. Does a publisher say what kind of change it is?

| Option | For | Against |
| --- | --- | --- |
| a. Yes, in the publish check: "Correction" or "Changes the meaning". A change of meaning puts a row in Needs you for every using owner | Receivers know when to look. Makes "follows by default" safer | One more choice on every publication. People will pick "Correction" to avoid bothering others |
| **b. Not in version one. Every followed change shows on the source line and in the record; Needs you gets one row per changed part** (my pick) | Nothing to choose, nothing to misuse. Ship and learn | A big change and a typo look the same to a receiver until they open the card |

### Q6. May the travel be a named motion longer than 200 ms?

| Option | For | Against |
| --- | --- | --- |
| **a. Yes: "travel", 480 ms a line, at most 2.4 s in all, once, never looping; added to the contract beside the face's ring and the toast's line** (my pick) | It is the demo. It means something: a change is reaching people | A fourth exception to "short, damped motion" |
| b. No: everything within 200 ms | Strict | A token that crosses a lane in 200 ms is a flicker. The moment is lost |

And, on the same point: should a change made by someone else travel live while you look, or only when you press Watch? My pick: live, once, when the server can tell the page. It makes a shared screen in a meeting come alive. The backend pass must say whether the event stream carries it.

### Q7. Who sees the right side?

| Option | For | Against |
| --- | --- | --- |
| **a. Everyone who may read the asset sees both sides; what they cannot read is a number** (my pick) | Use is the evidence for trust: "14 others build on this". Matches today's Used in rule | A reader learns that something exists, as a count |
| b. Only owners and editors see Used in | Tighter | The strongest reason to reuse is hidden from the people who choose what to reuse |

### Q8. Do readers see a part's standing inside a published asset?

| Option | For | Against |
| --- | --- | --- |
| **a. Fine is shown on hover; Needs review, Replaced and Taken back are always shown on the source line** (my pick) | "Truth visible" holds for readers, not only authors | An owner's deck shows a warning its author did not cause |
| b. Authors only | Published assets look clean | A customer-facing figure nobody vouches for looks as good as a confirmed one. That is the problem Atlas says it solves |

### Q9. Do cards on the map carry a small drawing of the asset?

| Option | For | Against |
| --- | --- | --- |
| **a. Only the centre card; the others show theirs in the hover card** (my pick) | Calm, fast, forty cards stay readable | Two diagrams with similar names need a hover to tell apart |
| b. Every card at the detailed size | Recognition at a glance, as on the story map | Taller cards, fewer per lane, more to load, a busier sheet |

### Q10. Phones: is Confirm the one thing a phone may do?

| Option | For | Against |
| --- | --- | --- |
| **a. No. Phones read** (my pick) | One rule, no exception | An owner on the road cannot clear a Needs you row |
| b. Yes, Confirm only | Confirming is one tap and keeps assets current | The first hole in "phones are read-only" |

### Q11. What comes next?

| Option | For | Against |
| --- | --- | --- |
| **a. Build the prototype of section 10, scenes 1 to 4, and judge it before any contract** (my pick) | You judge with your hands. The risky parts (the travel, the hold, the empty state) are exactly what a text cannot prove | A day or two before the contract work starts |
| b. Write the contract from this paper | Faster to roadmap items | The design's main bets are untested on a screen |

---

## 12. Risks I see in my own design

- **The thin graph.** On today's installations most assets will show the empty state. If that state does not make someone add one reference, the feature reads as an empty room. Scene 4 is as important as scene 1.
- **Standing noise.** Fourteen stamps on one sheet can become wallpaper. The rule "group what is fine" is the answer; the prototype must prove it with real proportions, not a tidy example.
- **The travel is a replay.** If anyone reads it as live delivery status, it overclaims. The summary line and the 2.4 s cap keep it honest; the copy never says "delivering".
- **Data the screen needs and the server does not give yet.** A use today carries a title, a kind and two flags (FACT: `UsedInEntry`). Lineage needs the owner, the standing, the publication shown, follow or hold, totals, and groups by owner. That is the backend pass's subject; this design depends on it.
- **The flow library.** Three small additions are needed there (a tick end mark, a hollow token, a level of detail by zoom). They belong in the library, not in a bridge, or Atlas ends up with the second graph view the owner forbade.

---

# Citations

- `DESIGN.md`; `.claude/rules/ui-controls.md`; `.claude/CLAUDE.md`.
- `planning/Research/RS-52-atlas-sites/outputs/editor-parts/`: `01-language.html`, `02-motion.html`, `03-frame.html`, `08-state.html`, `09-people.html`, `10-find.html`.
- `planning/Research/RS-52-atlas-sites/outputs/2027-01-01-shared-editor-parts-contract-draft.md`; `2026-12-31-sites-decision-record.md` (D51, D53, D57, D66).
- `planning/Research/RS-17-collaboration-comments-history-reviews-views/outputs/prototype/people-ink.html` (text).
- `planning/Research/RS-53-governed-reuse-trust-reuse/outputs/2027-01-01-governed-reuse-concept.md`; `notes/2027-01-01-built-today-and-live-probe.md`.
- `src/shell/asset-bar.tsx`; `src/managed/used-in.ts`, `used-in-panel.tsx`, `used-in-card.tsx`, `details-panel.tsx`, `stale-pins.ts`, `source-update.tsx`, `newest-changes.tsx`, `inbox.ts`, `guards.ts` (`UsedInEntry`, `Lineage`), `person-face.tsx`; `src/managed/home/published-slot.tsx`, `published-model.ts`, `page-model.ts`; `src/managed/profile/design-draft-page.tsx`; `src/design/draft-impact-line.mjs`; `src/managed/publish-to-public.tsx` (header).
- `src/compat/flow/index.ts`; `node_modules/@elabs-ai/components-flow/src/` (`flow-edge-tokens`, `flow-node-card`, `flow-tone`, `flow-weighted-edge`, `flow-group-node`, `flow-placeholder-node`, `flow-layout`, folder list); `src/story-studio/studio-map.tsx` (header and hooks); `src/story-player/present/presenter-story-map.tsx`; `src/story-player/explore/route-map.tsx`, `route-map-model.ts` (head); `src/edges/data-flow-edge.tsx` (head); `src/particles/profiles.ts` (grep); `src/shell/search-modal/result-preview.tsx`, `labels.ts` (grep); `src/home/sheet-marks.tsx`; `src/index.css` (tokens).
- `server/managed/used-in-services.mjs` (header); `server/managed/migrations/027-reference-edges.sql` (comments).
- Repository head when read: `842c9619f`.
