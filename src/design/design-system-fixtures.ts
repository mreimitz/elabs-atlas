/**
 * DG-603: typed fixtures of the design system read model (`GET /api/v1/design-systems`), for the
 * unit tests and the prototype harness. Generic names only: the "Corporate" official default
 * system (16 colours, 2 fonts, one failing contrast pair, 2 owners) and the built-in base.
 */
import type { DesignSystem, DesignSystemList } from "../managed/guards";

export const FIXTURE_CORPORATE_ID = "6f1d2c34-5b7e-4a90-8c12-3d4e5f60718a";
const ANNA = {
  id: "00000000-0000-4000-8000-0000000000a1",
  displayName: "Anna Keller",
};
const LUCA = {
  id: "00000000-0000-4000-8000-0000000000a2",
  displayName: "Luca Brunner",
};

const COLOURS: DesignSystem["colours"] = [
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
  ],
  colours: COLOURS,
  type: [
    {
      role: "heading",
      family: "Source Sans 3",
      weights: [600],
      embedded: true,
    },
    { role: "body", family: "Source Sans 3", weights: [400], embedded: true },
  ],
  logos: [
    {
      id: "logo-light",
      ground: "light",
      label: "Northwind",
      url: `/api/v1/design-systems/${FIXTURE_CORPORATE_ID}/logos/logo-light`,
    },
    {
      id: "logo-dark",
      ground: "dark",
      label: "Northwind",
      url: `/api/v1/design-systems/${FIXTURE_CORPORATE_ID}/logos/logo-dark`,
    },
  ],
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
  colours: [],
  type: [],
  logos: [],
  contrast: [],
  health: [],
  usage: { total: 4, byVersion: [], byKind: [{ kind: "diagram", count: 4 }] },
  counts: { slideLayouts: 0, documentDesigns: 0, storyDesigns: 0 },
};

const summary = ({
  members: _members,
  colours: _colours,
  type: _type,
  logos: _logos,
  contrast: _contrast,
  health: _health,
  counts: _counts,
  usage,
  ...rest
}: DesignSystem) => ({ ...rest, usage: { total: usage.total } });

export const FIXTURE_DESIGN_SYSTEMS: DesignSystemList = {
  systems: [summary(FIXTURE_CORPORATE), summary(FIXTURE_BASE)],
};

/** The fixture's `GET /api/v1/design-systems/{system}`. */
export function fixtureDesignSystem(id: string): DesignSystem | null {
  return (
    [FIXTURE_CORPORATE, FIXTURE_BASE].find((entry) => entry.id === id) ?? null
  );
}
