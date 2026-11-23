# Story stage presentation

A reusable Story design (`story-template`) may contain a `stage` map. It controls the audience
background outside the slide and the default transition between slides. It does not change slide
content, canvas dimensions or a slide's own background. It is not a Story front-matter field.

```yaml
stage:
  background:
    kind: gradient
    from: surface-dark-deep
    to: surface-dark
    angle: 135
  transition: fade
```

## Backgrounds

| Kind       | Required fields | Optional fields | Behaviour                                                                                                                       |
| ---------- | --------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `colour`   | `colour`        | None            | One role from the Story design's colour tokens.                                                                                 |
| `gradient` | `from`, `to`    | `angle`         | A linear gradient between two colour roles; angle 0–360 degrees, default 135.                                                   |
| `image`    | `artwork`       | `colour`        | An existing artwork key, centred and covering the surrounding area. `colour` is the fallback role, default `surface-dark-deep`. |

Image backgrounds reference the design's existing artwork map, for example:

```yaml
artwork:
  audience-background:
    ref: design/data-lines-on-dark
    anchor: full
    flip: false
stage:
  background:
    kind: image
    artwork: audience-background
    colour: surface-dark-deep
  transition: fade
```

The `artwork` key must exist. The editor currently offers the existing `design/` artwork entries. An artwork entry
using `asset:` falls back to its colour until the slide source resolver supports that reference.
Pictures use the same authorised resolver as slide artwork; no
arbitrary image URL or CSS is accepted in `stage`. A missing, unreadable or failed image leaves
the fallback colour visible. Existing artwork formats and access rules still apply.

Colours are the existing template roles (`surface`, `surface-alt`, `surface-dark`,
`surface-dark-deep`, `ink`, `ink-strong`, `ink-inverse`, `accent`, `accent-2`, `highlight`,
`contrast`, `muted`, `link`, `link-visited`). The loaded Story design's colour tokens supply their values.

## Defaults and transitions

Without `stage`, an existing design uses the `surface-dark-deep` surround and a gentle `fade`.
No source migration or content revision is needed. `stage.transition` accepts `none`, `fade`,
`slide` or `zoom`. An explicit slide transition or Story-level transition default keeps its
existing precedence over this design default, including an explicit `none`. Reduced-motion
preferences suppress transitions.

Slides fit within a small responsive margin, retaining their full canvas and aspect ratio, with
a soft shadow. The audience's waiting-screen command covers the whole view with the shared or story-specific [waiting screen](story-waiting-screen.md) until explicit resume. Captures and
print rendering remain motion-free.

## Validation and external clients

The source schema is `server/managed/story-template-schema.mjs`; its generated public schema is
`schema/story-template.v1.json`. The addition is optional and backwards-compatible. Changing a
stage background or transition is an appearance change requiring at least a patch version when
publishing the design.

The compiler contract includes `stage` when authored. MCP contract `3.2.0` exposes it through
`story` verb `contract`, including `sections: ["stage"]`; absent `stage` means the defaults above.
Story designs reach MCP through the `design` tool (DG-335, contract 3.21.0: the Design area, drafts, the impact report) with `proposal_submit` for review; administrators also read and write a whole Story design with `story_template_read` and `story_template_write`.
Generic Story and document write tools do not bypass that boundary; edit the design in Atlas.
