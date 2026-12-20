# Story envelope — reference

A story is one Markdown source: the governed slides of DG-221 plus, in its front matter, a
`story:` map, the envelope, that adds full-stage scenes of other types, sections, connections and
named routes (DG-287; grammar and identity scheme settled by RS-26 study 1). This file is the
grammar contract. Code: `server/managed/story-envelope.mjs` (reads the envelope into the story
structure; types in `story-envelope.d.mts`), `server/managed/story-diagnostics.mjs` (the `story`
diagnostic stage) and `server/managed/story-ids.mjs` (the save-time id pass), all pure and
React-free. Fixtures: `tests/fixtures/stories/`, checked by
`scripts/tests/story-envelope.test.mjs`; every example below is one of those fixtures, byte for
byte (`scripts/tests/story-envelope-doc.test.mjs`).

**Not the diagram walkthrough.** A diagram's `story.steps` (`docs/dialect-v1.md`, "Stories") is
a walkthrough inside one diagram and is unchanged. The envelope is the `story:` map in the front
matter of a story source, a different file kind with a different grammar. Where both appear,
"diagram walkthrough" names the first and "story" the second. A diagram scene may show a diagram
whose walkthrough exists; the envelope does not read or change it.

Status: the kind is live. The slide compiler runs the story stage
(`compileStory`, `server/managed/story-compile.mjs`), so a save, a create and every other caller of
`compilePresentation` see these diagnostics in the compiler's own shape. A save from the hosted
editor runs the id pass (`saveCodec("story")`); a whole-text MCP `story` verb `write` does not, so an
element it writes without an id stays without one until a person's next save from the editor.

## 1. A minimal mixed story

Two slides, a diagram scene with two beats, a demo scene with its static fallback, one optional
detail that only an explore connection reaches, and two routes, the first the default:

<!-- prettier-ignore -->
```markdown
---
kind: customer-pitch
template: corporate
title: "A minimal mixed story"
customer: ""
story:
  scenes:
    - type: slide
      id: s-open
      explanation: "What the story is about and the two ways through it."
    - type: diagram
      id: sc-arch
      title: "The architecture"
      ref: ws/fixture-til-layers
      lens: technical
      explanation: "How the parts of the platform connect."
      fallback: "The architecture diagram as a picture"
      beats:
        - id: bt-src
          label: Sources
          focus: [src-1, src-2]
        - id: bt-eng
          label: Engine
          focus: [engine]
    - type: demo
      id: sc-demo
      title: "The live app"
      ref: https://example.invalid/app
      fallback: "A screenshot of the sales app"
    - type: image
      id: sc-detail
      title: "Detail: lineage"
      ref: ws/fixture-lineage-image
      alt: "Lineage from the source to the chart"
  connections:
    - id: cn-arch
      from: s-open
      to: sc-arch
      meaning: continue
      label: "The architecture"
    - id: cn-demo
      from: sc-arch
      to: sc-demo
      meaning: continue
      label: "See it live"
    - id: cn-detail
      from: sc-arch
      to: sc-detail
      meaning: explore
      label: "Lineage in detail"
      estimate: 3
    - id: cn-end
      from: sc-demo
      to: s-end
      meaning: continue
    - id: cn-short
      from: s-open
      to: s-end
      meaning: goto
      label: "Skip to the summary"
  routes:
    - id: rt-tech
      title: Technical
      audience: Architects
      default: true
      stops: [s-open, sc-arch, sc-demo, s-end]
    - id: rt-exec
      title: Executive
      audience: Executives
      stops: [s-open, s-end]
---

--- {#s-open layout=cover}
# A minimal mixed story
## Two routes through one source

--- {#s-end layout=end}
# Thank you
```

The body after the front matter is DG-221's slide grammar, untouched. A slide is a scene of type
`slide` whose id is its `{#s-…}`; the envelope lists only the other scenes, plus, optionally, an
entry for a slide that adds what a slide body cannot say (its reader explanation).

## 2. Placement

The envelope is the value of the key `story` in the front matter, the YAML between the first
line `---` and the next line `---`. It is a map with at most the keys `scenes`, `sections`,
`connections` and `routes`, each a list of maps in block or flow style, and `layout`. YAML
aliases are refused anywhere in the envelope (an alias would give two elements one id).

**Layout.** The optional `layout` key holds each card's position on the story studio's canvas
(DG-293, owner decision P14: positions live in the source and a drag rewrites them). It is a map
from a scene, section or instance id to a position `{x, y}`, two numbers in map units (negative
and fractional values allowed), for example `sc-arch: {x: 240, y: 0}`. It is layout, never
topology: navigation, routes and connections never read it, and no key of the envelope derives a
route or a connection from a position. A missing or empty `layout` is valid, and an id without a
position is placed by the studio. A position that is not a map of the numbers `x` and `y` is
`L-001`; a position for an id the story does not have is the warning L-412. The compiled story
carries `layout`, the valid positions of the ids it has. The studio writes one entry per line in
the one-line form above and appends the key at the end of the envelope when it is missing.

## 3. Identity

- Every scene, beat, section, section instance, connection and route has an `id`. The author may
  write it; when it is missing, saving writes it (section 9). An id is never derived from content,
  never rewritten, and survives any reorder, rename or retitle.
- An id is a lower-case letter followed by up to 63 lower-case letters, digits and hyphens
  (`^[a-z][a-z0-9-]{0,63}$`). All ids of a story share one namespace with its slide ids. An id
  never contains `/`, which separates the parts of a runtime address and a deep link (L-401).
- Generated ids take a prefix by kind: `sc-` scene, `bt-` beat, `se-` section, `in-` section
  instance, `cn-` connection, `rt-` route; slide scenes keep DG-221's `s-`. An authored id may use
  any prefix.
- A slide's beats are the beats after its opening, counted as the renderer counts them. Step 0 is
  the slide as it opens, with every build hidden; step n is reached after n Continues (RS-18
  template contract §7.6). A build `reveal="n-"` is visible from beat n and a gap such as
  `only="1,3"` plays an empty beat 2, so a slide has one beat more than the highest beat a build,
  a fragment or a stepping story step names (the compiler's `beats`, DG-223a). They have no id of
  their own and are addressed as the scene id plus the beat (`s-value` beat 2, its last).
- Runtime identity is the instance path plus the id: a scene reached through the section instance
  `in-first` is `in-first/s-why`. The manifest, the return stack, deep links and comment anchors
  key on it. Shared sections are resolved by DG-288; before that every path is the bare id.

## 4. Scenes

Every scene takes these keys:

| Key           | Type | Meaning                                                                                                    |
| ------------- | ---- | ---------------------------------------------------------------------------------------------------------- |
| `id`          | id   | The scene's identity (section 3).                                                                          |
| `type`        | enum | `slide`, `diagram`, `illustration`, `chart`, `whiteboard`, `document-excerpt`, `image`, `demo` or `video`. |
| `title`       | text | The scene's title.                                                                                         |
| `transition`  | name | The transition into the scene, a name of the design's list (L-007 otherwise).                              |
| `duration`    | int  | Seconds the scene shows when the story plays by itself, 1 to 300 (L-414 otherwise).                        |
| `explanation` | text | The reader explanation, shown beside the scene when it is read.                                            |
| `notes`       | text | Presenter notes.                                                                                           |
| `fallback`    | text | The static fallback: what the audience sees when the scene cannot be shown.                                |

The entry state of each type, the keys it takes besides those:

| Type               | Keys                                                                                  | Required                        |
| ------------------ | ------------------------------------------------------------------------------------- | ------------------------------- |
| `diagram`          | `ref`, `lens` (`technical` or `visual`), `beats`                                      | `ref`                           |
| `illustration`     | `ref`, `beats` (a beat may take `figure`, DG-475)                                     | `ref`                           |
| `chart`            | `ref` (a saved chart, `ws/<id>`)                                                      | `ref`                           |
| `whiteboard`       | `ref` (a saved whiteboard, `ws/<id>`)                                                 | `ref`                           |
| `document-excerpt` | `ref` (a document or `ws/<id>#section:<heading id>`)                                  | `ref`                           |
| `image`            | `ref`, `alt`                                                                          | `ref`                           |
| `demo`             | `ref` (an Atlas reference or a web address), `open` (`frame` or `tab`, DG-622)        | `ref`, and a `fallback` (L-409) |
| `video`            | `src`, `poster`, `start`, `end` (seconds, 0 or more), `caption` (a caption reference) | `src`                           |

A demo's **open** mode (DG-622) says how the player shows the page. `frame`, the default when
`open` is left out, shows it inside the story in a guarded frame after Start demo. `tab` never
frames it: the scene's card says the page opens in a new tab, and its main action, Open in a new
tab, opens the checked `https:` address there. Start demo and the site check are skipped, and the
Present audience has nothing to follow. It is the fix for a site that refuses to be framed: the
readiness report's Demo cannot be framed row with cause `refused` is not raised for a tab demo,
and the studio's Switch to a new tab sets `open: tab` (story operation `setSceneEntry` with
`open`; `open: frame` removes the key). An address the player will not open (not `https:`, a
private host) stays a problem either way. Any other value is the warning L-415 and is left out,
so the demo opens in a frame.

The `video` type is **provisional**: its keys are reserved and its source rule waits for RS-26
study 7; the compiled scene carries `provisional: true`. There is no `page` type (owner decision
S13); a type outside this list is L-410.

A scene entry of type `slide` takes only `id`, which must be the `{#id}` of a slide in the body
(L-402 otherwise), `type` and `explanation`; the slide's title, notes and body stay in the slide.

**Duration** (DG-371) sets how long a scene shows when the story plays by itself
(`#story/<id>&autoplay`, or `&autoplay=loop` to start again after the route's last stop). A slide
sets it in its header (`--- {#s-intro duration=20}`); the story's default is
`defaults.duration` in the front matter. The player takes the scene's own value, then the story
default, then 8 seconds, and shares it equally over the scene's presses (beats or builds), at
least one second each. A value that is not a whole number of seconds from 1 to 300 is the warning
L-414 and is left out of the manifest, so the default decides. Duration changes nothing in reading
or presenting.

**Beats** of a diagram or illustration scene are a list of maps with `id`, `label` and `focus`
(a list of element ids). A beat's `step` in the compiled structure is its position in the list.

**Figure beats** (DG-475). A beat of an illustration scene whose illustration is a figure model
(`atlas-figure/1`, [dialect v2 section 16](dialect-v2.md)) may also take `figure`, where the
scene's live figure stands at that beat. The story names the figure by reference: it never copies
the model, changes it or names a part the model does not declare.

| Key          | Type         | Meaning                                                                                                                     |
| ------------ | ------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `progress`   | number       | 0 to 1: the assembly (the model's `intro`), then the hero move. A finite number; `0.5` is written as a number, not as text. |
| `state`      | map          | `{ part, name }`: one part that has states (the hero, or a part of the hero family) in one of its declared states.          |
| `state.part` | part id      | A part id of the figure (`[A-Za-z][A-Za-z0-9_-]{0,63}`).                                                                    |
| `state.name` | name or null | A state the part declares, or `null` for its rest pose. `rest` itself is not a state name, and `name` is always written.    |

At least one of `progress` and `state` is written. A `state` without a `progress` is the settled
figure: the compiled beat, and the manifest, carry `progress: 1`. For example
`figure: { state: { part: lid, name: off } }` compiles to
`figure: { progress: 1, state: { part: lid, name: off } }`, and `figure: { progress: 0.4 }`
holds the figure part way through its assembly.

Two checks, at two places:

- The envelope reads the value's shape. `figure` on a beat of any other scene type, a value that
  is not a map, an unknown key, a `progress` that is not a number from 0 to 1, a `state` without
  `part` or `name`, or a part id or state name the figure model could never hold is an `L-001`
  error (section 10), so a save is refused; the compiled beat then names no figure.
- Only the resolver reads the illustration, so only it checks the part and the state against the
  figure model the scene shows (the revision the story pins, or its current publication). A beat
  figure whose part has no states, whose state the part does not declare, or whose illustration
  is not a figure model is left out of the manifest and is the references diagnostic `L-317`
  (error), naming the scene key and the beat. The story still plays; that beat leaves the figure
  where it is.

The manifest carries the figures on the scene as `beatFigures`, one entry per beat in the beats'
order (the index of `beatIds`), `null` for a beat that names none; it is sent only when at least
one beat's figure fits. Reading an illustration for its figure beats charges its text to the
story's source bytes once per revision, as a chart scene's steps do.

A **chart** scene (DG-558) takes no `beats`: its beats are the walkthrough steps of the chart it
names, in the chart's order, at the revision the scene shows. The scene opens on the first step and
shows each step's title and narration under the chart; a chart without steps stands there whole,
with one beat. The steps are edited in the chart, so a story never holds a second list that could
disagree with it. The story's PDF and the scene's thumbnail keep one sheet per chart scene, with
every step drawn on it.

A **whiteboard** scene (DG-539) takes no `beats` either: its beats are the walkthrough steps of the
board it names, in the board's order, at the revision the scene shows. The board's camera goes to
each step's place and the step's title and caption stand under the board; the story's own
controls and keys move through the steps, and a reader who pans or zooms can go back to the step.
A board without steps stands there whole, with one beat. Placed content is read as the reader, on
the approved route at its approved version. The story's PDF keeps one sheet per whiteboard scene:
the board's overview, with every placement as a placeholder, and its steps listed in words.

## 5. Sections

A section groups scenes. It is one of two forms:

- **Owned**: `id`, `title`, `scenes` (the ids of its member scenes, sections or instances, in
  order: the section's own continuation), `details` (member scenes reached only by explore, not
  part of that continuation) and `exits` (a list of exit names a host may map when it links the
  section).
- **Linked**, an instance of a published section: `id` (the instance id, distinct from the source
  section's id), an optional local `title` (without one, the instance shows its source's current
  title), `link` (`<source>#<id>`, the id of an owned section, a scene or a route of the
  source; see section 11), `exits` (a map from each exit name of
  the source to a scene id of this story, written in this story's coordinates) and `inputs` (a
  map of per-instance inputs). A mapped exit the source does not declare is L-407. The same
  source may be linked more than once, each time with its own instance id.

A section's interface is its id and its exit names. The exit named `done` is the section's
completion exit, the one taken when its continuation ends; `complete` is not a synonym. A linked
section is a reference in the front matter, not an embed directive in the slide body; resolving
it, and recording it among the source's references, is DG-288's. Until then the compiler checks a
shared section's exit map only when the caller can read the source section.

## 6. Connections

A connection is `id`, `from` and `to` (ids of scenes, sections or instances of this story),
`meaning`, `label`, an optional `estimate` (minutes, above 0) and an optional `transition` (the
transition played along it, a name of the design's list, L-007 otherwise; it wins over the scene
entered, RS-32 motion contract section 2). Instead of `to` a connection
may end in `exit: <name>`, an exit of an owned section that holds `from` among its scenes or
details (L-407 otherwise); the instance that links the section decides where that exit leads.
A connection takes `to` or `exit`, never both. Meanings:

| Meaning    | What it does                                                                                          |
| ---------- | ----------------------------------------------------------------------------------------------------- |
| `continue` | The next scene in the story's main line. At most one per scene (L-403); continues never loop (L-404). |
| `explore`  | A detour the audience may take and return from.                                                       |
| `goto`     | A jump that does not return.                                                                          |

## 7. Routes

A route is `id`, `title`, an optional `audience` and `stops`, the ids it visits in order (scenes,
sections or instances; anything else is L-406). Exactly one route has `default: true` (L-408).

A route may also list `optional`, the ids of the stops a presenter may skip (owner decision S21),
in the same list form as `stops`. Every stop not listed is essential; a route without `optional`
has only essential stops. Each optional id must be one of the route's stops (L-411). The compiled
route carries `optional` (empty when the key is missing). Removing a stop from a route also
removes it from `optional`, and the key goes when its list empties.

Renaming a route (`renameRoute`, DG-360) changes only its `title`; the id and stops keep their
bytes, and a slides-only story's implicit route is written out as the explicit default route with
that title. Deleting a route (`deleteRoute`, owner decision 2026-11-19, "Scenes stay") removes only
the route's entry: its scenes, connections and layout stay, and a scene no other route reaches is
the warning L-405. The default route cannot be deleted (`in-use`); make another route the default
first. Setting a route's audience (`setRouteAudience`, DG-361) changes only its `audience`; `null`
or an empty text removes the key, and a slides-only story's implicit route has none to set
(`implicit-route`).

**Description.** Beside the envelope, the front matter may hold a top-level `description` (DG-360,
owner decision 2026-11-19): one paragraph of plain text, without line breaks and at most 600
characters, shown under the title on the story's page. It is not part of the envelope and changes
no navigation. `setFrontmatter` sets it and refuses an empty value; `unset: ["description"]`
removes it. A story without one shows no description.

**Cover.** The front matter may also hold a top-level `cover` (DG-360): the id of one of the
story's scenes, shown as the picture on the story's page. Without it, or when the named scene is
gone or the reader cannot read it, the cover is the main route's first scene. `setFrontmatter`
refuses an id that is not a scene of the story (`unknown-id`); `unset: ["cover"]` returns to the
default. Like the description, it changes no navigation.

## 8. A source without an envelope

A source whose front matter has no `story` key is a slides-only story. Its scenes are its slides;
its one route, `rt-default`, made by the compiler and marked `implicit: true`, lists the visible
slides in source order and is the default; it has no sections and no connections, and its only
beats are the slides' own. A hidden slide (`hidden=true`) stays a scene, with
`hidden: true`, but is off that route, as presenting already treats it; it is reached later only
by explore or goto. A slides-only story reports no story diagnostics, so a hidden slide raises no
L-405 there; in an authored envelope L-405 applies to every scene. Nothing is written back to the
source for this. The pilot deck is such a story: 15 slides, 9 of them visible, so 9 stops.

When a structure edit in the studio or through the story operations needs an envelope (a
non-slide scene, a connection, a section, a second route, a layout position), it first writes
this route into the source as an explicit route `rt-default` with `default: true`. In every
envelope with routes, `rt-default` among them, `hidden` is retired (RS-32 motion contract
section 7): a hidden slide is off every route, even one that lists it, and raises the warning
L-413 instead of L-405; its fix takes the slide off the routes and removes the flag. A story
without an envelope keeps `hidden` without a diagnostic.

So that first envelope keeps the hidden slides as they were, reachable but off the main route,
without either warning (DG-462, owner decision): it removes `hidden=true` from each hidden
slide's header and writes one more route, `rt-backup` titled "Backup" and not the default,
listing those slides in source order; a hidden slide without an id first gets one from the
save-time id pass, seeded by the source, so the same source always gets the same id. A story
without hidden slides gets no such route. The operation is refused, and nothing is written, when
`rt-backup` is already an id of the story (`duplicate-id`; rename that id first). A header that
does not parse is edited as far as it parses: when the header repeats `hidden=true`, one token
stays and that slide still raises L-413; when a later token says `hidden=false`, that token
stays and the slide goes on the Backup route. Until the envelope exists, a new route, section, scene or connection may
not take `rt-default`, nor `rt-backup` while a slide is hidden (`duplicate-id`), since the first
envelope writes those ids. The compiled `route.stops` stays as
written, unfiltered (the story operations rewrite the source from it); every consumer that
plays, counts or navigates a route reads `effectiveStops(story)` (story-envelope.mjs), the
stops less the retired hidden slides.

<!-- prettier-ignore -->
```markdown
---
kind: customer-pitch
template: corporate
title: "Slides only"
customer: ""
---

--- {#s-first layout=cover}
# Slides only

--- {#s-second layout=title-content}
# The second slide

The story is these two slides, in this order.
```

## 9. Saving adds the missing ids

Saving a story gives every scene, beat, section, instance, connection and route without an `id`
one, as one new line `id: <prefix><3 base36 characters>` directly after the element's `title`
line, else its `label` line, else its last key, at the element's key indent and line ending (a
flow element gets `, id: …` inside its braces). Every other byte of the file stays as written; the
front matter is never re-serialized. An element that has an `id` key keeps it whatever its value.
Left without an id: a slide scene's entry, an element written with an anchor, and an element whose
new line would change the value before it (a keep-chomping block scalar `|+`, `>+`). Such an
element compiles with `id: null` and no diagnostic of its own; nothing can name it (a route stop, a
connection end, a deep link) and MCP `find` (verb `parts`) counts it in a note instead of listing it, so
its author writes the `id` by hand. A new id is
never one already in the text or in the ids of the saved version it replaces; it grows to at most
8 characters when a candidate is taken. Running the pass again adds nothing. The slide ids are the
slide pass's (DG-221) and are written in the same save.

## 10. Diagnostics: the `story` stage

The compiler reports the envelope's rules in a `story` stage beside `structure`, `brand`,
`references` and `measured`. A diagnostic is
`{ code, severity, stage, message, line, sceneId?, connectionId?, routeId?, sectionId?, repair }`:
`line` is the file line, the ids name the element (absent when unknown) and `repair` is the
hint. An `error` refuses a save as an `L-0xx` error does and leaves the editor text as it was.
The slide compiler (`compilePresentation`, stage 4 of its `STAGES`) runs this stage on every
compile and gives each diagnostic its own shape: `line` becomes `range` (`{ line, column: 1 }`), a
scene that is a slide becomes `slide`, any other element named becomes `element` (a scene, else the
section, connection or route), and `repair` is kept. A save or create stores a `warn` as a warning.

| Code  | Severity | Rule                                                                                                                                                                                                             |
| ----- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L-401 | error    | An id is malformed (a `/` included) or used twice (slide ids included).                                                                                                                                          |
| L-402 | error    | A connection end, a section member or detail, a section exit target, a slide scene entry or a slide's link (`link="#id"`, `[words](#id)`, reported by the slide compiler) names a scene the story does not have. |
| L-403 | error    | More than one `continue` leaves one scene.                                                                                                                                                                       |
| L-404 | error    | The `continue` connections form a cycle (reported once per cycle).                                                                                                                                               |
| L-405 | warn     | No route reaches a scene, through stops, section members, exits and connections (a slide whose `hidden` is retired raises L-413).                                                                                |
| L-406 | error    | A route stop is not a scene, section or instance of the story.                                                                                                                                                   |
| L-407 | error    | An exit its section does not declare: a shared section maps it (checked when the source can be read), or a connection ends in it.                                                                                |
| L-408 | error    | No route is the default, or more than one is.                                                                                                                                                                    |
| L-409 | error    | A demo scene has no static fallback.                                                                                                                                                                             |
| L-410 | error    | A scene's type is missing or not in the registry.                                                                                                                                                                |
| L-411 | error    | An id in a route's `optional` is not one of that route's stops.                                                                                                                                                  |
| L-412 | warn     | A `layout` position names an id that is not a scene, section or instance of the story.                                                                                                                           |
| L-413 | warn     | A slide has `hidden=true` in a story whose envelope has routes; it is off every route.                                                                                                                           |
| L-414 | warn     | A `duration` (a scene's, a slide header's or `defaults.duration`) is not a whole number of seconds from 1 to 300; it is left out.                                                                                |
| L-415 | warn     | A demo's `open` is not `frame` or `tab`; it is left out, so the demo opens in a frame.                                                                                                                           |

A malformed envelope (not a map, an unknown key, a missing or ill-typed value, an alias) is an
`L-001` error in the `structure` stage and, when the envelope as a whole cannot be read, the
compilation has no story structure. Front matter past a YAML resource bound (the bounds every YAML save
is held to; DG-441) is the same `L-001` error and is never parsed, so a story whose front matter
was stored before those bounds reads as one with no envelope, and a save of such front matter is
refused. One fixture per code lives in
`tests/fixtures/stories/lint/` with its expected diagnostics. For example, a demo without a
fallback:

<!-- prettier-ignore -->
```markdown
---
kind: customer-pitch
template: corporate
title: "L-409: a demo without a fallback"
customer: ""
story:
  scenes:
    - type: demo
      id: sc-demo
      title: "The live app"
      ref: https://example.invalid/app
  routes:
    - id: rt-main
      title: Main
      default: true
      stops: [s-a, sc-demo, s-b]
---

--- {#s-a}
# A

--- {#s-b}
# B
```

reports

<!-- prettier-ignore -->
```json
[
  {
    "code": "L-409",
    "severity": "error",
    "stage": "story",
    "message": "Scene sc-demo is a demo without a static fallback.",
    "line": 8,
    "sceneId": "sc-demo",
    "repair": "Add a fallback: what the audience sees when the demo cannot be shown."
  }
]
```

## 11. Reusable sections (DG-294)

An owned section becomes reusable when it declares an interface beside its `scenes`, `details`
and `exits`. Every key is optional and appears in the compiled section only when written, so a
section without them compiles as before:

- `purpose`: one line, what the section is for.
- `inputs`: a list of declarations, each `name` (a lower-case id), `type` (`text`, or `asset` for
  an asset reference `ws/…`), an optional `label` and `required` (`true` or `false`, default
  `false`). It compiles to `inputSchema`. On a shared section the same key is the map of values
  the instance sets, as `exits` is a list on an owned section and a map on a linked one.
- `estimate`: minutes, a number above 0. `audience`: one line.
- `provenance`: the `<source>#<section id>` a section was copied from (written by Make a copy; the
  copy no longer follows its source).
- `exitAliases`: a map from an exit name the section no longer declares to one of its current
  `exits` (`done: finished`), so a rename keeps the hosts that map the old name. An alias named
  like a live exit, or naming no current exit, is a shape error. A host's old name maps the
  current exit unless the host also maps that exit itself; a host's `done` stays its completion.

Make a copy turns the instance's `done` mapping into a `continue` connection from the copied
section, with a caller-supplied `completionId`.

A section a host links is an instance. Its runtime scenes are named by instance path and source
scene id (`in-plat/in-pgov/s-why`), so the same section used twice gives distinct ids. Instances
nest at most 3 levels. `compileStorySections(text, { self, loadStory })` in
`server/managed/story-compile.mjs` builds the instance tree when the caller can read a linked
story (`loadStory(ref)` returns its text or `null`), and `compilePresentation` runs it when its
resolver has `loadStory`. Its codes are a table of their own, beside the story stage's:

| Code  | Severity | Rule                                                                                                                  |
| ----- | -------- | --------------------------------------------------------------------------------------------------------------------- |
| L-501 | error    | An owned section's members are not one connected set; the island is named.                                            |
| L-502 | error    | An instance is incomplete: a required input is empty; the field is named.                                             |
| L-503 | error    | An instance sets an input its section does not declare, or a value of the wrong type.                                 |
| L-504 | warn     | An instance on a route or continuation maps `done` somewhere other than the next stop; Continue follows the sequence. |
| L-312 | error    | A shared section is already on its own link path (a cycle); the path is named.                                        |
| L-314 | error    | Instances nest deeper than 3 levels.                                                                                  |

The members of a continuation are joined in order; a detail must be reached by a connection (or,
for a nested instance, an exit) from the rest. Seven operations in
`src/spec/story-ops/section-ops.ts` edit this structure with the same contract as the other story
operations (span-scoped, idempotent, ids from the caller, previews without ids):
`createReusableSection`, `insertSectionInstance`, `mapSectionExit`, `setSectionInput`,
`makeSectionCopy`, `removeSection` and `replaceSection`. Their replay fixtures are
`tests/fixtures/stories/edits/section-operations.json`; the compiler's are in
`tests/fixtures/stories/sections/`.

`removeSection` and `replaceSection` are the recovery choices for an instance whose source was
withdrawn or cannot be read; the third choice, keeping it as unavailable, writes nothing. Remove
takes the instance block, its stops, its place in an owned section and its layout entry out, and
leads every connection and instance exit that pointed at it on to its `done` destination (a link
with no such destination, or one that would loop back to where it starts, is removed); an id the
story does not use, or of anything else, is refused (`unknown-section`).
Replace keeps the instance id, stops and links, writes the new `link`, removes any title the
instance held (or writes a given local title) so it shows the new source's, and removes the exit mappings and input values the new source's
interface does not declare (an input whose value no longer fits its type included); the result
lists them as `dropped: { exits: [{ name, to }], inputs: [{ name, value }] }` so the author can
map or fill them again. Neither leaves a title or anything else of the old source in the file.

### Scenes and routes of another story (DG-613)

A linked section's `link` may name one scene or one route of the source instead of an owned
section (owner decisions 2026-12-19: any scene or whole route of a story the reader may read is
inserted live, without its author sharing it first). Scene, section and route ids share one
namespace, so the id alone says which it is; an id that is none of them in the source (a linked
instance's own id included) makes no instance and the session shows `missing`.

- A **scene** link is an instance with that one scene as its continuation.
- A **route** link is an instance whose continuation is the route's effective stops, each owned
  section expanded into its members and its details kept as details; a linked instance among the
  stops is nested as usual.
- Either declares no inputs (setting one is L-503) and the single exit `done` (mapping another is
  L-316). Its title, without a local one, is the scene's or the route's.
- The source's connections between the scenes and instances the link covers come with it; one to
  a scene outside them, or through a source exit, does not.
- It follows the source's current publication the reader may read, checked on every session, and
  shows the same placeholders as a shared section (`restricted`, `withdrawn`, `missing`, `cycle`).

In the studio, Add stop's **Other story** finds a published story the person may read (by its
title, its owner, or a scene or route title) and lists its routes, the main one first, then its
scenes. The chosen one is previewed and inserted with **Insert stop** or **Insert route** as
one such link. Its map card reads "N stops · from <story>", and its Stop panel names the story
and opens it. A scene or a route offers no "Make a copy": that copies an owned section.

A save records the link as it records a shared section's (a `story` reference edge to the
source), so a republish of the source gives each consuming story one informational
`part-republished` inbox entry, as for a shared section, and its next session resolves the new
publication. Removing a linked scene or route is not refused at approval: unlike a shared
section's interface, nobody offered it for reuse, so the source's author is never blocked by
stories they cannot see (owner decision C). The consumer's instance then resolves as `missing`
and its Stop panel offers the shared section's recovery choices (Replace, Remove, Keep as
unavailable). "Used by" lists such instances under the scene's or the route's id.

An MCP client inserts the same link with the same operation the studio writes (tool contract
`5.25.0`): `find` verb `parts` with the source story's `documentId` gives each scene, slide and
route another story may show live its `link` (`ws/<story>#<id>`; a route that plays no scene of
the story has none, as Other story leaves it out), and `story` verb `write` takes
`insertSectionInstance` with that `link` and `source: {title, exits: ["done"]}`. The replay set
`tests/fixtures/stories/edits/section-operations.json` holds a scene and a route insertion that
the studio and verb `write` both reproduce byte for byte.

## 12. The stamp (DG-386)

Beside the envelope, the front matter may name a stamp: `stamp: Draft` (or `Confidential`, or
any other word). It is one line of text of at most 40 characters, and the default is none (owner
decision 2026-11-23): a story without the key draws nothing in that place. The compiler carries
the trimmed word onto every compiled slide (`stamp`) and the story's `meta`, so every place that
draws a slide (the editor, presenting, the print page and the PDF) shows it, for the head draft
and a publication alike. It is drawn in the design's stamp place, the fixed zone whose `text` is
`confidentiality` (`fixed` in the story design; the default design places it at the bottom left,
outside every content region, which `scripts/tests/story-stamp.test.mjs` measures); a design
without such a zone draws no stamp. A value that is not one line of text is L-001 and one over 40
characters L-004, both errors. Code: `server/managed/story-stamp.mjs`. A story PDF's export
record names the stamp (`docs/managed-platform-contract.md`, "PDF").
