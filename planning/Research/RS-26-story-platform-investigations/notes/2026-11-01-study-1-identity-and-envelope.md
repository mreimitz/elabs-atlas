---
type: "Research Note"
title: "RS-26 study 1: identity scheme and story envelope grammar"
description: "Prototype of three envelope placements (front matter, fenced block, trailing directive chunk) and three identity schemes (authored, content hash, authored or save-pass recorded) on the pilot deck, a branching story with two routes and a section linked twice; byte diffs for reorder, retitle, route rename and insert; the grammar draft and the decision sentence for DG-287."
tags: ["research", "RS-26", "spike", "evidence"]
timestamp: "2026-11-24T12:00:00Z"
status: "final"
---

# RS-26 study 1: identity scheme and story envelope grammar

**Question** (study plan, study 1): which identity scheme and source grammar keep story, scene,
section, section instance, route and beat identifiers stable across edits, reordering, linked
reuse and nesting, inside the governed Markdown envelope DG-221 shipped?

**Compared**: identity schemes (a) authored ids on every element, (b) content-derived ids,
(c) authored ids where the author names things and save-pass recorded ids elsewhere; and, as
DG-287's risk section asks, three placements of the envelope tested against the byte-exact save
rule: **front** (a `story:` map inside the existing YAML front matter), **fenced** (a ` ```story `
YAML block between the front matter and the first slide), **sidecar** (a trailing `--- {story}`
chunk of leaf directives in the DG-221 attribute grammar, `::route{…}`, `::connect{…}`).

## Set-up

- **Machine**: Apple M4 Max, 64 GB, macOS 26.7, Node v22.22.0; pure Node, no browser.
- **Code under test**: the shipped DG-221 parser and save pass
  (`parsePresentation`, `addPresentationIds`, `parseAttributes` from
  [presentation-source.mjs](../../../../server/managed/story-source.mjs)) plus a
  git-ignored prototype `.local/review/story/study-1/envelope.mjs` (parse, save pass, serializers for
  the three placements, a compile to scenes, beats, routes and runtime instance paths, and
  spike-only diagnostics for duplicate ids, dangling connections, route stops outside the story,
  default-route count, undeclared exits, unresolved links, nesting depth and cycles);
  `run.mjs` drives it and writes `results.json`.
- **Dataset**: the pilot deck pilot-ai-analysis.md (in the source repository)
  (15 slides) and four new fixtures, kept as files under
  [tests/fixtures/stories/](../../../../tests/fixtures/stories/branching-two-routes.md):
  `branching-two-routes.md` (2 slides, a diagram scene with 2 beats, a demo with fallback, an
  image detail, 3 connections, 2 routes, as authored before the save pass),
  `linked-section-library.md` (an owned section `se-gov` with exits), `linked-section-host.md`
  (the section linked twice, `in-first` and `in-recap`, plus a cycle instance) and
  `linked-section-cycle.md`.

## Results

**Placements, branching fixture** (first save writes the missing ids):

| Measure | front | fenced | sidecar |
| --- | --- | --- | --- |
| Slides the shipped DG-221 parser sees (2 authored) | 2 | 3 | 3 |
| First save: ids written / lines added / lines removed | 7 / 7 / 0 | 7 / 7 / 0 | 7 / 7 / 7 |
| Added lines are only `id:` lines | yes | yes | no (whole directive lines rewritten) |
| Second save | no change | no change | no change |
| Owner's YAML comment kept | yes | yes | n/a |
| Compile: scenes, beats, routes (default first) | 5, 2, 4 and 2 stops | same | same |
| Reorder (scene and route blocks moved) | 13+/13−, 0 ids written, 12/12 ids kept | same | 3+/3−, 12/12 kept |
| Retitle, route rename | one line each, 12/12 kept | same | same |
| Insert scene plus connection | 10 lines added, 2 ids written, 12/12 kept | same | 2 lines, 2 ids, 12/12 kept |
| Diagnostics after every edit | 0 | 0 | 0 |

Front is the only placement the shipped parser reads unchanged (the fenced block and the sidecar
chunk each appear to it as an extra slide), and its save pass adds only id lines. One caution:
re-serializing the front matter through the `yaml` library rewrites 4 lines of the branching
fixture, so the save pass must insert lines textually, never re-serialize; the prototype does
and its output re-parses to the same model.

**Slides-only pilot**: with no envelope every placement synthesizes one default route of 15
stops and writes nothing (0 ids, source unchanged). With the slide ids stripped, the shipped
save pass writes 15 ids, all on `--- {#s-…}` separator lines, and a second save adds none.

**Identity schemes**:

- (b) content hash: on the pilot one retitle changes 1 id and leaves 3 references to rewrite,
  and 2 of the 15 slides share a title key (1 duplicate), so a hash needs a position tiebreak
  that a reorder breaks. Rejected.
- (a) authored only: the branching story needs 12 ids; its author wrote 5; the insert edit needs
  2 more invented. MCP writes would have to invent them anyway. Rejected as a requirement, kept
  as an option: an authored id is always kept.
- (c) refined: every element carries an `id`; the author may write it; when absent the save pass
  writes it (one inserted line, random short suffix with a kind prefix, never a hash, never
  rewritten). Every edit above kept 12/12 ids.

**Linked section used twice** (host fixture, all placements): runtime identity is the instance
path plus the element id: `s-open`, `in-first/s-why`, `in-first/s-how`, `s-close`,
`in-recap/s-why`, `in-recap/s-how`, all unique. The cycle instance is reported as a cycle and
compiles to one entry. A route stop or a connection end must name an instance, so an instance
without an id in the source cannot be routed to: instance ids belong in the source, not only in
the compiled structure.

## Grammar draft (front placement)

```yaml
story:
  scenes:            # non-slide scenes; slide scenes are the DG-221 slides, id {#s-…}
    - id: sc-arch    # authored or written by the save pass
      type: diagram  # slide | diagram | illustration | document | image | demo | video
      title: "The architecture"
      ref: atlas:diagrams/ai-stack
      fallback: "The AI stack diagram"
      beats:         # diagram walkthrough beats; slide beats are the slide's reveal steps
        - id: bt-l0i
          label: Sources
          focus: [src-1, src-2]
  sections:
    - id: se-gov                 # owned section
      title: Governance
      scenes: [s-why, s-how]
      exits: [done, deep]
    - id: in-first               # linked instance of a published section
      link: lib#se-gov
      title: "Governance (first pass)"
      exits: { done: s-close }
  connections:
    - id: cn-hce
      from: s-cover
      to: sc-arch
      meaning: continue          # continue | explore | goto
      label: "Technical path"
  routes:
    - id: rt-2ad
      title: Technical
      default: true              # exactly one
      stops: [s-cover, sc-arch, sc-demo, s-end]
```

Id prefixes in the prototype: `sc-` scene, `bt-` beat, `se-` section, `in-` instance, `cn-`
connection, `rt-` route; slide scenes keep DG-221's `s-`. A slide beat has no id of its own: it
is addressed as the scene id plus the authored reveal step (`s-value` step 2). The diagram
walkthrough grammar (`story.steps` in a diagram) is unrelated and unchanged.

## Decision

DG-287 uses scheme (c), refined: scenes, sections, routes, connections, beats and section instances each carry an `id` in the source, written by the author or, when absent, by the save pass (one inserted line per element, never a content hash, never rewritten); slide scenes keep their DG-221 `{#id}` and slide beats are addressed as scene id plus the authored reveal step; the envelope is a `story:` map in the front matter; and runtime identity is the instance path plus that id — the keys the manifest, the return stack, deep links and comment anchors use.

**What would change it**: the DG-225 slide editor or the studio (DG-293) needing to rewrite the
front matter through a YAML serializer; then the fenced placement (same numbers, but one extra
chunk the slide parser must learn to skip) is the fallback.

**Not verified**: the byte-diff test exists only in the git-ignored prototype; DG-287 writes the
real one under `tests/` against its own save pass. Nesting deeper than one linked level and the
return stack are study 2's.

# Citations

- [Study plan, study 1](../outputs/2026-10-31-study-plan.md) — question, alternatives, bound.
- [DG-287 item](../../../Roadmap/completed/DG-287-story-kind-and-envelope/item.md) — scope 2–3 and the placement risk.
- [presentation-source.mjs](../../../../server/managed/story-source.mjs) — the DG-221 parser and save pass the prototype reuses.
- [Dialect v1](../../../../docs/dialect-v1.md) — "Stories": the diagram step-id save rule this mirrors.
- [Comment anchors](../../../../server/managed/comment-anchors.mjs), [document references](../../../../server/managed/document-references.mjs) — the consumers of the ids.
- Fixtures: [branching-two-routes.md](../../../../tests/fixtures/stories/branching-two-routes.md), [linked-section-library.md](../../../../tests/fixtures/stories/linked-section-library.md), [linked-section-host.md](../../../../tests/fixtures/stories/linked-section-host.md), [linked-section-cycle.md](../../../../tests/fixtures/stories/linked-section-cycle.md).
- Spike evidence outside the bundle: `.local/review/story/study-1/` (`envelope.mjs`, `run.mjs`, `results.json`).
