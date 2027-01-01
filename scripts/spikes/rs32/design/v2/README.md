# Story page, version 2: the storyboard (visual target)

Status: the target of DG-411 (story page), DG-412 (player) and DG-413 (flow component), since
2026-11-22. It replaces `../story-page-reading.html` and `../story-page-editing.html`. The plan
is `planning/Research/RS-32-stories-rework/outputs/2026-11-22-stories-ui-v2.md`.

## What is different from version 1

Version 1 was unrendered markup labelled "a reference for structure, not code to copy". This
version is a working page that was rendered and checked in Chrome at 1440x900, 1024x768 and
375x812, in light and dark. Its interactions were driven by a script with no console errors:
the Routes and Scenes tabs, route and scene filter, paging and arrow keys along a line, detour
toggle, edit mode, select, stop/optional/off, the per-route checklist of a scene, drag within a
route and onto another route.
The picture is the target. Build the page so that it looks like the picture.

## Files

- `story-page.html`: the page. Open it in a browser. No build, no network.
- `player.html`: reading and presenting, the second surface. Play on the story page opens it;
  `?mode=presenter`, `?at=4`, `?b=1`, `?r=exec`, `?theme=dark`. Keys: arrows, `S`, `Esc`, `1` to `9`
  for a detour.
- `flow-tab.html` and `target-13` to `target-17`: the Flow tab, agreed by the owner on 2026-11-24
  (see "Flow tab (agreed 2026-11-24)" below).
- `target-*.png`: what it must look like (01 to 12 the story page, 20 to 28 the player). Rendered with Inter standing in for the system font, so
  letter shapes differ slightly on macOS; sizes, spacing and composition do not.

States by URL (route:scene pairs): `?mode=edit`, `?mode=edit&sel=full:s4`, `?open=full:s4`,
`?find=work`, `?at=full:5`, `?y=560`, `?theme=dark`, `?hover=full:s2`, `?view=scenes`,
`?mode=edit&view=scenes&sel=:s5`. Keys: `E` toggles edit, Left and Right switch tabs.

## The idea

A story is a list of routes, and each route is one playable line of scenes. The scenes, at a size
you can read, are the page. Every route is a row: its Play, its name, who it is for, then its
line with a numbered station per scene. Rows sit one under the other and the page scrolls.
Detours are a counted toggle on a dashed branch under their scene. Routes are built from a pool
of scenes, so a second tab shows that pool: every scene once, in a grid grouped by section.
Edit mode is the same page with an inspector beside it.

## Owner rulings of 2026-11-22 (binding)

1. A route never wraps. One route is one row that scrolls sideways. A second row is a defect.
2. No route dropdown. All routes are shown one under the other.
3. Detours are collapsed by default and show their number ("2 detours"). The toggle opens them.
4. A tab control switches between the routes and a grouped grid of all scenes.

## Binding rules

Reading
1. Row header, left to right: Play (an icon on a square plate), route name, "Main" tag on the main route, "For <audience> ·
   n scenes · n detours", then at the right the range ("1–4 of 9") with earlier/later buttons and
   a "more" menu. There is no other Play on the page. Only the main route's Play carries the
   accent; `P` plays the main route.
2. Clicking a frame plays that route from that scene. Hover or focus shows "Play from here".
3. The strip bleeds to the right page edge, so the next frame is cut there and shows there is
   more. On the left it shows only the 24px gap: the line is seen running on, but no slice of
   the previous scene or its text. Frames snap to the left margin.
4. Ways to move along a line, all required: trackpad or shift-wheel, the thin scrollbar, the
   earlier/later buttons (hidden when everything fits, disabled at the ends, one press moves by
   the whole frames in view), Left and Right arrow keys between frames, and Tab. A vertical wheel
   over a strip scrolls the page.
5. Re-rendering, selecting or toggling never moves a strip sideways or the page.
6. Detour toggle: 24 high, branch icon, count, chevron that turns; opens in 180 ms in place and
   pushes only its own row taller. Open state is per route and scene. Closed detours are not
   reachable by Tab.
7. Tabs "Routes n" and "Scenes n" sit under the header on one hairline; the active tab is
   semibold with a 2px underline. Scenes counts every scene: stops, detours and unused ones.
   The tab is kept in the address (`#scenes`).
8. The field at the right of the tab row filters the view in front: "Find a route" above five
   routes, "Find a scene" above eight scenes. It filters as you type, keeps focus, and offers
   "Show all" when nothing matches.
9. Scenes tab: one group per section in story order, each with its name and scene count; scenes
   outside a section under "Scenes"; scenes on no route last, under "Not on any route", dimmed.
   The grid wraps, because a pool is a set and not a line. Each card: frame, title, kind, and
   one line of use: "On 7 of 8 routes", "On all 8 routes", "On no route", or for a detour
   "Detour of <its scene>" with the branch icon. No station numbers and no line here.
   Clicking a card opens that scene on its own.
10. The Routes tab does not repeat unused scenes; they live on the Scenes tab only.
11. A raw template token such as `{{title}}` is never shown. Reading falls back to the document
   name; edit shows a prompt in placeholder style.

Editing
1. Entering edit keeps every line where it is. The title block gives its column to the
   inspector; frames keep their size (three and a bit in view instead of four and a bit).
2. A selection is a scene on a route. The inspector shows the story when nothing is selected
   (route list that jumps to a row, new route, default transition) and the scene when one is.
   Its first control is "Edit slide / diagram / demo / excerpt". It says how many routes use
   the scene, because a change to its content shows in all of them.
3. The page is the arrange surface: drag a frame along its line to move it, drag it onto
   another route to add it there, "+" on the line inserts after a scene, the dashed tile at
   the end of each row adds, and the dashed bar after the last row makes a new route. Route name
   and audience are edited in place. No separate "Arrange" or "Arrange in map" buttons.
   The flow view stays: the owner ruled on 2026-11-22 that it is the main place to build complex
   routes with detours and links. It becomes a third tab next to Routes and Scenes; its design is
   pending and is not part of this target yet.
4. Stop / Optional / Off is one segmented control for the selected route. Transition is one
   select, not a grid of tiles.
5. On the Scenes tab a selection is a scene without a route. The inspector then lists every
   route with a checkbox and the scene's position on it; ticking adds the scene to the end of
   that route, unticking removes it. A detour shows which scene it hangs from instead. Each
   section ends with an "Add scene" tile, and "New section" follows the last group.
6. In edit the one accent control is Done. Every Play is a gray plate, and the inspector's
   "Edit slide / diagram" is a gray plate with a label.

## Controls (owner ruling 2026-11-22, binding)

The page uses three kinds of control and nothing else. `ui-controls.rule.md` in this folder is
the same text as a rule file for the coding agent.

1. One accent control per screen: the most likely next step. Reading: Play on the main route.
   Editing: Done. Never two.
2. The default control is an icon without border or fill. Its name and shortcut are in the
   tooltip, not on the button.
3. A gray plate without border is used where a control needs more weight (Play on the other
   routes) or a label because the icon alone would be guessed wrong (Edit diagram).
4. No outline buttons, no dark buttons, no key hints inside buttons, no border inside a border.
   A badge has a fill, not a border.
5. A state is shown once. "Private draft" and "Saved" are the only status marks on this page.
6. Detours are a branch icon, a number and a chevron, with "2 detours" in the tooltip.

Counted in the target: reading has 1 accent control, 26 icon controls and 10 detour toggles;
none has a border and every icon has a tooltip.

## Navigation: two directions (owner ruling 2026-11-22, binding)

A story is laid out in two directions, and every view shows it the same way.

- Right and left run along the route: next press, previous press, builds first.
- Down enters a detour of the current scene; down again goes to its next detour; up comes back.
  Right inside a detour also returns to the scene it hangs from, so one clicker button is
  enough to get back on the route.
- A link (jump) leaves the line for another scene and does not return. It is drawn as a dotted
  arc over the line with its label, and offered as one extra icon when the current scene has one.
- The pad shows which directions exist here: Back, Up over Down, Next. A direction that does
  not exist is dimmed; Down sits on a gray plate when a detour is waiting, and its tooltip
  names the detour. Keys: arrows, `J` for a jump.
- Under the scene one line names the detours ("Detours from here"), each one click away.
- The flow is the map of the same thing: scenes on the line, detours hanging under their scene
  on a dashed branch, links as dotted arcs, the current place ringed. Click anything to go
  there. Reading: the flow icon or `M` opens it over the bottom of the scene. Presenting: it
  is always visible under the scene. On the story page the same picture is the route row with
  its detours opened.
- On the route line under the reader, a scene with detours carries one small dot per detour.

## The player: reading and presenting (binding)

One player, two views. Measured against the build of 2026-11-22 at 1440x900.

Reading
1. One bar above the scene and one line below. The bar is the document bar: back to the story,
   title, route and position, the one status badge; then Presenter view, Edit this scene, More as
   icons. No second bar, no "Current saved version" row, no draft banner.
2. The scene takes all the space left: 1266x712 here (the build gives it 1044x587).
3. Below: the flow icon, the route as numbered stations (visited filled, current accent, click
   to go), and the pad with Next as the one accent control. Its tooltip says what the next press shows ("Build 2 of 4",
   the next scene's title). On the last scene it becomes a check: back to the story.
4. What readers are told about a scene is one centred line under the scene, not a side panel.
5. Arrow keys always move the story, also when a diagram has the focus.

Presenting
1. No panels, no splitters, no cards: a top bar, the scene on the left (two thirds), one column
   on the right, separated by one hairline.
2. Top bar: title and route; elapsed time at 20px; then five icons of one size with tooltips:
   audience window (a dot marks that it is closed), waiting screen, find a scene, reader view,
   end. The audience state is shown there and nowhere else.
3. Under the scene: position and build in one line, and the pad. Under that the flow; the
   current scene starts second from the left.
4. Right column: "Next press" with the frame the next press will show, then the detours of this
   scene; below a hairline the notes at 18/28. No "previous scene" preview. An empty notes
   state is one muted line.
5. Nine controls besides the flow (the build has 12, seven of them bordered, in six bordered
   panels with three splitters).

## Flow tab (agreed 2026-11-24, binding)

Drawn for DG-413 (flow component navigator), whose milestone 6 asks the owner to agree a picture of
the Flow tab in edit before the canvas route editor and the third tab are built. The owner
agreed it on 2026-11-24; it is binding like the rest of this target.

- `flow-tab.html`: the story page with the third tab selected. Built from `story-page.html` (same
  shell, tokens, scene renderers and synthetic content), so only the Flow view is new. States by
  URL: `?mode=edit`, `?r=exec`, `?sel=s4`, `?sel=link:k1`, `?hover=s3`, `?z=0.7` (zoom),
  `?sx=200` (scroll), `?theme=dark`.
- `target-13-flow-read.png`: reading at 70 %. `target-14-flow-edit-none.png`: edit at 80 %, nothing
  selected, hovering scene 3.
  `target-15-flow-edit-scene-selected.png`: scene 4 selected at 100 %.
  `target-16-flow-edit-link-selected.png`: the link selected. `target-17-flow-edit-dark.png`.
  Rendered at 1440x900 with headless Chromium and its default sans font.

What it shows:

1. **Flow is the third tab** next to Routes and Scenes, on the same page and under the same
   header. Map, Arrange and Arrange in map go (DG-413, milestone 8).
2. **One route on a canvas**, drawn in the story page's own line grammar: numbered stations, a
   solid line, captions, optional stops as hollow stations, detours always open on a dashed branch
   under their scene. The canvas fills the page below the tab row, has a dotted ground, pans, and
   zooms (bare icons bottom right: zoom out, percentage, zoom in, fit the route).
3. **Links** are dotted bracket arcs above the line from one scene to another, with their label on
   the arc and an arrowhead at the target, as `target-21` shows them to readers.
4. **Which route** the canvas draws is a field where Routes has its Find field. Reading, the
   screen's one accent is Play for that route; editing, Done in the bar stays the accent and a bare
   "+" makes a new route.
5. **Building on the canvas** (DG-413, milestone 7): drag a scene along the line to move it; the
   "+" between two stations adds one there; the dashed tile at the end adds one at the end; a
   shelf under the canvas holds the scenes that are not on this route (drag one onto the line to
   add it, under a scene to make it a detour); drag from the handle on a scene's right edge to
   another scene to link them. Hover tools on a scene are the story page's (edit, more).
6. **The inspector** shows one of three things: the route (nothing selected: name, for whom, main
   route, transition), the selected scene (as `target-06`), or the selected link (kind
   Next / Detour / Link, label readers see, from, to, delete). The panel's list editor goes.

Owner answers of 2026-11-24 (binding):

- A link is made by dragging from the handle on a scene's right edge to another scene.
- The shelf of scenes not on this route stays.
- One route at a time, chosen with the route chooser.
- The title header stays above the tabs on Flow.
- The phone is not designed for Flow and stays out of scope.

## Measured values (desktop)

| Thing | Value |
| --- | --- |
| Page padding | 40 top, 56 sides, 56 bottom |
| Header | columns 1fr and 340, gap 72 |
| Title | 32/40, weight 600, -0.02em, balanced, at most 24ch |
| Promise | 16/24, muted, at most 62ch, 8 below the title |
| Title block | rows 36, label column 88, 13px, hairline between rows |
| Tab row | 24 below the header; tabs 40 high, 14/20, 24 apart, count 13 muted; filter 240 wide, 32 high |
| Scene grid | columns of at least 216, gaps 24 across and 28 down; five across at 1440; group name 16/20 |
| Route row | hairline above, 16 above and 16 below it; header 32 high |
| Row header | Play 32 square, accent on the main route and gray on the others; name 16/20 weight 600, starting 44 from the edge on every row; tag 12; meta 13 muted; pager icons 28 |
| Line | 14 below the row header; 4.2 frames in view above 1000 of width, 3.2 to 700, 2.2 to 440, 1.25 below |
| Frame | 16:9, 4px corners, 1px hairline, no shadow; 282 wide at 1440; gap 24 |
| Line and station | line 2px, station 20px circle with 11px/600 number, 10 below the frame |
| Caption | title 14/20 weight 600, kind 12/16 muted, both indented 28 |
| Detour toggle | 8 below the caption, 24 high, icon, number 12px/600 and chevron, no border, dashed branch 1.5px |
| Open detour | small frame 36% of the cell (72 minimum), title 13/18, kind 12/16, 10 apart |
| Inspector | 320 wide, sections padded 16, fields 32 high, labels 12px |
| Type sizes on the page | 32, 20, 16, 14, 13, 12, and 11 for the number inside a station |
| Motion | 120 to 180 ms, state changes only; none with reduced motion |

Phone (720 and below): same rows; each line shows one frame and a quarter of the next and is
swiped; the paging buttons go; the route's audience line wraps under its name; the title block
becomes one line; the two tabs share the width; the scene grid has two columns.

## Acceptance is visual

1. Load a story with real content: nine scenes of mixed kinds, three detours, eight routes, one
   optional stop. A starter with unfilled tokens does not count.
2. Screenshot the built page at 1440x900 in each state of `target-01` to `target-09`, at
   375x812 for both tabs and at 1024x768.
3. Put each next to its `target-*.png`. Position, size, spacing, weight and state must match.
   A reviewer who was not the builder signs this off by looking, not by counting controls.

## Element dialog: the Fill colour (DG-610, 2027-01-01)

`target-29-element-fill.png` (source `.svg`): the last field of the element dialog's Appearance
tab, on brand, off brand and with a custom colour. Its colours are examples.

## Not designed here

Section boundaries on a route's line, moving scenes between sections, selecting several scenes,
edit mode on a phone, an empty story, a scene the reader may not
see, the "more" menu of a route, and resuming where a reader stopped. Each needs its own
picture before it is built. The Flow tab (the route designer) is designed below; the phone is not designed for it. Comparing two routes on one line is dropped on purpose; with all
routes under each other it is no longer needed.

## Data the page needs

Title, routes, stops, sections, scene titles and kinds come from the story manifest. The promise, each
route's audience, the owner and the last-saved date come from the story document; check that the
reading page receives them before building the title block and the row headers.
