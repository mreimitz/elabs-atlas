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

Artwork and text remain separate. Document zones with `on: every` repeat at physical page numbers; optional `start-page` and `end-page` inclusively bound them. For a source-specific graphic layer, set both to its physical page number. Art and logo-role zones resolve from the document design's own theme. Text zones are not artwork and are not flattened by this renderer.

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

The same operation is `POST /api/v1/design-drafts` with `{"newDocumentDesign":{"name":"campaign-basic-a4-2027","label":"Campaign Basic A4 2027","family":"basic"}}`, or MCP `design` with `verb: draft` and that `newDocumentDesign` value. Omit family for Plain. The response has kind `document-design`, null lineage, basePublicationId, sourceVersion and currentVersion. This mode cannot be combined with newTheme or sourcePublicationId. Names already declared by a live draft or publication, plus the built-in Plain and Whitepaper identities, are refused with conflict.
