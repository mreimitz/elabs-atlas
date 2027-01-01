/**
 * DG-603: what the Design home and a design system's overview draw, mapped from the read model
 * (`GET /api/v1/design-systems[/{system}]`), and the address logic of the design system routes:
 * which former address goes where, and which existing screen holds each page until the page
 * itself is built (DG-604 to DG-607). Pure: no React, so the tests run it as it is.
 */
import type {
  DesignAreaPackage,
  DesignHealthItem,
  DesignSystem,
  ShownDesignSystem,
  DesignSystemSummary,
} from "../managed/guards";
import {
  BASE_DESIGN_SYSTEM,
  DESIGN_PAGES,
  UNFILED_DESIGN_SYSTEM,
  type DesignPage,
  type DesignSection,
} from "../routes/use-hash";
import { TRASH_COPY } from "../shell/copy";
import type { DesignRoute } from "./design-shared";

/** The `#m/design…` route, as the router names it. */
export interface DesignAddress {
  kind: "managed";
  view: "design";
  section?: DesignSection;
  id?: string;
  system?: string;
  page?: DesignPage;
  member?: string;
}

export const DESIGN_HOME: DesignAddress = { kind: "managed", view: "design" };

// ── Redirects ─────────────────────────────────────────────────────────────────────────────

/** The page each former section's entry opens on. */
const ENTRY_PAGES: Readonly<
  Record<"themes" | "stories" | "documents", DesignPage>
> = {
  themes: "colours",
  stories: "slides",
  documents: "documents",
};

export interface RedirectContext {
  /** The packages the Design area lists, with the designs of their current version. */
  packages: readonly {
    documentId: string;
    members: readonly Pick<
      DesignAreaPackage["members"][number],
      "documentId"
    >[];
  }[];
  /** The design system new work starts from (the official default), if any. */
  defaultSystem: string | null;
  /** The document ID of every design the area lists (in a package or not). */
  designIds: readonly string[];
}

/**
 * Where a former address (`#m/design/themes`, `…/stories/<id>`, `…/artwork`) goes: replace the
 * history entry, no extra one. An id held by no system goes to Design home, never an error page.
 * An address that is not a former one needs no redirect (null).
 */
export function designRedirect(
  route: DesignAddress,
  context: RedirectContext,
): DesignAddress | null {
  // `unfiled` has no overview page of its own: its lists are `unfiled/<page>`.
  if (route.system === UNFILED_DESIGN_SYSTEM && route.page === undefined)
    return DESIGN_HOME;
  if (route.system !== undefined || route.section === undefined) return null;
  if (route.section === "artwork")
    return context.defaultSystem
      ? { ...DESIGN_HOME, system: context.defaultSystem, page: "artwork" }
      : DESIGN_HOME;
  // DG-606: the Slides and Documents pages replace the story-design and document-design lists,
  // so their former addresses open the default system's page, as the artwork one does.
  if (
    route.id === undefined &&
    (route.section === "stories" || route.section === "documents")
  )
    return context.defaultSystem
      ? {
          ...DESIGN_HOME,
          system: context.defaultSystem,
          page: ENTRY_PAGES[route.section],
        }
      : DESIGN_HOME;
  if (route.id === undefined) return DESIGN_HOME;
  const holder = context.packages.find((candidate) =>
    candidate.members.some((member) => member.documentId === route.id),
  );
  if (holder)
    return {
      ...DESIGN_HOME,
      system: holder.documentId,
      page: ENTRY_PAGES[route.section],
      member: route.id,
    };
  // A design in no system is listed under `unfiled`; an id the area does not hold goes home.
  return context.designIds.includes(route.id)
    ? {
        ...DESIGN_HOME,
        system: UNFILED_DESIGN_SYSTEM,
        page: ENTRY_PAGES[route.section],
        member: route.id,
      }
    : DESIGN_HOME;
}

/** The kind of design a list page holds (null: the page lists no designs). */
export function pageSection(
  page: DesignPage | undefined,
): "themes" | "stories" | "documents" | null {
  switch (page) {
    case "colours":
    case "type":
    case "logos":
      return "themes";
    case "slides":
      return "stories";
    case "documents":
      return "documents";
    default:
      return null;
  }
}

interface PackageMembers {
  documentId: string;
  members: readonly { documentId: string }[];
}

/**
 * Whether a design (by document id) belongs on a system's list pages: it is a member of that
 * system's package, or, for `unfiled`, of no package at all.
 */
export function inSystem(
  system: string,
  packages: readonly PackageMembers[],
): (designId: string) => boolean {
  if (system === UNFILED_DESIGN_SYSTEM) {
    const held = new Set(
      packages.flatMap((entry) =>
        entry.members.map((member) => member.documentId),
      ),
    );
    return (designId) => !held.has(designId);
  }
  const members = new Set(
    packages
      .find((entry) => entry.documentId === system)
      ?.members.map((member) => member.documentId) ?? [],
  );
  return (designId) => members.has(designId);
}

/** How many designs are in no design system (Design home says so when it is more than none). */
export function unfiledCount(
  designIds: readonly string[],
  packages: readonly PackageMembers[],
): number {
  const filed = inSystem(UNFILED_DESIGN_SYSTEM, packages);
  return designIds.filter(filed).length;
}

/**
 * The designs in no design system, for Design home's quiet line: how many, and the page of
 * `unfiled` that lists the first kind that has some. No entries known (the prototype): none.
 */
export function unfiledSummary(
  entryIds: ReadonlyMap<string, string> | undefined,
  packages: readonly PackageMembers[],
): { count: number; page: DesignPage } {
  const filed = inSystem(UNFILED_DESIGN_SYSTEM, packages);
  const loose = [...(entryIds ?? [])].filter(([, document]) => filed(document));
  const kinds = new Set(loose.map(([key]) => key.slice(0, key.indexOf(":"))));
  const page: DesignPage = kinds.has("themes")
    ? "colours"
    : kinds.has("stories")
      ? "slides"
      : "documents";
  return { count: loose.length, page };
}

// ── Pages: the existing screen that holds each page's content today ────────────────────────

/**
 * The existing screen of a page: colours, type and diagrams show the theme's screen; logos and
 * artwork the artwork screen; slides the system's story design; documents its document design;
 * versions the theme's screen with its versions. `usage` is the system's own page (null: the
 * page draws it from the system read). A page whose member the system lacks shows that section's list.
 */
export function pageScreen(
  page: DesignPage,
  system: Pick<DesignSystem, "members">,
): DesignRoute | null {
  const member = (kind: DesignSystem["members"][number]["kind"]) =>
    system.members.find((candidate) => candidate.kind === kind)?.name ?? null;
  switch (page) {
    // The section lists, filtered to the system's members (the page draws them from the area).
    case "colours":
    case "type":
    case "logos":
      return { surface: "themes" };
    case "slides":
      return { surface: "stories" };
    case "documents":
      return { surface: "documents" };
    case "diagrams":
    case "versions": {
      const name = member("theme");
      return name ? { surface: "theme", name } : { surface: "themes" };
    }
    case "artwork":
      return { surface: "artwork" };
    case "usage":
      return null;
  }
}

/** Where an existing screen's own navigation (its crumbs, lists) goes, inside a system. */
export function screenAddress(
  next: DesignRoute,
  system: string | undefined,
  /** The page the screen was opened from, and the document id of a named design. */
  from: {
    page?: DesignPage;
    idOf?: (
      section: "themes" | "stories" | "documents",
      name: string,
    ) => string | undefined;
  } = {},
): DesignAddress {
  if (!system) return DESIGN_HOME;
  const listPage = (
    section: "themes" | "stories" | "documents",
    fallback: DesignPage,
  ): DesignPage =>
    pageSection(from.page) === section && from.page ? from.page : fallback;
  switch (next.surface) {
    case "artwork":
    case "theme-artwork":
      return { ...DESIGN_HOME, system, page: "artwork" };
    case "themes":
      return { ...DESIGN_HOME, system, page: listPage("themes", "colours") };
    case "stories":
      return { ...DESIGN_HOME, system, page: "slides" };
    case "documents":
      return { ...DESIGN_HOME, system, page: "documents" };
    case "theme":
    case "story":
    case "document": {
      const section =
        next.surface === "theme"
          ? "themes"
          : next.surface === "story"
            ? "stories"
            : "documents";
      const page = listPage(
        section,
        section === "themes"
          ? "colours"
          : section === "stories"
            ? "slides"
            : "documents",
      );
      const member = from.idOf?.(section, next.name);
      return { ...DESIGN_HOME, system, page, ...(member ? { member } : {}) };
    }
    case "system":
      return { ...DESIGN_HOME, system: next.id };
    default:
      return DESIGN_HOME;
  }
}

// ── Local navigation ───────────────────────────────────────────────────────────────────────

export interface LocalNavItem {
  /** `overview`, or a page. */
  id: "overview" | DesignPage;
  label: string;
  /** A rule is drawn above the first item of each group but the first. */
  group: 0 | 1 | 2;
}

export const LOCAL_NAVIGATION: readonly LocalNavItem[] = [
  { id: "overview", label: "Overview", group: 0 },
  { id: "colours", label: "Colours", group: 0 },
  { id: "type", label: "Type", group: 0 },
  { id: "logos", label: "Logos", group: 0 },
  { id: "artwork", label: "Artwork", group: 1 },
  { id: "slides", label: "Slides", group: 1 },
  { id: "documents", label: "Documents", group: 1 },
  { id: "diagrams", label: "Diagrams", group: 1 },
  { id: "usage", label: "Usage and export", group: 2 },
  { id: "versions", label: "Versions", group: 2 },
];

/** Every page has a place in the local navigation (a test holds the two lists together). */
export const NAVIGATED_PAGES: readonly DesignPage[] = DESIGN_PAGES;

// ── Words ──────────────────────────────────────────────────────────────────────────────────

const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`;

/** "17 Dec", with the year when it is not this one. */
export function shortDate(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

export const usedByLabel = (total: number): string =>
  `Used by ${plural(total, "asset")}`;

// ── Design home ────────────────────────────────────────────────────────────────────────────

export interface SystemCard {
  id: string;
  label: string;
  /** "Published 1.4", or "Built in" for the base design. */
  chip: string;
  isDefault: boolean;
  swatches: { role: string; colour: string }[];
  font: string | null;
  /** "16 colours · 2 fonts · 16 artworks". */
  counts: string;
  owners: { id: string; name: string }[];
  /** "3 owners", or null when nobody is named (the base design). */
  ownersLabel: string | null;
  usage: string;
  lastPublished: { id: string; name: string; label: string } | null;
  /** "Ships with Atlas" for the base design, else null. */
  note: string | null;
  href: string;
}

export function systemCard(
  summary: DesignSystemSummary,
  now?: Date,
): SystemCard {
  const base = summary.id === BASE_DESIGN_SYSTEM;
  const { colours, fonts, artwork } = summary.board.counts;
  return {
    id: summary.id,
    label: summary.label,
    chip:
      base || summary.version === null
        ? "Built in"
        : `Published ${summary.version}`,
    isDefault: summary.isDefault,
    swatches: summary.board.swatches.map((swatch) => ({
      role: swatch.role,
      colour: swatch.light,
    })),
    font: summary.board.font,
    counts: [
      plural(colours, "colour"),
      plural(fonts, "font"),
      plural(artwork, "artwork"),
    ].join(" · "),
    owners: summary.owners.map((owner) => ({
      id: owner.id,
      name: owner.displayName,
    })),
    ownersLabel:
      summary.owners.length > 0 ? plural(summary.owners.length, "owner") : null,
    usage: usedByLabel(summary.usage.total),
    lastPublished: summary.lastPublished
      ? {
          id: summary.lastPublished.by.id,
          name: summary.lastPublished.by.displayName,
          label: `Published ${shortDate(summary.lastPublished.at, now)}`,
        }
      : null,
    note: base ? "Ships with Atlas" : null,
    href: `#m/design/${summary.id}`,
  };
}

// ── Overview ───────────────────────────────────────────────────────────────────────────────

export interface HealthRow {
  id: string;
  status: "ok" | "warning" | "error";
  text: string;
  action: { label: string; href: string } | null;
}

/**
 * The Design home's workspace health (`DesignSystemList.health`): only what needs a look. An
 * `ok` check is quiet there; its page is the system page. A `trash` action opens the Trash.
 */
export function homeHealth(
  items: readonly DesignHealthItem[] | undefined,
): HealthRow[] {
  return (items ?? [])
    .filter((item) => item.status !== "ok")
    .map((item) => ({
      id: item.id,
      status: item.status,
      text: item.text,
      action:
        item.action?.kind === "open" && item.action.page === "trash"
          ? { label: TRASH_COPY.openTrash, href: "#m/trash" }
          : null,
    }));
}

const ACTION_LABELS = {
  "fix-in-draft": "Fix",
  upload: "Upload",
  open: "Open",
} as const;

/** One health item as a row, its action (one name per action) as a label and an address. */
export function healthRow(
  systemId: string,
  item: DesignSystem["health"][number],
): HealthRow {
  return {
    id: item.id,
    status: item.status,
    text: item.text,
    action: item.action
      ? {
          label: ACTION_LABELS[item.action.kind],
          href: `#m/design/${systemId}${item.action.page ? `/${item.action.page}` : ""}`,
        }
      : null,
  };
}

export interface SystemOverview {
  id: string;
  label: string;
  /** The header's status chip: "Published 1.4", or "Built in". */
  chip: string;
  description: string | null;
  owners: { id: string; name: string }[];
  ownersLabel: string | null;
  /** "Published 1.4, 17 Dec". */
  published: string | null;
  /** "Used by 12 assets"; null while its usage is not counted (DG-625). */
  usage: string | null;
  /** The six hero colours, each with its label and hex. */
  hero: { role: string; label: string; hex: string }[];
  allColours: string;
  health: HealthRow[];
  type: { heading: string | null; body: string | null; caption: string };
  /** The preview blocks' link text. */
  links: {
    documents: string;
    slides: string;
    diagrams: string;
    type: string;
    logos: string;
  };
  /** The package has a design of each kind to open. */
  hasDocuments: boolean;
  hasSlides: boolean;
}

export function systemOverview(
  system: ShownDesignSystem,
  now?: Date,
): SystemOverview {
  const base = system.id === BASE_DESIGN_SYSTEM;
  const rows = system.colours.families.flatMap((f) =>
    f.groups.flatMap((g) => g.rows),
  );
  const labels = new Map(rows.map((row) => [row.role, row.label]));
  const family = (role: "heading" | "body") =>
    system.type.families.find((entry) => entry.role === role) ?? null;
  const heading = family("heading");
  const body = family("body");
  const weights = (entry: NonNullable<ReturnType<typeof family>>) =>
    [...new Set(entry.weights.map((w) => w.weight))].join(" / ");
  const caption = [heading, body]
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    .map((entry) =>
      entry.weights.length > 0
        ? `${entry.family} ${weights(entry)}`
        : entry.family,
    )
    .join(" · ");
  return {
    id: system.id,
    label: system.label,
    chip:
      base || system.version === null
        ? "Built in"
        : `Published ${system.version}`,
    description: system.description,
    owners: system.owners.map((o) => ({ id: o.id, name: o.displayName })),
    ownersLabel:
      system.owners.length > 0 ? plural(system.owners.length, "owner") : null,
    published:
      system.version !== null && system.lastPublished
        ? `Version ${system.version} · ${shortDate(system.lastPublished.at, now)}`
        : null,
    usage: system.usage ? usedByLabel(system.usage.total) : null,
    hero: system.board.swatches.slice(0, 6).map((swatch) => ({
      role: swatch.role,
      label: labels.get(swatch.role) ?? swatch.role,
      hex: swatch.light,
    })),
    allColours: `All ${rows.length} colours`,
    health: system.health.map((item) => healthRow(system.id, item)),
    type: {
      heading: heading?.family ?? null,
      body: body?.family ?? null,
      caption: caption ? `Headings and text · ${caption}` : "",
    },
    links: {
      documents: plural(system.counts.documentDesigns, "design"),
      slides: plural(system.counts.slideLayouts, "layout"),
      diagrams: "Diagram look",
      type: "Type scale",
      logos: "All logos",
    },
    hasDocuments: system.counts.documentDesigns > 0,
    hasSlides: system.counts.slideLayouts > 0,
  };
}

// ── Design home, list view (DG-611) ────────────────────────────────────────────────────

export interface SystemRow {
  id: string;
  label: string;
  href: string;
  official: boolean;
  isDefault: boolean;
  /** Where the system lives: its folder path ("Customers / Acme"), "Design", or "Built in". */
  livesIn: string;
  /** "Used by 12 assets". */
  usage: string;
  owners: { id: string; name: string }[];
}

export interface SystemSections {
  official: SystemRow[];
  inFolders: SystemRow[];
}

/** The sections of the list view: Official (Design area, built in) and In folders. */
export function systemSections(
  summaries: readonly DesignSystemSummary[],
): SystemSections {
  const sections: SystemSections = { official: [], inFolders: [] };
  for (const summary of summaries) {
    const card = systemCard(summary);
    const folder = summary.lives.area === "folder";
    const row: SystemRow = {
      id: summary.id,
      label: summary.label,
      href: card.href,
      official: summary.official,
      isDefault: summary.isDefault,
      livesIn: folder
        ? summary.lives.path.join(" / ")
        : summary.lives.area === "built-in"
          ? "Built in"
          : "Design",
      usage: card.usage,
      owners: card.owners,
    };
    (folder ? sections.inFolders : sections.official).push(row);
  }
  return sections;
}

// ── New design system: Start from ──────────────────────────────────────────────────────────

/** DG-609: "import" starts from a file (DESIGN.md, PowerPoint or PDF); it has its own request. */
export type StartFrom = "empty" | "official" | "copy" | "import";

/** The official systems a new one may be based on: published, in the Design area, not Base. */
export function basableSystems(
  systems: readonly Pick<
    DesignSystemSummary,
    "id" | "label" | "official" | "publicationId"
  >[],
): { id: string; label: string }[] {
  return systems
    .filter((s) => s.official && s.id !== "base" && s.publicationId !== null)
    .map((s) => ({ id: s.id, label: s.label }));
}

/** The systems a person may copy into a folder: any published one but Base. */
export function copyableSystems(
  systems: readonly Pick<
    DesignSystemSummary,
    "id" | "label" | "publicationId"
  >[],
): { id: string; label: string }[] {
  return systems
    .filter((s) => s.id !== "base" && s.publicationId !== null)
    .map((s) => ({ id: s.id, label: s.label }));
}

/**
 * The design draft request for a new system. Empty and "based on" start a package (the latter
 * sends `basedOn` and so follows the official system's updates); Copy asks for a copy of a
 * readable system under the new name, in the folder when one is chosen.
 */
export function newSystemRequest(input: {
  from: StartFrom;
  design: { name: string; label: string };
  folderId: string;
  basedOn: string | null;
  copyOf: string | null;
}) {
  const folder = input.folderId ? { folderId: input.folderId } : {};
  if (input.from === "copy" && input.copyOf)
    return { packageId: input.copyOf, asNew: input.design, ...folder };
  return {
    newPackage: input.design,
    ...folder,
    ...(input.from === "official" && input.basedOn && input.folderId
      ? { basedOn: input.basedOn }
      : {}),
  };
}

/**
 * "N assets in this folder will follow it", from the folder read's counts; null when unknown.
 * A read that stopped early (`complete` false) says "At least", as the folder banner does.
 */
export function followLine(
  counts: { follow: number; complete?: boolean } | null | undefined,
): string | null {
  if (!counts) return null;
  const least = counts.complete === false ? "At least " : "";
  return `${least}${counts.follow} ${counts.follow === 1 ? "asset" : "assets"} in this folder will follow it`;
}
