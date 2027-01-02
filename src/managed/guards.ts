import type { TableImport } from "./table-import/import-model";
import type { CatalogRefEntry } from "../spec/dialect/catalog-refs";
import type { EffectiveTheme } from "../spec/theme-resolution.mjs";
import type {
  ColourRow,
  ColoursPart,
  ColourValue,
  ContrastMeasure,
  TypePart,
} from "../design/system-colours-type-model";
import type {
  ArtworkPart,
  ArtworkPiece,
  LogoVariant,
  LogosPart,
} from "../design/system-artwork-logos-model";
import type {
  SlideLayout,
  SlideRect,
  SlideSlot,
  SlidesDesign,
  SystemSlides,
} from "../design/system-slides-model";
import type {
  ColourPair,
  DiagramsPart,
  DocumentDesignPart,
  DocumentPart,
  DocumentsPart,
} from "../design/system-documents-diagrams-model";
import type { StageBackground, StageRole } from "../spec/story-stage.mjs";
/**
 * Strict response guards for the managed API (schema/managed-api.v1.json).
 *
 * Every managed body the browser reads passes through one of these before any UI sees it:
 * exact keys (the contract forbids additional properties), types, enums, string bounds,
 * UUID and date-time formats. A body that deviates is refused as a whole, never partially
 * trusted. `scripts/tests/managed-ui-client.test.mjs` checks the guards against the schema
 * itself (ajv) with the same fixtures, so a contract change that the guards miss fails there.
 */

import type {
  DownloadCell,
  DownloadColumn,
  DownloadPlan,
  DownloadRow,
  DownloadTable,
} from "./table-download/download-model";
import { CANONICAL_UUID } from "./uuid";

export type DocumentKind =
  | "diagram"
  | "component"
  | "catalog-entry"
  | "doc"
  | "image"
  | "story"
  | "story-template"
  | "project"
  | "product"
  // DG-320: the theme and the document design (Design area, RS-27).
  | "theme"
  | "document-design"
  // DG-533: the whiteboard (RS-40): created from the Create dialog, edited on its page (DG-534).
  | "whiteboard"
  // DG-554: the chart (RS-42): created from the Create dialog, edited on its page (DG-555).
  | "chart"
  // DG-547: the theme package (RS-41): made by the server, changed through a draft of it.
  | "design-package"
  // DG-584: the table (RS-45): its definition stored here, its rows in the row store.
  | "table"
  // DG-587: the workbook: its name, purpose and shared choices; its tables belong to it.
  | "workbook"
  // DG-590: the form: questions answered into a table; stored by the server, offered nowhere yet.
  | "form";
export type Visibility = "shared" | "private";

/**
 * DG-508: who else can open a listed folder or document, sent only to whoever may change its
 * sharing (the access dialog's own rule). `people` counts distinct people and groups other than
 * the caller, `everyone` is Everyone signed in, `own` the grants on the item itself, `inherited`
 * whether anyone reaches it through a parent. `names`: up to two people's display names, own
 * grants first; groups are never named.
 */
export interface SharingSummary {
  people: number;
  everyone: boolean;
  own: number;
  inherited: boolean;
  names?: string[];
}

export interface ManagedFolder {
  id: string;
  parentId: string | null;
  name: string;
  accessMode: "inherited" | "restricted";
  ownerIds: string[];
  policyRevision: string;
  /**
   * Optional (DG-75 step 2 seam): a plain display name (1-256 characters, no subject ID) of
   * the Personal area's owner on a colleague's Personal folder in Shared. Never required.
   */
  ownerDisplay?: string;
  /**
   * Optional (DG-126): the fixed area slot of the Public root, its fixed children and a Personal
   * root's Diagrams, Documents (DG-180), Components and Catalog (DG-129). Absent on every other
   * folder.
   */
  slot?: FolderSlot;
  /**
   * Optional (DG-260, RS-23 §3): on a project folder, the profile file it holds and what its
   * rows and tiles show. Absent on every other folder.
   */
  profile?: FolderProfile;
  /**
   * Optional (DG-256, RS-22 §5): on a product folder, its product as the sidebar and tiles show
   * it, beside `profile` with kind `product`. Absent on every other folder.
   */
  product?: FolderProduct;
  /**
   * Optional (DG-153): created and last renamed, moved or re-owned times, and the first owner
   * with display name. Absent from servers before schema 31.
   */
  createdAt?: string;
  updatedAt?: string;
  owner?: SubjectDisplay;
  /**
   * Optional (DG-300): where the caller placed this item in Shared with me. Only
   * `GET /api/v1/shared` sends it; absent everywhere else.
   */
  sharedPlacement?: SharedPlacement;
  /** Optional (DG-319): the folder's tags in their order; absent when it has none. */
  tags?: string[];
  /** Optional (DG-508): the sharing summary, for whoever may change this folder's sharing. */
  sharing?: SharingSummary;
  /**
   * Optional (DG-611-c, folder list responses): the nearest folder design system, `packageId`
   * null when the caller may not read it; null when no folder up the chain names one.
   */
  design?: { packageId: string | null; inherited: boolean } | null;
}

/** DG-300 `components.schemas.SharedPlacement`: the caller's own place for a Shared item. */
export type SharedPlacement =
  | { area: "top" | "everyone"; sharedWithEveryone: boolean }
  | { area: "folder"; folderId: string; sharedWithEveryone: boolean };

/** DG-300 `components.schemas.SharedArrangementFolder`: one of the caller's own Shared folders. */
export interface SharedArrangementFolder {
  id: string;
  parentId: string | null;
  name: string;
  createdAt: string;
  updatedAt: string;
  etag: string;
}

/** The profile kinds a folder can carry (RS-23 §3; `product` DG-256, RS-22 §5). */
export const FOLDER_PROFILE_KINDS = ["project", "product"] as const;
/** RS-23 §1 `type`. */
export const PROJECT_TYPES = [
  "software",
  "extension",
  "mcp-server",
  "demo",
  "story",
  "research",
  "other",
] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];
/** RS-23 §1 `stage`, in the stepper's order. */
export const PROJECT_STAGES = [
  "planning",
  "building",
  "testing",
  "released",
  "archived",
] as const;
export type ProjectStage = (typeof PROJECT_STAGES)[number];

/** `Folder.profile` (RS-23 §3) of a project folder. */
export interface ProjectFolderProfile {
  kind: "project";
  documentId: string;
  name: string;
  slug: string;
  iconDocumentId: string | null;
  stage: ProjectStage;
  type: ProjectType;
}

/**
 * `Folder.profile` of a product folder (DG-256, RS-22 §5): a product has no stage or type, and
 * a name or slug its file does not carry well-formed is null.
 */
export interface ProductFolderProfile {
  kind: "product";
  documentId: string;
  name: string | null;
  slug: string | null;
  iconDocumentId: string | null;
  /** DG-311: `defaults.icon` when it names a catalog entry (`catalog/<vendor>/<entry>`). */
  iconCatalog: string | null;
  stage: null;
  type: null;
}

/** `Folder.profile` (RS-23 §3; product DG-256). */
export type FolderProfile = ProjectFolderProfile | ProductFolderProfile;

/** `Folder.product` (DG-256, RS-22 §5 `FolderProduct`). */
export interface FolderProduct {
  documentId: string;
  name: string | null;
  slug: string | null;
  iconDocumentId: string | null;
  /** DG-311: `defaults.icon` when it names a catalog entry (`catalog/<vendor>/<entry>`). */
  iconCatalog: string | null;
  summary: string | null;
  /** DG-259: the catalog entry the product names (`catalog/<vendor>/<key>`). */
  catalog: string | null;
}

/**
 * The fixed folders' slots, in the order the sidebar, Home and Explorer show them. DG-298 (owner
 * decision 2026-11-01): Public's sections are Products, Assets, Projects, Templates and Examples;
 * the former Diagrams, Documents and Components sections are ordinary folders under Assets (no
 * slot). Catalog is its own top-level area (DG-299): its root slot is `catalog-root`, outside the Public tree.
 */
export const FOLDER_SLOTS = [
  "public-root",
  "public-products",
  "public-assets",
  "public-projects",
  "public-templates",
  "public-examples",
  "catalog-root",
  // DG-320: the Design root and its sections Themes, Story designs and Document designs.
  "design-root",
  "design-themes",
  "design-stories",
  "design-documents",
] as const;
export type FolderSlot = (typeof FOLDER_SLOTS)[number];

export interface SubjectDisplay {
  id: string;
  displayName: string;
}

export interface Lineage {
  sourceDocumentId: string;
  sourcePublicationId: string;
  sourceRevisionId: string;
}

export interface ManagedDocument {
  id: string;
  folderId: string;
  title: string;
  kind: DocumentKind;
  visibility: Visibility;
  ownerId: string;
  headRevisionId: string;
  publicationId: string | null;
  lineage: Lineage | null;
  /**
   * The Public document an approved folder proposal created from this one (DG-128); its later
   * proposals target that document. Absent from servers before DG-128.
   */
  publishedAs?: string | null;
  /**
   * The document, story or whiteboard a chart belongs to (DG-574), or the workbook as well for a
   * table (DG-587); absent in the library.
   */
  parentDocumentId?: string;
  /** A table's place among the tables of what it belongs to (DG-587); absent for every other. */
  position?: number;
  /**
   * DG-629: on the single read of a design draft copied as a new design and never published, the
   * publication it was copied from. Absent everywhere else.
   */
  copiedFromPublicationId?: string;
  /**
   * DG-557: on the answer of `createFromTemplate`, the template's publication it was copied from.
   * Absent everywhere else.
   */
  templatePublicationId?: string;
  /**
   * DG-593: why the chart this answer created in Public, or moved to the library there, stayed a
   * draft. Absent when it did not, and everywhere else.
   */
  stayedDraft?: StayedDraft;
  /**
   * DG-610: on the single read of a story, document or diagram, its brand mode (off when its
   * front matter holds `brand: off`). Absent for every other kind and on listings.
   */
  brand?: "on" | "off";
  deletedAt: null;
  version: string;
  /**
   * Optional (DG-153): created and last-edited times and the owner with display name. Absent
   * from servers before schema 31.
   */
  createdAt?: string;
  updatedAt?: string;
  owner?: SubjectDisplay;
  /**
   * False when the caller reads this draft only as a reader of a folder in someone's Personal
   * area (owner decision 2026-10-24): every revision opens, nothing may be changed. Absent for its
   * authors.
   */
  canEdit?: false;
  /**
   * Optional (DG-301): where the caller placed a single shared document in Shared with me.
   * Only `GET /api/v1/shared/documents` sends it; absent everywhere else.
   */
  sharedPlacement?: SharedPlacement;
  /** Optional (DG-319): the document's tags in their order; absent when it has none. */
  tags?: string[];
  /** Optional (DG-508): the sharing summary, for whoever may change this document's sharing. */
  sharing?: SharingSummary;
  /**
   * Optional (DG-611-c, document list responses): the label of the design system a story,
   * document or diagram draws with (null when the caller may not read it) and whether it names
   * its own design; null for other kinds. With `source` (DG-611) on a single read that asks for
   * the design, where null means it is not told: what decided the design, and the folder that
   * supplies it when the caller may read that folder.
   */
  design?: {
    name: string | null;
    chosen: boolean;
    source?: DocumentDesignSource;
  } | null;
}

/** What decided a design, in the words of the contract's `EffectiveTheme` source step. */
const DESIGN_STEPS = ["own", "folder", "default", "as-approved"] as const;

/** DG-611: where a single document read says the design comes from. */
export interface DocumentDesignSource {
  step: (typeof DESIGN_STEPS)[number];
  folder: { id: string; name: string } | null;
}

export interface Diagnostic {
  severity: "info" | "warning" | "error";
  message: string;
  stage?: string;
  code?: string;
  range?: [number, number];
}

/** DG-557: one converted chart of the text it comes with (`converted-charts.tsx`). */
export interface ConvertedChart {
  /** `ws/<id>`, as the text writes it; no saved chart need exist behind it. */
  reference: string;
  /** The chart source, with its own inline rows. */
  yaml: string;
}

/** DG-593: why what was just saved in Public stayed a draft. */
export interface StayedDraft {
  /** A code such as `reads-table`; later servers may send others. */
  reason: string;
  /** The same for people. */
  message: string;
}

export interface ManagedRevision {
  id: string;
  documentId: string;
  parentRevisionId: string | null;
  restoredFromRevisionId: string | null;
  actorId: string;
  createdAt: string;
  summary: string;
  yaml: string;
  contentHash: string;
  schemaVersion: string;
  valid: boolean;
  diagnostics: Diagnostic[];
  lineage: Lineage | null;
  reviewBasePublicationId: string | null;
  /** Optional (DG-77 seam): the revision author's `SubjectDisplay`. Never required. */
  author?: SubjectDisplay;
  /**
   * DG-534: a whiteboard's highest deleted ID per generated prefix (getRevision, saveRevision and
   * restoreRevision); new IDs are numbered above them.
   */
  highestRetiredIds?: string[];
  /**
   * DG-557: the charts of an earlier revision's old forms, converted when it was read: `yaml`
   * then places them by these references (`contentHash` stays the stored text's). Absent when
   * nothing was converted.
   */
  convertedCharts?: ConvertedChart[];
  /**
   * DG-593: true when the save or restore this answers wrote at least one person's name into the
   * table as ordinary text, because a column shows people no more. Absent otherwise.
   */
  namesWritten?: boolean;
  /**
   * DG-593: why the chart this answer saved or restored in Public stayed a draft. Absent when it
   * did not, and on every read.
   */
  stayedDraft?: StayedDraft;
}

export interface CompareChange {
  kind: "node" | "edge" | "property" | "metadata";
  path: string;
  change: "added" | "removed" | "changed";
}

export interface ManagedCompare {
  baseRevisionId: string;
  targetRevisionId: string;
  exactYamlDiff: string;
  changes: CompareChange[];
  semanticStatus: "available" | "unavailable";
}

export interface CapabilityValue {
  allowed: boolean;
  reason: string;
}

export interface DeletedDocument {
  id: string;
  folderId: string;
  title: string;
  kind: DocumentKind;
  visibility: Visibility;
  owner: { id: string; displayName: string };
  deletedAt: string;
  restore: CapabilityValue;
  /** Optional (DG-153): the last edit before the deletion. Absent before schema 31. */
  updatedAt?: string;
}

/**
 * `components.schemas.DeletedFolderItem` (GitHub #16): a folder in the Trash, deleted with
 * everything inside it; restoring it brings all of that back.
 */
export interface DeletedFolder {
  id: string;
  name: string;
  deletedAt: string;
  deletedBy: SubjectDisplay;
  restore: CapabilityValue;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/**
 * One problem of a refused write: its sentence and what it is about. A refused story save names a
 * scene (`sceneId`, `line`); DG-165: a refused block definition names the dotted key (`path`,
 * `BlockProblem`), its `sceneId` and `line` then null.
 */
export interface RefusedProblem {
  message: string;
  sceneId: string | null;
  /** The slide's first line in the refused text. */
  line: number | null;
  /** DG-165: the dotted key of a block definition the problem is about ("" for the whole). */
  path?: string;
  /** DG-533: a refused whiteboard's dialect diagnostic code (`reused-id`, …). */
  code?: string;
  /** DG-561: where the chart editor fixes a chart check that refused a publication. */
  route?: ProblemRoute;
}

/** DG-561: a chart check's route to its fix (`ChartCheckRoute` in src/chart/chart-checks.d.mts). */
export type ProblemRoute =
  | {
      view: "chart";
      select: {
        kind: "headline" | "subheader" | "source" | "series" | "axis" | "part";
        id?: string;
      };
    }
  | { view: "chart"; section: string }
  | { view: "chart"; setting: string }
  | { view: "data"; column?: string };

const ROUTE_SELECT_KINDS = [
  "headline",
  "subheader",
  "source",
  "series",
  "axis",
  "part",
] as const;

/** DG-561: one route of the contract's `Error.problems[].route`. */
function problemRoute(value: unknown, where: string): ProblemRoute {
  const r = shape(
    value,
    where,
    ["view"],
    ["select", "section", "setting", "column"],
  );
  const view = oneOf(r.view, `${where}.view`, ["chart", "data"] as const);
  const keys = ["select", "section", "setting", "column"].filter(
    (key) => key in r,
  );
  if (view === "data") {
    if (keys.some((key) => key !== "column")) fail(where);
    return "column" in r
      ? {
          view,
          column: string(r.column, `${where}.column`, { min: 1, max: 4096 }),
        }
      : { view };
  }
  if (keys.length !== 1) fail(where);
  if ("select" in r) {
    const s = shape(r.select, `${where}.select`, ["kind"], ["id"]);
    return {
      view,
      select: {
        kind: oneOf(s.kind, `${where}.select.kind`, ROUTE_SELECT_KINDS),
        ...("id" in s
          ? { id: string(s.id, `${where}.select.id`, { min: 1, max: 4096 }) }
          : {}),
      },
    };
  }
  if ("section" in r)
    return {
      view,
      section: string(r.section, `${where}.section`, { min: 1, max: 64 }),
    };
  return {
    view,
    setting: string(r.setting, `${where}.setting`, { min: 1, max: 64 }),
  };
}

/** DG-610: the workspace settings, one of which would allow what each brand rule refuses. */
const BRAND_RULE_SETTINGS = {
  "off-brand-public": ["offBrandPublic"],
  "folder-design-system-public": ["folderSystemsPublic"],
  "public-move-trashed": ["offBrandPublic", "folderSystemsPublic"],
} as const;

/** `components.schemas.BrandRefusal`: why a brand rule keeps a file out of Public (DG-610). */
export interface BrandRefusal {
  documentId: string;
  /** The folder system the asset would be drawn with; `null` when there is none, or the caller may not read it. */
  designSystem: { id: string; name: string } | null;
  setting: (typeof BRAND_RULE_SETTINGS)[keyof typeof BRAND_RULE_SETTINGS][number];
  redraw: boolean;
  /** The first colour values written in the file's text, at most 20. */
  colourValues: string[];
}

export interface ErrorBody {
  error: string;
  code: string;
  requestId: string;
  problems?: RefusedProblem[];
  /** DG-343/DG-525: the named refusal rule (`REFUSAL_RULES`) the refusal met. */
  rule?: string;
  /** DG-610: with the two brand rules only. */
  brandRefusal?: BrandRefusal;
  /** DG-610: with `brand-colours-left` only. */
  brandColours?: BrandColours;
  /** DG-591 `view-uses-internal` (and the row refusals): the column's key, table and label. */
  key?: string | null;
  table?: string | null;
  column?: string | null;
  /** DG-592: the other import a person has running, with the 429 that refuses a second one. */
  import?: { importId: string; folderId: string };
  /** DG-592: the parts of a file the server still misses, with the 409 of finish. */
  missingParts?: number[];
  /** DG-593 `too-large-to-draw`: `rows` or `time`. */
  reason?: string;
}

/** DG-610: the colour values that keep a file off brand (`brand-colours-left`). */
export interface BrandColours {
  /** At most 20 distinct values, each at most 120 characters. */
  values: string[];
  /** True when the list was cut. */
  more: boolean;
}

/** Thrown when a body does not match the contract; carries the failing location only. */
export class ManagedResponseError extends Error {
  constructor(readonly where: string) {
    super(`Unexpected managed response at ${where}`);
    this.name = "ManagedResponseError";
  }
}

// ── Primitives ──────────────────────────────────────────────────────────────────────────

type Obj = Record<string, unknown>;

const STRING_MAX = 4096;
// Canonical lowercase only: one rule with the client and the route (uuid.ts).
const UUID = CANONICAL_UUID;
/** A font download of a design system's Type part: only the server's own font route, never any href. */
const THEME_FONT_URL = /^\/api\/v1\/theme-fonts\?font=sha256:[0-9a-f]{64}$/;
// ajv-formats full `date-time` (time zone required).
const DATE_TIME =
  /^\d\d\d\d-[0-1]\d-[0-3]\d[t\s](?:[0-2]\d:[0-5]\d:[0-5]\d|23:59:60)(?:\.\d+)?(?:z|[+-]\d\d(?::?\d\d)?)$/i;
/** The contract's title/summary pattern: no NUL and no lone surrogate. */
// eslint-disable-next-line no-control-regex -- the contract forbids NUL exactly.
export const PLAIN_TEXT = /^[^\u0000\uD800-\uDFFF]*$/u;
const DECIMAL = /^(0|[1-9][0-9]*)$/;
const CONTENT_HASH = /^sha256:[a-f0-9]{64}$/;
/** `components.schemas.MutationETag`. */
export const ETAG = /^"[A-Za-z0-9_-]+"$/;

export const DOCUMENT_KINDS = [
  "diagram",
  "component",
  "catalog-entry",
  "doc",
  "image",
  "story",
  "story-template",
  "project",
  "product",
  "theme",
  "document-design",
  // DG-533: the contract lists it; without it no whiteboard could be read or created here.
  "whiteboard",
  // DG-554: the contract lists it; without it no chart could be read or created here.
  "chart",
  // DG-547: the contract lists it; a theme package is read and drafted here, never created.
  "design-package",
  // DG-584: the contract lists it; without it no list holding a table could be read here.
  "table",
  // DG-587: the contract lists it; without it no workbook could be opened here.
  "workbook",
  // DG-590: the contract lists it; without it no list holding a form could be read here.
  "form",
] as const;
export const VISIBILITIES = ["shared", "private"] as const;
export const ACCESS_MODES = ["inherited", "restricted"] as const;
export const DIAGNOSTIC_SEVERITIES = ["info", "warning", "error"] as const;
export const DIAGNOSTIC_STAGES = [
  "dialect",
  "flow-spec",
  "compatibility",
  "dependency",
  "catalog",
  "template",
  "structure",
  "brand",
  "references",
  "story",
] as const;
export const DIAGNOSTIC_CODES = [
  "ambiguous-entry",
  "ambiguous-story-target",
  "art-too-large",
  "bad-figure",
  "bad-flow",
  "bad-id",
  "bad-ref",
  "bad-svg",
  "catalog-context-unknown",
  "catalog-hierarchy-invalid",
  "catalog-reference-ambiguous",
  "catalog-reference-missing",
  "catalog-source-unavailable",
  "content-unreadable",
  "dangling-edge",
  "deprecated-dialect",
  "duplicate-id",
  "duplicate-step",
  "empty",
  "empty-name",
  "expand-ignored",
  "expand-limit",
  "expand-not-diagram",
  "external-in-zone",
  "font-broken",
  "font-unknown",
  "inner-flow",
  "invalid-layout",
  "invalid-style",
  "invalid-visual",
  "missing-field",
  "missing-owner",
  "missing-position",
  "missing-prop",
  "no-data",
  "no-port",
  "not-a-diagram",
  "not-in-enum",
  "out-of-range",
  "parent-conflict",
  "parent-cycle",
  "parent-not-container",
  "parent-not-zone",
  "port-limit",
  "position-without-manual",
  "ragged",
  "ref-cycle",
  "ref-depth",
  "ref-invalid",
  "ref-missing",
  "story-autoplay-reserved",
  "unknown-art",
  "unknown-class",
  "unknown-endpoint",
  "unknown-icon",
  "unknown-note-target",
  "unknown-parent",
  "unknown-part",
  "unknown-port",
  "unknown-prop",
  "unknown-provider",
  "unknown-story-target",
  "unknown-type",
  "unsupported-content-kind",
  "unsupported-flow-version",
  "unsupported-version",
  "wrong-field-type",
  "wrong-type",
  "yaml-duplicate-key",
  "yaml-syntax",
  "yaml-warning",
  "L-001",
  "L-002",
  "L-003",
  "L-004",
  "L-005",
  "L-006",
  "L-007",
  "L-008",
  "L-009",
  "L-010",
  "L-101",
  "L-102",
  "L-103",
  "L-104",
  "L-105",
  "L-106",
  "L-108",
  "L-109",
  "L-110",
  "L-111",
  "L-301",
  "L-302",
  "L-303",
  "L-312",
  "L-314",
  "L-401",
  "L-402",
  "L-403",
  "L-404",
  "L-405",
  "L-406",
  "L-407",
  "L-408",
  "L-409",
  "L-410",
  "L-411",
  "L-412",
  "L-413",
  "L-414",
  "L-415",
  "L-501",
  "L-502",
  "L-503",
  "L-504",
  "template-literal",
  "template-reference",
  "template-schema",
  "template-yaml",
  // DG-584: the table format's own codes (src/spec/table-source.mjs) and the stored table's
  // (server/managed/content-compatibility.mjs `inspectTable`).
  "bad-formula",
  "bad-value",
  "board-needs-choice",
  "circle",
  "colour-unknown-column",
  "duplicate-key",
  "duplicate-label",
  "duplicate-view-id",
  "examples-not-stored",
  "key-changed",
  "links-too-deep",
  "lookup-needs-link",
  "many-only-on-link",
  "names-not-asked",
  "no-tables",
  "order-function",
  "required-not-asked",
  "shared-choices",
  "syntax",
  "table-not-found",
  "template-link",
  "template-tables",
  "too-many-formulas",
  "too-many-links",
  "too-many-tables",
  "total-needs-number",
  "unknown-column",
  "unknown-function",
  "view-unknown-column",
  "wrong-kind",
] as const;
export const CHANGE_KINDS = ["node", "edge", "property", "metadata"] as const;
export const CHANGE_TYPES = ["added", "removed", "changed"] as const;
export const SEMANTIC_STATUSES = ["available", "unavailable"] as const;
export const CAPABILITY_REASONS = [
  "allowed",
  "forbidden",
  "unavailable",
  "not-found",
  "authentication-required",
  "gate-closed",
  "stale-base",
  "review-metadata-unavailable",
] as const;

function fail(where: string): never {
  throw new ManagedResponseError(where);
}

function object(value: unknown, where: string, keys: readonly string[]): Obj {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    fail(where);
  const own = Object.keys(value);
  if (own.some((key) => !keys.includes(key))) fail(where);
  return value as Obj;
}

/** All of `required` present and nothing outside `required ∪ optional`. */
function shape(
  value: unknown,
  where: string,
  required: readonly string[],
  optional: readonly string[] = [],
): Obj {
  const record = object(value, where, [...required, ...optional]);
  for (const key of required) if (!(key in record)) fail(`${where}.${key}`);
  return record;
}

function string(
  value: unknown,
  where: string,
  {
    min = 0,
    max = STRING_MAX,
    pattern,
  }: { min?: number; max?: number; pattern?: RegExp } = {},
): string {
  if (typeof value !== "string") fail(where);
  // JSON Schema lengths count code points.
  const length = [...value].length;
  if (length < min || length > max) fail(where);
  if (pattern && !pattern.test(value)) fail(where);
  return value;
}

function uuid(value: unknown, where: string, max = STRING_MAX): string {
  return string(value, where, { min: 1, max, pattern: UUID });
}

function nullable<T>(
  value: unknown,
  where: string,
  read: (v: unknown, w: string) => T,
): T | null {
  return value === null ? null : read(value, where);
}

function oneOf<T extends string>(
  value: unknown,
  where: string,
  values: readonly T[],
): T {
  if (typeof value !== "string" || !values.includes(value as T)) fail(where);
  return value as T;
}

function dateTime(value: unknown, where: string, max = STRING_MAX): string {
  const text = string(value, where, { max, pattern: DATE_TIME });
  if (Number.isNaN(Date.parse(text))) fail(where);
  return text;
}

function boolean(value: unknown, where: string): boolean {
  if (typeof value !== "boolean") fail(where);
  return value;
}

function integer(
  value: unknown,
  where: string,
  min: number,
  max: number,
): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  )
    fail(where);
  return value;
}

function array<T>(
  value: unknown,
  where: string,
  max: number,
  read: (item: unknown, where: string) => T,
): T[] {
  if (!Array.isArray(value) || value.length > max) fail(where);
  return value.map((item, index) => read(item, `${where}[${index}]`));
}

// ── Schemas ─────────────────────────────────────────────────────────────────────────────

/**
 * Optional members from the DG-75 step 2 / DG-77 seam: accepted when present, never required,
 * so the UI works with servers before and after it. Everything else stays exact.
 */
export const PLANNED_OPTIONAL = {
  Folder: [
    "ownerDisplay",
    "slot",
    "createdAt",
    "updatedAt",
    "owner",
    "profile",
    "product",
    // DG-300: where the caller placed a Shared item (only in `GET /api/v1/shared`);
    // accepted here, read by the Shared with me tree.
    "sharedPlacement",
    // DG-319: the folder's tags.
    "tags", // DG-508: the sharing summary, for whoever may change its sharing.
    "sharing",
    // DG-611-c: the item's design (folder and document list responses).
    "design",
  ],
  Document: [
    "publishedAs",
    // DG-574: the document, story or whiteboard an owned chart belongs to.
    "parentDocumentId",
    // DG-587: a table's place among the tables of what it belongs to.
    "position",
    // DG-629: the publication a copied design draft came from.
    "copiedFromPublicationId",
    // DG-557: the publication a document made from a template was copied from.
    "templatePublicationId",
    // DG-593: why a chart created in Public, or moved to the library there, stayed a draft.
    "stayedDraft",
    // DG-610: the brand mode on the single read of a story, document or diagram.
    "brand",
    "createdAt",
    "updatedAt",
    "owner",
    "canEdit",
    // DG-301: the caller's placement of a single shared document.
    "sharedPlacement",
    // DG-319: the document's tags.
    "tags", // DG-508: the sharing summary, for whoever may change its sharing.
    "sharing",
    // DG-611-c: the item's design (folder and document list responses).
    "design",
  ],
  Revision: [
    "author",
    "highestRetiredIds",
    "convertedCharts",
    "namesWritten",
    "stayedDraft",
  ],
  DeletedDocumentItem: ["updatedAt"],
  PublishedDocumentItem: ["createdAt", "updatedAt", "tags"],
  SearchHit: [
    "tags",
    // DG-480 (RS-38 contract 3): the ranked search's hit fields.
    "tier",
    "updatedAt",
    "createdAt",
    "owner",
    "state",
    "missing",
    "parts",
    "more",
  ],
} as const;

/** DG-319 `components.schemas.Tag`: free text, 1 to 40 characters, no control characters. */
// eslint-disable-next-line no-control-regex -- a tag refuses exactly these.
export const TAG_TEXT = /^[^\u0000-\u001f\u007f-\u009f]+$/u;
function tag(value: unknown, where: string): string {
  return string(value, where, { min: 1, max: 40, pattern: TAG_TEXT });
}
/** An item's `tags` member (DG-319): at most 32 tags. */
function tagList(value: unknown, where: string): string[] {
  return array(value, where, 32, tag);
}

/** DG-319 `components.schemas.ItemTags`: an item's tags and whether the caller may change them. */
export interface ItemTags {
  tags: string[];
  editable: boolean;
}
export function parseItemTags(value: unknown, where = "ItemTags"): ItemTags {
  const v = shape(value, where, ["tags", "editable"]);
  return {
    tags: tagList(v.tags, `${where}.tags`),
    editable: boolean(v.editable, `${where}.editable`),
  };
}

/** DG-319 `components.schemas.TagSuggestions`: tags in use that the caller may see. */
export interface TagSuggestion {
  label: string;
  uses: number;
}
export function parseTagSuggestions(
  value: unknown,
  where = "TagSuggestions",
): TagSuggestion[] {
  const v = shape(value, where, ["tags"]);
  return array(v.tags, `${where}.tags`, 100, (item, w) => {
    const s = shape(item, w, ["label", "uses"]);
    return {
      label: tag(s.label, `${w}.label`),
      uses: integer(s.uses, `${w}.uses`, 1, Number.MAX_SAFE_INTEGER),
    };
  });
}

/** The DG-153 times and owner of a Folder or Document, when the server sends them. */
function itemFields(
  v: Obj,
  where: string,
): { createdAt?: string; updatedAt?: string; owner?: SubjectDisplay } {
  return {
    ...("createdAt" in v
      ? { createdAt: dateTime(v.createdAt, `${where}.createdAt`, 64) }
      : {}),
    ...("updatedAt" in v
      ? { updatedAt: dateTime(v.updatedAt, `${where}.updatedAt`, 64) }
      : {}),
    ...("owner" in v
      ? { owner: parseSubjectDisplay(v.owner, `${where}.owner`) }
      : {}),
  };
}

/** `components.schemas.SubjectDisplay`. */
export function parseSubjectDisplay(
  value: unknown,
  where = "SubjectDisplay",
): SubjectDisplay {
  const v = shape(value, where, ["id", "displayName"]);
  return {
    id: string(v.id, `${where}.id`, { max: 36, pattern: UUID }),
    displayName: string(v.displayName, `${where}.displayName`, {
      min: 1,
      max: 256,
    }),
  };
}

export function parseFolder(value: unknown, where = "Folder"): ManagedFolder {
  const v = shape(
    value,
    where,
    ["id", "parentId", "name", "accessMode", "ownerIds", "policyRevision"],
    PLANNED_OPTIONAL.Folder,
  );
  const folder: ManagedFolder = {
    id: uuid(v.id, `${where}.id`),
    parentId: nullable(v.parentId, `${where}.parentId`, uuid),
    name: string(v.name, `${where}.name`, { min: 1 }),
    accessMode: oneOf(v.accessMode, `${where}.accessMode`, ACCESS_MODES),
    ownerIds: (() => {
      const ids = array(v.ownerIds, `${where}.ownerIds`, 1000, (id, w) =>
        uuid(id, w),
      );
      if (ids.length < 1) fail(`${where}.ownerIds`);
      return ids;
    })(),
    policyRevision: string(v.policyRevision, `${where}.policyRevision`, {
      max: 32,
      pattern: DECIMAL,
    }),
  };
  if ("ownerDisplay" in v)
    folder.ownerDisplay = string(v.ownerDisplay, `${where}.ownerDisplay`, {
      min: 1,
      max: 256,
    });
  if ("slot" in v) folder.slot = oneOf(v.slot, `${where}.slot`, FOLDER_SLOTS);
  if ("profile" in v)
    folder.profile = parseFolderProfile(v.profile, `${where}.profile`);
  if ("product" in v)
    folder.product = parseFolderProduct(v.product, `${where}.product`);
  if ("sharedPlacement" in v)
    folder.sharedPlacement = parseSharedPlacement(
      v.sharedPlacement,
      `${where}.sharedPlacement`,
    );
  if ("tags" in v) folder.tags = tagList(v.tags, `${where}.tags`);
  if ("sharing" in v)
    folder.sharing = parseSharingSummary(v.sharing, `${where}.sharing`);
  if ("design" in v)
    folder.design = nullable(v.design, `${where}.design`, (x, w) => {
      const d = shape(x, w, ["packageId", "inherited"]);
      return {
        packageId: nullable(d.packageId, `${w}.packageId`, (p, pw) =>
          uuid(p, pw, 36),
        ),
        inherited: boolean(d.inherited, `${w}.inherited`),
      };
    });
  return { ...folder, ...itemFields(v, where) };
}

/** DG-508 `components.schemas.SharingSummary`. */
export function parseSharingSummary(
  value: unknown,
  where: string,
): SharingSummary {
  const v = shape(
    value,
    where,
    ["people", "everyone", "own", "inherited"],
    ["names"],
  );
  const summary: SharingSummary = {
    people: integer(v.people, `${where}.people`, 0, Number.MAX_SAFE_INTEGER),
    everyone: boolean(v.everyone, `${where}.everyone`),
    own: integer(v.own, `${where}.own`, 0, Number.MAX_SAFE_INTEGER),
    inherited: boolean(v.inherited, `${where}.inherited`),
  };
  if ("names" in v) {
    const names = array(v.names, `${where}.names`, 2, (name, w) =>
      string(name, w, { min: 1, max: 256 }),
    );
    if (!names.length) fail(`${where}.names`);
    summary.names = names;
  }
  return summary;
}

/** DG-300 `components.schemas.SharedPlacement`. */
export function parseSharedPlacement(
  value: unknown,
  where = "SharedPlacement",
): SharedPlacement {
  const raw = object(value, where, ["area", "sharedWithEveryone", "folderId"]);
  const area = oneOf(raw.area, `${where}.area`, [
    "top",
    "everyone",
    "folder",
  ] as const);
  const sharedWithEveryone = boolean(
    raw.sharedWithEveryone,
    `${where}.sharedWithEveryone`,
  );
  if (area === "folder") {
    const v = shape(value, where, ["area", "folderId", "sharedWithEveryone"]);
    return {
      area,
      folderId: uuid(v.folderId, `${where}.folderId`, 36),
      sharedWithEveryone,
    };
  }
  shape(value, where, ["area", "sharedWithEveryone"]);
  return { area, sharedWithEveryone };
}

/** DG-300 `components.schemas.SharedArrangementFolder`. */
export function parseSharedArrangementFolder(
  value: unknown,
  where = "SharedArrangementFolder",
): SharedArrangementFolder {
  const v = shape(value, where, [
    "id",
    "parentId",
    "name",
    "createdAt",
    "updatedAt",
    "etag",
  ]);
  return {
    id: uuid(v.id, `${where}.id`, 36),
    parentId: nullable(v.parentId, `${where}.parentId`, (id, w) =>
      uuid(id, w, 36),
    ),
    name: string(v.name, `${where}.name`, { min: 1, max: 100 }),
    createdAt: dateTime(v.createdAt, `${where}.createdAt`, 64),
    updatedAt: dateTime(v.updatedAt, `${where}.updatedAt`, 64),
    etag: etagValue(v.etag, `${where}.etag`),
  };
}

/** DG-300 `components.schemas.SharedArrangementFolderList`. */
export function parseSharedArrangementFolderList(
  value: unknown,
  where = "SharedArrangementFolderList",
): SharedArrangementFolder[] {
  const v = shape(value, where, ["items"]);
  return array(v.items, `${where}.items`, 1000, parseSharedArrangementFolder);
}

const PROFILE_SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** `Folder.profile` (RS-23 §3): the project or product (DG-256) file a profile folder holds. */
export function parseFolderProfile(
  value: unknown,
  where = "FolderProfile",
): FolderProfile {
  const v = shape(
    value,
    where,
    ["kind", "documentId", "name", "slug", "iconDocumentId", "stage", "type"],
    // DG-311: null for a project; optional for a server from before it.
    ["iconCatalog"],
  );
  const kind = oneOf(v.kind, `${where}.kind`, FOLDER_PROFILE_KINDS);
  if (kind === "product") return parseProductFolderProfile(v, where);
  return {
    kind,
    documentId: uuid(v.documentId, `${where}.documentId`, 36),
    name: string(v.name, `${where}.name`, {
      min: 1,
      max: 200,
      pattern: PLAIN_TEXT,
    }),
    slug: string(v.slug, `${where}.slug`, { pattern: PROFILE_SLUG }),
    iconDocumentId: nullable(
      v.iconDocumentId,
      `${where}.iconDocumentId`,
      (x, w) => uuid(x, w, 36),
    ),
    stage: oneOf(v.stage, `${where}.stage`, PROJECT_STAGES),
    type: oneOf(v.type, `${where}.type`, PROJECT_TYPES),
  };
}

/** DG-311: a product icon naming a catalog entry, `catalog/<vendor>/<entry>`, never lucide. */
export const PRODUCT_ICON_CATALOG =
  /^catalog\/(?!lucide\/)[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/;

/** `iconCatalog` (DG-311): absent (a server from before it) or null reads as null. */
export function iconCatalog(value: unknown, where: string): string | null {
  return value === undefined
    ? null
    : nullable(value, where, (x, w) =>
        string(x, w, { min: 1, max: 512, pattern: PRODUCT_ICON_CATALOG }),
      );
}

/** A product's name or summary as a folder carries it (RS-22 §5). */
const PRODUCT_NAME = { min: 1, max: 200, pattern: PLAIN_TEXT };
const PRODUCT_SUMMARY = { max: 1_000, pattern: PLAIN_TEXT };

/** `Folder.profile` with kind `product` (DG-256, RS-22 §5): no stage, no type. */
function parseProductFolderProfile(
  v: Record<string, unknown>,
  where: string,
): ProductFolderProfile {
  if (v.stage !== null) fail(`${where}.stage`);
  if (v.type !== null) fail(`${where}.type`);
  return {
    kind: "product",
    documentId: uuid(v.documentId, `${where}.documentId`, 36),
    name: nullable(v.name, `${where}.name`, (x, w) =>
      string(x, w, PRODUCT_NAME),
    ),
    slug: nullable(v.slug, `${where}.slug`, (x, w) =>
      string(x, w, { pattern: PROFILE_SLUG }),
    ),
    iconDocumentId: nullable(
      v.iconDocumentId,
      `${where}.iconDocumentId`,
      (x, w) => uuid(x, w, 36),
    ),
    iconCatalog: iconCatalog(v.iconCatalog, `${where}.iconCatalog`),
    stage: null,
    type: null,
  };
}

/** `Folder.product` (DG-256, RS-22 §5 `FolderProduct`). */
export function parseFolderProduct(
  value: unknown,
  where = "FolderProduct",
): FolderProduct {
  const v = shape(
    value,
    where,
    ["documentId", "name", "slug", "iconDocumentId", "summary", "catalog"],
    ["iconCatalog"],
  );
  return {
    documentId: uuid(v.documentId, `${where}.documentId`, 36),
    name: nullable(v.name, `${where}.name`, (x, w) =>
      string(x, w, PRODUCT_NAME),
    ),
    slug: nullable(v.slug, `${where}.slug`, (x, w) =>
      string(x, w, { pattern: PROFILE_SLUG }),
    ),
    iconDocumentId: nullable(
      v.iconDocumentId,
      `${where}.iconDocumentId`,
      (x, w) => uuid(x, w, 36),
    ),
    iconCatalog: iconCatalog(v.iconCatalog, `${where}.iconCatalog`),
    summary: nullable(v.summary, `${where}.summary`, (x, w) =>
      string(x, w, PRODUCT_SUMMARY),
    ),
    catalog: nullable(v.catalog, `${where}.catalog`, (x, w) =>
      string(x, w, { min: 1, max: 512 }),
    ),
  };
}

function parseLineage(value: unknown, where: string): Lineage {
  const v = shape(value, where, [
    "sourceDocumentId",
    "sourcePublicationId",
    "sourceRevisionId",
  ]);
  return {
    sourceDocumentId: uuid(v.sourceDocumentId, `${where}.sourceDocumentId`),
    sourcePublicationId: uuid(
      v.sourcePublicationId,
      `${where}.sourcePublicationId`,
    ),
    sourceRevisionId: uuid(v.sourceRevisionId, `${where}.sourceRevisionId`),
  };
}

/** A private copy (contract `Copy`): the new document and where it came from. */
export interface ManagedCopy {
  id: string;
  documentId: string;
  authorId: string;
  lineage: Lineage;
}

export function parseCopy(value: unknown, where = "Copy"): ManagedCopy {
  const v = shape(value, where, ["id", "documentId", "authorId", "lineage"]);
  return {
    id: uuid(v.id, `${where}.id`),
    documentId: uuid(v.documentId, `${where}.documentId`),
    authorId: uuid(v.authorId, `${where}.authorId`),
    lineage: parseLineage(v.lineage, `${where}.lineage`),
  };
}

/** DG-276: who owns a shared document now (`GET /documents/{id}/owner`). */
export interface DocumentOwner {
  documentId: string;
  ownerId: string;
}

export function parseDocumentOwner(
  value: unknown,
  where = "DocumentOwner",
): DocumentOwner {
  const v = shape(value, where, ["documentId", "ownerId"]);
  return {
    documentId: uuid(v.documentId, `${where}.documentId`),
    ownerId: uuid(v.ownerId, `${where}.ownerId`),
  };
}

export function parseDocument(
  value: unknown,
  where = "Document",
): ManagedDocument {
  const v = shape(
    value,
    where,
    [
      "id",
      "folderId",
      "title",
      "kind",
      "visibility",
      "ownerId",
      "headRevisionId",
      "publicationId",
      "lineage",
      "deletedAt",
      "version",
    ],
    PLANNED_OPTIONAL.Document,
  );
  if (v.deletedAt !== null) fail(`${where}.deletedAt`);
  const document: ManagedDocument = {
    id: uuid(v.id, `${where}.id`),
    folderId: uuid(v.folderId, `${where}.folderId`),
    title: string(v.title, `${where}.title`, {
      min: 1,
      max: 512,
      pattern: PLAIN_TEXT,
    }),
    kind: oneOf(v.kind, `${where}.kind`, DOCUMENT_KINDS),
    visibility: oneOf(v.visibility, `${where}.visibility`, VISIBILITIES),
    ownerId: uuid(v.ownerId, `${where}.ownerId`),
    headRevisionId: uuid(v.headRevisionId, `${where}.headRevisionId`),
    publicationId: nullable(v.publicationId, `${where}.publicationId`, uuid),
    lineage: nullable(v.lineage, `${where}.lineage`, parseLineage),
    deletedAt: null,
    version: string(v.version, `${where}.version`, {
      min: 1,
      max: 32,
      pattern: DECIMAL,
    }),
  };
  if ("publishedAs" in v)
    document.publishedAs = nullable(
      v.publishedAs,
      `${where}.publishedAs`,
      uuid,
    );
  if ("parentDocumentId" in v)
    document.parentDocumentId = uuid(
      v.parentDocumentId,
      `${where}.parentDocumentId`,
    );
  if ("position" in v)
    document.position = integer(v.position, `${where}.position`, 0, 1_000_000);
  if ("copiedFromPublicationId" in v)
    document.copiedFromPublicationId = uuid(
      v.copiedFromPublicationId,
      `${where}.copiedFromPublicationId`,
      36,
    );
  if ("templatePublicationId" in v)
    document.templatePublicationId = uuid(
      v.templatePublicationId,
      `${where}.templatePublicationId`,
      36,
    );
  if ("stayedDraft" in v)
    document.stayedDraft = parseStayedDraft(
      v.stayedDraft,
      `${where}.stayedDraft`,
    );
  if ("brand" in v)
    document.brand = oneOf(v.brand, `${where}.brand`, ["on", "off"] as const);
  if ("canEdit" in v) {
    if (v.canEdit !== false) fail(`${where}.canEdit`);
    document.canEdit = false;
  }
  if ("sharedPlacement" in v)
    document.sharedPlacement = parseSharedPlacement(
      v.sharedPlacement,
      `${where}.sharedPlacement`,
    );
  if ("tags" in v) document.tags = tagList(v.tags, `${where}.tags`);
  if ("sharing" in v)
    document.sharing = parseSharingSummary(v.sharing, `${where}.sharing`);
  if ("design" in v)
    document.design = nullable(v.design, `${where}.design`, (x, w) => {
      const d = shape(x, w, ["name", "chosen"], ["source"]);
      return {
        name: nullable(d.name, `${w}.name`, (n, nw) =>
          string(n, nw, { min: 1, max: 512 }),
        ),
        chosen: boolean(d.chosen, `${w}.chosen`),
        ...("source" in d
          ? { source: parseDesignSource(d.source, `${w}.source`) }
          : {}),
      };
    });
  return { ...document, ...itemFields(v, where) };
}

function parseDesignSource(
  value: unknown,
  where: string,
): DocumentDesignSource {
  const v = shape(value, where, ["step", "folder"]);
  return {
    step: oneOf(v.step, `${where}.step`, DESIGN_STEPS),
    folder: nullable(v.folder, `${where}.folder`, (x, w) => {
      const f = shape(x, w, ["id", "name"]);
      return {
        id: uuid(f.id, `${w}.id`),
        name: string(f.name, `${w}.name`, { min: 1 }),
      };
    }),
  };
}

function parseDiagnostic(value: unknown, where: string): Diagnostic {
  const v = shape(
    value,
    where,
    ["severity", "message"],
    ["stage", "code", "range"],
  );
  const out: Diagnostic = {
    severity: oneOf(v.severity, `${where}.severity`, DIAGNOSTIC_SEVERITIES),
    message: string(v.message, `${where}.message`, { min: 1, max: 2000 }),
  };
  if ("stage" in v)
    out.stage = oneOf(v.stage, `${where}.stage`, DIAGNOSTIC_STAGES);
  if ("code" in v) out.code = oneOf(v.code, `${where}.code`, DIAGNOSTIC_CODES);
  if ("range" in v) {
    const range = v.range;
    if (!Array.isArray(range) || range.length !== 2) fail(`${where}.range`);
    out.range = [
      integer(range[0], `${where}.range[0]`, 0, 2_000_000),
      integer(range[1], `${where}.range[1]`, 0, 2_000_000),
    ];
  }
  return out;
}

export function parseRevision(
  value: unknown,
  where = "Revision",
): ManagedRevision {
  const v = shape(
    value,
    where,
    [
      "id",
      "documentId",
      "parentRevisionId",
      "restoredFromRevisionId",
      "actorId",
      "createdAt",
      "summary",
      "yaml",
      "contentHash",
      "schemaVersion",
      "valid",
      "diagnostics",
      "lineage",
      "reviewBasePublicationId",
    ],
    PLANNED_OPTIONAL.Revision,
  );
  const revision: ManagedRevision = {
    id: uuid(v.id, `${where}.id`),
    documentId: uuid(v.documentId, `${where}.documentId`),
    parentRevisionId: nullable(
      v.parentRevisionId,
      `${where}.parentRevisionId`,
      uuid,
    ),
    restoredFromRevisionId: nullable(
      v.restoredFromRevisionId,
      `${where}.restoredFromRevisionId`,
      uuid,
    ),
    actorId: uuid(v.actorId, `${where}.actorId`),
    createdAt: dateTime(v.createdAt, `${where}.createdAt`),
    summary: string(v.summary, `${where}.summary`, {
      max: 4000,
      pattern: PLAIN_TEXT,
    }),
    yaml: string(v.yaml, `${where}.yaml`, { max: 2_000_000 }),
    contentHash: string(v.contentHash, `${where}.contentHash`, {
      pattern: CONTENT_HASH,
    }),
    schemaVersion: string(v.schemaVersion, `${where}.schemaVersion`, {
      min: 1,
    }),
    valid: boolean(v.valid, `${where}.valid`),
    diagnostics: array(
      v.diagnostics,
      `${where}.diagnostics`,
      1000,
      parseDiagnostic,
    ),
    lineage: nullable(v.lineage, `${where}.lineage`, parseLineage),
    reviewBasePublicationId: nullable(
      v.reviewBasePublicationId,
      `${where}.reviewBasePublicationId`,
      uuid,
    ),
  };
  if ("author" in v)
    revision.author = parseSubjectDisplay(v.author, `${where}.author`);
  if ("highestRetiredIds" in v)
    revision.highestRetiredIds = array(
      v.highestRetiredIds,
      `${where}.highestRetiredIds`,
      16,
      (id, at) => string(id, at, { min: 1, max: 64 }),
    );
  if ("convertedCharts" in v)
    revision.convertedCharts = parseConvertedCharts(
      v.convertedCharts,
      `${where}.convertedCharts`,
    );
  if ("namesWritten" in v)
    revision.namesWritten = boolean(v.namesWritten, `${where}.namesWritten`);
  if ("stayedDraft" in v)
    revision.stayedDraft = parseStayedDraft(
      v.stayedDraft,
      `${where}.stayedDraft`,
    );
  return revision;
}

export function parseCompare(
  value: unknown,
  where = "Compare",
): ManagedCompare {
  const v = shape(value, where, [
    "baseRevisionId",
    "targetRevisionId",
    "exactYamlDiff",
    "changes",
    "semanticStatus",
  ]);
  return {
    baseRevisionId: uuid(v.baseRevisionId, `${where}.baseRevisionId`),
    targetRevisionId: uuid(v.targetRevisionId, `${where}.targetRevisionId`),
    exactYamlDiff: string(v.exactYamlDiff, `${where}.exactYamlDiff`, {
      max: 4_000_000,
    }),
    changes: array(v.changes, `${where}.changes`, 1000, (item, w) => {
      const c = shape(item, w, ["kind", "path", "change"]);
      return {
        kind: oneOf(c.kind, `${w}.kind`, CHANGE_KINDS),
        path: string(c.path, `${w}.path`),
        change: oneOf(c.change, `${w}.change`, CHANGE_TYPES),
      };
    }),
    semanticStatus: oneOf(
      v.semanticStatus,
      `${where}.semanticStatus`,
      SEMANTIC_STATUSES,
    ),
  };
}

function parseCapability(value: unknown, where: string): CapabilityValue {
  const v = shape(value, where, ["allowed", "reason"]);
  return {
    allowed: boolean(v.allowed, `${where}.allowed`),
    reason: oneOf(v.reason, `${where}.reason`, CAPABILITY_REASONS),
  };
}

export function parseDeletedDocument(
  value: unknown,
  where = "DeletedDocumentItem",
): DeletedDocument {
  const v = shape(
    value,
    where,
    [
      "id",
      "folderId",
      "title",
      "kind",
      "visibility",
      "owner",
      "deletedAt",
      "restore",
    ],
    PLANNED_OPTIONAL.DeletedDocumentItem,
  );
  const owner = shape(v.owner, `${where}.owner`, ["id", "displayName"]);
  return {
    id: string(v.id, `${where}.id`, { max: 36, pattern: UUID }),
    folderId: string(v.folderId, `${where}.folderId`, {
      max: 36,
      pattern: UUID,
    }),
    title: string(v.title, `${where}.title`, {
      min: 1,
      max: 512,
      pattern: PLAIN_TEXT,
    }),
    kind: oneOf(v.kind, `${where}.kind`, DOCUMENT_KINDS),
    visibility: oneOf(v.visibility, `${where}.visibility`, VISIBILITIES),
    owner: {
      id: string(owner.id, `${where}.owner.id`, { max: 36, pattern: UUID }),
      displayName: string(owner.displayName, `${where}.owner.displayName`, {
        min: 1,
        max: 256,
      }),
    },
    deletedAt: dateTime(v.deletedAt, `${where}.deletedAt`, 64),
    restore: parseCapability(v.restore, `${where}.restore`),
    ...("updatedAt" in v
      ? { updatedAt: dateTime(v.updatedAt, `${where}.updatedAt`, 64) }
      : {}),
  };
}

/** `components.schemas.DeletedFolderItem` (GitHub #16). */
export function parseDeletedFolder(
  value: unknown,
  where = "DeletedFolderItem",
): DeletedFolder {
  const v = shape(value, where, [
    "id",
    "name",
    "deletedAt",
    "deletedBy",
    "restore",
  ]);
  return {
    id: string(v.id, `${where}.id`, { max: 36, pattern: UUID }),
    name: string(v.name, `${where}.name`, {
      min: 1,
      max: 512,
      pattern: PLAIN_TEXT,
    }),
    deletedAt: dateTime(v.deletedAt, `${where}.deletedAt`, 64),
    deletedBy: parseSubjectDisplay(v.deletedBy, `${where}.deletedBy`),
    restore: parseCapability(v.restore, `${where}.restore`),
  };
}

function pageOf<T>(
  name: string,
  read: (value: unknown, where: string) => T,
  maxItems: number,
  cursorMin: number,
) {
  return (value: unknown): Page<T> => {
    const v = shape(value, name, ["items", "nextCursor"]);
    return {
      items: array(v.items, `${name}.items`, maxItems, read),
      nextCursor: nullable(v.nextCursor, `${name}.nextCursor`, (c, w) =>
        string(c, w, { min: cursorMin }),
      ),
    };
  };
}

export const parseFolderPage = pageOf("FolderPage", parseFolder, 1000, 0);
export const parseDocumentPage = pageOf("DocumentPage", parseDocument, 1000, 0);
export const parseRevisionPage = pageOf("RevisionPage", parseRevision, 1000, 0);

/** What a person last did to a document (DG-487, draft contract section 2). */
export const RECENT_ACTIONS = ["edited", "assistant-edited", "opened"] as const;
export type RecentAction = (typeof RECENT_ACTIONS)[number];

/** One row of `GET /api/v1/me/recent`: a document the person or their assistant worked on last. */
export interface RecentWorkItem {
  documentId: string;
  kind: DocumentKind;
  title: string;
  /** The document's folder when the person may read it, else `null`. */
  folderId: string | null;
  /** The folder path the person may read, root first, joined with `/`; empty when none. */
  place: string;
  lastAction: RecentAction;
  /** ISO time of `lastAction`. */
  at: string;
  /** An assistant edit the person has not viewed in the web app since. */
  unseen: boolean;
  unpublishedChanges: boolean;
  changedSinceVisit: boolean;
  /** Left out when the person is the owner. */
  owner?: SubjectDisplay;
}

export function parseRecentWorkItem(
  value: unknown,
  where = "RecentWorkItem",
): RecentWorkItem {
  const v = shape(
    value,
    where,
    [
      "documentId",
      "kind",
      "title",
      "folderId",
      "place",
      "lastAction",
      "at",
      "unseen",
      "unpublishedChanges",
      "changedSinceVisit",
    ],
    ["owner"],
  );
  return {
    documentId: uuid(v.documentId, `${where}.documentId`),
    kind: oneOf(v.kind, `${where}.kind`, DOCUMENT_KINDS),
    title: string(v.title, `${where}.title`, {
      min: 1,
      max: 512,
      pattern: PLAIN_TEXT,
    }),
    folderId: nullable(v.folderId, `${where}.folderId`, uuid),
    place: string(v.place, `${where}.place`, { max: 1024 }),
    lastAction: oneOf(v.lastAction, `${where}.lastAction`, RECENT_ACTIONS),
    at: dateTime(v.at, `${where}.at`, 64),
    unseen: boolean(v.unseen, `${where}.unseen`),
    unpublishedChanges: boolean(
      v.unpublishedChanges,
      `${where}.unpublishedChanges`,
    ),
    changedSinceVisit: boolean(
      v.changedSinceVisit,
      `${where}.changedSinceVisit`,
    ),
    ...("owner" in v
      ? { owner: parseSubjectDisplay(v.owner, `${where}.owner`) }
      : {}),
  };
}

export const parseRecentWork = pageOf("RecentPage", parseRecentWorkItem, 50, 1);

/** DG-493: what a pin points at, and the most a person may pin (draft contract section 6). */
export const PIN_TYPES = ["folder", "document"] as const;
export type PinType = (typeof PIN_TYPES)[number];
export const PIN_LIMIT = 8;

/** One pinned folder or document as `GET /api/v1/me/pins` answers (the target's own name and place). */
export interface PinRow {
  type: PinType;
  id: string;
  title: string;
  /** The document's kind, or `folder`. */
  kind: DocumentKind | "folder";
  /** The folder path the person may read, root first, joined with `/`; empty when none. */
  place: string;
  /** Left out when the person is the owner. */
  owner?: SubjectDisplay;
}

export interface PinList {
  items: PinRow[];
}

export function parsePinRow(value: unknown, where = "PinRow"): PinRow {
  const v = shape(
    value,
    where,
    ["type", "id", "title", "kind", "place"],
    ["owner"],
  );
  const type = oneOf(v.type, `${where}.type`, PIN_TYPES);
  const kind = oneOf(v.kind, `${where}.kind`, [...DOCUMENT_KINDS, "folder"]);
  // A folder's kind is `folder` and a document's is one of the document kinds.
  if ((type === "folder") !== (kind === "folder")) fail(`${where}.kind`);
  return {
    type,
    id: uuid(v.id, `${where}.id`),
    title: string(v.title, `${where}.title`, {
      min: 1,
      max: 512,
      pattern: PLAIN_TEXT,
    }),
    kind,
    place: string(v.place, `${where}.place`, { max: 1024 }),
    ...("owner" in v
      ? { owner: parseSubjectDisplay(v.owner, `${where}.owner`) }
      : {}),
  };
}

export function parsePinList(value: unknown): PinList {
  const v = shape(value, "PinList", ["items"]);
  return { items: array(v.items, "PinList.items", PIN_LIMIT, parsePinRow) };
}

/** The kinds of a "What needs you" row (DG-488, `GET /api/v1/me/needs`). */
export const NEEDS_KINDS = [
  "review-request",
  "mention",
  "reply",
  "takeover-request",
  "project-application",
  "template-update",
  "starter-content",
  "orphaned-folders",
] as const;
export type NeedsKind = (typeof NEEDS_KINDS)[number];

/** One row of `GET /api/v1/me/needs`: one open cause, with ids (the client builds the link). */
export interface NeedsRow {
  /** The cause key, stable while the cause is open (`mention:<threadId>`). */
  id: string;
  kind: NeedsKind;
  /** The one person who caused it, else `null`. */
  actor: SubjectDisplay | null;
  /** 1, except `template-update` (stories) and `orphaned-folders` (folders). */
  count: number;
  createdAt: string;
  /** The text of a mention or reply, else `null`. */
  excerpt: string | null;
  /** Exactly one of these is present, except on the administrator rows (none). */
  document?: { documentId: string; title: string };
  project?: { documentId: string; title: string };
  template?: {
    documentId: string;
    title: string;
    version: string;
    publicationId: string;
    /** DG-502: how this version differs from the template's previous publication (`TEMPLATE_STEPS`). */
    step?: TemplateStep;
  };
  folderPublication?: { id: string; name: string };
}

/** DG-502: an optional enumerated fact; a value this client does not know is dropped, not refused. */
function knownOrNone<T extends string>(
  value: unknown,
  values: readonly T[],
): T | undefined {
  return typeof value === "string" && values.includes(value as T)
    ? (value as T)
    : undefined;
}

export interface NeedsList {
  items: NeedsRow[];
  total: number;
}

const NEEDS_SUBJECTS = [
  "document",
  "project",
  "template",
  "folderPublication",
] as const;

function parseTitled(value: unknown, where: string) {
  const v = shape(value, where, ["documentId", "title"]);
  return {
    documentId: uuid(v.documentId, `${where}.documentId`),
    title: string(v.title, `${where}.title`, { max: 1024 }),
  };
}

export function parseNeedsRow(value: unknown, where = "NeedsRow"): NeedsRow {
  const v = shape(
    value,
    where,
    ["id", "kind", "actor", "count", "createdAt", "excerpt"],
    NEEDS_SUBJECTS,
  );
  if (NEEDS_SUBJECTS.filter((key) => key in v).length > 1) fail(where);
  return {
    id: string(v.id, `${where}.id`, { min: 1, max: 256 }),
    kind: oneOf(v.kind, `${where}.kind`, NEEDS_KINDS),
    actor: nullable(v.actor, `${where}.actor`, parseSubjectDisplay),
    count: integer(v.count, `${where}.count`, 1, Number.MAX_SAFE_INTEGER),
    createdAt: dateTime(v.createdAt, `${where}.createdAt`, 64),
    excerpt: nullable(v.excerpt, `${where}.excerpt`, (e, w) =>
      string(e, w, { max: 400 }),
    ),
    ...("document" in v
      ? { document: parseTitled(v.document, `${where}.document`) }
      : {}),
    ...("project" in v
      ? { project: parseTitled(v.project, `${where}.project`) }
      : {}),
    ...("template" in v
      ? {
          template: (() => {
            const t = shape(
              v.template,
              `${where}.template`,
              ["documentId", "title", "version", "publicationId"],
              ["step"],
            );
            const step = knownOrNone(t.step, TEMPLATE_STEPS);
            return {
              documentId: uuid(t.documentId, `${where}.template.documentId`),
              title: string(t.title, `${where}.template.title`, { max: 1024 }),
              version: string(t.version, `${where}.template.version`, {
                min: 1,
                max: 64,
              }),
              publicationId: uuid(
                t.publicationId,
                `${where}.template.publicationId`,
              ),
              ...(step ? { step } : {}),
            };
          })(),
        }
      : {}),
    ...("folderPublication" in v
      ? {
          folderPublication: (() => {
            const f = shape(v.folderPublication, `${where}.folderPublication`, [
              "id",
              "name",
            ]);
            return {
              id: uuid(f.id, `${where}.folderPublication.id`),
              name: string(f.name, `${where}.folderPublication.name`, {
                max: 1024,
              }),
            };
          })(),
        }
      : {}),
  };
}

export function parseNeedsList(value: unknown): NeedsList {
  const v = shape(value, "NeedsList", ["items", "total"]);
  return {
    items: array(v.items, "NeedsList.items", 20, parseNeedsRow),
    total: integer(v.total, "NeedsList.total", 0, Number.MAX_SAFE_INTEGER),
  };
}

/** The kinds of a "Changed since your last visit" row (DG-488, `GET /api/v1/me/since`). */
export const SINCE_KINDS = [
  "document-shared",
  "folder-shared",
  "folder-changes",
  "project-update",
  "watched-publication",
  "product-update",
] as const;
export type SinceKind = (typeof SINCE_KINDS)[number];
export const SINCE_TARGET_TYPES = [
  "document",
  "folder",
  "project",
  "release",
] as const;
export type SinceTargetType = (typeof SINCE_TARGET_TYPES)[number];

export interface SinceRow {
  kind: SinceKind;
  /** A document share records no sharer and a release no person: `null`. */
  actor: SubjectDisplay | null;
  /** A release's `id` and `title` are its version. */
  target: { type: SinceTargetType; id: string; title: string };
  count: number;
  /** The newest change of the row. */
  at: string;
  /** DG-502: the stage a `project-update` moved the project to. */
  stage?: ProjectStage;
  /** DG-502: a `product-update`'s release note title, plain text. */
  headline?: string;
}

/** DG-502: the longest `SinceRow.headline` (the server cuts the note title to it). */
export const SINCE_HEADLINE_MAX = 120;

export interface SinceList {
  items: SinceRow[];
  /** The mark the answer was cut at. */
  since: string;
  total: number;
}

export function parseSinceRow(value: unknown, where = "SinceRow"): SinceRow {
  const v = shape(
    value,
    where,
    ["kind", "actor", "target", "count", "at"],
    ["stage", "headline"],
  );
  const t = shape(v.target, `${where}.target`, ["type", "id", "title"]);
  const stage = knownOrNone(v.stage, PROJECT_STAGES);
  const headline =
    typeof v.headline === "string" &&
    v.headline.trim() &&
    [...v.headline].length <= SINCE_HEADLINE_MAX
      ? v.headline
      : undefined;
  return {
    kind: oneOf(v.kind, `${where}.kind`, SINCE_KINDS),
    actor: nullable(v.actor, `${where}.actor`, parseSubjectDisplay),
    target: {
      type: oneOf(t.type, `${where}.target.type`, SINCE_TARGET_TYPES),
      id: string(t.id, `${where}.target.id`, { min: 1, max: 256 }),
      title: string(t.title, `${where}.target.title`, { max: 1024 }),
    },
    count: integer(v.count, `${where}.count`, 1, Number.MAX_SAFE_INTEGER),
    at: dateTime(v.at, `${where}.at`, 64),
    ...(stage ? { stage } : {}),
    ...(headline !== undefined ? { headline } : {}),
  };
}

export function parseSinceList(value: unknown): SinceList {
  const v = shape(value, "SinceList", ["items", "since", "total"]);
  return {
    items: array(v.items, "SinceList.items", 20, parseSinceRow),
    since: dateTime(v.since, "SinceList.since", 64),
    total: integer(v.total, "SinceList.total", 0, 100),
  };
}
// ── Home: Featured and the announcement (DG-494, draft contract section 5) ──────────────

/**
 * One featured publication (`GET /home/featured`): the listing's item plus, when the publication
 * has them, its `summary` and the people's `views30d` (own views excluded) for the reader's wide
 * card. A withdrawn publication or one that left Public is already dropped by the server.
 */
export interface HomeFeaturedItem extends PublishedDocumentItem {
  summary?: string;
  views30d?: number;
}

export interface HomeFeatured {
  items: HomeFeaturedItem[];
}

/** At most two publications are featured. */
export const HOME_FEATURED_MAX = 2;

export function parseHomeFeaturedItem(
  value: unknown,
  where = "HomeFeaturedItem",
): HomeFeaturedItem {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    fail(where);
  const { summary, views30d, ...listing } = value as Obj;
  const out: HomeFeaturedItem = parsePublishedDocumentItem(listing, where);
  if (summary !== undefined)
    out.summary = string(summary, `${where}.summary`, {
      min: 1,
      max: 1024,
      pattern: PLAIN_TEXT,
    });
  if (views30d !== undefined)
    out.views30d = integer(
      views30d,
      `${where}.views30d`,
      0,
      Number.MAX_SAFE_INTEGER,
    );
  return out;
}

export function parseHomeFeatured(value: unknown): HomeFeatured {
  const v = shape(value, "HomeFeatured", ["items"]);
  return {
    items: array(
      v.items,
      "HomeFeatured.items",
      HOME_FEATURED_MAX,
      parseHomeFeaturedItem,
    ),
  };
}

/** One block of the announcement's body: a paragraph or a list (never HTML). */
export type HomeAnnouncementBlock =
  | { kind: "p"; text: string }
  | { kind: "ul" | "ol"; start: number; items: string[] };

/**
 * The one current announcement (`GET /home/announcement`): `text` is the subject cut to one plain
 * sentence by the server; `subject` and `blocks` are the full note for the "Read the note" dialog.
 * There is no link field (ruling 4).
 */
export interface HomeAnnouncement {
  id: string;
  text: string;
  subject: string;
  blocks: HomeAnnouncementBlock[];
}

/** The answer: the announcement, or `null` when none is current for the person. */
export interface HomeAnnouncementAnswer {
  announcement: HomeAnnouncement | null;
}

/**
 * What the server's announcement text (10000 characters, server/managed/announcement-text.mjs)
 * can produce: a block or list item as long as the whole text, and as many blocks or items as
 * the shortest one allows ("a" and a blank line is 3 characters, "- a" and a break 4).
 */
const HOME_NOTE_TEXT_MAX = 10000;
const HOME_NOTE_BLOCKS_MAX = 5000;

function parseHomeAnnouncementBlock(
  value: unknown,
  where: string,
): HomeAnnouncementBlock {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    fail(where);
  if ((value as Obj).kind === "p") {
    const p = shape(value, where, ["kind", "text"]);
    return {
      kind: "p",
      text: string(p.text, `${where}.text`, { max: HOME_NOTE_TEXT_MAX }),
    };
  }
  const l = shape(value, where, ["kind", "start", "items"]);
  return {
    kind: oneOf(l.kind, `${where}.kind`, ["ul", "ol"] as const),
    start: integer(l.start, `${where}.start`, 0, Number.MAX_SAFE_INTEGER),
    items: array(l.items, `${where}.items`, HOME_NOTE_BLOCKS_MAX, (item, w) =>
      string(item, w, { max: HOME_NOTE_TEXT_MAX }),
    ),
  };
}

export function parseHomeAnnouncement(value: unknown): HomeAnnouncementAnswer {
  const v = shape(value, "HomeAnnouncement", ["announcement"]);
  return {
    announcement: nullable(
      v.announcement,
      "HomeAnnouncement.announcement",
      (a, w) => {
        const x = shape(a, w, ["id", "text", "subject", "blocks"]);
        return {
          id: string(x.id, `${w}.id`, { min: 1, max: 256 }),
          text: string(x.text, `${w}.text`, { min: 1, max: 255 }),
          subject: string(x.subject, `${w}.subject`, { min: 1, max: 255 }),
          blocks: array(
            x.blocks,
            `${w}.blocks`,
            HOME_NOTE_BLOCKS_MAX,
            parseHomeAnnouncementBlock,
          ),
        };
      },
    ),
  };
}

// ── Setup facts (DG-491, `GET /api/v1/me/setup`) ─────────────────────────────────────────

/** The caller's setup facts: four derived at read time, and the one stored flag. */
export interface SetupFacts {
  /** Always true: the read needs the session. */
  signedIn: boolean;
  /** The person has an unrevoked personal API key. */
  hasKey: boolean;
  /** The person owns at least one document outside Trash. */
  ownsAsset: boolean;
  /** The person follows a project, or watches a document or product. */
  follows: boolean;
  /** The person hid the list. */
  hidden: boolean;
}

export function parseSetupFacts(value: unknown): SetupFacts {
  const v = shape(value, "SetupFacts", [
    "signedIn",
    "hasKey",
    "ownsAsset",
    "follows",
    "hidden",
  ]);
  return {
    signedIn: boolean(v.signedIn, "SetupFacts.signedIn"),
    hasKey: boolean(v.hasKey, "SetupFacts.hasKey"),
    ownsAsset: boolean(v.ownsAsset, "SetupFacts.ownsAsset"),
    follows: boolean(v.follows, "SetupFacts.follows"),
    hidden: boolean(v.hidden, "SetupFacts.hidden"),
  };
}

export const parseDeletedDocumentPage = pageOf(
  "DeletedDocumentPage",
  parseDeletedDocument,
  100,
  1,
);

export const parseDeletedFolderPage = pageOf(
  "DeletedFolderPage",
  parseDeletedFolder,
  100,
  1,
);

export function parseCsrfToken(value: unknown): string {
  const v = shape(value, "CsrfToken", ["token"]);
  return string(v.token, "CsrfToken.token", {
    min: 32,
    max: 512,
    pattern: /^[A-Za-z0-9_-]+$/,
  });
}

/** The refusal of brand rule `rule`: any other rule has none, and the setting is one of the rule's own. */
export function parseBrandRefusal(
  value: unknown,
  where: string,
  rule: string | undefined,
): BrandRefusal {
  if (rule === undefined || !Object.hasOwn(BRAND_RULE_SETTINGS, rule))
    throw new ManagedResponseError(where);
  const v = shape(value, where, [
    "documentId",
    "designSystem",
    "setting",
    "redraw",
    "colourValues",
  ]);
  return {
    documentId: uuid(v.documentId, `${where}.documentId`),
    designSystem: nullable(v.designSystem, `${where}.designSystem`, (d, w) => {
      const x = shape(d, w, ["id", "name"]);
      return {
        id: uuid(x.id, `${w}.id`),
        name: string(x.name, `${w}.name`, { max: 512 }),
      };
    }),
    setting: oneOf<BrandRefusal["setting"]>(
      v.setting,
      `${where}.setting`,
      BRAND_RULE_SETTINGS[rule as keyof typeof BRAND_RULE_SETTINGS],
    ),
    redraw: boolean(v.redraw, `${where}.redraw`),
    colourValues: array(v.colourValues, `${where}.colourValues`, 20, (c, w) =>
      string(c, w, { min: 1, max: 120 }),
    ),
  };
}

/**
 * DG-610: a refusal's details, or nothing when they are not as the contract says. They only add to
 * the rule, so a wrong one must not turn a refusal the person can act on into an outage.
 */
function brandDetails(v: Record<string, unknown>): {
  brandRefusal?: BrandRefusal;
} {
  if (!("brandRefusal" in v)) return {};
  try {
    return {
      brandRefusal: parseBrandRefusal(
        v.brandRefusal,
        "Error.brandRefusal",
        v.rule as string | undefined,
      ),
    };
  } catch {
    return {};
  }
}

/** DG-592: an import refusal's details; as with the brand ones, a wrong one is left out. */
function importDetails(
  v: Record<string, unknown>,
): Pick<ErrorBody, "import" | "missingParts"> {
  const out: Pick<ErrorBody, "import" | "missingParts"> = {};
  try {
    if ("import" in v) {
      const at = shape(v.import, "Error.import", ["importId", "folderId"]);
      out.import = {
        importId: uuid(at.importId, "Error.import.importId"),
        folderId: uuid(at.folderId, "Error.import.folderId"),
      };
    }
  } catch {
    // Left out: the refusal itself is still read.
  }
  try {
    if ("missingParts" in v)
      out.missingParts = array(
        v.missingParts,
        "Error.missingParts",
        100_000,
        (number, where) => integer(number, where, 1, Number.MAX_SAFE_INTEGER),
      );
  } catch {
    // Left out, as above.
  }
  return out;
}

/** DG-610: the colours of `brand-colours-left`, or nothing when they are not as the contract says. */
function brandColourDetails(v: Record<string, unknown>): {
  brandColours?: BrandColours;
} {
  if (v.rule !== "brand-colours-left" || !("brandColours" in v)) return {};
  try {
    const x = shape(v.brandColours, "Error.brandColours", ["values", "more"]);
    return {
      brandColours: {
        values: array(x.values, "Error.brandColours.values", 20, (c, w) =>
          string(c, w, { min: 1, max: 120 }),
        ),
        more: boolean(x.more, "Error.brandColours.more"),
      },
    };
  } catch {
    return {};
  }
}

/** The common error envelope, or `null` when the body is not one. */
export function parseErrorBody(value: unknown): ErrorBody | null {
  try {
    const v = shape(
      value,
      "Error",
      ["error", "code", "requestId"],
      [
        "problems",
        "rule",
        "brandRefusal",
        "brandColours",
        "key",
        "table",
        "column",
        "import",
        "missingParts",
        "reason",
        "max",
      ],
    );
    const named = (name: "key" | "table" | "column") =>
      name in v
        ? {
            [name]: nullable(v[name], `Error.${name}`, (value, where) =>
              string(value, where, { max: 4096 }),
            ),
          }
        : {};
    return {
      ...named("key"),
      ...named("table"),
      ...named("column"),
      // DG-593: with `too-large-to-draw` only; `max` is read by nobody here.
      ...("reason" in v
        ? { reason: string(v.reason, "Error.reason", { max: 64 }) }
        : {}),
      error: string(v.error, "Error.error", { min: 1 }),
      code: string(v.code, "Error.code", { min: 1 }),
      requestId: string(v.requestId, "Error.requestId", { min: 1 }),
      ...("problems" in v
        ? {
            problems: array(v.problems, "Error.problems", 16, (item, where) => {
              // DG-165: a block definition's problem (`BlockProblem`) names its key.
              if (item !== null && typeof item === "object" && "path" in item) {
                const b = shape(item, where, ["path", "message"]);
                return {
                  message: string(b.message, `${where}.message`, { min: 1 }),
                  sceneId: null,
                  line: null,
                  path: string(b.path, `${where}.path`, { max: 256 }),
                };
              }
              const p = shape(
                item,
                where,
                ["message", "sceneId", "line"],
                ["code", "route"],
              );
              return {
                ...("route" in p
                  ? { route: problemRoute(p.route, `${where}.route`) }
                  : {}),
                ...("code" in p
                  ? {
                      code: string(p.code, `${where}.code`, {
                        min: 1,
                        max: 64,
                        pattern: /^[a-z][a-z0-9-]{0,63}$/,
                      }),
                    }
                  : {}),
                message: string(p.message, `${where}.message`, { min: 1 }),
                sceneId:
                  p.sceneId === null
                    ? null
                    : string(p.sceneId, `${where}.sceneId`, { min: 1 }),
                line:
                  p.line === null
                    ? null
                    : integer(p.line, `${where}.line`, 1, 100_000_000),
              };
            }),
          }
        : {}),
      ...("rule" in v
        ? {
            rule: string(v.rule, "Error.rule", {
              min: 1,
              max: 64,
              pattern: /^[a-z0-9][a-z0-9-]*$/,
            }),
          }
        : {}),
      ...brandDetails(v),
      ...importDetails(v),
      ...brandColourDetails(v),
    };
  } catch {
    return null;
  }
}

/** A strong ETag the contract allows in `If-Match`, or `null`. */
export function parseEtag(value: string | null): string | null {
  if (value === null) return null;
  return value.length >= 3 && value.length <= 256 && ETAG.test(value)
    ? value
    : null;
}

/**
 * A response's `ETag` header as the strong tag Atlas sends back in `If-Match` and
 * `If-None-Match`, or `null`. The server only sends strong tags, but a CDN that compresses
 * the answer (Vercel, Cloudflare, CloudFront: about 1 KB and up) rewrites `"x"` to `W/"x"`,
 * and `no-transform` does not stop it. The opaque value is still the server's tag, so the
 * `W/` is dropped; the server keeps comparing strongly.
 */
export function parseResponseEtag(value: string | null): string | null {
  if (value === null) return null;
  return parseEtag(value.startsWith("W/") ? value.slice(2) : value);
}

// ── Personal area, sharing and moves (DG-75 step 2, DG-73) ─────────────────────────────

/**
 * `PersonalArea` (`getPersonalArea`): the caller's own root and one page of its readable
 * child folders.
 */
export interface PersonalAreaBody {
  root: ManagedFolder;
  children: Page<ManagedFolder>;
}

export function parsePersonalArea(
  value: unknown,
  where = "PersonalArea",
): PersonalAreaBody {
  const v = shape(value, where, ["root", "children"]);
  return {
    root: parseFolder(v.root, `${where}.root`),
    children: parseFolderPage(v.children),
  };
}

/**
 * `PublicArea` (`getPublicArea`, DG-126): the Public root (slot `public-root`) and one page of
 * its readable child folders; the fixed children carry their slot.
 */
export type PublicAreaBody = PersonalAreaBody;

export function parsePublicArea(
  value: unknown,
  where = "PublicArea",
): PublicAreaBody {
  return parsePersonalArea(value, where);
}

/** `getCatalogArea` (DG-299): the Catalog root (slot `catalog-root`) and a page of its children. */
export type CatalogAreaBody = PersonalAreaBody;

export function parseCatalogArea(
  value: unknown,
  where = "CatalogArea",
): CatalogAreaBody {
  return parsePersonalArea(value, where);
}

/**
 * DG-325: what the Design area offers the caller (`DesignAreaViewer`): administrator (sets the
 * defaults), and per listed section whether the caller may change it and its named design
 * owners. A display hint only; the server evaluates every write again.
 */
export interface DesignAreaViewer {
  administrator: boolean;
  sections: { folderId: string; changes: boolean; owners: SubjectDisplay[] }[];
}

/** DG-325: the tenant's default theme, story design and document design (document IDs). */
export interface DesignDefaults {
  theme: string | null;
  "story-template": string | null;
  "document-design": string | null;
}

/**
 * `getDesignArea` (DG-320): the Design root (slot `design-root`) and a page of its sections;
 * DG-325's `viewer` and `defaults` when the server sends them.
 */
export interface DesignAreaBody extends PersonalAreaBody {
  viewer?: DesignAreaViewer;
  defaults?: DesignDefaults;
  /** DG-547: the current version of every theme package the caller may read. */
  packages?: DesignAreaPackage[];
  /**
   * DG-625: with `include: "designs"`, each listed design section's current designs of its kind
   * the caller may read, with their published text.
   */
  designs?: DesignAreaSection[];
}
/**
 * DG-625 `DesignAreaSection`. `complete` when `items` holds every design of the section's kind
 * or its first 100, the most the overview shows. `complete: false` only when the server's budget
 * stopped the section first: `items` is then only what it read, and the client lists it itself.
 */
export interface DesignAreaSection {
  folderId: string;
  complete: boolean;
  items: DesignAreaDesign[];
}
/** DG-625 `DesignAreaDesign`: the design as the library lists it, and its published root YAML. */
export interface DesignAreaDesign {
  document: PublishedDocumentItem;
  source: string;
}
/** DG-547 `DesignAreaPackage`. */
export interface DesignAreaPackage extends PublicationPackage {
  label: string | null;
  members: PackageReleaseMember[];
}

export function parseDesignArea(
  value: unknown,
  where = "DesignArea",
): DesignAreaBody {
  const v = shape(
    value,
    where,
    ["root", "children"],
    ["viewer", "defaults", "packages", "designs"],
  );
  const body: DesignAreaBody = {
    root: parseFolder(v.root, `${where}.root`),
    children: parseFolderPage(v.children),
  };
  if (v.viewer !== undefined) {
    const at = `${where}.viewer`;
    const viewer = shape(v.viewer, at, ["administrator", "sections"]);
    body.viewer = {
      administrator: boolean(viewer.administrator, `${at}.administrator`),
      sections: array(viewer.sections, `${at}.sections`, 100, (item, w) => {
        const section = shape(item, w, ["folderId", "changes", "owners"]);
        return {
          folderId: uuid(section.folderId, `${w}.folderId`, 36),
          changes: boolean(section.changes, `${w}.changes`),
          owners: array(section.owners, `${w}.owners`, 1000, (o, ow) =>
            parseSubjectDisplay(o, ow),
          ),
        };
      }),
    };
  }
  if (v.defaults !== undefined)
    body.defaults = parseDesignDefaults(v.defaults, `${where}.defaults`);
  if (v.packages !== undefined)
    body.packages = array(
      v.packages,
      `${where}.packages`,
      100,
      (item, w): DesignAreaPackage => {
        const { label, members, ...rest } = shape(item, w, [
          "documentId",
          "name",
          "label",
          "version",
          "publicationId",
          "members",
        ]);
        return {
          ...parsePublicationPackage(rest, w),
          label: nullable(label, `${w}.label`, (x, lw) =>
            string(x, lw, { max: 2000 }),
          ),
          members: array(
            members,
            `${w}.members`,
            200,
            parsePackageReleaseMember,
          ),
        };
      },
    );
  if (v.designs !== undefined)
    body.designs = array(
      v.designs,
      `${where}.designs`,
      100,
      (item, w): DesignAreaSection => {
        const section = shape(item, w, ["folderId", "complete", "items"]);
        return {
          folderId: uuid(section.folderId, `${w}.folderId`, 36),
          complete: boolean(section.complete, `${w}.complete`),
          items: array(section.items, `${w}.items`, 100, (design, dw) => {
            const entry = shape(design, dw, ["document", "source"]);
            return {
              document: parsePublishedDocumentItem(
                entry.document,
                `${dw}.document`,
              ),
              source: string(entry.source, `${dw}.source`, { max: 2_000_000 }),
            };
          }),
        };
      },
    );
  return body;
}

/**
 * DG-603: one design system (`GET /api/v1/design-systems[/{system}]`). `id` is the design
 * package's document ID, or the literal `base` for the built-in base design.
 */
export interface DesignSystemSummary {
  id: string;
  name: string;
  label: string;
  description: string | null;
  version: string | null;
  publicationId: string | null;
  official: boolean;
  lives: {
    area: "design" | "built-in" | "folder";
    folderId: string | null;
    path: string[];
  };
  isDefault: boolean;
  owners: SubjectDisplay[];
  lastPublished: { by: SubjectDisplay; at: string } | null;
  /** DG-611-c: `chosen` (optional) the readable assets naming this system's design themselves. */
  usage: { total: number; chosen?: number };
  board: {
    swatches: { role: string; light: string; dark: string }[];
    font: string | null;
    counts: { colours: number; fonts: number; artwork: number };
  };
}

/** One design health check (`DesignSystem.health`, `DesignSystemList.health`). */
export interface DesignHealthItem {
  id: string;
  status: "ok" | "warning" | "error";
  text: string;
  action: DesignSystemHealthAction | null;
}

export interface DesignSystemList {
  systems: DesignSystemSummary[];
  /**
   * DG-611-c (optional): the Design home's workspace health, each check once; `trashed-choice`
   * counts the readable folders and assets still choosing a design system in the Trash.
   */
  health?: DesignHealthItem[];
}

/** DG-619: one design system by name only (`GET /api/v1/design-systems?view=names`). */
export type DesignSystemName = Pick<
  DesignSystemSummary,
  "id" | "name" | "label" | "official" | "isDefault"
>;

export interface DesignSystemNames {
  systems: DesignSystemName[];
}

export const DESIGN_SYSTEM_COLOUR_GROUPS = [
  "surfaces",
  "text",
  "accents",
  "status",
  "other",
] as const;
export type DesignSystemColourGroup =
  (typeof DESIGN_SYSTEM_COLOUR_GROUPS)[number];

export type DesignSystemHealthAction = {
  kind: "fix-in-draft" | "upload" | "open";
  page: string | null;
};

export interface DesignSystem extends DesignSystemSummary {
  members: {
    kind: "theme" | "story-template" | "document-design";
    documentId: string;
    name: string;
    label: string;
    version: string;
    publicationId: string;
  }[];
  /** DG-604: the Colours part (`design-system-colours-type.mjs`). */
  colours: ColoursPart;
  /** DG-604: the Type part. */
  type: TypePart;
  /** DG-605: the Artwork part (`design-system-artwork-logos.mjs`). */
  artwork: ArtworkPart;
  /** DG-605: the Logos part. */
  logos: LogosPart;
  /** DG-606: the Slides part (`design-system-slides.mjs`). */
  slides: SystemSlides;
  /** DG-606: the Documents part (`design-system-documents-diagrams.mjs`). */
  documents: DocumentsPart;
  /** DG-606: the Diagrams part. */
  diagrams: DiagramsPart;
  contrast: {
    role: string;
    on: string;
    kind: "text" | "large" | "graphic";
    scheme: "light" | "dark";
    ratio: number | null;
    threshold: number;
    passes: boolean | null;
  }[];
  health: {
    id: string;
    status: "ok" | "warning" | "error";
    text: string;
    action: DesignSystemHealthAction | null;
  }[];
  usage: {
    total: number;
    /** DG-611-c (optional): the readable assets naming this system's design themselves. */
    chosen?: number;
    byVersion: { version: string; count: number; current: boolean }[];
    byKind: { kind: string; count: number }[];
    /**
     * DG-610 (optional: an older server does not send it): the counted assets that are off
     * brand, by title and then id. `complete` is false when the count stopped early.
     */
    offBrand?: {
      total: number;
      complete: boolean;
      assets: { id: string; kind: string; title: string }[];
    };
  };
  counts: {
    slideLayouts: number;
    documentDesigns: number;
    storyDesigns: number;
  };
}

/**
 * DG-625: a system whose usage was not counted (`?view=without-usage`). `usage` is null, never 0,
 * and every colour's `usedBy.count`, piece's, layout's and document design's usage is null too;
 * `health` says nothing about which versions are in use.
 */
export type DesignSystemWithoutUsage = Omit<DesignSystem, "usage"> & {
  usage: null;
};

/** DG-625: a system as its page draws it, before or after its usage is counted. */
export type ShownDesignSystem = DesignSystem | DesignSystemWithoutUsage;

const SUMMARY_KEYS = [
  "id",
  "name",
  "label",
  "description",
  "version",
  "publicationId",
  "official",
  "lives",
  "isDefault",
  "owners",
  "lastPublished",
  "usage",
  "board",
] as const;

function systemText(value: unknown, where: string): string {
  return string(value, where, { max: 2000 });
}

function count(value: unknown, where: string): number {
  return integer(value, where, 0, 1_000_000_000);
}

// ── DG-604: the Colours and Type parts ──────────────────────────────────────────────────

const CONTRAST_KINDS = ["text", "large", "graphic"] as const;
const COLOUR_FAMILY_IDS = [
  "brand",
  "slide",
  "document",
  "diagram",
  "illustration",
] as const;
const TYPE_SURFACES = ["slides", "documents", "diagrams"] as const;
const FONT_STYLES = ["normal", "italic"] as const;
const HEX_COLOUR = /^#[0-9a-f]{6}$/;

function ratioNumber(value: unknown, where: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
    fail(where);
  return value;
}

function parseMeasure(value: unknown, where: string): ContrastMeasure {
  const m = shape(value, where, ["ratio", "passes"]);
  return {
    ratio: nullable(m.ratio, `${where}.ratio`, ratioNumber),
    passes: nullable(m.passes, `${where}.passes`, boolean),
  };
}

function parseColourValue(value: unknown, where: string): ColourValue {
  const c = shape(value, where, ["value", "hex", "oklch"]);
  return {
    value: nullable(c.value, `${where}.value`, systemText),
    hex: nullable(c.hex, `${where}.hex`, (h, w) =>
      string(h, w, { max: 7, pattern: HEX_COLOUR }),
    ),
    oklch: nullable(c.oklch, `${where}.oklch`, (o, w) =>
      string(o, w, { min: 1, max: 64 }),
    ),
  };
}

function parseColourRow(
  value: unknown,
  where: string,
  counted: boolean,
): ColourRow {
  const r = shape(value, where, [
    "role",
    "label",
    "purpose",
    "light",
    "dark",
    "drawnOn",
    "contrast",
    "usedBy",
    "differs",
  ]);
  const usedBy = shape(r.usedBy, `${where}.usedBy`, ["count", "everywhere"]);
  return {
    role: systemText(r.role, `${where}.role`),
    label: systemText(r.label, `${where}.label`),
    purpose: nullable(r.purpose, `${where}.purpose`, systemText),
    light: parseColourValue(r.light, `${where}.light`),
    dark: parseColourValue(r.dark, `${where}.dark`),
    drawnOn: nullable(r.drawnOn, `${where}.drawnOn`, systemText),
    contrast: nullable(r.contrast, `${where}.contrast`, (c, w) => {
      const k = shape(c, w, [
        "on",
        "kind",
        "threshold",
        "light",
        "dark",
        "level",
      ]);
      return {
        on: systemText(k.on, `${w}.on`),
        kind: oneOf(k.kind, `${w}.kind`, CONTRAST_KINDS),
        threshold: ratioNumber(k.threshold, `${w}.threshold`),
        light: parseMeasure(k.light, `${w}.light`),
        dark: parseMeasure(k.dark, `${w}.dark`),
        level: nullable(k.level, `${w}.level`, (l, lw) =>
          oneOf(l, lw, ["AAA", "AA", "graphics"] as const),
        ),
      };
    }),
    usedBy: {
      count: counted
        ? count(usedBy.count, `${where}.usedBy.count`)
        : uncounted(usedBy.count, `${where}.usedBy.count`),
      everywhere: boolean(usedBy.everywhere, `${where}.usedBy.everywhere`),
    },
    differs: boolean(r.differs, `${where}.differs`),
  };
}

/** DG-625: an answer that did not count says null; a number here would be a made-up count. */
function uncounted(value: unknown, where: string): null {
  if (value !== null) fail(where);
  return null;
}

/** DG-604: the Colours part of a design system. DG-625: `counted` false for one without usage. */
export function parseColoursPart(
  value: unknown,
  where: string,
  counted = true,
): ColoursPart {
  const v = shape(value, where, ["families", "pairs", "base"]);
  const pairs = shape(v.pairs, `${where}.pairs`, ["inks", "grounds", "cells"]);
  return {
    families: array(v.families, `${where}.families`, 5, (x, w) => {
      const f = shape(x, w, ["id", "label", "count", "groups"]);
      return {
        id: oneOf(f.id, `${w}.id`, COLOUR_FAMILY_IDS),
        label: systemText(f.label, `${w}.label`),
        count: count(f.count, `${w}.count`),
        groups: array(f.groups, `${w}.groups`, 5, (g, gw) => {
          const group = shape(g, gw, ["id", "label", "rows"]);
          return {
            id: oneOf(group.id, `${gw}.id`, DESIGN_SYSTEM_COLOUR_GROUPS),
            label: systemText(group.label, `${gw}.label`),
            rows: array(group.rows, `${gw}.rows`, 500, (row, rw) =>
              parseColourRow(row, rw, counted),
            ),
          };
        }),
      };
    }),
    pairs: {
      inks: array(pairs.inks, `${where}.pairs.inks`, 20, (x, w) => {
        const i = shape(x, w, ["role", "label", "kind"]);
        return {
          role: systemText(i.role, `${w}.role`),
          label: systemText(i.label, `${w}.label`),
          kind: oneOf(i.kind, `${w}.kind`, CONTRAST_KINDS),
        };
      }),
      grounds: array(pairs.grounds, `${where}.pairs.grounds`, 10, (x, w) => {
        const g = shape(x, w, ["role", "label"]);
        return {
          role: systemText(g.role, `${w}.role`),
          label: systemText(g.label, `${w}.label`),
        };
      }),
      cells: array(pairs.cells, `${where}.pairs.cells`, 200, (x, w) => {
        const c = shape(x, w, ["ink", "ground", "light", "dark"]);
        return {
          ink: systemText(c.ink, `${w}.ink`),
          ground: systemText(c.ground, `${w}.ground`),
          light: parseMeasure(c.light, `${w}.light`),
          dark: parseMeasure(c.dark, `${w}.dark`),
        };
      }),
    },
    base: nullable(v.base, `${where}.base`, (b, w) => {
      const base = shape(b, w, [
        "id",
        "label",
        "changed",
        "total",
        "unchanged",
      ]);
      return {
        id: oneOf(base.id, `${w}.id`, ["base"] as const),
        label: systemText(base.label, `${w}.label`),
        changed: count(base.changed, `${w}.changed`),
        total: count(base.total, `${w}.total`),
        unchanged: array(base.unchanged, `${w}.unchanged`, 500, systemText),
      };
    }),
  };
}

/** DG-604: the Type part of a design system. */
export function parseTypePart(value: unknown, where: string): TypePart {
  const v = shape(value, where, ["families", "surfaces", "scale"]);
  const weight = (n: unknown, w: string) => integer(n, w, 1, 1000);
  return {
    families: array(v.families, `${where}.families`, 2, (x, w) => {
      const f = shape(x, w, [
        "role",
        "label",
        "family",
        "weights",
        "embedded",
        "system",
        "licence",
        "source",
        "downloads",
      ]);
      return {
        role: oneOf(f.role, `${w}.role`, ["heading", "body"] as const),
        label: systemText(f.label, `${w}.label`),
        family: systemText(f.family, `${w}.family`),
        weights: array(f.weights, `${w}.weights`, 40, (n, nw) => {
          const one = shape(n, nw, ["weight", "name", "style"]);
          return {
            weight: weight(one.weight, `${nw}.weight`),
            name: systemText(one.name, `${nw}.name`),
            style: oneOf(one.style, `${nw}.style`, FONT_STYLES),
          };
        }),
        embedded: boolean(f.embedded, `${w}.embedded`),
        system: boolean(f.system, `${w}.system`),
        licence: nullable(f.licence, `${w}.licence`, systemText),
        source: nullable(f.source, `${w}.source`, systemText),
        downloads: array(f.downloads, `${w}.downloads`, 40, (d, dw) => {
          const one = shape(d, dw, ["weight", "style", "url"]);
          return {
            weight: weight(one.weight, `${dw}.weight`),
            style: oneOf(one.style, `${dw}.style`, FONT_STYLES),
            url: string(one.url, `${dw}.url`, {
              min: 1,
              max: 2000,
              pattern: THEME_FONT_URL,
            }),
          };
        }),
      };
    }),
    surfaces: array(v.surfaces, `${where}.surfaces`, 3, (x, w) =>
      oneOf(x, w, TYPE_SURFACES),
    ),
    scale: array(v.scale, `${where}.scale`, 40, (x, w) => {
      const t = shape(x, w, [
        "id",
        "label",
        "surface",
        "size",
        "leading",
        "unit",
        "weight",
        "family",
      ]);
      return {
        id: systemText(t.id, `${w}.id`),
        label: systemText(t.label, `${w}.label`),
        surface: oneOf(t.surface, `${w}.surface`, TYPE_SURFACES),
        size: ratioNumber(t.size, `${w}.size`),
        leading: ratioNumber(t.leading, `${w}.leading`),
        unit: oneOf(t.unit, `${w}.unit`, ["px", "pt"] as const),
        weight: weight(t.weight, `${w}.weight`),
        family: nullable(t.family, `${w}.family`, systemText),
      };
    }),
  };
}

// ── DG-605: the Artwork and Logos parts ─────────────────────────────────────────────────

const ARTWORK_KINDS = [
  "logo",
  "icon",
  "element",
  "background",
  "photo",
] as const;
const ARTWORK_FORMATS = ["svg", "png", "jpeg", "webp"] as const;
const SWATCH = /^#[0-9a-f]{6}$/;
const USAGE_ASSET_KINDS = ["document", "document-design"] as const;

const artworkText = (value: unknown, where: string, max: number) =>
  string(value, where, { min: 1, max });
const artworkUrl = (value: unknown, where: string) =>
  string(value, where, { min: 1, max: 512 });
const artworkFormat = (value: unknown, where: string) =>
  nullable(value, where, (f, fw) => oneOf(f, fw, ARTWORK_FORMATS));

function artworkDownload(value: unknown, where: string) {
  const d = shape(value, where, ["url", "filename"]);
  return {
    url: artworkUrl(d.url, `${where}.url`),
    filename: artworkText(d.filename, `${where}.filename`, 80),
  };
}

function parseArtworkPiece(value: unknown, where: string): ArtworkPiece {
  const p = shape(value, where, [
    "id",
    "label",
    "kind",
    "format",
    "description",
    "anchor",
    "colours",
    "grounds",
    "usage",
    "author",
    "download",
  ]);
  const anchor = shape(p.anchor, `${where}.anchor`, ["position", "bleed"]);
  const grounds = shape(p.grounds, `${where}.grounds`, ["light", "dark"]);
  const ground = (g: unknown, gw: string) => {
    const one = shape(g, gw, ["url", "shown"]);
    return {
      url: artworkUrl(one.url, `${gw}.url`),
      shown: boolean(one.shown, `${gw}.shown`),
    };
  };
  return {
    id: artworkText(p.id, `${where}.id`, 64),
    label: artworkText(p.label, `${where}.label`, 80),
    kind: oneOf(p.kind, `${where}.kind`, ARTWORK_KINDS),
    format: artworkFormat(p.format, `${where}.format`),
    description: nullable(p.description, `${where}.description`, (d, dw) =>
      artworkText(d, dw, 280),
    ),
    anchor: {
      position: nullable(anchor.position, `${where}.anchor.position`, (a, aw) =>
        artworkText(a, aw, 64),
      ),
      bleed: boolean(anchor.bleed, `${where}.anchor.bleed`),
    },
    // DG-605: null where the server could not measure it (the page hides that row).
    colours: nullable(p.colours, `${where}.colours`, (c, cw) => {
      const colours = shape(c, cw, ["followsTheme", "swatches"]);
      return {
        followsTheme: boolean(colours.followsTheme, `${cw}.followsTheme`),
        swatches: array(colours.swatches, `${cw}.swatches`, 8, (h, hw) =>
          string(h, hw, { min: 7, max: 7, pattern: SWATCH }),
        ),
      };
    }),
    grounds: {
      light: ground(grounds.light, `${where}.grounds.light`),
      dark: ground(grounds.dark, `${where}.grounds.dark`),
    },
    usage: nullable(p.usage, `${where}.usage`, (u, uw) => {
      const usage = shape(u, uw, ["count", "assets"]);
      return {
        count: count(usage.count, `${uw}.count`),
        assets: array(usage.assets, `${uw}.assets`, 5, (a, aw) => {
          const asset = shape(a, aw, ["id", "kind", "title"]);
          return {
            id: uuid(asset.id, `${aw}.id`),
            kind: oneOf(asset.kind, `${aw}.kind`, USAGE_ASSET_KINDS),
            title: artworkText(asset.title, `${aw}.title`, 120),
          };
        }),
      };
    }),
    author: nullable(p.author, `${where}.author`, (a, aw) => {
      const one = shape(a, aw, ["id", "name"]);
      return {
        id: artworkText(one.id, `${aw}.id`, 256),
        name: artworkText(one.name, `${aw}.name`, 80),
      };
    }),
    download: artworkDownload(p.download, `${where}.download`),
  };
}

export function parseArtworkPart(value: unknown, where: string): ArtworkPart {
  const v = shape(value, where, ["total", "kinds"]);
  return {
    total: integer(v.total, `${where}.total`, 0, 600),
    kinds: array(v.kinds, `${where}.kinds`, ARTWORK_KINDS.length, (x, w) => {
      const k = shape(x, w, ["kind", "label", "count", "pieces"]);
      return {
        kind: oneOf(k.kind, `${w}.kind`, ARTWORK_KINDS),
        label: artworkText(k.label, `${w}.label`, 64),
        count: integer(k.count, `${w}.count`, 1, 600),
        pieces: array(k.pieces, `${w}.pieces`, 600, parseArtworkPiece),
      };
    }),
  };
}

function parseLogoVariant(value: unknown, where: string): LogoVariant {
  const l = shape(value, where, [
    "id",
    "label",
    "ground",
    "role",
    "format",
    "url",
    "download",
  ]);
  return {
    id: artworkText(l.id, `${where}.id`, 64),
    label: artworkText(l.label, `${where}.label`, 80),
    ground: oneOf(l.ground, `${where}.ground`, ["light", "dark", "any"]),
    role: nullable(l.role, `${where}.role`, (r, rw) =>
      oneOf(r, rw, ["primary", "inverse"] as const),
    ),
    format: artworkFormat(l.format, `${where}.format`),
    url: artworkUrl(l.url, `${where}.url`),
    download: artworkDownload(l.download, `${where}.download`),
  };
}

export function parseLogosPart(value: unknown, where: string): LogosPart {
  const v = shape(value, where, [
    "light",
    "dark",
    "others",
    "clearSpace",
    "sizes",
    "minWidth",
  ]);
  const clear = shape(v.clearSpace, `${where}.clearSpace`, [
    "ratio",
    "of",
    "text",
  ]);
  const ratio = clear.ratio;
  if (typeof ratio !== "number" || !(ratio > 0) || ratio > 2)
    fail(`${where}.clearSpace.ratio`);
  return {
    light: nullable(v.light, `${where}.light`, parseLogoVariant),
    dark: nullable(v.dark, `${where}.dark`, parseLogoVariant),
    others: array(v.others, `${where}.others`, 20, parseLogoVariant),
    clearSpace: {
      ratio,
      of: oneOf(clear.of, `${where}.clearSpace.of`, ["height"] as const),
      text: artworkText(clear.text, `${where}.clearSpace.text`, 256),
    },
    sizes: array(v.sizes, `${where}.sizes`, 8, (x, w) => {
      const size = shape(x, w, ["id", "label", "width"]);
      return {
        id: artworkText(size.id, `${w}.id`, 32),
        label: artworkText(size.label, `${w}.label`, 32),
        width: integer(size.width, `${w}.width`, 1, 4000),
      };
    }),
    minWidth: integer(v.minWidth, `${where}.minWidth`, 1, 4000),
  };
}

// ── DG-606: the Slides, Documents and Diagrams parts ────────────────────────────────────

const partKey = (value: unknown, where: string): string =>
  string(value, where, { min: 1, max: 128 });
const partLabel = (value: unknown, where: string): string =>
  string(value, where, { min: 1, max: 80 });
const partWord = (value: unknown, where: string): string =>
  string(value, where, { max: 80 });
const partCount = (value: unknown, where: string): number =>
  integer(value, where, 0, Number.MAX_SAFE_INTEGER);

function finite(value: unknown, where: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) fail(where);
  return value;
}

const nullableNumber = (value: unknown, where: string): number | null =>
  nullable(value, where, finite);

function parseRect(value: unknown, where: string): SlideRect {
  const r = shape(value, where, ["x", "y", "w", "h"]);
  return {
    x: finite(r.x, `${where}.x`),
    y: finite(r.y, `${where}.y`),
    w: finite(r.w, `${where}.w`),
    h: finite(r.h, `${where}.h`),
  };
}

/** DG-606: a colour pair holds `#rrggbb`, as `DesignSystemColourPair` says. */
const PAIR_COLOUR = /^#[0-9a-fA-F]{6}$/;

function parseColourPair(value: unknown, where: string): ColourPair {
  const c = shape(value, where, ["light", "dark"]);
  return {
    light: string(c.light, `${where}.light`, { max: 7, pattern: PAIR_COLOUR }),
    dark: string(c.dark, `${where}.dark`, { max: 7, pattern: PAIR_COLOUR }),
  };
}

const nullablePair = (value: unknown, where: string): ColourPair | null =>
  nullable(value, where, parseColourPair);

function parseSlideSlot(value: unknown, where: string): SlideSlot {
  const s = shape(value, where, [
    "id",
    "type",
    "required",
    "max",
    "min",
    "lines",
    "positionable",
    "rect",
    "size",
    "leading",
  ]);
  return {
    id: partKey(s.id, `${where}.id`),
    type: partLabel(s.type, `${where}.type`),
    required: boolean(s.required, `${where}.required`),
    max: nullableNumber(s.max, `${where}.max`),
    min: nullableNumber(s.min, `${where}.min`),
    lines: nullableNumber(s.lines, `${where}.lines`),
    positionable: boolean(s.positionable, `${where}.positionable`),
    rect: nullable(s.rect, `${where}.rect`, parseRect),
    size: nullableNumber(s.size, `${where}.size`),
    leading: nullableNumber(s.leading, `${where}.leading`),
  };
}

function parseSlideLayout(value: unknown, where: string): SlideLayout {
  const l = shape(value, where, [
    "id",
    "title",
    "description",
    "surface",
    "surfaces",
    "density",
    "artwork",
    "main",
    "slots",
    "type",
    "usage",
    "stories",
  ]);
  return {
    id: partKey(l.id, `${where}.id`),
    title: partWord(l.title, `${where}.title`),
    description: string(l.description, `${where}.description`, { max: 280 }),
    surface: oneOf(l.surface, `${where}.surface`, ["dark", "light"] as const),
    surfaces: array(l.surfaces, `${where}.surfaces`, 20, partWord),
    density: array(l.density, `${where}.density`, 20, partWord),
    artwork: array(l.artwork, `${where}.artwork`, 20, partWord),
    main: nullable(l.main, `${where}.main`, partWord),
    slots: array(l.slots, `${where}.slots`, 40, parseSlideSlot),
    type: array(l.type, `${where}.type`, 40, (x, w) => {
      const ty = shape(x, w, ["slot", "size", "leading"]);
      return {
        slot: partKey(ty.slot, `${w}.slot`),
        size: finite(ty.size, `${w}.size`),
        leading: nullableNumber(ty.leading, `${w}.leading`),
      };
    }),
    usage: nullable(l.usage, `${where}.usage`, partCount),
    // DG-623: the readable stories drawn with the layout, up to five named.
    stories: nullable(l.stories, `${where}.stories`, (x, w) => {
      const stories = shape(x, w, ["count", "assets"]);
      return {
        count: count(stories.count, `${w}.count`),
        assets: array(stories.assets, `${w}.assets`, 5, (a, aw) => {
          const story = shape(a, aw, ["id", "title", "slides"]);
          return {
            id: uuid(story.id, `${aw}.id`),
            title: artworkText(story.title, `${aw}.title`, 120),
            slides: partCount(story.slides, `${aw}.slides`),
          };
        }),
      };
    }),
  };
}

const stageRole = (value: unknown, where: string): StageRole =>
  string(value, where, { min: 1, max: 32 }) as StageRole;

function parseStageBackground(value: unknown, where: string): StageBackground {
  const kind = (value as { kind?: unknown } | null)?.kind;
  if (kind === "colour") {
    const b = shape(value, where, ["kind", "colour"]);
    return { kind, colour: stageRole(b.colour, `${where}.colour`) };
  }
  if (kind === "gradient") {
    const b = shape(value, where, ["kind", "from", "to", "angle"]);
    const angle = finite(b.angle, `${where}.angle`);
    if (angle < 0 || angle > 360) fail(`${where}.angle`);
    return {
      kind,
      from: stageRole(b.from, `${where}.from`),
      to: stageRole(b.to, `${where}.to`),
      angle,
    };
  }
  if (kind === "image") {
    const b = shape(value, where, ["kind", "artwork", "colour"]);
    return {
      kind,
      artwork: partKey(b.artwork, `${where}.artwork`),
      colour: stageRole(b.colour, `${where}.colour`),
    };
  }
  return fail(where);
}

function parseSlidesDesign(value: unknown, where: string): SlidesDesign {
  const d = shape(value, where, [
    "documentId",
    "name",
    "label",
    "version",
    "theme",
    "layoutCount",
    "layouts",
    "master",
    "presenting",
    "waitingScreen",
  ]);
  const p = shape(d.presenting, `${where}.presenting`, [
    "background",
    "transition",
    "transitions",
    "meaning",
  ]);
  const meaning = p.meaning;
  if (meaning === null || typeof meaning !== "object" || Array.isArray(meaning))
    fail(`${where}.presenting.meaning`);
  const entries = Object.entries(meaning);
  if (entries.length > 20) fail(`${where}.presenting.meaning`);
  const waiting = shape(d.waitingScreen, `${where}.waitingScreen`, ["present"]);
  return {
    documentId: uuid(d.documentId, `${where}.documentId`, 36),
    name: systemText(d.name, `${where}.name`),
    label: partLabel(d.label, `${where}.label`),
    version: systemText(d.version, `${where}.version`),
    theme: nullable(d.theme, `${where}.theme`, (t, tw) =>
      artworkText(t, tw, 64),
    ),
    layoutCount: partCount(d.layoutCount, `${where}.layoutCount`),
    layouts: array(d.layouts, `${where}.layouts`, 100, parseSlideLayout),
    master: array(d.master, `${where}.master`, 40, (x, w) => {
      const m = shape(x, w, ["id", "rect"]);
      return {
        id: partKey(m.id, `${w}.id`),
        rect: parseRect(m.rect, `${w}.rect`),
      };
    }),
    presenting: {
      background: parseStageBackground(
        p.background,
        `${where}.presenting.background`,
      ),
      transition: oneOf(p.transition, `${where}.presenting.transition`, [
        "none",
        "fade",
        "slide",
        "zoom",
      ] as const),
      transitions: array(
        p.transitions,
        `${where}.presenting.transitions`,
        20,
        partWord,
      ),
      meaning: Object.fromEntries(
        entries.map(([key, text]) => [
          partWord(key, `${where}.presenting.meaning`),
          partWord(text, `${where}.presenting.meaning.${key}`),
        ]),
      ),
    },
    waitingScreen: {
      present: boolean(waiting.present, `${where}.waitingScreen.present`),
    },
  };
}

export function parseSlidesPart(value: unknown, where: string): SystemSlides {
  const v = shape(value, where, ["layoutCount", "designs"]);
  return {
    layoutCount: partCount(v.layoutCount, `${where}.layoutCount`),
    designs: array(v.designs, `${where}.designs`, 20, parseSlidesDesign),
  };
}

function parseDocumentPart(value: unknown, where: string): DocumentPart {
  const p = shape(value, where, [
    "id",
    "label",
    "content",
    "piece",
    "on",
    "anchor",
    "size",
    "bleed",
    "rect",
  ]);
  return {
    id: partKey(p.id, `${where}.id`),
    label: partLabel(p.label, `${where}.label`),
    content: oneOf(p.content, `${where}.content`, [
      "logo",
      "art",
      "text",
    ] as const),
    piece: nullable(p.piece, `${where}.piece`, partWord),
    on: partLabel(p.on, `${where}.on`),
    anchor: nullable(p.anchor, `${where}.anchor`, partWord),
    size: nullableNumber(p.size, `${where}.size`),
    bleed: boolean(p.bleed, `${where}.bleed`),
    rect: nullable(p.rect, `${where}.rect`, parseRect),
  };
}

function parseDocumentDesign(
  value: unknown,
  where: string,
): DocumentDesignPart {
  const d = shape(value, where, [
    "documentId",
    "name",
    "label",
    "version",
    "family",
    "contents",
    "pages",
    "parts",
    "usage",
  ]);
  const usage = shape(d.usage, `${where}.usage`, ["documents", "assets"]);
  return {
    documentId: uuid(d.documentId, `${where}.documentId`, 36),
    name: systemText(d.name, `${where}.name`),
    label: partLabel(d.label, `${where}.label`),
    version: systemText(d.version, `${where}.version`),
    family: partLabel(d.family, `${where}.family`),
    contents: boolean(d.contents, `${where}.contents`),
    pages: array(d.pages, `${where}.pages`, 4, (x, w) => {
      const page = shape(x, w, ["kind", "label"]);
      return {
        kind: oneOf(page.kind, `${w}.kind`, [
          "cover",
          "contents",
          "chapter",
          "closing",
        ] as const),
        label: partLabel(page.label, `${w}.label`),
      };
    }),
    parts: array(d.parts, `${where}.parts`, 40, parseDocumentPart),
    usage: {
      documents: nullable(
        usage.documents,
        `${where}.usage.documents`,
        partCount,
      ),
      // DG-623: up to five readable documents drawn with the design.
      assets: array(usage.assets, `${where}.usage.assets`, 5, (a, aw) => {
        const asset = shape(a, aw, ["id", "title"]);
        return {
          id: uuid(asset.id, `${aw}.id`),
          title: artworkText(asset.title, `${aw}.title`, 120),
        };
      }),
    },
  };
}

export function parseDocumentsPart(
  value: unknown,
  where: string,
): DocumentsPart {
  const v = shape(value, where, ["designs", "total"]);
  return {
    designs: array(v.designs, `${where}.designs`, 50, parseDocumentDesign),
    total: partCount(v.total, `${where}.total`),
  };
}

export function parseDiagramsPart(value: unknown, where: string): DiagramsPart {
  const v = shape(value, where, [
    "lens",
    "authored",
    "nodes",
    "flows",
    "zones",
    "infrastructure",
    "counts",
  ]);
  const zones = shape(v.zones, `${where}.zones`, [
    "fill",
    "radius",
    "accentHeight",
    "accents",
  ]);
  const infra = shape(v.infrastructure, `${where}.infrastructure`, [
    "fill",
    "text",
  ]);
  const counts = shape(v.counts, `${where}.counts`, [
    "nodes",
    "flows",
    "zones",
    "infrastructure",
  ]);
  return {
    lens: oneOf(v.lens, `${where}.lens`, ["technical"] as const),
    authored: boolean(v.authored, `${where}.authored`),
    nodes: array(v.nodes, `${where}.nodes`, 2, (x, w) => {
      const n = shape(x, w, ["id", "label", "fill", "text"]);
      return {
        id: oneOf(n.id, `${w}.id`, ["hero", "other"] as const),
        label: partLabel(n.label, `${w}.label`),
        fill: nullablePair(n.fill, `${w}.fill`),
        text: nullablePair(n.text, `${w}.text`),
      };
    }),
    flows: array(v.flows, `${where}.flows`, 2, (x, w) => {
      const f = shape(x, w, [
        "id",
        "label",
        "stroke",
        "width",
        "dash",
        "marker",
      ]);
      return {
        id: oneOf(f.id, `${w}.id`, ["data", "control"] as const),
        label: partLabel(f.label, `${w}.label`),
        stroke: nullablePair(f.stroke, `${w}.stroke`),
        width: finite(f.width, `${w}.width`),
        dash: partLabel(f.dash, `${w}.dash`),
        marker: partLabel(f.marker, `${w}.marker`),
      };
    }),
    zones: {
      fill: nullablePair(zones.fill, `${where}.zones.fill`),
      radius: finite(zones.radius, `${where}.zones.radius`),
      accentHeight: finite(zones.accentHeight, `${where}.zones.accentHeight`),
      accents: array(zones.accents, `${where}.zones.accents`, 5, (x, w) => {
        const a = shape(x, w, ["id", "label", "colour"]);
        return {
          id: partKey(a.id, `${w}.id`),
          label: partLabel(a.label, `${w}.label`),
          colour: nullablePair(a.colour, `${w}.colour`),
        };
      }),
    },
    infrastructure: {
      fill: nullablePair(infra.fill, `${where}.infrastructure.fill`),
      text: nullablePair(infra.text, `${where}.infrastructure.text`),
    },
    counts: {
      nodes: partCount(counts.nodes, `${where}.counts.nodes`),
      flows: partCount(counts.flows, `${where}.counts.flows`),
      zones: partCount(counts.zones, `${where}.counts.zones`),
      infrastructure: partCount(
        counts.infrastructure,
        `${where}.counts.infrastructure`,
      ),
    },
  };
}

function parseSystemSummaryFields(
  v: Obj,
  where: string,
  usage: DesignSystemSummary["usage"],
): DesignSystemSummary {
  const lives = shape(v.lives, `${where}.lives`, ["area", "folderId", "path"]);
  const board = shape(v.board, `${where}.board`, [
    "swatches",
    "font",
    "counts",
  ]);
  const counts = shape(board.counts, `${where}.board.counts`, [
    "colours",
    "fonts",
    "artwork",
  ]);
  return {
    id: string(v.id, `${where}.id`, { min: 1, max: 36 }),
    name: systemText(v.name, `${where}.name`),
    label: systemText(v.label, `${where}.label`),
    description: nullable(v.description, `${where}.description`, systemText),
    version: nullable(v.version, `${where}.version`, systemText),
    publicationId: nullable(v.publicationId, `${where}.publicationId`, (x, w) =>
      uuid(x, w, 36),
    ),
    official: boolean(v.official, `${where}.official`),
    lives: {
      area: oneOf(lives.area, `${where}.lives.area`, [
        "design",
        "built-in",
        "folder",
      ]),
      folderId: nullable(lives.folderId, `${where}.lives.folderId`, (x, w) =>
        uuid(x, w, 36),
      ),
      path: array(lives.path, `${where}.lives.path`, 50, systemText),
    },
    isDefault: boolean(v.isDefault, `${where}.isDefault`),
    owners: array(v.owners, `${where}.owners`, 1000, parseSubjectDisplay),
    lastPublished: nullable(
      v.lastPublished,
      `${where}.lastPublished`,
      (x, w) => {
        const last = shape(x, w, ["by", "at"]);
        return {
          by: parseSubjectDisplay(last.by, `${w}.by`),
          at: dateTime(last.at, `${w}.at`),
        };
      },
    ),
    usage,
    board: {
      swatches: array(board.swatches, `${where}.board.swatches`, 12, (x, w) => {
        const sw = shape(x, w, ["role", "light", "dark"]);
        return {
          role: systemText(sw.role, `${w}.role`),
          light: systemText(sw.light, `${w}.light`),
          dark: systemText(sw.dark, `${w}.dark`),
        };
      }),
      font: nullable(board.font, `${where}.board.font`, systemText),
      counts: {
        colours: count(counts.colours, `${where}.board.counts.colours`),
        fonts: count(counts.fonts, `${where}.board.counts.fonts`),
        artwork: count(counts.artwork, `${where}.board.counts.artwork`),
      },
    },
  };
}

function summaryUsage(
  value: unknown,
  where: string,
): DesignSystemSummary["usage"] {
  const usage = shape(
    value,
    where,
    ["total"],
    ["byVersion", "byKind", "chosen"],
  );
  return {
    total: count(usage.total, `${where}.total`),
    // DG-611-c: the readable assets that name this system's design themselves.
    ...("chosen" in usage
      ? { chosen: count(usage.chosen, `${where}.chosen`) }
      : {}),
  };
}

export function parseDesignSystemSummary(
  value: unknown,
  where = "DesignSystemSummary",
): DesignSystemSummary {
  const v = shape(value, where, SUMMARY_KEYS);
  return parseSystemSummaryFields(
    v,
    where,
    summaryUsage(v.usage, `${where}.usage`),
  );
}

function parseDesignSystemName(
  value: unknown,
  where: string,
): DesignSystemName {
  const v = shape(value, where, [
    "id",
    "name",
    "label",
    "official",
    "isDefault",
  ]);
  return {
    id: string(v.id, `${where}.id`, { min: 1, max: 36 }),
    name: systemText(v.name, `${where}.name`),
    label: systemText(v.label, `${where}.label`),
    official: boolean(v.official, `${where}.official`),
    isDefault: boolean(v.isDefault, `${where}.isDefault`),
  };
}

/** DG-619: `DesignSystemNames`, the systems list by name only. */
export function parseDesignSystemNames(
  value: unknown,
  where = "DesignSystemNames",
): DesignSystemNames {
  const v = shape(value, where, ["systems"]);
  return {
    systems: array(v.systems, `${where}.systems`, 200, parseDesignSystemName),
  };
}

export function parseDesignSystemList(
  value: unknown,
  where = "DesignSystemList",
): DesignSystemList {
  const v = shape(value, where, ["systems"], ["health"]);
  return {
    systems: array(
      v.systems,
      `${where}.systems`,
      200,
      parseDesignSystemSummary,
    ),
    ...("health" in v
      ? {
          health: array(v.health, `${where}.health`, 20, parseDesignHealthItem),
        }
      : {}),
  };
}

/** One design health check: `{ id, status, text, action }`, `action` `{ kind, page }` or null. */
function parseDesignHealthItem(x: unknown, w: string): DesignHealthItem {
  const h = shape(x, w, ["id", "status", "text", "action"]);
  return {
    id: systemText(h.id, `${w}.id`),
    status: oneOf(h.status, `${w}.status`, ["ok", "warning", "error"]),
    text: systemText(h.text, `${w}.text`),
    action: nullable(h.action, `${w}.action`, (a, aw) => {
      const action = shape(a, aw, ["kind", "page"]);
      return {
        kind: oneOf(action.kind, `${aw}.kind`, [
          "fix-in-draft",
          "upload",
          "open",
        ]),
        page: nullable(action.page, `${aw}.page`, systemText),
      };
    }),
  };
}

/**
 * DG-611: a folder's design-system state (`/api/v1/folders/{folderId}/design-system`).
 * A `packageId` is null when the caller may not read that design system.
 */
export interface FolderDesignSystem {
  folderId: string;
  /** DG-611-c: `trashed` (optional) when the design system the folder names is in the Trash. */
  own: {
    packageId: string | null;
    setBy: string;
    setAt: string;
    trashed?: boolean;
  } | null;
  nearest: {
    packageId: string | null;
    folderId: string | null;
    inherited: boolean;
  } | null;
  /**
   * DG-611-c (optional): of the readable stories, documents and diagrams in the folder and
   * below, those following the folder and those naming their own design.
   */
  counts?: { follow: number; own: number; complete: boolean };
}

export function parseFolderDesignSystem(
  value: unknown,
  where = "FolderDesignSystem",
): FolderDesignSystem {
  const v = shape(value, where, ["folderId", "own", "nearest"], ["counts"]);
  return {
    // DG-611-c: what in the folder follows it and what names its own design.
    ...("counts" in v
      ? {
          counts: (() => {
            const c = shape(v.counts, `${where}.counts`, [
              "follow",
              "own",
              "complete",
            ]);
            return {
              follow: count(c.follow, `${where}.counts.follow`),
              own: count(c.own, `${where}.counts.own`),
              complete: boolean(c.complete, `${where}.counts.complete`),
            };
          })(),
        }
      : {}),
    folderId: uuid(v.folderId, `${where}.folderId`, 36),
    own: nullable(v.own, `${where}.own`, (x, w) => {
      const o = shape(x, w, ["packageId", "setBy", "setAt"], ["trashed"]);
      return {
        packageId: nullable(o.packageId, `${w}.packageId`, (p, pw) =>
          uuid(p, pw, 36),
        ),
        setBy: uuid(o.setBy, `${w}.setBy`, 36),
        setAt: dateTime(o.setAt, `${w}.setAt`),
        ...("trashed" in o
          ? { trashed: boolean(o.trashed, `${w}.trashed`) }
          : {}),
      };
    }),
    nearest: nullable(v.nearest, `${where}.nearest`, (x, w) => {
      const n = shape(x, w, ["packageId", "folderId", "inherited"]);
      return {
        packageId: nullable(n.packageId, `${w}.packageId`, (p, pw) =>
          uuid(p, pw, 36),
        ),
        folderId: nullable(n.folderId, `${w}.folderId`, (p, pw) =>
          uuid(p, pw, 36),
        ),
        inherited: boolean(n.inherited, `${w}.inherited`),
      };
    }),
  };
}

/** Everything of a system but its usage; `counted` says whether its colours carry counts. */
function parseSystemBody(
  value: unknown,
  where: string,
  counted: boolean,
): { body: Omit<DesignSystem, "usage">; usage: unknown } {
  const v = shape(value, where, [
    ...SUMMARY_KEYS,
    "members",
    "colours",
    "type",
    "artwork",
    "logos",
    "slides",
    "documents",
    "diagrams",
    "contrast",
    "health",
    "counts",
  ]);
  const counts = shape(v.counts, `${where}.counts`, [
    "slideLayouts",
    "documentDesigns",
    "storyDesigns",
  ]);
  // The summary's usage is the whole answer's own, read by the caller.
  const { usage: _usage, ...summary } = parseSystemSummaryFields(v, where, {
    total: 0,
  });
  const body: Omit<DesignSystem, "usage"> = {
    ...summary,
    members: array(v.members, `${where}.members`, 200, (x, w) => {
      const m = shape(x, w, [
        "kind",
        "documentId",
        "name",
        "label",
        "version",
        "publicationId",
      ]);
      return {
        kind: oneOf(m.kind, `${w}.kind`, [
          "theme",
          "story-template",
          "document-design",
        ]),
        documentId: uuid(m.documentId, `${w}.documentId`, 36),
        name: systemText(m.name, `${w}.name`),
        label: systemText(m.label, `${w}.label`),
        version: systemText(m.version, `${w}.version`),
        publicationId: uuid(m.publicationId, `${w}.publicationId`, 36),
      };
    }),
    colours: parseColoursPart(v.colours, `${where}.colours`, counted),
    type: parseTypePart(v.type, `${where}.type`),
    artwork: parseArtworkPart(v.artwork, `${where}.artwork`),
    logos: parseLogosPart(v.logos, `${where}.logos`),
    slides: parseSlidesPart(v.slides, `${where}.slides`),
    documents: parseDocumentsPart(v.documents, `${where}.documents`),
    diagrams: parseDiagramsPart(v.diagrams, `${where}.diagrams`),
    contrast: array(v.contrast, `${where}.contrast`, 500, (x, w) => {
      const c = shape(x, w, [
        "role",
        "on",
        "kind",
        "scheme",
        "ratio",
        "threshold",
        "passes",
      ]);
      const num = (n: unknown, nw: string): number => {
        if (typeof n !== "number" || !Number.isFinite(n)) fail(nw);
        return n;
      };
      return {
        role: systemText(c.role, `${w}.role`),
        on: systemText(c.on, `${w}.on`),
        kind: oneOf(c.kind, `${w}.kind`, ["text", "large", "graphic"]),
        scheme: oneOf(c.scheme, `${w}.scheme`, ["light", "dark"]),
        ratio: nullable(c.ratio, `${w}.ratio`, num),
        threshold: num(c.threshold, `${w}.threshold`),
        passes: nullable(c.passes, `${w}.passes`, boolean),
      };
    }),
    health: array(v.health, `${where}.health`, 500, parseDesignHealthItem),
    counts: {
      slideLayouts: count(counts.slideLayouts, `${where}.counts.slideLayouts`),
      documentDesigns: count(
        counts.documentDesigns,
        `${where}.counts.documentDesigns`,
      ),
      storyDesigns: count(counts.storyDesigns, `${where}.counts.storyDesigns`),
    },
  };
  return { body, usage: v.usage };
}

/** DG-610: the kinds of a counted asset and the most one answer names (managed-api.v1.json). */
const OFF_BRAND_KINDS = [
  "story",
  "document",
  "diagram",
  "illustration",
] as const;
const MAX_OFF_BRAND = 500;

function parseOffBrand(
  value: unknown,
  where: string,
): NonNullable<DesignSystem["usage"]["offBrand"]> {
  const v = shape(value, where, ["total", "complete", "assets"]);
  return {
    total: integer(v.total, `${where}.total`, 0, MAX_OFF_BRAND),
    complete: boolean(v.complete, `${where}.complete`),
    assets: array(v.assets, `${where}.assets`, MAX_OFF_BRAND, (x, w) => {
      const asset = shape(x, w, ["id", "kind", "title"]);
      return {
        id: uuid(asset.id, `${w}.id`),
        kind: oneOf(asset.kind, `${w}.kind`, OFF_BRAND_KINDS),
        title: string(asset.title, `${w}.title`, { min: 1, max: 512 }),
      };
    }),
  };
}

export function parseDesignSystem(
  value: unknown,
  where = "DesignSystem",
): DesignSystem {
  const { body, usage: counts } = parseSystemBody(value, where, true);
  const usage = shape(
    counts,
    `${where}.usage`,
    ["total", "byVersion", "byKind"],
    // DG-611-c: the readable assets that name this system's design themselves. DG-610: those that
    // are off brand.
    ["chosen", "offBrand"],
  );
  return {
    ...body,
    usage: {
      total: count(usage.total, `${where}.usage.total`),
      ...("chosen" in usage
        ? { chosen: count(usage.chosen, `${where}.usage.chosen`) }
        : {}),
      byVersion: array(
        usage.byVersion,
        `${where}.usage.byVersion`,
        500,
        (x, w) => {
          const b = shape(x, w, ["version", "count", "current"]);
          return {
            version: systemText(b.version, `${w}.version`),
            count: count(b.count, `${w}.count`),
            current: boolean(b.current, `${w}.current`),
          };
        },
      ),
      byKind: array(usage.byKind, `${where}.usage.byKind`, 100, (x, w) => {
        const b = shape(x, w, ["kind", "count"]);
        return {
          kind: systemText(b.kind, `${w}.kind`),
          count: count(b.count, `${w}.count`),
        };
      }),
      ...("offBrand" in usage
        ? { offBrand: parseOffBrand(usage.offBrand, `${where}.usage.offBrand`) }
        : {}),
    },
  };
}

/** DG-625: `DesignSystemWithoutUsage`; an answer that did count is refused, not half read. */
export function parseDesignSystemWithoutUsage(
  value: unknown,
  where = "DesignSystemWithoutUsage",
): DesignSystemWithoutUsage {
  const { body, usage } = parseSystemBody(value, where, false);
  body.artwork.kinds.forEach((kind, i) =>
    kind.pieces.forEach((piece, j) =>
      uncounted(piece.usage, `${where}.artwork.kinds[${i}].pieces[${j}].usage`),
    ),
  );
  body.slides.designs.forEach((design, i) =>
    design.layouts.forEach((layout, j) => {
      const at = `${where}.slides.designs[${i}].layouts[${j}]`;
      uncounted(layout.usage, `${at}.usage`);
      uncounted(layout.stories, `${at}.stories`);
    }),
  );
  body.documents.designs.forEach((design, i) => {
    const at = `${where}.documents.designs[${i}].usage`;
    uncounted(design.usage.documents, `${at}.documents`);
    if (design.usage.assets.length > 0) fail(`${at}.assets`);
  });
  return { ...body, usage: uncounted(usage, `${where}.usage`) };
}

/** DG-325: `DesignDefaults`, the design area's `defaults` and `setDesignDefault`'s answer. */
export function parseDesignDefaults(
  value: unknown,
  where = "DesignDefaults",
): DesignDefaults {
  const d = shape(value, where, ["theme", "story-template", "document-design"]);
  const read = (key: keyof DesignDefaults) =>
    nullable(d[key], `${where}.${key}`, (x, w) => uuid(x, w, 36));
  return {
    theme: read("theme"),
    "story-template": read("story-template"),
    "document-design": read("document-design"),
  };
}

export const FOLDER_ROLES = ["reader", "contributor", "folder-owner"] as const;
export type FolderRole = (typeof FOLDER_ROLES)[number];
export const PRINCIPAL_TYPES = ["user", "group", "everyone-signed-in"] as const;

/**
 * DG-109 step 2b: the built-in access entry "everyone signed in to Atlas"
 * (the tenant itself as object, reader only; the server enforces both).
 */
export const EVERYONE_SIGNED_IN = "everyone-signed-in";
export const EVERYONE_SIGNED_IN_NAME = "Everyone signed in to Atlas";
export function everyoneSignedIn(tenantId: string): PrincipalDisplay {
  return {
    type: EVERYONE_SIGNED_IN,
    tenantId,
    objectId: tenantId,
    displayName: EVERYONE_SIGNED_IN_NAME,
    subjectId: null,
  };
}

export interface PrincipalDisplay {
  type: (typeof PRINCIPAL_TYPES)[number];
  tenantId: string;
  objectId: string;
  displayName: string;
  subjectId: string | null;
}

export interface Grant {
  id: string;
  principal: PrincipalDisplay;
  role: FolderRole;
}

function shortUuid(value: unknown, where: string): string {
  return string(value, where, { max: 36, pattern: UUID });
}

function parsePrincipalDisplay(
  value: unknown,
  where: string,
): PrincipalDisplay {
  const v = shape(value, where, [
    "type",
    "tenantId",
    "objectId",
    "displayName",
    "subjectId",
  ]);
  const type = oneOf(v.type, `${where}.type`, PRINCIPAL_TYPES);
  const subjectId = nullable(v.subjectId, `${where}.subjectId`, shortUuid);
  // Only a person maps to a subject (the contract's `oneOf`).
  if (type !== "user" && subjectId !== null) fail(`${where}.subjectId`);
  const tenantId = shortUuid(v.tenantId, `${where}.tenantId`),
    objectId = shortUuid(v.objectId, `${where}.objectId`);
  // The built-in entry names the tenant itself.
  if (type === EVERYONE_SIGNED_IN && objectId !== tenantId)
    fail(`${where}.objectId`);
  return {
    type,
    tenantId,
    objectId,
    displayName: string(v.displayName, `${where}.displayName`, {
      min: 1,
      max: 256,
    }),
    subjectId,
  };
}

export function parseGrant(value: unknown, where = "Grant"): Grant {
  const v = shape(value, where, ["id", "principal", "role"]);
  return {
    id: uuid(v.id, `${where}.id`),
    principal: parsePrincipalDisplay(v.principal, `${where}.principal`),
    role: oneOf(v.role, `${where}.role`, FOLDER_ROLES),
  };
}

export interface MovePreview {
  id: string;
  sourceId: string;
  destinationFolderId: string;
  sourceEtag: string;
  destinationEtag: string;
  expiresAt: string;
  broadensAccess: boolean;
  blockedRestrictedHistory: boolean;
  /**
   * DG-132: people who use the moved item in their diagrams or documents
   * could no longer open them. Only yes or no; the move needs
   * `acknowledgeLockout`.
   */
  locksOutDiagramUsers: boolean;
  /**
   * People who cannot read the mover's own unpublished drafts today could read them after the
   * move. Sent only when true, always together with `broadensAccess`, whose
   * `acknowledgeExposure` covers it. An older server never sends it.
   */
  opensDrafts?: boolean;
}

function etagValue(value: unknown, where: string): string {
  return string(value, where, { min: 3, max: 256, pattern: ETAG });
}

export function parseMovePreview(
  value: unknown,
  where = "MovePreview",
): MovePreview {
  const v = shape(
    value,
    where,
    [
      "id",
      "sourceId",
      "destinationFolderId",
      "sourceEtag",
      "destinationEtag",
      "expiresAt",
      "broadensAccess",
      "blockedRestrictedHistory",
      "locksOutDiagramUsers",
    ],
    ["opensDrafts"],
  );
  return {
    id: uuid(v.id, `${where}.id`),
    sourceId: uuid(v.sourceId, `${where}.sourceId`),
    destinationFolderId: uuid(
      v.destinationFolderId,
      `${where}.destinationFolderId`,
    ),
    sourceEtag: etagValue(v.sourceEtag, `${where}.sourceEtag`),
    destinationEtag: etagValue(v.destinationEtag, `${where}.destinationEtag`),
    expiresAt: dateTime(v.expiresAt, `${where}.expiresAt`),
    broadensAccess: boolean(v.broadensAccess, `${where}.broadensAccess`),
    blockedRestrictedHistory: boolean(
      v.blockedRestrictedHistory,
      `${where}.blockedRestrictedHistory`,
    ),
    locksOutDiagramUsers: boolean(
      v.locksOutDiagramUsers,
      `${where}.locksOutDiagramUsers`,
    ),
    ...(v.opensDrafts === undefined
      ? {}
      : { opensDrafts: boolean(v.opensDrafts, `${where}.opensDrafts`) }),
  };
}

/** DG-132 `GrantsPreview`: whether saving these grants locks people out. */
export interface GrantsPreview {
  locksOutDiagramUsers: boolean;
}

export function parseGrantsPreview(
  value: unknown,
  where = "GrantsPreview",
): GrantsPreview {
  const v = shape(value, where, ["locksOutDiagramUsers"]);
  return {
    locksOutDiagramUsers: boolean(
      v.locksOutDiagramUsers,
      `${where}.locksOutDiagramUsers`,
    ),
  };
}

// ── Proposals, review and publication (DG-76) ──────────────────────────────────────────

export const PROPOSAL_STATUSES = [
  "submitted",
  "changes-requested",
  "rejected",
  "withdrawn",
  "approved",
] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];
export const BASE_STATUSES = ["current", "stale"] as const;
export const DISPLAY_METADATA_STATUSES = ["recorded", "unavailable"] as const;

/** The fixed titles the contract uses when display metadata is unavailable. */
export const UNRECORDED_PROPOSAL_TITLE = "Review submission";
export const UNRECORDED_PUBLICATION_TITLE = "Published document";

/** `ReviewProposal`: the display model of a proposal. */
export interface ReviewProposal {
  id: string;
  /** The document it publishes to; null for a proposal into a Public folder (DG-128). */
  targetDocumentId: string | null;
  /** The Public folder a folder proposal publishes a new document into, else null. */
  targetFolderId: string | null;
  /** That folder's names from the area root; null when unreadable or gone. */
  targetFolderPath: string[] | null;
  /** The document an approved folder proposal created, else null. */
  createdDocumentId: string | null;
  submittedTitle: string;
  /** DG-145: the submitted document's kind, frozen at submission (also without a target). */
  kind: DocumentKind;
  author: SubjectDisplay;
  submittedRevisionId: string;
  expectedPublicationId: string | null;
  status: ProposalStatus;
  baseStatus: "current" | "stale";
  summary: string | null;
  createdAt: string;
  decisionActor: SubjectDisplay | null;
  decisionAt: string | null;
  decisionComment: string | null;
  displayMetadataStatus: "recorded" | "unavailable";
  /** DG-547: what a theme package proposal changes; only on its single read and its review. */
  packageMembers?: PackageProposalMember[];
  /**
   * DG-567: the proposals a whiteboard combination replaced, newest first (at most five, each
   * readable by the caller); only on its single read, so their review comments stay reachable.
   */
  earlierProposalIds?: string[];
  /**
   * DG-610: the design of the official default system the Public copy is redrawn with; only when
   * the author asked for it. The author's own version is not changed.
   */
  redrawDesign?: string;
}

/** DG-547 `PackageProposalMember`: one design a theme package proposal changes. */
export interface PackageProposalMember {
  documentId: string;
  kind: DesignRecordKind;
  name: string;
  /** DG-326: the design document's current title; null only when the document is gone. */
  title: string | null;
  change: "changed" | "added" | "removed";
  currentVersion: string | null;
  proposedVersion: string | null;
  submittedRevisionId: string;
  /** DG-548: null for a design that was never published. */
  expectedPublicationId: string | null;
}

function parsePackageProposalMember(
  value: unknown,
  where: string,
): PackageProposalMember {
  const v = shape(value, where, [
    "documentId",
    "kind",
    "name",
    "title",
    "change",
    "currentVersion",
    "proposedVersion",
    "submittedRevisionId",
    "expectedPublicationId",
  ]);
  return {
    documentId: shortUuid(v.documentId, `${where}.documentId`),
    kind: oneOf(v.kind, `${where}.kind`, DESIGN_RECORD_KINDS),
    name: templateName(v.name, `${where}.name`),
    title: nullable(v.title, `${where}.title`, (x, w) =>
      string(x, w, { min: 1, max: 512, pattern: PLAIN_TEXT }),
    ),
    change: oneOf(v.change, `${where}.change`, [
      "changed",
      "added",
      "removed",
    ] as const),
    currentVersion: optionalVersion(
      v.currentVersion,
      `${where}.currentVersion`,
    ),
    proposedVersion: optionalVersion(
      v.proposedVersion,
      `${where}.proposedVersion`,
    ),
    submittedRevisionId: shortUuid(
      v.submittedRevisionId,
      `${where}.submittedRevisionId`,
    ),
    expectedPublicationId: nullable(
      v.expectedPublicationId,
      `${where}.expectedPublicationId`,
      shortUuid,
    ),
  };
}

function nullableText(value: unknown, where: string): string | null {
  return nullable(value, where, (t, w) =>
    string(t, w, { max: 4000, pattern: PLAIN_TEXT }),
  );
}

function shortDateTime(value: unknown, where: string): string {
  return dateTime(value, where, 64);
}

/**
 * DG-205 `AssetViews` (`GET /api/v1/documents/{id}/views?window=Nd`), read by DG-215's audience
 * line: the views of one document in the window, per publication, and its distinct viewers.
 */
export interface AssetViews {
  documentId: string;
  window: string;
  total: number;
  uniqueViewers: number;
  byChannel: { user: number; mcp: number };
  lastViewedAt: string | null;
  bySource: { channel: "user" | "mcp"; source: string | null; count: number }[];
  byPublication: {
    publicationId: string | null;
    publicationNumber: number | null;
    count: number;
  }[];
  readers?: { name: string; lastViewedAt: string; count: number }[];
}

const VIEW_COUNT = (value: unknown, where: string) =>
  integer(value, where, 0, Number.MAX_SAFE_INTEGER);
const VIEW_WINDOW = /^[1-9][0-9]{0,2}d$/;

export function parseAssetViews(
  value: unknown,
  where = "AssetViews",
): AssetViews {
  const v = shape(
    value,
    where,
    [
      "documentId",
      "window",
      "total",
      "uniqueViewers",
      "byChannel",
      "lastViewedAt",
      "bySource",
      "byPublication",
    ],
    ["readers"],
  );
  const channel = shape(v.byChannel, `${where}.byChannel`, ["user", "mcp"]);
  const out: AssetViews = {
    documentId: shortUuid(v.documentId, `${where}.documentId`),
    window: string(v.window, `${where}.window`, {
      max: 4,
      pattern: VIEW_WINDOW,
    }),
    total: VIEW_COUNT(v.total, `${where}.total`),
    uniqueViewers: VIEW_COUNT(v.uniqueViewers, `${where}.uniqueViewers`),
    byChannel: {
      user: VIEW_COUNT(channel.user, `${where}.byChannel.user`),
      mcp: VIEW_COUNT(channel.mcp, `${where}.byChannel.mcp`),
    },
    lastViewedAt: nullable(
      v.lastViewedAt,
      `${where}.lastViewedAt`,
      shortDateTime,
    ),
    bySource: array(v.bySource, `${where}.bySource`, 1000, (item, at) => {
      const row = shape(item, at, ["channel", "source", "count"]);
      return {
        channel: oneOf(row.channel, `${at}.channel`, ["user", "mcp"] as const),
        source: nullable(row.source, `${at}.source`, (t, w) =>
          string(t, w, { max: 80 }),
        ),
        count: VIEW_COUNT(row.count, `${at}.count`),
      };
    }),
    byPublication: array(
      v.byPublication,
      `${where}.byPublication`,
      1000,
      (item, at) => {
        const row = shape(item, at, [
          "publicationId",
          "publicationNumber",
          "count",
        ]);
        return {
          publicationId: nullable(
            row.publicationId,
            `${at}.publicationId`,
            shortUuid,
          ),
          publicationNumber: nullable(
            row.publicationNumber,
            `${at}.publicationNumber`,
            (n, w) => integer(n, w, 1, Number.MAX_SAFE_INTEGER),
          ),
          count: VIEW_COUNT(row.count, `${at}.count`),
        };
      },
    ),
  };
  if (v.readers !== undefined)
    out.readers = array(v.readers, `${where}.readers`, 200, (item, at) => {
      const row = shape(item, at, ["name", "lastViewedAt", "count"]);
      return {
        name: string(row.name, `${at}.name`, { max: 512 }),
        lastViewedAt: shortDateTime(row.lastViewedAt, `${at}.lastViewedAt`),
        count: VIEW_COUNT(row.count, `${at}.count`),
      };
    });
  return out;
}

/**
 * DG-379 `DocumentChangedSinceVisit` (`GET /api/v1/documents/{id}/changed-since-visit`): the
 * caller's own previous view of the document and the heading ids of the shown revision whose
 * sections changed since, in document order. `previous` null and `changed` empty: nothing is
 * shown.
 */
export interface DocumentChangedSinceVisit {
  documentId: string;
  revisionId: string;
  previous: { revisionId: string; endedAt: string } | null;
  changed: string[];
}

const HEADING_ID = /^[a-z][a-z0-9-]{0,63}$/;

export function parseDocumentChangedSinceVisit(
  value: unknown,
  where = "DocumentChangedSinceVisit",
): DocumentChangedSinceVisit {
  const v = shape(value, where, [
    "documentId",
    "revisionId",
    "previous",
    "changed",
  ]);
  const changed = array(v.changed, `${where}.changed`, 10000, (item, at) =>
    string(item, at, { max: 64, pattern: HEADING_ID }),
  );
  if (new Set(changed).size !== changed.length) fail(`${where}.changed`);
  return {
    documentId: shortUuid(v.documentId, `${where}.documentId`),
    revisionId: shortUuid(v.revisionId, `${where}.revisionId`),
    previous: nullable(v.previous, `${where}.previous`, (item, at) => {
      const row = shape(item, at, ["revisionId", "endedAt"]);
      return {
        revisionId: shortUuid(row.revisionId, `${at}.revisionId`),
        endedAt: shortDateTime(row.endedAt, `${at}.endedAt`),
      };
    }),
    changed,
  };
}

export function parseReviewProposal(
  value: unknown,
  where = "ReviewProposal",
): ReviewProposal {
  const v = shape(
    value,
    where,
    [
      "id",
      "targetDocumentId",
      "targetFolderId",
      "targetFolderPath",
      "createdDocumentId",
      "submittedTitle",
      "kind",
      "author",
      "submittedRevisionId",
      "expectedPublicationId",
      "status",
      "baseStatus",
      "summary",
      "createdAt",
      "decisionActor",
      "decisionAt",
      "decisionComment",
      "displayMetadataStatus",
    ],
    ["packageMembers", "earlierProposalIds", "redrawDesign"],
  );
  const out: ReviewProposal = {
    id: shortUuid(v.id, `${where}.id`),
    targetDocumentId: nullable(
      v.targetDocumentId,
      `${where}.targetDocumentId`,
      shortUuid,
    ),
    targetFolderId: nullable(
      v.targetFolderId,
      `${where}.targetFolderId`,
      shortUuid,
    ),
    targetFolderPath: nullable(
      v.targetFolderPath,
      `${where}.targetFolderPath`,
      (path, w) =>
        array(path, w, 256, (name, n) =>
          string(name, n, { min: 1, max: 4096 }),
        ),
    ),
    createdDocumentId: nullable(
      v.createdDocumentId,
      `${where}.createdDocumentId`,
      shortUuid,
    ),
    submittedTitle: string(v.submittedTitle, `${where}.submittedTitle`, {
      min: 1,
      max: 512,
      pattern: PLAIN_TEXT,
    }),
    kind: oneOf(v.kind, `${where}.kind`, DOCUMENT_KINDS),
    author: parseSubjectDisplay(v.author, `${where}.author`),
    submittedRevisionId: shortUuid(
      v.submittedRevisionId,
      `${where}.submittedRevisionId`,
    ),
    expectedPublicationId: nullable(
      v.expectedPublicationId,
      `${where}.expectedPublicationId`,
      shortUuid,
    ),
    status: oneOf(v.status, `${where}.status`, PROPOSAL_STATUSES),
    baseStatus: oneOf(v.baseStatus, `${where}.baseStatus`, BASE_STATUSES),
    summary: nullableText(v.summary, `${where}.summary`),
    createdAt: shortDateTime(v.createdAt, `${where}.createdAt`),
    decisionActor: nullable(
      v.decisionActor,
      `${where}.decisionActor`,
      parseSubjectDisplay,
    ),
    decisionAt: nullable(v.decisionAt, `${where}.decisionAt`, shortDateTime),
    decisionComment: nullableText(
      v.decisionComment,
      `${where}.decisionComment`,
    ),
    displayMetadataStatus: oneOf(
      v.displayMetadataStatus,
      `${where}.displayMetadataStatus`,
      DISPLAY_METADATA_STATUSES,
    ),
  };
  // Exactly one target: a document, or a Public folder for a new one (DG-128).
  if ((out.targetDocumentId === null) === (out.targetFolderId === null))
    fail(`${where}.targetFolderId`);
  // The contract's `oneOf`: recorded metadata has a summary; unavailable has neither.
  if (out.displayMetadataStatus === "recorded" && out.summary === null)
    fail(`${where}.summary`);
  if (
    out.displayMetadataStatus === "unavailable" &&
    (out.summary !== null || out.submittedTitle !== UNRECORDED_PROPOSAL_TITLE)
  )
    fail(`${where}.displayMetadataStatus`);
  if (v.packageMembers !== undefined)
    out.packageMembers = array(
      v.packageMembers,
      `${where}.packageMembers`,
      200,
      parsePackageProposalMember,
    );
  if (v.earlierProposalIds !== undefined) {
    out.earlierProposalIds = array(
      v.earlierProposalIds,
      `${where}.earlierProposalIds`,
      5,
      shortUuid,
    );
    if (out.earlierProposalIds.length === 0)
      fail(`${where}.earlierProposalIds`);
  }
  if (v.redrawDesign !== undefined)
    out.redrawDesign = string(v.redrawDesign, `${where}.redrawDesign`, {
      min: 1,
      max: 64,
      pattern: REDRAW_DESIGN,
    });
  return out;
}

/** DG-610: `redrawDesign`, a design's name. */
const REDRAW_DESIGN = /^[a-z][a-z0-9-]{0,63}$/;

/** `Proposal`: what POST /api/v1/proposals answers. */
export interface Proposal {
  id: string;
  /** Null for a proposal into a Public folder (DG-128). */
  targetDocumentId: string | null;
  targetFolderId: string | null;
  submittedDocumentId: string;
  authorId: string;
  submittedRevisionId: string;
  expectedPublicationId: string | null;
  status: ProposalStatus;
  createdAt: string;
  decisionActorId: string | null;
  decisionAt: string | null;
  /** The document an approved folder proposal created, else null. */
  createdDocumentId: string | null;
  /** DG-610: the design the Public copy is redrawn with; only when the author asked for it. */
  redrawDesign?: string;
}

export function parseProposal(value: unknown, where = "Proposal"): Proposal {
  const v = shape(
    value,
    where,
    [
      "id",
      "targetDocumentId",
      "submittedDocumentId",
      "authorId",
      "submittedRevisionId",
      "expectedPublicationId",
      "status",
      "createdAt",
      "decisionActorId",
      "decisionAt",
      "targetFolderId",
      "createdDocumentId",
    ],
    ["redrawDesign"],
  );
  const out: Proposal = {
    id: uuid(v.id, `${where}.id`),
    targetDocumentId: nullable(
      v.targetDocumentId,
      `${where}.targetDocumentId`,
      uuid,
    ),
    targetFolderId: nullable(v.targetFolderId, `${where}.targetFolderId`, uuid),
    submittedDocumentId: uuid(
      v.submittedDocumentId,
      `${where}.submittedDocumentId`,
    ),
    authorId: uuid(v.authorId, `${where}.authorId`),
    submittedRevisionId: uuid(
      v.submittedRevisionId,
      `${where}.submittedRevisionId`,
    ),
    expectedPublicationId: nullable(
      v.expectedPublicationId,
      `${where}.expectedPublicationId`,
      uuid,
    ),
    status: oneOf(v.status, `${where}.status`, PROPOSAL_STATUSES),
    createdAt: dateTime(v.createdAt, `${where}.createdAt`),
    decisionActorId: nullable(
      v.decisionActorId,
      `${where}.decisionActorId`,
      uuid,
    ),
    decisionAt: nullable(v.decisionAt, `${where}.decisionAt`, dateTime),
    createdDocumentId: nullable(
      v.createdDocumentId,
      `${where}.createdDocumentId`,
      uuid,
    ),
  };
  if ((out.targetDocumentId === null) === (out.targetFolderId === null))
    fail(`${where}.targetFolderId`);
  if (v.redrawDesign !== undefined)
    out.redrawDesign = string(v.redrawDesign, `${where}.redrawDesign`, {
      min: 1,
      max: 64,
      pattern: REDRAW_DESIGN,
    });
  return out;
}

/** `PublicPublication`: one approved publication as readers see it. */
export interface Publication {
  id: string;
  documentId: string;
  number: number;
  revisionId: string;
  author: SubjectDisplay;
  approver: SubjectDisplay;
  createdAt: string;
  rendererVersion: string;
  title: string;
  kind: DocumentKind;
  displayMetadataStatus: "recorded" | "unavailable";
  /** DG-326: only in the answer that approved a theme's or document design's major version. */
  designMigrationReport?: DesignMigrationReport;
  /** DG-547: the designs a theme package version holds; only on reads of one. */
  members?: PackageReleaseMember[];
  /** DG-547: the theme package version that first held this design publication. */
  package?: PublicationPackage;
  /** DG-326: on a document publication, the design and package versions its approval recorded. */
  approved?: PublicationApproved;
  /** DG-593: only in the answer that approved: names became ordinary text. */
  namesWritten?: boolean;
}

/** DG-326 `PublicationApprovedRecord`. */
export interface PublicationApprovedRecord {
  name: string;
  version: string;
}
/** DG-326 `PublicationApproved`. */
export interface PublicationApproved {
  design: PublicationApprovedRecord | null;
  package: PublicationApprovedRecord | null;
}

function parsePublicationApproved(
  value: unknown,
  where: string,
): PublicationApproved {
  const v = shape(value, where, ["design", "package"]);
  const record = (
    item: unknown,
    at: string,
  ): PublicationApprovedRecord | null => {
    if (item === null) return null;
    const r = shape(item, at, ["name", "version"]);
    return {
      name: templateName(r.name, `${at}.name`),
      version: templateVersion(r.version, `${at}.version`),
    };
  };
  return {
    design: record(v.design, `${where}.design`),
    package: record(v.package, `${where}.package`),
  };
}

/** DG-547 `PackageReleaseMember`: a design at the publication a package version froze. */
export interface PackageReleaseMember {
  documentId: string;
  kind: DesignRecordKind;
  name: string;
  version: string;
  publicationId: string;
  /** Whether this package version published it, or kept it. */
  changed: boolean;
}
/** DG-547 `PublicationPackage`. */
export interface PublicationPackage {
  documentId: string;
  name: string;
  version: string;
  publicationId: string;
}

function parsePublicationPackage(
  value: unknown,
  where: string,
): PublicationPackage {
  const v = shape(value, where, [
    "documentId",
    "name",
    "version",
    "publicationId",
  ]);
  return {
    documentId: shortUuid(v.documentId, `${where}.documentId`),
    name: templateName(v.name, `${where}.name`),
    version: templateVersion(v.version, `${where}.version`),
    publicationId: shortUuid(v.publicationId, `${where}.publicationId`),
  };
}

function parsePackageReleaseMember(
  value: unknown,
  where: string,
): PackageReleaseMember {
  const { kind, changed, ...rest } = shape(value, where, [
    "documentId",
    "kind",
    "name",
    "version",
    "publicationId",
    "changed",
  ]);
  return {
    ...parsePublicationPackage(rest, where),
    kind: oneOf(kind, `${where}.kind`, DESIGN_RECORD_KINDS),
    changed: boolean(changed, `${where}.changed`),
  };
}

export function parsePublication(
  value: unknown,
  where = "PublicPublication",
): Publication {
  const v = shape(
    value,
    where,
    [
      "id",
      "documentId",
      "number",
      "revisionId",
      "author",
      "approver",
      "createdAt",
      "rendererVersion",
      "title",
      "kind",
      "displayMetadataStatus",
    ],
    // The approve answer's reports. A story design's `migrationReport` is read by its inbox
    // entries (DG-228), so nothing here draws it; a major approval still has to parse.
    [
      "migrationReport",
      "designMigrationReport",
      "members",
      "package",
      "approved",
      "namesWritten",
    ],
  );
  const out: Publication = {
    id: shortUuid(v.id, `${where}.id`),
    documentId: shortUuid(v.documentId, `${where}.documentId`),
    number: integer(v.number, `${where}.number`, 1, Number.MAX_SAFE_INTEGER),
    revisionId: shortUuid(v.revisionId, `${where}.revisionId`),
    author: parseSubjectDisplay(v.author, `${where}.author`),
    approver: parseSubjectDisplay(v.approver, `${where}.approver`),
    createdAt: shortDateTime(v.createdAt, `${where}.createdAt`),
    rendererVersion: string(v.rendererVersion, `${where}.rendererVersion`, {
      min: 1,
      max: 128,
    }),
    title: string(v.title, `${where}.title`, {
      min: 1,
      max: 512,
      pattern: PLAIN_TEXT,
    }),
    kind: oneOf(v.kind, `${where}.kind`, DOCUMENT_KINDS),
    displayMetadataStatus: oneOf(
      v.displayMetadataStatus,
      `${where}.displayMetadataStatus`,
      DISPLAY_METADATA_STATUSES,
    ),
  };
  if (
    out.displayMetadataStatus === "unavailable" &&
    out.title !== UNRECORDED_PUBLICATION_TITLE
  )
    fail(`${where}.title`);
  if (v.designMigrationReport !== undefined)
    out.designMigrationReport = parseDesignMigrationReport(
      v.designMigrationReport,
      `${where}.designMigrationReport`,
    );
  if (v.members !== undefined)
    out.members = array(
      v.members,
      `${where}.members`,
      200,
      parsePackageReleaseMember,
    );
  if (v.package !== undefined)
    out.package = parsePublicationPackage(v.package, `${where}.package`);
  if (v.approved !== undefined)
    out.approved = parsePublicationApproved(v.approved, `${where}.approved`);
  if (v.namesWritten !== undefined)
    out.namesWritten = boolean(v.namesWritten, `${where}.namesWritten`);
  return out;
}

/**
 * `PublishedDocumentItem` (`listLibrary`): the current publication of a document the caller may
 * read as published. It carries no draft head, visibility or version: a reader is not an author.
 */
export interface PublishedDocumentItem {
  id: string;
  folderId: string;
  title: string;
  kind: DocumentKind;
  owner: SubjectDisplay;
  publicationId: string;
  publicationNumber: number;
  publishedAt: string;
  displayMetadataStatus: "recorded" | "unavailable";
  /** Optional (DG-153): the document's creation and the published revision's time (never the draft's last edit). */
  createdAt?: string;
  updatedAt?: string;
  /** Optional (DG-319): the document's tags; absent when it has none. */
  tags?: string[];
}

export function parsePublishedDocumentItem(
  value: unknown,
  where = "PublishedDocumentItem",
): PublishedDocumentItem {
  const v = shape(
    value,
    where,
    [
      "id",
      "folderId",
      "title",
      "kind",
      "owner",
      "publicationId",
      "publicationNumber",
      "publishedAt",
      "displayMetadataStatus",
    ],
    PLANNED_OPTIONAL.PublishedDocumentItem,
  );
  const out: PublishedDocumentItem = {
    id: shortUuid(v.id, `${where}.id`),
    folderId: shortUuid(v.folderId, `${where}.folderId`),
    title: string(v.title, `${where}.title`, {
      min: 1,
      max: 512,
      pattern: PLAIN_TEXT,
    }),
    kind: oneOf(v.kind, `${where}.kind`, DOCUMENT_KINDS),
    owner: parseSubjectDisplay(v.owner, `${where}.owner`),
    publicationId: shortUuid(v.publicationId, `${where}.publicationId`),
    publicationNumber: integer(
      v.publicationNumber,
      `${where}.publicationNumber`,
      1,
      Number.MAX_SAFE_INTEGER,
    ),
    publishedAt: shortDateTime(v.publishedAt, `${where}.publishedAt`),
    displayMetadataStatus: oneOf(
      v.displayMetadataStatus,
      `${where}.displayMetadataStatus`,
      DISPLAY_METADATA_STATUSES,
    ),
  };
  if (
    out.displayMetadataStatus === "unavailable" &&
    out.title !== UNRECORDED_PUBLICATION_TITLE
  )
    fail(`${where}.title`);
  if ("createdAt" in v)
    out.createdAt = shortDateTime(v.createdAt, `${where}.createdAt`);
  if ("updatedAt" in v)
    out.updatedAt = shortDateTime(v.updatedAt, `${where}.updatedAt`);
  if ("tags" in v) out.tags = tagList(v.tags, `${where}.tags`);
  return out;
}

const SNAPSHOT_ID = /^snapshot:[A-Za-z0-9_-]{1,100}$/;
const DIAGRAM_REFERENCE =
  /^ws\/(?!.*(?:^|\/)\.\.?(?:\/|$))[a-zA-Z0-9][a-zA-Z0-9_./ -]*$/;
const CATALOG_REFERENCE =
  /^catalog\/[a-z0-9][a-z0-9-]{0,63}(?:\/[a-z0-9][a-z0-9-]{0,63}){1,8}$/;
const CATALOG_NAME =
  /^[a-z0-9][a-z0-9-]{0,63}(?:\/[a-z0-9][a-z0-9-]{0,63}){1,8}$/;
const CATALOG_FOLDER =
  /^[a-z0-9][a-z0-9-]{0,63}(?:\/[a-z0-9][a-z0-9-]{0,63}){0,7}$/;
const LEGACY_NAME = /^[a-z0-9][a-z0-9-]{0,63}\/[a-z0-9][a-z0-9-]{0,63}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const VENDOR = /^[a-z0-9][a-z0-9-]*$/;
const HTTPS = /^https:\/\/[^\s]+$/;
const HEX_UUID =
  "[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}";
const ASSET_URL = new RegExp(
  `^/api/v1/(?:(?:publications|proposals)/${HEX_UUID}/)?assets/${HEX_UUID}/content$`,
);
const ASSET_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
] as const;
const LAYOUT_ROLES = [
  "auto",
  "source",
  "process",
  "consumer",
  "support",
] as const;
const ENTRY_KINDS = [
  "service",
  "actor",
  "datastore",
  "queue",
  "external",
  "note",
] as const;

function hash(value: unknown, where: string): string {
  return string(value, where, { min: 71, max: 71, pattern: CONTENT_HASH });
}

function snapshotId(value: unknown, where: string): string {
  return string(value, where, { min: 1, max: 128, pattern: SNAPSHOT_ID });
}

function catalogReference(value: unknown, where: string): string {
  return string(value, where, {
    min: 1,
    max: 520,
    pattern: CATALOG_REFERENCE,
  });
}

function texts(
  value: unknown,
  where: string,
  maxItems: number,
  maxLength: number,
): string[] {
  return array(value, where, maxItems, (s, w) =>
    string(s, w, { min: 1, max: maxLength }),
  );
}

/** `SnapshotText`: one exact text the server pinned for review or publication. */
export interface SnapshotText {
  snapshotId: string;
  revisionId: string;
  yaml: string;
  schemaVersion: string;
  contentHash: string;
  valid: boolean;
  diagnostics: Diagnostic[];
  /** DG-557: `ManagedRevision.convertedCharts`, on a render snapshot's root only. */
  convertedCharts?: ConvertedChart[];
}

/**
 * DG-557: `convertedCharts`: 1 to 200 closed items, each reference named once. The field is
 * absent when nothing was converted, so an empty list is refused like any other wrong value.
 */
function parseConvertedCharts(value: unknown, where: string): ConvertedChart[] {
  const seen = new Set<string>();
  const charts = array(value, where, 200, (item, at) => {
    const v = shape(item, at, ["reference", "yaml"]);
    const reference = string(v.reference, `${at}.reference`, { max: 39 });
    if (!reference.startsWith("ws/") || !UUID.test(reference.slice(3)))
      fail(`${at}.reference`);
    if (seen.has(reference)) fail(`${at}.reference`);
    seen.add(reference);
    return {
      reference,
      yaml: string(v.yaml, `${at}.yaml`, { min: 1, max: 1_000_000 }),
    };
  });
  if (charts.length === 0) fail(where);
  return charts;
}

/** DG-593: a reason this page does not know yet is as good as one it does. */
function parseStayedDraft(value: unknown, where: string): StayedDraft {
  const v = shape(value, where, ["reason", "message"]);
  return {
    reason: string(v.reason, `${where}.reason`, {
      min: 1,
      max: 64,
      pattern: /^[a-z0-9]+(-[a-z0-9]+)*$/,
    }),
    message: string(v.message, `${where}.message`, { min: 1, max: 500 }),
  };
}

function parseSnapshotText(value: unknown, where: string): SnapshotText {
  const v = shape(
    value,
    where,
    [
      "snapshotId",
      "revisionId",
      "yaml",
      "schemaVersion",
      "contentHash",
      "valid",
      "diagnostics",
    ],
    ["convertedCharts"],
  );
  const text: SnapshotText = {
    snapshotId: snapshotId(v.snapshotId, `${where}.snapshotId`),
    revisionId: shortUuid(v.revisionId, `${where}.revisionId`),
    yaml: string(v.yaml, `${where}.yaml`, { max: 2_000_000 }),
    schemaVersion: string(v.schemaVersion, `${where}.schemaVersion`, {
      min: 1,
      max: 32,
    }),
    contentHash: hash(v.contentHash, `${where}.contentHash`),
    valid: boolean(v.valid, `${where}.valid`),
    diagnostics: array(
      v.diagnostics,
      `${where}.diagnostics`,
      1000,
      parseDiagnostic,
    ),
  };
  if ("convertedCharts" in v)
    text.convertedCharts = parseConvertedCharts(
      v.convertedCharts,
      `${where}.convertedCharts`,
    );
  return text;
}

/** `SafeCatalogEntry`: checked exactly; the review UI does not use its values. */
function checkSafeCatalogEntry(value: unknown, where: string): void {
  const v = shape(
    value,
    where,
    ["name", "vendor", "slug", "label", "tags", "aliases", "icon", "curated"],
    [
      "legacyName",
      "folder",
      "layoutRole",
      "capability",
      "description",
      "documentation",
      "docs",
      "kind",
      "usableIn",
      "part",
      "generic",
      "docsUnverified",
    ],
  );
  string(v.name, `${where}.name`, { max: 512, pattern: CATALOG_NAME });
  string(v.vendor, `${where}.vendor`, { min: 1, max: 64, pattern: VENDOR });
  string(v.slug, `${where}.slug`, { max: 64, pattern: SLUG });
  string(v.label, `${where}.label`, { min: 1, max: 512 });
  texts(v.tags, `${where}.tags`, 100, 128);
  texts(v.aliases, `${where}.aliases`, 100, 256);
  string(v.icon, `${where}.icon`, { min: 1, max: 256 });
  boolean(v.curated, `${where}.curated`);
  if ("usableIn" in v) {
    const kinds = array(v.usableIn, `${where}.usableIn`, 7, (item, at) =>
      oneOf(item, at, [
        "architecture",
        "sequence",
        "marketecture",
        "process",
        "tree",
        "erd",
        "illustration",
      ] as const),
    );
    if (!kinds.length || new Set(kinds).size !== kinds.length)
      fail(`${where}.usableIn`);
  }
  if ("legacyName" in v)
    string(v.legacyName, `${where}.legacyName`, {
      max: 129,
      pattern: LEGACY_NAME,
    });
  if ("folder" in v)
    string(v.folder, `${where}.folder`, { max: 512, pattern: CATALOG_FOLDER });
  if ("layoutRole" in v)
    oneOf(v.layoutRole, `${where}.layoutRole`, LAYOUT_ROLES);
  if ("capability" in v)
    string(v.capability, `${where}.capability`, { min: 1, max: 512 });
  if ("description" in v)
    string(v.description, `${where}.description`, { max: 4000 });
  if ("documentation" in v)
    string(v.documentation, `${where}.documentation`, { max: 100_000 });
  if ("docs" in v)
    string(v.docs, `${where}.docs`, { min: 1, max: 2048, pattern: HTTPS });
  if ("kind" in v) oneOf(v.kind, `${where}.kind`, ENTRY_KINDS);
  if ("part" in v) {
    const part = shape(
      v.part,
      `${where}.part`,
      [],
      ["subtitle", "badges", "artifacts", "replicas"],
    );
    if ("subtitle" in part)
      string(part.subtitle, `${where}.part.subtitle`, { max: 512 });
    if ("badges" in part) texts(part.badges, `${where}.part.badges`, 100, 128);
    // DG-240: a part's default deployment facts.
    if ("artifacts" in part) {
      const artifacts = array(
        part.artifacts,
        `${where}.part.artifacts`,
        8,
        (a, w) => {
          const artifact = shape(a, w, ["name", "version"], []);
          string(artifact.name, `${w}.name`, { min: 1, max: 128 });
          string(artifact.version, `${w}.version`, { min: 1, max: 128 });
        },
      );
      if (!artifacts.length) fail(`${where}.part.artifacts`);
    }
    if ("replicas" in part)
      integer(part.replicas, `${where}.part.replicas`, 1, 999);
  }
  if ("generic" in v && v.generic !== true) fail(`${where}.generic`);
  if ("docsUnverified" in v)
    boolean(v.docsUnverified, `${where}.docsUnverified`);
}

/**
 * `ComponentSource` (DG-110): the document a snapshot component comes from. A revision pin names
 * the revision's own document when the caller may read that exact revision directly; a
 * publication pin names the publication's target document when the caller may read that
 * publication (the published revision may live in a private copy, which is never named). An
 * absent source says nothing about whether the document exists. A hint, never authority.
 */
export interface ComponentSource {
  documentId: string;
  /** The pinned revision: of `documentId` for a revision pin, the published one otherwise. */
  revisionId: string;
  /** The exact publication of a publication pin; `null` for a direct revision pin. */
  publicationId: string | null;
}

function parseComponentSource(value: unknown, where: string): ComponentSource {
  const v = shape(value, where, ["documentId", "revisionId", "publicationId"]);
  return {
    documentId: shortUuid(v.documentId, `${where}.documentId`),
    revisionId: shortUuid(v.revisionId, `${where}.revisionId`),
    publicationId: nullable(
      v.publicationId,
      `${where}.publicationId`,
      shortUuid,
    ),
  };
}

/** `RenderSnapshot`: the root text the UI draws; dependencies are checked, not used. */
export interface RenderSnapshot {
  root: SnapshotText;
  /**
   * The pinned component texts the root refers to (`ws/components/...`), with the component's
   * own document when the caller may read it (`source`; otherwise absent).
   */
  components: { reference: string; yaml: string; source?: ComponentSource }[];
  catalog: {
    reference: string;
    requestedReferences: string[];
    catalogEntry: CatalogRefEntry;
  }[];
  /** DG-145: the image objects the snapshot links, each at this snapshot's own content route. */
  assets: {
    id: string;
    contentType: (typeof ASSET_TYPES)[number];
    byteLength: number;
    contentHash: string;
    contentUrl: string;
  }[];
  rendererVersion: string;
  manifestVersion: 1 | 2;
  manifestHash: string;
  /**
   * DG-301: the parts the reader cannot read, marked by the server instead of sent
   * (`asset-access.ts`, shape 7). Drawn as "Not available to you" (`component-files.ts`).
   */
  unavailable?: { reference: string; part: "component" | "catalog" }[];
}

/** DG-301 (`asset-access.ts`, shape 7): the reference of an "unavailable" mark, else `null`. */
function unavailableMark(item: unknown): string | null {
  if (!item || typeof item !== "object") return null;
  const v = item as Record<string, unknown>;
  return v.unavailable === true &&
    typeof v.reference === "string" &&
    v.reference.length > 0 &&
    v.reference.length <= 1024
    ? v.reference
    : null;
}

export function parseRenderSnapshot(
  value: unknown,
  where = "RenderSnapshot",
): RenderSnapshot {
  const v = shape(value, where, [
    "root",
    "components",
    "catalog",
    "assets",
    "rendererVersion",
    "manifestVersion",
    "manifestHash",
  ]);
  // DG-301: a part the reader cannot read is only marked; the rest parse exactly as before.
  const unavailable: NonNullable<RenderSnapshot["unavailable"]> = [];
  const readable = (list: unknown, part: "component" | "catalog") =>
    Array.isArray(list)
      ? list.filter((item) => {
          const reference = unavailableMark(item);
          if (reference !== null) unavailable.push({ reference, part });
          return reference === null;
        })
      : list;
  const components = array(
    readable(v.components, "component"),
    `${where}.components`,
    99,
    (item, w) => {
      const c = shape(
        item,
        w,
        ["reference", "snapshotId", "yaml", "schemaVersion", "contentHash"],
        ["source"],
      );
      string(c.reference, `${w}.reference`, {
        min: 1,
        max: 1024,
        pattern: DIAGRAM_REFERENCE,
      });
      snapshotId(c.snapshotId, `${w}.snapshotId`);
      string(c.yaml, `${w}.yaml`, { max: 2_000_000 });
      string(c.schemaVersion, `${w}.schemaVersion`, { min: 1, max: 32 });
      hash(c.contentHash, `${w}.contentHash`);
      return {
        reference: c.reference as string,
        yaml: c.yaml as string,
        ...("source" in c
          ? { source: parseComponentSource(c.source, `${w}.source`) }
          : {}),
      };
    },
  );
  const catalog = array(
    readable(v.catalog, "catalog"),
    `${where}.catalog`,
    1000,
    (item, w) => {
      const c = shape(item, w, [
        "reference",
        "requestedReferences",
        "catalogEntry",
        "metadataHash",
        "adapterVersion",
        "iconIndexHash",
      ]);
      catalogReference(c.reference, `${w}.reference`);
      array(
        c.requestedReferences,
        `${w}.requestedReferences`,
        100,
        catalogReference,
      );
      checkSafeCatalogEntry(c.catalogEntry, `${w}.catalogEntry`);
      hash(c.metadataHash, `${w}.metadataHash`);
      if (c.adapterVersion !== "atlas-catalog-v1") fail(`${w}.adapterVersion`);
      hash(c.iconIndexHash, `${w}.iconIndexHash`);
      return {
        reference: c.reference as string,
        requestedReferences: c.requestedReferences as string[],
        catalogEntry: c.catalogEntry as CatalogRefEntry,
      };
    },
  );
  const assets = array(v.assets, `${where}.assets`, 500, (item, w) => {
    const a = shape(item, w, [
      "id",
      "contentType",
      "byteLength",
      "contentHash",
      "contentUrl",
    ]);
    return {
      id: shortUuid(a.id, `${w}.id`),
      contentType: oneOf(a.contentType, `${w}.contentType`, ASSET_TYPES),
      byteLength: integer(a.byteLength, `${w}.byteLength`, 1, 16_777_216),
      contentHash: hash(a.contentHash, `${w}.contentHash`),
      contentUrl: string(a.contentUrl, `${w}.contentUrl`, {
        min: 1,
        max: 512,
        pattern: ASSET_URL,
      }),
    };
  });
  const manifestVersion = v.manifestVersion;
  if (manifestVersion !== 1 && manifestVersion !== 2)
    fail(`${where}.manifestVersion`);
  return {
    root: parseSnapshotText(v.root, `${where}.root`),
    components,
    catalog,
    assets,
    rendererVersion: string(v.rendererVersion, `${where}.rendererVersion`, {
      min: 1,
      max: 128,
    }),
    manifestVersion,
    manifestHash: hash(v.manifestHash, `${where}.manifestHash`),
    ...(unavailable.length > 0 ? { unavailable } : {}),
  };
}

/** `SnapshotCompare`: the server's comparison of two pinned snapshots. */
export interface SnapshotCompare {
  baseSnapshotId: string | null;
  targetSnapshotId: string;
  exactYamlDiff: string;
  changes: CompareChange[];
  semanticStatus: "available" | "unavailable";
}

const CHANGE_PATH = /^\$(?:\.[A-Za-z_][A-Za-z0-9_-]*|\[[0-9]{1,6}\])*$/;

function parseSnapshotCompare(value: unknown, where: string): SnapshotCompare {
  const v = shape(value, where, [
    "baseSnapshotId",
    "targetSnapshotId",
    "exactYamlDiff",
    "changes",
    "semanticStatus",
  ]);
  return {
    baseSnapshotId: nullable(
      v.baseSnapshotId,
      `${where}.baseSnapshotId`,
      snapshotId,
    ),
    targetSnapshotId: snapshotId(
      v.targetSnapshotId,
      `${where}.targetSnapshotId`,
    ),
    exactYamlDiff: string(v.exactYamlDiff, `${where}.exactYamlDiff`, {
      max: 4_000_000,
    }),
    changes: array(v.changes, `${where}.changes`, 1000, (item, w) => {
      const c = shape(item, w, ["kind", "path", "change"]);
      return {
        kind: oneOf(c.kind, `${w}.kind`, CHANGE_KINDS),
        path: string(c.path, `${w}.path`, {
          min: 1,
          max: 512,
          pattern: CHANGE_PATH,
        }),
        change: oneOf(c.change, `${w}.change`, CHANGE_TYPES),
      };
    }),
    semanticStatus: oneOf(
      v.semanticStatus,
      `${where}.semanticStatus`,
      SEMANTIC_STATUSES,
    ),
  };
}

/** `components.schemas.Capabilities` property names (exact, in the contract's order). */
export const CAPABILITY_NAMES = [
  // DG-584: first, where the contract lists it.
  "table.rows.write",
  "session.read",
  "folder.list",
  "folder.read",
  "folder.create",
  "folder.manage",
  "resource.move",
  "document.read",
  "document.create",
  "document.write",
  "document.delete",
  "copy.create",
  "proposal.submit",
  "proposal.read",
  "proposal.decide",
  "publication.approve",
  "publication.read",
  "history.read",
  "history.restore",
  "asset.read",
  "asset.write",
  "export.create",
  "export.download",
  "event.subscribe",
  "audit.read",
  "recovery.reassign",
  "reference.read",
  "component.write",
  "catalog.write",
  "spec.evaluate",
  "mcp.connect",
  "health.public",
  "version.public",
  "document.owner.manage",
  "document.deleted.read",
  "document.restore",
] as const;
export type CapabilityName = (typeof CAPABILITY_NAMES)[number];

export interface ResourceAccess {
  role: FolderRole | null;
  capabilities: Partial<Record<CapabilityName, CapabilityValue>>;
  boundaryId: string | null;
}

function parseResourceAccess(value: unknown, where: string): ResourceAccess {
  const v = shape(value, where, ["role", "capabilities", "boundaryId"]);
  const caps = object(
    v.capabilities,
    `${where}.capabilities`,
    CAPABILITY_NAMES,
  );
  const capabilities: Partial<Record<CapabilityName, CapabilityValue>> = {};
  for (const name of CAPABILITY_NAMES)
    if (name in caps)
      capabilities[name] = parseCapability(
        caps[name],
        `${where}.capabilities.${name}`,
      );
  return {
    role: nullable(v.role, `${where}.role`, (r, w) =>
      oneOf(r, w, FOLDER_ROLES),
    ),
    capabilities,
    boundaryId: nullable(v.boundaryId, `${where}.boundaryId`, shortUuid),
  };
}

/** DG-469: one side of a stale pin, the revision pinned or the target's head. */
export interface StalePinRevision {
  revisionId: string;
  publicationId: string | null;
  createdAt: string;
}
/** DG-469: a `ws/` pin whose target moved on since the revision pinned it (`StalePin`). */
export interface StalePin {
  reference: string;
  documentId: string;
  /** DG-554 (1.70.0): `chart`, a ::chart-asset's chart. DG-539 (1.88.0): `whiteboard`. */
  kind:
    | "diagram"
    | "doc"
    | "image"
    | "project"
    | "story"
    | "product"
    | "chart"
    | "whiteboard";
  pinned: StalePinRevision;
  head: StalePinRevision & { status: "published" | "draft" };
}
const STALE_PIN_KINDS = [
  "diagram",
  "doc",
  "image",
  "project",
  "story",
  "product",
  "chart",
  // DG-539 (1.88.0): a story's whiteboard scene; DG-540: a document's ::whiteboard.
  "whiteboard",
] as const;

function parseStalePinRevision(
  value: unknown,
  where: string,
): StalePinRevision {
  const v = shape(value, where, ["revisionId", "publicationId", "createdAt"]);
  return {
    revisionId: uuid(v.revisionId, `${where}.revisionId`),
    publicationId: nullable(v.publicationId, `${where}.publicationId`, uuid),
    createdAt: dateTime(v.createdAt, `${where}.createdAt`),
  };
}

/** DG-469: a references answer's or a review's `stalePins`, at most the server's 99 pins. */
export function parseStalePins(
  value: unknown,
  where = "stalePins",
): StalePin[] {
  return array(value, where, 99, (item, w) => {
    const v = shape(item, w, [
      "reference",
      "documentId",
      "kind",
      "pinned",
      "head",
    ]);
    const documentId = uuid(v.documentId, `${w}.documentId`);
    if (v.reference !== `ws/${documentId}`) fail(`${w}.reference`);
    const head = shape(v.head, `${w}.head`, [
      "status",
      "revisionId",
      "publicationId",
      "createdAt",
    ]);
    const { status: _status, ...headRevision } = head;
    return {
      reference: v.reference as string,
      documentId,
      kind: oneOf(v.kind, `${w}.kind`, STALE_PIN_KINDS),
      pinned: parseStalePinRevision(v.pinned, `${w}.pinned`),
      head: {
        status: oneOf(head.status, `${w}.head.status`, [
          "published",
          "draft",
        ] as const),
        ...parseStalePinRevision(headRevision, `${w}.head`),
      },
    };
  });
}

/** `Review`: a proposal with its submitted and base snapshots and their comparison. */
export interface Review {
  proposal: ReviewProposal;
  submitted: RenderSnapshot;
  base: RenderSnapshot | null;
  comparison: SnapshotCompare;
  access: ResourceAccess;
  /**
   * A story's unfinished slides, one sentence each as its save stored them (owner ruling
   * 2026-11-09): the reviewer sees them before any click. Absent when there is none.
   */
  unfinished?: string[];
  /**
   * DG-469: the submitted revision's pins older than their target's head, so the approver knows
   * what readers will see. Absent when there is none.
   */
  stalePins?: StalePin[];
}

/**
 * DG-315/DG-610: what an approval would publish now. `publishedTextDigest` names the text the
 * approver is shown (`redraw.yaml`, or the merged `yaml` of a stale proposal) and goes back with
 * the approval; it is null when an approval could not succeed.
 */
export interface ProposalMerge {
  proposalId: string;
  status: "current" | "merged" | "conflicts" | "unavailable";
  basePublicationId: string | null;
  currentPublicationId: string | null;
  yaml: string | null;
  exactYamlDiff: string | null;
  conflicts: {
    path: (string | number)[];
    base: unknown;
    ours: unknown;
    theirs: unknown;
  }[];
  conflictsTruncated: boolean;
  /** Only on a proposal sent with a redraw: the text drawn with the Public design. */
  redraw?: {
    design: string;
    status: "ready" | "unavailable";
    yaml: string | null;
    exactYamlDiff: string | null;
  };
  publishedTextDigest: string | null;
}

export function parseProposalMerge(
  value: unknown,
  where = "ProposalMerge",
): ProposalMerge {
  const v = shape(
    value,
    where,
    [
      "proposalId",
      "status",
      "basePublicationId",
      "currentPublicationId",
      "yaml",
      "exactYamlDiff",
      "conflicts",
      "conflictsTruncated",
      "publishedTextDigest",
    ],
    ["redraw"],
  );
  const text = (x: unknown, w: string) =>
    nullable(x, w, (s, at) => string(s, at, { max: 2_000_000 }));
  const diff = (x: unknown, w: string) =>
    nullable(x, w, (s, at) => string(s, at, { max: 4_000_000 }));
  const redraw = (x: unknown, w: string) => {
    const r = shape(x, w, ["design", "status", "yaml", "exactYamlDiff"], []);
    return {
      design: string(r.design, `${w}.design`, { pattern: REDRAW_DESIGN }),
      status: oneOf(r.status, `${w}.status`, ["ready", "unavailable"] as const),
      yaml: text(r.yaml, `${w}.yaml`),
      exactYamlDiff: diff(r.exactYamlDiff, `${w}.exactYamlDiff`),
    };
  };
  return {
    proposalId: uuid(v.proposalId, `${where}.proposalId`),
    status: oneOf(v.status, `${where}.status`, [
      "current",
      "merged",
      "conflicts",
      "unavailable",
    ] as const),
    basePublicationId: nullable(
      v.basePublicationId,
      `${where}.basePublicationId`,
      uuid,
    ),
    currentPublicationId: nullable(
      v.currentPublicationId,
      `${where}.currentPublicationId`,
      uuid,
    ),
    yaml: text(v.yaml, `${where}.yaml`),
    exactYamlDiff: diff(v.exactYamlDiff, `${where}.exactYamlDiff`),
    conflicts: array(v.conflicts, `${where}.conflicts`, 100, (item, w) => {
      const c = shape(item, w, ["path", "base", "ours", "theirs"], []);
      return {
        path: array(c.path, `${w}.path`, 64, (step, at) =>
          typeof step === "number" && Number.isInteger(step)
            ? step
            : string(step, at, { max: 4096 }),
        ),
        base: c.base,
        ours: c.ours,
        theirs: c.theirs,
      };
    }),
    conflictsTruncated: boolean(
      v.conflictsTruncated,
      `${where}.conflictsTruncated`,
    ),
    ...(v.redraw === undefined
      ? {}
      : { redraw: redraw(v.redraw, `${where}.redraw`) }),
    publishedTextDigest: nullable(
      v.publishedTextDigest,
      `${where}.publishedTextDigest`,
      (s, w) => string(s, w, { pattern: /^[a-f0-9]{64}$/ }),
    ),
  };
}

export function parseReview(value: unknown, where = "Review"): Review {
  const v = shape(
    value,
    where,
    ["proposal", "submitted", "base", "comparison", "access"],
    ["unfinished", "stalePins"],
  );
  return {
    proposal: parseReviewProposal(v.proposal, `${where}.proposal`),
    submitted: parseRenderSnapshot(v.submitted, `${where}.submitted`),
    base: nullable(v.base, `${where}.base`, parseRenderSnapshot),
    comparison: parseSnapshotCompare(v.comparison, `${where}.comparison`),
    access: parseResourceAccess(v.access, `${where}.access`),
    ...(v.unfinished === undefined
      ? {}
      : {
          unfinished: array(v.unfinished, `${where}.unfinished`, 512, (s, w) =>
            string(s, w, { min: 1, max: 4096 }),
          ),
        }),
    ...(v.stalePins === undefined
      ? {}
      : { stalePins: parseStalePins(v.stalePins, `${where}.stalePins`) }),
  };
}

/**
 * `PublishedDocument` (`getPublishedDocument`): a document's current publication as its readers
 * see it, with the pinned render snapshot. It needs only `publication.read`, so a reader who may
 * not read the draft (`getDocument` is 404 for them) opens, previews and presents this.
 */
export interface PublishedDocument {
  document: PublishedDocumentItem;
  /** Optional (DG-588): what an owned chart or table belongs to, as `Document.parentDocumentId`. */
  parentDocumentId?: string;
  publication: Publication;
  snapshot: RenderSnapshot;
  access: ResourceAccess;
}

export function parsePublishedDocument(
  value: unknown,
  where = "PublishedDocument",
): PublishedDocument {
  const v = shape(
    value,
    where,
    ["document", "publication", "snapshot", "access"],
    ["parentDocumentId"],
  );
  const out: PublishedDocument = {
    document: parsePublishedDocumentItem(v.document, `${where}.document`),
    publication: parsePublication(v.publication, `${where}.publication`),
    snapshot: parseRenderSnapshot(v.snapshot, `${where}.snapshot`),
    access: parseResourceAccess(v.access, `${where}.access`),
  };
  if ("parentDocumentId" in v)
    out.parentDocumentId = shortUuid(
      v.parentDocumentId,
      `${where}.parentDocumentId`,
    );
  // One publication: the listing entry, the publication and the snapshot root agree.
  if (
    out.publication.documentId !== out.document.id ||
    out.publication.id !== out.document.publicationId ||
    out.publication.number !== out.document.publicationNumber
  )
    fail(`${where}.publication`);
  if (out.snapshot.root.revisionId !== out.publication.revisionId)
    fail(`${where}.snapshot.root.revisionId`);
  return out;
}

/** DG-593: `GET /charts/{id}/rows` (`readChartRows`), the `ChartRows` schema. */
export type ChartRowsResponse =
  | ({
      status: "rows";
      table: {
        columns: { key: string; label: string; type: string }[];
        views: { id: string; name: string }[];
      };
      rows: { cells: Record<string, unknown> }[];
      people: Record<string, string>;
      linkedColumns: Record<string, { type: string }>;
      personOrigins: Record<string, "none" | "person" | "derived">;
      /** Only of rows fixed with a publication or a request: the day their values are from. */
      asOf?: string;
      /** Only of a request: what of these rows is left empty, in sentences. */
      notes?: string[];
      /** Only of a request: whether the table has rows newer than these. */
      newerRows?: boolean;
      /** Only for a request's reviewer: why the approval would refuse the chart, or null. */
      cannotPublish?: string[] | null;
    } & Record<
      "hiddenColumns" | "closedLinks" | "leftOut" | "leavesForReaders",
      string[]
    >)
  | { status: "published"; documentId: string; publicationId: string }
  | {
      status: "unavailable";
      /** Only of a request: when its rows were taken. */
      asOf?: string;
      /** Only with `asOf`: why the rows of a request are closed, also to its reviewer. */
      cannotPublish?: string[];
    };

const ORIGINS = ["none", "person", "derived"] as const;

export function parseChartRows(
  value: unknown,
  where = "ChartRows",
): ChartRowsResponse {
  const status = (value as { status?: unknown } | null)?.status;
  if (status === "unavailable") {
    const v = shape(value, where, ["status"], ["asOf", "cannotPublish"]);
    if (v.asOf === undefined) {
      if (v.cannotPublish !== undefined) fail(`${where}.cannotPublish`);
      return { status };
    }
    const asOf = dateTime(v.asOf, `${where}.asOf`, 64);
    if (v.cannotPublish === undefined) return { status, asOf };
    const cannotPublish = array(
      v.cannotPublish,
      `${where}.cannotPublish`,
      1000,
      (item, at) => string(item, at),
    );
    if (!cannotPublish.length) fail(`${where}.cannotPublish`);
    return { status, asOf, cannotPublish };
  }
  if (status === "published") {
    const v = shape(value, where, ["status", "documentId", "publicationId"]);
    return {
      status,
      documentId: string(v.documentId, `${where}.documentId`, { min: 1 }),
      publicationId: string(v.publicationId, `${where}.publicationId`, {
        min: 1,
      }),
    };
  }
  if (status !== "rows") fail(`${where}.status`);
  const v = shape(
    value,
    where,
    [
      "status",
      "table",
      "rows",
      "people",
      "linkedColumns",
      "personOrigins",
      "hiddenColumns",
      "closedLinks",
      "leftOut",
      "leavesForReaders",
    ],
    ["rowsVersion", "asOf", "notes", "newerRows", "cannotPublish"],
  );
  // The schema's two forms: the live rows of a table, or a fixed copy of them.
  if ((v.rowsVersion === undefined) === (v.asOf === undefined))
    fail(`${where}.asOf`);
  if (v.asOf === undefined)
    for (const key of ["notes", "newerRows", "cannotPublish"])
      if (v[key] !== undefined) fail(`${where}.${key}`);
  const table = shape(v.table, `${where}.table`, ["columns", "views"]);
  const map = <T>(
    input: unknown,
    at: string,
    item: (value: unknown, at: string) => T,
  ): Record<string, T> => {
    if (input === null || typeof input !== "object" || Array.isArray(input))
      fail(at);
    return Object.fromEntries(
      Object.entries(input as Obj).map(([key, entry]) => [
        key,
        item(entry, `${at}.${key}`),
      ]),
    );
  };
  const keys = (name: keyof typeof v & string) =>
    array(v[name], `${where}.${name}`, 1000, (item, at) => string(item, at));
  return {
    status,
    table: {
      columns: array(
        table.columns,
        `${where}.table.columns`,
        1000,
        (item, at) => {
          const c = shape(item, at, ["key", "label", "type"]);
          return {
            key: string(c.key, `${at}.key`),
            label: string(c.label, `${at}.label`),
            type: string(c.type, `${at}.type`),
          };
        },
      ),
      views: array(table.views, `${where}.table.views`, 1000, (item, at) => {
        const view = shape(item, at, ["id", "name"]);
        return {
          id: string(view.id, `${at}.id`),
          name: string(view.name, `${at}.name`),
        };
      }),
    },
    rows: array(v.rows, `${where}.rows`, 5000, (item, at) => {
      const row = shape(item, at, ["cells"]);
      return { cells: map(row.cells, `${at}.cells`, (cell) => cell) };
    }),
    people: map(v.people, `${where}.people`, (name, at) => string(name, at)),
    linkedColumns: map(
      v.linkedColumns,
      `${where}.linkedColumns`,
      (item, at) => {
        const linked = shape(item, at, ["type"]);
        return { type: string(linked.type, `${at}.type`) };
      },
    ),
    personOrigins: map(
      v.personOrigins,
      `${where}.personOrigins`,
      (item, at) => {
        if (!ORIGINS.includes(item as (typeof ORIGINS)[number])) fail(at);
        return item as (typeof ORIGINS)[number];
      },
    ),
    hiddenColumns: keys("hiddenColumns"),
    closedLinks: keys("closedLinks"),
    leftOut: keys("leftOut"),
    leavesForReaders: keys("leavesForReaders"),
    ...(v.asOf === undefined
      ? {}
      : { asOf: dateTime(v.asOf, `${where}.asOf`, 64) }),
    ...(v.notes === undefined ? {} : { notes: keys("notes") }),
    ...(v.newerRows === undefined
      ? {}
      : { newerRows: boolean(v.newerRows, `${where}.newerRows`) }),
    ...(v.cannotPublish === undefined
      ? {}
      : {
          cannotPublish:
            v.cannotPublish === null ? null : keys("cannotPublish"),
        }),
  };
}

/** DG-593: `GET /proposals/{id}/chart-rows` (`readProposalChartRows`), the `ProposalChartRows` schema. */
export type ProposalChartRowsResponse = Exclude<
  ChartRowsResponse,
  { status: "published" }
>;

/** Rows fixed with the request, or none: never live rows or the version in Public. */
export function parseProposalChartRows(
  value: unknown,
  where = "ProposalChartRows",
): ProposalChartRowsResponse {
  const answer = parseChartRows(value, where);
  if (answer.status === "published") fail(`${where}.status`);
  if (answer.status === "rows" && answer.asOf === undefined)
    fail(`${where}.asOf`);
  return answer;
}

/** `PublicationSnapshot` (`getPublicationSnapshot`): one publication's pinned render snapshot. */
export interface PublicationSnapshot {
  publication: Publication;
  snapshot: RenderSnapshot;
  access: ResourceAccess;
}

export function parsePublicationSnapshot(
  value: unknown,
  where = "PublicationSnapshot",
): PublicationSnapshot {
  const v = shape(value, where, ["publication", "snapshot", "access"]);
  const out: PublicationSnapshot = {
    publication: parsePublication(v.publication, `${where}.publication`),
    snapshot: parseRenderSnapshot(v.snapshot, `${where}.snapshot`),
    access: parseResourceAccess(v.access, `${where}.access`),
  };
  if (out.snapshot.root.revisionId !== out.publication.revisionId)
    fail(`${where}.snapshot.root.revisionId`);
  return out;
}

/**
 * DG-506: General access as the server reads it for a folder or a document outside Public,
 * Catalog and Design: only the people listed (a restricted folder), everyone signed in to Atlas
 * (its Reader grant present), or the same as the folder above.
 */
export const GENERAL_ACCESS_VALUES = ["listed", "everyone", "parent"] as const;
export type GeneralAccessValue = (typeof GENERAL_ACCESS_VALUES)[number];

/**
 * DG-506 `InheritedGrant`: one principal who reaches a folder or document through a folder
 * above (for a document: its folder too), with the highest role met on the way. `through.name`
 * is `null` when the caller may not read that folder ("Through a folder above").
 */
export interface InheritedGrant {
  principal: PrincipalDisplay;
  role: FolderRole;
  through: { folderId: string; name: string | null };
}

/**
 * `GrantPage`: a folder's or document's own grants. DG-506 adds `inherited` and `generalAccess`,
 * both optional: a server before DG-506 sends neither, and in Public, Catalog and Design there
 * is no `generalAccess`.
 */
export interface GrantPage extends Page<Grant> {
  inherited?: InheritedGrant[];
  generalAccess?: GeneralAccessValue;
}

function parseInheritedGrant(value: unknown, where: string): InheritedGrant {
  const v = shape(value, where, ["principal", "role", "through"]);
  const through = shape(v.through, `${where}.through`, ["folderId", "name"]);
  return {
    principal: parsePrincipalDisplay(v.principal, `${where}.principal`),
    role: oneOf(v.role, `${where}.role`, FOLDER_ROLES),
    through: {
      folderId: uuid(through.folderId, `${where}.through.folderId`),
      name: nullable(through.name, `${where}.through.name`, (x, w) =>
        string(x, w, { min: 1 }),
      ),
    },
  };
}

const parseGrantItems = pageOf("GrantPage", parseGrant, 1000, 0);

export function parseGrantPage(value: unknown): GrantPage {
  const where = "GrantPage";
  const v = shape(
    value,
    where,
    ["items", "nextCursor"],
    ["inherited", "generalAccess"],
  );
  const page: GrantPage = parseGrantItems({
    items: v.items,
    nextCursor: v.nextCursor,
  });
  if (v.inherited !== undefined)
    page.inherited = array(
      v.inherited,
      `${where}.inherited`,
      1000,
      parseInheritedGrant,
    );
  if (v.generalAccess !== undefined)
    page.generalAccess = oneOf(
      v.generalAccess,
      `${where}.generalAccess`,
      GENERAL_ACCESS_VALUES,
    );
  return page;
}

/** `ShareEmailResult` (DG-133): each recipient sent or not-sent, in request order. */
export interface ShareEmailResult {
  items: { objectId: string; status: (typeof SHARE_EMAIL_STATUSES)[number] }[];
}

export const SHARE_EMAIL_STATUSES = ["sent", "not-sent"] as const;
/** At most this many people per sharing email request (`ShareEmailRequest.recipients`). */
export const SHARE_EMAIL_MAX = 30;

export function parseShareEmailResult(
  value: unknown,
  where = "ShareEmailResult",
): ShareEmailResult {
  const v = shape(value, where, ["items"]);
  const items = array(v.items, `${where}.items`, SHARE_EMAIL_MAX, (o, w) => {
    const item = shape(o, w, ["objectId", "status"]);
    return {
      objectId: uuid(item.objectId, `${w}.objectId`, 36),
      status: oneOf(item.status, `${w}.status`, SHARE_EMAIL_STATUSES),
    };
  });
  if (items.length === 0) fail(`${where}.items`);
  return { items };
}
/**
 * `PrincipalPage` (`searchPrincipals`): at most 100 `PrincipalDisplay` items and a non-empty
 * continuation cursor or null. Each item is the exact `PrincipalDisplay` (a group never maps to
 * a subject).
 */
export const parsePrincipalPage = pageOf(
  "PrincipalPage",
  parsePrincipalDisplay,
  100,
  1,
);
export const parseReviewProposalPage = pageOf(
  "ReviewProposalPage",
  parseReviewProposal,
  100,
  1,
);
/**
 * One use of a document by another (DG-143 "Used in"). `id` repeats `documentId` so a use is a
 * pager item; each source appears once. `latest` / `published` say which of its versions use it.
 */
export interface UsedInEntry {
  id: string;
  documentId: string;
  /**
   * DG-256: `product` for a product whose defaults or children pin the document; DG-554: `story`
   * for a story whose slides pin it; DG-541: `whiteboard` for a board that places it; DG-593:
   * `chart` for a chart that reads a table's rows.
   */
  kind:
    | "diagram"
    | "component"
    | "doc"
    | "product"
    | "story"
    | "whiteboard"
    | "chart";
  title: string;
  latest: boolean;
  published: boolean;
}

function parseUsedInEntry(value: unknown, where: string): UsedInEntry {
  const v = shape(value, where, [
    "documentId",
    "kind",
    "title",
    "latest",
    "published",
  ]);
  const documentId = uuid(v.documentId, `${where}.documentId`);
  return {
    id: documentId,
    documentId,
    kind: oneOf(v.kind, `${where}.kind`, [
      "diagram",
      "component",
      "doc",
      "product",
      "story",
      "whiteboard",
      "chart",
    ]),
    title: string(v.title, `${where}.title`, {
      min: 1,
      max: 512,
      pattern: PLAIN_TEXT,
    }),
    latest: boolean(v.latest, `${where}.latest`),
    published: boolean(v.published, `${where}.published`),
  };
}

/**
 * A page of uses; for a whiteboard (DG-541), and for a table read by somebody who may move it to
 * the Trash (DG-593), also how many it passed that the reader may not open.
 */
export interface UsedInPage extends Page<UsedInEntry> {
  unreadableCount?: number;
}

const parseUsedInItems = pageOf("UsedInPage", parseUsedInEntry, 100, 1);

export function parseUsedInPage(value: unknown): UsedInPage {
  const { unreadableCount, ...page } = shape(
    value,
    "UsedInPage",
    ["items", "nextCursor"],
    ["unreadableCount"],
  );
  return {
    ...parseUsedInItems(page),
    ...(unreadableCount === undefined
      ? {}
      : {
          unreadableCount: integer(
            unreadableCount,
            "UsedInPage.unreadableCount",
            0,
            Number.MAX_SAFE_INTEGER,
          ),
        }),
  };
}

/** What happened to a part that one of the owner's documents uses (DG-143 inbox). */
export const INBOX_PART_EVENTS = [
  "part-republished",
  "part-withdrawn",
  "override-source-changed",
] as const;
/** DG-210: something a person did on a comment thread of a document the reader may see. */
export const INBOX_COMMENT_EVENTS = [
  "comment-new",
  "comment-reply",
  "comment-mention",
  "comment-resolved",
  "comment-reopened",
] as const;
/** DG-210: a review request reaches a folder's owners, its decision the author. */
export const INBOX_REVIEW_EVENTS = [
  "review-requested",
  "review-decided",
] as const;
/**
 * DG-261: a published project's stage moved; it reaches the project's members. DG-262 (RS-23
 * contract §5): a person applied to contribute (to the owner and co-owners; the entry carries the
 * application, which the inbox approves or declines), the application was approved or declined
 * (to the applicant), and the project's releases document was published (to followers and
 * members). Not switchable in Settings (the server's notification settings do not list them).
 */
export const INBOX_PROJECT_EVENTS = [
  "project-stage",
  "project-application",
  "project-application-approved",
  "project-application-declined",
  "project-release",
] as const;
/**
 * DG-276: a shared document was handed to the reader (they are its owner now). Not switchable in
 * Settings, like the project events.
 */
export const INBOX_OWNERSHIP_EVENTS = ["owner-handover"] as const;
/**
 * DG-309: a release fixed feedback the reader sent. About no document and caused by no person;
 * not switchable in Settings.
 */
export const INBOX_FEEDBACK_EVENTS = ["feedback-fixed"] as const;
/**
 * DG-228 D4: the two template inbox events (`TemplateInboxEntry`): a newer version of the brand
 * template a story follows or pins, and a major version a story followed, with its migration
 * summary. Like the part events, a person cannot switch them off.
 */
export const INBOX_TEMPLATE_EVENTS = [
  "template-published",
  "template-migration",
] as const;
export const INBOX_EVENTS = [
  ...INBOX_PART_EVENTS,
  ...INBOX_TEMPLATE_EVENTS,
  ...INBOX_COMMENT_EVENTS,
  "lock-takeover-request",
  ...INBOX_REVIEW_EVENTS,
  ...INBOX_PROJECT_EVENTS,
  ...INBOX_OWNERSHIP_EVENTS,
  ...INBOX_FEEDBACK_EVENTS,
] as const;
export type InboxEvent = (typeof INBOX_EVENTS)[number];
type UnswitchedEvent =
  | (typeof INBOX_PART_EVENTS)[number]
  | (typeof INBOX_TEMPLATE_EVENTS)[number]
  | (typeof INBOX_PROJECT_EVENTS)[number]
  | (typeof INBOX_OWNERSHIP_EVENTS)[number]
  | (typeof INBOX_FEEDBACK_EVENTS)[number];
const UNSWITCHED: readonly string[] = [
  ...INBOX_PART_EVENTS,
  ...INBOX_TEMPLATE_EVENTS,
  ...INBOX_PROJECT_EVENTS,
  ...INBOX_OWNERSHIP_EVENTS,
  ...INBOX_FEEDBACK_EVENTS,
];
/** The events a person can switch off (`GET/PUT /api/v1/me/notification-settings`). */
export const NOTIFICATION_EVENTS = INBOX_EVENTS.filter(
  (event): event is Exclude<InboxEvent, UnswitchedEvent> =>
    !UNSWITCHED.includes(event),
);
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];

interface InboxEntryBase {
  id: string;
  createdAt: string;
  read: boolean;
  document: { documentId: string; title: string };
}

/** DG-143: an event on a part one of the owner's documents uses. */
export interface PartInboxEntry extends InboxEntryBase {
  event: (typeof INBOX_PART_EVENTS)[number];
  part: {
    documentId: string;
    /** DG-288: a story is the part of another story that links one of its sections. */
    kind: "diagram" | "component" | "doc" | "image" | "story";
    title: string;
    publicationId: string;
    publicationNumber: number;
  };
}

/**
 * DG-210: what a person did; `count` events of the same kind within 10 minutes collapse into one
 * entry, `updatedAt` is the last of them and `actor` the person who acted last.
 */
interface ActivityInboxEntryBase extends InboxEntryBase {
  updatedAt: string;
  actor: SubjectDisplay;
  count: number;
}
export interface CommentInboxEntry extends ActivityInboxEntryBase {
  event: (typeof INBOX_COMMENT_EVENTS)[number];
  threadId: string;
}
export interface TakeoverInboxEntry extends ActivityInboxEntryBase {
  event: "lock-takeover-request";
}
/** DG-276: `actor` made the reader the owner of `document`. */
export interface OwnerHandoverInboxEntry extends ActivityInboxEntryBase {
  event: "owner-handover";
}
export interface ReviewInboxEntry extends ActivityInboxEntryBase {
  event: (typeof INBOX_REVIEW_EVENTS)[number];
  proposalId: string;
}

/**
 * DG-261: `actor` moved the project (`document`, its project file) to `stage`, the stage of the
 * publication the move created; `count` is always 1.
 */
export interface ProjectStageInboxEntry extends ActivityInboxEntryBase {
  event: "project-stage";
  stage: ProjectStage;
}

/**
 * DG-262: `actor` applied to contribute to the project (`document`, its project file). The entry
 * carries the application, which Approve and Decline decide (`…/applications/{id}/decision`).
 */
export interface ProjectApplicationInboxEntry extends ActivityInboxEntryBase {
  event: "project-application";
  applicationId: string;
  /** The applicant's note, when the server sends it. */
  note: string | null;
}

/** DG-262: `actor` approved or declined the reader's application; a decline may say why. */
export interface ProjectDecisionInboxEntry extends ActivityInboxEntryBase {
  event: "project-application-approved" | "project-application-declined";
  applicationId: string | null;
  comment: string | null;
}

/** DG-262: `actor` published the project's releases document; `version` is its newest release. */
export interface ProjectReleaseInboxEntry extends ActivityInboxEntryBase {
  event: "project-release";
  version: string | null;
}

/**
 * DG-309: release `release.version` fixed `items`, the reader's own feedback submissions (their
 * titles as sent, oldest first). About no document and caused by no person.
 */
export interface FeedbackFixedInboxEntry {
  id: string;
  createdAt: string;
  read: boolean;
  event: "feedback-fixed";
  release: { version: string };
  items: { id: string; kind: "bug" | "feature"; title: string }[];
}

/**
 * An inbox entry about one of the reader's documents (every entry but DG-309's; a DG-228
 * template entry is about the reader's story).
 */
export type DocumentInboxEntry = Exclude<InboxEntry, FeedbackFixedInboxEntry>;

/**
 * One entry of the signed-in person's inbox (`GET /api/v1/me/inbox`, DG-143, DG-210, DG-261,
 * DG-262 and DG-309). The server checks access again whenever it lists an entry.
 */
export type InboxEntry =
  | FeedbackFixedInboxEntry
  | PartInboxEntry
  | CommentInboxEntry
  | TakeoverInboxEntry
  | OwnerHandoverInboxEntry
  | ReviewInboxEntry
  | ProjectStageInboxEntry
  | ProjectApplicationInboxEntry
  | ProjectDecisionInboxEntry
  | ProjectReleaseInboxEntry
  | TemplateInboxEntry;

function inboxNote(value: unknown, where: string): string {
  return string(value, where, { max: 2_000, pattern: PLAIN_TEXT });
}

function inboxTitle(value: unknown, where: string): string {
  return string(value, where, { min: 1, max: 512, pattern: PLAIN_TEXT });
}

/** A release name as `ATLAS_RELEASE_VERSION` allows it. */
const RELEASE_VERSION = /^[a-zA-Z0-9._+-]{1,128}$/;

function parseFeedbackFixed(
  value: unknown,
  where: string,
): FeedbackFixedInboxEntry {
  const v = shape(value, where, [
    "id",
    "event",
    "createdAt",
    "read",
    "release",
    "items",
  ]);
  const release = shape(v.release, `${where}.release`, ["version"]);
  if (!Array.isArray(v.items) || v.items.length < 1) fail(`${where}.items`);
  return {
    id: uuid(v.id, `${where}.id`),
    createdAt: dateTime(v.createdAt, `${where}.createdAt`, 64),
    read: boolean(v.read, `${where}.read`),
    event: "feedback-fixed",
    release: {
      version: string(release.version, `${where}.release.version`, {
        min: 1,
        max: 128,
        pattern: RELEASE_VERSION,
      }),
    },
    items: array(v.items, `${where}.items`, 30, (raw, at) => {
      const item = shape(raw, at, ["id", "kind", "title"]);
      return {
        id: uuid(item.id, `${at}.id`, 36),
        kind: oneOf(item.kind, `${at}.kind`, ["bug", "feature"] as const),
        title: string(item.title, `${at}.title`, {
          min: 1,
          max: 200,
          pattern: PLAIN_TEXT,
        }),
      };
    }),
  };
}

function parseInboxEntry(value: unknown, where: string): InboxEntry {
  const event = oneOf(
    object(value, where, [
      "id",
      "event",
      "createdAt",
      "updatedAt",
      "read",
      "document",
      "part",
      "actor",
      "count",
      "threadId",
      "proposalId",
      "stage",
      "applicationId",
      "note",
      "comment",
      "version",
      "release",
      "items",
      "template",
      "migration",
    ]).event,
    `${where}.event`,
    INBOX_EVENTS,
  );
  if (event === "feedback-fixed") return parseFeedbackFixed(value, where);
  if ((INBOX_TEMPLATE_EVENTS as readonly string[]).includes(event))
    return parseTemplateInboxEntry(value, where);
  const base = ["id", "event", "createdAt", "read", "document"];
  const activity = [...base, "updatedAt", "actor", "count"];
  const comment = (INBOX_COMMENT_EVENTS as readonly string[]).includes(event),
    review = (INBOX_REVIEW_EVENTS as readonly string[]).includes(event),
    project = event === "project-stage",
    applied = event === "project-application",
    decided =
      event === "project-application-approved" ||
      event === "project-application-declined",
    released = event === "project-release",
    isPart = (INBOX_PART_EVENTS as readonly string[]).includes(event);
  const v = shape(
    value,
    where,
    isPart
      ? [...base, "part"]
      : comment
        ? [...activity, "threadId"]
        : review
          ? [...activity, "proposalId"]
          : project
            ? [...activity, "stage"]
            : applied
              ? [...activity, "applicationId"]
              : activity,
    applied
      ? ["note"]
      : decided
        ? ["applicationId", "comment"]
        : released
          ? ["version"]
          : [],
  );
  const maybe = <T>(key: string, read: (x: unknown, w: string) => T) =>
    key in v ? nullable(v[key], `${where}.${key}`, read) : null;
  const document = shape(v.document, `${where}.document`, [
    "documentId",
    "title",
  ]);
  const common: InboxEntryBase = {
    id: uuid(v.id, `${where}.id`),
    createdAt: dateTime(v.createdAt, `${where}.createdAt`, 64),
    read: boolean(v.read, `${where}.read`),
    document: {
      documentId: uuid(document.documentId, `${where}.document.documentId`),
      title: inboxTitle(document.title, `${where}.document.title`),
    },
  };
  if (isPart) {
    const part = shape(v.part, `${where}.part`, [
      "documentId",
      "kind",
      "title",
      "publicationId",
      "publicationNumber",
    ]);
    return {
      ...common,
      event: event as PartInboxEntry["event"],
      part: {
        documentId: uuid(part.documentId, `${where}.part.documentId`),
        kind: oneOf(part.kind, `${where}.part.kind`, [
          "diagram",
          "component",
          "doc",
          "image",
          "story",
        ]),
        title: inboxTitle(part.title, `${where}.part.title`),
        publicationId: uuid(part.publicationId, `${where}.part.publicationId`),
        publicationNumber: integer(
          part.publicationNumber,
          `${where}.part.publicationNumber`,
          1,
          Number.MAX_SAFE_INTEGER,
        ),
      },
    };
  }
  const acted: ActivityInboxEntryBase = {
    ...common,
    updatedAt: dateTime(v.updatedAt, `${where}.updatedAt`, 64),
    actor: parseSubjectDisplay(v.actor, `${where}.actor`),
    count: integer(v.count, `${where}.count`, 1, 1000000),
  };
  if (comment)
    return {
      ...acted,
      event: event as CommentInboxEntry["event"],
      threadId: uuid(v.threadId, `${where}.threadId`, 36),
    };
  if (review)
    return {
      ...acted,
      event: event as ReviewInboxEntry["event"],
      proposalId: uuid(v.proposalId, `${where}.proposalId`, 36),
    };
  if (project)
    return {
      ...acted,
      event: "project-stage",
      stage: oneOf(v.stage, `${where}.stage`, PROJECT_STAGES),
    };
  if (applied)
    return {
      ...acted,
      event: "project-application",
      applicationId: uuid(v.applicationId, `${where}.applicationId`, 36),
      note: maybe("note", inboxNote),
    };
  if (decided)
    return {
      ...acted,
      event: event as ProjectDecisionInboxEntry["event"],
      applicationId: maybe("applicationId", (x, w) => uuid(x, w, 36)),
      comment: maybe("comment", inboxNote),
    };
  if (released)
    return {
      ...acted,
      event: "project-release",
      version: maybe("version", (x, w) =>
        string(x, w, { min: 1, max: 64, pattern: PLAIN_TEXT }),
      ),
    };
  if (event === "owner-handover") return { ...acted, event: "owner-handover" };
  return { ...acted, event: "lock-takeover-request" };
}

export const parseInboxPage = pageOf("InboxPage", parseInboxEntry, 100, 1);

/**
 * `GET /api/v1/me/inbox/unread`: the visible unread entries among the newest 100 unread, and
 * whether there were more than 100 to examine.
 */
export interface InboxUnread {
  unread: number;
  more: boolean;
}

export function parseInboxUnread(value: unknown): InboxUnread {
  const v = shape(value, "InboxUnread", ["unread", "more"]);
  return {
    unread: integer(v.unread, "InboxUnread.unread", 0, 100),
    more: boolean(v.more, "InboxUnread.more"),
  };
}

/** DG-210: whether the person hears about one document beyond the default (`.../watch`). */
export const WATCH_STATES = ["watch", "mute", "default"] as const;
export type WatchState = (typeof WATCH_STATES)[number];

export function parseDocumentWatch(value: unknown): { state: WatchState } {
  const v = shape(value, "DocumentWatch", ["state"]);
  return { state: oneOf(v.state, "DocumentWatch.state", WATCH_STATES) };
}

/** DG-150: email about changes to parts the person's documents use. */
export const CHANGE_EMAIL_MODES = ["off", "each", "daily"] as const;
export type ChangeEmailMode = (typeof CHANGE_EMAIL_MODES)[number];

export interface NotificationSettings {
  offEvents: NotificationEvent[];
  email: ChangeEmailMode;
  emailAvailable: boolean;
}

/**
 * DG-210: the event kinds the person switched off, in the server's order;
 * DG-150: their change email choice and whether the server can send it.
 */
export function parseNotificationSettings(
  value: unknown,
): NotificationSettings {
  const v = shape(value, "NotificationSettings", [
    "offEvents",
    "email",
    "emailAvailable",
  ]);
  if (
    !Array.isArray(v.offEvents) ||
    v.offEvents.length > NOTIFICATION_EVENTS.length
  )
    fail("NotificationSettings.offEvents");
  const offEvents = v.offEvents.map((event, index) =>
    oneOf(
      event,
      `NotificationSettings.offEvents[${index}]`,
      NOTIFICATION_EVENTS,
    ),
  );
  if (new Set(offEvents).size !== offEvents.length)
    fail("NotificationSettings.offEvents");
  return {
    offEvents,
    email: oneOf(v.email, "NotificationSettings.email", CHANGE_EMAIL_MODES),
    emailAvailable: boolean(
      v.emailAvailable,
      "NotificationSettings.emailAvailable",
    ),
  };
}

/** A part's state as one visit saw it (DG-143 reader marks). */
export const PART_VERSION_STATUSES = [
  "published",
  "draft",
  "withdrawn",
] as const;
export interface PartVersion {
  status: (typeof PART_VERSION_STATUSES)[number];
  revisionId: string;
  publicationId: string | null;
  /** The publication's number (1 and up), or `null` for a draft. */
  publicationNumber: number | null;
}

/**
 * A part of the visited document whose identity changed since this reader's previous visit.
 * `compare` is true only when the reader may read the part's history.
 */
export interface PartChange {
  documentId: string;
  kind: DocumentKind;
  title: string;
  from: PartVersion;
  to: PartVersion;
  compare: boolean;
}

/**
 * `POST /api/v1/documents/{id}/visit` (DG-143 reader marks): whether this is the reader's first
 * visit, and the parts changed since the previous one. A first visit changes nothing.
 */
export interface DocumentVisit {
  first: boolean;
  changes: PartChange[];
}

function parsePartVersion(value: unknown, where: string): PartVersion {
  const v = shape(value, where, [
    "status",
    "revisionId",
    "publicationId",
    "publicationNumber",
  ]);
  return {
    status: oneOf(v.status, `${where}.status`, PART_VERSION_STATUSES),
    revisionId: uuid(v.revisionId, `${where}.revisionId`),
    publicationId: nullable(v.publicationId, `${where}.publicationId`, uuid),
    publicationNumber: nullable(
      v.publicationNumber,
      `${where}.publicationNumber`,
      (n, w) => integer(n, w, 1, Number.MAX_SAFE_INTEGER),
    ),
  };
}

function parsePartChange(value: unknown, where: string): PartChange {
  const v = shape(value, where, [
    "documentId",
    "kind",
    "title",
    "from",
    "to",
    "compare",
  ]);
  return {
    documentId: uuid(v.documentId, `${where}.documentId`),
    kind: oneOf(v.kind, `${where}.kind`, DOCUMENT_KINDS),
    title: string(v.title, `${where}.title`, {
      min: 1,
      max: 512,
      pattern: PLAIN_TEXT,
    }),
    from: parsePartVersion(v.from, `${where}.from`),
    to: parsePartVersion(v.to, `${where}.to`),
    compare: boolean(v.compare, `${where}.compare`),
  };
}

/** At most this many changed parts in one answer (the references answer's own bound). */
const VISIT_CHANGES_MAX = 2000;

export function parseDocumentVisit(value: unknown): DocumentVisit {
  const v = shape(value, "DocumentVisit", ["first", "changes"]);
  const first = boolean(v.first, "DocumentVisit.first");
  const changes = array(
    v.changes,
    "DocumentVisit.changes",
    VISIT_CHANGES_MAX,
    parsePartChange,
  );
  // A first visit has nothing to compare with.
  if (first && changes.length > 0) fail("DocumentVisit.changes");
  return { first, changes };
}

/**
 * One part a document export rendered (DG-141), in the canonical pre-order of the document's
 * reference resolution: each text's embeds, then its `ws/` images (DG-145, name `image`). Ids only
 * for a part the exporter could read; a draft has no publication.
 */
export interface ExportRecordPart {
  depth: number;
  /** DG-261: `project`, a project file's card or name (`::project`). */
  name:
    | "diagram"
    | "story"
    | "element"
    | "catalog"
    | "include"
    | "image"
    | "project"
    | "product"
    | "chart-asset"
    | "whiteboard";
  status:
    | "published"
    | "draft"
    | "withdrawn"
    | "restricted"
    | "cycle"
    | "too-deep"
    | "over-budget";
  documentId: string | null;
  revisionId: string | null;
  publicationId: string | null;
}

/** `POST /api/v1/documents/{id}/export-records` (DG-141): the stored record of one export. */
export interface ExportRecord {
  id: string;
  documentId: string;
  /** `png`, `svg`, `html`: a diagram download (DG-58); `xlsx`, `csv`: a table's (DG-591). */
  format: "pdf" | "markdown" | "png" | "svg" | "html" | "xlsx" | "csv";
  audience: "internal" | "customer";
  view: "revision" | "publication";
  partsView: "live" | "pinned" | "approved";
  revisionId: string;
  publicationId: string | null;
  customer: string | null;
  createdAt: string;
  parts: ExportRecordPart[];
}

const EXPORT_PART_NAMES = [
  "diagram",
  "story",
  "element",
  "catalog",
  "include",
  "image",
  "project",
  "product",
  // DG-554 (1.70.0): a ::chart-asset part.
  "chart-asset",
  // DG-540: a ::whiteboard part.
  "whiteboard",
] as const;
const EXPORT_PART_STATUSES = [
  "published",
  "draft",
  "withdrawn",
  "restricted",
  "cycle",
  "too-deep",
  "over-budget",
] as const;
/** At most this many parts in one record (the contract's bound). */
const EXPORT_PARTS_MAX = 2000;

function parseExportRecordPart(
  value: unknown,
  where: string,
): ExportRecordPart {
  const v = shape(value, where, [
    "depth",
    "name",
    "status",
    "documentId",
    "revisionId",
    "publicationId",
  ]);
  const part: ExportRecordPart = {
    depth: integer(v.depth, `${where}.depth`, 0, 15),
    name: oneOf(v.name, `${where}.name`, EXPORT_PART_NAMES),
    status: oneOf(v.status, `${where}.status`, EXPORT_PART_STATUSES),
    documentId: nullable(v.documentId, `${where}.documentId`, uuid),
    revisionId: nullable(v.revisionId, `${where}.revisionId`, uuid),
    publicationId: nullable(v.publicationId, `${where}.publicationId`, uuid),
  };
  // DG-145: a `ws/` image is never a cycle or too deep.
  if (
    part.name === "image" &&
    (part.status === "cycle" || part.status === "too-deep")
  )
    fail(`${where}.status`);
  // Ids exactly for a readable part; a draft renders no publication.
  const readable = ["published", "draft", "withdrawn"].includes(part.status);
  if (readable !== (part.documentId !== null && part.revisionId !== null))
    fail(where);
  if ((part.publicationId !== null) !== (readable && part.status !== "draft"))
    fail(`${where}.publicationId`);
  return part;
}

export function parseExportRecord(value: unknown): ExportRecord {
  const v = shape(value, "ExportRecord", [
    "id",
    "documentId",
    "format",
    "audience",
    "view",
    "partsView",
    "revisionId",
    "publicationId",
    "customer",
    "createdAt",
    "parts",
  ]);
  const record: ExportRecord = {
    id: uuid(v.id, "ExportRecord.id"),
    documentId: uuid(v.documentId, "ExportRecord.documentId"),
    format: oneOf(v.format, "ExportRecord.format", [
      "pdf",
      "markdown",
      "png",
      "svg",
      "html",
      "xlsx",
      "csv",
    ] as const),
    audience: oneOf(v.audience, "ExportRecord.audience", [
      "internal",
      "customer",
    ] as const),
    view: oneOf(v.view, "ExportRecord.view", [
      "revision",
      "publication",
    ] as const),
    partsView: oneOf(v.partsView, "ExportRecord.partsView", [
      "live",
      "pinned",
      "approved",
    ] as const),
    revisionId: uuid(v.revisionId, "ExportRecord.revisionId"),
    publicationId: nullable(
      v.publicationId,
      "ExportRecord.publicationId",
      uuid,
    ),
    customer: nullable(v.customer, "ExportRecord.customer", (c, w) =>
      string(c, w, { min: 1, max: 256, pattern: PLAIN_TEXT }),
    ),
    createdAt: dateTime(v.createdAt, "ExportRecord.createdAt"),
    parts: array(
      v.parts,
      "ExportRecord.parts",
      EXPORT_PARTS_MAX,
      parseExportRecordPart,
    ),
  };
  // A publication record names its publication; a revision record none.
  if ((record.view === "publication") !== (record.publicationId !== null))
    fail("ExportRecord.publicationId");
  if (
    record.partsView !== "live" &&
    record.partsView !== (record.view === "publication" ? "approved" : "pinned")
  )
    fail("ExportRecord.partsView");
  return record;
}
export const parsePublicationPage = pageOf(
  "PublicPublicationPage",
  parsePublication,
  100,
  1,
);
/** `PublishedDocumentPage` (`listLibrary`): at most 100 items and a non-empty cursor or null. */
export const parsePublishedDocumentPage = pageOf(
  "PublishedDocumentPage",
  parsePublishedDocumentItem,
  100,
  1,
);

// ── DG-111 step 6: full-text search (`searchDocuments`) ─────────────────────────────────

export const SEARCH_MATCH_FIELDS = [
  "title",
  "fileName",
  "folder",
  "id",
  "ref",
  "boxTitle",
  "subtitle",
  "icon",
  "description",
] as const;

export interface SearchRange {
  start: number;
  end: number;
}

/** Why a hit matched: the field and a bounded snippet of text the caller may read. */
export interface SearchMatch {
  field: (typeof SEARCH_MATCH_FIELDS)[number];
  text: string;
  ranges: SearchRange[];
}

/** `SearchHit`: one document the server's search found for the caller. */
export interface SearchHit {
  id: string;
  title: string;
  kind: DocumentKind;
  /** Null when the caller cannot read the folder. */
  folderId: string | null;
  /** The text that matched: the head (an author) or the current publication (a reader). */
  source: "head" | "publication";
  titleMatch: boolean;
  titleRanges: SearchRange[];
  matches: SearchMatch[];
  /** Optional (DG-319): the document's tags; absent when it has none. */
  tags?: string[];
  /** DG-480 (ranked search only): how the hit matched, 0 best, 4 some words, 5 a part of a word. */
  tier?: number;
  updatedAt?: string;
  createdAt?: string;
  owner?: SubjectDisplay;
  state?: "published" | "draft" | "copy";
  /** DG-480: in stage `any`, the query words the hit does not hold. */
  missing?: string[];
  /** DG-480: at most three parts of the text that hold query words, each with its link. */
  parts?: SearchPart[];
  /** DG-480: how many more matching parts the hit holds. */
  more?: number;
}

/** DG-480 `SearchPart`: one part of a found document's text. */
export interface SearchPart {
  type: (typeof SEARCH_PART_TYPES)[number];
  id: string | null;
  label: string;
  labelRanges: SearchRange[];
  snippet?: { text: string; ranges: SearchRange[] };
  link?: string;
}

export const SEARCH_PART_TYPES = [
  "element",
  "flow",
  "step",
  "root",
  "section",
  "lead",
  "slide",
  "scene",
  "route",
  "card",
  "asset",
] as const;

export const SEARCH_STAGES = [
  "all",
  "infix",
  "corrected",
  "any",
  "none",
] as const;

function parseSearchPart(value: unknown, where: string): SearchPart {
  const v = shape(
    value,
    where,
    ["type", "id", "label", "labelRanges"],
    ["snippet", "link"],
  );
  const part: SearchPart = {
    type: oneOf(v.type, `${where}.type`, SEARCH_PART_TYPES),
    id: nullable(v.id, `${where}.id`, (id, w) =>
      string(id, w, { min: 1, max: 512 }),
    ),
    label: string(v.label, `${where}.label`, { max: 4096 }),
    labelRanges: array(v.labelRanges, `${where}.labelRanges`, 64, parseRange),
  };
  if ("snippet" in v) {
    const snippet = shape(v.snippet, `${where}.snippet`, ["text", "ranges"]);
    part.snippet = {
      text: string(snippet.text, `${where}.snippet.text`, { max: 4096 }),
      ranges: array(snippet.ranges, `${where}.snippet.ranges`, 64, parseRange),
    };
  }
  if ("link" in v)
    part.link = string(v.link, `${where}.link`, {
      min: 1,
      max: 1024,
      pattern: /^#/,
    });
  return part;
}

function parseRange(value: unknown, where: string): SearchRange {
  const v = shape(value, where, ["start", "end"]);
  return {
    start: integer(v.start, `${where}.start`, 0, 4096),
    end: integer(v.end, `${where}.end`, 0, 4096),
  };
}

function parseSearchMatch(value: unknown, where: string): SearchMatch {
  const v = shape(value, where, ["field", "text", "ranges"]);
  return {
    field: oneOf(v.field, `${where}.field`, SEARCH_MATCH_FIELDS),
    text: string(v.text, `${where}.text`, { min: 1, max: 4096 }),
    ranges: array(v.ranges, `${where}.ranges`, 64, parseRange),
  };
}

export function parseSearchHit(value: unknown, where = "SearchHit"): SearchHit {
  const v = shape(
    value,
    where,
    [
      "id",
      "title",
      "kind",
      "folderId",
      "source",
      "titleMatch",
      "titleRanges",
      "matches",
    ],
    PLANNED_OPTIONAL.SearchHit,
  );
  const hit: SearchHit = {
    id: shortUuid(v.id, `${where}.id`),
    title: string(v.title, `${where}.title`, {
      min: 1,
      max: 512,
      pattern: PLAIN_TEXT,
    }),
    kind: oneOf(v.kind, `${where}.kind`, DOCUMENT_KINDS),
    folderId: nullable(v.folderId, `${where}.folderId`, shortUuid),
    source: oneOf(v.source, `${where}.source`, [
      "head",
      "publication",
    ] as const),
    titleMatch: boolean(v.titleMatch, `${where}.titleMatch`),
    titleRanges: array(v.titleRanges, `${where}.titleRanges`, 64, parseRange),
    matches: array(v.matches, `${where}.matches`, 16, parseSearchMatch),
  };
  if ("tags" in v) hit.tags = tagList(v.tags, `${where}.tags`);
  if ("tier" in v) hit.tier = integer(v.tier, `${where}.tier`, 0, 5);
  if ("updatedAt" in v)
    hit.updatedAt = dateTime(v.updatedAt, `${where}.updatedAt`, 64);
  if ("createdAt" in v)
    hit.createdAt = dateTime(v.createdAt, `${where}.createdAt`, 64);
  if ("owner" in v) hit.owner = parseSubjectDisplay(v.owner, `${where}.owner`);
  if ("state" in v)
    hit.state = oneOf(v.state, `${where}.state`, [
      "published",
      "draft",
      "copy",
    ] as const);
  if ("missing" in v)
    hit.missing = array(v.missing, `${where}.missing`, 16, (word, w) =>
      string(word, w, { min: 1, max: 256 }),
    );
  if ("parts" in v)
    hit.parts = array(v.parts, `${where}.parts`, 3, parseSearchPart);
  if ("more" in v)
    hit.more = integer(v.more, `${where}.more`, 0, Number.MAX_SAFE_INTEGER);
  return hit;
}

/** `SearchPage` (`searchDocuments`): at most 100 hits and a non-empty cursor or null. */
export const parseSearchPage = pageOf("SearchPage", parseSearchHit, 100, 1);

/** DG-216 `CommentPerson` as a comment search hit names its author. */
export interface CommentSearchAuthor {
  id: string;
  displayName: string;
  /** The person's comment marker colour index (0..5); null until assigned. */
  markerColor: number | null;
}

/**
 * DG-216 `CommentSearchHit`: one comment thread the search found, by its newest matching entry.
 * A reader of the publication gets the publication's title and the reader copy of the anchor
 * label, never the draft's.
 */
export interface CommentSearchHit extends CommentSearchDetails {
  threadId: string;
  entryId: string;
  documentId: string;
  documentTitle: string;
  documentKind: DocumentKind;
  anchorLabel: string | null;
  status: "open" | "resolved";
  /** Null when the author's record is gone. */
  author: CommentSearchAuthor | null;
  /** At most 160 characters of the entry around the match. */
  snippet: string;
  createdAt: string;
}

function parseCommentSearchAuthor(
  value: unknown,
  where: string,
): CommentSearchAuthor {
  const v = shape(value, where, ["id", "displayName", "markerColor"]);
  return {
    id: shortUuid(v.id, `${where}.id`),
    displayName: string(v.displayName, `${where}.displayName`, {
      max: 200,
      pattern: PLAIN_TEXT,
    }),
    markerColor: nullable(v.markerColor, `${where}.markerColor`, (c, w) =>
      integer(c, w, 0, 5),
    ),
  };
}

export function parseCommentSearchHit(
  value: unknown,
  where = "CommentSearchHit",
): CommentSearchHit {
  const v = shape(
    value,
    where,
    [
      "threadId",
      "entryId",
      "documentId",
      "documentTitle",
      "documentKind",
      "anchorLabel",
      "status",
      "author",
      "snippet",
      "createdAt",
    ],
    COMMENT_SEARCH_DETAILS,
  );
  return {
    ...parseCommentSearchDetails(v, where),
    threadId: shortUuid(v.threadId, `${where}.threadId`),
    entryId: shortUuid(v.entryId, `${where}.entryId`),
    documentId: shortUuid(v.documentId, `${where}.documentId`),
    documentTitle: string(v.documentTitle, `${where}.documentTitle`, {
      max: 512,
      pattern: PLAIN_TEXT,
    }),
    documentKind: oneOf(
      v.documentKind,
      `${where}.documentKind`,
      DOCUMENT_KINDS,
    ),
    anchorLabel: nullable(v.anchorLabel, `${where}.anchorLabel`, (l, w) =>
      string(l, w, { max: 200, pattern: PLAIN_TEXT }),
    ),
    status: oneOf(v.status, `${where}.status`, ["open", "resolved"] as const),
    author: nullable(v.author, `${where}.author`, parseCommentSearchAuthor),
    snippet: string(v.snippet, `${where}.snippet`, {
      max: 160,
      pattern: PLAIN_TEXT,
    }),
    createdAt: dateTime(v.createdAt, `${where}.createdAt`, 64),
  };
}

// DG-486: a comment hit's ranked-search details. The server sends them all since API
// contract 1.65.0; each stays optional here so an older server's hit still reads.
const COMMENT_SEARCH_DETAILS = [
  "snippetRanges",
  "part",
  "updatedAt",
  "link",
  "stage",
  "corrected",
  "missing",
  "folderId",
] as const;
const COMMENT_PART_TYPES = [
  "element",
  "rect",
  "story",
  "entry",
  "text",
  "block",
  "chart",
  "embed",
  // DG-584: a table row; a whiteboard object, frame or area (no id).
  "row",
  "whiteboard",
] as const;
const COMMENT_LINK = /^#m\/doc\/[0-9a-f-]{36}&comment=[0-9a-f-]{36}$/;

/** DG-486: the part a found thread is anchored to (its anchor's kind, id and label). */
export interface CommentSearchPart {
  type: (typeof COMMENT_PART_TYPES)[number];
  id: string | null;
  label: string | null;
}

/** DG-486: what a comment hit adds for the ranked search (RS-38 contract 2). */
export interface CommentSearchDetails {
  /** The query words marked in `snippet`. */
  snippetRanges?: SearchRange[];
  part?: CommentSearchPart | null;
  /** The matching entry's last edit, else its creation. */
  updatedAt?: string;
  /** The thread's link in the app (DG-207). */
  link?: string;
  /** The ladder stage that found the comment hits. */
  stage?: Exclude<(typeof SEARCH_STAGES)[number], "none">;
  /** Stage `corrected`: the corrected words. */
  corrected?: string;
  /** Stage `any`: the query words the entry lacks. */
  missing?: string[];
  /** The document's folder; null when the caller cannot read the folder. */
  folderId?: string | null;
}

function parseCommentSearchPart(
  value: unknown,
  where: string,
): CommentSearchPart {
  const v = shape(value, where, ["type", "id", "label"]);
  return {
    type: oneOf(v.type, `${where}.type`, COMMENT_PART_TYPES),
    id: nullable(v.id, `${where}.id`, (i, w) =>
      string(i, w, { min: 1, max: 512 }),
    ),
    label: nullable(v.label, `${where}.label`, (l, w) =>
      string(l, w, { max: 200, pattern: PLAIN_TEXT }),
    ),
  };
}

function parseCommentSearchDetails(
  v: Obj,
  where: string,
): CommentSearchDetails {
  const details: CommentSearchDetails = {};
  if ("snippetRanges" in v)
    details.snippetRanges = array(
      v.snippetRanges,
      `${where}.snippetRanges`,
      64,
      (r, w) => {
        const range = parseRange(r, w);
        if (range.end > 160 || range.start > range.end) fail(w);
        return range;
      },
    );
  if ("part" in v)
    details.part = nullable(v.part, `${where}.part`, parseCommentSearchPart);
  if ("updatedAt" in v)
    details.updatedAt = dateTime(v.updatedAt, `${where}.updatedAt`, 64);
  if ("link" in v)
    details.link = string(v.link, `${where}.link`, {
      max: 128,
      pattern: COMMENT_LINK,
    });
  if ("stage" in v)
    details.stage = oneOf(v.stage, `${where}.stage`, [
      "all",
      "infix",
      "corrected",
      "any",
    ] as const);
  if ("corrected" in v)
    details.corrected = string(v.corrected, `${where}.corrected`, {
      min: 1,
      max: 4096,
    });
  if ("missing" in v)
    details.missing = array(v.missing, `${where}.missing`, 16, (m, w) =>
      string(m, w, { min: 1, max: 4096 }),
    );
  if ("folderId" in v)
    details.folderId = nullable(v.folderId, `${where}.folderId`, shortUuid);
  return details;
}

/** A `SearchPage` with its DG-216 first-page comment hits (absent on later pages). */
export interface SearchPageWithComments extends Page<SearchHit> {
  comments?: CommentSearchHit[];
  /** DG-480 (RS-38 contract 3): the stage that answered a ranked search. */
  stage?: (typeof SEARCH_STAGES)[number];
  /** DG-480: in stage `corrected`, the query as corrected. */
  corrected?: string;
  /** DG-480: a bound was reached; refine the query. */
  capped?: true;
  /** DG-480: a statement ran out of time; the answer holds what finished. */
  partial?: true;
  /** DG-480 (first page): the candidates in all and by kind. */
  counts?: { all: number; byKind: Record<string, number> };
  /** DG-480 (first page): the counts over time for both dates. */
  timeline?: {
    unit: "week" | "month" | "quarter";
    start: string;
    end: string;
    updated: number[];
    created: number[];
    /** DG-514: the same series per kind, on the same axis (a kind tab's bars). */
    byKind?: Record<string, { updated: number[]; created: number[] }>;
  };
  /** DG-480 (first page): the most frequent tags of the candidates. */
  tagCounts?: { tag: string; count: number }[];
  /** DG-480: false while the old search answers. */
  indexed?: boolean;
}

const SEARCH_PAGE_EXTRAS = [
  "comments",
  "stage",
  "corrected",
  "capped",
  "partial",
  "counts",
  "timeline",
  "tagCounts",
  "indexed",
] as const;
const COUNT = (value: unknown, where: string) =>
  integer(value, where, 0, Number.MAX_SAFE_INTEGER);
const KIND_KEY = /^[a-z][a-z0-9-]{0,63}$/;

/**
 * `SearchPage` including the optional `comments` (at most 20) and the DG-480 answer fields;
 * `parseSearchPage` refuses them.
 */
export function parseSearchResponse(value: unknown): SearchPageWithComments {
  const where = "SearchPage";
  const v = shape(value, where, ["items", "nextCursor"], SEARCH_PAGE_EXTRAS);
  const page: SearchPageWithComments = parseSearchPage({
    items: v.items,
    nextCursor: v.nextCursor,
  });
  if ("comments" in v)
    page.comments = array(
      v.comments,
      `${where}.comments`,
      20,
      parseCommentSearchHit,
    );
  if ("stage" in v)
    page.stage = oneOf(v.stage, `${where}.stage`, SEARCH_STAGES);
  if ("corrected" in v)
    page.corrected = string(v.corrected, `${where}.corrected`, {
      min: 1,
      max: 1024,
    });
  if ("capped" in v) {
    if (v.capped !== true) fail(`${where}.capped`);
    page.capped = true;
  }
  if ("partial" in v) {
    if (v.partial !== true) fail(`${where}.partial`);
    page.partial = true;
  }
  if ("counts" in v) {
    const counts = shape(v.counts, `${where}.counts`, ["all", "byKind"]);
    const byKind = counts.byKind;
    if (
      byKind === null ||
      typeof byKind !== "object" ||
      Array.isArray(byKind) ||
      Object.keys(byKind).length > 64
    )
      fail(`${where}.counts.byKind`);
    page.counts = {
      all: COUNT(counts.all, `${where}.counts.all`),
      byKind: Object.fromEntries(
        Object.entries(byKind).map(([kind, n]) => {
          if (!KIND_KEY.test(kind)) fail(`${where}.counts.byKind`);
          return [kind, COUNT(n, `${where}.counts.byKind.${kind}`)];
        }),
      ),
    };
  }
  if ("timeline" in v) {
    const t = shape(
      v.timeline,
      `${where}.timeline`,
      ["unit", "start", "end", "updated", "created"],
      ["byKind"],
    );
    page.timeline = {
      unit: oneOf(t.unit, `${where}.timeline.unit`, [
        "week",
        "month",
        "quarter",
      ] as const),
      start: dateTime(t.start, `${where}.timeline.start`, 64),
      end: dateTime(t.end, `${where}.timeline.end`, 64),
      updated: array(t.updated, `${where}.timeline.updated`, 36, COUNT),
      created: array(t.created, `${where}.timeline.created`, 36, COUNT),
    };
    if ("byKind" in t) {
      const byKind = t.byKind;
      const at = `${where}.timeline.byKind`;
      if (
        byKind === null ||
        typeof byKind !== "object" ||
        Array.isArray(byKind) ||
        Object.keys(byKind).length > 64
      )
        fail(at);
      page.timeline.byKind = Object.fromEntries(
        Object.entries(byKind).map(([kind, value]) => {
          if (!KIND_KEY.test(kind)) fail(at);
          const series = shape(value, `${at}.${kind}`, ["updated", "created"]);
          return [
            kind,
            {
              updated: array(
                series.updated,
                `${at}.${kind}.updated`,
                36,
                COUNT,
              ),
              created: array(
                series.created,
                `${at}.${kind}.created`,
                36,
                COUNT,
              ),
            },
          ];
        }),
      );
    }
  }
  if ("tagCounts" in v)
    page.tagCounts = array(v.tagCounts, `${where}.tagCounts`, 50, (x, w) => {
      const entry = shape(x, w, ["tag", "count"]);
      return {
        tag: string(entry.tag, `${w}.tag`, { min: 1, max: 160 }),
        count: COUNT(entry.count, `${w}.count`),
      };
    });
  if ("indexed" in v) page.indexed = boolean(v.indexed, `${where}.indexed`);
  return page;
}

/**
 * DG-485 (RS-38 contract 3, `SearchReference`): one item of objective `reference`, a document or
 * one of its parts to insert: the part that matched (absent for the whole document), the
 * reference, the line that inserts it (absent when the grammar cannot carry it) and how many
 * documents in the caller's scope already reference the document.
 */
export interface SearchReference {
  id: string;
  title: string;
  kind: DocumentKind;
  folderId: string | null;
  state: "published" | "draft" | "copy";
  updatedAt: string;
  createdAt: string;
  owner?: SubjectDisplay;
  part?: SearchPart;
  reference: string;
  directive?: string;
  usedIn: number;
}

export function parseSearchReference(
  value: unknown,
  where = "SearchReference",
): SearchReference {
  const v = shape(
    value,
    where,
    [
      "id",
      "title",
      "kind",
      "folderId",
      "state",
      "updatedAt",
      "createdAt",
      "reference",
      "usedIn",
    ],
    ["owner", "part", "directive"],
  );
  const item: SearchReference = {
    id: shortUuid(v.id, `${where}.id`),
    title: string(v.title, `${where}.title`, {
      min: 1,
      max: 512,
      pattern: PLAIN_TEXT,
    }),
    kind: oneOf(v.kind, `${where}.kind`, DOCUMENT_KINDS),
    folderId: nullable(v.folderId, `${where}.folderId`, shortUuid),
    state: oneOf(v.state, `${where}.state`, [
      "published",
      "draft",
      "copy",
    ] as const),
    updatedAt: dateTime(v.updatedAt, `${where}.updatedAt`, 64),
    createdAt: dateTime(v.createdAt, `${where}.createdAt`, 64),
    reference: string(v.reference, `${where}.reference`, {
      max: 64,
      pattern: /^ws\/[0-9a-f-]{36}$/,
    }),
    usedIn: COUNT(v.usedIn, `${where}.usedIn`),
  };
  if ("owner" in v) item.owner = parseSubjectDisplay(v.owner, `${where}.owner`);
  if ("part" in v) item.part = parseSearchPart(v.part, `${where}.part`);
  if ("directive" in v)
    item.directive = string(v.directive, `${where}.directive`, {
      min: 1,
      max: 4096,
    });
  return item;
}

/** DG-485: a page of objective `reference` with the answer fields the insert mode reads. */
export interface SearchReferencePage extends Page<SearchReference> {
  stage?: (typeof SEARCH_STAGES)[number];
  corrected?: string;
  capped?: true;
  partial?: true;
  indexed?: boolean;
}

/**
 * DG-485: a `SearchPage` of objective `reference` (at most 100 `SearchReference` items). The
 * first page's counts, timeline and tag counts are accepted and not kept: the insert mode has no
 * kind tabs, time chip or tag chip.
 */
export function parseSearchReferenceResponse(
  value: unknown,
): SearchReferencePage {
  const where = "SearchPage";
  const v = shape(value, where, ["items", "nextCursor"], SEARCH_PAGE_EXTRAS);
  const page: SearchReferencePage = {
    items: array(v.items, `${where}.items`, 100, parseSearchReference),
    nextCursor: nullable(v.nextCursor, `${where}.nextCursor`, (c, w) =>
      string(c, w, { min: 1, max: 4096 }),
    ),
  };
  if ("stage" in v)
    page.stage = oneOf(v.stage, `${where}.stage`, SEARCH_STAGES);
  if ("corrected" in v)
    page.corrected = string(v.corrected, `${where}.corrected`, {
      min: 1,
      max: 1024,
    });
  if ("capped" in v) {
    if (v.capped !== true) fail(`${where}.capped`);
    page.capped = true;
  }
  if ("partial" in v) {
    if (v.partial !== true) fail(`${where}.partial`);
    page.partial = true;
  }
  if ("indexed" in v) page.indexed = boolean(v.indexed, `${where}.indexed`);
  return page;
}

// The same primitives check the newer endpoint families (admin/guards.ts, api-keys/guards.ts).
// ── DG-110 step 1b: component lifecycle ─────────────────────────────────────────────────

/** `ComponentStatus`: local components/status for one hosted component document. */
export interface ComponentStatus {
  documentId: string;
  title: string;
  componentState: "draft" | "published";
  hasPublished: boolean;
  catalogRef: string | null;
  /** Null when the caller may read the current publication but not the head. */
  headRevisionId: string | null;
  publicationId: string | null;
  publishedRevisionId: string | null;
  publishedAt: string | null;
}

export function parseComponentStatus(
  value: unknown,
  where = "ComponentStatus",
): ComponentStatus {
  const v = shape(value, where, [
    "documentId",
    "title",
    "componentState",
    "hasPublished",
    "catalogRef",
    "headRevisionId",
    "publicationId",
    "publishedRevisionId",
    "publishedAt",
  ]);
  const id = (key: string) => nullable(v[key], `${where}.${key}`, shortUuid);
  return {
    documentId: shortUuid(v.documentId, `${where}.documentId`),
    title: string(v.title, `${where}.title`, { min: 1, max: 512 }),
    componentState: oneOf(v.componentState, `${where}.componentState`, [
      "draft",
      "published",
    ]),
    hasPublished: boolean(v.hasPublished, `${where}.hasPublished`),
    catalogRef: nullable(v.catalogRef, `${where}.catalogRef`, (c, w) =>
      string(c, w, { min: 1, max: 520, pattern: CATALOG_REFERENCE }),
    ),
    headRevisionId: id("headRevisionId"),
    publicationId: id("publicationId"),
    publishedRevisionId: id("publishedRevisionId"),
    publishedAt: nullable(v.publishedAt, `${where}.publishedAt`, (d, w) =>
      dateTime(d, w, 64),
    ),
  };
}

export interface ComponentSuggestion {
  name: string;
  label: string;
  score: number;
}
export interface ComponentMatch {
  status: ComponentStatus;
  suggestions: ComponentSuggestion[];
}

function parseComponentMatch(value: unknown, where: string): ComponentMatch {
  const v = shape(value, where, ["status", "suggestions"]);
  return {
    status: parseComponentStatus(v.status, `${where}.status`),
    suggestions: array(v.suggestions, `${where}.suggestions`, 5, (s, w) => {
      const x = shape(s, w, ["name", "label", "score"]);
      return {
        name: string(x.name, `${w}.name`, {
          min: 1,
          max: 520,
          pattern: CATALOG_REFERENCE,
        }),
        label: string(x.label, `${w}.label`, { max: 512 }),
        score: integer(x.score, `${w}.score`, 1, 130),
      };
    }),
  };
}

/** `ComponentMatchPage`: a page may hold fewer items than its limit while it continues. */
export const parseComponentMatchPage = pageOf(
  "ComponentMatchPage",
  parseComponentMatch,
  100,
  1,
);

export interface ComponentOccurrence {
  /** Opaque; valid only for its document's `revisionId`. */
  key: string;
  id: string;
  title: string;
  ref: string;
  blocked: string | null;
}
export interface ComponentReplacementCandidate {
  documentId: string;
  title: string;
  kind: "diagram" | "component";
  revisionId: string;
  occurrences: ComponentOccurrence[];
}
export interface ComponentReplacementReview {
  componentDocumentId: string;
  publicationId: string;
  publishedAt: string;
  source: string;
  /** The `ws/` reference a replacement writes, pinned to `publicationId`. */
  reference: string;
  documents: ComponentReplacementCandidate[];
  problems: { documentId: string; title: string; error: string }[];
  /** False while documents remain unexamined (`nextCursor` continues): never present it as complete. */
  complete: boolean;
  /** Continues the review where this page stopped; null exactly when `complete`. */
  nextCursor: string | null;
}

export function parseComponentReplacementReview(
  value: unknown,
  where = "ComponentReplacementReview",
): ComponentReplacementReview {
  const v = shape(value, where, [
    "componentDocumentId",
    "publicationId",
    "publishedAt",
    "source",
    "reference",
    "documents",
    "problems",
    "complete",
    "nextCursor",
  ]);
  const complete = boolean(v.complete, `${where}.complete`),
    nextCursor = nullable(v.nextCursor, `${where}.nextCursor`, (c, w) =>
      string(c, w, { min: 1, max: 4096 }),
    );
  if (complete !== (nextCursor === null)) fail(`${where}.complete`);
  return {
    componentDocumentId: shortUuid(
      v.componentDocumentId,
      `${where}.componentDocumentId`,
    ),
    publicationId: shortUuid(v.publicationId, `${where}.publicationId`),
    publishedAt: dateTime(v.publishedAt, `${where}.publishedAt`, 64),
    source: string(v.source, `${where}.source`, {
      min: 1,
      max: 520,
      pattern: CATALOG_REFERENCE,
    }),
    reference: string(v.reference, `${where}.reference`, {
      min: 1,
      max: 1024,
      pattern: /^ws\//,
    }),
    documents: array(v.documents, `${where}.documents`, 500, (d, w) => {
      const x = shape(d, w, [
        "documentId",
        "title",
        "kind",
        "revisionId",
        "occurrences",
      ]);
      return {
        documentId: shortUuid(x.documentId, `${w}.documentId`),
        title: string(x.title, `${w}.title`, { min: 1, max: 512 }),
        kind: oneOf(x.kind, `${w}.kind`, ["diagram", "component"]),
        revisionId: shortUuid(x.revisionId, `${w}.revisionId`),
        occurrences: array(x.occurrences, `${w}.occurrences`, 1000, (o, ow) => {
          const y = shape(o, ow, ["key", "id", "title", "ref", "blocked"]);
          return {
            key: string(y.key, `${ow}.key`, { min: 1, max: 300 }),
            id: string(y.id, `${ow}.id`, { max: 1024 }),
            title: string(y.title, `${ow}.title`, { max: 1024 }),
            ref: string(y.ref, `${ow}.ref`, {
              min: 1,
              max: 520,
              pattern: CATALOG_REFERENCE,
            }),
            blocked: nullable(y.blocked, `${ow}.blocked`, (b, bw) =>
              string(b, bw, { min: 1, max: 2000 }),
            ),
          };
        }),
      };
    }),
    problems: array(v.problems, `${where}.problems`, 500, (p, w) => {
      const x = shape(p, w, ["documentId", "title", "error"]);
      return {
        documentId: shortUuid(x.documentId, `${w}.documentId`),
        title: string(x.title, `${w}.title`, { min: 1, max: 512 }),
        error: string(x.error, `${w}.error`, { min: 1, max: 2000 }),
      };
    }),
    complete,
    nextCursor,
  };
}

export interface ComponentReplaceResult {
  written: { documentId: string; revisionId: string; count: number }[];
  failed: { documentId: string; code: string; error: string }[];
}

export function parseComponentReplaceResult(
  value: unknown,
  where = "ComponentReplaceResult",
): ComponentReplaceResult {
  const v = shape(value, where, ["written", "failed"]);
  return {
    written: array(v.written, `${where}.written`, 500, (x, w) => {
      const y = shape(x, w, ["documentId", "revisionId", "count"]);
      return {
        documentId: shortUuid(y.documentId, `${w}.documentId`),
        revisionId: shortUuid(y.revisionId, `${w}.revisionId`),
        count: integer(y.count, `${w}.count`, 1, Number.MAX_SAFE_INTEGER),
      };
    }),
    failed: array(v.failed, `${where}.failed`, 500, (x, w) => {
      const y = shape(x, w, ["documentId", "code", "error"]);
      return {
        documentId: shortUuid(y.documentId, `${w}.documentId`),
        code: string(y.code, `${w}.code`, { min: 1, max: 64 }),
        error: string(y.error, `${w}.error`, { min: 1, max: 2000 }),
      };
    }),
  };
}

// ── Template versions (DG-228 D5 seam; served by DG-228 D3, planned) ──────────────────────

/** A brand template's manifest name, as `StoryContract.template`. */
const TEMPLATE_NAME = /^[a-z][a-z0-9-]*$/;
/** A template's semantic version, as `StoryContract.version`. */
const TEMPLATE_VERSION =
  /^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
/** How one template version differs from another. */
export const TEMPLATE_STEPS = ["major", "minor", "patch"] as const;
export type TemplateStep = (typeof TEMPLATE_STEPS)[number];
/** At most this many diagnostics in all slide groups together. */
export const TEMPLATE_DIAGNOSTICS_MAX = 100;
/** At most this many stories in a template proposal review. */
export const TEMPLATE_REVIEW_STORIES_MAX = 5;

export interface TemplateDiagnosticGroup {
  /** The slide's id in the story source, or null for the story as a whole. */
  slide: string | null;
  diagnostics: Diagnostic[];
}
export interface TemplateVersionCheck {
  valid: boolean;
  diagnosticTotal: number;
  slides: TemplateDiagnosticGroup[];
}
export interface ProposalStoryContract {
  template: string;
  version: string;
  proposalId: string;
  documentId: string;
  revisionId: string;
  contract: Record<string, unknown>;
}
export interface TemplateReviewStory {
  documentId: string;
  revisionId: string;
  title: string;
  pinned: boolean;
  current: TemplateVersionCheck | null;
  proposed: TemplateVersionCheck;
}
export interface TemplateProposalReview {
  proposalId: string;
  template: string;
  currentVersion: string | null;
  proposedVersion: string;
  step: TemplateStep | null;
  chosen: boolean;
  stories: TemplateReviewStory[];
}
export interface TemplateReviewStories {
  proposalId: string;
  documentIds: string[];
}
export interface TemplateVersionRef {
  version: string;
  publicationId: string;
  publicationNumber: number;
  publishedAt: string;
}
export interface StoryTemplatePanel {
  documentId: string;
  template: string;
  templateDocument: { documentId: string; title: string };
  mode: "latest" | "pinned";
  resolved: TemplateVersionRef;
  latest: TemplateVersionRef;
  step: TemplateStep | null;
  changes: {
    version: string;
    publicationId: string;
    publishedAt: string;
    step: TemplateStep;
    summary: string;
  }[];
  migration: {
    publicationId: string;
    valid: boolean;
    diagnosticTotal: number;
  } | null;
}
export interface TemplateMigrationDetail extends TemplateVersionCheck {
  documentId: string;
  revisionId: string;
  publicationId: string;
  template: string;
  version: string;
  previousVersion: string;
  createdAt: string;
}
interface TemplateInboxBase {
  id: string;
  createdAt: string;
  read: boolean;
  /** The story. */
  document: { documentId: string; title: string };
  template: {
    /** DG-326: which kind of design this is: a story design, a theme or a document design. */
    kind: TemplateInboxKind;
    documentId: string;
    title: string;
    name: string;
    version: string;
    step: TemplateStep;
    publicationId: string;
    publicationNumber: number;
  };
}
const TEMPLATE_INBOX_KINDS = [
  "story-template",
  "theme",
  "document-design",
] as const;
export type TemplateInboxKind = (typeof TEMPLATE_INBOX_KINDS)[number];
export interface TemplatePublishedInboxEntry extends TemplateInboxBase {
  event: "template-published";
}
export interface TemplateMigrationInboxEntry extends TemplateInboxBase {
  event: "template-migration";
  migration: {
    valid: boolean;
    diagnosticTotal: number;
    slides: number;
    /** A theme's or document design's major: what it did to this document (DG-326). */
    outcome?: "follows" | "stays";
  };
}
export type TemplateInboxEntry =
  TemplatePublishedInboxEntry | TemplateMigrationInboxEntry;

const templateName = (value: unknown, where: string) =>
  string(value, where, { min: 1, max: 64, pattern: TEMPLATE_NAME });
const templateVersion = (value: unknown, where: string) =>
  string(value, where, { min: 5, max: 64, pattern: TEMPLATE_VERSION });
const diagnosticTotal = (value: unknown, where: string) =>
  integer(value, where, 0, 1_000_000);
const publicationNumber = (value: unknown, where: string) =>
  integer(value, where, 1, Number.MAX_SAFE_INTEGER);

// ── DG-326: design drafts and the impact report ─────────────────────────────────────────

export const DESIGN_RECORD_KINDS = [
  "theme",
  "story-template",
  "document-design",
] as const;
export type DesignRecordKind = (typeof DESIGN_RECORD_KINDS)[number];
/** DG-547: the kinds a design proposal is about: a design, or the theme package holding it. */
const DESIGN_PROPOSAL_KINDS = [
  ...DESIGN_RECORD_KINDS,
  "design-package",
] as const;
export type DesignProposalKind = (typeof DESIGN_PROPOSAL_KINDS)[number];
/** The stored kind of a document that follows a design; an illustration is a stored diagram. */
export const DESIGN_FOLLOWER_KINDS = [
  "story",
  "doc",
  "diagram",
  "theme",
  "story-template",
  "document-design",
] as const;
export type DesignFollowerKind = (typeof DESIGN_FOLLOWER_KINDS)[number];
export const DESIGN_IMPACT_GROUPS = [
  "designs",
  "stories",
  "documents",
  "diagrams",
  "illustrations",
] as const;
export type DesignImpactGroupName = (typeof DESIGN_IMPACT_GROUPS)[number];

const designCount = (value: unknown, where: string) =>
  integer(value, where, 0, 1_000_000);
const followerTitle = (value: unknown, where: string) =>
  string(value, where, { max: 512, pattern: PLAIN_TEXT });
const optionalVersion = (value: unknown, where: string) =>
  nullable(value, where, templateVersion);

/**
 * `DesignDraft`: the private draft `POST /api/v1/design-drafts` made. DG-327: a new theme's has
 * no lineage, no base and no versions.
 */
export interface DesignDraft extends Omit<ManagedCopy, "lineage"> {
  lineage: Lineage | null;
  kind: DesignProposalKind;
  /** The design's current publication, which a proposal of this draft is measured against. */
  basePublicationId: string | null;
  /** The version it started from. */
  sourceVersion: string | null;
  /** The design's current version; a proposal has to go past it. */
  currentVersion: string | null;
  /** DG-547: of a draft of a design in a theme package, the package draft it is proposed with. */
  packageDraftId: string | null;
  /**
   * DG-629: of a copied design's or package's draft, the publication it was copied from (the first
   * one when that was itself a copy). Absent for every other draft.
   */
  copiedFromPublicationId?: string;
}

export function parseDesignDraft(
  value: unknown,
  where = "DesignDraft",
): DesignDraft {
  const v = shape(
    value,
    where,
    [
      "id",
      "documentId",
      "authorId",
      "lineage",
      "kind",
      "basePublicationId",
      "sourceVersion",
      "currentVersion",
      "packageDraftId",
    ],
    ["copiedFromPublicationId"],
  );
  return {
    id: uuid(v.id, `${where}.id`),
    documentId: uuid(v.documentId, `${where}.documentId`),
    authorId: uuid(v.authorId, `${where}.authorId`),
    lineage: nullable(v.lineage, `${where}.lineage`, parseLineage),
    kind: oneOf(v.kind, `${where}.kind`, DESIGN_PROPOSAL_KINDS),
    basePublicationId: nullable(
      v.basePublicationId,
      `${where}.basePublicationId`,
      (value, at) => uuid(value, at, 36),
    ),
    sourceVersion: optionalVersion(v.sourceVersion, `${where}.sourceVersion`),
    currentVersion: optionalVersion(
      v.currentVersion,
      `${where}.currentVersion`,
    ),
    packageDraftId: nullable(
      v.packageDraftId,
      `${where}.packageDraftId`,
      (value, at) => uuid(value, at, 36),
    ),
    ...("copiedFromPublicationId" in v
      ? {
          copiedFromPublicationId: uuid(
            v.copiedFromPublicationId,
            `${where}.copiedFromPublicationId`,
            36,
          ),
        }
      : {}),
  };
}

/** DG-609 `DesignCheck`: one "check this" mark of an imported design system. */
export interface DesignCheck {
  part: string;
  key: string;
  from: string;
}

/** DG-609 `DesignImportReport`: what an import brought in and what it left out. */
export interface DesignImportReport {
  brought: {
    colours: number;
    type: number;
    scale: number;
    logos: number;
    artwork: number;
    rules: number;
    description: boolean;
    /** DG-652: the slide layouts filled; absent when an older server answered. */
    layouts?: number;
  };
  notImported: { part: string; key: string; reason: string }[];
  notImportedOmitted: number;
  problems: { line: number | null; message: string }[];
  checks: number;
}

/** DG-609 `DesignSystemImport`: the started system and the import's report. */
export interface DesignSystemImport {
  system: DesignDraft;
  report: DesignImportReport;
}

/** DG-609 `DesignChecksConfirmation`: the confirm's revision and the marks left open. */
export interface DesignChecksConfirmation {
  documentId: string;
  revisionId: string;
  confirmed: DesignCheck[];
  open: DesignCheck[];
}

function parseDesignCheck(value: unknown, where: string): DesignCheck {
  const v = shape(value, where, ["part", "key", "from"]);
  return {
    part: string(v.part, `${where}.part`, { min: 1, max: 16 }),
    key: string(v.key, `${where}.key`, { min: 1, max: 200 }),
    from: string(v.from, `${where}.from`, { min: 1, max: 200 }),
  };
}

export function parseDesignSystemImport(
  value: unknown,
  where = "DesignSystemImport",
): DesignSystemImport {
  const v = shape(value, where, ["system", "report"]);
  const r = shape(v.report, `${where}.report`, [
    "brought",
    "notImported",
    "notImportedOmitted",
    "problems",
    "checks",
  ]);
  const b = shape(
    r.brought,
    `${where}.report.brought`,
    ["colours", "type", "scale", "logos", "artwork", "rules", "description"],
    ["layouts"],
  );
  const n = (key: string) =>
    integer(b[key], `${where}.report.brought.${key}`, 0, 1_000_000);
  return {
    system: parseDesignDraft(v.system, `${where}.system`),
    report: {
      brought: {
        colours: n("colours"),
        type: n("type"),
        scale: n("scale"),
        logos: n("logos"),
        artwork: n("artwork"),
        rules: n("rules"),
        description: boolean(
          b.description,
          `${where}.report.brought.description`,
        ),
        ...("layouts" in b ? { layouts: n("layouts") } : {}),
      },
      notImported: array(
        r.notImported,
        `${where}.report.notImported`,
        1000,
        (item, at) => {
          const i = shape(item, at, ["part", "key", "reason"]);
          return {
            part: string(i.part, `${at}.part`, { max: 16 }),
            key: string(i.key, `${at}.key`, { max: 4096 }),
            reason: string(i.reason, `${at}.reason`, { max: 4096 }),
          };
        },
      ),
      notImportedOmitted: integer(
        r.notImportedOmitted,
        `${where}.report.notImportedOmitted`,
        0,
        1_000_000,
      ),
      problems: array(
        r.problems,
        `${where}.report.problems`,
        100,
        (item, at) => {
          const i = shape(item, at, ["line", "message"]);
          return {
            line: nullable(i.line, `${at}.line`, (line, w) =>
              integer(line, w, 0, 100_000_000),
            ),
            message: string(i.message, `${at}.message`, { max: 4096 }),
          };
        },
      ),
      checks: integer(r.checks, `${where}.report.checks`, 0, 500),
    },
  };
}

export function parseDesignChecksConfirmation(
  value: unknown,
  where = "DesignChecksConfirmation",
): DesignChecksConfirmation {
  const v = shape(value, where, [
    "documentId",
    "revisionId",
    "confirmed",
    "open",
  ]);
  return {
    documentId: uuid(v.documentId, `${where}.documentId`, 36),
    revisionId: uuid(v.revisionId, `${where}.revisionId`, 36),
    confirmed: array(v.confirmed, `${where}.confirmed`, 500, parseDesignCheck),
    open: array(v.open, `${where}.open`, 500, parseDesignCheck),
  };
}

/** DG-547 `DesignPackageBumpMember`: one design a theme package draft changes, adds or removes. */
export interface DesignPackageBumpMember {
  documentId: string;
  /** The person's draft of a changed or brand-new design; null for an added or removed one. */
  draftId: string | null;
  kind: DesignRecordKind;
  name: string;
  change: "changed" | "added" | "removed";
  currentVersion: string | null;
  proposedVersion: string | null;
  reasons: string[];
}
/**
 * DG-547 `DesignPackageBump`: what submitting the package draft as saved would publish. DG-548: a
 * package that was never published has no id, publication or version, and every design is a member.
 */
export interface DesignPackageBump {
  packageId: string | null;
  packageDraftId: string;
  packageDraftRevisionId: string;
  expectedPublicationId: string | null;
  /** Whether the saved draft can be submitted; `problems` says why not. */
  ok: boolean;
  /** Null while the saved text names none. */
  name: string | null;
  currentVersion: string | null;
  proposedVersion: string | null;
  required: TemplateStep | null;
  /** The smallest package version that passes: offered, never set for the author. */
  suggestedVersion: string | null;
  problems: string[];
  /** Only the designs that differ from the current package version. */
  members: DesignPackageBumpMember[];
}
/** DG-547 `DesignDraftPackage`: the theme package of a design draft. */
export interface DesignDraftPackage {
  documentId: string;
  /** Null outside a theme package, and for a package that was never published (DG-548). */
  packageId: string | null;
  /** Null when the draft is in no package draft. */
  bump: DesignPackageBump | null;
}

function parsePackageBump(value: unknown, where: string): DesignPackageBump {
  const v = shape(value, where, [
    "packageId",
    "packageDraftId",
    "packageDraftRevisionId",
    "expectedPublicationId",
    "ok",
    "name",
    "currentVersion",
    "proposedVersion",
    "required",
    "suggestedVersion",
    "problems",
    "members",
  ]);
  const sentences = (list: unknown, at: string) =>
    array(list, at, 20, (item, w) => string(item, w, { max: 4096 }));
  return {
    packageId: nullable(v.packageId, `${where}.packageId`, (x, w) =>
      uuid(x, w, 36),
    ),
    packageDraftId: uuid(v.packageDraftId, `${where}.packageDraftId`, 36),
    packageDraftRevisionId: uuid(
      v.packageDraftRevisionId,
      `${where}.packageDraftRevisionId`,
      36,
    ),
    expectedPublicationId: nullable(
      v.expectedPublicationId,
      `${where}.expectedPublicationId`,
      (x, w) => uuid(x, w, 36),
    ),
    ok: boolean(v.ok, `${where}.ok`),
    name: nullable(v.name, `${where}.name`, templateName),
    currentVersion: optionalVersion(
      v.currentVersion,
      `${where}.currentVersion`,
    ),
    proposedVersion: optionalVersion(
      v.proposedVersion,
      `${where}.proposedVersion`,
    ),
    required: nullable(v.required, `${where}.required`, (x, w) =>
      oneOf(x, w, TEMPLATE_STEPS),
    ),
    suggestedVersion: optionalVersion(
      v.suggestedVersion,
      `${where}.suggestedVersion`,
    ),
    problems: sentences(v.problems, `${where}.problems`),
    members: array(v.members, `${where}.members`, 200, (item, w) => {
      const m = shape(item, w, [
        "documentId",
        "draftId",
        "kind",
        "name",
        "change",
        "currentVersion",
        "proposedVersion",
        "reasons",
      ]);
      return {
        documentId: uuid(m.documentId, `${w}.documentId`, 36),
        draftId: nullable(m.draftId, `${w}.draftId`, (x, at) =>
          uuid(x, at, 36),
        ),
        kind: oneOf(m.kind, `${w}.kind`, DESIGN_RECORD_KINDS),
        name: templateName(m.name, `${w}.name`),
        change: oneOf(m.change, `${w}.change`, [
          "changed",
          "added",
          "removed",
        ] as const),
        currentVersion: optionalVersion(
          m.currentVersion,
          `${w}.currentVersion`,
        ),
        proposedVersion: optionalVersion(
          m.proposedVersion,
          `${w}.proposedVersion`,
        ),
        reasons: sentences(m.reasons, `${w}.reasons`),
      };
    }),
  };
}

export function parseDesignDraftPackage(
  value: unknown,
  where = "DesignDraftPackage",
): DesignDraftPackage {
  const v = shape(value, where, ["documentId", "packageId", "bump"]);
  return {
    documentId: uuid(v.documentId, `${where}.documentId`, 36),
    packageId: nullable(v.packageId, `${where}.packageId`, (x, w) =>
      uuid(x, w, 36),
    ),
    bump: nullable(v.bump, `${where}.bump`, parsePackageBump),
  };
}

/**
 * DG-608: what publishing a design draft would move, counted as its proposal's impact report
 * counts. `published` false: nobody published the design or package yet (every count 0). `valid`
 * false: the saved text is no valid design (every count 0).
 */
export interface DesignDraftImpact {
  documentId: string;
  published: boolean;
  valid: boolean;
  follows: number;
  stays: number;
  pinned: number;
  complete: boolean;
}

export function parseDesignDraftImpact(
  value: unknown,
  where = "DesignDraftImpact",
): DesignDraftImpact {
  const v = shape(value, where, [
    "documentId",
    "published",
    "valid",
    "follows",
    "stays",
    "pinned",
    "complete",
  ]);
  return {
    documentId: uuid(v.documentId, `${where}.documentId`, 36),
    published: boolean(v.published, `${where}.published`),
    valid: boolean(v.valid, `${where}.valid`),
    follows: count(v.follows, `${where}.follows`),
    stays: count(v.stays, `${where}.stays`),
    pinned: count(v.pinned, `${where}.pinned`),
    complete: boolean(v.complete, `${where}.complete`),
  };
}

export interface DesignImpactSide {
  version: string | null;
  /** The id of its look in `DesignImpact.looks`. */
  look: string | null;
}
export interface DesignImpactSample {
  kind: DesignFollowerKind;
  documentId: string;
  title: string;
  publicationId: string | null;
  revisionId: string;
  outcome: "follows" | "stays";
  current: DesignImpactSide;
  proposed: DesignImpactSide;
}
/**
 * One kind of follower. The counts are of the whole tenant, private documents included; `complete`
 * false means the scan stopped at its cap, so they are of the newest only. `samples` are what the
 * caller may read and no one else.
 */
export interface DesignImpactGroup {
  count: number;
  stays: number;
  pinned: number;
  complete: boolean;
  samples: DesignImpactSample[];
}
export interface DesignImpactLook {
  id: string;
  attributes: Record<string, string>;
  light: { style: string };
  dark: { style: string };
}
export interface DesignContrastDrop {
  scheme: "light" | "dark";
  role: string;
  on: string;
  kind: "text" | "large" | "graphic";
  threshold: number;
  currentRatio: number | null;
  proposedRatio: number;
}
export interface DesignStayingItem {
  kind: DesignFollowerKind;
  documentId: string;
  title: string;
  version: string;
}
/** `DesignImpactMember`: what one design's new version does to the documents that follow it. */
export interface DesignImpactMember {
  kind: DesignRecordKind;
  name: string;
  /** DG-326: the design document's current title; null only when the document is gone. */
  title: string | null;
  currentVersion: string | null;
  proposedVersion: string;
  step: TemplateStep | null;
  followers: Partial<Record<DesignImpactGroupName, DesignImpactGroup>>;
  staysOnOldMajor: {
    total: number;
    complete: boolean;
    items: DesignStayingItem[];
  };
  /** A document or story design's manifest under both versions; null for a theme. */
  manifests: {
    current: Record<string, unknown> | null;
    proposed: Record<string, unknown>;
  } | null;
}
/**
 * `DesignImpact`: what a proposal to a design would change, for this person. DG-547: of a theme
 * package, every document counted once, with one entry in `members` per changed design.
 */
export interface DesignImpact extends Omit<
  DesignImpactMember,
  "kind" | "title"
> {
  proposalId: string;
  kind: DesignProposalKind;
  /** A display hint only; the server decides the approval again. */
  viewer: { author: boolean; reviewer: boolean; mayApprove: boolean };
  looks: DesignImpactLook[];
  contrastDrops: DesignContrastDrop[];
  /** What the version rules ask of a theme package; null for any other design. */
  package: { required: TemplateStep | null; reasons: string[] } | null;
  members: DesignImpactMember[];
}

function parseImpactSide(value: unknown, where: string): DesignImpactSide {
  const v = shape(value, where, ["version", "look"]);
  return {
    version: optionalVersion(v.version, `${where}.version`),
    look: nullable(v.look, `${where}.look`, (look, w) =>
      string(look, w, { min: 16, max: 16 }),
    ),
  };
}

function parseImpactSample(value: unknown, where: string): DesignImpactSample {
  const v = shape(value, where, [
    "kind",
    "documentId",
    "title",
    "publicationId",
    "revisionId",
    "outcome",
    "current",
    "proposed",
  ]);
  return {
    kind: oneOf(v.kind, `${where}.kind`, DESIGN_FOLLOWER_KINDS),
    documentId: uuid(v.documentId, `${where}.documentId`, 36),
    title: followerTitle(v.title, `${where}.title`),
    publicationId: nullable(
      v.publicationId,
      `${where}.publicationId`,
      (id, w) => uuid(id, w, 36),
    ),
    revisionId: uuid(v.revisionId, `${where}.revisionId`, 36),
    outcome: oneOf(v.outcome, `${where}.outcome`, [
      "follows",
      "stays",
    ] as const),
    current: parseImpactSide(v.current, `${where}.current`),
    proposed: parseImpactSide(v.proposed, `${where}.proposed`),
  };
}

function parseImpactGroup(value: unknown, where: string): DesignImpactGroup {
  const v = shape(value, where, [
    "count",
    "stays",
    "pinned",
    "complete",
    "samples",
  ]);
  return {
    count: designCount(v.count, `${where}.count`),
    stays: designCount(v.stays, `${where}.stays`),
    pinned: designCount(v.pinned, `${where}.pinned`),
    complete: boolean(v.complete, `${where}.complete`),
    samples: array(v.samples, `${where}.samples`, 5, parseImpactSample),
  };
}

const manifestRecord = (value: unknown, where: string) =>
  object(value, where, Object.keys(value ?? {}));

/** The fields a report's top level and each of its `members` share. */
function parseImpactReach(
  v: Record<string, unknown>,
  where: string,
): Omit<DesignImpactMember, "kind" | "title"> {
  const followers = shape(
    v.followers,
    `${where}.followers`,
    [],
    DESIGN_IMPACT_GROUPS,
  );
  const groups: DesignImpact["followers"] = {};
  for (const name of DESIGN_IMPACT_GROUPS)
    if (followers[name] !== undefined)
      groups[name] = parseImpactGroup(
        followers[name],
        `${where}.followers.${name}`,
      );
  const staying = shape(v.staysOnOldMajor, `${where}.staysOnOldMajor`, [
    "total",
    "complete",
    "items",
  ]);
  let manifests: DesignImpact["manifests"] = null;
  if (v.manifests !== null) {
    const m = shape(v.manifests, `${where}.manifests`, ["current", "proposed"]);
    manifests = {
      current: nullable(
        m.current,
        `${where}.manifests.current`,
        manifestRecord,
      ),
      proposed: manifestRecord(m.proposed, `${where}.manifests.proposed`),
    };
  }
  return {
    name: templateName(v.name, `${where}.name`),
    currentVersion: optionalVersion(
      v.currentVersion,
      `${where}.currentVersion`,
    ),
    proposedVersion: templateVersion(
      v.proposedVersion,
      `${where}.proposedVersion`,
    ),
    step: nullable(v.step, `${where}.step`, (step, w) =>
      oneOf(step, w, TEMPLATE_STEPS),
    ),
    followers: groups,
    staysOnOldMajor: {
      total: designCount(staying.total, `${where}.staysOnOldMajor.total`),
      complete: boolean(staying.complete, `${where}.staysOnOldMajor.complete`),
      items: array(
        staying.items,
        `${where}.staysOnOldMajor.items`,
        100,
        (item, w) => {
          const row = shape(item, w, [
            "kind",
            "documentId",
            "title",
            "version",
          ]);
          return {
            kind: oneOf(row.kind, `${w}.kind`, DESIGN_FOLLOWER_KINDS),
            documentId: uuid(row.documentId, `${w}.documentId`, 36),
            title: followerTitle(row.title, `${w}.title`),
            version: templateVersion(row.version, `${w}.version`),
          };
        },
      ),
    },
    manifests,
  };
}

const IMPACT_REACH = [
  "kind",
  "name",
  "currentVersion",
  "proposedVersion",
  "step",
  "followers",
  "staysOnOldMajor",
  "manifests",
] as const;

export function parseDesignImpact(
  value: unknown,
  where = "DesignImpact",
): DesignImpact {
  const v = shape(value, where, [
    ...IMPACT_REACH,
    "proposalId",
    "viewer",
    "looks",
    "contrastDrops",
    "package",
    "members",
  ]);
  const viewer = shape(v.viewer, `${where}.viewer`, [
    "author",
    "reviewer",
    "mayApprove",
  ]);
  return {
    ...parseImpactReach(v, where),
    proposalId: uuid(v.proposalId, `${where}.proposalId`, 36),
    kind: oneOf(v.kind, `${where}.kind`, DESIGN_PROPOSAL_KINDS),
    viewer: {
      author: boolean(viewer.author, `${where}.viewer.author`),
      reviewer: boolean(viewer.reviewer, `${where}.viewer.reviewer`),
      mayApprove: boolean(viewer.mayApprove, `${where}.viewer.mayApprove`),
    },
    looks: array(v.looks, `${where}.looks`, 200, (item, w) => {
      const look = shape(item, w, ["id", "attributes", "light", "dark"]);
      const attributes = manifestRecord(look.attributes, `${w}.attributes`);
      const scheme = (name: "light" | "dark") => {
        const side = shape(look[name], `${w}.${name}`, ["style"]);
        return { style: string(side.style, `${w}.${name}.style`) };
      };
      return {
        id: string(look.id, `${w}.id`, { min: 16, max: 16 }),
        attributes: Object.fromEntries(
          Object.entries(attributes).map(([key, text]) => [
            key,
            string(text, `${w}.attributes.${key}`, { max: 128 }),
          ]),
        ),
        light: scheme("light"),
        dark: scheme("dark"),
      };
    }),
    contrastDrops: array(
      v.contrastDrops,
      `${where}.contrastDrops`,
      200,
      (item, w) => {
        const drop = shape(item, w, [
          "scheme",
          "role",
          "on",
          "kind",
          "threshold",
          "currentRatio",
          "proposedRatio",
        ]);
        return {
          scheme: oneOf(drop.scheme, `${w}.scheme`, ["light", "dark"] as const),
          role: string(drop.role, `${w}.role`, { max: 128 }),
          on: string(drop.on, `${w}.on`, { max: 128 }),
          kind: oneOf(drop.kind, `${w}.kind`, [
            "text",
            "large",
            "graphic",
          ] as const),
          threshold: ratio(drop.threshold, `${w}.threshold`),
          currentRatio: nullable(drop.currentRatio, `${w}.currentRatio`, ratio),
          proposedRatio: ratio(drop.proposedRatio, `${w}.proposedRatio`),
        };
      },
    ),
    package: nullable(v.package, `${where}.package`, (item, w) => {
      const check = shape(item, w, ["required", "reasons"]);
      return {
        required: nullable(check.required, `${w}.required`, (step, at) =>
          oneOf(step, at, TEMPLATE_STEPS),
        ),
        reasons: array(check.reasons, `${w}.reasons`, 100, (reason, at) =>
          string(reason, at, { min: 1, max: 2000 }),
        ),
      };
    }),
    members: array(v.members, `${where}.members`, 200, (item, w) => {
      const member = shape(item, w, [...IMPACT_REACH, "title"]);
      return {
        ...parseImpactReach(member, w),
        kind: oneOf(member.kind, `${w}.kind`, DESIGN_RECORD_KINDS),
        title: nullable(member.title, `${w}.title`, (x, at) =>
          string(x, at, { min: 1, max: 512, pattern: PLAIN_TEXT }),
        ),
      };
    }),
  };
}

function ratio(value: unknown, where: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) fail(where);
  return value;
}

/** DG-552: what a proposal does with one design of its package. */
export const DESIGN_PREVIEW_CHANGES = [
  "added",
  "changed",
  "unchanged",
] as const;

/** `DesignPreviewSample`: a stored document the proposed design is drawn on. */
export interface DesignPreviewSample {
  kind: DesignFollowerKind;
  documentId: string;
  title: string;
  publicationId: string | null;
  revisionId: string;
  /** Whether it takes the proposed version when it is published. */
  follows: boolean;
}

/** `DesignPreviewDesign`: one design as it would be once published. */
export interface DesignPreviewDesign {
  kind: DesignRecordKind;
  name: string;
  documentId: string;
  change: (typeof DESIGN_PREVIEW_CHANGES)[number];
  version: string;
  previousVersion: string | null;
  manifest: Record<string, unknown>;
  /** The id of its effective theme in `DesignPreview.themes`. */
  theme: string;
  /** A story design's compiler contract; null for the other kinds. */
  contract: Record<string, unknown> | null;
  samples: DesignPreviewSample[];
}

/** DG-552 `DesignPreview`: the designs of an open proposal before the decision, the theme first. */
export interface DesignPreview {
  proposalId: string;
  package: {
    name: string;
    version: string;
    previousVersion: string | null;
    step: (typeof TEMPLATE_STEPS)[number] | null;
  } | null;
  designs: DesignPreviewDesign[];
  themes: { id: string; theme: EffectiveTheme }[];
  /** How many designs a very large package left out. */
  omitted: number;
  /** The documents its owner chose to try it out on, in order. */
  chosenSamples: DesignSample[];
}

/** `DesignSample`: one chosen document; nothing but the id of one the caller may not read. */
export type DesignSample =
  | {
      documentId: string;
      kind: (typeof DESIGN_SAMPLE_KINDS)[number];
      title: string;
      readable: true;
    }
  | { documentId: string; readable: false };
export const DESIGN_SAMPLE_KINDS = ["story", "doc", "diagram"] as const;
/** How many documents a design's owner may choose. */
export const MAX_DESIGN_SAMPLES = 12;

const designSamples = (value: unknown, where: string): DesignSample[] =>
  array(value, where, MAX_DESIGN_SAMPLES, (item, w) => {
    const { readable } = manifestRecord(item, w);
    if (readable === false) {
      const row = shape(item, w, ["documentId", "readable"]);
      return {
        documentId: uuid(row.documentId, `${w}.documentId`, 36),
        readable,
      };
    }
    if (readable !== true) fail(`${w}.readable`);
    const row = shape(item, w, ["documentId", "kind", "title", "readable"]);
    return {
      documentId: uuid(row.documentId, `${w}.documentId`, 36),
      kind: oneOf(row.kind, `${w}.kind`, DESIGN_SAMPLE_KINDS),
      title: followerTitle(row.title, `${w}.title`),
      readable: true,
    };
  });

/** DG-552 `DesignVersionAdvice`: the version a saved draft needs, as submitting it would find it. */
export interface DesignVersionAdvice {
  ok: boolean;
  currentVersion: string | null;
  proposedVersion: string | null;
  required: (typeof TEMPLATE_STEPS)[number] | null;
  suggestedVersion: string | null;
  problems: string[];
}

/** DG-552 `DesignDraftPreview`: what a design draft looks like before anybody proposes it. */
export interface DesignDraftPreview extends Omit<DesignPreview, "proposalId"> {
  documentId: string;
  advice: DesignVersionAdvice;
  /** Whether the caller may change `chosenSamples`. */
  maySetSamples: boolean;
}

export function parseDesignDraftPreview(
  value: unknown,
  where = "DesignDraftPreview",
): DesignDraftPreview {
  const v = shape(value, where, [
    "documentId",
    "advice",
    "maySetSamples",
    ...DRAWN_DESIGN_FIELDS,
  ]);
  const advice = shape(v.advice, `${where}.advice`, [
    "ok",
    "currentVersion",
    "proposedVersion",
    "required",
    "suggestedVersion",
    "problems",
  ]);
  const version = (field: string) =>
    optionalVersion(advice[field], `${where}.advice.${field}`);
  return {
    documentId: uuid(v.documentId, `${where}.documentId`, 36),
    advice: {
      ok: boolean(advice.ok, `${where}.advice.ok`),
      currentVersion: version("currentVersion"),
      proposedVersion: version("proposedVersion"),
      required: nullable(
        advice.required,
        `${where}.advice.required`,
        (step, at) => oneOf(step, at, TEMPLATE_STEPS),
      ),
      suggestedVersion: version("suggestedVersion"),
      problems: array(advice.problems, `${where}.advice.problems`, 20, (p, w) =>
        string(p, w, { min: 1, max: 4096 }),
      ),
    },
    maySetSamples: boolean(v.maySetSamples, `${where}.maySetSamples`),
    ...drawnDesigns(v, where),
  };
}

/** DG-552 `DesignSamples`: the chosen documents as a save left them. */
export function parseDesignSamples(
  value: unknown,
  where = "DesignSamples",
): { documentId: string; chosenSamples: DesignSample[] } {
  const v = shape(value, where, ["documentId", "chosenSamples"]);
  return {
    documentId: uuid(v.documentId, `${where}.documentId`, 36),
    chosenSamples: designSamples(v.chosenSamples, `${where}.chosenSamples`),
  };
}

export function parseDesignPreview(
  value: unknown,
  where = "DesignPreview",
): DesignPreview {
  const v = shape(value, where, ["proposalId", ...DRAWN_DESIGN_FIELDS]);
  return {
    proposalId: uuid(v.proposalId, `${where}.proposalId`, 36),
    ...drawnDesigns(v, where),
  };
}

/** The fields the preview of a proposal and of a draft share. */
const DRAWN_DESIGN_FIELDS = [
  "package",
  "designs",
  "themes",
  "omitted",
  "chosenSamples",
] as const;

function drawnDesigns(
  v: Record<string, unknown>,
  where: string,
): Omit<DesignPreview, "proposalId"> {
  const themes = array(v.themes, `${where}.themes`, 60, (item, w) => {
    const row = shape(item, w, ["id", "theme"]);
    return {
      id: string(row.id, `${w}.id`, { min: 16, max: 16 }),
      theme: manifestRecord(
        manifestRecord(row.theme, `${w}.theme`).effective,
        `${w}.theme.effective`,
      ) as unknown as EffectiveTheme,
    };
  });
  return {
    package: nullable(v.package, `${where}.package`, (item, w) => {
      const row = shape(item, w, [
        "name",
        "version",
        "previousVersion",
        "step",
      ]);
      return {
        name: templateName(row.name, `${w}.name`),
        version: templateVersion(row.version, `${w}.version`),
        previousVersion: optionalVersion(
          row.previousVersion,
          `${w}.previousVersion`,
        ),
        step: nullable(row.step, `${w}.step`, (step, at) =>
          oneOf(step, at, TEMPLATE_STEPS),
        ),
      };
    }),
    designs: array(v.designs, `${where}.designs`, 60, (item, w) => {
      const row = shape(item, w, [
        "kind",
        "name",
        "documentId",
        "change",
        "version",
        "previousVersion",
        "manifest",
        "theme",
        "contract",
        "samples",
      ]);
      const theme = string(row.theme, `${w}.theme`, { min: 16, max: 16 });
      if (!themes.some((entry) => entry.id === theme)) fail(`${w}.theme`);
      return {
        kind: oneOf(row.kind, `${w}.kind`, DESIGN_RECORD_KINDS),
        name: templateName(row.name, `${w}.name`),
        documentId: uuid(row.documentId, `${w}.documentId`, 36),
        change: oneOf(row.change, `${w}.change`, DESIGN_PREVIEW_CHANGES),
        version: templateVersion(row.version, `${w}.version`),
        previousVersion: optionalVersion(
          row.previousVersion,
          `${w}.previousVersion`,
        ),
        manifest: manifestRecord(row.manifest, `${w}.manifest`),
        theme,
        contract: nullable(row.contract, `${w}.contract`, manifestRecord),
        samples: array(row.samples, `${w}.samples`, 15, (entry, at) => {
          const sample = shape(entry, at, [
            "kind",
            "documentId",
            "title",
            "publicationId",
            "revisionId",
            "follows",
          ]);
          return {
            kind: oneOf(sample.kind, `${at}.kind`, DESIGN_FOLLOWER_KINDS),
            documentId: uuid(sample.documentId, `${at}.documentId`, 36),
            title: followerTitle(sample.title, `${at}.title`),
            publicationId: nullable(
              sample.publicationId,
              `${at}.publicationId`,
              (x, at2) => uuid(x, at2, 36),
            ),
            revisionId: uuid(sample.revisionId, `${at}.revisionId`, 36),
            follows: boolean(sample.follows, `${at}.follows`),
          };
        }),
      };
    }),
    themes,
    omitted: designCount(v.omitted, `${where}.omitted`),
    chosenSamples: designSamples(v.chosenSamples, `${where}.chosenSamples`),
  };
}

/** `DesignMigrationReport`: what a theme's or document design's major version did. */
export interface DesignMigrationReport {
  kind: DesignRecordKind;
  name: string;
  version: string;
  previousVersion: string;
  /** The counts: false when the scan stopped, so they may be higher. */
  complete: boolean;
  /** The list: true when `followers` stopped before every follower was checked. */
  listStopped: boolean;
  follows: number;
  stays: number;
  pinned: number;
  followers: {
    kind: DesignFollowerKind;
    documentId: string;
    title: string;
    version: string;
    stays: boolean;
    diagnosticTotal: number;
  }[];
}

export function parseDesignMigrationReport(
  value: unknown,
  where = "DesignMigrationReport",
): DesignMigrationReport {
  const v = shape(
    value,
    where,
    [
      "kind",
      "name",
      "version",
      "previousVersion",
      "complete",
      "follows",
      "stays",
      "pinned",
      "followers",
    ],
    ["listStopped"],
  );
  return {
    kind: oneOf(v.kind, `${where}.kind`, DESIGN_RECORD_KINDS),
    name: templateName(v.name, `${where}.name`),
    version: templateVersion(v.version, `${where}.version`),
    previousVersion: templateVersion(
      v.previousVersion,
      `${where}.previousVersion`,
    ),
    complete: boolean(v.complete, `${where}.complete`),
    listStopped:
      v.listStopped === undefined
        ? false
        : boolean(v.listStopped, `${where}.listStopped`),
    follows: designCount(v.follows, `${where}.follows`),
    stays: designCount(v.stays, `${where}.stays`),
    pinned: designCount(v.pinned, `${where}.pinned`),
    followers: array(v.followers, `${where}.followers`, 100, (item, w) => {
      const row = shape(item, w, [
        "kind",
        "documentId",
        "title",
        "version",
        "stays",
        "diagnosticTotal",
      ]);
      return {
        kind: oneOf(row.kind, `${w}.kind`, DESIGN_FOLLOWER_KINDS),
        documentId: uuid(row.documentId, `${w}.documentId`, 36),
        title: followerTitle(row.title, `${w}.title`),
        version: templateVersion(row.version, `${w}.version`),
        stays: boolean(row.stays, `${w}.stays`),
        diagnosticTotal: diagnosticTotal(
          row.diagnosticTotal,
          `${w}.diagnosticTotal`,
        ),
      };
    }),
  };
}
const templateTitle = (value: unknown, where: string) =>
  string(value, where, { min: 1, max: 512, pattern: PLAIN_TEXT });

/** Slide groups: each non-empty, at most 100 diagnostics in all, never more than `total`. */
function parseTemplateDiagnosticGroups(
  value: unknown,
  where: string,
  total: number,
): TemplateDiagnosticGroup[] {
  const groups = array(value, where, TEMPLATE_DIAGNOSTICS_MAX, (x, w) => {
    const y = shape(x, w, ["slide", "diagnostics"]);
    const diagnostics = array(
      y.diagnostics,
      `${w}.diagnostics`,
      TEMPLATE_DIAGNOSTICS_MAX,
      parseDiagnostic,
    );
    if (!diagnostics.length) fail(`${w}.diagnostics`);
    return {
      slide: nullable(y.slide, `${w}.slide`, (s, sw) =>
        string(s, sw, { min: 1, max: 128 }),
      ),
      diagnostics,
    };
  });
  const count = groups.reduce(
    (sum, group) => sum + group.diagnostics.length,
    0,
  );
  if (count > Math.min(TEMPLATE_DIAGNOSTICS_MAX, total)) fail(where);
  return groups;
}

export function parseTemplateVersionCheck(
  value: unknown,
  where = "TemplateVersionCheck",
): TemplateVersionCheck {
  const v = shape(value, where, ["valid", "diagnosticTotal", "slides"]);
  const total = diagnosticTotal(v.diagnosticTotal, `${where}.diagnosticTotal`);
  return {
    valid: boolean(v.valid, `${where}.valid`),
    diagnosticTotal: total,
    slides: parseTemplateDiagnosticGroups(v.slides, `${where}.slides`, total),
  };
}

/**
 * `StoryContract` of one template publication (`getTemplatePublicationContract`). The same shape
 * as `story-contract-client.ts` reads for `GET /api/v1/story-contract`, checked strictly here.
 */
export interface PublishedTemplateContract {
  template: string;
  version: string;
  publicationId: string;
  documentId: string;
  contract: Record<string, unknown>;
}

export function parsePublishedTemplateContract(
  value: unknown,
  where = "StoryContract",
): PublishedTemplateContract {
  const v = shape(value, where, [
    "template",
    "version",
    "publicationId",
    "documentId",
    "contract",
  ]);
  const contract = v.contract;
  if (!contract || typeof contract !== "object" || Array.isArray(contract))
    fail(`${where}.contract`);
  return {
    template: templateName(v.template, `${where}.template`),
    version: templateVersion(v.version, `${where}.version`),
    publicationId: uuid(v.publicationId, `${where}.publicationId`, 36),
    documentId: uuid(v.documentId, `${where}.documentId`, 36),
    contract: contract as Record<string, unknown>,
  };
}

export function parseProposalStoryContract(
  value: unknown,
  where = "ProposalStoryContract",
): ProposalStoryContract {
  const v = shape(value, where, [
    "template",
    "version",
    "proposalId",
    "documentId",
    "revisionId",
    "contract",
  ]);
  const contract = v.contract;
  if (!contract || typeof contract !== "object" || Array.isArray(contract))
    fail(`${where}.contract`);
  return {
    template: templateName(v.template, `${where}.template`),
    version: templateVersion(v.version, `${where}.version`),
    proposalId: uuid(v.proposalId, `${where}.proposalId`, 36),
    documentId: uuid(v.documentId, `${where}.documentId`, 36),
    revisionId: uuid(v.revisionId, `${where}.revisionId`, 36),
    contract: contract as Record<string, unknown>,
  };
}

export function parseTemplateProposalReview(
  value: unknown,
  where = "TemplateProposalReview",
): TemplateProposalReview {
  const v = shape(value, where, [
    "proposalId",
    "template",
    "currentVersion",
    "proposedVersion",
    "step",
    "chosen",
    "stories",
  ]);
  const currentVersion = nullable(
    v.currentVersion,
    `${where}.currentVersion`,
    templateVersion,
  );
  const step = nullable(v.step, `${where}.step`, (x, w) =>
    oneOf(x, w, TEMPLATE_STEPS),
  );
  // A first publication has nothing to compare with.
  if ((currentVersion === null) !== (step === null)) fail(`${where}.step`);
  const seen = new Set<string>();
  const stories = array(
    v.stories,
    `${where}.stories`,
    TEMPLATE_REVIEW_STORIES_MAX,
    (x, w) => {
      const y = shape(x, w, [
        "documentId",
        "revisionId",
        "title",
        "pinned",
        "current",
        "proposed",
      ]);
      const documentId = uuid(y.documentId, `${w}.documentId`, 36);
      if (seen.has(documentId)) fail(`${w}.documentId`);
      seen.add(documentId);
      const current = nullable(y.current, `${w}.current`, (c, cw) =>
        parseTemplateVersionCheck(c, cw),
      );
      if ((current === null) !== (currentVersion === null))
        fail(`${w}.current`);
      return {
        documentId,
        revisionId: uuid(y.revisionId, `${w}.revisionId`, 36),
        title: templateTitle(y.title, `${w}.title`),
        pinned: boolean(y.pinned, `${w}.pinned`),
        current,
        proposed: parseTemplateVersionCheck(y.proposed, `${w}.proposed`),
      };
    },
  );
  return {
    proposalId: uuid(v.proposalId, `${where}.proposalId`, 36),
    template: templateName(v.template, `${where}.template`),
    currentVersion,
    proposedVersion: templateVersion(
      v.proposedVersion,
      `${where}.proposedVersion`,
    ),
    step,
    chosen: boolean(v.chosen, `${where}.chosen`),
    stories,
  };
}

function storyIds(value: unknown, where: string): string[] {
  const ids = array(value, where, TEMPLATE_REVIEW_STORIES_MAX, (x, w) =>
    uuid(x, w, 36),
  );
  if (!ids.length || new Set(ids).size !== ids.length) fail(where);
  return ids;
}

export function parseTemplateReviewStories(
  value: unknown,
  where = "TemplateReviewStories",
): TemplateReviewStories {
  const v = shape(value, where, ["proposalId", "documentIds"]);
  return {
    proposalId: uuid(v.proposalId, `${where}.proposalId`, 36),
    documentIds: storyIds(v.documentIds, `${where}.documentIds`),
  };
}

/** The `TemplateReviewStoriesRequest` body, checked before it is sent. */
export function templateReviewStoriesBody(documentIds: readonly string[]): {
  documentIds: string[];
} {
  return { documentIds: storyIds([...documentIds], "documentIds") };
}

function parseTemplateVersionRef(
  value: unknown,
  where: string,
): TemplateVersionRef {
  const v = shape(value, where, [
    "version",
    "publicationId",
    "publicationNumber",
    "publishedAt",
  ]);
  return {
    version: templateVersion(v.version, `${where}.version`),
    publicationId: uuid(v.publicationId, `${where}.publicationId`, 36),
    publicationNumber: publicationNumber(
      v.publicationNumber,
      `${where}.publicationNumber`,
    ),
    publishedAt: dateTime(v.publishedAt, `${where}.publishedAt`, 64),
  };
}

export function parseStoryTemplatePanel(
  value: unknown,
  where = "StoryTemplatePanel",
): StoryTemplatePanel {
  const v = shape(value, where, [
    "documentId",
    "template",
    "templateDocument",
    "mode",
    "resolved",
    "latest",
    "step",
    "changes",
    "migration",
  ]);
  const templateDocument = shape(
    v.templateDocument,
    `${where}.templateDocument`,
    ["documentId", "title"],
  );
  return {
    documentId: uuid(v.documentId, `${where}.documentId`, 36),
    template: templateName(v.template, `${where}.template`),
    templateDocument: {
      documentId: uuid(
        templateDocument.documentId,
        `${where}.templateDocument.documentId`,
        36,
      ),
      title: templateTitle(
        templateDocument.title,
        `${where}.templateDocument.title`,
      ),
    },
    mode: oneOf(v.mode, `${where}.mode`, ["latest", "pinned"] as const),
    resolved: parseTemplateVersionRef(v.resolved, `${where}.resolved`),
    latest: parseTemplateVersionRef(v.latest, `${where}.latest`),
    step: nullable(v.step, `${where}.step`, (x, w) =>
      oneOf(x, w, TEMPLATE_STEPS),
    ),
    changes: array(v.changes, `${where}.changes`, 20, (x, w) => {
      const y = shape(x, w, [
        "version",
        "publicationId",
        "publishedAt",
        "step",
        "summary",
      ]);
      return {
        version: templateVersion(y.version, `${w}.version`),
        publicationId: uuid(y.publicationId, `${w}.publicationId`, 36),
        publishedAt: dateTime(y.publishedAt, `${w}.publishedAt`, 64),
        step: oneOf(y.step, `${w}.step`, TEMPLATE_STEPS),
        summary: string(y.summary, `${w}.summary`, {
          max: 2000,
          pattern: PLAIN_TEXT,
        }),
      };
    }),
    migration: nullable(v.migration, `${where}.migration`, (x, w) => {
      const y = shape(x, w, ["publicationId", "valid", "diagnosticTotal"]);
      return {
        publicationId: uuid(y.publicationId, `${w}.publicationId`, 36),
        valid: boolean(y.valid, `${w}.valid`),
        diagnosticTotal: diagnosticTotal(
          y.diagnosticTotal,
          `${w}.diagnosticTotal`,
        ),
      };
    }),
  };
}

export function parseTemplateMigrationDetail(
  value: unknown,
  where = "TemplateMigrationDetail",
): TemplateMigrationDetail {
  const v = shape(value, where, [
    "documentId",
    "revisionId",
    "publicationId",
    "template",
    "version",
    "previousVersion",
    "createdAt",
    "valid",
    "diagnosticTotal",
    "slides",
  ]);
  const check = parseTemplateVersionCheck(
    {
      valid: v.valid,
      diagnosticTotal: v.diagnosticTotal,
      slides: v.slides,
    },
    where,
  );
  return {
    documentId: uuid(v.documentId, `${where}.documentId`, 36),
    revisionId: uuid(v.revisionId, `${where}.revisionId`, 36),
    publicationId: uuid(v.publicationId, `${where}.publicationId`, 36),
    template: templateName(v.template, `${where}.template`),
    version: templateVersion(v.version, `${where}.version`),
    previousVersion: templateVersion(
      v.previousVersion,
      `${where}.previousVersion`,
    ),
    createdAt: dateTime(v.createdAt, `${where}.createdAt`, 64),
    ...check,
  };
}

/** One `TemplateInboxEntry`; anything else (another event included) fails. */
export function parseTemplateInboxEntry(
  value: unknown,
  where = "TemplateInboxEntry",
): TemplateInboxEntry {
  const event = oneOf(
    object(value, where, [
      "id",
      "event",
      "createdAt",
      "read",
      "document",
      "template",
      "migration",
    ]).event,
    `${where}.event`,
    INBOX_TEMPLATE_EVENTS,
  );
  const base = ["id", "event", "createdAt", "read", "document", "template"];
  const v = shape(
    value,
    where,
    event === "template-migration" ? [...base, "migration"] : base,
  );
  const document = shape(v.document, `${where}.document`, [
    "documentId",
    "title",
  ]);
  const template = shape(v.template, `${where}.template`, [
    "kind",
    "documentId",
    "title",
    "name",
    "version",
    "step",
    "publicationId",
    "publicationNumber",
  ]);
  const common: TemplateInboxBase = {
    id: uuid(v.id, `${where}.id`, 36),
    createdAt: dateTime(v.createdAt, `${where}.createdAt`, 64),
    read: boolean(v.read, `${where}.read`),
    document: {
      documentId: uuid(document.documentId, `${where}.document.documentId`, 36),
      title: templateTitle(document.title, `${where}.document.title`),
    },
    template: {
      kind: oneOf(
        template.kind,
        `${where}.template.kind`,
        TEMPLATE_INBOX_KINDS,
      ),
      documentId: uuid(template.documentId, `${where}.template.documentId`, 36),
      title: templateTitle(template.title, `${where}.template.title`),
      name: templateName(template.name, `${where}.template.name`),
      version: templateVersion(template.version, `${where}.template.version`),
      step: oneOf(template.step, `${where}.template.step`, TEMPLATE_STEPS),
      publicationId: uuid(
        template.publicationId,
        `${where}.template.publicationId`,
        36,
      ),
      publicationNumber: publicationNumber(
        template.publicationNumber,
        `${where}.template.publicationNumber`,
      ),
    },
  };
  if (common.document.documentId === common.template.documentId)
    fail(`${where}.template.documentId`);
  if (event === "template-published") return { ...common, event };
  const migration = shape(
    v.migration,
    `${where}.migration`,
    ["valid", "diagnosticTotal", "slides"],
    ["outcome"],
  );
  if (
    migration.outcome !== undefined &&
    migration.outcome !== "follows" &&
    migration.outcome !== "stays"
  )
    fail(`${where}.migration.outcome`);
  return {
    ...common,
    event,
    migration: {
      ...(migration.outcome === undefined
        ? {}
        : { outcome: migration.outcome }),
      valid: boolean(migration.valid, `${where}.migration.valid`),
      diagnosticTotal: diagnosticTotal(
        migration.diagnosticTotal,
        `${where}.migration.diagnosticTotal`,
      ),
      slides: integer(
        migration.slides,
        `${where}.migration.slides`,
        0,
        TEMPLATE_DIAGNOSTICS_MAX,
      ),
    },
  };
}

export {
  array,
  boolean,
  dateTime,
  etagValue,
  fail,
  integer,
  nullable,
  oneOf,
  pageOf,
  parseDiagnostic,
  shape,
  string,
  uuid,
};

// ── Your published work (DG-495, `GET /api/v1/me/published`) ─────────────────────────────

/** One of the person's publications and its figures over the last 30 days. */
export interface PublishedWorkRow {
  documentId: string;
  title: string;
  kind: DocumentKind;
  /** People's views; the person's own are not counted (the statistics rules). */
  views30d: number;
  /** Reads through MCP, counted apart from people's views. */
  mcpReads30d: number;
  openComments: number;
  /** Assets whose latest publication references this one. */
  usedIn: number;
}

export interface PublishedWorkList {
  /** At most ten, most viewed first; empty for a person without a publication. */
  items: PublishedWorkRow[];
}

export function parsePublishedWorkRow(
  value: unknown,
  where = "PublishedWorkRow",
): PublishedWorkRow {
  const v = shape(value, where, [
    "documentId",
    "title",
    "kind",
    "views30d",
    "mcpReads30d",
    "openComments",
    "usedIn",
  ]);
  const count = (field: string) =>
    integer(v[field], `${where}.${field}`, 0, Number.MAX_SAFE_INTEGER);
  return {
    documentId: string(v.documentId, `${where}.documentId`, {
      min: 1,
      max: 256,
    }),
    title: string(v.title, `${where}.title`, { max: 1024 }),
    kind: oneOf(v.kind, `${where}.kind`, DOCUMENT_KINDS),
    views30d: count("views30d"),
    mcpReads30d: count("mcpReads30d"),
    openComments: count("openComments"),
    usedIn: count("usedIn"),
  };
}

export function parsePublishedWorkList(value: unknown): PublishedWorkList {
  const v = shape(value, "PublishedWorkList", ["items"]);
  return {
    items: array(v.items, "PublishedWorkList.items", 10, parsePublishedWorkRow),
  };
}

/**
 * DG-294 "Used by": `GET /api/v1/stories/{documentId}/consumers` (`getStoryConsumers`). The
 * consuming stories the person may read, each with its instances per section and the exits they
 * map; `unreadable` counts the others, never named; `capped`, more exist than one read examines.
 */
export interface StoryConsumerSection {
  sectionId: string;
  instanceCount: number;
  exits: string[];
}
export interface StoryConsumer {
  documentId: string;
  title: string;
  instanceCount: number;
  exits: string[];
  sections: StoryConsumerSection[];
}
export interface StoryConsumers {
  items: StoryConsumer[];
  unreadable: number;
  capped: boolean;
}

const CONSUMER_NAME = /^[a-z][a-z0-9-]{0,63}$/;
const consumerNames = (value: unknown, where: string): string[] =>
  array(value, where, 512, (x, w) =>
    string(x, w, { max: 64, pattern: CONSUMER_NAME }),
  );

export function parseStoryConsumers(
  value: unknown,
  where = "StoryConsumers",
): StoryConsumers {
  const v = shape(value, where, ["items", "unreadable", "capped"]);
  return {
    items: array(v.items, `${where}.items`, 500, (x, w) => {
      const y = shape(x, w, [
        "documentId",
        "title",
        "instanceCount",
        "exits",
        "sections",
      ]);
      return {
        documentId: uuid(y.documentId, `${w}.documentId`, 36),
        title: string(y.title, `${w}.title`, { max: 512 }),
        instanceCount: integer(y.instanceCount, `${w}.instanceCount`, 0, 60),
        exits: consumerNames(y.exits, `${w}.exits`),
        sections: array(y.sections, `${w}.sections`, 60, (s, ws) => {
          const z = shape(s, ws, ["sectionId", "instanceCount", "exits"]);
          return {
            sectionId: string(z.sectionId, `${ws}.sectionId`, {
              max: 64,
              pattern: CONSUMER_NAME,
            }),
            instanceCount: integer(
              z.instanceCount,
              `${ws}.instanceCount`,
              1,
              60,
            ),
            exits: consumerNames(z.exits, `${ws}.exits`),
          };
        }),
      };
    }),
    unreadable: integer(v.unreadable, `${where}.unreadable`, 0, 500),
    capped: boolean(v.capped, `${where}.capped`),
  };
}

// ---------------------------------------------------------------- DG-591 downloads

const DOWNLOAD_KEY = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const DOWNLOAD_SHOWS = [
  "text",
  "number",
  "date",
  "check",
  "choice",
  "person",
  "link",
] as const;
const DOWNLOAD_OPS = [
  "is",
  "isNot",
  "has",
  "above",
  "below",
  "before",
  "after",
  "empty",
] as const;
const DOWNLOAD_TONES = [
  "attention",
  "watch",
  "good",
  "note",
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
  "chart-6",
  "chart-7",
  "chart-8",
] as const;

/** `DownloadSetting`: the owner's switch, and what this person may do. */
export interface DownloadSetting {
  documentId: string;
  downloadAllowed: boolean;
  mayDownload: boolean;
  mayChange: boolean;
}

const words = (value: unknown, where: string): string =>
  string(value, where, { max: 100_000 });
const wordList = (value: unknown, where: string): string[] =>
  array(value, where, 10_000, words);

function downloadColumn(value: unknown, where: string): DownloadColumn {
  const v = shape(
    value,
    where,
    ["key", "label", "type", "shows"],
    ["unit", "total", "formula", "source", "asOf"],
  );
  const s = shape(
    v.shows,
    `${where}.shows`,
    ["type", "many"],
    ["options", "tableId"],
  );
  return {
    key: string(v.key, `${where}.key`, { pattern: DOWNLOAD_KEY }),
    label: words(v.label, `${where}.label`),
    type: words(v.type, `${where}.type`),
    shows: {
      type: oneOf(s.type, `${where}.shows.type`, DOWNLOAD_SHOWS),
      many: boolean(s.many, `${where}.shows.many`),
      ...("options" in s
        ? { options: wordList(s.options, `${where}.shows.options`) }
        : {}),
      ...("tableId" in s
        ? { tableId: uuid(s.tableId, `${where}.shows.tableId`) }
        : {}),
    },
    ...("unit" in v ? { unit: words(v.unit, `${where}.unit`) } : {}),
    ...("total" in v
      ? { total: oneOf(v.total, `${where}.total`, ["sum", "average"] as const) }
      : {}),
    ...("formula" in v
      ? { formula: words(v.formula, `${where}.formula`) }
      : {}),
    ...("source" in v ? { source: words(v.source, `${where}.source`) } : {}),
    ...("asOf" in v ? { asOf: words(v.asOf, `${where}.asOf`) } : {}),
  };
}

function downloadTable(value: unknown, where: string): DownloadTable {
  const v = shape(
    value,
    where,
    [
      "id",
      "title",
      "columns",
      "rowCount",
      "colours",
      "omitted",
      "hidden",
      "privateAnswers",
      "namesOnly",
    ],
    ["one"],
  );
  const count = (name: "rowCount" | "privateAnswers") =>
    integer(v[name], `${where}.${name}`, 0, Number.MAX_SAFE_INTEGER);
  return {
    id: uuid(v.id, `${where}.id`),
    title: words(v.title, `${where}.title`),
    ...("one" in v ? { one: words(v.one, `${where}.one`) } : {}),
    columns: array(v.columns, `${where}.columns`, 1000, downloadColumn),
    rowCount: count("rowCount"),
    colours: array(v.colours, `${where}.colours`, 1000, (item, at) => {
      const c = shape(item, at, ["key", "op", "tone", "scope"], ["value"]);
      return {
        key: string(c.key, `${at}.key`, { pattern: DOWNLOAD_KEY }),
        op: oneOf(c.op, `${at}.op`, DOWNLOAD_OPS),
        ...("value" in c ? { value: words(c.value, `${at}.value`) } : {}),
        tone: oneOf(c.tone, `${at}.tone`, DOWNLOAD_TONES),
        scope: oneOf(c.scope, `${at}.scope`, ["row", "cell"] as const),
      };
    }),
    omitted: array(v.omitted, `${where}.omitted`, 400, (item, at) => {
      const o = shape(item, at, ["label", "reason"], ["from"]);
      return {
        label: words(o.label, `${at}.label`),
        reason: oneOf(o.reason, `${at}.reason`, [
          "owner-only",
          "internal",
          "worked-out",
          "unreadable",
        ] as const),
        ...("from" in o ? { from: wordList(o.from, `${at}.from`) } : {}),
      };
    }),
    hidden: wordList(v.hidden, `${where}.hidden`),
    privateAnswers: count("privateAnswers"),
    namesOnly: wordList(v.namesOnly, `${where}.namesOnly`),
  };
}

export function parseDownloadPlan(value: unknown): DownloadPlan {
  const v = shape(value, "DownloadPlan", [
    "kind",
    "id",
    "title",
    "format",
    "audience",
    "columns",
    "asOf",
    "fileName",
    "tables",
  ]);
  return {
    kind: oneOf(v.kind, "DownloadPlan.kind", ["table", "workbook"] as const),
    id: uuid(v.id, "DownloadPlan.id"),
    title: words(v.title, "DownloadPlan.title"),
    format: oneOf(v.format, "DownloadPlan.format", [
      "html",
      "xlsx",
      "csv",
      "pdf",
    ] as const),
    audience: oneOf(v.audience, "DownloadPlan.audience", [
      "internal",
      "customer",
    ] as const),
    columns: oneOf(v.columns, "DownloadPlan.columns", ["view", "all"] as const),
    asOf: dateTime(v.asOf, "DownloadPlan.asOf"),
    fileName: string(v.fileName, "DownloadPlan.fileName", {
      min: 1,
      max: 1024,
    }),
    tables: array(v.tables, "DownloadPlan.tables", 200, downloadTable),
  };
}

function downloadCell(value: unknown, where: string): DownloadCell {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  )
    return value;
  const v = shape(value, where, ["text"], ["rowId"]);
  return {
    text: string(v.text, `${where}.text`, {}),
    ...("rowId" in v
      ? { rowId: string(v.rowId, `${where}.rowId`, { max: 256 }) }
      : {}),
  };
}

export function parseDownloadRowsPage(value: unknown): {
  rows: DownloadRow[];
  nextCursor: string | null;
} {
  const v = shape(value, "DownloadRowsPage", ["rows", "nextCursor"]);
  return {
    rows: array(v.rows, "DownloadRowsPage.rows", 200, (item, where) => {
      const row = shape(item, where, ["id", "cells"]);
      const cells = row.cells;
      if (cells === null || typeof cells !== "object" || Array.isArray(cells))
        fail(`${where}.cells`);
      return {
        id: uuid(row.id, `${where}.id`),
        cells: Object.fromEntries(
          Object.entries(cells as Record<string, unknown>).map(
            ([key, cell]) => [
              key,
              Array.isArray(cell)
                ? array(cell, `${where}.cells`, 1000, downloadCell)
                : downloadCell(cell, `${where}.cells`),
            ],
          ),
        ),
      };
    }),
    nextCursor: nullable(
      v.nextCursor,
      "DownloadRowsPage.nextCursor",
      (cursor, where) => string(cursor, where, { min: 1, max: 8192 }),
    ),
  };
}

export function parseDownloadSetting(value: unknown): DownloadSetting {
  const v = shape(value, "DownloadSetting", [
    "documentId",
    "downloadAllowed",
    "mayDownload",
    "mayChange",
  ]);
  return {
    documentId: uuid(v.documentId, "DownloadSetting.documentId"),
    downloadAllowed: boolean(
      v.downloadAllowed,
      "DownloadSetting.downloadAllowed",
    ),
    mayDownload: boolean(v.mayDownload, "DownloadSetting.mayDownload"),
    mayChange: boolean(v.mayChange, "DownloadSetting.mayChange"),
  };
}

// --- DG-592: the import of an Excel or CSV file -------------------------------------------

type Read = (value: unknown, where: string) => unknown;

const importText: Read = (v, w) => string(v, w, { max: 100_000 });
const importNumber: Read = (v, w) => integer(v, w, 0, Number.MAX_SAFE_INTEGER);
const importFlag: Read = (v, w) => boolean(v, w);
const importValue: Read = (v) => v;
const orNull =
  (read: Read): Read =>
  (v, w) =>
    nullable(v, w, read);
const among =
  (...values: string[]): Read =>
  (v, w) =>
    oneOf(v, w, values);

/** An object with exactly these members; those in `optional` may be missing. */
const record =
  (required: Record<string, Read>, optional: Record<string, Read> = {}): Read =>
  (v, w) => {
    const read = shape(v, w, Object.keys(required), Object.keys(optional));
    for (const [key, item] of Object.entries(read))
      (required[key] ?? optional[key]!)(item, `${w}.${key}`);
    return read;
  };
const items =
  (read: Read): Read =>
  (v, w) =>
    array(v, w, 1024, read);
const listed = (read: Read): Read =>
  record({ count: importNumber, items: items(read) });

const importTexts = (...keys: string[]) =>
  Object.fromEntries(keys.map((key) => [key, importText]));
const importNumbers = (...keys: string[]) =>
  Object.fromEntries(keys.map((key) => [key, importNumber]));
const importNullable = (...keys: string[]) =>
  Object.fromEntries(keys.map((key) => [key, orNull(importText)]));

const planLimitShape = record(
  {
    ...importTexts("code", "words"),
    ...importNullable("table", "sheet", "column", "letter"),
  },
  { count: importNumber, most: importNumber },
);
/** The two numbers come together or not at all. */
const planLimit: Read = (v, w) => {
  const read = planLimitShape(v, w) as Obj;
  if ("count" in read !== "most" in read) fail(w);
  return read;
};

const planCell = record({
  ...importTexts("ref", "value"),
  formula: orNull(importText),
});
const planTarget = record(importTexts("table", "title"));
const planColumn = record(
  {
    ...importTexts("key", "label", "type"),
    letter: orNull(importText),
    hidden: importFlag,
    filled: orNull(importNumber),
    unfit: orNull(listed(record(importTexts("ref", "value")))),
  },
  {
    options: listed(importText),
    ...importTexts(
      "unit",
      "formula",
      "total",
      "table",
      "via",
      "column",
      "link",
    ),
    agg: importText,
    where: record(importTexts("key", "value")),
  },
);
const planPlace = record({
  ...importTexts("sheet", "ref", "table", "column", "label"),
  ...importNullable("name", "message", "formula"),
  kind: among("calculated", "shown"),
  saved: importValue,
  atlas: importValue,
  noFormula: importFlag,
  otherFile: importFlag,
});
const planCause = record(
  {
    ...importTexts("id", "kind", "sheet", "ref", "table", "column", "label"),
    ...importNumbers("count", "calculated", "shown"),
    cells: listed(importText),
    places: listed(planPlace),
    words: importText,
    ways: orNull(importText),
  },
  {
    ...importTexts("holds", "written", "error", "excel", "formula"),
    also: listed(
      record({
        ...importTexts("sheet", "ref", "table", "column", "label"),
        ...importTexts("holds", "written"),
        target: planTarget,
      }),
    ),
    target: planTarget,
    otherFile: importFlag,
  },
);
const planTally = importNumbers(
  "total",
  "compared",
  "same",
  "different",
  "unsaved",
  "changing",
);
const planComparison = record({
  error: orNull(importText),
  complete: importFlag,
  agrees: importFlag,
  calculated: record(planTally),
  shown: record(planTally),
  columns: listed(
    record({
      ...planTally,
      ...importTexts("table", "column", "label"),
      kind: among("formula", "added-up", "shown-from"),
    }),
  ),
  causes: listed(planCause),
  moreCauses: record(importNumbers("causes", "calculated", "shown")),
  unexplained: record({
    ...importNumbers("calculated", "shown"),
    places: listed(planPlace),
  }),
  left: listed(
    record({
      ...importTexts("table", "column", "label", "words"),
      cells: importNumber,
    }),
  ),
  unchecked: listed(
    record({
      ...importTexts("table", "column", "label", "words"),
      cells: listed(importText),
    }),
  ),
});

const tableImportPlanParts = {
  version: (v: unknown, w: string) => integer(v, w, 1, 1),
  file: record({ kind: among("workbook", "csv"), name: importText }),
  sheets: listed(
    record({
      index: importNumber,
      name: importText,
      kind: among("worksheet", "chartsheet", "other"),
      hidden: importFlag,
      becomes: among(
        "table",
        "tables",
        "added-up",
        "choices",
        "chart",
        "text",
        "nothing",
      ),
      hiddenColumns: listed(importText),
      regions: listed(
        record(importTexts("kind", "range"), {
          ...importTexts("text", "table"),
          cells: listed(planCell),
        }),
      ),
    }),
  ),
  tables: listed(
    record({
      ...importTexts("key", "sheet", "range", "title"),
      ...importNullable("declared", "one", "about"),
      ...importNumbers("rows", "hiddenRows"),
      hidden: importFlag,
      columns: listed(planColumn),
      colours: listed(record(importTexts("range", "words"))),
    }),
  ),
  connections: listed(
    record(importTexts("from", "column", "to", "because", "words")),
  ),
  suggestions: listed(
    record({
      ...importTexts("from", "column", "label", "to", "sheet", "words"),
      ...importNumbers("names", "matched"),
      missing: listed(importText),
      namesRows: importFlag,
    }),
  ),
  formulas: listed(
    record(
      {
        ...importTexts("id", "sheet", "ref", "words"),
        ...importNullable("table", "column", "formula", "becomes", "reason"),
        kind: among("column", "summary", "total", "cell", "block"),
        ok: importFlag,
        into: orNull(record(importTexts("table", "column"))),
      },
      {
        formulaAtlas: orNull(importText),
        newRows: importNumber,
        odd: orNull(
          record({
            cells: listed(importText),
            more: among("no", "yes", "maybe"),
          }),
        ),
        columns: listed(importText),
      },
    ),
  ),
  summaries: listed(record(importTexts("id", "sheet", "range", "title"))),
  lists: listed(
    record({
      ...importTexts("id", "sheet", "range"),
      values: listed(importText),
      hidden: importFlag,
      usedBy: listed(record(importTexts("table", "column"))),
    }),
  ),
  notes: listed(
    record({
      ...importTexts("sheet", "ref", "text"),
      table: orNull(importText),
      cells: listed(planCell),
    }),
  ),
  comments: listed(
    record({
      ...importTexts("sheet", "ref", "text"),
      ...importNullable("table", "author"),
      row: orNull(importNumber),
    }),
  ),
  charts: listed(
    record({
      ...importTexts("sheet", "name"),
      title: orNull(importText),
      types: listed(importValue),
    }),
  ),
  notBroughtIn: listed(
    record({
      ...importTexts("code", "what", "why"),
      ...importNullable("sheet", "ref"),
    }),
  ),
  limits: listed((v, w) => planLimit(v, w)),
  problems: listed(record({ table: orNull(importText), reason: importText })),
  coloursLeft: listed(record(importTexts("table", "range", "words"))),
  comparison: orNull(planComparison),
  csv: orNull(
    record({
      encoding: among("utf-8", "utf-16le", "utf-16be", "windows-1252"),
      separator: importText,
      header: importFlag,
      columns: listed(
        record({
          column: importNumber,
          decimal: orNull(among("comma", "point")),
          order: orNull(among("year-first", "day-first", "month-first")),
          unclear: orNull(
            among("numbers", "numbers-mixed", "dates", "dates-mixed"),
          ),
          words: orNull(importText),
        }),
      ),
    }),
  ),
  comparisonError: orNull(importText),
};
const tableImportPlan = record(tableImportPlanParts, {
  // A plan kept before this part existed does not have it.
  allTables: listed(
    record({
      ...importTexts("key", "sheet", "range", "title"),
      rows: importNumber,
    }),
  ),
});

const tableImport = record(
  {
    importId: (v, w) => uuid(v, w),
    folderId: (v, w) => uuid(v, w),
    fileName: orNull(importText),
    ...importNumbers("bytes", "parts"),
    partBytes: (v, w) => integer(v, w, 1, Number.MAX_SAFE_INTEGER),
    state: among(
      "uploading",
      "planning",
      "ready",
      "committing",
      "done",
      "failed",
    ),
    progress: record(
      {
        ...importNumbers(
          "bytesReceived",
          "rowsRead",
          "rowsCompared",
          "rowsWritten",
        ),
        stage: orNull(among("reading", "comparing", "writing")),
      },
      { partsReceived: items(importNumber) },
    ),
    createdAt: (v, w) => dateTime(v, w),
    expiresAt: (v, w) => dateTime(v, w),
    finishedAt: orNull((v, w) => dateTime(v, w)),
    error: orNull(
      record({
        code: among(
          "file-unreadable",
          "file-too-complex",
          "import-failed",
          "interrupted",
        ),
        message: importText,
      }),
    ),
    plan: orNull(tableImportPlan),
    result: orNull(
      record({
        documentId: (v, w) => uuid(v, w),
        ...importNumbers("tables", "rows", "notFitting"),
        unlinked: record(importNumbers("missing", "twice")),
      }),
    ),
  },
  { replayed: importFlag },
);

export function parseTableImport(value: unknown): TableImport {
  return tableImport(value, "TableImport") as TableImport;
}
