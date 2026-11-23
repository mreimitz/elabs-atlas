# Story primitive starters

A primitive in a reusable Story design (`story-template`) may carry a `starter`: the story source
the slide editor inserts when someone picks that primitive from the insert menu. It is ordinary
slide Markdown: the primitive's fence, its attributes, the children it needs and placeholder
words.

```yaml
primitives:
  card-row:
    starter: |-
      :::card-row{cols=2}
      :::card{title="First point"}
      Write a sentence here.
      :::
      :::card{title="Second point"}
      Write a sentence here.
      :::
      :::
    form: container
    children: { of: [card], min: 2 }
    parents: ["@region", column, box]
```

## Rules

| Field     | Type | Required | Behaviour                                                                                 |
| --------- | ---- | -------- | ----------------------------------------------------------------------------------------- |
| `starter` | text | No       | 1 to 4000 characters. Inserted as written, as one change the editor can undo in one step. |

- A starter should compile against its own design without an error: it names only attributes
  the primitive defines, stays within their budgets and gives a container at least its minimum
  children. The schema checks only the type and length; the shipped design's starters are checked
  by `scripts/tests/story-primitive-starter.test.mjs`.
- A child-only primitive (one whose `parents` do not include `@region`) may carry a starter too;
  it is what an author or an agent puts inside its parent.
- Keep starters neutral: placeholder words, no names, figures or colour values of a real
  organization.

## Without a starter

A primitive without `starter` still has one: the editor builds it from the definition, with its
required attributes and `title`, its minimum children (from the first primitive `children.of`
names) and a placeholder sentence. That fallback lives in `src/spec/story-primitive-starter.ts`.

## Where it is served

The compiled contract keeps `starter` on each entry of `primitives`, so `story` verb `contract` (and
`GET /api/v1/story-contract`) answer it unchanged. An external agent writing a story can insert the
same text the editor does.

Changing a starter changes the manifest; publishing it needs at least a patch version.
