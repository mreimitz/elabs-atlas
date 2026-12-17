/**
 * DG-322: fixture data for the Design area prototype. Later items (DG-323 onward) replace this
 * module with the design store's client; the screens read only the shapes declared here and in
 * `design-model.ts`. Values follow concept RS-27 §3.3 (the corporate brand table) and §3.4.
 */
import type {
  RoleDefinition,
  StoryDesignModel,
  ThemeDraft,
  ThemeLayer,
  VersionStatus,
} from "./design-model";
import type { DocumentOverrides } from "./document-design-model";
import ART_COVER_A from "./fixture-art/placeholder-cover-a.svg?no-inline";
import ART_COVER_C from "./fixture-art/placeholder-cover-c.svg?no-inline";
import ART_COVER_D from "./fixture-art/placeholder-cover-d.svg?no-inline";
import ART_LOGO from "./fixture-art/placeholder-logo.svg?no-inline";
import ART_LOGO_INVERSE from "./fixture-art/placeholder-logo-inverse.svg?no-inline";

/**
 * DG-328: the placeholder pictures are the prototype's (`pnpm dev`, the design harness); a
 * production build drops them (`import.meta.env.DEV` is false there, so the imports go unused),
 * and they never ship with hosted Atlas, which draws its own catalog's artwork.
 */
const DEV_ART = import.meta.env.DEV;

export interface Person {
  /** A subject id; fixtures use ids no avatar exists for, so PersonAvatar shows initials. */
  id: string;
  name: string;
}

export const PEOPLE = {
  dana: { id: "00000000-0000-4000-8000-0000000000d1", name: "Dana Reyes" },
  sam: { id: "00000000-0000-4000-8000-0000000000d2", name: "Sam Okafor" },
  lee: { id: "00000000-0000-4000-8000-0000000000d3", name: "Lee Park" },
  mira: { id: "00000000-0000-4000-8000-0000000000d4", name: "Mira Holm" },
  theo: { id: "00000000-0000-4000-8000-0000000000d5", name: "Theo Brandt" },
} satisfies Record<string, Person>;

export const DESIGN_OWNERS: readonly { person: Person; scope: string }[] = [
  { person: PEOPLE.dana, scope: "All designs" },
  { person: PEOPLE.sam, scope: "Story designs" },
];

const brand = (
  key: string,
  label: string,
  hint: string,
  readOn?: RoleDefinition["readOn"],
): RoleDefinition => ({
  id: `brand.${key}`,
  group: "brand",
  key,
  label,
  hint,
  ...(readOn ? { readOn } : {}),
});

const follows = (
  group: Exclude<RoleDefinition["group"], "brand">,
  key: string,
  label: string,
  hint: string,
  follow: string | null,
  readOn?: RoleDefinition["readOn"],
): RoleDefinition => ({
  id: `${group}.${key}`,
  group,
  key,
  label,
  hint,
  ...(follow ? { follows: follow } : {}),
  ...(readOn ? { readOn } : {}),
});

const onSurface = (kind: "text" | "large" | "graphic" = "text") => ({
  role: "brand.surface",
  kind,
});

export const ROLES: readonly RoleDefinition[] = [
  brand("surface", "Surface", "Pages and slide backgrounds"),
  brand(
    "surface-alt",
    "Surface, quiet",
    "Bands, table stripes, diagram ground",
  ),
  brand("surface-dark", "Surface, dark", "Cover and section slides"),
  brand(
    "surface-dark-deep",
    "Surface, dark deep",
    "Gradient end on dark slides",
  ),
  brand("ink", "Ink", "Body text", onSurface()),
  brand("ink-strong", "Ink, strong", "Headings", onSurface()),
  brand("ink-inverse", "Ink on dark", "Text on dark surfaces", {
    role: "brand.surface-dark",
    kind: "text",
  }),
  brand("muted", "Muted", "Captions and footers", onSurface()),
  brand(
    "accent",
    "Accent",
    "Rules, bullets, the one highlight",
    onSurface("graphic"),
  ),
  brand("accent-strong", "Accent, strong", "Accent used as text", onSurface()),
  brand("accent-2", "Second accent", "Supporting shapes", onSurface("graphic")),
  brand(
    "accent-2-ink",
    "Second accent as text",
    "Labels on light",
    onSurface(),
  ),
  brand("highlight", "Highlight", "Marks on dark", {
    role: "brand.surface-dark",
    kind: "graphic",
  }),
  brand("contrast", "Contrast", "A third, rare colour", onSurface("graphic")),
  brand("link", "Link", "Links in documents", onSurface()),
  brand("link-visited", "Link, visited", "Visited links", onSurface()),

  follows(
    "slide",
    "background",
    "Background",
    "Content slides",
    "brand.surface",
  ),
  follows("slide", "title", "Title", "Slide titles", "brand.ink-strong", {
    role: "slide.background",
    kind: "large",
  }),
  follows("slide", "body", "Body", "Slide text", "brand.ink", {
    role: "slide.background",
    kind: "text",
  }),
  follows("slide", "rule", "Rule", "The line under a title", "brand.accent", {
    role: "slide.background",
    kind: "graphic",
  }),
  follows(
    "slide",
    "dark-background",
    "Dark background",
    "Cover and divider",
    "brand.surface-dark",
  ),
  follows(
    "slide",
    "dark-title",
    "Title on dark",
    "Cover titles",
    "brand.ink-inverse",
    {
      role: "slide.dark-background",
      kind: "large",
    },
  ),
  follows(
    "slide",
    "footer",
    "Footer",
    "Footer and page number",
    "brand.muted",
    {
      role: "slide.background",
      kind: "text",
    },
  ),

  follows("document", "page", "Page", "The page itself", "brand.surface"),
  follows(
    "document",
    "heading-1",
    "Heading 1",
    "Document title",
    "brand.ink-strong",
    {
      role: "document.page",
      kind: "large",
    },
  ),
  follows(
    "document",
    "heading-2",
    "Heading 2",
    "Section headings",
    "brand.accent",
    {
      role: "document.page",
      kind: "large",
    },
  ),
  follows(
    "document",
    "heading-3",
    "Heading 3",
    "Sub-sections",
    "brand.ink-strong",
    {
      role: "document.page",
      kind: "text",
    },
  ),
  follows("document", "body", "Body", "Running text", "brand.ink", {
    role: "document.page",
    kind: "text",
  }),
  follows(
    "document",
    "table-header",
    "Table header",
    "Header row fill",
    "brand.accent",
  ),
  follows("document", "bullet", "Bullet", "List markers", "brand.accent", {
    role: "document.page",
    kind: "graphic",
  }),
  follows(
    "document",
    "band",
    "Band",
    "Full-width callout band",
    "brand.surface-dark",
  ),

  follows(
    "diagram",
    "ground",
    "Ground",
    "Behind the diagram",
    "brand.surface-alt",
  ),
  follows(
    "diagram",
    "hero",
    "Hero",
    "The part the story is about",
    "brand.accent",
    {
      role: "diagram.ground",
      kind: "graphic",
    },
  ),
  follows(
    "diagram",
    "other",
    "Other parts",
    "Everything else",
    "brand.accent-2",
    {
      role: "diagram.ground",
      kind: "graphic",
    },
  ),
  follows("diagram", "zone", "Zone", "Group backgrounds", "brand.surface"),
  follows(
    "diagram",
    "pill",
    "Pill",
    "Step and count badges",
    "brand.surface-dark",
  ),
  follows(
    "diagram",
    "pill-ink",
    "Pill text",
    "Text in pills",
    "brand.ink-inverse",
    {
      role: "diagram.pill",
      kind: "text",
    },
  ),
  follows(
    "diagram",
    "typography",
    "Labels",
    "Node and edge labels",
    "brand.ink",
    {
      role: "diagram.ground",
      kind: "text",
    },
  ),
  follows(
    "diagram",
    "muted",
    "Muted lines",
    "Edges and outlines",
    "brand.muted",
    {
      role: "diagram.ground",
      kind: "graphic",
    },
  ),
  // DG-415: the fill of infrastructure tiles and layer label cells (`fill: infra`).
  follows(
    "diagram",
    "infra",
    "Infrastructure",
    "Infrastructure fills and layer label cells",
    "brand.accent-2",
    {
      role: "diagram.ground",
      kind: "graphic",
    },
  ),

  follows(
    "illustration",
    "paper",
    "Paper",
    "Figure background",
    "brand.surface",
  ),
  follows("illustration", "wash", "Wash", "Soft fills", null),
  follows(
    "illustration",
    "ink",
    "Ink",
    "Outlines and text",
    "brand.ink-strong",
    {
      role: "illustration.paper",
      kind: "graphic",
    },
  ),
  follows(
    "illustration",
    "ink-faint",
    "Ink, faint",
    "Secondary lines",
    "brand.muted",
  ),
  follows("illustration", "accent", "Accent", "The subject", "brand.accent", {
    role: "illustration.paper",
    kind: "graphic",
  }),
  // Owner decision 2026-11-10: on Illustrations, Ink, Accent and Second accent carry the 3:1
  // check against the paper; Ink, faint (secondary lines) stays unchecked.
  follows(
    "illustration",
    "accent-2",
    "Second accent",
    "Supporting subject",
    null,
    { role: "illustration.paper", kind: "graphic" },
  ),
  follows("illustration", "shade", "Shade", "Shadows and depth", null),
];

/** The shipped base: derived from the application theme (H9); read-only. */
const BASE: ThemeLayer = {
  name: "base",
  label: "Base",
  version: "1.0.0",
  extends: null,
  values: {
    "brand.surface": { light: "#FFFFFF", dark: "#141414" },
    "brand.surface-alt": { light: "#F5F5F5", dark: "#1E1E1E" },
    "brand.surface-dark": { light: "#262626", dark: "#0A0A0A" },
    "brand.surface-dark-deep": { light: "#141414", dark: "#000000" },
    "brand.ink": { light: "#404040", dark: "#D4D4D4" },
    "brand.ink-strong": { light: "#1A1A1A", dark: "#FAFAFA" },
    "brand.ink-inverse": { light: "#FFFFFF", dark: "#FFFFFF" },
    "brand.muted": { light: "#6B6B6B", dark: "#A3A3A3" },
    "brand.accent": { light: "#009845", dark: "#3DBE73" },
    "brand.accent-strong": { light: "#007A38", dark: "#5FD08F" },
    "brand.accent-2": { light: "#006580", dark: "#3FA9C4" },
    "brand.accent-2-ink": { light: "#1C758D", dark: "#7CC4D6" },
    "brand.highlight": { light: "#10CFC9", dark: "#10CFC9" },
    "brand.contrast": { light: "#93579C", dark: "#C08BC8" },
    "brand.link": { light: "#006580", dark: "#7CC4D6" },
    "brand.link-visited": { light: "#545659", dark: "#B5B5B5" },
    "illustration.wash": { light: "#EEF2F1", dark: "#1F2725" },
    "illustration.accent-2": { light: "#0A8F8B", dark: "#2BB8B3" },
    "illustration.shade": { light: "#E3E8E7", dark: "#2A3331" },
  },
};

/** The tenant default: the corporate brand table (§3.3). Overrides only. */
const CORPORATE: ThemeLayer = {
  name: "corporate",
  label: "Corporate",
  version: "1.2.0",
  extends: "base",
  values: {
    "brand.surface": { dark: "#0E1824" },
    "brand.surface-alt": { light: "#F6F7F8", dark: "#152230" },
    "brand.surface-dark": { light: "#19416C", dark: "#0B2340" },
    "brand.surface-dark-deep": { light: "#0F2D4F", dark: "#06172B" },
    "brand.ink": { light: "#545659", dark: "#C9D1D9" },
    "brand.ink-strong": { light: "#19416C", dark: "#E6EEF6" },
    "brand.muted": { light: "#A9B3B6", dark: "#8794A0" },
    "brand.link": { light: "#19406C", dark: "#9CC2E8" },
    "brand.link-visited": { light: "#2D3543", dark: "#B9C3CE" },
  },
};

/** A campaign theme: changes the accent, follows Corporate for everything else. */
const EVENT: ThemeLayer = {
  name: "event",
  label: "Summit 2026",
  version: "1.0.0",
  extends: "corporate",
  values: {
    "brand.accent": { light: "#7B2D8E", dark: "#B784C6" },
    "brand.accent-strong": { light: "#5E1F6E", dark: "#CFA6DB" },
  },
};

export const THEMES: readonly ThemeLayer[] = [BASE, CORPORATE, EVENT];

/** The draft a theme editor opens on (the filled state): the event theme's accent, brighter. */
export const THEME_SEED_DRAFTS: Readonly<Record<string, ThemeDraft>> = {
  event: { "brand.accent": { light: "#8A35A0", dark: "#C69AD3" } },
};

/** What a colleague published while a theme draft was open (the conflict state). */
export const THEME_CONFLICT_THEIRS: ThemeDraft = {
  "brand.accent": { light: "#6E2680" },
  "brand.highlight": { light: "#F2B8FF" },
};

/** The example in the hex field's error ("like #19416C"): the corporate accent. */
export const HEX_EXAMPLE = "#19416C";

export interface VersionEntry {
  version: string;
  status: VersionStatus;
  by: Person;
  when: string;
  note: string;
}

export interface ThemeSummary {
  name: string;
  isDefault: boolean;
  /** How much content uses it; absent when the source cannot count it (hosted, DG-325). */
  usage?: { stories: number; documents: number; pinned: number };
  versions: VersionEntry[];
  /** A draft in progress, by whom. */
  draft?: { by: Person; since: string };
}

export const THEME_SUMMARIES: readonly ThemeSummary[] = [
  {
    name: "corporate",
    isDefault: true,
    usage: { stories: 42, documents: 18, pinned: 7 },
    versions: [
      {
        version: "1.2.0",
        status: "published",
        by: PEOPLE.dana,
        when: "12 Oct",
        note: "Darker dark scheme surfaces for projector rooms.",
      },
      {
        version: "1.1.0",
        status: "published",
        by: PEOPLE.dana,
        when: "3 Sep",
        note: "Link colours follow the brand guide.",
      },
      {
        version: "1.0.0",
        status: "published",
        by: PEOPLE.sam,
        when: "21 Jul",
        note: "First corporate theme.",
      },
    ],
  },
  {
    name: "event",
    isDefault: false,
    usage: { stories: 6, documents: 1, pinned: 2 },
    draft: { by: PEOPLE.lee, since: "Today, 09:40" },
    versions: [
      {
        version: "1.0.0",
        status: "published",
        by: PEOPLE.lee,
        when: "28 Oct",
        note: "Summit purple on the corporate theme.",
      },
    ],
  },
];

export interface DesignProposal {
  id: string;
  kind: "theme" | "story-design" | "document-design" | "theme-package";
  subject: string;
  version: string;
  by: Person;
  when: string;
  summary: string;
  changes: number;
}

export const PROPOSALS: readonly DesignProposal[] = [
  {
    id: "p-event-1-1",
    kind: "theme",
    subject: "Summit 2026",
    version: "1.1.0",
    by: PEOPLE.lee,
    when: "2 h ago",
    summary: "Lighter accent so dark slides read on the main stage screen.",
    changes: 3,
  },
  {
    id: "p-corporate-1-5",
    kind: "story-design",
    subject: "Corporate",
    version: "1.5.0",
    by: PEOPLE.sam,
    when: "Yesterday",
    summary: "Wider footer and a new two-picture layout.",
    changes: 2,
  },
];

export interface ArtworkPiece {
  id: string;
  label: string;
  src: string;
  kind: "Cover" | "Divider" | "Logo" | "Line art" | "Band" | "Wash";
  /** Layouts that place it; absent when the source cannot count them (hosted, DG-325). */
  usedBy?: number;
  /** The ground the piece is drawn for: a light piece shows on the theme's dark surface. */
  ground?: "light" | "dark";
  /** Where it lands on a slide, from the catalog; drives its pin in the tile. */
  anchor?: string;
  /** A panel's share of slide width; absent when the piece fills its tile. */
  panelShare?: number;
  /** Every slide draws it mirrored; the file holds it the other way round. */
  mirrored?: boolean;
}

export const ARTWORK: readonly ArtworkPiece[] = [
  {
    id: "cover-a",
    label: "Cover, harbour",
    src: DEV_ART ? ART_COVER_A : "",
    kind: "Cover",
    usedBy: 12,
    anchor: "right-middle",
  },
  {
    id: "cover-c",
    label: "Cover, contour",
    src: DEV_ART ? ART_COVER_C : "",
    kind: "Cover",
    usedBy: 9,
    anchor: "right-middle",
    panelShare: 0.48,
  },
  {
    id: "cover-d",
    label: "Cover, arcs",
    src: DEV_ART ? ART_COVER_D : "",
    kind: "Cover",
    usedBy: 4,
    ground: "dark",
    anchor: "right-middle",
  },
  {
    id: "logo",
    label: "Logo",
    src: DEV_ART ? ART_LOGO : "",
    kind: "Logo",
    usedBy: 48,
    anchor: "bottom-left",
  },
  {
    id: "logo-inverse",
    label: "Logo on dark",
    src: DEV_ART ? ART_LOGO_INVERSE : "",
    kind: "Logo",
    usedBy: 48,
    ground: "dark",
    anchor: "bottom-left",
  },
  {
    id: "swoosh",
    label: "Swoosh",
    src: "/icons/design/swoosh.svg",
    kind: "Line art",
    usedBy: 21,
    anchor: "behind-next",
  },
  {
    id: "streak",
    label: "Streak",
    src: "/icons/design/streak-left.svg",
    kind: "Line art",
    usedBy: 15,
    anchor: "left-middle",
  },
  {
    id: "wash",
    label: "Corner wash",
    src: "/icons/design/wash-corner.svg",
    kind: "Wash",
    usedBy: 30,
    anchor: "top-right",
    panelShare: 0.6,
  },
];

export interface StoryDesignSummary {
  /** Exact published YAML, needed by the shared waiting-screen slide editor. */
  source?: string;
  name: string;
  label: string;
  version: string;
  theme: string;
  isDefault: boolean;
  /** Stories drawn with it; absent when the source cannot count them (hosted, DG-325). */
  usedBy?: number;
  versions: VersionEntry[];
  model: StoryDesignModel;
  /** The layout its read screen opens on; the first layout when absent. */
  opensOn?: string;
}

const MASTER = [
  {
    id: "logo",
    kind: "logo",
    label: "Logo",
    rect: { x: 1680, y: 56, w: 176, h: 56 },
  },
  {
    id: "art",
    kind: "art",
    label: "Corner art",
    rect: { x: 1344, y: 0, w: 576, h: 300 },
  },
  {
    id: "footer",
    kind: "footer",
    label: "Footer",
    rect: { x: 96, y: 1000, w: 960, h: 32 },
  },
  {
    id: "confidentiality",
    kind: "confidentiality",
    label: "Confidentiality",
    rect: { x: 1200, y: 1000, w: 480, h: 32 },
  },
  {
    id: "page-number",
    kind: "page-number",
    label: "Page number",
    rect: { x: 1760, y: 1000, w: 64, h: 32 },
  },
] as const satisfies StoryDesignModel["master"];

const cloneZones = <T extends { rect: object }>(zones: readonly T[]) =>
  zones.map((zone) => ({ ...zone, rect: { ...zone.rect } }));

const CORPORATE_LAYOUTS: StoryDesignModel["layouts"] = [
  {
    name: "cover",
    title: "Cover",
    dark: true,
    regions: [
      {
        id: "title",
        kind: "title",
        label: "Title",
        rect: { x: 96, y: 400, w: 1100, h: 200 },
      },
      {
        id: "subtitle",
        kind: "subtitle",
        label: "Subtitle",
        rect: { x: 96, y: 620, w: 1100, h: 80 },
      },
    ],
  },
  {
    name: "title-content",
    title: "Title and content",
    regions: [
      {
        id: "title",
        kind: "title",
        label: "Title",
        rect: { x: 96, y: 120, w: 1200, h: 120 },
      },
      {
        id: "body",
        kind: "body",
        label: "Body",
        rect: { x: 96, y: 280, w: 1728, h: 660 },
      },
    ],
  },
  {
    name: "two-column",
    title: "Two columns",
    regions: [
      {
        id: "title",
        kind: "title",
        label: "Title",
        rect: { x: 96, y: 120, w: 1200, h: 120 },
      },
      {
        id: "left",
        kind: "body",
        label: "Left column",
        rect: { x: 96, y: 280, w: 840, h: 660 },
      },
      {
        id: "right",
        kind: "body",
        label: "Right column",
        rect: { x: 984, y: 280, w: 840, h: 660 },
      },
    ],
  },
  {
    name: "picture-right",
    title: "Text and picture",
    regions: [
      {
        id: "title",
        kind: "title",
        label: "Title",
        rect: { x: 96, y: 120, w: 840, h: 120 },
      },
      {
        id: "body",
        kind: "body",
        label: "Body",
        rect: { x: 96, y: 280, w: 840, h: 660 },
      },
      {
        id: "media",
        kind: "media",
        label: "Picture",
        rect: { x: 1008, y: 120, w: 816, h: 820 },
      },
    ],
  },
  {
    name: "section",
    title: "Section divider",
    dark: true,
    regions: [
      {
        id: "title",
        kind: "title",
        label: "Section title",
        rect: { x: 96, y: 460, w: 1300, h: 160 },
      },
    ],
  },
];

export const STORY_DESIGNS: readonly StoryDesignSummary[] = [
  {
    name: "corporate",
    label: "Corporate",
    version: "1.4.0",
    theme: "corporate",
    isDefault: true,
    usedBy: 38,
    opensOn: "two-column",
    versions: [
      {
        version: "1.4.0",
        status: "published",
        by: PEOPLE.sam,
        when: "30 Oct",
        note: "Picture layout gets a full-height picture.",
      },
      {
        version: "1.3.0",
        status: "published",
        by: PEOPLE.sam,
        when: "2 Oct",
        note: "Confidentiality line on every slide.",
      },
      {
        version: "1.0.0",
        status: "published",
        by: PEOPLE.dana,
        when: "21 Jul",
        note: "First corporate story design.",
      },
    ],
    model: { master: cloneZones(MASTER), layouts: CORPORATE_LAYOUTS },
  },
  {
    name: "summit",
    label: "Summit 2026",
    version: "1.0.0",
    theme: "event",
    isDefault: false,
    usedBy: 6,
    opensOn: "two-column",
    versions: [
      {
        version: "1.0.0",
        status: "published",
        by: PEOPLE.lee,
        when: "28 Oct",
        note: "Stage layouts for the summit.",
      },
    ],
    model: {
      master: cloneZones(MASTER).filter(
        (zone) => zone.id !== "confidentiality",
      ),
      layouts: CORPORATE_LAYOUTS.filter((layout) =>
        ["cover", "title-content", "section"].includes(layout.name),
      ),
    },
  },
];

/** DG-325: one stored zone of a document design (schema/document-design.v1 `zones`). */
export interface DocumentZoneLook {
  id: string;
  /** What it places: the theme's logo, a catalog artwork piece, or a text. */
  content: "logo" | "art" | "text";
  /** The artwork's catalog slug, the logo's name or the text's kind (`page-number`). */
  piece?: string;
  /** The pages it is on: `cover`, `chapter`, `every`. */
  on: string;
  anchor?: string;
  /** Its width as a share of the page width. */
  size?: number;
  bleed?: boolean;
  /** An explicit place, in shares of the page. */
  rect?: { x: number; y: number; w: number; h: number };
}

/** DG-325: what a stored document design sets, drawn by `document-look.tsx`. */
export interface DocumentLook {
  family: string;
  contents: boolean;
  zones: DocumentZoneLook[];
}

export interface DocumentDesignSummary {
  name: string;
  label: string;
  version: string;
  theme: string;
  isDefault: boolean;
  /** Documents drawn with it; absent when the source cannot count them (hosted, DG-325). */
  usedBy?: number;
  settings: { label: string; value: string }[];
  /** The stored design's pages and zones (DG-328: the editor moves them). */
  look?: DocumentLook;
  /** DG-328: what the design sets over its theme (schema `overrides`); absent: nothing. */
  overrides?: DocumentOverrides;
}

/**
 * What a colleague published while a document design's draft was open (the conflict state), as
 * the editor's flat settings (`document-design-model.ts`).
 */
export const DOCUMENT_CONFLICT_THEIRS: Readonly<Record<string, string>> = {
  "colour:brand.accent": "#0B6B3A",
  "zone:cover-art": "0.4,0,0.6,0.42",
};

export const DOCUMENT_DESIGNS: readonly DocumentDesignSummary[] = [
  {
    name: "plain",
    label: "Plain",
    version: "1.1.0",
    theme: "corporate",
    isDefault: true,
    usedBy: 18,
    overrides: {
      colours: { "brand.accent": "#C2410C" },
      fonts: { body: "Inter" },
    },
    look: {
      family: "plain",
      contents: true,
      zones: [
        {
          id: "cover-logo",
          content: "logo",
          on: "cover",
          anchor: "top-left",
          size: 0.2,
        },
        {
          id: "cover-art",
          content: "art",
          piece: "cover-c",
          on: "cover",
          rect: { x: 0.45, y: 0, w: 0.55, h: 0.4 },
        },
        {
          id: "chapter-art",
          content: "art",
          piece: "swoosh",
          on: "chapter",
          anchor: "top-right",
          size: 0.3,
        },
      ],
    },
    settings: [
      { label: "Page", value: "A4, portrait" },
      { label: "Margins", value: "25 mm" },
      { label: "Heading numbers", value: "Off" },
      { label: "Header", value: "Logo, right" },
      { label: "Footer", value: "Title and page number" },
    ],
  },
  {
    name: "whitepaper",
    label: "Whitepaper",
    version: "1.0.0",
    theme: "corporate",
    isDefault: false,
    usedBy: 4,
    look: {
      family: "whitepaper",
      contents: true,
      zones: [
        {
          id: "cover-logo",
          content: "logo",
          on: "cover",
          rect: { x: 0.086, y: 0.05, w: 0.2, h: 0.06 },
        },
        {
          id: "cover-art",
          content: "art",
          piece: "cover-a",
          on: "cover",
          rect: { x: 0, y: 0.55, w: 1, h: 0.45 },
          bleed: true,
        },
        {
          id: "chapter-art",
          content: "art",
          piece: "wash",
          on: "chapter",
          rect: { x: 0.7, y: 0, w: 0.3, h: 0.2 },
        },
      ],
    },
    settings: [
      { label: "Page", value: "Letter, portrait" },
      { label: "Margins", value: "22 mm" },
      { label: "Heading numbers", value: "1.1, 1.2, …" },
      { label: "Header", value: "Band with title" },
      { label: "Footer", value: "Confidentiality and page number" },
    ],
  },
];

/** The accent a prototype draft already holds in the conflict and part-failure states. */
export const DOCUMENT_DRAFT_ACCENT = "#7C3AED";
