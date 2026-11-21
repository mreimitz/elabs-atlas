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
 * before. `figcaption[of wide]` is gone (a caption stays under its figure), and a long band, a
 * directory table or list and a routes list take the wide track (RS-33 contract 4).
 * Owner decision 2026-10-30 (DG-255): a row of four metrics keeps the wide track, the one column
 * every block shares, at every width (it had `metrics[columns=4]@wide: full`).
 */
export const ROLE_TRACKS = {
  paragraph: "body",
  heading: "body",
  list: "body",
  "list[directory]": "wide",
  "list[routes]": "wide",
  blockquote: "body",
  thematicBreak: "body",
  code: "body",
  lead: "body",
  callout: "body",
  "callout[placement=margin]": "margin",
  steps: "wide",
  "steps[columns=1]": "body",
  features: "wide",
  "features[columns=1]": "body",
  quote: "body",
  "quote[tone=dark]": "full",
  cta: "body",
  columns: "wide",
  metrics: "wide",
  table: "body",
  "table[cols>=4 || avgCell>60]": "wide",
  "table[directory]": "wide",
  chart: "body",
  "chart[series>2 || categories>8]": "wide",
  datatable: "body",
  "datatable[cols>5]": "wide",
  image: "wide",
  "image[portrait]": "body",
  diagram: "wide",
  story: "wide",
  element: "wide",
  catalog: "body",
  include: "inherit",
  gallery: "wide",
  "gallery[style=strip]@wide": "full",
  band: "full",
  "band[opener]": "full",
  "band[long]": "wide",
  "hero[main,editorial]": "wide",
  "hero[main,split]": "full",
  "hero[main,cover]": "full",
  "hero[sub,split]": "wide",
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
  "track:wide": "print area (~170mm)",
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

/** The tracks that break out of the body column (rhythm rules R1 and R2). */
export const BREAKOUTS: ReadonlySet<WebTrack> = new Set(["wide", "full"]);

/** The tracks that take no place in the flow of blocks. */
export const OUT_OF_FLOW: ReadonlySet<WebTrack> = new Set([
  "none",
  "positioned",
  "backdrop-of-next",
]);
