// Test data: the compiled contract of the deployment's `corporate` brand template, written by
// hand from the RS-18 template contract (planning/Research/RS-18-presentation-asset-governed-slide/
// outputs/2026-10-24-template-contract.md §2-§6) so DG-221's compiler can be tested before DG-222
// ships the real template asset. Brand values (colours, the icon-set id) live here and nowhere in
// code (P39, P44).
//
// Where the contract text and the fixtures in tests/fixtures/presentations/ disagree, the
// fixtures win (DG-221 brief). Each deviation from the contract text is marked DEVIATION.
// Values the contract does not give are marked FIXTURE.

const scale = {
  display: 88,
  title: 64,
  subtitle: 48,
  lead: 44,
  body: 36,
  "card-title": 32,
  "card-body": 28,
  small: 24,
  micro: 22,
  stat: 88,
};

const tokens = {
  surface: "#FFFFFF",
  "surface-alt": "#F6F7F8",
  "surface-dark": "#19416C",
  "surface-dark-deep": "#0F2D4F",
  ink: "#545659",
  "ink-strong": "#19416C",
  "ink-inverse": "#FFFFFF",
  accent: "#009845",
  "accent-2": "#006580",
  highlight: "#10CFC9",
  contrast: "#93579C",
  muted: "#A9B3B6",
  link: "#19406C",
  "link-visited": "#2D3543",
};

const inkRoles = [
  "ink",
  "ink-strong",
  "ink-inverse",
  "accent",
  "accent-2",
  "highlight",
  "contrast",
  "muted",
];
const fillRoles = ["accent", "accent-2", "highlight", "contrast", "muted"];

const classes = {
  pattern: "^(t-|u-|ic-|pr-)[a-z0-9-]+$",
  issued: [
    ...Object.keys(scale).map((name) => `t-${name}`),
    ...inkRoles.map((role) => `u-ink-${role}`),
    ...fillRoles.map((role) => `pr-fill-${role}`),
    "pr-surface-dark",
    "pr-surface-light",
    "pr-card",
    // FIXTURE: a utility set; the real list is generated at template build.
    "u-row",
    "u-col",
    "u-grid-2",
    "u-grid-3",
    "u-gap-1",
    "u-gap-2",
    "u-gap-3",
    "u-gap-4",
    "u-center",
    "u-left",
    "u-right",
    "u-nowrap",
    "u-bold",
    "ic-sm",
    "ic-md",
    "ic-lg",
  ],
  // The role a class sets: `ink` for text, `fill` for the background (and the ink it implies).
  ink: Object.fromEntries(inkRoles.map((role) => [`u-ink-${role}`, role])),
  fill: {
    ...Object.fromEntries(
      fillRoles.map((role) => [
        `pr-fill-${role}`,
        { background: role, ink: "ink-inverse" },
      ]),
    ),
    "pr-surface-dark": { background: "surface-dark", ink: "ink-inverse" },
    "pr-surface-light": { background: "surface", ink: "ink" },
  },
};

const title = (max) => ({
  name: "title",
  type: "inline",
  required: true,
  max,
  lines: 2,
  mark: "key-phrase",
});
const subtitle = (max) => ({ name: "subtitle", type: "inline", max, lines: 1 });
const blocks = (name, extra = {}) => ({
  name,
  type: "blocks",
  required: true,
  positionable: true,
  allow: ["markdown", "primitives", "embeds", "html", "box"],
  maxBoxes: 8,
  ...extra,
});

const layouts = [
  {
    id: "cover",
    surfaces: ["dark", "light"],
    surface: "dark",
    artwork: ["cover-a", "cover-c", "cover-d", "cover-e", "cover-f"],
    retiredArtwork: ["cover-b"],
    main: null,
    regions: [
      { name: "title", type: "inline", required: true, max: 70, lines: 3 },
      { name: "subtitle", type: "inline", max: 80 },
      { name: "presenter", type: "lines", max: 2, each: 40 },
      { name: "date", type: "inline", max: 30 },
      { name: "customer-logo", type: "image" },
    ],
  },
  {
    id: "section",
    surfaces: ["dark", "light"],
    surface: "dark",
    artwork: [
      "divider-b",
      "divider-c",
      "divider-d",
      "divider-e",
      "divider-f",
    ],
    retiredArtwork: ["divider-a"],
    main: "kicker",
    regions: [
      // FIXTURE budgets: §5.1 gives none for this layout.
      { name: "title", type: "inline", required: true, max: 50 },
      { name: "kicker", type: "inline", max: 120 },
    ],
  },
  {
    id: "agenda",
    surfaces: ["light"],
    surface: "light",
    artwork: ["agenda-band"],
    main: "items",
    regions: [{ name: "items", type: "list", required: true, min: 3, max: 6 }],
  },
  {
    id: "title-content",
    surfaces: ["dark", "light"],
    surface: "dark",
    main: "content",
    regions: [title(60), subtitle(90), blocks("content")],
  },
  {
    id: "title-content-light",
    surfaces: ["light"],
    surface: "light",
    main: "content",
    regions: [title(60), subtitle(90), blocks("content")],
  },
  {
    id: "title-2-content",
    surfaces: ["dark", "light"],
    surface: "dark",
    main: null,
    regions: [title(60), subtitle(90), blocks("left"), blocks("right")],
  },
  {
    id: "title-content-image",
    surfaces: ["dark", "light"],
    surface: "dark",
    main: "content",
    // FIXTURE budgets for the narrower title and subtitle.
    regions: [
      title(40),
      subtitle(110),
      blocks("content"),
      { name: "image", type: "image", required: true },
    ],
  },
  {
    id: "image",
    surfaces: ["dark", "light"],
    surface: "dark",
    main: "image",
    regions: [{ name: "image", type: "image", required: true }],
  },
  {
    id: "quote",
    // DEVIATION: §5 names the surfaces navy, green and teal; P44 keeps colour names out of the
    // dialect, so the variants are role names.
    surfaces: ["dark", "accent", "accent-2"],
    surface: "accent",
    main: "quote",
    regions: [
      { name: "quote", type: "inline", required: true, max: 180, lines: 4 },
      { name: "attribution", type: "inline", required: true, max: 80 },
    ],
  },
  {
    id: "end",
    surfaces: ["dark", "light"],
    surface: "dark",
    artwork: ["end-a"],
    retiredArtwork: ["end-b"],
    main: null,
    regions: [
      // FIXTURE budgets.
      { name: "cta", type: "inline", required: true, max: 50 },
      { name: "contact", type: "inline", max: 60 },
    ],
  },
  {
    id: "appendix",
    surfaces: ["dark"],
    surface: "dark",
    artwork: ["appendix"],
    main: null,
    regions: [{ name: "title", type: "inline", required: true, max: 50 }],
  },
  {
    id: "freeform",
    surfaces: ["dark", "light"],
    surface: "dark",
    main: "canvas",
    regions: [title(60), blocks("canvas", { maxBoxes: 16 })],
  },
];

const string = (max, extra = {}) => ({ type: "string", max, ...extra });
const oneOf = (values, extra = {}) => ({ type: "enum", values, ...extra });
const int = (min, max, extra = {}) => ({ type: "int", min, max, ...extra });
const placed = ["@region", "column", "box"];

const primitives = [
  {
    id: "card",
    form: "container",
    // DEVIATION: §6 says title ≤ 40; the pilot's slide s-reason-1 has a 42-character card title.
    attributes: {
      title: string(48),
      icon: { type: "icon" },
      tone: oneOf(["accent-2", "accent", "contrast", "neutral"], {
        default: "accent-2",
      }),
    },
    body: { max: 220, bullets: 5 },
    parents: ["card-row", ...placed],
  },
  {
    id: "card-row",
    form: "container",
    attributes: { cols: int(2, 4), band: string(60) },
    // §8 L-008: more than 4 cards in a row warns (the fixture L-008-too-many-cards has 5).
    children: { of: ["card"], min: 2 },
    crowd: 4,
    parents: placed,
  },
  {
    id: "stat",
    form: "leaf",
    attributes: {
      value: string(12, { required: true }),
      label: string(60),
      kicker: string(12),
      sublabel: string(50),
      icon: { type: "icon" },
      tone: oneOf(["accent", "highlight", "contrast"], { default: "accent" }),
    },
    perSlide: 6,
    parents: ["stat-grid", ...placed],
  },
  {
    id: "stat-card",
    form: "container",
    attributes: {
      value: string(12, { required: true }),
      label: string(60),
      kicker: string(12),
      sublabel: string(50),
      icon: { type: "icon" },
      logo: { type: "image" },
      tone: oneOf(["accent", "highlight", "contrast"], { default: "accent" }),
    },
    body: { max: 120 },
    perSlide: 6,
    countsAs: "stat",
    parents: ["stat-grid"],
  },
  {
    id: "stat-grid",
    form: "container",
    attributes: { cols: int(2, 3), rows: int(1, 2) },
    children: { of: ["stat", "stat-card"], min: 2, max: 6 },
    parents: placed,
  },
  {
    id: "feature-list",
    form: "container",
    attributes: { columns: int(1, 2) },
    children: { of: ["feature"], min: 2, max: 5 },
    parents: placed,
  },
  {
    id: "feature",
    form: "container",
    // FIXTURE: §6 gives no title budget.
    attributes: { title: string(60), icon: { type: "icon" } },
    body: { max: 160 },
    parents: ["feature-list"],
  },
  {
    id: "quote-panel",
    form: "container",
    // DEVIATION: §6 names the tones green|teal|navy; P44 keeps colour names out, and the pilot
    // (slide s-yours) writes tone=accent, so the tones are role names.
    attributes: {
      logo: { type: "image" },
      name: string(40),
      role: string(60),
      tone: oneOf(["accent", "accent-2", "dark"], { default: "accent" }),
    },
    body: { max: 220 },
    parents: placed,
  },
  {
    id: "comparison",
    form: "container",
    // DEVIATION: §6 gives left/right ≤ 24 and highlight ≤ 20; the pilot has a 28-character left
    // label (s-cost) and highlights of 38 (s-yours) and 64 characters (s-cost).
    attributes: {
      left: string(32),
      right: string(32),
      highlight: string(72),
    },
    children: { of: ["side"], min: 2, max: 2 },
    parents: placed,
  },
  {
    id: "side",
    form: "container",
    attributes: {},
    body: { bullets: 4 },
    parents: ["comparison"],
  },
  {
    id: "logo-grid",
    form: "leaf",
    attributes: {
      cols: int(3, 7),
      logos: { type: "image-list", max: 28 },
    },
    parents: placed,
  },
  {
    id: "step-list",
    form: "container",
    attributes: { direction: oneOf(["row", "column"], { default: "row" }) },
    children: { of: ["step"], min: 3, max: 6 },
    parents: placed,
  },
  {
    id: "step",
    form: "container",
    // FIXTURE: §6 gives 120 characters per step; the title budget is ours.
    attributes: { title: string(40) },
    body: { max: 120 },
    parents: ["step-list"],
  },
  {
    id: "badge-list",
    form: "container",
    attributes: {
      separator: oneOf(["none", "plus"], { default: "none" }),
      labels: { type: "boolean" },
    },
    children: { of: ["badge"], min: 2, max: 5 },
    parents: placed,
  },
  {
    id: "badge",
    form: "leaf",
    attributes: {
      icon: { type: "icon" },
      title: string(40),
      text: string(90),
      label: string(12),
    },
    parents: ["badge-list"],
  },
  {
    id: "timeline",
    form: "container",
    attributes: {},
    children: { of: ["milestone"], min: 3, max: 6 },
    parents: placed,
  },
  {
    id: "milestone",
    form: "container",
    // FIXTURE: label and date budgets.
    attributes: { label: string(30), date: string(20) },
    body: { max: 100 },
    parents: ["timeline"],
  },
  {
    id: "columns",
    form: "container",
    attributes: {
      ratio: oneOf(["1:1", "2:1", "1:2", "3:2", "1:1:1"], { default: "1:1" }),
    },
    children: { of: ["column"], min: 2, max: 3 },
    parents: ["@region", "box"],
  },
  {
    id: "column",
    form: "container",
    attributes: {},
    parents: ["columns"],
  },
  {
    id: "callout",
    form: "container",
    attributes: {
      tone: oneOf(["info", "success", "warning"], { default: "info" }),
      icon: { type: "icon" },
    },
    body: { max: 200 },
    parents: placed,
  },
  {
    id: "band",
    form: "leaf",
    // DEVIATION: §6 names the tone green; it is the role accent here (P44).
    attributes: {
      text: string(70),
      tone: oneOf(["accent"], { default: "accent" }),
    },
    parents: placed,
  },
];

export default {
  template: { name: "corporate", version: "0.1.0-fixture" },
  canvas: { width: 1920, height: 1080 },
  tokens,
  scale,
  surfaces: {
    dark: { background: "surface-dark", ink: "ink-inverse" },
    light: { background: "surface", ink: "ink" },
    accent: { background: "accent", ink: "ink-inverse" },
    "accent-2": { background: "accent-2", ink: "ink-inverse" },
  },
  defaultSurface: "dark",
  contrast: {
    minimum: 4.5,
    // §6: text on an accent fill is always ink-inverse (allowed by brand rule, not by ratio);
    // ink and muted never sit on the accent fills; the highlight is for dark surfaces only.
    // DEVIATION: §6 also forbids muted on navy (surface-dark); the pilot's legal slide (s-legal)
    // sets u-ink-muted on the dark surface, so that pair is left to the computed ratio (4.87:1).
    // The accent on the dark surface is the brand's key-phrase colour (§3, P40) and the "ok"
    // case of fixture L-103-literal-colour (u-ink-accent on the default dark surface), so the
    // pair is sanctioned rather than left to the computed ratio (2.77:1).
    allowed: [
      { ink: ["ink-inverse"], on: ["accent", "accent-2", "surface-dark"] },
      { ink: ["accent"], on: ["surface-dark"] },
    ],
    forbidden: [
      { ink: ["ink", "muted"], on: ["accent", "accent-2"] },
      { ink: ["highlight"], on: ["surface", "surface-alt"] },
    ],
  },
  fixed: [
    {
      zone: "contrail",
      x: 345,
      y: 0,
      w: 1575,
      h: 119,
      anchor: "right",
      flip: true,
    },
    { zone: "logo", x: 61, y: 991, w: 126, h: 70 },
    { zone: "footnote", x: 241, y: 1018, w: 1122, h: 31 },
    { zone: "page-number", x: 1417, y: 1003, w: 432, h: 57 },
    { zone: "confidentiality", x: 241, y: 1049, w: 1122, h: 24 },
  ],
  layouts,
  primitives,
  classes,
  icons: {
    sets: [
      {
        id: "generic",
        icons: [
          "ai-brain-tech",
          "banking-moneybag",
          "checkmark",
          "close",
          "database-governance",
          "databases-multiple",
          "gear-puzzle",
          "lightbulb-insights",
          "rocket",
        ],
      },
    ],
  },
  motion: {
    transitions: ["none", "fade", "slide", "zoom"],
    animations: ["appear", "slide-up", "grow"],
  },
  tones: { accents: ["accent", "accent-2", "highlight", "contrast"] },
  kinds: [
    // DG-228: the four generic kinds with their outlines.
    {
      id: "customer-pitch",
      fields: ["customer"],
      defaultLayout: "title-content",
      outline: [
        "cover",
        "agenda",
        "title-content",
        "title-content",
        "title-content",
        "end",
      ],
    },
    {
      id: "solution-walkthrough",
      fields: ["customer"],
      defaultLayout: "title-content",
      outline: [
        "cover",
        "agenda",
        "section",
        "title-content",
        "title-2-content",
        "end",
      ],
    },
    {
      id: "internal-update",
      fields: ["team"],
      defaultLayout: "title-content-light",
      outline: [
        "cover",
        "agenda",
        "title-content-light",
        "title-content-light",
        "title-content-light",
        "end",
      ],
    },
    {
      id: "from-document",
      fields: ["source"],
      defaultLayout: "title-content",
      outline: [
        "cover",
        "title-content",
        "title-content",
        "title-content",
        "end",
      ],
    },
  ],
};
