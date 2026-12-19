import { useEffect, useMemo, useState } from "react";
import { ID_RE } from "../spec/dialect/ids";
import { MAX_DRILL_HOPS } from "../interaction/drill-target"; // DG-93 D4b
import { LENS_PARAM } from "../interaction/lens-mode";
import { PRESENT_PARAM } from "../interaction/presentation-mode";
import {
  browserParams,
  parseBrowserParams,
  type BrowserState,
} from "../home/browser-state";
import { flushAuthoring } from "../state/authoring-flush";
import { isCanonicalUuid } from "../managed/uuid";
import { settingsTabOf, type SettingsTabId } from "../settings/settings-tabs";
import { FIGURE_ID } from "../managed/figures/figure-ids";
import {
  COMPARE_PARAM,
  compareFromParts,
  formatComparePair,
  type ComparePair,
} from "../history/compare/compare-link";
import {
  readBundleAddress,
  writeBundleAddress,
  type BundlePlace,
} from "../managed/bundle-parts";
import {
  isManagedPath,
  managedDocumentId,
  managedPath,
} from "../state/managed-path";
import { FIND_PARAM, readFind, writeFind } from "./find-param";

/**
 * The live `location.hash`, as it is. `useHash()` below is what the galleries read.
 * Added by DG-04, shared by every gallery since; DG-22 adds the Atlas routes on top.
 */
function useRawHash(): string {
  // DG-251: drawn without a browser (a static render) there is no address yet.
  const [hash, setHash] = useState(() =>
    typeof window === "undefined" ? "" : window.location.hash,
  );
  useEffect(() => {
    const onHashChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);
  return hash;
}

// ── DG-22: the Atlas routes ─────────────────────────────────────────────────────────────
// `#home` · `#d/<path>[&present][&step=n]` · `#catalog[/vendor[/entry]]` · `#settings[&release=<v>]` ·
// `#dev/<gallery>`. No router dependency: a handful of routes over `location.hash`.

/** The v1 dev galleries, now under `#dev/<name>` (their own grammar follows the name). */
export const DEV_ROUTES = [
  "nodes",
  "zones",
  "edges",
  "legend",
  "spec-check",
  "lens-check", // maintainer 2026-09-27 (lens switch): deriveVisualLens has no test runner
  "icons",
  "sequence", // DG-92: the sequence renderers on a hand-built fixture
  "process", // DG-94: the process renderers on a hand-built fixture (`#dev/process/lr` for left-to-right)
  "erd", // DG-95: the ERD renderers on hand-built layouts (`#dev/erd/keys`, `/names`, `/cardinalities`, `/hints`)
  "tree", // DG-96: the tree renderers on real layouts (`#dev/tree/lr`, `/radial`, `/forest`)
  // Review round 2 of 2026-10-04: Settings with sample data (development builds only).
  "settings-preview",
  // DG-322: the Design area prototype on fixture data (development builds only).
  "design-prototype",
] as const;

/** The Settings preview with sample data: API keys and Administration without a server. */
export const SETTINGS_PREVIEW_ROUTE: Route = {
  kind: "dev",
  name: "settings-preview",
};

// ── DG-533: the whiteboard scope grammar ────────────────────────────────────────────────
// A board's address may name one part of it: `&frame=<id>`, `&object=<id>`, `&layout=<id>`,
// `&step=<id>`, `&area=<name>` or `&rect=<x>,<y>,<w>,<h>` (board units). The server resolves
// the same scopes (server/managed/whiteboard-scope.mjs) and writes the search's part links
// with them (server/managed/search-query.mjs `partLink`).

/** DG-533: one part of a whiteboard an address names. */
export type WhiteboardScope =
  | { type: "frame" | "object" | "layout" | "step"; id: string }
  | { type: "area"; name: string }
  | { type: "rect"; rect: { x: number; y: number; w: number; h: number } };

/** The parameter names of the scope grammar, in the order a type is read. */
export const WHITEBOARD_SCOPE_PARAMS = [
  "frame",
  "object",
  "layout",
  "step",
  "area",
  "rect",
] as const;
/** A board ID (src/spec/whiteboard-source.mjs `ID_PATTERN`; a test keeps the two equal). */
export const WHITEBOARD_SCOPE_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
/** The longest area name a link carries (`reference_edges.target_scope_ref`, migration 130). */
export const WHITEBOARD_AREA_NAME_MAX = 256;
/** One number of a `rect`: plain decimal digits, no exponent, no unit, no blank. */
const RECT_NUMBER = /^-?\d{1,15}(?:\.\d{1,15})?$/;

/** A `rect` value's four numbers, or null: four finite numbers, `w` and `h` above zero. */
function readRect(
  value: string,
): Extract<WhiteboardScope, { type: "rect" }>["rect"] | null {
  const items = value.split(",");
  if (items.length !== 4 || !items.every((item) => RECT_NUMBER.test(item)))
    return null;
  // `+ 0` turns a written `-0` into 0, so a written rect reads back equal.
  const [x, y, w, h] = items.map((item) => Number(item) + 0) as [
    number,
    number,
    number,
    number,
  ];
  if (![x, y, w, h].every(Number.isFinite) || !(w > 0) || !(h > 0)) return null;
  return { x, y, w, h };
}

/** One scope part's value read as its type, or null when it is malformed. */
function readScopeValue(
  type: (typeof WHITEBOARD_SCOPE_PARAMS)[number],
  value: string,
): WhiteboardScope | null {
  if (type === "rect") {
    const rect = readRect(value);
    return rect ? { type, rect } : null;
  }
  if (type === "area") {
    const name = decodeSegment(value);
    return name.trim() !== "" && name.length <= WHITEBOARD_AREA_NAME_MAX
      ? { type, name }
      : null;
  }
  return WHITEBOARD_SCOPE_ID.test(value) ? { type, id: value } : null;
}

/**
 * DG-533: the one scope a board address's `&`-parts name, or null. A `step=` part that is no
 * board ID is the diagram's step index (`step=2`), never a scope. More than one scope part, or
 * a malformed one (an ID outside the board ID rule, a blank or over-long area name, a `rect`
 * that is not four plain finite numbers with `w` and `h` above zero) names no scope at all, so
 * a link never opens on a part its author did not mean.
 */
export function readWhiteboardScope(
  parts: readonly string[],
): WhiteboardScope | null {
  const found: WhiteboardScope[] = [];
  for (const part of parts) {
    const at = part.indexOf("=");
    if (at < 0) continue;
    const key = part.slice(0, at);
    const value = part.slice(at + 1);
    const type = WHITEBOARD_SCOPE_PARAMS.find((name) => name === key);
    if (type === undefined) continue;
    if (type === "step" && !WHITEBOARD_SCOPE_ID.test(value)) continue;
    const scope = readScopeValue(type, value);
    if (scope === null) return null;
    found.push(scope);
  }
  return found.length === 1 ? found[0]! : null;
}

/** DG-533: the `&`-part (without the `&`) naming `scope`, or null when it would not read back. */
export function writeWhiteboardScope(scope: WhiteboardScope): string | null {
  let part: string;
  if (scope.type === "rect") {
    const { x, y, w, h } = scope.rect;
    part = `rect=${[x, y, w, h].map((n) => String(n + 0)).join(",")}`;
  } else if (scope.type === "area")
    part = `area=${encodeURIComponent(scope.name)}`;
  else part = `${scope.type}=${scope.id}`;
  const read = readWhiteboardScope([part]);
  return read !== null && sameScope(read, scope) ? part : null;
}

function sameScope(a: WhiteboardScope, b: WhiteboardScope): boolean {
  if (a.type === "rect" && b.type === "rect")
    return (["x", "y", "w", "h"] as const).every(
      (key) => a.rect[key] === b.rect[key] + 0,
    );
  if (a.type === "area" && b.type === "area") return a.name === b.name;
  return (
    a.type === b.type &&
    a.type !== "rect" &&
    a.type !== "area" &&
    b.type !== "rect" &&
    b.type !== "area" &&
    a.id === b.id
  );
}

/** `#d/<path>`: a workspace diagram. */
const DOC_PREFIX = "d/";
const DEV_PREFIX = "dev/";
const STEP_PARAM = "step";
const MANAGED_DOC_PREFIX = "m/doc/";
const MANAGED_GUIDE = "m/how-to-build";
const GUIDE_EXAMPLE = /^[a-z][a-z0-9-]{0,47}$/;
const MANAGED_TRASH = "m/trash";
const MANAGED_REVIEWS = "m/reviews";
const MANAGED_REVIEWS_AND_TRASH = "m/reviews-and-trash";
const MANAGED_PROJECTS = "m/projects";
const MANAGED_DESIGN = "m/design";
/** DG-325: the Design area's sections, as `#m/design/<section>[/<id>]` names them. */
export const DESIGN_SECTIONS = [
  "themes",
  "artwork",
  "stories",
  "documents",
] as const;
export type DesignSection = (typeof DESIGN_SECTIONS)[number];
/**
 * DG-603: the pages of one design system, `#m/design/<system>/<page>`. The section words above
 * are the former addresses: reserved, they never name a system, and the Design area redirects
 * them (`src/design/design-system-routes.ts`).
 */
export const DESIGN_PAGES = [
  "colours",
  "type",
  "logos",
  "artwork",
  "slides",
  "documents",
  "diagrams",
  "usage",
  "versions",
] as const;
export type DesignPage = (typeof DESIGN_PAGES)[number];
/** The literal that names the built-in base design as a design system. */
export const BASE_DESIGN_SYSTEM = "base";
/**
 * The reserved id of the designs in no design system (drafts, and designs not yet in a package):
 * `#m/design/unfiled/<colours|slides|documents>[/<id>]` lists them. It has no overview page.
 */
export const UNFILED_DESIGN_SYSTEM = "unfiled";
/** The pages that list a kind of design, and open one design as `<page>/<memberId>`. */
export const DESIGN_LIST_PAGES = [
  "colours",
  "type",
  "logos",
  "slides",
  "documents",
] as const;
export function isDesignSystemId(value: string): boolean {
  return (
    value === BASE_DESIGN_SYSTEM ||
    value === UNFILED_DESIGN_SYSTEM ||
    isCanonicalUuid(value)
  );
}
const MANAGED_REVIEW_PREFIX = "m/review/";
const MANAGED_FOLDER_REVIEW_PREFIX = "m/folder-review/";
const MANAGED_PUBLICATION_PREFIX = "m/pub/";
/** DG-165: `m/doc/<documentId>/block/<blockId>`, the part after the document id. */
const MANAGED_BLOCK_SEGMENT = "/block/";

/**
 * DG-56: `#m/…` routes exist only with a session. The session gate sets
 * this once, before the app mounts; until then (and without a session) a hand-typed `#m/…` link
 * parses as Home, exactly as it did before managed routes existed.
 */
let managedRoutes = false;
export function setManagedRoutes(enabled: boolean): void {
  managedRoutes = enabled;
}

export type Route =
  | { kind: "home"; browser?: BrowserState }
  | { kind: "empty" }
  | {
      kind: "doc";
      /**
       * The workspace path (`examples/lakehouse-aws.yaml`). `null` is the document the tab
       * holds that is no workspace file: an old `#doc=…` share link (kept for one release,
       * see `share`) or DG-18's bare `#present`.
       */
      path: string | null;
      present?: boolean;
      /** URL-scoped read-only canvas preview, without workspace or canvas chrome. */
      canvasOnly?: boolean;
      /** Explicit story-authoring entry, distinct from opening its reading view. */
      editStory?: boolean;
      /**
       * `&lens=visual` (maintainer 2026-09-27, "the switch from technical to visual"): carried
       * on the `Route` itself, not just read ambiently off `location.hash`
       * (`lens-mode.ts`/`shell/lens-store.ts` still do that for the live tween), so that a
       * `navigate({ ...route, … })` call built from the CURRENT route — `syncDocRoute`'s
       * "put the path back" after Present, the `P` keyboard shortcut — carries it forward
       * instead of silently dropping back to technical (a regression fixed 2026-09-27).
       */
      lens?: "visual";
      /** Nested instance ids inspected without replacing the parent document. */
      into?: readonly string[];
      /** Plan V11's story link (`&step=n`); DG-31 reads it. */
      step?: number;
      /**
       * DG-206: `&focus=<elementId>`, "Copy link to here" on a node or flow. The diagram opens
       * with that element selected and framed (`interaction/use-focus-on-open.ts`).
       */
      focus?: string;
      /**
       * DG-146: a managed research bundle's shown part (`&part=<path>`), with the chapter whose
       * heading id is `section` (`&part=<path>/section:<id>`); a topic chapter is
       * `&section=<id>` alone. The document link's grammar (`bundle-parts.ts`); a malformed
       * value is not read.
       */
      part?: string;
      section?: string;
      /** DG-214: `&compare=<from>..<to>` opens the compare review on these two versions. */
      compare?: ComparePair;
      /**
       * DG-484 (RS-38 contract 3 section 4): `&find=<words>`, the search question's folded
       * words; the destination marks them and shows the find bar (`shell/find-marks/`).
       */
      find?: readonly string[];
      /** DG-213: `&history=<revisionId>` opens Versions on that version (an entry's Copy link). */
      history?: string;
      /** DG-251: `&figure=<id>` opens the Web presentation's lightbox on that figure. */
      figure?: string;
      /** One release: an old `#doc=<text>` share link (DG-16) maps here. */
      share?: string;
      /**
       * DG-533: a managed whiteboard's scope (`&frame=`, `&object=`, `&layout=`, `&step=<id>`,
       * `&area=`, `&rect=`; `readWhiteboardScope`). Read on a managed document's address only.
       */
      scope?: WhiteboardScope;
    }
  | { kind: "catalog"; vendor?: string; entry?: string; browser?: BrowserState }
  /**
   * DG-309: `#settings&release=<v>` opens About on release `<v>`'s entry. DG-399 D7b:
   * `#settings&tab=<id>` opens that section (the sign-in test's return opens Sign-in).
   */
  | { kind: "settings"; release?: string; tab?: SettingsTabId }
  | { kind: "dev"; name: string }
  /**
   * DG-56/DG-77/DG-65: a managed-server page (`#m/trash`, `#m/reviews`, `#m/review/<uuid>`).
   * Parsed only after `setManagedRoutes(true)`; before that the hash is Home.
   * A managed document (`#m/doc/<uuid>`) parses as a `doc` route whose path is its reserved
   * text-store path (`state/managed-path.ts`, owner decision of 2026-10-06: the same document
   * page, bar, tabs, presenting and stories as every document). `{ view: "document" }` is kept as a
   * shorthand that `toHash`/`navigate` accept; `parseRoute` never returns it.
   */
  | { kind: "managed"; view: "document"; id: string }
  | { kind: "managed"; view: "how-to-build"; example?: string }
  | { kind: "managed"; view: "trash" }
  | { kind: "managed"; view: "reviews-and-trash" }
  /** DG-76: `#m/reviews` (proposals list) and `#m/review/<uuid>` (one proposal's review). */
  | { kind: "managed"; view: "reviews" }
  /** DG-261: `#m/projects`, the Projects board (Public › Projects). */
  | { kind: "managed"; view: "projects" }
  /**
   * DG-325 (RS-27 concept §2.1): the Design area, `#m/design` (Overview),
   * `#m/design/<section>` and `#m/design/<section>/<uuid>` (one theme, story design or document
   * design; Artwork has no entries of its own).
   */
  | {
      kind: "managed";
      view: "design";
      /** The former addresses (`#m/design/themes/<id>`); the area redirects them. */
      section?: DesignSection;
      id?: string;
      /** DG-603: a design system's document ID or `base`, and the page of it. */
      system?: string;
      page?: DesignPage;
      /** DG-603: one design of the page, `#m/design/<system>/<page>/<designId>`. */
      member?: string;
    }
  | { kind: "managed"; view: "review"; id: string }
  /** DG-181: `#m/folder-review/<uuid>`, one folder publication (a request, or one published). */
  | { kind: "managed"; view: "folder-review"; id: string }
  /** DG-58: `#m/pub/<uuid>`, a stable link to one pinned publication snapshot (read-only). */
  | { kind: "managed"; view: "publication"; id: string }
  /**
   * DG-165: `#m/doc/<documentId>/block/<blockId>`, one block of a Markdown document's Blocks,
   * opened alone (its drawing, its definition editor, Save and Back to document).
   */
  | { kind: "managed"; view: "block"; documentId: string; blockId: string }
  /**
   * DG-289: the story player, `#story/<uuid>[/<scene-key>[/<beat>]][&present]`. `at` is the
   * deep-link remainder (scene key and beat, segments decoded), read by the navigation
   * controller once the story's manifest is known (a scene key may itself contain `/`).
   * `present` opens Present mode (DG-291); without it the page is Explore (DG-292). Parsed only
   * after `setManagedRoutes(true)`, like every managed page.
   *
   * DG-226: `&print-pdf` (`print`) opens the story's print page instead, the handout of its
   * default route (the browser's print, and the page the render service loads); `&render`
   * (`render`, read only beside `print-pdf`) marks the service's load: no print dialog, no
   * toolbar. Both win over `present`. DG-227: `&draft` (`draft`, read only beside `print-pdf`)
   * draws the story's head revision (manifest view `revision-live`, which the server answers to
   * the story's authors only) instead of its current publication; `story` (verb render) asks for it.
   * `&scene=<key>` (`scene`, read only beside `print-pdf`, a runtime scene key) prints that one
   * scene's page instead of the default route: the render service's thumbnail of a scene off
   * the default route (server/managed/story-exports.mjs).
   */
  | {
      kind: "story";
      id: string;
      at?: string;
      /** The story version family selected by the source reading surface. */
      view?:
        | "publication-live"
        | "publication-approved"
        | "revision-live"
        | "revision-pinned";
      /** Expected root revision; presentation refuses a silently changed version. */
      revision?: string;
      /** DG-360: the reader's route map (`&route=<id>`), open on the story page. */
      route?: string;
      /** DG-360: a scene opened from the Scenes tab, standing alone (`&alone=1`). */
      alone?: boolean;
      /** DG-360: the story page with its Scenes tab open (`&tab=scenes`). */
      scenesTab?: boolean;
      present?: boolean;
      print?: boolean;
      render?: boolean;
      draft?: boolean;
      scene?: string;
      /** DG-484: `&find=<words>`, as on a document's address. */
      find?: readonly string[];
    }
  /** DG-560: one chart alone on the page, for the render service. */
  | ({ kind: "chart-picture" } & ChartPictureAddress)
  /** DG-343: one diagram alone on the page, for the render service. */
  | ({ kind: "diagram-picture" } & DiagramPictureAddress)
  /** DG-552: one sample drawn in a design draft, for the render service. */
  | ({ kind: "design-picture" } & DesignPictureAddress)
  /** DG-542: one export of a whiteboard, for the render service. */
  | ({ kind: "board-export" } & BoardExportAddress);

/**
 * DG-343: the page the render service draws one diagram from, a picture for the person whose
 * assistant asked (server/managed/story-exports.mjs `diagramPicturePageUrl` writes the address).
 * Always one revision: the picture never draws a publication.
 */
export const DIAGRAM_PICTURE_PREFIX = "diagram-picture/";
export interface DiagramPictureAddress {
  id: string;
  revision: string;
  width: "full" | "column" | "phone";
  theme: "light" | "dark";
}
const DIAGRAM_PICTURE_ADDRESS =
  /^diagram-picture\/([^&]+)&revision=([^&]+)&width=(full|column|phone)&theme=(light|dark)$/;

function diagramPictureOf(hash: string): DiagramPictureAddress | null {
  const match = DIAGRAM_PICTURE_ADDRESS.exec(hash);
  if (!match) return null;
  const [, id, revision, width, theme] = match;
  if (!isCanonicalUuid(id) || !isCanonicalUuid(revision)) return null;
  return {
    id,
    revision,
    width: width as DiagramPictureAddress["width"],
    theme: theme as DiagramPictureAddress["theme"],
  };
}

/**
 * DG-560: the page the render service draws one chart from, a picture for the assistant of the
 * person who asked (server/managed/story-exports.mjs `chartPicturePageUrl` writes the address).
 */
export const CHART_PICTURE_PREFIX = "chart/";
export interface ChartPictureAddress {
  id: string;
  /** Exactly one of the two: the version the render grant reads. */
  revision?: string;
  publication?: string;
  width: "full" | "column" | "phone";
  theme: "light" | "dark";
}
const CHART_PICTURE_ADDRESS =
  /^chart\/([^&]+)&(revision|publication)=([^&]+)&width=(full|column|phone)&theme=(light|dark)$/;

function chartPictureOf(hash: string): ChartPictureAddress | null {
  const match = CHART_PICTURE_ADDRESS.exec(hash);
  if (!match) return null;
  const [, id, version, versionId, width, theme] = match;
  if (!isCanonicalUuid(id) || !isCanonicalUuid(versionId)) return null;
  return {
    id,
    ...(version === "revision"
      ? { revision: versionId }
      : { publication: versionId }),
    width: width as ChartPictureAddress["width"],
    theme: theme as ChartPictureAddress["theme"],
  };
}

/**
 * DG-552: the page the render service draws a story, document or diagram from as a design draft
 * would show it (server/managed/story-exports.mjs `designPicturePageUrl` writes the address).
 */
export const DESIGN_PICTURE_PREFIX = "design-picture/";
export interface DesignPictureAddress {
  /** The design draft, or the theme package draft. */
  draft: string;
  /** The design of it the sample is drawn in, and the sample. */
  design: string;
  sample: string;
  theme: "light" | "dark";
}
const DESIGN_PICTURE_ADDRESS =
  /^design-picture\/([^&]+)&design=([^&]+)&sample=([^&]+)&theme=(light|dark)$/;

function designPictureOf(hash: string): DesignPictureAddress | null {
  const match = DESIGN_PICTURE_ADDRESS.exec(hash);
  if (!match) return null;
  const [draft = "", design = "", sample = "", theme] = match.slice(1);
  if (![draft, design, sample].every(isCanonicalUuid)) return null;
  return {
    draft,
    design,
    sample,
    theme: theme === "dark" ? "dark" : "light",
  };
}

/**
 * DG-542: the page the render service draws a whiteboard export from (server/managed/
 * whiteboard-exports.mjs `boardExportPageUrl` writes the address): one box of the board at a pixel
 * size (`png=<x>,<y>,<w>,<h>&size=<width>x<height>`), or the frames and steps of a PDF in order
 * (`pdf=f0,s2,…`, src/spec/whiteboard-export.mjs `exportPageToken`).
 */
export const BOARD_EXPORT_PREFIX = "board-export/";
interface BoardExportVersion {
  id: string;
  /** Exactly one of the two: the version the render grant reads. */
  revision?: string;
  publication?: string;
  theme: "light" | "dark";
}
export type BoardExportAddress = BoardExportVersion &
  (
    | {
        format: "png";
        box: { x: number; y: number; w: number; h: number };
        width: number;
        height: number;
      }
    | { format: "pdf"; pages: readonly string[] }
  );
const BOARD_EXPORT_ADDRESS =
  /^board-export\/([^&]+)&(revision|publication)=([^&]+)&theme=(light|dark)&(?:png=([^&]+)&size=([1-9]\d{0,3})x([1-9]\d{0,3})|pdf=([fs](?:0|[1-9]\d{0,3})(?:,[fs](?:0|[1-9]\d{0,3})){0,29}))$/;
/** The longest side of an exported PNG (src/spec/whiteboard-export.mjs, a test keeps them equal). */
const BOARD_EXPORT_LONG_SIDE = 8192;

function boardExportOf(hash: string): BoardExportAddress | null {
  const match = BOARD_EXPORT_ADDRESS.exec(hash);
  if (!match) return null;
  const [, id = "", version, versionId = "", theme, rect, width, height, pdf] =
    match;
  if (!isCanonicalUuid(id) || !isCanonicalUuid(versionId)) return null;
  const head: BoardExportVersion = {
    id,
    ...(version === "revision"
      ? { revision: versionId }
      : { publication: versionId }),
    theme: theme === "dark" ? "dark" : "light",
  };
  if (pdf !== undefined)
    return { ...head, format: "pdf", pages: pdf.split(",") };
  const box = readRect(rect ?? "");
  const size = [Number(width), Number(height)];
  if (!box || size.some((n) => n > BOARD_EXPORT_LONG_SIDE)) return null;
  return { ...head, format: "png", box, width: size[0]!, height: size[1]! };
}

/** DG-289: the story player's hash prefix (navigation.ts `DEEP_LINK_PREFIX` without the `#`). */
export const STORY_ROUTE_PREFIX = "story/";
/** DG-226: the story route's print part (`#story/<uuid>&print-pdf`), reveal.js's own name. */
export const STORY_PRINT_PARAM = "print-pdf";
/** DG-226: beside `print-pdf`, the render service's load (`&print-pdf&render`). */
export const STORY_RENDER_PARAM = "render";
/** DG-227: beside `print-pdf`, the story's head revision instead of its publication. */
export const STORY_DRAFT_PARAM = "draft";
/** Beside `print-pdf`, one scene's page only (`&scene=<key>`): an off-route thumbnail. */
export const STORY_SCENE_PARAM = "scene";
/** A runtime scene key (server/managed/render-jobs.mjs `SCENE_KEY`). */
const STORY_SCENE_KEY = /^[a-z][a-z0-9-]{0,63}(?:\/[a-z][a-z0-9-]{0,63}){0,8}$/;
/** DG-360: a route id in the reader's `&route=` part; the session checks that it exists. */
const STORY_ROUTE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** DG-309: a release name (`ATLAS_RELEASE_VERSION`'s rule, `server/managed/config.mjs`). */
const RELEASE_NAME = /^[a-zA-Z0-9._+-]{1,128}$/;

const encodePath = (path: string) =>
  path.split("/").map(encodeURIComponent).join("/");
const decodePath = (path: string) =>
  path.split("/").map(decodeSegment).join("/");

/** `dev/legend/none` or v1's bare `legend/none` → `legend/none`; not a gallery → `null`. */
function devName(head: string): string | null {
  const name = head.startsWith(DEV_PREFIX)
    ? head.slice(DEV_PREFIX.length)
    : head;
  const gallery = name.split("/")[0] ?? "";
  return (DEV_ROUTES as readonly string[]).includes(gallery) ? name : null;
}

/**
 * The route a hash names. `#` and `#home` are Home; an unknown hash is Home too. The hash is
 * read as `&`-separated parts: the route itself, then `present`, `step=n` and (one release)
 * DG-16's `doc=<text>`. v1's bare gallery hashes (`#nodes`, `#legend/none`) map to the
 * `#dev/…` routes for one release, so old bookmarks keep working; v1's bare `#icons[/<vendor>]`
 * opens the catalog (DG-24), and the icon sheet stays at `#dev/icons[/<vendor>]`.
 */
export function parseRoute(hash: string): Route {
  const parts = hash
    .replace(/^#/, "")
    .split("&")
    .filter((part) => part !== "");
  const present = parts.some(
    (part) => part === PRESENT_PARAM || part.startsWith(`${PRESENT_PARAM}=`),
  );
  const stepPart = parts.find((part) => part.startsWith(`${STEP_PARAM}=`));
  const step = stepPart
    ? Number(stepPart.slice(STEP_PARAM.length + 1))
    : Number.NaN;
  const focusPart = parts.find((part) => part.startsWith("focus="));
  const focus = focusPart ? decodeSegment(focusPart.slice(6)) : "";
  const lensVisual = parts.some((part) => part === `${LENS_PARAM}=visual`);
  const findPart = parts.find((part) => part.startsWith(`${FIND_PARAM}=`));
  const find = findPart
    ? readFind(findPart.slice(FIND_PARAM.length + 1))
    : null;
  const intoPart = parts.find((part) => part.startsWith("into="));
  const into = intoPart ? decodeSegment(intoPart.slice(5)).split(".") : [];
  // DG-93 D4b: up to MAX_DRILL_HOPS (16) hops; a chain may name a document twice (drill-ins
  // may point both ways), drill-target.ts keeps it within the bound.
  const validInto =
    into.length > 0 &&
    into.length <= MAX_DRILL_HOPS &&
    into.every((id) => ID_RE.test(id));
  const flags = {
    ...(parts.includes("canvas=only") ? { canvasOnly: true } : {}),
    ...(validInto ? { into } : {}),
    ...(present ? { present: true } : {}),
    ...(Number.isInteger(step) && step >= 0 ? { step } : {}),
    ...(focus !== "" && focus.length <= 200 ? { focus } : {}),
    ...(lensVisual ? { lens: "visual" as const } : {}),
    ...(find ? { find } : {}),
  };
  const head =
    parts.find((part) => !part.includes("=") && part !== PRESENT_PARAM) ?? "";

  // A managed document's reserved path is reached only through `#m/doc/<uuid>`, never as a
  // hand-written workspace path (that hash is Home).
  if (
    head.startsWith(DOC_PREFIX) &&
    head.length > DOC_PREFIX.length &&
    !isManagedPath(decodePath(head.slice(DOC_PREFIX.length)))
  ) {
    return {
      kind: "doc",
      path: decodePath(head.slice(DOC_PREFIX.length)),
      ...flags,
    };
  }
  if (head === "" || head === "home") {
    // One release: an old share link, `#doc=<text>[&present]`, is the document it carries.
    const share = new URLSearchParams(hash.replace(/^#/, "")).get("doc");
    if (share !== null) return { kind: "doc", path: null, share, ...flags };
    // DG-18's Present button writes a bare `#present` (it keeps only `key=value` parts).
    if (present) return { kind: "doc", path: null, ...flags };
    return { kind: "home", browser: parseBrowserParams(hash) };
  }
  if (head === "catalog" || head.startsWith("catalog/")) {
    const [, vendor, ...entryParts] = head.split("/").map(decodeSegment);
    const entry = entryParts.join("/");
    return {
      kind: "catalog",
      ...(vendor ? { vendor } : {}),
      ...(entry ? { entry } : {}),
      browser: parseBrowserParams(hash),
    };
  }
  if (head === "workspace") return { kind: "empty" };
  if (
    managedRoutes &&
    (head === MANAGED_GUIDE || head.startsWith(`${MANAGED_GUIDE}/`))
  ) {
    const example = head.slice(MANAGED_GUIDE.length + 1);
    return {
      kind: "managed",
      view: "how-to-build",
      ...(GUIDE_EXAMPLE.test(example) ? { example } : {}),
    };
  }
  if (managedRoutes && head === MANAGED_TRASH)
    return { kind: "managed", view: "trash" };
  if (managedRoutes && head === MANAGED_REVIEWS)
    return { kind: "managed", view: "reviews" };
  if (managedRoutes && head === MANAGED_REVIEWS_AND_TRASH)
    return { kind: "managed", view: "reviews-and-trash" };
  if (managedRoutes && head === MANAGED_PROJECTS)
    return { kind: "managed", view: "projects" };
  if (
    managedRoutes &&
    (head === MANAGED_DESIGN || head.startsWith(`${MANAGED_DESIGN}/`))
  ) {
    // `m/design/<section>/<id>`: the first two parts are the prefix.
    const [, , section, id, member, ...rest] = head.split("/");
    if (!section) return { kind: "managed", view: "design" };
    if (isDesignSystemId(section) && rest.length === 0) {
      if (id === undefined)
        return { kind: "managed", view: "design", system: section };
      if (
        member !== undefined &&
        (DESIGN_LIST_PAGES as readonly string[]).includes(id) &&
        isCanonicalUuid(member)
      )
        return {
          kind: "managed",
          view: "design",
          system: section,
          page: id as DesignPage,
          member,
        };
      if (member !== undefined) return { kind: "managed", view: "design" };
      if ((DESIGN_PAGES as readonly string[]).includes(id))
        return {
          kind: "managed",
          view: "design",
          system: section,
          page: id as DesignPage,
        };
      return { kind: "managed", view: "design", system: section };
    }
    if (
      (DESIGN_SECTIONS as readonly string[]).includes(section) &&
      member === undefined &&
      rest.length === 0
    ) {
      const known = section as DesignSection;
      if (id === undefined)
        return { kind: "managed", view: "design", section: known };
      if (known !== "artwork" && isCanonicalUuid(id))
        return { kind: "managed", view: "design", section: known, id };
    }
    return { kind: "managed", view: "design" };
  }
  if (
    managedRoutes &&
    head.startsWith(MANAGED_REVIEW_PREFIX) &&
    isCanonicalUuid(head.slice(MANAGED_REVIEW_PREFIX.length))
  )
    return {
      kind: "managed",
      view: "review",
      id: head.slice(MANAGED_REVIEW_PREFIX.length),
    };
  if (
    managedRoutes &&
    head.startsWith(MANAGED_FOLDER_REVIEW_PREFIX) &&
    isCanonicalUuid(head.slice(MANAGED_FOLDER_REVIEW_PREFIX.length))
  )
    return {
      kind: "managed",
      view: "folder-review",
      id: head.slice(MANAGED_FOLDER_REVIEW_PREFIX.length),
    };
  if (
    managedRoutes &&
    head.startsWith(MANAGED_PUBLICATION_PREFIX) &&
    isCanonicalUuid(head.slice(MANAGED_PUBLICATION_PREFIX.length))
  )
    return {
      kind: "managed",
      view: "publication",
      id: head.slice(MANAGED_PUBLICATION_PREFIX.length),
    };
  if (managedRoutes && head.startsWith(MANAGED_DOC_PREFIX)) {
    const block = blockRouteOf(head.slice(MANAGED_DOC_PREFIX.length));
    if (block) return block;
  }
  if (
    managedRoutes &&
    head.startsWith(MANAGED_DOC_PREFIX) &&
    isCanonicalUuid(head.slice(MANAGED_DOC_PREFIX.length))
  ) {
    const id = head.slice(MANAGED_DOC_PREFIX.length);
    const compare = compareFromParts(parts);
    const historyPart = parts.find((part) => part.startsWith("history="));
    const history = historyPart?.slice("history=".length);
    const figurePart = parts.find((part) => part.startsWith("figure="));
    const figure = figurePart?.slice("figure=".length);
    const scope = readWhiteboardScope(parts);
    return {
      kind: "doc",
      path: managedPath(id),
      ...flags,
      ...(scope ? { scope } : {}),
      ...(parts.includes("edit-story") ? { editStory: true } : {}),
      ...(compare ? { compare } : {}),
      ...(history && isCanonicalUuid(history) ? { history } : {}),
      ...(figure && FIGURE_ID.test(figure) ? { figure } : {}),
      ...readBundleAddress(id, parts),
    };
  }
  if (managedRoutes && head.startsWith(CHART_PICTURE_PREFIX)) {
    const picture = chartPictureOf(hash.replace(/^#/, ""));
    if (picture) return { kind: "chart-picture", ...picture };
  }
  if (managedRoutes && head.startsWith(DIAGRAM_PICTURE_PREFIX)) {
    const picture = diagramPictureOf(hash.replace(/^#/, ""));
    if (picture) return { kind: "diagram-picture", ...picture };
  }
  if (managedRoutes && head.startsWith(BOARD_EXPORT_PREFIX)) {
    const board = boardExportOf(hash.replace(/^#/, ""));
    if (board) return { kind: "board-export", ...board };
  }
  if (managedRoutes && head.startsWith(DESIGN_PICTURE_PREFIX)) {
    const picture = designPictureOf(hash.replace(/^#/, ""));
    if (picture) return { kind: "design-picture", ...picture };
  }
  if (managedRoutes && head.startsWith(STORY_ROUTE_PREFIX)) {
    const [id = "", ...rest] = head.slice(STORY_ROUTE_PREFIX.length).split("/");
    if (isCanonicalUuid(id)) {
      const at = rest.map(decodeSegment).join("/");
      const print = parts.includes(STORY_PRINT_PARAM);
      const view = parts.find((part) => part.startsWith("view="))?.slice(5);
      const revision = parts
        .find((part) => part.startsWith("revision="))
        ?.slice(9);
      const storyView =
        view === "publication-live" ||
        view === "publication-approved" ||
        view === "revision-live" ||
        view === "revision-pinned"
          ? view
          : undefined;
      const scenePart = print
        ? parts.find((part) => part.startsWith(`${STORY_SCENE_PARAM}=`))
        : undefined;
      const scene = scenePart?.slice(STORY_SCENE_PARAM.length + 1);
      const readerRoute = parts
        .find((part) => part.startsWith("route="))
        ?.slice("route=".length);
      return {
        kind: "story",
        id,
        ...(at ? { at } : {}),
        ...(storyView ? { view: storyView } : {}),
        ...(revision && isCanonicalUuid(revision) ? { revision } : {}),
        ...(!at && readerRoute && STORY_ROUTE_ID.test(readerRoute)
          ? { route: readerRoute }
          : {}),
        ...(at && parts.includes("alone=1") ? { alone: true } : {}),
        ...(!at && parts.includes("tab=scenes") ? { scenesTab: true } : {}),
        ...(present ? { present: true } : {}),
        ...(print ? { print: true } : {}),
        ...(print && parts.includes(STORY_RENDER_PARAM)
          ? { render: true }
          : {}),
        ...(print && parts.includes(STORY_DRAFT_PARAM) ? { draft: true } : {}),
        ...(scene && STORY_SCENE_KEY.test(scene) ? { scene } : {}),
        ...(find ? { find } : {}),
      };
    }
  }
  if (head === "settings") {
    const releasePart = parts.find((part) => part.startsWith("release="));
    const release = releasePart
      ? decodeSegment(releasePart.slice("release=".length))
      : undefined;
    if (release && RELEASE_NAME.test(release))
      return { kind: "settings", release };
    const tab = settingsTabOf(
      parts.find((part) => part.startsWith("tab="))?.slice("tab=".length),
    );
    return tab ? { kind: "settings", tab } : { kind: "settings" };
  }
  // DG-24: v1's bare `#icons[/<vendor>]` opens the catalog; `#dev/icons` stays the dev sheet.
  if (head === "icons" || head.startsWith("icons/")) {
    const [, vendor] = head.split("/").map(decodeSegment);
    return {
      kind: "catalog",
      ...(vendor ? { vendor } : {}),
      browser: {
        ...parseBrowserParams(hash),
        collection: "catalog",
        vendor: vendor ?? "",
      },
    };
  }
  const dev = devName(head);
  if (dev !== null) return { kind: "dev", name: dev };
  return { kind: "home", browser: parseBrowserParams(hash) };
}

/**
 * DG-165: `<documentId>/block/<blockId>` (the part after `m/doc/`) as the block page's route;
 * anything else (another suffix, a non-canonical id) is null and the hash is read as before.
 */
function blockRouteOf(
  rest: string,
): Extract<Route, { kind: "managed"; view: "block" }> | null {
  const at = rest.indexOf(MANAGED_BLOCK_SEGMENT);
  if (at < 0) return null;
  const documentId = rest.slice(0, at);
  const blockId = rest.slice(at + MANAGED_BLOCK_SEGMENT.length);
  return isCanonicalUuid(documentId) && isCanonicalUuid(blockId)
    ? { kind: "managed", view: "block", documentId, blockId }
    : null;
}

/** DG-484: a story address's `&find=` part, or nothing. */
function storyFind(words: readonly string[] | undefined): string {
  const value = words ? writeFind(words) : null;
  return value === null ? "" : `&${FIND_PARAM}=${value}`;
}

/** The canonical hash of a route (`parseRoute(toHash(r))` equals `r`). */
export function toHash(route: Route): string {
  switch (route.kind) {
    case "empty":
      return "#workspace";
    case "home":
      return `#home${route.browser ? browserParams(route.browser) : ""}`;
    case "doc": {
      const params = [
        ...(route.canvasOnly ? ["canvas=only"] : []),
        ...(route.into?.length
          ? [`into=${encodeURIComponent(route.into.join("."))}`]
          : []),
        ...(route.present ? [PRESENT_PARAM] : []),
        ...(route.step !== undefined ? [`${STEP_PARAM}=${route.step}`] : []),
        ...(route.focus ? [`focus=${encodeURIComponent(route.focus)}`] : []),
        ...(route.lens === "visual" ? [`${LENS_PARAM}=visual`] : []),
      ];
      const managedId = managedDocumentId(route.path);
      if (managedId !== null && route.editStory) params.push("edit-story");
      const place =
        managedId !== null
          ? writeBundleAddress(managedId, {
              ...(route.part !== undefined ? { part: route.part } : {}),
              ...(route.section !== undefined
                ? { section: route.section }
                : {}),
            })
          : null;
      if (place !== null) params.push(place);
      if (managedId !== null && route.compare)
        params.push(`${COMPARE_PARAM}=${formatComparePair(route.compare)}`);
      if (managedId !== null && route.history)
        params.push(`history=${route.history}`);
      if (
        managedId !== null &&
        route.figure !== undefined &&
        FIGURE_ID.test(route.figure)
      )
        params.push(`figure=${route.figure}`);
      const scope =
        managedId !== null && route.scope
          ? writeWhiteboardScope(route.scope)
          : null;
      if (scope !== null) params.push(scope);
      const findValue = route.find ? writeFind(route.find) : null;
      if (findValue !== null) params.push(`${FIND_PARAM}=${findValue}`);
      const head =
        managedId !== null
          ? `${MANAGED_DOC_PREFIX}${managedId}`
          : route.path !== null
            ? `${DOC_PREFIX}${encodePath(route.path)}`
            : route.share !== undefined
              ? new URLSearchParams({ doc: route.share }).toString()
              : "";
      const body = [head, ...params].filter((part) => part !== "").join("&");
      return body === "" ? "#home" : `#${body}`;
    }
    case "catalog":
      return `#${[
        "catalog",
        route.vendor,
        route.vendor ? route.entry : undefined,
      ]
        .filter((part): part is string => Boolean(part))
        .map(encodePath)
        .join(
          "/",
        )}${route.browser ? browserParams(route.browser, Boolean(route.entry)) : ""}`;
    case "settings":
      return route.release && RELEASE_NAME.test(route.release)
        ? `#settings&release=${encodeURIComponent(route.release)}`
        : route.tab && settingsTabOf(route.tab)
          ? `#settings&tab=${route.tab}`
          : "#settings";
    case "dev":
      return `#${DEV_PREFIX}${route.name}`;
    case "chart-picture":
      return `#${CHART_PICTURE_PREFIX}${route.id}&${route.revision ? `revision=${route.revision}` : `publication=${route.publication}`}&width=${route.width}&theme=${route.theme}`;
    case "diagram-picture":
      return `#${DIAGRAM_PICTURE_PREFIX}${route.id}&revision=${route.revision}&width=${route.width}&theme=${route.theme}`;
    case "board-export":
      return `#${BOARD_EXPORT_PREFIX}${route.id}&${route.revision ? `revision=${route.revision}` : `publication=${route.publication}`}&theme=${route.theme}&${route.format === "pdf" ? `pdf=${route.pages.join(",")}` : `png=${[route.box.x, route.box.y, route.box.w, route.box.h].map((n) => String(n + 0)).join(",")}&size=${route.width}x${route.height}`}`;
    case "design-picture":
      return `#${DESIGN_PICTURE_PREFIX}${route.draft}&design=${route.design}&sample=${route.sample}&theme=${route.theme}`;
    case "story":
      return `#${STORY_ROUTE_PREFIX}${route.id}${route.at ? `/${encodePath(route.at)}` : ""}${route.view ? `&view=${route.view}` : ""}${route.revision ? `&revision=${route.revision}` : ""}${route.route && STORY_ROUTE_ID.test(route.route) ? `&route=${route.route}` : ""}${route.alone ? "&alone=1" : ""}${route.scenesTab ? "&tab=scenes" : ""}${route.present ? `&${PRESENT_PARAM}` : ""}${route.print ? `&${STORY_PRINT_PARAM}${route.render ? `&${STORY_RENDER_PARAM}` : ""}${route.draft ? `&${STORY_DRAFT_PARAM}` : ""}${route.scene && STORY_SCENE_KEY.test(route.scene) ? `&${STORY_SCENE_PARAM}=${route.scene}` : ""}` : ""}${storyFind(route.find)}`;
    case "managed":
      switch (route.view) {
        case "how-to-build":
          return `#${MANAGED_GUIDE}${route.example && GUIDE_EXAMPLE.test(route.example) ? `/${route.example}` : ""}`;
        case "trash":
          return `#${MANAGED_TRASH}`;
        case "reviews":
          return `#${MANAGED_REVIEWS}`;
        case "reviews-and-trash":
          return `#${MANAGED_REVIEWS_AND_TRASH}`;
        case "projects":
          return `#${MANAGED_PROJECTS}`;
        case "design":
          return `#${MANAGED_DESIGN}${route.system ? `/${route.system}${route.page ? `/${route.page}${route.member ? `/${route.member}` : ""}` : ""}` : route.section ? `/${route.section}${route.id && route.section !== "artwork" ? `/${route.id}` : ""}` : ""}`;
        case "review":
          return `#${MANAGED_REVIEW_PREFIX}${route.id}`;
        case "folder-review":
          return `#${MANAGED_FOLDER_REVIEW_PREFIX}${route.id}`;
        case "publication":
          return `#${MANAGED_PUBLICATION_PREFIX}${route.id}`;
        case "document":
          return `#${MANAGED_DOC_PREFIX}${route.id}`;
        case "block":
          return `#${MANAGED_DOC_PREFIX}${route.documentId}${MANAGED_BLOCK_SEGMENT}${route.blockId}`;
      }
  }
}

/** DG-146: the bundle part and chapter `route` names for the document at `path` (else none). */
export function bundlePlaceOf(route: Route, path: string): BundlePlace {
  if (route.kind !== "doc" || route.path !== path) return {};
  return {
    ...(route.part !== undefined ? { part: route.part } : {}),
    ...(route.section !== undefined ? { section: route.section } : {}),
  };
}

/**
 * DG-146: the route of the document at `path` showing `place`: `route`'s other params (a step,
 * presenting, the lens) kept when it is that document's, its old part and chapter replaced.
 */
export function withBundlePlace(
  route: Route,
  path: string,
  place: BundlePlace,
): Route {
  const base: Extract<Route, { kind: "doc" }> =
    route.kind === "doc" && route.path === path
      ? { ...route }
      : { kind: "doc", path };
  delete base.part;
  delete base.section;
  return {
    ...base,
    ...(place.part !== undefined ? { part: place.part } : {}),
    ...(place.section !== undefined ? { section: place.section } : {}),
  };
}

/** Go to a route. `replace`: no new Back step (a redirect, a renamed file). */
export function navigate(
  route: Route,
  options: { replace?: boolean } = {},
): void {
  const hash = toHash(route);
  if (hash === window.location.hash) return;
  if (!flushAuthoring()) return;
  // A fragment-only `replace` fires `hashchange` like an assignment does.
  if (options.replace) window.location.replace(hash);
  else window.location.hash = hash;
}

/** The current route. */
export function useRoute(): Route {
  const hash = useRawHash();
  return useMemo(() => parseRoute(hash), [hash]);
}

/**
 * The hash the v1 galleries read. Under `#dev/…` it is given back in v1's form (`#dev/legend/
 * none` → `#legend/none`), so each gallery keeps parsing its own grammar unchanged.
 */
export function useHash(): string {
  const hash = useRawHash();
  return hash.startsWith(`#${DEV_PREFIX}`)
    ? `#${hash.slice(DEV_PREFIX.length + 1)}`
    : hash;
}
