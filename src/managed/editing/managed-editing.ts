/**
 * Editing a managed diagram in the browser (owner decisions of 2026-10-05: browser editing
 * comes before the first hosted pilot, and it autosaves on change). The
 * editor, its undo history and the canvas stay the local ones: the document's head revision
 * is opened in the shared text store (`state/diagram-store.ts`) under a reserved path, and
 * every settled change becomes a new revision (`POST /documents/{id}/revisions` under the
 * document If-Match). Every save stays in history; nothing here rewrites an earlier revision.
 * DG-122 B (owner decision): a save converts a nested zone's legacy `direction` into the
 * relative `flow` key (`flowOnSave`) when that draws the same; after the person's own change the
 * editor then shows exactly what was stored. Opening, reading and conflicts never convert.
 * DG-137: a save also gives id-less story steps (diagrams, components) and headings (documents)
 * stable ids (`prepare`); the editor takes them into the undo step of the change that caused
 * the save, and after an undo or redo the session sends them without writing them back.
 *
 * DG-136: a document of kind `doc` is Markdown. Its text lives in its own text store (the
 * `markdown` binding; the diagram store never holds it) and is saved as typed, except that DG-137 gives id-less headings an id: none of
 * the YAML steps above (`flowOnSave`, `declaredVersion`, the broken-YAML refusal, reference
 * pins) ever runs on it. Its schema version is always "1"; the server inspects its front
 * matter and answers with the revision's diagnostics. `saveCodec` holds the per-kind rules.
 *
 * React-free and clock-free so its rules are testable: the browser binds it to the text store
 * and the managed client in `use-managed-editing.ts`.
 */
import { parseArchYaml } from "../../spec/dialect/parse";
import {
  addStoryStepIds,
  storyStepIdsOf,
} from "../../spec/dialect/story-step-ids";
import { flowFromDirectionText } from "../../spec/dialect/upgrade";
import { createStore, type Store } from "../../state/create-store";
import { reportLockedSave } from "../../presence/lock-client"; // DG-204
import type { DiagramDependencySelection, ManagedClient } from "../client";
import { isManagedApiError, managedErrorMessage } from "../client";
import type {
  DocumentKind,
  ManagedDocument,
  ManagedRevision,
  RefusedProblem,
} from "../guards";
import { managedPath } from "../../state/managed-path";
import { prepareMarkdownForSave } from "../../../server/managed/document-heading-ids.mjs";
import {
  addStoryIds,
  envelopeIdsOf,
} from "../../../server/managed/story-ids.mjs";
import {
  addPresentationIds,
  parsePresentation,
  presentationIdsOf,
} from "../../../server/managed/story-source.mjs";
import {
  createReturnLedger,
  noteThings,
  thingsOf,
} from "../../whiteboard/returned-things";
import type { KeptEdit } from "./kept-edits";

export { moveHeadingIdsToEnd } from "../../../server/managed/document-heading-ids.mjs";

/** The text store path of an open managed document (never a workspace file path). */
export { MANAGED_PATH_PREFIX, managedPath } from "../../state/managed-path";

/** The server's SaveRevision source limit (UTF-8 bytes), checked before sending. */
export const MAX_SOURCE_BYTES = 2_000_000;

/**
 * DG-136: the most UTF-8 bytes one revision of a kind may hold, as the server's kind registry
 * (`server/managed/asset-kinds.mjs` `maxBytes`) says; a test keeps the two equal.
 */
const MAX_BYTES: Readonly<Record<DocumentKind, number>> = Object.freeze({
  diagram: MAX_SOURCE_BYTES,
  component: MAX_SOURCE_BYTES,
  "catalog-entry": MAX_SOURCE_BYTES,
  doc: MAX_SOURCE_BYTES,
  image: 8000,
  story: MAX_SOURCE_BYTES,
  "story-template": MAX_SOURCE_BYTES,
  // DG-260: a profile descriptor (RS-22 §1, RS-23 §1).
  project: 16_000,
  product: 16_000,
  // DG-320: the design kinds (server registry maxBytes).
  theme: 512_000,
  "document-design": 512_000,
  // DG-533: a whiteboard (server registry maxBytes).
  whiteboard: MAX_SOURCE_BYTES,
  // DG-554: a chart (server registry maxBytes, the format's own byte limit).
  chart: 1_000_000,
  // DG-547: a theme package (server registry maxBytes).
  "design-package": 64_000,
  // DG-584: a table's definition (server registry maxBytes).
  table: 1_000_000,
  // DG-587: a workbook's own text, without its tables (the same).
  workbook: 1_000_000,
  // DG-590: a form's text (server registry maxBytes).
  form: 1_000_000,
});

export function maxSourceBytes(kind: DocumentKind): number {
  return MAX_BYTES[kind];
}

/**
 * DG-136: how a kind's revision text is written. `markdown` for a document (the server
 * registry's `format: "markdown"`), `yaml` for diagrams, components and catalog entries. The
 * document page chooses its workspace by it, and the editing session its text store and codec.
 */
export type SourceFormat = "yaml" | "markdown" | "descriptor";

export function sourceFormat(kind: DocumentKind): SourceFormat {
  // DG-260: a Project's profile is a YAML descriptor too, held as plain text; so is a Product's
  // (DG-256). DG-326: a theme's and a document design's text as well: nothing of the diagram
  // pipeline reads it, and a draft of one is edited as its file until the visual editors land.
  // DG-533: a whiteboard's board too: the board view reads it, never the diagram pipeline.
  if (
    kind === "image" ||
    kind === "project" ||
    kind === "product" ||
    kind === "theme" ||
    kind === "document-design" ||
    kind === "whiteboard" ||
    // DG-554: a chart's source too: the chart view reads it.
    kind === "chart" ||
    // DG-547: a theme package's YAML too: nothing of the diagram pipeline reads it.
    kind === "design-package" ||
    // DG-587: a workbook's too: its page reads it.
    kind === "workbook" ||
    // DG-590: a form's too: it is no diagram.
    kind === "form"
  )
    return "descriptor";
  // DG-221: a story's slides and a story template's manifest are held as plain text, so
  // nothing of the diagram pipeline reads them; DG-225 gives them their own workspace.
  if (kind === "story" || kind === "story-template") return "markdown";
  return kind === "doc" ? "markdown" : "yaml";
}

/**
 * Whether a kind's text is held in the Markdown text store (never the diagram store): a
 * Markdown document and, DG-145, an Image asset's YAML descriptor. Nothing of the diagram
 * pipeline (compile, layout, references) ever reads either.
 */
export function heldAsPlainText(kind: DocumentKind): boolean {
  return sourceFormat(kind) !== "yaml";
}

/** The schema version of every document revision (the server registry's `schemaVersion`). */
export const DOCUMENT_SCHEMA_VERSION = "1";

export const EDITING_LABELS = {
  summary: "Edited in Atlas",
  tooLarge: "This diagram is larger than 2 MB, so it cannot be saved.",
  yamlBroken:
    "A shared diagram is saved only while its YAML is valid. Fix the YAML errors and it saves again.",
  refused:
    "A shared diagram is saved only while it has no problems. Fix them and it saves again.",
  gone: "This diagram was moved to Trash, or you no longer have access to it.",
  forbidden: "You can no longer edit this diagram.",
  unexpected: "The changes could not be saved.",
} as const;

/** DG-136: the same messages for a Markdown document. */
export const DOCUMENT_EDITING_LABELS = {
  ...EDITING_LABELS,
  tooLarge: "This document is larger than 2 MB, so it cannot be saved.",
  refused:
    "A shared document is saved only while it has no problems. Fix its front matter and it saves again.",
  gone: "This document was moved to Trash, or you no longer have access to it.",
  forbidden: "You can no longer edit this document.",
} as const;

/**
 * The same messages for a story. A refused save's own reason comes from the server
 * (`refusedStoryReason`); `refused` is what is left when it names none.
 */
export const STORY_EDITING_LABELS = {
  ...EDITING_LABELS,
  tooLarge: "This story is larger than 2 MB, so it cannot be saved.",
  refused:
    "A shared story is saved only while it has no problems. Fix them and it saves again.",
  gone: "This story was moved to Trash, or you no longer have access to it.",
  forbidden: "You can no longer edit this story.",
} as const;

/** DG-145: the same messages for an Image asset's descriptor. */
export const IMAGE_EDITING_LABELS = {
  ...EDITING_LABELS,
  tooLarge:
    "This image's description is larger than 8,000 bytes, so it cannot be saved.",
  refused:
    "An image's description is saved only while it has no problems. Fix them and it saves again.",
  gone: "This image was moved to Trash, or you no longer have access to it.",
  forbidden: "You can no longer edit this image.",
} as const;

/** DG-555: the same messages for a chart. */
export const CHART_EDITING_LABELS = {
  ...EDITING_LABELS,
  tooLarge: "This chart is larger than 1,000,000 bytes, so it cannot be saved.",
  refused:
    "A chart is saved only while it has no problems. Fix them and it saves again.",
  gone: "This chart was moved to Trash, or you no longer have access to it.",
  forbidden: "You can no longer edit this chart.",
} as const;

/** DG-260: the same messages for a Project's profile descriptor. */
export const PROJECT_EDITING_LABELS = {
  ...EDITING_LABELS,
  tooLarge:
    "This project's profile is larger than 16,000 bytes, so it cannot be saved.",
  refused:
    "A project's profile is saved only while it has no problems. Fix them and it saves again.",
  gone: "This project was moved to Trash, or you no longer have access to it.",
  forbidden: "You can no longer edit this project.",
} as const;

/** DG-256: the same messages for a Product's file. */
/** DG-326: the same strings for a design's file (a theme, a document design). */
export const DESIGN_EDITING_LABELS = {
  ...EDITING_LABELS,
  tooLarge:
    "This design file is larger than 512,000 bytes, so it cannot be saved.",
  refused:
    "A design file is saved only while it has no problems. Fix them and it saves again.",
  gone: "This design was moved to Trash, or you no longer have access to it.",
  forbidden: "You can no longer edit this design.",
} as const;

/** DG-547: the same messages for a theme package's smaller file. */
export const PACKAGE_EDITING_LABELS = {
  ...DESIGN_EDITING_LABELS,
  tooLarge:
    "This theme package file is larger than 64,000 bytes, so it cannot be saved.",
} as const;

export const PRODUCT_EDITING_LABELS = {
  ...EDITING_LABELS,
  tooLarge:
    "This product file is larger than 16,000 bytes, so it cannot be saved.",
  refused:
    "A product file is saved only while it has no problems. Fix them and it saves again.",
  gone: "This product was moved to Trash, or you no longer have access to it.",
  forbidden: "You can no longer edit this product.",
} as const;

/**
 * DG-534: the same messages for a whiteboard. `unexpected` is the failure banner's reason line
 * and `forbidden` the editing-stopped body, both as the item words them.
 */
export const WHITEBOARD_EDITING_LABELS = {
  ...EDITING_LABELS,
  tooLarge: "This whiteboard is larger than 2 MB, so it cannot be saved.",
  refused:
    "A whiteboard is saved only while it has no problems. Fix them and it saves again.",
  gone: "This whiteboard was moved to Trash, or you no longer have access to it.",
  forbidden: "You no longer have edit access to this whiteboard.",
  unexpected:
    "This whiteboard could not be saved. Your changes are still here.",
} as const;

export type EditingLabels = {
  readonly [K in keyof typeof EDITING_LABELS]: string;
};

/** The save messages of a kind: a document's name it as a document. */
export function editingLabels(kind: DocumentKind): EditingLabels {
  if (kind === "project") return PROJECT_EDITING_LABELS;
  if (kind === "product") return PRODUCT_EDITING_LABELS;
  if (kind === "theme" || kind === "document-design")
    return DESIGN_EDITING_LABELS;
  if (kind === "design-package") return PACKAGE_EDITING_LABELS;
  if (kind === "story") return STORY_EDITING_LABELS;
  if (kind === "chart") return CHART_EDITING_LABELS;
  if (kind === "whiteboard") return WHITEBOARD_EDITING_LABELS;
  const format = sourceFormat(kind);
  if (format === "descriptor") return IMAGE_EDITING_LABELS;
  return format === "markdown" ? DOCUMENT_EDITING_LABELS : EDITING_LABELS;
}

export interface EditingLoaded {
  document: ManagedDocument;
  etag: string;
  head: ManagedRevision;
}

export type SaveStatus =
  /** The text is the head revision's. */
  | { kind: "saved" }
  /** Edited; a save follows when typing pauses. */
  | { kind: "pending" }
  | { kind: "saving" }
  /** A shared diagram the server (or the YAML parser) refuses; the next change tries again. */
  | {
      kind: "invalid";
      message: string;
      /** What the server said each problem is about, for a surface to open it. */
      problems?: readonly RefusedProblem[];
    }
  /** Not saved (network, session, size); the next change or Retry tries again. */
  | { kind: "failed"; message: string }
  /** Someone saved meanwhile. The text is kept, autosave pauses until the person decides. */
  | { kind: "conflict"; theirs: ManagedRevision }
  /** The document is gone or no longer writable: nothing more is sent. */
  | { kind: "read-only"; message: string };

export interface EditingState {
  documentId: string | null;
  /** The document, its ETag and head revision as the server last acknowledged them. */
  loaded: EditingLoaded | null;
  /** The head revision's text: what the server has. */
  savedText: string;
  status: SaveStatus;
}

/** The text store as this module uses it (the browser binds `diagram-store.ts`). */
export interface EditedText {
  get(): { text: string; path: string | null };
  subscribe(listener: () => void): () => void;
  /** A different document: new text, new undo history, new canvas. */
  load(text: string, path: string): void;
  /** The server has `text` now (the unload guard and dirty marks read it). */
  markPersisted(text: string): void;
  /** Take the server's text as one undo step, marked as saved. */
  replace(text: string): void;
  /**
   * Take `text` (the text a save is about to send) WITHOUT marking it saved: only
   * `markPersisted`, after the server accepts, does that. DG-137 (owner decision 2026-10-15): a
   * source editor showing the text takes it into the undo step of the change that caused the
   * save (never a step of its own) and keeps the cursor in the person's text, in front of an
   * id inserted where it stands (`editor-write-back.ts`).
   */
  rewrite(text: string): void;
  /**
   * DG-137: true while the text shown came from an undo or redo in its source editor. A save
   * then sends ids without writing them into the editor (`rewrite`), so the next undo goes on
   * taking back the person's own steps. Absent when the store cannot tell: a save writes back.
   */
  undone?(): boolean;
  /** Editors with deferred changes commit them; false when one cannot. */
  flush(): boolean;
}

export interface Timers {
  set(callback: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface ManagedEditingOptions {
  client: () => ManagedClient;
  /** The text store of YAML documents (diagrams, components, catalog entries). */
  text: EditedText;
  /**
   * DG-136: the text store of Markdown documents (kind `doc`). Defaults to `text`; the
   * browser binds a store of its own so Markdown never reaches the diagram compiler.
   */
  markdown?: EditedText;
  /** Autosave delay after the last change. */
  delayMs: number;
  timers?: Timers;
  /**
   * DG-110 step 4: the pins a save of `yaml` adds for `ws/` references its parent revision does
   * not pin yet (`hosted-references.ts`). Sent as `addedDependencySelections` only when not
   * empty; the server keeps every inherited pin. A rejection fails the save like a send error.
   */
  addedPins?: (
    yaml: string,
    loaded: EditingLoaded,
  ) => Promise<DiagramDependencySelection[]>;
  /**
   * DG-278: the text kept in this browser when the session ended (`kept-edits.ts`). Opening that
   * document takes it back as unsaved changes; a successful save of it clears what is kept.
   */
  kept?: {
    take(documentId: string): KeptEdit | null;
    clear(documentId: string): void;
  };
  /**
   * DG-534: a new retry key (a canonical UUID) for a save request. Defaults to
   * `crypto.randomUUID`; tests pass a counter.
   */
  retryKey?: () => string;
  /**
   * DG-534 (E9): the signed-in person's subject ID, as a revision's `actorId` names them, or null
   * when unknown. Without it no newer head counts as this editor's own save.
   */
  person?: () => string | null;
}

/**
 * DG-534: the back-off before a whiteboard's next automatic save after `failures` consecutive
 * transient failures: 1 s, 2 s, 4 s, ... at most 30 s.
 */
export function retryDelayMs(failures: number): number {
  return Math.min(1000 * 2 ** Math.max(0, failures - 1), 30_000);
}

/** DG-534: after this many consecutive failures a whiteboard's save shows the failure banner. */
export const FAILURES_BEFORE_BANNER = 3;

/** DG-534 (E9): how many unanswered saves the editor remembers (see `unanswered`). */
const UNANSWERED_KEPT = 8;

/** Edits of one document that could not be saved before another document was asked for. */
export interface UnsavedElsewhere {
  documentId: string;
  title: string;
  status: SaveStatus;
}

const SETTLED = { kind: "saved" } as const satisfies SaveStatus;

/** The `diagram:` value the YAML declares, or null when it cannot be read. */
export function declaredVersion(yaml: string): string | null {
  let raw: unknown;
  try {
    raw = parseArchYaml(yaml).raw;
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = (raw as Record<string, unknown>).diagram;
  return value === undefined || value === null ? null : String(value);
}

/**
 * DG-122 B: the text a save stores. A nested zone `direction` becomes the relative `flow` key
 * when every zone keeps its effective direction and the issues stay the same
 * (`flowFromDirectionText`); anything else, broken YAML included, is returned unchanged.
 * Pure and idempotent; only the converted `direction:` lines differ, and the line count never
 * changes.
 */
export function flowOnSave(yaml: string): string {
  if (!yaml.includes("direction")) return yaml;
  try {
    return flowFromDirectionText(yaml).text;
  } catch {
    return yaml;
  }
}

/** Key order does not count: the text of a value, mappings with sorted keys. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    typeof v === "object" && v !== null && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : v,
  );
}

function countBy(keys: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
  return counts;
}

/** The typed story's steps without an `id` key, as written. */
function typedIdlessSteps(typed: string): Record<string, unknown>[] {
  const raw = parseArchYaml(typed).raw as {
    story?: { steps?: unknown };
  } | null;
  const steps = raw?.story?.steps;
  return Array.isArray(steps)
    ? steps.filter(
        (s): s is Record<string, unknown> =>
          typeof s === "object" && s !== null && !("id" in s),
      )
    : [];
}

/**
 * DG-137: the story step ids the head text has and the typed text lost, as a `reuseId` for
 * `addStoryStepIds`: an id-less step gets one back only when its content, apart from the `id`,
 * is that of the head step and the match is unique; each lost id is given once. Accepted: an
 * edit inside a step within the same autosave delay as the undo changes its content, so that
 * step gets a fresh id.
 */
function lostStepIds(
  typed: string,
  head: string,
): (step: Record<string, unknown>) => string | undefined {
  const kept = new Set(storyStepIdsOf(typed).ids);
  const lost: { id: string; content: string }[] = [];
  const raw = parseArchYaml(head).raw as {
    story?: { steps?: unknown };
  } | null;
  const steps = raw?.story?.steps;
  if (Array.isArray(steps))
    for (const step of steps) {
      if (typeof step !== "object" || step === null) continue;
      const { id, ...rest } = step as Record<string, unknown>;
      if (typeof id === "string" && !kept.has(id))
        lost.push({ id, content: canonical(rest) });
    }
  // Only a unique match gives an id back: one lost step and one id-less step with this content.
  const idless = countBy(typedIdlessSteps(typed).map(canonical));
  return (step) => {
    const content = canonical(step);
    if (idless.get(content) !== 1) return undefined;
    const matches = lost.filter((entry) => entry.content === content);
    return matches.length === 1 ? matches[0]?.id : undefined;
  };
}

/**
 * DG-136: what a save does with a kind's text. YAML kinds keep every rule they had; a Markdown
 * document is stored exactly as typed (CRLF, a byte order mark and trailing spaces included).
 */
export interface SaveCodec {
  /**
   * The pure, repeatable part of what a save stores for the typed text. Comparisons with the
   * server's text (dirty, "already saved") use it; it never adds an id.
   */
  stored(typed: string): string;
  /**
   * DG-137: the text a save sends: `stored(typed)` plus the ids it gives id-less story steps
   * (diagrams, components), headings (documents) or slides and envelope elements (stories).
   * Random, so it is called once per save, at
   * send time; the editor takes the result before the request (after an undo or redo the
   * session remembers it for the text shown instead), so a retry sends it unchanged.
   * A writer that throws leaves the text as `stored` produced it: a save never fails because
   * of it. `head` is the server's text: an id it has that the typed text lost (an undo of the
   * id edit) goes back to the same step or heading, never to another. A story has no such
   * mapping: an id the head has is never given again.
   */
  prepare(typed: string, head?: string): string;
  /** The `schemaVersion` a save sends with `stored`. */
  schemaVersion(stored: string, head: ManagedRevision): string;
  /** Why a shared document's text is not sent at all, or null to send it. */
  sharedRefusal(stored: string): string | null;
  /** Whether a save looks for newly typed `ws/` references to pin. */
  pins: boolean;
}

const YAML_CODEC: SaveCodec = Object.freeze({
  stored: flowOnSave,
  prepare: flowOnSave,
  schemaVersion: (yaml: string, head: ManagedRevision) =>
    declaredVersion(yaml) ?? head.schemaVersion,
  sharedRefusal: (yaml: string) =>
    declaredVersion(yaml) === null ? EDITING_LABELS.yamlBroken : null,
  pins: true,
});

/**
 * DG-137: diagrams and components also give id-less story steps an id (never a catalog entry).
 * A new id is never one the head has: an id the typed text lost goes back to its own step or
 * nowhere, even when the random source happens to draw it again.
 */
const STORY_CODEC: SaveCodec = Object.freeze({
  ...YAML_CODEC,
  prepare(typed: string, head?: string) {
    const flowed = flowOnSave(typed);
    try {
      return addStoryStepIds(flowed, {
        reuseId: head === undefined ? undefined : lostStepIds(flowed, head),
        reserved: head === undefined ? [] : storyStepIdsOf(head).ids,
      }).text;
    } catch {
      return flowed;
    }
  },
});

/**
 * DG-145: an Image asset's descriptor is YAML text stored exactly as typed. No story step ids,
 * no zone-direction conversion, no pins; the schema version is the registry's "1". The server
 * inspects the descriptor and answers with the revision's diagnostics, and a save never names
 * linked assets (the server keeps the one picture and refuses any).
 */
const IMAGE_CODEC: SaveCodec = Object.freeze({
  stored: (text: string) => text,
  prepare: (text: string) => text,
  schemaVersion: () => DOCUMENT_SCHEMA_VERSION,
  sharedRefusal: () => null,
  pins: false,
});

/** As for story steps, a new heading id is never one the head has. */
const MARKDOWN_CODEC: SaveCodec = Object.freeze({
  stored: (text: string) => text,
  prepare: prepareMarkdownForSave,
  schemaVersion: () => DOCUMENT_SCHEMA_VERSION,
  // The server inspects the front matter: a shared save it refuses comes back as `invalid`.
  sharedRefusal: () => null,
  pins: false,
});

/**
 * DG-225, DG-287: a story is stored as typed plus the documented id passes, which edit only the
 * lines of elements without an id: the slides' (a hand-typed scene's separator, a content heading,
 * a box, an embed; never a title or subtitle) and then the envelope's. A source whose front matter
 * does not read as a map (mid-typing, or broken) comes back unchanged: the slide pass would take its
 * opening `---` for a separator. A new id is never one the head has, slide or envelope.
 */
const STORY_SOURCE_CODEC: SaveCodec = Object.freeze({
  ...IMAGE_CODEC,
  prepare(typed: string, head?: string) {
    try {
      if (!parsePresentation(typed).frontMatter?.data) return typed;
      const reserved =
        head === undefined
          ? []
          : [...presentationIdsOf(head), ...envelopeIdsOf(head)];
      const slides = addPresentationIds(typed, {
        reserved: [...reserved, ...envelopeIdsOf(typed)],
      }).text;
      return addStoryIds(slides, { reserved }).text;
    } catch {
      return typed;
    }
  },
});

/**
 * Whether `current` holds nothing the server's `savedText` lacks: the same text, its conversion
 * (DG-122 B, an undone zone-direction conversion), or text whose save would only give the head's
 * ids back (DG-137, an undone id edit). Dirty marks and the reload of a newer head use it.
 */
function unedited(
  rules: SaveCodec,
  current: string,
  savedText: string,
): boolean {
  return (
    current === savedText ||
    rules.stored(current) === savedText ||
    rules.prepare(current, savedText) === savedText
  );
}

export function saveCodec(kind: DocumentKind): SaveCodec {
  // DG-260: a Project's descriptor is stored as typed; the server derives its pins
  // (`references: "follow"`), so a save names none. DG-256: a Product's too.
  // DG-225: a story template too: its `#` lines are YAML comments, and a small edit must change
  // only the lines it edits.
  // DG-326: a theme's and a document design's file too.
  // DG-533: a whiteboard's board too: a write must change no other byte (invariant 9).
  if (
    kind === "image" ||
    kind === "project" ||
    kind === "product" ||
    kind === "story-template" ||
    kind === "theme" ||
    kind === "document-design" ||
    kind === "whiteboard" ||
    // DG-554: a chart's source too.
    kind === "chart" ||
    // DG-547: a theme package's file too.
    kind === "design-package" ||
    // DG-587: a workbook's too.
    kind === "workbook" ||
    // DG-590: a form's too.
    kind === "form"
  )
    return IMAGE_CODEC;
  // DG-225: a story takes its own id passes, never a Markdown document's heading ids: its title
  // and subtitle fill slots and take no id.
  if (kind === "story") return STORY_SOURCE_CODEC;
  if (sourceFormat(kind) === "markdown") return MARKDOWN_CODEC;
  return kind === "catalog-entry" ? YAML_CODEC : STORY_CODEC;
}

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * DG-534: a failure that may pass by itself (the network, the server busy or down), so a
 * whiteboard's save tries again with back-off. A refusal (access, size, validity, a stale
 * save, the sign-in) never does, nor does any error that is not the client's: the client
 * turns a failed fetch (its TypeError) into status 0 `network`, so anything else is a fault in
 * the page, shown at once.
 */
function isTransient(error: unknown): boolean {
  if (!isManagedApiError(error)) return false;
  return (
    error.status === 0 ||
    error.code === "network" ||
    error.status === 408 ||
    error.status === 429 ||
    error.status >= 500
  );
}

function isConflict(error: unknown): boolean {
  return (
    isManagedApiError(error) &&
    (error.status === 409 ||
      error.status === 412 ||
      error.code === "conflict" ||
      error.code === "precondition-failed")
  );
}

/**
 * What the server says is wrong with a refused story or whiteboard, or a document whose refusal
 * names its problems (`storyRefusalMessage` on the server: "Content failed validation: ..."), or
 * null when its answer names nothing.
 */
export function refusedStoryReason(message: string): string | null {
  const reason = /^Content failed validation: (.+)$/s
    .exec(message)?.[1]
    ?.trim();
  return reason ? `${reason} It saves again once that is fixed.` : null;
}

/** What a failed save leaves on screen. */
function failure(
  error: unknown,
  labels: EditingLabels = EDITING_LABELS,
): SaveStatus {
  if (!isManagedApiError(error))
    return { kind: "failed", message: labels.unexpected };
  if (error.status === 404 || error.code === "not-found")
    return { kind: "read-only", message: labels.gone };
  if (error.status === 403 && error.code !== "csrf-invalid")
    return { kind: "read-only", message: labels.forbidden };
  if (error.status === 422 || error.code === "validation-failed")
    return {
      kind: "invalid",
      message:
        (labels === STORY_EDITING_LABELS ||
        labels === WHITEBOARD_EDITING_LABELS ||
        // DG-610: a diagram's answer names its problems only where it can, such as a fill colour.
        ((labels === DOCUMENT_EDITING_LABELS || labels === EDITING_LABELS) &&
          error.problems.length)
          ? refusedStoryReason(error.message)
          : null) ?? labels.refused,
      ...(error.problems.length ? { problems: error.problems } : {}),
    };
  if (error.status === 413 || error.code === "request-too-large")
    return { kind: "failed", message: labels.tooLarge };
  return { kind: "failed", message: managedErrorMessage(error) };
}

export interface ManagedEditing {
  store: Store<EditingState>;
  /**
   * Show `loaded` in the editor. The same document again (a re-read after a move, a restore
   * or a retry) keeps unsaved text; a different one replaces the text store's document.
   * `since` is `headId(id)` from when the re-read started: when one of this editor's own
   * saves landed meanwhile, the read is older than what the editor has and is ignored.
   */
  open(
    loaded: EditingLoaded,
    since?: string | null,
    applyReferences?: () => void,
  ): boolean;
  /**
   * DG-432: a newer head of the held story while it is read, not edited: its text stays in the
   * Markdown store, but a story scene draws its own diagram in the diagram store, so the editor
   * is not shown and `open` would load the story into both stores anew. The caller has checked
   * that the Markdown store still holds this document. Takes the head and its text there (as
   * `open` does for the document shown) and touches no other store. False for another document,
   * a kind held as YAML, or when `open` would refuse the same re-read.
   */
  follow(loaded: EditingLoaded, since?: string | null): boolean;
  /**
   * The open document was renamed (the sidebar's Rename…): adopt its new name and ETag so the
   * next save is not refused as stale. Ignored when another save moved the head meanwhile; the
   * save's own re-read then catches up.
   */
  renamed(document: ManagedDocument, etag: string): void;
  /** The head revision this editor last acknowledged for `documentId`, or null. */
  headId(documentId: string): string | null;
  /** Save the current text now (⌘S, Retry, leaving the page). Resolves when settled. */
  saveNow(): Promise<void>;
  /**
   * Before another document opens: save pending edits and wait. Null when nothing is left
   * unsaved, else the document whose edits would be lost.
   */
  settle(): Promise<UnsavedElsewhere | null>;
  /**
   * DG-469: the review base a save of `document` sends (`reviewBasePublicationId`), as this
   * editor's own saves send it; undefined keeps the parent revision's.
   */
  reviewBase(document: ManagedDocument): string | null | undefined;
  /** Conflict: keep my text and save it on top of theirs (theirs stays in history). */
  keepMine(): Promise<void>;
  /** Conflict: take their text (one undo step brings mine back, unsaved). */
  useTheirs(): void;
  /** True while the text differs from what the server has. */
  dirty(): boolean;
  /**
   * DG-278: the open document's unsaved text, to keep when the session ends. Null when nothing
   * is unsaved; undefined when a document is held but not shown, so its text cannot be read.
   */
  unsaved(options?: {
    /** DG-541: false reads the text as it stands, without ending a text being typed. */
    flush?: boolean;
  }): KeptEdit | null | undefined;
  /**
   * DG-541: puts `edit` into the open document as its unsaved text: edits a closed tab left on
   * this device, or a board with deleted objects brought back. Made on another head, it becomes
   * the ordinary conflict and nothing is sent until the person decides. False, and nothing
   * changes, while this document is not the one shown, has unsaved text of its own or is saving.
   */
  recover(edit: KeptEdit): boolean;
  /** DG-136: the text store holding the open document (the Markdown one for a `doc`). */
  heldText(): EditedText;
  /**
   * "Close without saving": let go of the document and drop its unsaved edits in memory.
   * Nothing is sent; a save already in flight is ignored when it answers.
   */
  discard(): void;
  /** Detach a clean binding before read-only text hydration; return edits that would be lost. */
  releaseForReadOnly(): UnsavedElsewhere | null;
  dispose(): void;
  /**
   * DG-139: hold autosave while Atlas's reference picker is open (the text then holds a
   * half-typed query, which a shared document's save would have refused). While any hold is
   * active a debounced save is not sent and the status stays `pending`; an explicit save
   * (`saveNow`, `settle`, "Keep mine") still goes. Returns the release, safe to call more than
   * once: when the last hold goes and the text still differs from the server's, the normal
   * debounced save is scheduled once. Opening another document, `discard` and `dispose` drop
   * every hold, and a dropped hold's release does nothing.
   */
  holdAutosave(): () => void;
  /**
   * DG-151: hold every save while an image uploads, an explicit one too: the server refuses an
   * upload whose document moved on, and any save moves it on. It holds autosave as
   * `holdAutosave` does; an explicit save (`saveNow`, `settle`, "Keep mine") asked for meanwhile
   * shows `saving` and waits, with no time limit of its own, then goes once when the last hold
   * is released. Opening another document, `discard` and `dispose` drop every hold, and the
   * waiting save then resolves without sending.
   */
  holdSaves(): () => void;
  /**
   * DG-139: resolves once no save is in flight, including a save that one in flight starts when
   * it settles (a Cmd/Ctrl+S during it). Starts no save itself. An image upload waits for it, so
   * it reads the document after the save, not before (the server refuses an upload whose
   * document moved on).
   */
  idle(): Promise<void>;
}

export function createManagedEditing({
  client,
  text,
  markdown = text,
  delayMs,
  addedPins,
  kept,
  retryKey = () => globalThis.crypto.randomUUID(),
  person = () => null,
  timers = {
    set: (callback, ms) => setTimeout(callback, ms),
    clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  },
}: ManagedEditingOptions): ManagedEditing {
  const store = createStore<EditingState>({
    documentId: null,
    loaded: null,
    savedText: "",
    status: SETTLED,
  });
  let timer: unknown = undefined;
  let inFlight: Promise<void> | null = null;
  /** A change (or ⌘S) arrived while a save was in flight. */
  let again: "debounced" | "now" | null = null;
  /** DG-139: the active autosave holds (`holdAutosave`); a debounced save waits while any is. */
  const holds = new Set<object>();
  /** DG-151: the holds that keep explicit saves from sending too (`holdSaves`). */
  const saveHolds = new Set<object>();
  /** DG-151: an explicit save asked for during a save hold; `go(true)` sends it. */
  let waiting: { promise: Promise<void>; go: (send: boolean) => void } | null =
    null;
  /** Drop every hold; a waiting explicit save resolves without sending. */
  function dropHolds() {
    holds.clear();
    saveHolds.clear();
    const dropped = waiting;
    waiting = null;
    dropped?.go(false);
  }
  /**
   * DG-534 (P10): the retry key of the last save request, bound to exactly what it sent (the
   * document and the whole body). A retry of that same request (Try again, an automatic retry,
   * a retry after a lost answer) sends the same key, so the server answers a save that already
   * landed with its first revision instead of a stale-save conflict; any other request (new
   * text, "Keep mine" on top of their revision) takes a new key.
   */
  let keyed: { request: string; key: string } | null = null;
  /** DG-534: consecutive transient failures of a whiteboard's save (the back-off and banner). */
  let failures = 0;
  /**
   * DG-534 (E9): the texts sent on top of the head held whose answer never came (the network, a
   * server error), so any of them may be stored. `ownSave` recognizes one that was. At most
   * `UNANSWERED_KEPT`, the first among them (the likeliest to have landed); a forgotten one
   * shows the ordinary conflict. Empty again once the editor takes a newer head, or a read for
   * this purpose finds the head unchanged (`reconcile`).
   */
  let unanswered: string[] = [];
  /**
   * The server may hold something other than `savedText`, so the text being `savedText` again
   * (an undo) is not saved yet: `save` reads the document first.
   */
  const unconfirmed = () => unanswered.length > 0;
  /** The editor holds a newer head: nothing sent before it is open any more. */
  function headTaken() {
    unanswered = [];
    keyed = null;
    failures = 0;
  }
  /**
   * Whether `head` is this editor's own unanswered save on top of `base`: what the person did
   * since goes on top of it and is no conflict. The same text is not enough (another person, or a
   * restore, can store it too): it is also this person's ordinary save, made directly on `base`.
   */
  function ownSave(head: ManagedRevision, base: ManagedRevision): boolean {
    return (
      unanswered.includes(head.yaml) &&
      head.parentRevisionId === base.id &&
      head.actorId === person() &&
      head.restoredFromRevisionId === null &&
      head.summary === EDITING_LABELS.summary
    );
  }
  /** DG-534: what each head of the whiteboard held declared (`returnedFromRevisionIds`). */
  const returns = createReturnLedger();
  const unsubscribeReturns = store.subscribe(() => {
    const { loaded } = store.get();
    if (loaded?.document.kind === "whiteboard")
      returns.head(loaded.head.id, loaded.head.yaml);
  });
  /** DG-136: the text store of the document held (`markdown` for a `doc`). */
  let held: EditedText = text;
  const textFor = (kind: DocumentKind): EditedText =>
    heldAsPlainText(kind) ? markdown : text;
  /**
   * DG-137 (owner decision 2026-10-15): the text a save sent for a text the editor shows without
   * it (the shown text came from an undo or redo, so the save did not write its ids into the
   * editor). While the editor shows exactly `shown`, every check and every later save of it
   * (retry, "Keep mine", autosave, dirty, "already saved") uses `sent`: the same ids, never new
   * random ones, so nothing saves again and nothing is marked unsaved. Dropped when the editor
   * takes a server text (a newer head, "Use theirs"), another document opens, or on discard.
   */
  let sentFor: { shown: string; sent: string } | null = null;
  /** What a save of `shown` sends, as far as it is fixed already. */
  const asSent = (shown: string): string =>
    sentFor !== null && sentFor.shown === shown ? sentFor.sent : shown;
  /** The text shown for a sent text: the one it was sent for, while the editor still shows it. */
  const shownFor = (sent: string): string => {
    const shown = held.get().text;
    return sentFor !== null && sentFor.sent === sent && sentFor.shown === shown
      ? shown
      : sent;
  };
  /** The save rules of the document held. */
  const codec = (): SaveCodec =>
    saveCodec(store.get().loaded?.document.kind ?? "diagram");
  const labels = (): EditingLabels =>
    editingLabels(store.get().loaded?.document.kind ?? "diagram");

  /** The text store shows the document this module holds. */
  function active(): boolean {
    const { documentId } = store.get();
    return documentId !== null && held.get().path === managedPath(documentId);
  }
  function setStatus(status: SaveStatus) {
    store.set({ status });
  }
  function cancel() {
    if (timer !== undefined) timers.clear(timer);
    timer = undefined;
  }
  /** `quiet` (DG-534, a whiteboard's automatic retry): the status line keeps its words. */
  function schedule(ms = delayMs, quiet = false) {
    cancel();
    timer = timers.set(() => {
      timer = undefined;
      // DG-139: held (the reference picker is open); the last release schedules the save.
      if (holds.size > 0) return;
      void save(quiet);
    }, ms);
  }
  const paused = (status: SaveStatus) =>
    status.kind === "conflict" || status.kind === "read-only";

  function onTextChange() {
    if (!active()) return;
    returns.catchUp();
    const { status, savedText } = store.get();
    if (paused(status)) return;
    // DG-151: the waiting explicit save sends the text as it is at the release.
    if (waiting) {
      if (status.kind !== "saving") setStatus({ kind: "saving" });
      return;
    }
    if (inFlight) {
      again ??= "debounced";
      return;
    }
    if (!unconfirmed() && asSent(held.get().text) === savedText) {
      cancel();
      if (status.kind !== "saved") setStatus(SETTLED);
      return;
    }
    if (status.kind !== "pending") setStatus({ kind: "pending" });
    schedule();
  }
  // Each store reports to the session only while it holds the open document.
  const unsubscribers = [
    text.subscribe(() => {
      if (held === text) onTextChange();
    }),
    ...(markdown === text
      ? []
      : [
          markdown.subscribe(() => {
            if (held === markdown) onTextChange();
          }),
        ]),
  ];

  /**
   * DG-128: the current publication of the Public document that a Personal original was
   * published as, read before the first save that needs it and again after the server refuses
   * a save (a publication may have landed since). `publicationId` undefined: that document is
   * gone or no longer readable.
   */
  let publicBase: {
    documentId: string;
    publicationId: string | undefined;
  } | null = null;

  /** The Public document whose publication a save of `document` is based on (DG-128), or null. */
  const publicTarget = (document: ManagedDocument): string | null =>
    document.visibility === "shared" && document.lineage === null
      ? (document.publishedAs ?? null)
      : null;

  /** Reads the current publication of the Public document `target`, which any reader may ask. */
  async function readPublicBase(target: string): Promise<void> {
    try {
      const published = await client().getPublishedDocument(target);
      publicBase = {
        documentId: target,
        publicationId: published.document.publicationId,
      };
    } catch (error) {
      if (
        !isManagedApiError(error) ||
        (error.status !== 404 && error.status !== 403)
      )
        throw error;
      publicBase = { documentId: target, publicationId: undefined };
    }
  }

  /**
   * The review base a save of `document` sends; undefined keeps the parent revision's. A shared
   * document's edit is reconciled with the current publication of the document its proposals
   * target, so a proposal of this revision is reviewed against what readers see (hosted MCP
   * asks clients the same): its own, or, once it was published into a Public folder (DG-128),
   * that Public document's (`readPublicBase` has run). A private draft, and a copy (whose base
   * is its source's publication, not its own), keeps its parent's base, as does an original
   * whose Public document is gone or no longer readable (the server then decides).
   */
  function reviewBase(document: ManagedDocument): string | null | undefined {
    if (document.visibility !== "shared" || document.lineage !== null)
      return undefined;
    const target = publicTarget(document);
    if (target === null) return document.publicationId;
    return publicBase?.documentId === target
      ? publicBase.publicationId
      : undefined;
  }

  /**
   * Reads the document again and acts on what the server has: the server says someone else saved,
   * or (`yaml` is the text of the head held) an earlier save may have landed unseen.
   */
  async function reconcile(yaml: string, retried: boolean): Promise<void> {
    const { loaded: before, savedText } = store.get();
    if (!before) return;
    const id = before.document.id;
    const confirming = yaml === savedText;
    const fresh = await client().getDocument(id);
    if (store.get().documentId !== id) return;
    if (fresh.value.headRevisionId === before.head.id) {
      // A move, rename or publication changed the document, not its text.
      store.set({
        loaded: { document: fresh.value, etag: fresh.etag, head: before.head },
      });
      if (confirming) {
        // None of the unanswered saves landed.
        unanswered = [];
        failures = 0;
        if (active() && asSent(held.get().text) === yaml)
          held.markPersisted(held.get().text);
        setStatus(SETTLED);
        return;
      }
      if (!retried) return send(yaml, true);
      setStatus({ kind: "failed", message: managedErrorMessage(null) });
      return;
    }
    const theirs = await client().getRevision(id, fresh.value.headRevisionId);
    if (store.get().documentId !== id) return;
    // DG-574: the server saved the text this editor started from again (saving a chart of a
    // Public document publishes the document once more). Nobody's words are in between.
    const own = ownSave(theirs, before.head) || theirs.yaml === savedText;
    // Nothing of this editor's was stored, and it holds nothing the old head lacks. What was
    // typed during the reads may not be reported yet, so the editor commits it first.
    const untouched =
      confirming &&
      theirs.parentRevisionId === before.head.id &&
      active() &&
      held.flush() &&
      asSent(held.get().text) === yaml;
    headTaken();
    store.set({
      loaded: { document: fresh.value, etag: fresh.etag, head: theirs },
      savedText: theirs.yaml,
    });
    if (active() && asSent(held.get().text) === theirs.yaml) {
      held.markPersisted(shownFor(theirs.yaml));
      setStatus(SETTLED);
    } else if (own) {
      // This editor's own save, whose answer was lost, or the same text saved again: the newer
      // text goes on top of it. When the text just sent is the stored one, `save` sends what was
      // typed since.
      if (yaml !== theirs.yaml) return send(yaml, retried);
      setStatus(SETTLED);
    } else if (untouched) {
      held.replace(theirs.yaml);
      sentFor = null;
      setStatus(SETTLED);
    } else setStatus({ kind: "conflict", theirs });
  }

  /**
   * `yaml` is the text to store: `codec.prepare` of the typed text, already taken by the
   * editor (DG-137), so a retry or a conflict retry sends the same ids. The text of the head held
   * stores nothing: the document is read instead (`unconfirmed`).
   */
  async function send(yaml: string, retried = false): Promise<void> {
    const loaded = store.get().loaded;
    if (!loaded) return;
    const { document, etag, head } = loaded;
    const rules = saveCodec(document.kind);
    let requested = false;
    try {
      if (yaml === store.get().savedText) return await reconcile(yaml, retried);
      const added = rules.pins ? ((await addedPins?.(yaml, loaded)) ?? []) : [];
      if (store.get().documentId !== document.id) return;
      const target = publicTarget(document);
      if (target !== null && publicBase?.documentId !== target) {
        await readPublicBase(target);
        if (store.get().documentId !== document.id) return;
      }
      const base = reviewBase(document);
      const board = document.kind === "whiteboard";
      const returned = board ? returns.returnedFrom(yaml) : [];
      const things = board ? thingsOf(yaml) : null;
      const input = {
        expectedRevisionId: head.id,
        yaml,
        schemaVersion: rules.schemaVersion(yaml, head),
        summary: EDITING_LABELS.summary,
        ...(base !== undefined ? { reviewBasePublicationId: base } : {}),
        ...(added.length > 0 ? { addedDependencySelections: added } : {}),
        ...(returned.length > 0 ? { returnedFromRevisionIds: returned } : {}),
      };
      // DG-534: the same request again keeps its key; another request takes a new one.
      const request = JSON.stringify([document.id, input]);
      if (keyed?.request !== request) keyed = { request, key: retryKey() };
      requested = true;
      const saved = await client().saveRevision(
        document.id,
        input,
        etag,
        keyed.key,
      );
      if (store.get().documentId !== document.id) return;
      headTaken();
      // DG-534: the new head is the text sent, however much was drawn meanwhile.
      if (things) noteThings(yaml, things);
      store.set({
        loaded: {
          document: { ...document, headRevisionId: saved.value.id },
          etag: saved.etag,
          // DG-534: a save answers the whiteboard's highest retired IDs; without them the head's
          // stay.
          head: {
            ...(head.highestRetiredIds
              ? { highestRetiredIds: head.highestRetiredIds }
              : {}),
            ...saved.value,
          },
        },
        savedText: yaml,
        status: SETTLED,
      });
      // DG-278: what was kept for this document when a session ended is stored now.
      kept?.clear(document.id);
      // The editor already holds what was sent (`saveNow`), or shows the text it was sent for;
      // typing during the save is kept.
      if (active()) held.markPersisted(shownFor(yaml));
    } catch (error) {
      if (store.get().documentId !== document.id) return;
      if (requested && isTransient(error)) {
        if (!unanswered.includes(yaml)) unanswered.push(yaml);
        if (unanswered.length > UNANSWERED_KEPT) unanswered.splice(1, 1);
      }
      // DG-204: another person holds the draft; the lock banner names them.
      if (isManagedApiError(error) && error.code === "locked") {
        reportLockedSave(document.id, error.message);
        setStatus(failure(error, editingLabels(document.kind)));
        return;
      }
      if (
        isConflict(error) ||
        (!retried && isManagedApiError(error) && error.status === 400)
      ) {
        // 400: the review base moved with a publication; re-read and try once more.
        publicBase = null;
        try {
          await reconcile(yaml, retried);
        } catch (reread) {
          if (store.get().documentId === document.id)
            setStatus(failure(reread, editingLabels(document.kind)));
        }
        return;
      }
      // DG-534: a whiteboard's save tries again by itself while the failure may pass, with
      // back-off; the status says "Unsaved changes" until the third failure in a row shows the
      // banner. Every retry sends the same request, so it keeps its key.
      if (document.kind === "whiteboard" && isTransient(error)) {
        failures += 1;
        setStatus(
          failures >= FAILURES_BEFORE_BANNER
            ? { kind: "failed", message: WHITEBOARD_EDITING_LABELS.unexpected }
            : { kind: "pending" },
        );
        schedule(retryDelayMs(failures), true);
        return;
      }
      failures = 0;
      // DG-534 E10: the server answers a save it refuses for access with a sanitized 404, the
      // same answer as a board moved to Trash. A whiteboard reads itself once more: still
      // readable means its edit right was withdrawn, so editing stops with that reason.
      if (
        document.kind === "whiteboard" &&
        isManagedApiError(error) &&
        (error.status === 404 || error.code === "not-found")
      ) {
        const readable = await client()
          .getDocument(document.id)
          .then(
            () => true,
            () => false,
          );
        if (store.get().documentId !== document.id) return;
        setStatus(
          readable
            ? {
                kind: "read-only",
                message: WHITEBOARD_EDITING_LABELS.forbidden,
              }
            : failure(error, WHITEBOARD_EDITING_LABELS),
        );
        return;
      }
      setStatus(failure(error, editingLabels(document.kind)));
    }
  }

  /** DG-151: an explicit save during a save hold waits for the last release. */
  function waitForRelease(): Promise<void> {
    if (waiting) return waiting.promise;
    const { loaded, status } = store.get();
    if (!loaded || !active() || paused(status)) return Promise.resolve();
    let go: (send: boolean) => void = () => {};
    const promise = new Promise<boolean>((resolve) => {
      go = resolve;
    }).then((send) => (send ? saveNow() : undefined));
    waiting = { promise, go };
    if (status.kind === "pending") setStatus({ kind: "saving" });
    return promise;
  }

  function saveNow(): Promise<void> {
    return save(false);
  }

  /**
   * `quiet`: an automatic retry of a whiteboard's failed save, which leaves the status as it is
   * ("Unsaved changes", or the failure banner after the third failure) while it is sent.
   */
  function save(quiet: boolean): Promise<void> {
    cancel();
    if (saveHolds.size > 0) return waitForRelease();
    if (inFlight) {
      again = "now";
      return inFlight;
    }
    const { loaded, savedText, status } = store.get();
    if (!loaded || !active() || paused(status)) return Promise.resolve();
    if (!held.flush()) return Promise.resolve();
    const yaml = held.get().text;
    if (!unconfirmed() && asSent(yaml) === savedText) {
      if (yaml !== savedText) held.markPersisted(yaml);
      if (status.kind !== "saved") setStatus(SETTLED);
      return Promise.resolve();
    }
    const rules = codec();
    // DG-122 B: the server already has this text once converted (an undo of the conversion):
    // nothing to store, and the editor keeps the undone text, so undo can go on past it.
    const converted = rules.stored(yaml) === savedText;
    if (!unconfirmed() && converted) {
      held.markPersisted(yaml);
      setStatus(SETTLED);
      return Promise.resolve();
    }
    // DG-137: the ids a save adds are part of the size and of the shared-document check. A text
    // already sent without being written into the editor sends the same ids again.
    const sent =
      sentFor !== null && sentFor.shown === yaml
        ? sentFor.sent
        : converted || yaml === savedText
          ? savedText
          : rules.prepare(yaml, savedText);
    // DG-122 B again: the head's ids went back to the same steps or headings (an undo of the id
    // edit), so the server already has this text: nothing to store, and the editor keeps the
    // undone text so undo can go on past it. The next save gives the same ids back.
    if (!unconfirmed() && sent === savedText) {
      held.markPersisted(yaml);
      setStatus(SETTLED);
      return Promise.resolve();
    }
    // `unconfirmed` and the head's text again: `send` only reads, so no check of the text applies.
    const confirming = sent === savedText;
    if (!confirming && utf8Bytes(sent) > maxSourceBytes(loaded.document.kind)) {
      setStatus({ kind: "failed", message: labels().tooLarge });
      return Promise.resolve();
    }
    const refusal =
      !confirming && loaded.document.visibility === "shared"
        ? rules.sharedRefusal(sent)
        : null;
    if (refusal !== null) {
      setStatus({ kind: "invalid", message: refusal });
      return Promise.resolve();
    }
    // DG-122 B and DG-137 (owner decision 2026-10-15): after the person's own change, the editor
    // takes the text it sends (converted zone directions, new ids) into that change's undo step
    // before the request, so the buffer equals the sent text: a retry, a conflict retry and the
    // next autosave never invent other ids, and typing during the save is applied on top of it.
    // After an undo or redo the editor keeps the undone text, so the next undo goes on taking
    // back the person's own steps; `sentFor` keeps the ids of this text instead. The ids come
    // back into the editor with the save after the person's next own change.
    if (sent !== yaml) {
      if (held.undone?.()) sentFor = { shown: yaml, sent };
      else {
        held.rewrite(sent); // not `replace`: a failed save must leave the text unsaved
        cancel();
      }
    }
    const { status: before } = store.get();
    if (!(quiet && (before.kind === "pending" || before.kind === "failed")))
      setStatus({ kind: "saving" });
    inFlight = send(sent).finally(() => {
      inFlight = null;
      const next = again;
      again = null;
      // Typing went on during the save: save the newer text too.
      if (!active() || paused(store.get().status)) return;
      if (!unconfirmed() && asSent(held.get().text) === store.get().savedText)
        return;
      const { status: after } = store.get();
      if (after.kind === "saved") setStatus({ kind: "pending" });
      if (next === "now") void saveNow();
      else if (next === "debounced" || after.kind === "saved") schedule();
    });
    return inFlight;
  }

  function dirty(): boolean {
    if (!active()) return false;
    const current = held.get().text;
    const { savedText } = store.get();
    return (
      unconfirmed() ||
      (asSent(current) !== savedText && !unedited(codec(), current, savedText))
    );
  }

  /** DG-139: see `ManagedEditing.holdAutosave`. */
  function holdAutosave(): () => void {
    const hold = {};
    holds.add(hold);
    return () => {
      // Released already, dropped with its document, or another hold remains.
      if (!holds.delete(hold) || holds.size > 0) return;
      // A save in flight schedules the newer text itself when it settles.
      if (!active() || inFlight || paused(store.get().status)) return;
      if (unconfirmed() || asSent(held.get().text) !== store.get().savedText)
        schedule();
    };
  }

  /** DG-151: see `ManagedEditing.holdSaves`. */
  function holdSaves(): () => void {
    const hold = {};
    saveHolds.add(hold);
    const releaseAutosave = holdAutosave();
    return () => {
      // Released already, or dropped with its document.
      if (!saveHolds.delete(hold)) return;
      if (saveHolds.size === 0 && waiting) {
        const next = waiting;
        waiting = null;
        // Sends after this turn, so it cancels the debounced save the release schedules.
        next.go(true);
      }
      releaseAutosave();
    };
  }

  function discard() {
    cancel();
    again = null;
    sentFor = null;
    headTaken();
    returns.reset();
    dropHolds();
    store.set({
      documentId: null,
      loaded: null,
      savedText: "",
      status: SETTLED,
    });
  }

  /**
   * The held document's head again, or a newer one: takes it unless a save is in flight, an
   * editor cannot commit its deferred text, or one of this editor's own saves landed since the
   * read began (`since`). Unsaved text a newer head cannot replace is a conflict.
   */
  function takeHead(
    loaded: EditingLoaded,
    since?: string | null,
    applyReferences?: () => void,
  ): boolean {
    const state = store.get();
    // A background refresh must not race an outstanding save or deferred editor text.
    if (inFlight || !held.flush()) return false;
    // An own save landed while this re-read was in flight: the editor is newer.
    if (since !== undefined && (state.loaded?.head.id ?? null) !== since)
      return false;
    applyReferences?.();
    const current = held.get().text;
    if (loaded.head.id === state.loaded?.head.id) {
      store.set({ loaded });
      return true;
    }
    const base = state.loaded?.head;
    const own = base !== undefined && ownSave(loaded.head, base);
    // Another save lies between the two heads, and it may be this editor's: an undo since is then
    // a change of the person's, not the old text.
    const between = unconfirmed() && loaded.head.parentRevisionId !== base?.id;
    headTaken();
    // A newer head from elsewhere (a restore, another person), or an own save whose answer was
    // lost.
    store.set({ loaded, savedText: loaded.head.yaml });
    if (own && asSent(current) === loaded.head.yaml) {
      // Stored as shown. After an undo the editor keeps its text without the ids (`sentFor`).
      cancel();
      held.markPersisted(current);
      if (state.status.kind !== "read-only") setStatus(SETTLED);
    } else if (own) {
      // What the person did since (an undo too) stays, and is saved on top of it.
      if (state.status.kind === "read-only") return true;
      setStatus({ kind: "pending" });
      schedule();
    } else if (
      current === loaded.head.yaml ||
      (!between &&
        (asSent(current) === state.savedText ||
          unedited(saveCodec(loaded.document.kind), current, state.savedText)))
    ) {
      cancel();
      held.replace(loaded.head.yaml);
      // The ids remembered for the old shown text were computed against an older head.
      sentFor = null;
      setStatus(SETTLED);
    } else {
      cancel();
      setStatus({ kind: "conflict", theirs: loaded.head });
    }
    return true;
  }

  return {
    store,
    open(loaded, since, applyReferences) {
      const id = loaded.document.id;
      const state = store.get();
      if (state.documentId === id && active())
        return takeHead(loaded, since, applyReferences);
      applyReferences?.();
      cancel();
      again = null;
      sentFor = null;
      headTaken();
      dropHolds();
      held = textFor(loaded.document.kind);
      // DG-278: the text kept when the session ended comes back as unsaved changes. A head that
      // moved since (or a conflict already shown then) is the ordinary conflict: nothing is sent
      // until the person compares and decides.
      const restored = kept?.take(id) ?? null;
      const keptText =
        restored !== null &&
        !unedited(
          saveCodec(loaded.document.kind),
          restored.text,
          loaded.head.yaml,
        )
          ? restored.text
          : null;
      const moved =
        restored !== null &&
        (restored.conflict || restored.baseRevisionId !== loaded.head.id);
      returns.reset(
        restored !== null && keptText !== null
          ? [
              ...(restored.returnedFromRevisionIds ?? []),
              restored.baseRevisionId,
            ]
          : [],
      );
      store.set({
        documentId: id,
        loaded,
        savedText: loaded.head.yaml,
        status:
          keptText !== null && moved
            ? { kind: "conflict", theirs: loaded.head }
            : SETTLED,
      });
      held.load(keptText ?? loaded.head.yaml, managedPath(id));
      // A store that reports the load before it shows the path (the Markdown one) catches up.
      if (keptText !== null) onTextChange();
      return true;
    },
    follow(loaded, since) {
      if (
        store.get().documentId !== loaded.document.id ||
        !heldAsPlainText(loaded.document.kind)
      )
        return false;
      return takeHead(loaded, since);
    },
    renamed(document, etag) {
      const { documentId, loaded } = store.get();
      if (documentId !== document.id || !loaded) return;
      if (document.headRevisionId !== loaded.head.id) return;
      store.set({ loaded: { ...loaded, document, etag } });
    },
    headId(documentId) {
      const { documentId: open, loaded } = store.get();
      return open === documentId ? (loaded?.head.id ?? null) : null;
    },
    saveNow,
    reviewBase,
    async settle() {
      if (!active()) return null;
      await saveNow();
      if (inFlight) await inFlight;
      const { documentId, loaded, status } = store.get();
      if (!dirty() || !documentId || !loaded) return null;
      return { documentId, title: loaded.document.title, status };
    },
    async keepMine() {
      if (store.get().status.kind !== "conflict") return;
      // DG-534 (P10): "Keep mine" is a new request on top of their revision: a new key.
      // This states the intent; the new expectedRevisionId alone already forces a new key.
      keyed = null;
      setStatus({ kind: "pending" });
      await saveNow();
    },
    useTheirs() {
      const { status } = store.get();
      if (status.kind !== "conflict" || !active()) return;
      cancel();
      held.replace(status.theirs.yaml);
      // As for a newer head: the remembered ids belong to an older head ("Keep mine" keeps them).
      sentFor = null;
      store.set({ savedText: status.theirs.yaml, status: SETTLED });
    },
    dirty,
    recover(edit) {
      const { documentId, loaded } = store.get();
      if (!loaded || documentId !== edit.documentId || !active()) return false;
      if (inFlight || !held.flush() || dirty()) return false;
      if (edit.text === loaded.head.yaml) return true;
      cancel();
      sentFor = null;
      returns.reset([
        ...(edit.returnedFromRevisionIds ?? []),
        edit.baseRevisionId,
      ]);
      returns.head(loaded.head.id, loaded.head.yaml);
      const moved = edit.conflict || edit.baseRevisionId !== loaded.head.id;
      if (moved) setStatus({ kind: "conflict", theirs: loaded.head });
      held.replace(edit.text);
      if (!moved) onTextChange();
      return true;
    },
    unsaved({ flush = true } = {}) {
      const { documentId, loaded, status } = store.get();
      if (documentId === null || !loaded) return null;
      if (!active()) return undefined;
      if (flush) held.flush();
      if (!dirty()) return null;
      const current = held.get().text;
      const returned =
        loaded.document.kind === "whiteboard"
          ? returns.returnedFrom(current)
          : [];
      return {
        documentId,
        baseRevisionId: loaded.head.id,
        conflict: status.kind === "conflict",
        text: current,
        ...(returned.length > 0 ? { returnedFromRevisionIds: returned } : {}),
      };
    },
    heldText: () => held,
    discard,
    releaseForReadOnly() {
      const flushed = !active() || held.flush();
      const { documentId, loaded, status } = store.get();
      if (documentId && loaded && (!flushed || inFlight || dirty()))
        return { documentId, title: loaded.document.title, status };
      discard();
      return null;
    },
    dispose() {
      cancel();
      for (const unsubscribe of unsubscribers) unsubscribe();
      unsubscribeReturns();
      dropHolds();
    },
    holdAutosave,
    holdSaves,
    async idle() {
      while (inFlight !== null) {
        const pending = inFlight;
        await pending.then(
          () => {},
          () => {},
        );
      }
    },
  };
}
