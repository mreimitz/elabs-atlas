---
type: "Research Output"
title: "Atlas Sites: page language, draft 0.2"
description: "The stored form of a page, a record design and (proposed) a site, as the prototype writes it after the decisions of 31 December 2026: every section and block carries a short id, there is one spelling, defaults are left out, assets are followed by reference. Lists the 21 launch kinds and the v1 data kinds with their keys, the rules a writer must follow, proposed operations by id for assistants, and three full examples. A draft for the contract, not the contract."
tags: ["research", "output", "RS-52"]
timestamp: "2026-12-31T21:13:59Z"
status: "review"
---

# Atlas Sites: page language, draft 0.2

Written from the [prototype](prototype/sites-canvas.html), whose YAML pane produces exactly this form, and from the [decision record](2026-12-31-sites-decision-record.md) (D3, D7, D12, D49, D51, D52, D44 to D47). The examples in section 7 were read from the running prototype on 31 December 2026. Everything here is a draft for the page contract; nothing is implemented.

## 1. Rules

1. **A page holds no HTML, style sheet, script, colour or font.** It names blocks; Atlas draws them with the workspace's design system.
2. **Every section and every block has an `id`**, unique in the page, short (a letter and digits), never reused, never changed when the block moves. Comments, live edits and one-block changes address a block by its id (D49).
3. **One spelling.** A section is always `id`, optional steps, `blocks`. A block is always `id` and exactly one kind key.
4. **Defaults are left out.** Writing a default is allowed and changes nothing.
5. **A list of short plain values is written on one line**: `columns: [request, partner, status]`.
6. **Assets are named by reference** (`ref: ws/<id>`), never copied. Inside Atlas the page shows the asset's latest published version (D51). There is no pin in a page.
7. **A shared block is named by `use: blk/<name>`** and carries nothing else but its `id`.
8. **Text** is plain text; body texts take a Markdown subset (bold, italic, links, lists).
9. **Dates** are `YYYY-MM-DD`. **People** are directory ids.
10. **A string that holds a double quote is written in single quotes** (formulas).

## 2. Page

```yaml
title: <text>
address: /<path>
sections:
  - id: <id>
    layout: two columns | grid        # default: one column
    spacing: compact | roomy          # default: normal
    align: centre                     # default: start
    blocks:
      - id: <id>
        <kind>: ...
```

## 3. Launch kinds (21)

| Kind key | Keys | Notes |
| --- | --- | --- |
| `hero` | `title`, `lead`, `links: [{label, to}]`, `variant: split` | default variant: editorial |
| `text` | `heading`, `body` | |
| `image` | `ref`, `alt`, `caption` | an image asset; `alt` is asked for at release |
| `cards` | `items: [{title, text}]` | up to 6 |
| `key-figures` | `items: [{value, label}]` | up to 4; with `table`, see section 4 |
| `call-to-action` | `title`, `text`, `link: {label, to}` | |
| `faq` | `heading`, `items: [{q, a}]` | |
| `people` | `heading`, `items: [{who, role, about}]` | `who` is a directory id |
| `link-list` | `heading`, `items: [{label, note, to}]` | |
| `updates` | `heading`, `items: [{date, title, text}]` | newest first |
| `dates` | `heading`, `items: [{date, title, note}]` | |
| `pricing` | `plans: [{name, price, period, features, highlight}]` | exists as a Document Block |
| `comparison` | `columns`, `rows: [{feature, values}]` | exists as a Document Block |
| `data-table` | `caption`, `csv` | rows typed into the page; shown to people as "Typed table" |
| `chart` | `ref` | an asset, shown |
| `diagram-view` | `ref`, `lens: technical`, `caption` | default lens: visual |
| `illustration` | `ref` | |
| `whiteboard` | `ref` | shown as a picture |
| `asset-card` | `ref` | a document or story, as a link card |
| site header, site footer | none on a page | data of the site, drawn by the host (D48) |

Logo strip and quote come later (D52).

## 4. Data kinds (v1)

| Kind key | Keys | Notes |
| --- | --- | --- |
| `key-figures` with `table` | `table: ws/<id>`, `view`, `items: [{value: '=FORMULA', label}]` | a value starting with `=` is a formula in the one formula language over `{column}`; proposed: it counts the rows of `view`, and only rows the reader may read |
| `list` | `table`, `view`, `views: [..]`, `columns: [..]`, `can: [open, add, change, remove]`, `tools: [search, filter]`, `actions: [..]`, `as: board` | `view` is shown first; `views` are those a reader may switch to; `can` only narrows what the table allows; default layout: rows |
| `record` | `table`, `row`, `fields: [..]` | one row as a card; without `row`, the first row of the view |
| `form` | `table`, `title`, `intro`, `questions: [..]`, `button` | adds a row with the right to answer a form, not the right to change rows |

Proposed and still open: `limit` (page size), `sort`, and the grouping column of a board as keys of `list`.

## 5. Record design (stored with the table, D47)

```yaml
table: ws/<table id>
record:
  - id: <id>
    layout: two columns
    blocks:
      - id: <id>
        field: <column key>
      - id: <id>
        field:
          key: <column key>
          label: <text>               # default: the column's label
          help: <text>
          rules: [required, locked]   # locked: shown here, not changed here
```

A `text` block (heading and text) is also allowed. Tabs for related tables and for history are added by Atlas.

## 6. Site, and changes by id (proposed, not in the prototype)

```yaml
site: 1
title: Partner hub
action: { label: New request, to: /partners/requests }
footer: { note: <text> }
pages:
  - { id: p1, page: ws/<page id>, title: Home, address: / }
  - id: p2
    title: Partners
    pages:
      - { id: p3, page: ws/<page id>, title: Requests, address: /partners/requests }
      - { id: p4, page: ws/<page id>, title: Rules, address: /partners/rules, menu: false }
```

Changes an assistant can make without rewriting the page, each against a base revision of the draft:

| Operation | Arguments |
| --- | --- |
| `block.set` | block id, the keys to change |
| `block.insert` | section id, the block, `after: <block id>` or `first` |
| `block.move` | block id, section id, `after` |
| `block.remove` | block id |
| `section.set`, `section.insert`, `section.move`, `section.remove` | as for blocks |
| `page.release` | prepared by an assistant, confirmed by a person (D50) |

## 7. Examples

### 7.1 A page with data blocks (1,444 characters)

```yaml
title: Requests
address: /partners/requests
sections:
  - id: q1
    spacing: compact
    blocks:
      - id: c1
        text:
          heading: Partner requests
          body: What partners have asked us for, who has it and when it is due. Open a request to read or change it.
  - id: q2
    spacing: compact
    blocks:
      - id: c2
        key-figures:
          table: ws/tb-requests
          items:
            - value: '=COUNTIF({status}, "<>Done")'
              label: Open
            - value: '=COUNTIF({status}, "New")'
              label: New, not yet taken
            - value: '=COUNTIFS({due}, "<"&TODAY(), {status}, "<>Done")'
              label: Past due
            - value: '=COUNTIF({status}, "Done")'
              label: Done
  - id: q3
    blocks:
      - id: c3
        list:
          table: ws/tb-requests
          view: open
          columns: [request, partner, status, owner, due]
          can: [open, add, change, remove]
          tools: [search, filter]
          actions: [done, take]
          views: [open, mine, all]
  - id: q4
    layout: two columns
    blocks:
      - id: c4
        form:
          table: ws/tb-requests
          title: Ask the partner team
          intro: It lands in the list above, with the status New.
          questions: [request, partner, kind]
          button: Send
      - id: c5
        record:
          table: ws/tb-rota
          fields: [contact, backup, hours]
```

### 7.2 A record design (459 characters)

```yaml
table: ws/tb-requests
record:
  - id: s126
    spacing: compact
    blocks:
      - id: b125
        field: request
  - id: s132
    layout: two columns
    spacing: compact
    blocks:
      - id: b127
        field: partner
      - id: b128
        field: kind
      - id: b129
        field: status
      - id: b130
        field: owner
      - id: b131
        field: due
  - id: s134
    spacing: compact
    blocks:
      - id: b133
        field: notes
```

### 7.3 The start of a hub page (the whole page is 4,038 characters in 9 sections)

```yaml
title: Home
address: /
sections:
  - id: s1
    spacing: roomy
    blocks:
      - id: b1
        hero:
          title: The partner programme, in one place.
          lead: Requests, people, numbers and the reference material the partner team works from. Every figure and diagram here is the one its owner maintains.
          links:
            - label: Open requests
            - label: Read the handbook
  - id: s2
    spacing: compact
    blocks:
      - id: b2
        key-figures:
          items:
            - value: 412
              label: Active partners
            - value: 38
              label: Countries
            - value: 96%
              label: Renewal rate
            - value: 4.2 days
              label: Median time to a first deal
  - id: s3
    layout: two columns
    blocks:
      - id: b3
        text:
          heading: One architecture, kept current
          body: The diagram on this page is the one our architects maintain. When they publish a change, every site that shows it is told, and nothing here is redrawn by hand.
  # ... seven more sections
```

# Citations

- [Decision record](2026-12-31-sites-decision-record.md); [records on a page, plan](2026-12-31-records-on-a-page-plan.md); [code, format and static drawing note](../notes/2026-12-31-code-format-and-static-drawing.md).
- [Tables contract](/Research/RS-45-user-tables/outputs/2026-12-18-contract.md), sections 3 and 5.
