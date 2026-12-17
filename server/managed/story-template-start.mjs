/**
 * DG-548: the text a new, empty story design starts with (`{ newStoryDesign }` of
 * `CreateDesignDraft`, and the story design of a new theme package). A theme starts from the
 * shipped base by one line (theme.mjs `newThemeText`) because a theme inherits. A story design
 * does not yet: slides are drawn from the design's own manifest (story-stylesheet.mjs), so its
 * canvas, font, colours, layouts and components are all written out here.
 *
 * Everything is that of the neutral pack's starter story design, without that design's artwork; a
 * test keeps the two in step (scripts/tests/story-template-start.test.mjs). It names no
 * organization. Pure.
 */
import { stringify } from "yaml";
import { MAX_TEMPLATE_LENGTH } from "./story-template.mjs";
import { BASE_THEME, parseDesignYaml } from "./theme.mjs";

/** Everything of a new story design below its name, version, theme and description. */
const START = `canvas: { width: 1920, height: 1080 }

fonts:
  family: Inter
  weights: { light: 300, regular: 400, medium: 500, bold: 600 }

# The slide colours. The dark and the light surface use the same roles.
tokens:
  surface: "#F9FAFB"
  surface-alt: "#F0F2F4"
  surface-dark: "#15191E"
  surface-dark-deep: "#0E1217"
  ink: "#414853"
  ink-strong: "#272E38"
  ink-inverse: "#EDEFF1"
  accent: "#4F5A00"
  accent-2: "#006696"
  highlight: "#D0E268"
  contrast: "#73AAD3"
  muted: "#5F646A"
  link: "#006696"
  link-visited: "#414853"

# Add a piece here, then name it in a layout.
artwork: {}

# Canvas px.
scale:
  display: 88
  title: 64
  subtitle: 44
  lead: 44
  body: 34
  card-title: 32
  card-body: 28
  small: 24
  micro: 22
  stat: 88

surfaces:
  dark:
    { background: surface-dark, ink: ink-inverse, title: ink-inverse, subtitle: contrast, iconBase: ink-inverse, iconAccent: highlight, keyPhrase: highlight }
  light:
    { background: surface, ink: ink, title: ink-strong, subtitle: accent, iconBase: muted, iconAccent: accent }
  accent: { background: accent, ink: ink-inverse, keyPhrase: ink-inverse }
  accent-2: { background: accent-2, ink: ink-inverse, keyPhrase: ink-inverse }
  highlight: { background: highlight, ink: surface-dark, title: surface-dark, keyPhrase: surface-dark }
defaultSurface: dark

# Which text roles may stand on which. The highlight and the contrast role are for the dark surface
# and take dark ink as a fill; the accent and the muted role are for the light surface only.
contrast:
  minimum: 4.5
  allowed:
    - { ink: [ink-inverse], on: [accent, accent-2, muted, surface-dark, surface-dark-deep] }
    - { ink: [highlight, contrast], on: [surface-dark, surface-dark-deep] }
    - { ink: [surface-dark], on: [highlight, contrast] }
  forbidden:
    - { ink: [ink, muted], on: [accent, accent-2] }
    - { ink: [accent, muted], on: [surface-dark, surface-dark-deep] }
    - { ink: [highlight, contrast], on: [surface, surface-alt] }
    - { ink: [ink-inverse], on: [highlight, contrast] }

# Fixed zones, canvas px: the footers and the page number on the 112 px margin. Add a logo or
# artwork here.
fixed:
  footnote: { x: 112, y: 1012, w: 1180, h: 30, text: footnote }
  confidentiality: { x: 112, y: 1044, w: 1180, h: 24, text: confidentiality }
  page-number: { x: 1568, y: 1012, w: 240, h: 48, text: page-number }

# Regions with their slot schema and geometry (at, canvas px). Text starts on the 112 px margin.
layouts:
  cover:
    description: Opening slide with the presentation title, optional subtitle, presenter and date; customer logo top right.
    density: [light]
    surface: dark
    surfaces: [dark, light]
    main: null
    regions:
      # Four display lines: a title of 70 characters wraps to four at this width.
      title: { type: inline, required: true, max: 70, lines: 4, at: { x: 112, y: 260, w: 880, h: 408 } }
      subtitle: { type: inline, max: 80, at: { x: 112, y: 692, w: 880, h: 60 } }
      presenter: { type: lines, max: 2, each: 40, at: { x: 112, y: 820, w: 880, h: 88 } }
      date: { type: inline, max: 30, at: { x: 112, y: 928, w: 880, h: 44 } }
      customer-logo: { type: image, at: { x: 1388, y: 64, w: 420, h: 120 } }
  section:
    description: Section divider with a large title and a short kicker.
    density: [light]
    surface: dark
    surfaces: [dark, light]
    main: kicker
    regions:
      title: { type: inline, required: true, max: 50, at: { x: 112, y: 400, w: 960, h: 232 } }
      kicker: { type: inline, max: 120, at: { x: 112, y: 656, w: 960, h: 140 } }
  section-mirrored:
    description: Section divider mirrored, the title with its kicker in the right half.
    density: [light]
    surface: light
    surfaces: [light, dark]
    main: kicker
    # The title sits on the bottom of its box, so a one-line title stands just above the kicker
    # and a title of up to three lines grows upwards; the kicker flows under it.
    regions:
      title: { type: inline, required: true, max: 70, lines: 3, valign: bottom, at: { x: 976, y: 300, w: 832, h: 320 } }
      kicker: { type: inline, max: 120, at: { x: 976, y: 660, w: 832, h: 140 } }
  agenda:
    description: Three to six numbered agenda entries.
    density: [light, medium]
    surface: light
    surfaces: [light]
    main: items
    regions:
      items: { type: list, required: true, min: 3, max: 6, at: { x: 112, y: 136, w: 1696, h: 760 } }
  title-content:
    description: Title, one-line subtitle and a content area; the default for almost every slide.
    density: [light, medium, heavy]
    surface: dark
    surfaces: [dark, light]
    main: content
    regions: &title-content-regions
      title: { type: inline, required: true, max: 60, lines: 2, mark: key-phrase, at: { x: 112, y: 96, w: 1696, h: 100 } }
      subtitle: { type: inline, max: 90, lines: 1, at: { x: 112, y: 196, w: 1696, h: 64 } }
      content:
        type: blocks
        required: true
        positionable: true
        allow: [markdown, primitives, embeds, html, box]
        maxBoxes: 24
        at: { x: 112, y: 296, w: 1696, h: 664 }
  title-content-light:
    description: The title-content layout on the light surface.
    density: [light, medium, heavy]
    surface: light
    surfaces: [light]
    main: content
    regions: *title-content-regions
  title-2-content:
    description: Title, subtitle and two content columns of equal width.
    density: [medium, heavy]
    surface: dark
    surfaces: [dark, light]
    main: null
    regions:
      title: { type: inline, required: true, max: 60, lines: 2, mark: key-phrase, at: { x: 112, y: 96, w: 1696, h: 100 } }
      subtitle: { type: inline, max: 90, lines: 1, at: { x: 112, y: 196, w: 1696, h: 64 } }
      left:
        { type: blocks, required: true, positionable: true, allow: [markdown, primitives, embeds, html, box], maxBoxes: 24, at: { x: 112, y: 296, w: 800, h: 664 } }
      right:
        { type: blocks, required: true, positionable: true, allow: [markdown, primitives, embeds, html, box], maxBoxes: 24, at: { x: 1008, y: 296, w: 800, h: 664 } }
  title-content-image:
    description: Title, subtitle and content on the left, one full-bleed image or diagram figure on the right.
    density: [light, medium]
    surface: dark
    surfaces: [dark, light]
    # The confidentiality line keeps to the left column, outside the image.
    fixed:
      confidentiality: { w: 800 }
    main: content
    regions:
      title: { type: inline, required: true, max: 40, lines: 2, mark: key-phrase, at: { x: 112, y: 96, w: 800, h: 180 } }
      subtitle: { type: inline, max: 110, lines: 1, at: { x: 112, y: 276, w: 800, h: 120 } }
      content:
        { type: blocks, required: true, positionable: true, allow: [markdown, primitives, embeds, html, box], maxBoxes: 8, at: { x: 112, y: 440, w: 800, h: 520 } }
      image: { type: image, required: true, at: { x: 1008, y: 0, w: 912, h: 1080 } }
  image:
    description: One full-bleed figure or screenshot.
    density: [light]
    surface: dark
    surfaces: [dark, light]
    main: image
    regions:
      image: { type: image, required: true, at: { x: 0, y: 0, w: 1920, h: 1080 } }
  quote:
    description: One quotation in large type with attribution, on the highlight, the dark, the light or the accent surface.
    density: [light]
    surface: highlight
    surfaces: [highlight, dark, light, accent]
    main: quote
    regions:
      quote: { type: inline, required: true, max: 180, lines: 4, at: { x: 360, y: 256, w: 1200, h: 448 } }
      attribution: { type: inline, required: true, max: 80, at: { x: 360, y: 736, w: 1200, h: 64 } }
  end:
    description: Closing slide with a call to action and a contact line.
    density: [light]
    surface: dark
    surfaces: [dark, light]
    main: null
    regions:
      cta: { type: inline, required: true, max: 50, at: { x: 112, y: 640, w: 880, h: 80 } }
      contact: { type: inline, max: 60, at: { x: 112, y: 744, w: 880, h: 64 } }
  appendix:
    description: Appendix divider with one title.
    density: [light]
    surface: dark
    surfaces: [dark, light]
    main: null
    regions:
      title: { type: inline, required: true, max: 50, at: { x: 112, y: 640, w: 880, h: 180 } }
  freeform:
    description: Title and a free canvas for hub illustrations and hand-composed slides; no subtitle.
    density: [medium, heavy]
    surface: dark
    surfaces: [dark, light]
    main: canvas
    regions:
      title: { type: inline, required: true, max: 60, lines: 2, mark: key-phrase, at: { x: 112, y: 96, w: 1696, h: 100 } }
      canvas:
        { type: blocks, required: true, positionable: true, allow: [markdown, primitives, embeds, html, box], maxBoxes: 24, at: { x: 112, y: 216, w: 1696, h: 744 } }

# The primitives Atlas's story compiler knows; tones name roles. parents: primitive ids,
# @region (directly in a region) or box.
primitives:
  card:
    starter: |-
      :::card{title="Card title"}
      Write a sentence here.
      :::
    form: container
    attributes:
      title: { type: string, max: 48 }
      icon: { type: icon }
      tone: { type: enum, values: [accent-2, accent, contrast, neutral], default: accent-2 }
    body: { max: 220, bullets: 5 }
    parents: [card-row, "@region", column, box]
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
    attributes:
      cols: { type: int, min: 2, max: 4 }
      band: { type: string, max: 60 }
    children: { of: [card], min: 2 }
    crowd: 4
    parents: ["@region", column, box]
  stat:
    starter: |-
      ::stat{value="42%" label="What the number measures"}
    form: leaf
    attributes:
      value: { type: string, max: 12, required: true }
      label: { type: string, max: 60 }
      kicker: { type: string, max: 12 }
      sublabel: { type: string, max: 50 }
      icon: { type: icon }
      tone: { type: enum, values: [accent, highlight, contrast], default: accent }
    perSlide: 6
    parents: [stat-grid, "@region", column, box]
  stat-card:
    starter: |-
      :::stat-card{value="42%" label="What the number measures"}
      Write a sentence here.
      :::
    form: container
    attributes:
      value: { type: string, max: 12, required: true }
      label: { type: string, max: 60 }
      kicker: { type: string, max: 12 }
      sublabel: { type: string, max: 50 }
      icon: { type: icon }
      logo: { type: image }
      tone: { type: enum, values: [accent, highlight, contrast], default: accent }
    body: { max: 120 }
    perSlide: 6
    countsAs: stat
    parents: [stat-grid]
  stat-grid:
    starter: |-
      :::stat-grid{cols=2}
      ::stat{value="42%" label="First measure"}
      ::stat{value="3x" label="Second measure"}
      :::
    form: container
    attributes:
      cols: { type: int, min: 2, max: 3 }
      rows: { type: int, min: 1, max: 2 }
    children: { of: [stat, stat-card], min: 2, max: 6 }
    parents: ["@region", column, box]
  feature-list:
    starter: |-
      :::feature-list
      :::feature{title="First feature"}
      What it does.
      :::
      :::feature{title="Second feature"}
      What it does.
      :::
      :::
    form: container
    attributes:
      columns: { type: int, min: 1, max: 2 }
    children: { of: [feature], min: 2, max: 5 }
    parents: ["@region", column, box]
  feature:
    starter: |-
      :::feature{title="Feature"}
      What it does.
      :::
    form: container
    attributes:
      title: { type: string, max: 60 }
      icon: { type: icon }
    body: { max: 160 }
    parents: [feature-list]
  quote-panel:
    starter: |-
      :::quote-panel{name="Name" role="Role"}
      A quotation in a sentence or two.
      :::
    form: container
    attributes:
      logo: { type: image }
      name: { type: string, max: 40 }
      role: { type: string, max: 60 }
      tone: { type: enum, values: [accent, accent-2, dark], default: accent }
    body: { max: 220 }
    parents: ["@region", column, box]
  comparison:
    starter: |-
      :::comparison{left="Before" right="After"}
      :::side
      - A point
      - Another point
      :::
      :::side
      - A point
      - Another point
      :::
      :::
    form: container
    attributes:
      left: { type: string, max: 32 }
      right: { type: string, max: 32 }
      highlight: { type: string, max: 72 }
    children: { of: [side], min: 2, max: 2 }
    parents: ["@region", column, box]
  side:
    starter: |-
      :::side
      - A point
      - Another point
      :::
    form: container
    attributes: {}
    body: { bullets: 4 }
    parents: [comparison]
  logo-grid:
    starter: |-
      ::logo-grid{cols=3}
    form: leaf
    attributes:
      cols: { type: int, min: 3, max: 7 }
      logos: { type: image-list, max: 28 }
    parents: ["@region", column, box]
  step-list:
    starter: |-
      :::step-list
      :::step{title="First step"}
      What happens.
      :::
      :::step{title="Second step"}
      What happens.
      :::
      :::step{title="Third step"}
      What happens.
      :::
      :::
    form: container
    attributes:
      direction: { type: enum, values: [row, column], default: row }
    children: { of: [step], min: 3, max: 6 }
    parents: ["@region", column, box]
  step:
    starter: |-
      :::step{title="Step"}
      What happens.
      :::
    form: container
    attributes:
      title: { type: string, max: 40 }
    body: { max: 120 }
    parents: [step-list]
  badge-list:
    starter: |-
      :::badge-list
      ::badge{title="First"}
      ::badge{title="Second"}
      :::
    form: container
    attributes:
      separator: { type: enum, values: [none, plus], default: none }
      labels: { type: boolean }
    children: { of: [badge], min: 2, max: 5 }
    parents: ["@region", column, box]
  badge:
    starter: |-
      ::badge{title="Badge"}
    form: leaf
    attributes:
      icon: { type: icon }
      title: { type: string, max: 40 }
      text: { type: string, max: 90 }
      label: { type: string, max: 12 }
    parents: [badge-list]
  timeline:
    starter: |-
      :::timeline
      :::milestone{label="First" date="Date"}
      What happened.
      :::
      :::milestone{label="Second" date="Date"}
      What happened.
      :::
      :::milestone{label="Third" date="Date"}
      What happened.
      :::
      :::
    form: container
    attributes: {}
    children: { of: [milestone], min: 3, max: 6 }
    parents: ["@region", column, box]
  milestone:
    starter: |-
      :::milestone{label="Milestone" date="Date"}
      What happened.
      :::
    form: container
    attributes:
      label: { type: string, max: 30 }
      date: { type: string, max: 20 }
    body: { max: 100 }
    parents: [timeline]
  columns:
    starter: |-
      :::columns{ratio="1:1"}
      :::column
      Write a sentence here.
      :::
      :::column
      Write a sentence here.
      :::
      :::
    form: container
    attributes:
      ratio: { type: enum, values: ["1:1", "2:1", "1:2", "3:2", "1:1:1"], default: "1:1" }
    children: { of: [column], min: 2, max: 3 }
    parents: ["@region", box]
  column:
    starter: |-
      :::column
      Write a sentence here.
      :::
    form: container
    attributes: {}
    parents: [columns]
  callout:
    starter: |-
      :::callout{tone=info}
      A point worth noting.
      :::
    form: container
    attributes:
      tone: { type: enum, values: [info, success, warning], default: info }
      icon: { type: icon }
    body: { max: 200 }
    parents: ["@region", column, box]
  band:
    starter: |-
      ::band{text="A short statement"}
    form: leaf
    attributes:
      text: { type: string, max: 70 }
      tone: { type: enum, values: [accent], default: accent }
    parents: ["@region", column, box]

# The icon set a slide's icons come from and the source stroke colours of its two strokes: the
# base stroke becomes --pr-icon-base, the accent stroke --pr-icon-accent.
icons:
  sets:
    lucide:
      strokes: { base: "#414853", accent: "#4F5A00" }
  sizes: { sm: 32, md: 48, lg: 64 }

motion:
  transitions: [none, fade, slide, zoom]
  animations: [appear, slide-up, grow]

tones:
  accents: [accent, accent-2, highlight, contrast]

# Inputs of the generated class vocabulary. A fill takes the ink that holds 4.5:1 on it.
vocabulary:
  ink: [ink, ink-strong, ink-inverse, accent, accent-2, highlight, contrast, muted]
  fills: { accent: ink-inverse, accent-2: ink-inverse, highlight: surface-dark, contrast: surface-dark, muted: ink-inverse }
  surfaces: [dark, light]
  panels:
    card: { padding: 3, gap: 2, radius: 12 }
  spacing: { 1: 8, 2: 16, 3: 24, 4: 32 }
  grid: [2, 3]

# The generic kinds Atlas ships: outline is the slides a new story of the kind starts with,
# fields the front-matter fields it requires, keyPhrase the role of the title's ==key phrase==
# and pdf its PDF style (customer drops internal parts).
kinds:
  customer-pitch:
    description: A pitch to one customer; the customer's name is required.
    fields: [customer]
    defaultLayout: title-content
    outline: [cover, agenda, title-content, title-content, title-content, end]
    keyPhrase: accent
    pdf: customer
  solution-walkthrough:
    description: A walk through one solution, how it is built and how it runs; the customer's name is required.
    fields: [customer]
    defaultLayout: title-content
    outline: [cover, agenda, section, title-content, title-2-content, end]
    keyPhrase: accent
    pdf: customer
  internal-update:
    description: An update for colleagues; the team that gives it is required.
    fields: [team]
    defaultLayout: title-content-light
    outline: [cover, agenda, title-content-light, title-content-light, title-content-light, end]
    keyPhrase: accent
    pdf: internal
  from-document:
    description: Slides drawn from one Markdown document; the source document is required.
    fields: [source]
    defaultLayout: title-content
    outline: [cover, title-content, title-content, title-content, end]
    keyPhrase: accent
    pdf: customer

# Inline parts: CSS a layout needs beyond its region geometry. Roles only.
parts:
  master:
    css: |
      p + ul, p + ol { margin-top: 8px; }
  cover:
    css: |
      [data-region="title"] { font-weight: 600; letter-spacing: -0.01em; }
  section:
    css: |
      [data-region="title"] { font-weight: 600; }
      [data-region="kicker"] { line-height: 1.25; }
  quote:
    css: |
      [data-region="quote"] { font-weight: 300; line-height: 1.25; }
      [data-region="attribution"] { font-weight: 500; }
  end:
    css: |
      [data-region="cta"] { color: var(--pr-r-title); font-weight: 600; }
`;

/** The name a story design's text declares, or null when the text is no readable YAML mapping. */
export function declaredStoryDesignName(text) {
  const { value } = parseDesignYaml(text, {
    code: "story-design-yaml",
    what: "story design",
    limit: MAX_TEMPLATE_LENGTH,
  });
  return typeof value?.template === "string" ? value.template : null;
}

/** The YAML text of the new story design `name`, described as `label`, on theme `theme`. */
export function newStoryDesignText({ name, label, theme = BASE_THEME }) {
  return `template: ${name}\nversion: 1.0.0\ntheme: ${theme}\ndescription: ${stringify(label, { lineWidth: 0 }).trimEnd()}\n${START}`;
}
