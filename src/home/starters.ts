/**
 * DG-91 D4 — what the Create dialog lists and what it writes. React-free so it can be unit-tested.
 *
 * - A starter is `workspace/starters/<kind>/<id>.yaml` (id = the file name without extension; its
 *   list label and summary are leading `# starter-label:` / `# starter-summary:` comments, see
 *   `src/workspace/starters-core.ts`, which MCP shares). The dialog's "Start from" list for a kind
 *   is its starters plus the workspace templates of that kind.
 * - Only a kind in `IMPLEMENTED_KINDS` can be created. Architecture is written as today's dialect
 *   (`diagram: "1"`, no `kind:`), so a new architecture diagram stays importable by the V1
 *   platform, which reports `diagram: "2"` files as unsupported. Every other kind is written as
 *   its starter says (`diagram: "2"` + `kind:`); DG-92 added `sequence`, DG-93 `marketecture`,
 *   DG-94 `process`.
 * - Every creatable kind offers Blank: its `starters/<kind>/blank.yaml`, else the built-in text
 *   (`builtInBlankText`).
 * - A new file is `starterBody` of the starter with the entered name as `title:` and the entered
 *   description as `description:` (a template's own description is replaced). With the blank
 *   architecture starter that is byte for byte what "New diagram" has always written, plus the
 *   `description:` line when one is given.
 */
import { isMap, parseDocument } from "yaml";
import { isPresentationTemplateManifest } from "../../server/managed/story-template-shape.mjs";
import { yamlFileName } from "../io/file-name";
import {
  DIALECT_VERSION,
  IMPLEMENTED_KINDS,
  diagramKind,
  isDiagramKind,
  type DiagramKind,
} from "../spec/dialect/types";
import { starterBody, starterMeta } from "../workspace/starters-core";
import { TEMPLATES_FOLDER, fileStem } from "./templates";
import { topLevelDescription } from "./yaml-field";

export {
  STARTERS_FOLDER,
  isStarterPath,
  withoutStarters,
} from "../workspace/starters-core";
import { STARTERS_FOLDER } from "../workspace/starters-core";
export const COMPONENTS_FOLDER = "components";
/** The id of the starter every kind lists first. */
export const BLANK_STARTER = "blank";

/** What the dialog saves a new file as. */
export type CreateRole = "diagram" | "component" | "template";

/** Written when `starters/architecture/blank.yaml` is missing: today's "New diagram" skeleton. */
export const BUILT_IN_BLANK = `diagram: "${DIALECT_VERSION}"\ntitle: "Untitled diagram"\n`;

/**
 * DG-92: written when `starters/sequence/blank.yaml` is missing. The smallest sequence that
 * draws something: two participants, a request and its response. It compiles with no issue.
 */
export const BUILT_IN_SEQUENCE_BLANK = [
  'diagram: "2"',
  "kind: sequence",
  'title: "Untitled diagram"',
  "participants:",
  "  - { id: client, title: Client, type: actor }",
  "  - { id: server, title: Server }",
  "messages:",
  "  - client -> server: Request",
  "  - server --> client: Response",
  "",
].join("\n");

/**
 * DG-93 D2b1: written when `starters/marketecture/blank.yaml` is missing. The smallest
 * marketecture that draws something: one band of three tiles. It compiles with no issue.
 */
export const BUILT_IN_MARKETECTURE_BLANK = [
  'diagram: "2"',
  "kind: marketecture",
  'title: "Untitled diagram"',
  "regions:",
  "  - type: band",
  "    title: Platform",
  "    children:",
  "      - Ingest",
  "      - Analyze",
  "      - Act",
  "",
].join("\n");

/**
 * DG-94 P4a: written when `starters/process/blank.yaml` is missing. The smallest process that
 * draws something: a start, one task and an end. It compiles with no issue.
 */
export const BUILT_IN_PROCESS_BLANK = [
  'diagram: "2"',
  "kind: process",
  'title: "Untitled diagram"',
  "steps:",
  "  - { id: start, type: start, title: Start }",
  "  - { id: task, title: Do the work }",
  "  - { id: done, type: end, title: Done }",
  "next:",
  "  - start -> task",
  "  - task -> done",
  "",
].join("\n");

/**
 * DG-95 E5 refine 2: written when `starters/erd/blank.yaml` is missing (deleted, or a workspace
 * from before the erd starters), so Data model never falls back to architecture text. Listed
 * only then: the disk Blank, when there, is the one Blank. It compiles with no issue.
 */
export const BUILT_IN_ERD_BLANK = [
  'diagram: "2"',
  "kind: erd",
  'title: "Untitled data model"',
  "entities:",
  "  - name: customers",
  "    columns: [id int pk, name text]",
  "  - name: orders",
  "    columns: [id int pk, customer_id int fk, ordered_at timestamp]",
  "relations:",
  "  - orders.customer_id -> customers.id",
  "",
].join("\n");

/**
 * DG-96 T3: written when `starters/tree/blank.yaml` is missing, so Tree never falls back to
 * architecture text. Listed only then. It compiles with no issue.
 */
export const BUILT_IN_TREE_BLANK = [
  'diagram: "2"',
  "kind: tree",
  'title: "Untitled tree"',
  "nodes:",
  "  - title: Root",
  "    children: [First child, Second child]",
  "",
].join("\n");

/**
 * DG-174: written when `starters/illustration/blank.yaml` is missing, so Illustration never falls
 * back to architecture text. Listed only then. It compiles with no issue.
 */
export const BUILT_IN_ILLUSTRATION_BLANK = [
  'diagram: "2"',
  "kind: illustration",
  "projection: flat",
  'title: "Untitled illustration"',
  "elements:",
  "  - { id: first, type: tile, label: First, at: [0, 0] }",
  "  - { id: second, type: tile, label: Second, at: [176, 0] }",
  "arrows:",
  "  - first -> second",
  "",
].join("\n");

/** The built-in Blank per kind, and what the list says about it. */
const BUILT_IN_BLANKS: Partial<
  Record<DiagramKind, { text: string; description: string }>
> = {
  architecture: {
    text: BUILT_IN_BLANK,
    description: "An empty canvas, ready for its first zone.",
  },
  sequence: {
    text: BUILT_IN_SEQUENCE_BLANK,
    description: "Two participants, one request and its response.",
  },
  marketecture: {
    text: BUILT_IN_MARKETECTURE_BLANK,
    description: "One band of three tiles.",
  },
  process: {
    text: BUILT_IN_PROCESS_BLANK,
    description: "A start, one task and an end.",
  },
  erd: {
    text: BUILT_IN_ERD_BLANK,
    description: "Two tables and one relation, ready to extend.",
  },
  tree: {
    text: BUILT_IN_TREE_BLANK,
    description: "A root with two children, ready to extend.",
  },
  illustration: {
    text: BUILT_IN_ILLUSTRATION_BLANK,
    description: "Two tiles and one arrow, placed on the 8 px grid.",
  },
};

/**
 * DG-94 refine: labels as one spoken list, "Architecture, Sequence and Process" (British
 * English, the app's copy: no comma before "and"), never "A and B and C".
 */
const LIST = new Intl.ListFormat("en-GB", { type: "conjunction" });
export function listText(labels: readonly string[]): string {
  return LIST.format(labels);
}

/** The text the built-in Blank of `kind` writes (architecture: `BUILT_IN_BLANK`). */
export function builtInBlankText(kind: DiagramKind): string {
  return BUILT_IN_BLANKS[kind]?.text ?? BUILT_IN_BLANK;
}

/** The starter file, not the entered name, is why a file cannot be built. */
export class StarterTextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StarterTextError";
  }
}

export class KindNotShippedError extends Error {
  readonly kind: string;
  constructor(kind: string) {
    super(
      `Atlas cannot create a "${kind}" diagram yet; only ${IMPLEMENTED_KINDS.join(", ")} can be created.`,
    );
    this.name = "KindNotShippedError";
    this.kind = kind;
  }
}

/** Throws `KindNotShippedError` unless `kind` is a shipped kind. */
export function assertCreatableKind(kind: string): DiagramKind {
  if (!isDiagramKind(kind) || !IMPLEMENTED_KINDS.includes(kind))
    throw new KindNotShippedError(kind);
  return kind;
}

export const isCreatableKind = (kind: DiagramKind): boolean =>
  IMPLEMENTED_KINDS.includes(kind);

// ── Listing "Start from" ────────────────────────────────────────────────────────────────

/** A file the list is built from: its path and its text (`null` when it could not be read). */
export interface StarterSource {
  path: string;
  text: string | null;
  /** The tree's `title:` for a template. */
  title?: string | null;
  /**
   * DG-200 (owner decision 2026-10-26): a template that is not a workspace file, such as a
   * diagram of hosted Public › Templates. It is a template whatever its `path` (then only where
   * it is, shown and searched), and `id` names it in the list.
   */
  template?: { id: string };
}

export interface StarterEntry {
  /** A starter's file stem, or the template's path (unique across both). */
  id: string;
  label: string;
  description: string;
  origin: "starter" | "template";
  path: string;
  text: string | null;
  /** The file is missing and this is the built-in blank text (`text` is null on purpose). */
  builtIn: boolean;
  /** The file could not be read: it cannot be created from. */
  unreadable: boolean;
}

/** The starter paths of a kind in the tree's file list. */
export function starterPaths(
  files: readonly { path: string }[],
  kind: DiagramKind,
): string[] {
  const prefix = `${STARTERS_FOLDER}/${kind}/`;
  return files
    .map((file) => file.path)
    .filter(
      (path) =>
        path.startsWith(prefix) &&
        /\.ya?ml$/i.test(path) &&
        !path.slice(prefix.length).includes("/"),
    );
}

function parsed(text: string | null): Record<string, unknown> {
  if (text === null) return {};
  try {
    const value: unknown = parseDocument(text).toJS();
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** The kind a file's text declares; a file without `kind` is architecture. */
export function kindOfText(text: string | null): DiagramKind {
  const kind = parsed(text).kind;
  return diagramKind(typeof kind === "string" ? { kind } : undefined);
}

const humanise = (id: string): string => {
  const words = id.replace(/[-_]+/g, " ").trim();
  return words === "" ? id : words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * The "Start from" list for `kind`: the blank starter first, the other starters in name order, then
 * the workspace templates of that kind in name order. A starter's label and summary are its
 * leading `# starter-*` comments (else the humanised id). A template's label is its title. A file
 * that declares another kind than the folder it sits in is not listed.
 */
export function listStarters(
  kind: DiagramKind,
  sources: readonly StarterSource[],
): StarterEntry[] {
  const prefix = `${STARTERS_FOLDER}/${kind}/`;
  const starters: StarterEntry[] = [];
  const templates: StarterEntry[] = [];
  for (const source of sources) {
    const meta = parsed(source.text);
    // A story-template manifest (DG-222) declares no `kind:`, so it would read as an
    // architecture diagram; it is never a diagram starter or template.
    if (isPresentationTemplateManifest(meta)) continue;
    if (
      !source.template &&
      source.path.startsWith(prefix) &&
      !source.path.slice(prefix.length).includes("/")
    ) {
      // A misfiled starter (its own `kind:` is another kind) is not offered under this one.
      if (kindOfText(source.text) !== kind) continue;
      const id = fileStem(source.path);
      starters.push({
        id,
        label: starterMeta(source.text ?? "").label || humanise(id),
        description: starterMeta(source.text ?? "").summary ?? "",
        origin: "starter",
        path: source.path,
        text: source.text,
        builtIn: false,
        unreadable: source.text === null,
      });
    } else if (
      (source.template || source.path.startsWith(`${TEMPLATES_FOLDER}/`)) &&
      kindOfText(source.text) === kind
    ) {
      templates.push({
        id: source.template?.id ?? source.path,
        label:
          source.title?.trim() ||
          (typeof meta.title === "string" && meta.title.trim()) ||
          fileStem(source.path),
        description: topLevelDescription(source.text ?? "", ["description"]),
        origin: "template",
        path: source.path,
        text: source.text,
        builtIn: false,
        unreadable: source.text === null,
      });
    }
  }
  const byLabel = (a: StarterEntry, b: StarterEntry) =>
    a.label.localeCompare(b.label);
  starters.sort((a, b) =>
    a.id === BLANK_STARTER ? -1 : b.id === BLANK_STARTER ? 1 : byLabel(a, b),
  );
  templates.sort(byLabel);
  const list = [...starters, ...templates];
  // A kind always offers Blank, even when its starter file is missing (the built-in text).
  if (BUILT_IN_BLANKS[kind] && !list.some((e) => e.id === BLANK_STARTER))
    list.unshift(builtInBlank(kind));
  return list;
}

/**
 * DG-200 (owner decision 2026-10-24): Create's "Start from" is one choice of three. Blank is the
 * kind's blank starter; an Example is any other shipped starter of the kind (the Deployment
 * landscape); a Template is a template of the kind: a workspace template file, or in hosted Atlas
 * a readable diagram of Public › Templates (owner decision 2026-10-26). Choosing Template or
 * Example lists its entries below, in the same dialog.
 */
export type StarterGroup = "blank" | "template" | "example";

export const STARTER_GROUPS: readonly StarterGroup[] = [
  "blank",
  "template",
  "example",
];

export function starterGroup(entry: StarterEntry): StarterGroup {
  if (entry.origin === "template") return "template";
  return entry.id === BLANK_STARTER ? "blank" : "example";
}

/** Every word of `query` appears in the entry's label, description or path (any case). */
export function matchesStarter(entry: StarterEntry, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const haystack =
    `${entry.label} ${entry.description} ${entry.path}`.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/** The group's entries in `listStarters` order, those matching every word of `query`. */
export function startersInGroup(
  entries: readonly StarterEntry[],
  group: StarterGroup,
  query = "",
): StarterEntry[] {
  return entries.filter(
    (entry) => starterGroup(entry) === group && matchesStarter(entry, query),
  );
}

/**
 * The starter a group starts on when it is chosen: Blank for Blank, else the group's first entry
 * Atlas can read, and Blank when it has none (nothing is ever created from an unreadable file).
 */
export function groupStarter(
  entries: readonly StarterEntry[],
  group: StarterGroup,
): string {
  if (group === "blank") return BLANK_STARTER;
  return (
    startersInGroup(entries, group).find((entry) => !entry.unreadable)?.id ??
    BLANK_STARTER
  );
}

function builtInBlank(kind: DiagramKind): StarterEntry {
  return {
    id: BLANK_STARTER,
    label: humanise(BLANK_STARTER),
    description: BUILT_IN_BLANKS[kind]?.description ?? "",
    origin: "starter",
    path: `${STARTERS_FOLDER}/${kind}/${BLANK_STARTER}.yaml`,
    text: null,
    builtIn: true,
    unreadable: false,
  };
}

// ── What gets written ───────────────────────────────────────────────────────────────────

/** JSON quoting is YAML when YAML's extra line separators are escaped as well. */
export function quoted(value: string): string {
  return JSON.stringify(value).replace(
    /[\u0085\u2028\u2029]/g,
    (character) =>
      `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/** The line range of the top-level `key:` entry, including its indented continuation. */
function entrySpan(lines: readonly string[], key: string) {
  const start = lines.findIndex((line) =>
    new RegExp(`^${key}[ \\t]*:`).test(line),
  );
  if (start < 0) return null;
  let end = start + 1;
  const continues = (index: number): boolean => {
    for (let i = index; i < lines.length; i += 1) {
      const line = lines[i] ?? "";
      if (line.trim() === "") continue;
      return /^[ \t]/.test(line);
    }
    return false;
  };
  while (end < lines.length && continues(end)) end += 1;
  return { start, end };
}

/**
 * `text` with `title:` set to `title` and `description:` set to `description` (removed when empty).
 * Edits only those two top-level entries; every other line keeps its bytes. Throws when the result
 * is not a YAML mapping carrying exactly that title and description.
 */
export function applyIdentity(
  text: string,
  title: string,
  description: string,
): string {
  const starter = parseDocument(text);
  if (starter.errors.length > 0 || !isMap(starter.contents))
    throw new StarterTextError(
      "This starter is not a valid diagram file, so nothing can be created from it.",
    );
  const lines = text.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
  const old = entrySpan(lines, "description");
  if (old) lines.splice(old.start, old.end - old.start);
  const titleLine = `title: ${quoted(title)}`;
  const at = entrySpan(lines, "title");
  let after: number;
  if (at) {
    lines.splice(at.start, at.end - at.start, titleLine);
    after = at.start + 1;
  } else {
    const diagram = entrySpan(lines, "diagram");
    after = diagram ? diagram.end : 0;
    lines.splice(after, 0, titleLine);
    after += 1;
  }
  if (description !== "")
    lines.splice(after, 0, `description: ${quoted(description)}`);
  const result = `${lines.join("\n")}\n`;
  const doc = parseDocument(result);
  const value: unknown = doc.errors.length === 0 ? doc.toJS() : null;
  const root =
    typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : null;
  if (
    !root ||
    root.title !== title ||
    (description === ""
      ? "description" in root
      : root.description !== description)
  )
    throw new StarterTextError(
      "Atlas could not set this name and description in the chosen starter's YAML.",
    );
  return result;
}

export interface CreateInput {
  kind: string;
  role: CreateRole;
  /** Trimmed name; becomes `title:` and the file name. */
  name: string;
  /** Trimmed description; `""` writes none. */
  description: string;
  /** The chosen starter's text; `null` or omitted is the built-in blank. */
  starterText?: string | null;
  /** A component made from a catalog entry: its reference and icon go into `component:`. */
  link?: CatalogLink | null;
}

/** The catalog entry a new component stands for (Catalog's "Create component"). */
export interface CatalogLink {
  /** The full reference: `catalog/generic/analytics/ai-agent`. */
  catalog: string;
  /** The entry's icon, `vendor/name`. */
  icon?: string;
}

/** The text of the new file. Throws `KindNotShippedError` for a kind that is not shipped yet. */
export function buildText(input: CreateInput): string {
  const name = input.name.trim();
  const description = input.description.trim();
  if (name === "") throw new Error("A name is required.");
  const kind = assertCreatableKind(input.kind);
  let text = applyIdentity(
    starterBody(input.starterText ?? builtInBlankText(kind), kind),
    name,
    description,
  );
  const link = input.role === "component" ? input.link : null;
  if (input.role === "component" && !("component" in parsed(text))) {
    // A component is a diagram placed under `components/` with a `component:` block; one made
    // from a catalog entry carries its icon and reference, as the component service writes them.
    const lines = text.replace(/\n+$/, "").split("\n");
    const title = entrySpan(lines, "title");
    const desc = entrySpan(lines, "description");
    const at = Math.max(title?.end ?? 0, desc?.end ?? 0);
    lines.splice(
      at,
      0,
      "component:",
      ...(link?.icon ? [`  icon: ${quoted(link.icon)}`] : []),
      ...(link ? [`  catalog: ${quoted(link.catalog)}`] : []),
      `  description: ${quoted(description || name)}`,
    );
    text = `${lines.join("\n")}\n`;
  } else if (link) {
    // The starter has its own `component:` block: set the link in it, keep its icon if it has one.
    const doc = parseDocument(text);
    doc.setIn(["component", "catalog"], link.catalog);
    if (link.icon && !doc.getIn(["component", "icon"]))
      doc.setIn(["component", "icon"], link.icon);
    text = doc.toString({ lineWidth: 0 });
  }
  return text;
}

const under = (path: string, root: string) =>
  path === root || path.startsWith(`${root}/`);

/**
 * The directory a role writes into. A component stays under `components/` and a template under
 * `templates/`, subfolders included; the base folder is the default. A diagram goes where it was
 * asked (the workspace root is `""`).
 */
export function roleDirectory(role: CreateRole, folder: string): string {
  if (role === "component")
    return under(folder, COMPONENTS_FOLDER) ? folder : COMPONENTS_FOLDER;
  if (role === "template")
    return under(folder, TEMPLATES_FOLDER) ? folder : TEMPLATES_FOLDER;
  return folder;
}

/** Where the new file goes before a free name is picked: `<directory>/<slug>.yaml`. */
export function targetPath(
  role: CreateRole,
  name: string,
  folder: string,
): string {
  const file = yamlFileName(name.trim());
  const directory = roleDirectory(role, folder);
  return directory === "" ? file : `${directory}/${file}`;
}

/**
 * What a folder saves a new file as: everything under `components/` is a component, everything
 * under `templates/` a template, anything else (the workspace root included) a diagram.
 */
export function roleOfFolder(folder: string): CreateRole {
  if (under(folder, COMPONENTS_FOLDER)) return "component";
  if (under(folder, TEMPLATES_FOLDER)) return "template";
  return "diagram";
}

/** The three places a new file can go, named as the sidebar names them. */
export const FOLDER_ROOTS: readonly { path: string; label: string }[] = [
  { path: "", label: "Diagrams" },
  { path: COMPONENTS_FOLDER, label: "Components" },
  { path: TEMPLATES_FOLDER, label: "Templates" },
];

/** A folder the dialog can save into, with the folders under it. */
export interface FolderNode {
  /** Workspace-relative; the workspace root (Diagrams) is `""`. */
  path: string;
  name: string;
  children: FolderNode[];
}

/** Folders that never take a new file: the starters and the trash. */
const unwritable = (path: string) =>
  [STARTERS_FOLDER, "_trash"].some((root) => under(path, root));

/**
 * The folder hierarchy the dialog picks from: Diagrams (the workspace root and its own folders),
 * Components and Templates, each with every subfolder, children in name order. `extra` keeps a
 * folder an entry point asked for that the tree does not list yet (its parents are added too).
 */
export function folderTree(
  folders: readonly string[],
  extra: readonly string[] = [],
): FolderNode[] {
  const roots = FOLDER_ROOTS.map((root): FolderNode => ({
    path: root.path,
    name: root.label,
    children: [],
  }));
  const byPath = new Map(roots.map((node) => [node.path, node]));
  const ensure = (path: string): FolderNode => {
    const known = byPath.get(path);
    if (known) return known;
    const slash = path.lastIndexOf("/");
    const node: FolderNode = {
      path,
      name: path.slice(slash + 1),
      children: [],
    };
    ensure(slash < 0 ? "" : path.slice(0, slash)).children.push(node);
    byPath.set(path, node);
    return node;
  };
  for (const path of [...folders, ...extra])
    if (path !== "" && !unwritable(path)) ensure(path);
  const sort = (nodes: FolderNode[]) => {
    nodes.sort((a, b) => a.name.localeCompare(b.name));
    for (const node of nodes) sort(node.children);
  };
  for (const root of roots) sort(root.children);
  return roots;
}

/** How a folder reads in the dialog: `Components / Vendor / SaaS`, `Diagrams / examples`. */
export function folderTrail(path: string): string[] {
  const parts = path === "" ? [] : path.split("/");
  const root =
    FOLDER_ROOTS.find(
      (entry) => entry.path !== "" && entry.path === parts[0],
    ) ?? FOLDER_ROOTS[0]!;
  return root.path === ""
    ? [root.label, ...parts]
    : [root.label, ...parts.slice(1)];
}

/** The folders above `path` in `folderTree`, outermost first: what must be open to show it. */
export function folderAncestors(path: string): string[] {
  if (path === "") return [];
  const parts = path.split("/");
  const above = parts
    .slice(0, -1)
    .map((_, index) => parts.slice(0, index + 1).join("/"));
  return roleOfFolder(path) === "diagram" ? ["", ...above] : above;
}

/** The role and folder an entry point preselects for a folder it was opened on. */
export function initialForFolder(folder: string): {
  role: CreateRole;
  folder: string;
} {
  return { role: roleOfFolder(folder), folder };
}

// ── Writing ─────────────────────────────────────────────────────────────────────────────

/** The one filesystem call a create needs; the app passes `createUniqueFile`. */
export interface WriteIo {
  createUniqueFile(folder: string, stem: string, text: string): Promise<string>;
}

export interface WriteInput {
  kind: string;
  role: CreateRole;
  name: string;
  description: string;
  folder: string;
  starter: StarterEntry | null;
  link?: CatalogLink | null;
}

/** The text a create writes, or why it cannot: exactly what the preview shows. */
export function textFor(input: WriteInput): string {
  const { starter } = input;
  if (starter?.unreadable)
    throw new StarterTextError(
      `Atlas could not read “${starter.label}” (${starter.path}), so nothing can be created from it.`,
    );
  return buildText({
    kind: input.kind,
    role: input.role,
    name: input.name,
    description: input.description,
    starterText: starter?.text ?? null,
    link: input.link ?? null,
  });
}

/**
 * Write the new file once, exclusively, and return its path: a free name in the role's directory
 * (`createUniqueFile` never overwrites). Components, diagrams and templates share this one write.
 */
export async function writeNew(
  input: WriteInput,
  io: WriteIo,
): Promise<string> {
  const text = textFor(input);
  const stem = yamlFileName(input.name.trim()).replace(/\.yaml$/, "");
  return io.createUniqueFile(
    roleDirectory(input.role, input.folder),
    stem,
    text,
  );
}

/**
 * What the Home toolbar preselects while browsing `collection` at `folder`: the folder being
 * browsed, so a new file lands where the user is. "Create…" inside Components or Templates
 * therefore makes a component or a template there; "New component…" elsewhere starts in
 * `components/`. Recent and Catalog are not folders: a diagram at the workspace root.
 */
export function initialForBrowse(
  requested: CreateRole,
  collection: string,
  folder: string,
): { role: CreateRole; folder: string } {
  if (requested === "component" || collection === "components")
    return {
      role: "component",
      folder:
        collection === "components" && under(folder, COMPONENTS_FOLDER)
          ? folder
          : "",
    };
  if (collection === "templates")
    return {
      role: "template",
      folder: under(folder, TEMPLATES_FOLDER) ? folder : "",
    };
  return { role: "diagram", folder: collection === "diagrams" ? folder : "" };
}
