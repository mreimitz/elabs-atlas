/**
 * DG-247: the design's role table for the Web presentation (RS-20 contract §5), the only place a
 * track is named. A key is a role, optionally followed by a condition in brackets and `@wide`
 * (only when the container is at or above the wide breakpoint). Conditions: `name=value` (an
 * attribute), `fact>n` / `fact>=n` (a measured fact such as `cols` or `avgCell`), and bare words
 * (marks the block carries, such as `portrait`, `main`, `inside full`); `,` joins conditions that
 * must all hold and `||` separates alternatives. A later matching key of the same role wins.
 * DG-253 (owner decision 2026-10-29) kept the `margin` keys but drew no margin track. DG-372
 * (RS-33 contract 1, section 4): the margin track exists whenever the frame has a lane
 * (`reader-frame.ts`); without one the layout gives each margin block the body (`fallback`), as
 * before.
 *
 * DG-568 (owner decisions 2026-12-06): no block of a document's Web view takes the wide track.
 * Every block that had it (tables and data tables with many columns, charts, images, diagrams,
 * stories, elements, steps and feature grids, metric rows, galleries, directory and route
 * lists, column sections, long bands, editorial and sub heroes) stands on the text track, its
 * edges on the paragraph edges: a wide table scrolls sideways inside it, a wide picture is
 * scaled down to fit. This supersedes the wide-track choices of DG-255 (a row of four metrics),
 * RS-33 contract 4 (directory, routes and long band) and RS-33 spike F1 (column sections). Only
 * the full-bleed fills (bands, dark quotes, cover and split main heroes) still run edge to edge,
 * with their content on the text track (`web-grid.css`).
 */
export const ROLE_TRACKS = {
  paragraph: "body",
  heading: "body",
  list: "body",
  blockquote: "body",
  thematicBreak: "body",
  code: "body",
  lead: "body",
  callout: "body",
  "callout[placement=margin]": "margin",
  steps: "body",
  features: "body",
  quote: "body",
  "quote[tone=dark]": "full",
  cta: "body",
  columns: "body",
  metrics: "body",
  table: "body",
  chart: "body",
  datatable: "body",
  image: "body",
  diagram: "body",
  story: "body",
  element: "body",
  catalog: "body",
  include: "inherit",
  gallery: "body",
  band: "full",
  "band[opener]": "full",
  "band[long]": "body",
  "hero[main,editorial]": "body",
  "hero[main,split]": "full",
  "hero[main,cover]": "full",
  "hero[sub,split]": "body",
  "hero[sub,plain]": "body",
  aside: "margin",
  footnotes: "margin",
  pagebreak: "none",
  space: "body",
  decoration: "none",
  "decoration[inside full]": "positioned",
  "decoration[at=behind-next]": "backdrop-of-next",
} as const;

/**
 * DG-249: how a block prints (RS-20 contract §7), in the role table's key syntax; a later matching
 * key of the same role wins, and a block no key matches prints by its Web track (`track:<name>`).
 * Contract §7's `hero[main,*]` is written `hero[main]`. Three keys the contract leaves implicit
 * are written out: a `page=true` band and a band holding a decoration keep their page art, and a
 * dark quote prints as a band. The FAQ and metrics are DG-250's. DG-253 (owner decision
 * 2026-10-29): the footnotes print in the page's footnote area; an aside and a margin callout,
 * on the body track, print in the text column.
 *
 * DG-252: a gallery prints as a figure sequence form by its style, and `pages=` overrides the
 * style (the last keys win). The words before the first space are the form the print view draws
 * (`galleryPrintForm`); `adaptive` is decided per gallery once the pages are laid out.
 */
export const PRINT_FORMS = {
  // DG-568: print is unchanged while the Web view puts every block on the text track. The blocks
  // the Web view once placed on its wide track still print across the print area, so their print
  // form is keyed by role here, no longer read from the Web track.
  "list[directory]": "print area (~170mm)",
  "list[routes]": "print area (~170mm)",
  steps: "print area (~170mm)",
  "steps[columns=1]": "text column",
  features: "print area (~170mm)",
  "features[columns=1]": "text column",
  columns: "print area (~170mm)",
  metrics: "print area (~170mm)",
  "table[cols>=4 || avgCell>60]": "print area (~170mm)",
  "table[directory]": "print area (~170mm)",
  "chart[series>2 || categories>8]": "print area (~170mm)",
  "datatable[cols>5]": "print area (~170mm)",
  image: "print area (~170mm)",
  "image[portrait]": "text column",
  diagram: "print area (~170mm)",
  element: "print area (~170mm)",
  "band[long]": "print area (~170mm)",
  "hero[main]": "cover (design)",
  "hero[sub,split]": "picture at print width beside the heading",
  "hero[sub,plain]": "numbered eyebrow above the heading",
  "band[decorated]": "band with page art",
  "band[image]": "band with the picture as page art",
  "band[page=true]": "band page=true",
  "band[opener]": "band page=true",
  "quote[tone=dark]": "band quote",
  gallery: "sheet",
  "gallery[style=grid]": "sheet",
  "gallery[style=feature]": "feature",
  "gallery[style=strip]":
    "adaptive → feature unless a panel exceeds 55% page height, then sequence",
  "gallery[pages=sheet]": "sheet",
  "gallery[pages=feature]": "feature",
  "gallery[pages=sequence]": "sequence",
  story: "sequence (one step figure after another, as today)",
  footnotes: "footnote area",
  "track:full": "bleed",
  "track:body": "text column",
} as const;

/**
 * DG-252: how each gallery style is drawn in a container below the phone breakpoint (40rem,
 * contract §6). The strip's stacked cards are the owner's decision (2026-10-25); grid and
 * feature keep their tiles, at most two side by side.
 */
export const GALLERY_PHONE_FORMS = {
  grid: "two columns",
  feature: "lead, then two columns",
  strip: "stacked cards",
} as const;

/** Where a block goes: a grid track, out of flow, or (an include) its own body's tracks. */
export type WebTrack = (typeof ROLE_TRACKS)[keyof typeof ROLE_TRACKS];

/** The tracks that break out of the body column (rhythm rules R1 and R2): DG-568, only `full`. */
export const BREAKOUTS: ReadonlySet<WebTrack> = new Set(["full"]);

/** The tracks that take no place in the flow of blocks. */
export const OUT_OF_FLOW: ReadonlySet<WebTrack> = new Set([
  "none",
  "positioned",
  "backdrop-of-next",
]);
