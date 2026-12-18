# Basic A4 document family

A document's `design` front matter names a **published design identity**, not a rendering family. The renderer reads that publication before choosing its `family`, theme, contents policy, and artwork. Tenant defaults may also name published custom designs. Validation continues to reject unpublished identities. Existing Plain and Whitepaper publications and defaults remain unchanged.

`family: basic` is an opt-in, coverless A4 layout. It prints native editable Markdown, including headings, paragraphs, lists, columns, asides, and bands. The first `#` is the document title; front matter `type` is the optional descriptor above it. `footer-title` overrides the running title without changing the title in the document. `::pagebreak` starts the next physical page.

A Basic design may set these bounded fields:

- `frame.margin`: top/right/bottom/left margins in millimetres, each 0–80.
- `frame.page-number-offset`: integer 0–10 subtracted from physical page numbers. Basic defaults to 0; existing covered families retain their default offset of 1.
- `frame.running-start-page`: 1 or 2. Basic suppresses running text on page 1.
- `frame.closing-bottom`: optional 0–80 mm inset from the physical page bottom for a closing band. Its paint can extend into the footer while its flow stays in the content column. Omitted values preserve the existing content-bottom placement.
- `layout`: bounded point spacing for descriptors, asides, lists, bands, columns and running footers, plus named choices for ligatures, descriptor placement, footer alignment, legal-code placement and list markers. The schema lists every supported key; unknown keys and CSS strings are refused. Omitted values use neutral defaults.
- `typography`: numeric point metrics named by `schema/document-design.v1.json`. These control body, paragraph, title, heading, sidebar, descriptor, opening spacing and closing copy. `closing-size` is 1–100 pt; `closing-tracking` is −2–2 pt and applies only to paragraph text in a closing band. It also controls closing headings, legal text and footer sizes. These fields do not accept CSS text.

Basic supports the existing `:::columns` and `:::aside` blocks; a design chooses their spacing and alignment. Column ratios already support two to four whole-number weights from 1–12. Preserve intentional Markdown hard line breaks when reproducing a source's explicit line layout.

A closing `:::band` may hold normal editable blocks. Its small aside stays in normal flow by default. A design can explicitly select `layout.legal-code-position: end` to place a second short paragraph at the end of its final line; keep that code short enough not to overlap the first paragraph. No company-specific closing content is generated.

Artwork and text remain separate. Document zones with `on: every` repeat at physical page numbers; optional `start-page` and `end-page` inclusively bound them. Zones with `on: closing` (DG-581) decorate the document's closing band: the body's last `:::band` when nothing printed follows it (a page break, an empty element or a decoration does not count; text, a figure, a card, a list or a table does). They draw as the band's own pictures, under the band text and over the band fill, and take no page bounds. For a source-specific graphic layer, set both to its physical page number. Art and logo-role zones resolve from the document design's own theme. Text zones are not artwork and are not flattened by this renderer.

```yaml
design: example-basic-a4
version: 1.0.0
theme: example-brand
family: basic
contents: false
frame:
  margin: { top: 20, right: 20, bottom: 20, left: 20 }
  page-number-offset: 0
  running-start-page: 2
  closing-bottom: 12
typography:
  body-size: 11
  body-leading: 16.5
zones:
  page-two-art:
    content: { art: basic-page-two }
    on: every
    start-page: 2
    end-page: 2
    rect: { x: 0, y: 0, w: 1, h: 1 }
    bleed: true
```

## Starting an independent document design

In Design → Document designs, a section owner or administrator can choose **New document design**, enter its name, and choose Plain, Whitepaper or Basic. The design starts in Personal with the Base theme and version 1.0.0. Review and publication use the existing proposal flow into Design → Document designs (or a folder below it). Other Design sections, Public and Catalog refuse these proposals. Approval creates the first independent publication; creation and publication leave the tenant defaults unchanged.

The same operation is `POST /api/v1/design-drafts` with `{"newDocumentDesign":{"name":"campaign-basic-a4-2027","label":"Campaign Basic A4 2027","family":"basic"}}`, or MCP `design` with `verb: draft` and that `newDocumentDesign` value. Omit family for Plain. The response has kind `document-design`, null lineage, basePublicationId, sourceVersion and currentVersion. This mode cannot be combined with another start (newTheme, newStoryDesign, newPackage, sourcePublicationId or packageId). To start from an existing document design under a new name, send its `sourcePublicationId` with `asNew` `{name, label}` instead. Names already declared by a live draft or publication, plus the built-in Plain and Whitepaper identities, are refused with conflict.

## Independent native print roles

Optional `typography` metrics are points, 1–100 for sizes and baseline leading. Unknown names, CSS strings, nonfinite and out-of-range numbers are refused by the saved design validator. Existing designs keep their previous values when these fields are omitted.

| Role                             | Controls                                                                                                                                                                                                                                                                                 |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ordinary lists                   | `list-size`, `list-leading`; `list-small-size`, `list-small-leading`, `list-large-size`, `list-large-leading` for lists inside any block with `size="small"` or `size="large"` (including columns and leads). A loose item's paragraphs use the same list metrics.                       |
| Markers                          | `list-marker-size`; `layout.unordered-list-markers` (`disc`, `circle`, `square`); `layout.list-marker-colour` (`accent`, `ink`, `bullet`), where `bullet` reads `overrides.document.bullet` or the theme's role. Existing ordered native/tabbed numbering and indents are retained.      |
| Section headings                 | `heading-size`, `heading-leading` for Markdown `##`; Markdown `###` uses optional `subheading-size`, `subheading-leading`, `subheading-before`, `subheading-after`, `subheading-tracking` (spacing/tracking 0–100 pt). Absent subheading metrics follow the existing heading values.     |
| Leads/subtitles                  | `lead-size`, `lead-leading`, with `lead-small-size/leading` and `lead-large-size/leading`. Paragraphs follow the lead role; lists inside the lead follow the list role of that size.                                                                                                     |
| Sidebar text                     | Existing `sidebar-size/leading` and title metrics, plus `sidebar-small-size/leading` and `sidebar-large-size/leading`. Closing-band small asides keep their existing legal metrics.                                                                                                      |
| Contents                         | `contents-title-size/leading`, `contents-row-size/leading`, `contents-title-after`, `contents-row-after` (spacing 0–100 pt); `layout.contents-indent` (0–100 pt) and `layout.contents-leaders` (`none`, `dots`). Numbers are aligned and written from the final native page layout.      |
| Descriptor                       | Existing `descriptor-size`, `layout.descriptor-position` (`flow`, `above`), `descriptor-top`, plus `layout.descriptor-align` (`start`, `center`, `end`). `start` places the front matter `type` at the left above the editable title.                                                    |
| Descriptor and contents emphasis | DG-571: `layout.descriptor-weight` and `layout.contents-row-weight` (`regular`, `medium`, `semibold`, `bold`); `layout.descriptor-colour` and `layout.contents-row-colour` (a colour role, below). The row weight and colour reach both the label and its page number.                   |
| Light aside border               | DG-571: `layout.light-aside: border` draws every `:::aside{tone="light"}` as a 1 pt border without paper, in `layout.light-aside-stroke` (a colour role; default: the light sidebar's title colour). `fill` (the default) keeps the paper.                                               |
| Cover title                      | DG-571: `layout.cover-title-top` (0–600 pt) puts the first page's title (the first `#`) that far below the top of the body, whatever `typography.opening-space` says. `layout.cover-title-width` (36–600 pt) is its widest line; a longer title wraps and stops after three lines.       |
| Cover line                       | DG-571: the top-level `cover-line` is one line of plain text (1–160 characters, no line break) printed at the bottom left of the first page, in the footer title's size and the subheading colour. On a design whose running boxes start on page 1 it takes that page's bottom-left box. |

A DG-571 colour role names one colour of the design's theme, never a colour value: `accent`, `accent-strong`, `accent-2`, `ink`, `ink-strong`, `muted`, `rule` (the theme's `brand` roles), `heading` and `subheading` (the document heading colours), `bullet` and `sidebar-title` (the light sidebar's title). It follows the theme's light and dark values like every other role. For example:

```yaml
# Neutral example values.
cover-line: Draft for review
layout:
  descriptor-weight: semibold
  descriptor-colour: accent
  contents-row-weight: medium
  contents-row-colour: muted
  light-aside: border
  light-aside-stroke: rule
  cover-title-top: 180
  cover-title-width: 320
```

A design without these keys prints exactly as before: no rule and no variable is added for a role it leaves out.

The nearest sized block chooses the list treatment, including nested small/large blocks. Size variants are explicit saved metrics; when omitted, a variant falls back to its normal role, then the original Basic body/sidebar values. This preserves accepted existing designs. These numeric print controls apply to Basic; Plain and Whitepaper retain their existing family typography.

`:::aside{tone="light"}` and `:::aside{tone="dark"}` select the six colour roles `document.sidebar-light-paper`, `sidebar-light-ink`, `sidebar-light-title`, and `sidebar-dark-paper`, `sidebar-dark-ink`, `sidebar-dark-title`. Save colours in the theme's `document` group or design `overrides.document`, using the ordinary validated theme colour shape (one colour or per-scheme values). These roles are available to every edition, including older pack default tables. An aside without `tone` keeps its original family treatment.

Use `::contents{title="Table of Contents" depth="1"}` at the authored position for a native contents block. It lists the following document headings in order, starting at their highest level; `depth` is 1–6 (default 2). Sidebars, bands, cards, figures and the contents title are excluded. Heading IDs and media references are preserved; duplicate chapter labels remain separate linked entries. Put `::pagebreak` before and after it for a contents page, and set the design's `contents: false` to avoid an automatic second contents. The reading and visual editor views keep a labelled placeholder; Pages and PDF resolve its rows. No raw CSS or flattened body artwork is involved.
