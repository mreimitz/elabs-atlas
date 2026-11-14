/**
 * DG-201 Markdown folder import, as pure data: the strict guard of the server's answer
 * (`POST /api/v1/folders/{id}/markdown-imports`), the walk of a dropped folder into one zip of
 * its `.md` files plus the paths of everything else, and the review model the dialog draws
 * (count tiles, the list of one tile, reasons in plain words). Nothing here reads React, a store
 * or the network: the client sends what `uploadOfDrop` or `zipUpload` builds, the dialog shows
 * what `reviewTiles` and `reviewRows` return.
 */
import { zipBlob, ZipLimitError, ZipNameError, type ZipEntry } from "../io/zip";
import {
  array,
  boolean,
  fail,
  integer,
  oneOf,
  shape,
  string,
  uuid,
} from "./guards";

// ── The server's answer ─────────────────────────────────────────────────────────────────

export const MARKDOWN_IMPORT_ACTIONS = [
  "create",
  "update",
  "unchanged",
  "skip",
] as const;
export type MarkdownImportAction = (typeof MARKDOWN_IMPORT_ACTIONS)[number];

export const MARKDOWN_IMPORT_REASONS = [
  "not-markdown",
  "generated-index",
  "generated-log",
  "too-large",
  "not-utf8",
  "trashed-in-atlas",
  "no-access",
] as const;
export type MarkdownImportReason = (typeof MARKDOWN_IMPORT_REASONS)[number];

export const MARKDOWN_IMPORT_RESULTS = [
  "created",
  "updated",
  "unchanged",
  "skipped",
  "failed",
] as const;
export type MarkdownImportResultKind = (typeof MARKDOWN_IMPORT_RESULTS)[number];

export interface MarkdownImportLink {
  target: string;
  line: number;
}

export interface MarkdownImportItem {
  path: string;
  title?: string;
  action: MarkdownImportAction;
  reason?: MarkdownImportReason;
  visibility?: "shared" | "private-draft";
  needsFixing?: boolean;
  changedInAtlas?: boolean;
  documentId?: string;
  linksToFix: MarkdownImportLink[];
}

export interface MarkdownImportSummary {
  new: number;
  updated: number;
  unchanged: number;
  skipped: number;
  linksToFix: number;
  needsFixing: number;
  foldersToCreate: number;
}

export interface MarkdownImportResult {
  path: string;
  result: MarkdownImportResultKind;
  documentId?: string;
  revisionId?: string;
}

export interface MarkdownImport {
  planDigest: string;
  summary: MarkdownImportSummary;
  folders: { path: string; action: "create" | "exists" }[];
  items: MarkdownImportItem[];
  results?: MarkdownImportResult[];
}

/** 1,000 Markdown files (owner decision) plus every other file named in `otherFiles`. */
const MAX_ITEMS = 100_000;
const MAX_FOLDERS = 10_000;
const MAX_LINKS = 10_000;
const PATH_MAX = 1024;
const COUNT_MAX = Number.MAX_SAFE_INTEGER;

const SUMMARY_KEYS = [
  "new",
  "updated",
  "unchanged",
  "skipped",
  "linksToFix",
  "needsFixing",
  "foldersToCreate",
] as const;

function path(value: unknown, where: string): string {
  return string(value, where, { min: 1, max: PATH_MAX });
}

function parseItem(value: unknown, where: string): MarkdownImportItem {
  const v = shape(
    value,
    where,
    ["path", "action", "linksToFix"],
    [
      "title",
      "reason",
      "visibility",
      "needsFixing",
      "changedInAtlas",
      "documentId",
    ],
  );
  const item: MarkdownImportItem = {
    path: path(v.path, `${where}.path`),
    action: oneOf(v.action, `${where}.action`, MARKDOWN_IMPORT_ACTIONS),
    linksToFix: array(
      v.linksToFix,
      `${where}.linksToFix`,
      MAX_LINKS,
      (x, w) => {
        const link = shape(x, w, ["target", "line"]);
        return {
          target: string(link.target, `${w}.target`, { min: 1 }),
          line: integer(link.line, `${w}.line`, 1, COUNT_MAX),
        };
      },
    ),
  };
  if (v.title !== undefined)
    item.title = string(v.title, `${where}.title`, { max: 200 });
  if (v.reason !== undefined)
    item.reason = oneOf(v.reason, `${where}.reason`, MARKDOWN_IMPORT_REASONS);
  if (v.visibility !== undefined)
    item.visibility = oneOf(v.visibility, `${where}.visibility`, [
      "shared",
      "private-draft",
    ] as const);
  if (v.needsFixing !== undefined)
    item.needsFixing = boolean(v.needsFixing, `${where}.needsFixing`);
  if (v.changedInAtlas !== undefined)
    item.changedInAtlas = boolean(v.changedInAtlas, `${where}.changedInAtlas`);
  if (v.documentId !== undefined)
    item.documentId = uuid(v.documentId, `${where}.documentId`);
  return item;
}

function parseResult(value: unknown, where: string): MarkdownImportResult {
  const v = shape(
    value,
    where,
    ["path", "result"],
    ["documentId", "revisionId"],
  );
  const result: MarkdownImportResult = {
    path: path(v.path, `${where}.path`),
    result: oneOf(v.result, `${where}.result`, MARKDOWN_IMPORT_RESULTS),
  };
  if (v.documentId !== undefined)
    result.documentId = uuid(v.documentId, `${where}.documentId`);
  if (v.revisionId !== undefined)
    result.revisionId = uuid(v.revisionId, `${where}.revisionId`);
  return result;
}

/** The strict guard of a preview or apply answer: exact keys, enums, bounds. */
export function parseMarkdownImport(
  value: unknown,
  where = "MarkdownImport",
): MarkdownImport {
  const v = shape(
    value,
    where,
    ["planDigest", "summary", "folders", "items"],
    ["results"],
  );
  const s = shape(v.summary, `${where}.summary`, SUMMARY_KEYS);
  const summary = {} as MarkdownImportSummary;
  for (const key of SUMMARY_KEYS)
    summary[key] = integer(s[key], `${where}.summary.${key}`, 0, COUNT_MAX);
  const parsed: MarkdownImport = {
    planDigest: string(v.planDigest, `${where}.planDigest`, {
      min: 1,
      max: 256,
    }),
    summary,
    folders: array(v.folders, `${where}.folders`, MAX_FOLDERS, (x, w) => {
      const folder = shape(x, w, ["path", "action"]);
      return {
        path: path(folder.path, `${w}.path`),
        action: oneOf(folder.action, `${w}.action`, [
          "create",
          "exists",
        ] as const),
      };
    }),
    items: array(v.items, `${where}.items`, MAX_ITEMS, parseItem),
  };
  if (v.results !== undefined)
    parsed.results = array(
      v.results,
      `${where}.results`,
      MAX_ITEMS,
      parseResult,
    );
  // A skipped item without its reason, or a reason on an item that is not skipped, is malformed.
  parsed.items.forEach((item, index) => {
    if ((item.action === "skip") !== (item.reason !== undefined))
      fail(`${where}.items[${index}].reason`);
  });
  return parsed;
}

// ── Plain words ─────────────────────────────────────────────────────────────────────────

/** Every word the import dialog, its toasts and Replace from Markdown show. */
export const MARKDOWN_IMPORT_LABELS = {
  menuItem: "Import folder…",
  title: "Import folder",
  description: (folder: string) =>
    `Markdown files become documents in “${folder}”. Subfolders are kept.`,
  drop: "Drop a folder or a .zip file here",
  choose: "Choose .zip file…",
  reading: "Reading the files…",
  checking: "Checking what changes…",
  importing: "Importing…",
  import: "Import",
  cancel: "Cancel",
  tiles: {
    new: "New",
    updated: "Updated",
    unchanged: "Unchanged",
    skipped: "Skipped",
    linksToFix: "Links to fix",
  },
  nothingHere: "No files in this group.",
  needsFixing: "Needs fixing",
  changedInAtlas: "Changed in Atlas since the last import",
  link: (target: string, line: number) => `Line ${line}: ${target}`,
  reasons: {
    "not-markdown": "Not a Markdown file",
    "generated-index": "A generated index page",
    "generated-log": "A generated log page",
    "too-large": "Too large to import",
    "not-utf8": "Not UTF-8 text",
    "trashed-in-atlas": "In the trash in Atlas",
    "no-access": "You cannot change the document already there",
  } satisfies Record<MarkdownImportReason, string>,
  noMarkdown: "There is no Markdown file to import.",
  tooManyFiles: "A folder import takes at most 1,000 Markdown files.",
  tooLarge: "A folder import takes at most 50 MB.",
  sameName: (name: string) =>
    `Two files differ only in capital letters: “${name}”. Rename one and try again.`,
  oneDrop: "Drop one folder or one .zip file at a time.",
  planChanged:
    "The files or the folder changed since the check. Check again before importing.",
  imported: (count: number, folder: string) =>
    count === 1
      ? `Imported 1 file into “${folder}”`
      : `Imported ${count} files into “${folder}”`,
  importedDetail: (created: number, updated: number, unchanged: number) =>
    `${created} new, ${updated} updated, ${unchanged} unchanged.`,
  failedOne: (path: string) => `Could not import “${path}”`,
  failedMany: (count: number) => `${count} files could not be imported`,
} as const;

/** Every word of Replace from Markdown… in a document's title menu. */
export const REPLACE_MARKDOWN_LABELS = {
  title: (file: string) => `Replace this document's text with “${file}”?`,
  description:
    "The current text stays in history. Nothing changes if you cancel.",
  confirm: "Replace text",
  summary: (file: string) => `Replaced from “${file}”`,
  notUtf8: (file: string) => `“${file}” is not UTF-8 text.`,
  tooLarge: "This file is larger than a document can be (2 MB).",
  unsaved: "Save or discard your open edits first, then replace the text.",
} as const;

// ── Review model ────────────────────────────────────────────────────────────────────────

export type ReviewTileKey = keyof typeof MARKDOWN_IMPORT_LABELS.tiles;
export const REVIEW_TILE_KEYS: readonly ReviewTileKey[] = [
  "new",
  "updated",
  "unchanged",
  "skipped",
  "linksToFix",
];

export interface ReviewTile {
  key: ReviewTileKey;
  label: string;
  count: number;
}

/** The five count tiles, in their fixed order, from the server's summary. */
export function reviewTiles(plan: MarkdownImport): ReviewTile[] {
  return REVIEW_TILE_KEYS.map((key) => ({
    key,
    label: MARKDOWN_IMPORT_LABELS.tiles[key],
    count: plan.summary[key],
  }));
}

/** The tile open first: the first one with anything in it, else New. */
export function firstTile(plan: MarkdownImport): ReviewTileKey {
  return reviewTiles(plan).find((tile) => tile.count > 0)?.key ?? "new";
}

const TILE_ACTION: Record<
  Exclude<ReviewTileKey, "linksToFix">,
  MarkdownImportAction
> = {
  new: "create",
  updated: "update",
  unchanged: "unchanged",
  skipped: "skip",
};

export interface ReviewRow {
  path: string;
  title: string | null;
  reason: string | null;
  needsFixing: boolean;
  changedInAtlas: boolean;
  links: string[];
}

/** The list under one tile: path, title, the reason in plain words, flags and links to fix. */
export function reviewRows(
  plan: MarkdownImport,
  tile: ReviewTileKey,
): ReviewRow[] {
  const items =
    tile === "linksToFix"
      ? plan.items.filter((item) => item.linksToFix.length > 0)
      : plan.items.filter((item) => item.action === TILE_ACTION[tile]);
  return items.map((item) => ({
    path: item.path,
    title: item.title ?? null,
    reason: item.reason ? MARKDOWN_IMPORT_LABELS.reasons[item.reason] : null,
    needsFixing:
      item.needsFixing === true || item.visibility === "private-draft",
    changedInAtlas: item.changedInAtlas === true,
    links: item.linksToFix.map((link) =>
      MARKDOWN_IMPORT_LABELS.link(link.target, link.line),
    ),
  }));
}

/** Whether Import would change anything: something new or updated. */
export function hasChanges(plan: MarkdownImport): boolean {
  return plan.summary.new + plan.summary.updated > 0;
}

/** The toasts after Import: a success line and, when any file failed, an error. */
export function importReport(
  plan: MarkdownImport,
  folder: string,
): {
  success: { title: string; description: string } | null;
  failure: { title: string; description: string } | null;
} {
  const results = plan.results ?? [];
  const count = (kind: MarkdownImportResultKind) =>
    results.filter((r) => r.result === kind).length;
  const created = count("created");
  const updated = count("updated");
  const failed = results.filter((r) => r.result === "failed");
  const only = failed.length === 1 ? failed[0] : undefined;
  return {
    success:
      created + updated > 0
        ? {
            title: MARKDOWN_IMPORT_LABELS.imported(created + updated, folder),
            description: MARKDOWN_IMPORT_LABELS.importedDetail(
              created,
              updated,
              count("unchanged"),
            ),
          }
        : null,
    failure:
      failed.length === 0
        ? null
        : {
            title: only
              ? MARKDOWN_IMPORT_LABELS.failedOne(only.path)
              : MARKDOWN_IMPORT_LABELS.failedMany(failed.length),
            description: failed.map((r) => r.path).join(", "),
          },
  };
}

// ── The upload: a dropped folder, a dropped or chosen .zip ──────────────────────────────

/**
 * Owner decision 2026-10-27: at most 1,000 Markdown files and 50 MB per import. The server
 * counts as the client does here: an `index.md` or `log.md` is not counted, nor are the bytes
 * of a file it skips as too large (over 2 MB); its answer decides.
 */
export const MARKDOWN_IMPORT_MAX_FILES = 1000;
export const MARKDOWN_IMPORT_MAX_BYTES = 50_000_000;
const MARKDOWN_FILE_MAX_BYTES = 2_000_000;
/** The most `otherFiles` paths the server takes, each at most this many UTF-8 bytes. */
export const MARKDOWN_IMPORT_MAX_OTHER_FILES = 5000;
const OTHER_PATH_MAX_BYTES = 1024;

const MARKDOWN = /\.md$/i;
const ZIP = /\.zip$/i;

export function isMarkdownPath(name: string): boolean {
  return MARKDOWN.test(name);
}

export function isZipName(name: string): boolean {
  return ZIP.test(name);
}

/**
 * What every import ignores without listing it, as the server does: anything below a folder or
 * named with a leading dot (`.git`, `.obsidian`, `.DS_Store`) and a zip's `__MACOSX` folder.
 */
export function isJunkPath(path: string): boolean {
  const segments = path.split("/");
  return segments[0] === "__MACOSX" || segments.some((s) => s.startsWith("."));
}

/** Whether a `.md` file counts against the 1,000-file limit: generated index and log pages do not. */
function countsAsMarkdown(path: string): boolean {
  const base = path.split("/").at(-1)!.toLowerCase();
  return base !== "index.md" && base !== "log.md";
}

/** A path the server takes in `otherFiles`: no backslash, control character or empty segment. */
function sendablePath(path: string): boolean {
  if (new TextEncoder().encode(path).byteLength > OTHER_PATH_MAX_BYTES)
    return false;
  if (
    path.includes("\\") ||
    [...path].some((ch) => ch.codePointAt(0)! < 32 || ch === "\u007f")
  )
    return false;
  return path.split("/").every((s) => s !== "" && s !== "." && s !== "..");
}

/** The part of `FileSystemEntry` the walk reads, so tests can hand in plain objects. */
export interface DroppedEntry {
  name: string;
  isFile: boolean;
  isDirectory: boolean;
}
export interface DroppedFileEntry extends DroppedEntry {
  file(success: (file: File) => void, failure?: (error: unknown) => void): void;
}
export interface DroppedDirectoryEntry extends DroppedEntry {
  createReader(): {
    readEntries(
      success: (entries: DroppedEntry[]) => void,
      failure?: (error: unknown) => void,
    ): void;
  };
}

export interface WalkedFiles {
  markdown: { path: string; file: File }[];
  others: string[];
}

function fileOf(entry: DroppedFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

/** Every child of a directory: `readEntries` answers in batches until it answers empty. */
async function childrenOf(
  entry: DroppedDirectoryEntry,
): Promise<DroppedEntry[]> {
  const reader = entry.createReader();
  const all: DroppedEntry[] = [];
  for (;;) {
    const batch = await new Promise<DroppedEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject),
    );
    if (batch.length === 0) return all;
    all.push(...batch);
  }
}

/**
 * Walk dropped entries into the `.md` files to zip and the relative paths of every other file.
 * A dropped folder's own name stays the first path segment; paths use `/`.
 */
export async function walkDroppedEntries(
  entries: readonly DroppedEntry[],
): Promise<WalkedFiles> {
  const walked: WalkedFiles = { markdown: [], others: [] };
  const visit = async (entry: DroppedEntry, prefix: string): Promise<void> => {
    const at = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (isJunkPath(at)) return;
    if (entry.isDirectory) {
      const children = await childrenOf(entry as DroppedDirectoryEntry);
      for (const child of children) await visit(child, at);
    } else if (entry.isFile) {
      if (isMarkdownPath(entry.name))
        walked.markdown.push({
          path: at,
          file: await fileOf(entry as DroppedFileEntry),
        });
      else walked.others.push(at);
    }
  };
  for (const entry of entries) await visit(entry, "");
  return walked;
}

/** What one preview or apply sends: the zip and, for a dropped folder, the other files' paths. */
export interface ImportUpload {
  file: Blob;
  fileName: string;
  otherFiles: string[];
}

/** A refusal before anything is sent, in plain words. */
export class ImportUploadError extends Error {
  override readonly name = "ImportUploadError";
}

const UPLOAD_DATE = new Date(Date.UTC(2026, 0, 1));

/**
 * The zip of a walked folder's `.md` files; refuses an empty, too large or clashing set. The
 * other files' paths go along for the review's Skipped list: those the server cannot take are
 * left out, and past 5,000 the rest are not listed.
 */
export async function zipWalkedFiles(
  walked: WalkedFiles,
): Promise<ImportUpload> {
  if (walked.markdown.length === 0)
    throw new ImportUploadError(MARKDOWN_IMPORT_LABELS.noMarkdown);
  const counted = walked.markdown.filter((m) => countsAsMarkdown(m.path));
  if (counted.length > MARKDOWN_IMPORT_MAX_FILES)
    throw new ImportUploadError(MARKDOWN_IMPORT_LABELS.tooManyFiles);
  const bytes = counted
    .filter((m) => m.file.size <= MARKDOWN_FILE_MAX_BYTES)
    .reduce((sum, m) => sum + m.file.size, 0);
  if (bytes > MARKDOWN_IMPORT_MAX_BYTES)
    throw new ImportUploadError(MARKDOWN_IMPORT_LABELS.tooLarge);
  const zipped = new Set(walked.markdown.map((m) => m.path));
  const otherFiles = [
    ...new Set(
      walked.others.filter((path) => !zipped.has(path) && sendablePath(path)),
    ),
  ].slice(0, MARKDOWN_IMPORT_MAX_OTHER_FILES);
  const entries: ZipEntry[] = [];
  for (const m of walked.markdown)
    entries.push({
      name: m.path,
      data: new Uint8Array(await m.file.arrayBuffer()),
    });
  try {
    return {
      file: zipBlob(entries, { date: UPLOAD_DATE }),
      fileName: `${walked.markdown[0]!.path.split("/")[0] || "import"}.zip`,
      otherFiles,
    };
  } catch (error) {
    if (error instanceof ZipNameError)
      throw new ImportUploadError(
        MARKDOWN_IMPORT_LABELS.sameName(error.message),
      );
    if (error instanceof ZipLimitError)
      throw new ImportUploadError(MARKDOWN_IMPORT_LABELS.tooLarge);
    throw error;
  }
}

/** A dropped or chosen .zip, sent as it is. */
export function zipUpload(file: File): ImportUpload {
  if (file.size > MARKDOWN_IMPORT_MAX_BYTES)
    throw new ImportUploadError(MARKDOWN_IMPORT_LABELS.tooLarge);
  return { file, fileName: file.name, otherFiles: [] };
}

/**
 * The upload of one drop: a single `.zip` file goes as it is; anything else (folders, loose
 * files) is walked and its `.md` files zipped.
 */
export async function uploadOfDrop(
  entries: readonly DroppedEntry[],
): Promise<ImportUpload> {
  const only = entries.length === 1 ? entries[0] : undefined;
  if (only?.isFile && isZipName(only.name))
    return zipUpload(await fileOf(only as DroppedFileEntry));
  if (entries.some((entry) => entry.isFile && isZipName(entry.name)))
    throw new ImportUploadError(MARKDOWN_IMPORT_LABELS.oneDrop);
  return zipWalkedFiles(await walkDroppedEntries(entries));
}

/** The multipart body of one request (contract fields `mode`, `expectedPlanDigest`, `otherFiles`, `file`). */
export function markdownImportForm(
  upload: ImportUpload,
  mode: "preview" | "apply",
  expectedPlanDigest?: string,
): FormData {
  const form = new FormData();
  form.append("mode", mode);
  if (mode === "apply") {
    if (!expectedPlanDigest) throw new Error("apply needs the plan digest");
    form.append("expectedPlanDigest", expectedPlanDigest);
  }
  if (upload.otherFiles.length > 0)
    form.append("otherFiles", JSON.stringify(upload.otherFiles));
  form.append("file", upload.file, upload.fileName);
  return form;
}
