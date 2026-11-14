/**
 * DG-260: the browser's reading and writing of a project file (kind `project`, RS-23 contract §1).
 * The server's profile-descriptor inspector is the authority (its diagnostics show beside the
 * text); this module only reads the text the person is editing, tolerantly, so the page preview
 * follows every keystroke, and writes one key at a time for the Form through the comment
 * preserving YAML document, so the Source view keeps the person's comments and key order.
 *
 * `contributors` is never written here: the contract refuses a text save that changes it (§2,
 * 400 `invalid-request`); the apply flow and Add person write it (DG-262). `stage` is written by
 * the stage route later (DG-261); the Form leaves it read-only.
 */
import { Document, isMap, isScalar, isSeq, parseDocument } from "yaml";
import {
  PROJECT_STAGES,
  PROJECT_TYPES,
  type ProjectStage,
  type ProjectType,
} from "../guards";
import { CANONICAL_UUID } from "../uuid";

export const PROJECT_LIMITS = Object.freeze({
  name: 200,
  slug: 64,
  summary: 280,
  archivedReason: 500,
  gallery: 64,
  links: 32,
  linkLabel: 80,
  linkUrl: 2_000,
  tags: 32,
  products: 32,
  related: 64,
});

export const PROJECT_SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;

export const PROJECT_LINK_KINDS = [
  "github",
  "sharepoint",
  "docs",
  "site",
  "other",
] as const;
export type ProjectLinkKind = (typeof PROJECT_LINK_KINDS)[number];

export const PROJECT_TYPE_LABELS: Readonly<Record<ProjectType, string>> =
  Object.freeze({
    software: "Software",
    extension: "Extension",
    "mcp-server": "MCP server",
    demo: "Demo",
    story: "Story",
    research: "Research",
    other: "Other",
  });

export const PROJECT_STAGE_LABELS: Readonly<Record<ProjectStage, string>> =
  Object.freeze({
    planning: "Planning",
    building: "Building",
    testing: "Testing",
    released: "Released",
    archived: "Archived",
  });

export const PROJECT_LINK_KIND_LABELS: Readonly<
  Record<ProjectLinkKind, string>
> = Object.freeze({
  github: "GitHub",
  sharepoint: "SharePoint",
  docs: "Docs",
  site: "Site",
  other: "Other",
});

export interface ProjectLink {
  label: string;
  url: string;
  kind: ProjectLinkKind | null;
}

export interface ProjectContributorEntry {
  subject: string;
  since: string;
}

/** A scalar attribute value, or a list of them (RS-22 §1). */
export type AttributeValue =
  string | number | boolean | (string | number | boolean)[];

/** What the edited text says, as far as it can be read. Unknown or malformed values read as empty. */
export interface ProjectDraft {
  /** Why the text is not a YAML mapping (the preview shows the last good reading), else null. */
  problem: string | null;
  name: string;
  slug: string;
  type: ProjectType | null;
  stage: ProjectStage | null;
  summary: string;
  archivedReason: string;
  /** Document ids of the `ws/<uuid>` references; null when unset or not a reference. */
  image: string | null;
  about: string | null;
  releases: string | null;
  gallery: string[];
  products: string[];
  related: string[];
  owner: string | null;
  contributors: ProjectContributorEntry[];
  links: ProjectLink[];
  tags: string[];
  attributes: [string, AttributeValue][];
}

export const EMPTY_PROJECT_DRAFT: ProjectDraft = Object.freeze({
  problem: null,
  name: "",
  slug: "",
  type: null,
  stage: null,
  summary: "",
  archivedReason: "",
  image: null,
  about: null,
  releases: null,
  gallery: [],
  products: [],
  related: [],
  owner: null,
  contributors: [],
  links: [],
  tags: [],
  attributes: [],
}) as ProjectDraft;

const WS_REF = /^ws\/([0-9a-fA-F-]{36})$/;

/** The document id a `ws/<uuid>` reference names (lowercase), else null. */
export function wsId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = WS_REF.exec(value.trim());
  const id = match?.[1]?.toLowerCase() ?? null;
  return id !== null && CANONICAL_UUID.test(id) ? id : null;
}

/** The `ws/<uuid>` reference of a document id. */
export function wsRef(documentId: string): string {
  return `ws/${documentId}`;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function ids(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const entry of value) {
    const id = wsId(entry);
    if (id !== null && !out.includes(id)) out.push(id);
  }
  return out;
}

function scalar(value: unknown): value is string | number | boolean {
  return (
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

function oneOf<T extends string>(
  value: unknown,
  values: readonly T[],
): T | null {
  return typeof value === "string" && values.includes(value as T)
    ? (value as T)
    : null;
}

/** A `since` date as text: YAML reads an unquoted `2026-10-01` as a string here (core schema). */
function sinceText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** The plain data of a project file's text, read as the core YAML schema reads it. */
function plainData(source: string): { data: unknown; problem: string | null } {
  try {
    const doc = parseDocument(source, {
      schema: "core",
      uniqueKeys: false,
      prettyErrors: false,
    });
    if (doc.errors.length > 0)
      return {
        data: null,
        problem: doc.errors[0]?.message ?? "Unreadable YAML",
      };
    return { data: doc.toJS({ maxAliasCount: 0 }), problem: null };
  } catch (error) {
    return {
      data: null,
      problem: error instanceof Error ? error.message : "Unreadable YAML",
    };
  }
}

/** What `source` says, tolerantly: every key that reads well, the rest empty. */
export function readProjectDraft(source: string): ProjectDraft {
  const { data, problem } = plainData(source);
  const v = record(data);
  if (v === null)
    return {
      ...EMPTY_PROJECT_DRAFT,
      problem: problem ?? "The project file is not a YAML mapping.",
    };
  const owner = record(v.owner);
  const contributors: ProjectContributorEntry[] = [];
  if (Array.isArray(v.contributors))
    for (const entry of v.contributors) {
      const c = record(entry);
      const subject = text(c?.subject);
      if (subject) contributors.push({ subject, since: sinceText(c?.since) });
    }
  const links: ProjectLink[] = [];
  if (Array.isArray(v.links))
    for (const entry of v.links) {
      const l = record(entry);
      if (l === null) continue;
      links.push({
        label: text(l.label),
        url: text(l.url),
        kind: oneOf(l.kind, PROJECT_LINK_KINDS),
      });
    }
  const tags = Array.isArray(v.tags)
    ? v.tags.filter((t): t is string => typeof t === "string")
    : [];
  const attributes: [string, AttributeValue][] = [];
  const attrs = record(v.attributes);
  if (attrs)
    for (const [key, value] of Object.entries(attrs)) {
      if (scalar(value)) attributes.push([key, value]);
      else if (Array.isArray(value) && value.every(scalar))
        attributes.push([key, value]);
    }
  return {
    problem: null,
    name: text(v.name),
    slug: text(v.slug),
    type: oneOf(v.type, PROJECT_TYPES),
    stage: oneOf(v.stage, PROJECT_STAGES),
    summary: text(v.summary),
    archivedReason: text(v.archivedReason),
    image: wsId(v.image),
    about: wsId(v.about),
    releases: wsId(v.releases),
    gallery: ids(v.gallery),
    products: ids(v.products),
    related: ids(v.related),
    owner: owner ? text(owner.subject) || null : null,
    contributors,
    links,
    tags,
    attributes,
  };
}

/** The keys the Form may write (never `contributors`, `stage` or `owner`). */
export interface ProjectPatch {
  name?: string;
  slug?: string;
  type?: ProjectType;
  summary?: string | null;
  image?: string | null;
  about?: string | null;
  releases?: string | null;
  gallery?: readonly string[];
  products?: readonly string[];
  related?: readonly string[];
  links?: readonly ProjectLink[];
  tags?: readonly string[];
}

/** The order a key that the text does not hold yet is written in (the concept's file order). */
const KEY_ORDER = [
  "name",
  "slug",
  "type",
  "stage",
  "summary",
  "archivedReason",
  "image",
  "about",
  "releases",
  "gallery",
  "owner",
  "contributors",
  "links",
  "tags",
  "products",
  "related",
  "attributes",
] as const;

function yamlValue(key: keyof ProjectPatch, value: unknown): unknown {
  switch (key) {
    case "image":
    case "about":
    case "releases":
      return typeof value === "string" ? wsRef(value) : null;
    case "gallery":
    case "products":
    case "related":
      return (value as readonly string[]).map(wsRef);
    case "links":
      return (value as readonly ProjectLink[]).map((link) =>
        link.kind === null
          ? { label: link.label, url: link.url }
          : { label: link.label, url: link.url, kind: link.kind },
      );
    default:
      return value;
  }
}

function empty(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    value === "" ||
    (Array.isArray(value) && value.length === 0)
  );
}

/** Where a new top-level key goes: after the last present key that comes before it. */
function insertKey(doc: Document, key: string, node: unknown): void {
  const map = doc.contents;
  if (!isMap(map)) {
    doc.set(key, node);
    return;
  }
  const rank = KEY_ORDER.indexOf(key as (typeof KEY_ORDER)[number]);
  let at = map.items.length;
  for (let i = 0; i < map.items.length; i += 1) {
    const k = map.items[i]?.key;
    const name = isScalar(k) ? String(k.value) : null;
    const other = KEY_ORDER.indexOf(name as (typeof KEY_ORDER)[number]);
    if (other > rank) {
      at = i;
      break;
    }
  }
  const pair = doc.createPair(key, node);
  map.items.splice(at, 0, pair);
}

/**
 * `source` with the patch's keys written: a value replaces the key's value where it stands
 * (comments elsewhere stay), an empty value removes an optional key, a new key goes into the
 * file's usual order. Lists of references and links are written as block sequences. Answers
 * `null` when the text is not a YAML mapping the Form can change (the person fixes it in Source).
 */
export function writeProjectKeys(
  source: string,
  patch: ProjectPatch,
): string | null {
  const parsed = parseDocument(source, { schema: "core", uniqueKeys: false });
  if (parsed.errors.length > 0) return null;
  if (parsed.contents !== null && !isMap(parsed.contents)) return null;
  const doc: Document =
    parsed.contents === null ? new Document({}, { schema: "core" }) : parsed;
  for (const key of Object.keys(patch) as (keyof ProjectPatch)[]) {
    const raw = patch[key];
    if (raw === undefined) continue;
    const value = yamlValue(key, raw);
    if (empty(value) && key !== "name" && key !== "slug" && key !== "type") {
      doc.delete(key);
      continue;
    }
    const node = doc.createNode(value);
    if (isSeq(node)) node.flow = false;
    if (doc.has(key)) doc.set(key, node);
    else insertKey(doc, key, node);
  }
  return doc.toString({ lineWidth: 0 });
}

/**
 * A slug derived from a name: lowercase letters and digits, every other run as one hyphen,
 * accents dropped, at most 64 characters, no hyphen at either end. Empty when the name has no
 * letter or digit (the person types one).
 */
export function slugFromName(name: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "");
  return base.slice(0, PROJECT_LIMITS.slug).replace(/-+$/, "");
}

export const PROJECT_FIELD_PROBLEMS = Object.freeze({
  nameEmpty: "Enter a name.",
  nameLong: `Use at most ${PROJECT_LIMITS.name} characters.`,
  slugEmpty: "Enter a slug.",
  slugShape:
    "Use lowercase letters, digits and hyphens, starting with a letter or digit, at most 64 characters.",
  typeMissing: "Choose a type.",
});

/** What is wrong with a name the person typed, else null. */
export function nameProblem(name: string): string | null {
  if (name.trim() === "") return PROJECT_FIELD_PROBLEMS.nameEmpty;
  if ([...name].length > PROJECT_LIMITS.name)
    return PROJECT_FIELD_PROBLEMS.nameLong;
  return null;
}

/** What is wrong with a slug the person typed, else null. */
export function slugProblem(slug: string): string | null {
  if (slug === "") return PROJECT_FIELD_PROBLEMS.slugEmpty;
  return PROJECT_SLUG.test(slug) ? null : PROJECT_FIELD_PROBLEMS.slugShape;
}
