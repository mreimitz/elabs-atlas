# Structured diagram workflow

## New diagram: ask, illustrate, then choose

Before writing, establish the subject, audience and purpose, and whether the result is a
standalone diagram or a reusable component. Skip information already given. Ask one or two
focused questions at a time, explaining why the answer matters.

If the user has not specified the kind:

1. Discover supported kinds: local `diagram_kinds`; hosted `guide` (verb `start` lists the kinds).
2. Suggest two or three viable kinds for the use case, with a reason each and one recommendation.
   Offer only one if the others genuinely do not fit. Ask a question that distinguishes the
   options, such as whether the reader needs system boundaries, call order, or business decisions.
3. Show a **simple visual sketch for each suggested kind in the conversation**, using the same
   subject. Read [the sketch examples](sketches.md). Plain-text boxes and arrows are
   sufficient; rendered Mermaid is optional. YAML and a list of names are not visual sketches.
   Label them as illustrations, not exact Atlas previews. Do not create workspace files for them.
4. Ask the user to choose and wait, unless they explicitly delegate the choice. Respect a kind
   already specified; only clarify material ambiguity.

Then settle a destination without overwriting anything.
Local components naturally live under `components/` and are referenced as
`ref: ws/components/<name>`; standalone diagrams go in the chosen topic/customer folder.
Hosted components use document kind `component` in an authorized folder. A component is a
reusable diagram, whereas a catalog entry describes a reusable product, role or capability.
Hosted document kind (`diagram`, `component`, `catalog-entry`) is separate from YAML diagram
kind (`sequence`, `tree`, etc.).

## Choosing a kind

| The user wants to show…                                                 | Kind         |
| ----------------------------------------------------------------------- | ------------ |
| systems, where they run, and what flows between them                    | architecture |
| who calls whom, in order: a login, OAuth, a TLS handshake, an API chain | sequence     |
| a portfolio, platform stack, capability map or journey for a slide      | marketecture |
| steps and decisions, approvals, hand-offs between teams (swimlanes)     | process      |
| a hierarchy or breakdown: capabilities, work breakdown, org, mind map   | tree         |
| tables, keys and relations, or a source application's data model        | erd          |
| a whitepaper figure in the brand line style: hubs, stacks, rings        | illustration |
| a free-drawn, animated figure with documented parts and a walkthrough   | illustration |

Every kind in `diagram_kinds` is drawn today (`drawn: true`). A kind that ever reports
`drawn: false` is saved and validated but not drawn: say so plainly before offering it.

`kinds.md` has each kind's keys and a minimal valid example; read the section for the
chosen kind before writing.

## Conventions

- Ids: a letter, then letters, digits, `_` or `-`; unique within the diagram.
- Architecture: top-level zones need `owner:` (`customer`, `saas`, `hosted` or `partner`);
  `type: external` nodes sit outside every zone.
- References first: `ref: catalog/<pack>/<entry>` (from `find` with verb `catalog`) supplies title, icon,
  type, subtitle and badges; write a key only where this diagram needs a different value.
  `icon: lucide/<glyph>` (e.g. `lucide/users`) is for a custom item with no catalog entry —
  glyphs are never a catalog reference.
