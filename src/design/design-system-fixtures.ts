/**
 * DG-603: typed fixtures of the design system read model (`GET /api/v1/design-systems`), for the
 * unit tests and the prototype harness. Generic names only: the "Corporate" official default
 * system (16 colours, 2 fonts, one failing contrast pair, 2 owners) and the built-in base.
 */
import type {
  DesignSystem,
  DesignSystemColourGroup,
  DesignSystemList,
  DesignSystemNames,
} from "../managed/guards";
import type {
  ColourRow,
  ColoursPart,
  TypePart,
} from "./system-colours-type-model";
import type {
  ArtworkPart,
  ArtworkPiece,
  LogoVariant,
  LogosPart,
} from "./system-artwork-logos-model";
import type { SlideLayout, SystemSlides } from "./system-slides-model";
import type {
  DiagramsPart,
  DocumentsPart,
} from "./system-documents-diagrams-model";

export const FIXTURE_CORPORATE_ID = "6f1d2c34-5b7e-4a90-8c12-3d4e5f60718a";
const ANNA = {
  id: "00000000-0000-4000-8000-0000000000a1",
  displayName: "Anna Keller",
};
const LUCA = {
  id: "00000000-0000-4000-8000-0000000000a2",
  displayName: "Luca Brunner",
};

/** One flat colour of the fixture; `coloursOf` shapes them as the server's Colours part. */
interface FlatColour {
  role: string;
  group: DesignSystemColourGroup;
  label: string;
  light: string;
  dark: string;
}

const FLAT_COLOURS: FlatColour[] = [
  {
    role: "brand.surface-dark",
    group: "surfaces",
    label: "Surface dark",
    light: "#272e38",
    dark: "#272e38",
  },
  {
    role: "brand.accent",
    group: "accents",
    label: "Accent",
    light: "#4f5a00",
    dark: "#c9d85a",
  },
  {
    role: "brand.highlight",
    group: "accents",
    label: "Highlight",
    light: "#d0e268",
    dark: "#d0e268",
  },
  {
    role: "brand.accent-2",
    group: "accents",
    label: "Second accent",
    light: "#1e6fa8",
    dark: "#5aa9e0",
  },
  {
    role: "brand.surface-quiet",
    group: "surfaces",
    label: "Surface quiet",
    light: "#f2f3f5",
    dark: "#2f3742",
  },
  {
    role: "brand.ink",
    group: "text",
    label: "Ink",
    light: "#3d434b",
    dark: "#e8eaed",
  },
  {
    role: "brand.surface",
    group: "surfaces",
    label: "Surface",
    light: "#ffffff",
    dark: "#1c2128",
  },
  {
    role: "brand.ink-muted",
    group: "text",
    label: "Ink muted",
    light: "#5f6670",
    dark: "#aab0b8",
  },
  {
    role: "brand.success",
    group: "status",
    label: "Success",
    light: "#1a7f4b",
    dark: "#4cc38a",
  },
  {
    role: "brand.warning",
    group: "status",
    label: "Warning",
    light: "#a45a00",
    dark: "#f0b254",
  },
  {
    role: "brand.danger",
    group: "status",
    label: "Danger",
    light: "#b3261e",
    dark: "#f2766f",
  },
  {
    role: "diagram.ground",
    group: "other",
    label: "Diagram ground",
    light: "#f7f8fa",
    dark: "#232a33",
  },
  {
    role: "diagram.hero",
    group: "other",
    label: "Diagram hero",
    light: "#1e6fa8",
    dark: "#5aa9e0",
  },
  {
    role: "slide.ink",
    group: "other",
    label: "Slide ink",
    light: "#272e38",
    dark: "#f2f3f5",
  },
  {
    role: "slide.ground",
    group: "other",
    label: "Slide ground",
    light: "#ffffff",
    dark: "#1c2128",
  },
  {
    role: "document.rule",
    group: "other",
    label: "Document rule",
    light: "#d0d4da",
    dark: "#3d444e",
  },
];

const FAMILY_LABELS = [
  ["brand", "All"],
  ["slide", "Slides"],
  ["document", "Docs"],
  ["diagram", "Diagrams"],
  ["illustration", "Illustrations"],
] as const;
const GROUP_LABELS: [DesignSystemColourGroup, string][] = [
  ["surfaces", "Surfaces"],
  ["text", "Text"],
  ["accents", "Accents"],
  ["status", "Status"],
  ["other", "Other"],
];
/** The fixture's measured pairs, as the server's Colours part words them. */
const FIXTURE_CONTRAST: Record<string, ColourRow["contrast"]> = {
  "brand.ink": {
    on: "brand.surface",
    kind: "text",
    threshold: 4.5,
    light: { ratio: 9.8, passes: true },
    dark: { ratio: 12.1, passes: true },
    level: "AAA",
  },
  "diagram.hero": {
    on: "diagram.ground",
    kind: "graphic",
    threshold: 3,
    light: { ratio: 2.8, passes: false },
    dark: { ratio: 4.2, passes: true },
    level: null,
  },
};

/** DG-604: flat fixture colours as the Colours part `design-system-colours-type.mjs` answers. */
function coloursOf(flat: FlatColour[], base: ColoursPart["base"]): ColoursPart {
  const rowOf = (c: FlatColour): ColourRow => ({
    role: c.role,
    label: c.label,
    purpose: null,
    light: { value: c.light, hex: c.light, oklch: null },
    dark: { value: c.dark, hex: c.dark, oklch: null },
    drawnOn: FIXTURE_CONTRAST[c.role]?.on ?? null,
    contrast: FIXTURE_CONTRAST[c.role] ?? null,
    usedBy: { count: 0, everywhere: c.role === "brand.surface" },
    differs: base !== null && c.group === "accents",
  });
  const families = FAMILY_LABELS.map(([id, label]) => {
    const own = flat.filter((c) => c.role.startsWith(`${id}.`));
    return {
      id,
      label,
      count: own.length,
      groups: GROUP_LABELS.map(([group, groupLabel]) => ({
        id: group,
        label: groupLabel,
        rows: own.filter((c) => c.group === group).map(rowOf),
      })).filter((g) => g.rows.length > 0),
    };
  }).filter((f) => f.count > 0);
  const ground = (role: string, label: string) => ({ role, label });
  return {
    families,
    pairs: {
      inks: [{ role: "brand.ink", label: "Ink", kind: "text" }],
      grounds: [
        ground("brand.surface", "Surface"),
        ground("brand.surface-dark", "Dark"),
      ],
      cells: [
        {
          ink: "brand.ink",
          ground: "brand.surface",
          light: { ratio: 9.8, passes: true },
          dark: { ratio: 12.1, passes: true },
        },
        {
          ink: "brand.ink",
          ground: "brand.surface-dark",
          light: { ratio: 1.2, passes: false },
          dark: { ratio: 1.1, passes: false },
        },
      ],
    },
    base,
  };
}

const COLOURS = coloursOf(FLAT_COLOURS, {
  id: "base",
  label: "Base",
  changed: 4,
  total: 11,
  unchanged: ["Surface", "Ink"],
});

const TYPE: TypePart = {
  families: [
    {
      role: "heading",
      label: "Headings",
      family: "Source Sans 3",
      weights: [{ weight: 600, name: "SemiBold", style: "normal" }],
      embedded: true,
      system: false,
      licence: "SIL Open Font License 1.1",
      source: null,
      downloads: [],
    },
    {
      role: "body",
      label: "Text",
      family: "Source Sans 3",
      weights: [{ weight: 400, name: "Regular", style: "normal" }],
      embedded: true,
      system: false,
      licence: "SIL Open Font License 1.1",
      source: null,
      downloads: [],
    },
  ],
  surfaces: ["slides", "documents", "diagrams"],
  scale: [
    {
      id: "slide-title",
      label: "Slide title",
      surface: "slides",
      size: 44,
      leading: 51,
      unit: "px",
      weight: 600,
      family: "Source Sans 3",
    },
    {
      id: "document-body",
      label: "Body",
      surface: "documents",
      size: 10,
      leading: 14,
      unit: "pt",
      weight: 400,
      family: "Source Sans 3",
    },
    {
      id: "diagram-label",
      label: "Diagram label",
      surface: "diagrams",
      size: 13,
      leading: 18,
      unit: "px",
      weight: 500,
      family: "Source Sans 3",
    },
  ],
};

/** DG-605: one fixture picture per piece, addressed as the theme artwork read addresses it. */
const picture = (c: string) =>
  `/api/v1/theme-artwork?image=sha256:${c.repeat(64)}`;

const piece = (
  id: string,
  label: string,
  kind: ArtworkPiece["kind"],
  c: string,
  extra: Partial<ArtworkPiece> = {},
): ArtworkPiece => ({
  id,
  label,
  kind,
  format: "svg",
  description: null,
  anchor: { position: null, bleed: false },
  colours: { followsTheme: true, swatches: [] },
  grounds: {
    light: { url: picture(c), shown: true },
    dark: { url: picture(c), shown: true },
  },
  usage: { count: 0, assets: [] },
  author: null,
  download: { url: picture(c), filename: `${id}.svg` },
  ...extra,
});

const ARTWORK: ArtworkPart = {
  total: 4,
  kinds: [
    {
      kind: "logo",
      label: "Logos",
      count: 2,
      pieces: [
        piece("logo-dark", "Northwind on dark", "logo", "b", {
          colours: { followsTheme: false, swatches: ["#ffffff"] },
          grounds: {
            light: { url: picture("b"), shown: false },
            dark: { url: picture("b"), shown: true },
          },
        }),
        piece("logo-light", "Northwind", "logo", "a", {
          colours: { followsTheme: false, swatches: ["#1a6baa", "#1f2328"] },
          grounds: {
            light: { url: picture("a"), shown: true },
            dark: { url: picture("a"), shown: false },
          },
          usage: {
            count: 38,
            assets: [
              {
                id: "00000000-0000-4000-8000-000000000a01",
                kind: "document",
                title: "Annual report",
              },
              {
                id: "00000000-0000-4000-8000-000000000a02",
                kind: "document-design",
                title: "Report cover",
              },
            ],
          },
          author: { id: ANNA.id, name: ANNA.displayName },
        }),
      ],
    },
    {
      kind: "element",
      label: "Elements",
      count: 2,
      pieces: [
        piece("arcs", "Arcs", "element", "c", {
          description: "Two arcs in the corner of a cover.",
          anchor: { position: "Top right", bleed: true },
          usage: {
            count: 12,
            assets: [
              {
                id: "00000000-0000-4000-8000-000000000a03",
                kind: "document",
                title: "Field notes",
              },
            ],
          },
          author: { id: LUCA.id, name: LUCA.displayName },
        }),
        piece("data-lines", "Data lines", "element", "d", {
          colours: null,
          usage: null,
          grounds: {
            light: { url: picture("d"), shown: false },
            dark: { url: picture("d"), shown: true },
          },
        }),
      ],
    },
  ],
};

const variant = (
  id: string,
  label: string,
  ground: LogoVariant["ground"],
  role: LogoVariant["role"],
  c: string,
): LogoVariant => ({
  id,
  label,
  ground,
  role,
  format: "svg",
  url: picture(c),
  download: { url: picture(c), filename: `${id}.svg` },
});

const LOGO_RULES: Pick<LogosPart, "clearSpace" | "sizes" | "minWidth"> = {
  clearSpace: {
    ratio: 0.5,
    of: "height",
    text: "Keep half the logo's height free on every side.",
  },
  sizes: [
    { id: "small", label: "Small", width: 96 },
    { id: "medium", label: "Medium", width: 160 },
    { id: "large", label: "Large", width: 240 },
  ],
  minWidth: 64,
};

const LOGOS: LogosPart = {
  light: variant("logo-light", "Northwind", "light", "primary", "a"),
  dark: variant("logo-dark", "Northwind on dark", "dark", "inverse", "b"),
  others: [],
  ...LOGO_RULES,
};

// ── DG-606: the Slides, Documents and Diagrams parts ────────────────────────────────────

const STORY_ID = "9c405f67-8ea1-4dc3-9f45-60718293a4b5";
const WHITEPAPER_ID = "ad516078-9fb2-4ed4-8056-718293a4b5c6";
const PLAIN_ID = "be627189-a0c3-4fe5-9167-8293a4b5c6d7";

/** Thirteen layouts, as the prototype counts: dark ones first, then light ones. */
const LAYOUT_IDS: [string, "dark" | "light"][] = [
  ["cover", "dark"],
  ["section", "dark"],
  ["statement", "dark"],
  ["quote", "dark"],
  ["closing", "dark"],
  ["agenda", "light"],
  ["content", "light"],
  ["two-columns", "light"],
  ["picture", "light"],
  ["diagram", "light"],
  ["numbers", "light"],
  ["timeline", "light"],
  ["team", "light"],
];

const layout = ([id, surface]: [string, "dark" | "light"]): SlideLayout => ({
  id,
  title: id.replace(/-/g, " "),
  description: `The ${id.replace(/-/g, " ")} slide.`,
  surface,
  surfaces: [surface],
  density: ["normal"],
  artwork: surface === "dark" ? ["wave"] : [],
  main: "title",
  slots: [
    {
      id: "title",
      type: "inline",
      required: true,
      max: 60,
      min: null,
      lines: 2,
      positionable: false,
      rect: { x: 120, y: 120, w: 1200, h: 240 },
      size: 72,
      leading: 1.1,
    },
    {
      id: "body",
      type: "block",
      required: false,
      max: null,
      min: null,
      lines: null,
      positionable: false,
      rect: { x: 120, y: 420, w: 1200, h: 480 },
      size: 28,
      leading: 1.4,
    },
  ],
  type: [
    { slot: "title", size: 72, leading: 1.1 },
    { slot: "body", size: 28, leading: 1.4 },
  ],
  usage: null,
  stories: null,
});

const SLIDES: SystemSlides = {
  layoutCount: LAYOUT_IDS.length,
  designs: [
    {
      documentId: STORY_ID,
      name: "corporate-story",
      label: "Corporate story",
      version: "1.4.0",
      theme: "corporate",
      layoutCount: LAYOUT_IDS.length,
      layouts: LAYOUT_IDS.map(layout),
      master: [
        { id: "logo", rect: { x: 1640, y: 60, w: 200, h: 60 } },
        { id: "page-number", rect: { x: 1760, y: 1000, w: 80, h: 40 } },
      ],
      presenting: {
        background: { kind: "colour", colour: "surface-dark" },
        transition: "fade",
        transitions: ["fade", "slide"],
        meaning: { fade: "Next thought", slide: "Next chapter" },
      },
      waitingScreen: { present: true },
    },
  ],
};

const DOCUMENTS: DocumentsPart = {
  total: 2,
  designs: [
    {
      documentId: WHITEPAPER_ID,
      name: "whitepaper",
      label: "Whitepaper",
      version: "1.4.0",
      family: "whitepaper",
      contents: true,
      pages: [
        { kind: "cover", label: "Cover" },
        { kind: "contents", label: "Contents" },
        { kind: "chapter", label: "Chapter" },
        { kind: "closing", label: "Closing" },
      ],
      parts: [
        {
          id: "cover-logo",
          label: "Logo",
          content: "logo",
          piece: "logo",
          on: "cover",
          anchor: "top-left",
          size: 40,
          bleed: false,
          rect: null,
        },
        {
          id: "cover-art",
          label: "Cover art",
          content: "art",
          piece: "wave",
          on: "cover",
          anchor: null,
          size: null,
          bleed: true,
          rect: null,
        },
      ],
      usage: { documents: null, assets: [] },
    },
    {
      documentId: PLAIN_ID,
      name: "plain",
      label: "Plain",
      version: "1.4.0",
      family: "plain",
      contents: false,
      pages: [
        { kind: "cover", label: "Cover" },
        { kind: "chapter", label: "Chapter" },
      ],
      parts: [],
      usage: { documents: null, assets: [] },
    },
  ],
};

const pair = (light: string, dark: string) => ({ light, dark });

const DIAGRAMS: DiagramsPart = {
  lens: "technical",
  authored: true,
  nodes: [
    {
      id: "hero",
      label: "Key part",
      fill: pair("#272e38", "#c9d85a"),
      text: pair("#ffffff", "#272e38"),
    },
    {
      id: "other",
      label: "Other part",
      fill: pair("#f2f3f5", "#2f3742"),
      text: pair("#3d434b", "#e8eaed"),
    },
  ],
  flows: [
    {
      id: "data",
      label: "Data flow",
      stroke: pair("#3d434b", "#e8eaed"),
      width: 2,
      dash: "none",
      marker: "arrow",
    },
    {
      id: "control",
      label: "Control flow",
      stroke: pair("#1e6fa8", "#5aa9e0"),
      width: 1.5,
      dash: "6 4",
      marker: "arrow",
    },
  ],
  zones: {
    fill: pair("#f2f3f5", "#2f3742"),
    radius: 8,
    accentHeight: 4,
    accents: [
      { id: "accent", label: "Accent", colour: pair("#4f5a00", "#c9d85a") },
      { id: "accent-2", label: "Accent 2", colour: pair("#1e6fa8", "#5aa9e0") },
    ],
  },
  infrastructure: {
    fill: pair("#e6e8eb", "#2f3742"),
    text: pair("#3d434b", "#aab0b8"),
  },
  counts: { nodes: 2, flows: 2, zones: 2, infrastructure: 1 },
};

/** The base system: no story or document design, the built-in diagram look. */
const BASE_DIAGRAMS: DiagramsPart = { ...DIAGRAMS, authored: false };

export const FIXTURE_CORPORATE: DesignSystem = {
  id: FIXTURE_CORPORATE_ID,
  name: "corporate",
  label: "Corporate",
  description:
    "The look for customer decks, whitepapers and architecture diagrams. Default for new work.",
  version: "1.4.0",
  publicationId: "7a2e3d45-6c8f-4ba1-9d23-4e5f60718293",
  official: true,
  lives: { area: "design", folderId: null, path: ["Design"] },
  isDefault: true,
  owners: [ANNA, LUCA],
  lastPublished: { by: ANNA, at: "2026-12-17T09:30:00.000Z" },
  board: {
    swatches: [
      { role: "brand.surface-dark", light: "#272e38", dark: "#272e38" },
      { role: "brand.accent", light: "#4f5a00", dark: "#c9d85a" },
      { role: "brand.highlight", light: "#d0e268", dark: "#d0e268" },
      { role: "brand.accent-2", light: "#1e6fa8", dark: "#5aa9e0" },
      { role: "brand.surface-quiet", light: "#f2f3f5", dark: "#2f3742" },
      { role: "brand.ink", light: "#3d434b", dark: "#e8eaed" },
    ],
    font: "Source Sans 3",
    counts: { colours: 16, fonts: 2, artwork: 16 },
  },
  members: [
    {
      kind: "theme",
      documentId: "8b3f4e56-7d90-4cb2-8e34-5f60718293a4",
      name: "corporate",
      label: "Corporate",
      version: "1.4.0",
      publicationId: "7a2e3d45-6c8f-4ba1-9d23-4e5f60718293",
    },
    {
      kind: "story-template",
      documentId: "9c405f67-8ea1-4dc3-9f45-60718293a4b5",
      name: "corporate-story",
      label: "Corporate story",
      version: "1.4.0",
      publicationId: "7a2e3d45-6c8f-4ba1-9d23-4e5f60718293",
    },
    {
      kind: "document-design",
      documentId: "ad516078-9fb2-4ed4-8056-718293a4b5c6",
      name: "whitepaper",
      label: "Whitepaper",
      version: "1.4.0",
      publicationId: "7a2e3d45-6c8f-4ba1-9d23-4e5f60718293",
    },
    {
      kind: "document-design",
      documentId: PLAIN_ID,
      name: "plain",
      label: "Plain",
      version: "1.4.0",
      publicationId: "7a2e3d45-6c8f-4ba1-9d23-4e5f60718293",
    },
  ],
  colours: COLOURS,
  type: TYPE,
  artwork: ARTWORK,
  logos: LOGOS,
  slides: SLIDES,
  documents: DOCUMENTS,
  diagrams: DIAGRAMS,
  contrast: [
    {
      role: "diagram.hero",
      on: "diagram.ground",
      kind: "graphic",
      scheme: "light",
      ratio: 2.8,
      threshold: 3,
      passes: false,
    },
    {
      role: "brand.ink",
      on: "brand.surface",
      kind: "text",
      scheme: "light",
      ratio: 9.8,
      threshold: 4.5,
      passes: true,
    },
  ],
  health: [
    {
      id: "contrast",
      status: "ok",
      text: "15 of 16 colour pairs pass",
      action: null,
    },
    {
      id: "contrast:diagram.hero:diagram.ground:light",
      status: "warning",
      text: "Infrastructure on Ground is 2.8:1 (graphics need 3:1)",
      action: { kind: "fix-in-draft", page: "colours" },
    },
    {
      id: "fonts",
      status: "ok",
      text: "Fonts embedded in exports",
      action: null,
    },
    {
      id: "adoption",
      status: "ok",
      text: "142 assets use 1.4, 6 still on 1.3",
      action: { kind: "open", page: "usage" },
    },
  ],
  usage: {
    total: 142,
    byVersion: [
      { version: "1.4.0", count: 136, current: true },
      { version: "1.3.0", count: 6, current: false },
    ],
    byKind: [
      { kind: "diagram", count: 90 },
      { kind: "story", count: 31 },
      { kind: "document", count: 21 },
    ],
  },
  counts: { slideLayouts: 13, documentDesigns: 2, storyDesigns: 1 },
};

export const FIXTURE_BASE: DesignSystem = {
  id: "base",
  name: "base",
  label: "Base",
  description: null,
  version: null,
  publicationId: null,
  official: true,
  lives: { area: "built-in", folderId: null, path: [] },
  isDefault: false,
  owners: [],
  lastPublished: null,
  board: {
    swatches: [
      { role: "brand.surface", light: "#ffffff", dark: "#1c2128" },
      { role: "brand.surface-quiet", light: "#e6e8eb", dark: "#2f3742" },
      { role: "brand.ink", light: "#1f2328", dark: "#e8eaed" },
      { role: "brand.ink-muted", light: "#5f6670", dark: "#aab0b8" },
      { role: "brand.accent", light: "#2f6db5", dark: "#6aa6e8" },
    ],
    font: null,
    counts: { colours: 5, fonts: 1, artwork: 0 },
  },
  members: [],
  colours: {
    families: [],
    pairs: { inks: [], grounds: [], cells: [] },
    base: null,
  },
  type: {
    families: [],
    surfaces: ["slides", "documents", "diagrams"],
    scale: [],
  },
  artwork: { total: 0, kinds: [] },
  logos: { light: null, dark: null, others: [], ...LOGO_RULES },
  slides: { layoutCount: 0, designs: [] },
  documents: { designs: [], total: 0 },
  diagrams: BASE_DIAGRAMS,
  contrast: [],
  health: [],
  usage: { total: 4, byVersion: [], byKind: [{ kind: "diagram", count: 4 }] },
  counts: { slideLayouts: 0, documentDesigns: 0, storyDesigns: 0 },
};

const summary = ({
  members: _members,
  colours: _colours,
  type: _type,
  artwork: _artwork,
  logos: _logos,
  slides: _slides,
  documents: _documents,
  diagrams: _diagrams,
  contrast: _contrast,
  health: _health,
  counts: _counts,
  usage,
  ...rest
}: DesignSystem) => ({ ...rest, usage: { total: usage.total } });

export const FIXTURE_DESIGN_SYSTEMS: DesignSystemList = {
  systems: [summary(FIXTURE_CORPORATE), summary(FIXTURE_BASE)],
};

/** DG-619: the same systems by name only, as `GET /api/v1/design-systems?view=names` answers. */
export const FIXTURE_DESIGN_SYSTEM_NAMES: DesignSystemNames = {
  systems: FIXTURE_DESIGN_SYSTEMS.systems.map(
    ({ id, name, label, official, isDefault }) => ({
      id,
      name,
      label,
      official,
      isDefault,
    }),
  ),
};

/** The fixture's `GET /api/v1/design-systems/{system}`. */
export function fixtureDesignSystem(id: string): DesignSystem | null {
  return (
    [FIXTURE_CORPORATE, FIXTURE_BASE].find((entry) => entry.id === id) ?? null
  );
}
