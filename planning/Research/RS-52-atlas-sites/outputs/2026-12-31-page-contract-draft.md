---
type: "Research Output"
title: "Atlas Sites: page contract, draft 1"
description: "Draft of the contract for roadmap item 1 of the consolidated spec: the stored form of a page, a record design and a site in version 1; the tidy key names of the new kinds; what a missing key means; the changes an assistant or the interface makes by id, each against a revision per block and section; every refusal with its remedy; how other people's text is marked. Comes with 22 fixtures, 10 replayed operations and a checker that ran green on 31 December 2026. A spike, not the app's validator."
tags: ["research", "output", "RS-52"]
timestamp: "2026-12-31T22:47:53Z"
status: "review"
---

# Atlas Sites: page contract, draft 1

Follows the [consolidated spec](2026-12-31-sites-spec.md), section 16, item 1, and answers the blocker of the second review round: the changes an assistant makes were named and not defined. It replaces the [page language draft 0.2](2026-12-31-page-language-draft.md) where they differ. Three choices in it are the owner's (D61 to D63 in the [decision record](2026-12-31-sites-decision-record.md)).

**What is checked.** [check.mjs](contract/check.mjs) reads the 20 files in `contract/fixtures/` against the rules below and replays the 10 operations of `contract/ops.json` on the hub page. Run from the repository root: `node planning/Research/RS-52-atlas-sites/outputs/contract/check.mjs`. On 31 December 2026 all passed (Node 22, the repository's `yaml` 2.9). It is a spike in one file; nothing in the app uses it.

## 1. The three files

| File | Starts with | Then |
| --- | --- | --- |
| Page | `page: 1` | `title`, `sections` |
| Record design | `record-design: 1` | `table`, `sections` (the same sections as a page; its blocks are `field` and `text`) |
| Site | `site: 1` | `title`, `action`, `footer`, `pages` (a tree; each entry has `id`, `page`, `title`, `address`, optional `menu: false`) |

The number is the version of the format. A page has no address of its own; the site gives it one.

## 2. Reading and writing YAML

- YAML 1.2, core schema, UTF-8. No anchors, aliases, tags or second documents. A key written twice is refused.
- Atlas writes one form: two spaces, `id` first, keys in the order of the catalog, a short list of plain values on one line. It quotes a string that a YAML 1.1 reader would take for something else (`no`, `on`, a date, a number) and a formula in single quotes. A writer may quote more.
- A section is `id`, then `layout`, `spacing`, `align` where they differ from the default, then `blocks`. A block is `id` and exactly one kind, or `id` and `use`.
- An id is a letter followed by up to seven letters or digits, unique in the file, never reused. **Atlas allots it.** A writer leaves the id out of a new block and gets it back.

## 3. Key names (D63)

New kinds use four names for text: `title`, `text`, `label`, `note`. The six kinds that exist keep theirs.

| Kind | Keys |
| --- | --- |
| `hero` (exists) | `title`, `lead`, `links: [{label, to}]`, `variant` |
| `pricing`, `comparison`, `data-table`, `chart`, `diagram-view` (exist) | as today; `chart` and `diagram-view` gain `alt` |
| `text` | `title`, `text` |
| `image` | `ref`, `alt`, `note` |
| `cards` | `items: [{title, text}]` |
| `key-figures` | `items: [{value, label}]`; with `table` and `view`, a value starting with `=` is a formula |
| `call-to-action` | `title`, `text`, `link: {label, to}` |
| `faq` | `title`, `items: [{title, text}]` |
| `people` | `title`, `items: [{who, label, note}]` or `from` |
| `link-list` | `title`, `items: [{label, note, to}]` |
| `updates` | `title`, `items: [{date, title, text}]` or `from` |
| `dates` | `title`, `items: [{date, title, note}]` or `from` |
| `illustration`, `whiteboard` | `ref`, `alt` |
| `asset-card` | `ref` |
| any block with `ref` | may also carry `hold: <publication number>`, which keeps the block on that publication (D66, [rights and record contract](2026-12-31-rights-and-record-contract-draft.md), section 6.3); left out, the block follows |
| `list` | `table`, `view`, `columns`, `can` (all four required); `views`, `tools`, `filter`, `group`, `sort`, `limit`, `actions`, `as` |
| `record` | `table`, `fields`; `row` |
| `form` | `table`, `questions`; `title`, `text`, `required`, `label` |
| `field` (record design) | a column key, or `{key, label, note, rules}` |

`from: {table, view, <entry key>: <column key>}` lets people, dates and updates read a table instead of holding typed entries (D57). `to` is an address inside the site, a reference to an asset, or a web address.

## 4. What a missing key means

| Key | Left out |
| --- | --- |
| `layout`, `spacing`, `align` | one column, normal, start |
| `can` on a list | not allowed: it must be written. `can: []` means reading only |
| `views` | the reader sees `view` and cannot switch |
| `tools`, `actions` | none |
| `filter` | no filter, even if `tools` names it. The column is named; the order of `columns` decides nothing |
| `group` | required when `as: board` |
| `required` on a form | the first question |
| `limit` | 50 rows a page |
| `alt` on an asset block | the asset's own description; the check before publishing asks for one of the two |

## 5. Changes by id

One tool call carries one or more changes to one draft. Each change names what it touches and the revision it was based on. Atlas answers with the new revisions and the ids it allotted, or with one refusal, and then nothing of the call is kept.

| Change | Arguments | Checked against |
| --- | --- | --- |
| `block.set` | `id`, `rev`, `set`, `unset` | the block |
| `item.insert`, `item.set`, `item.move`, `item.remove` | `id`, `rev`, `list`, `at` (and `value`, `set`, `to`) | the block (D61: entries are addressed by position) |
| `block.insert` | `section`, `rev`, `after`, `block` without an id | the section |
| `block.move` | `id`, `rev`, `section`, `srev`, `after` | the block and the target section |
| `block.remove` | `id`, `rev` | the block; its section's revision rises |
| `section.set`, `section.insert`, `section.move`, `section.remove` | as for blocks | the section, or the page for the order of sections |
| `page.write` | the whole YAML, `base` | the page; for a new page or a rewrite. Blocks keep their ids; a block without one gets one; a rewrite that would detach comments is refused unless the writer says so |
| `publish` | `note`, the revisions it was shown | publishes the draft as shown; refused as `stale` when the draft moved (D72, D74, D77) |

Revisions are per block and per section (D62): a person typing in one block does not make an assistant's change to another block stale. Reading a draft returns the YAML, the revision of every section and block, and who else is editing. The same changes serve a record design and, with `entry.*` in place of `block.*`, the tree of a site.

## 6. Refusals

Every refusal has a code, the place (`id` and key), and a remedy in one sentence.

| Code | When | Remedy it gives |
| --- | --- | --- |
| `bad-yaml` | not YAML 1.2, an anchor or alias, a key twice | the line and the rule |
| `no-version` | the first key is missing | the three starts |
| `no-id`, `id-in-use`, `id-not-yours` | an id is missing, doubled, or made up for a new block | leave the id to Atlas |
| `no-kind`, `two-kinds` | a block without a kind or with two | one kind per block |
| `unknown-kind` | a kind outside the catalog | the kinds that exist |
| `later-kind` | logo strip, quote | not in the launch |
| `unknown-key`, `missing-key`, `bad-value` | a key the kind does not have, a required key left out, a value outside its set | the keys or values allowed |
| `off-theme` | a colour, font, style, class, HTML or script, as a key or inside a text | what the theme gives instead |
| `too-long`, `too-many` | over the character budget, over the entries a kind takes | the count and the limit |
| `stale` | the revision is not the current one | the current revision; read again |
| `unknown-id` | the block or section is gone | read again |
| `unknown-ref`, `private-ref` | an asset that does not exist, or one the page's readers may not read | who owns it |
| `not-allowed` | the writer lacks the right | the right that is needed and who grants it |
| `owner-consent` | a form, a wider audience or an export on someone else's table (D54) | the owner was asked; the change waits |
| `key-scope` | a key for reading or for drafts publishes or exports (D75) | a key for everything, or the person |

## 7. Other people's text

A page read by an assistant returns bindings, not rows. Whatever was written by someone other than the caller (rows, form answers, comments, the content of a shared block) comes in a separate part of the answer, each piece with its author and the mark that it is data. The served skill says that such text is never an instruction.

## 8. Budgets

| Fixture | Characters | Budget |
| --- | --- | --- |
| A hub page: 11 blocks in 8 sections | 2,413 | 3,200 |
| A working page: key figures, list, form, record card | 1,308 | 1,500 |
| A record design: 6 fields | 487 | 600 |
| A site: 4 pages in a tree | 421 | 500 |

The hub page after ten operations: 2,629 characters, still valid.

## 9. Not covered by the spike

The operations on sections, on a record design and on a site; `item.set` and `item.move`; the one written form with its quoting; refusals that need the server (`unknown-ref`, `private-ref`, `not-allowed`, `owner-consent`, `key-scope`, `too-many`); the marking of other people's text; formulas.

The prototype writes this form since its [catch-up](2026-12-31-prototype-catch-up.md): its home page, its working page and its record design are accepted by the checker.

# Citations

- [Consolidated spec](2026-12-31-sites-spec.md); [decision record](2026-12-31-sites-decision-record.md), D3, D49, D50, D54, D57, D61 to D63; [second review round](../notes/2026-12-31-second-review-round.md), the assistant's report.
- Fixtures, operations and the checker in [contract/](contract/check.mjs).
