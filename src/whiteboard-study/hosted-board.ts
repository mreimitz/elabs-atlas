/**
 * DG-532 study, S6 (recovery): the study's board stored as a hosted `whiteboard` document
 * (DG-533), behind the study flag. Open the study with `&wb-board=<documentId>` to edit that
 * board; without it the study keeps its in-memory board (`sample-board.ts`).
 *
 * Saves go through the real hosted kind: `POST /api/v1/documents/{id}/revisions` under the
 * document's `If-Match` ETag and `expectedRevisionId` (`saveRevision` of the managed client). The
 * server has no rebase-style save (DG-533 log): a stale save is refused with 412 (If-Match) or
 * 409 (`expectedRevisionId`) and its body carries no edits; the editor keeps them. The browser
 * save carries no retry key yet (the HTTP route takes none; DG-534 adds it), so a lost
 * acknowledgement is resolved by reading the head again (`confirmSave`): when the head is the
 * revision that save wrote (its parent is the base the save named and its text is the text the
 * save sent), the save landed and is adopted, never repeated. When another save has come after
 * it, the outcome is stale and names that revision (`adopted`), so the person's edits are merged
 * from it and are not written a second time.
 *
 * Whiteboards take no pictures yet (DG-536; the server's upload routes accept a Markdown
 * document only), so the study files a dropped picture in the Media of a companion Markdown
 * document (`&wb-media=<documentId>`) and the board's image object names the Media item.
 *
 * Pure apart from the `HostedBoardApi` it is handed, so the unit test runs it in Node.
 */
import { parseWhiteboard } from "../spec/whiteboard-source.mjs";
import { whiteboardYaml } from "../../scripts/tests/fixtures/whiteboard-boards.mjs";
import type {
  WbArea,
  WbConnectorEnd,
  WbObject,
  WbStep,
  Whiteboard,
} from "./model";

/** The page-URL parameter naming the hosted whiteboard the study edits. */
export const WB_BOARD_PARAM = "wb-board";
/** The page-URL parameter naming the Markdown document whose Media takes the study's pictures. */
export const WB_MEDIA_PARAM = "wb-media";

/** The summary every study save writes into the revision history. */
export const STUDY_SAVE_SUMMARY = "Whiteboard study edit";

/** The study's recovery wording (S6; the failed and stale save wording is the lead's). */
export const RECOVERY_LABELS = {
  saving: "Saving…",
  saved: "Saved",
  failed: "Couldn't save your changes. Try again.",
  lost: "Couldn't confirm that your changes were saved. Try again.",
  stale:
    "Someone else saved this board. Your changes are kept; reload to combine them.",
  uploadFailed: "Couldn't upload the image. Try again.",
  tryAgain: "Try again",
  keepMine: "Reload and keep my changes",
  discardMine: "Discard my changes",
  cancelUpload: "Cancel",
  unchecked:
    "Couldn't check whether your last save landed. Reload to see the board.",
  openFailed: "Couldn't open this board.",
} as const;

/** The subset of the managed client the hosted board uses (`src/managed/client.ts`). */
export interface HostedBoardApi {
  getDocument(
    id: string,
  ): Promise<{ value: { headRevisionId: string }; etag: string }>;
  getRevision(
    documentId: string,
    revisionId: string,
  ): Promise<{
    id: string;
    parentRevisionId: string | null;
    yaml: string;
    schemaVersion: string;
  }>;
  saveRevision(
    documentId: string,
    input: {
      expectedRevisionId: string;
      yaml: string;
      schemaVersion: string;
      summary: string;
    },
    etag: string,
  ): Promise<{ value: { id: string }; etag: string }>;
  uploadMediaPicture(
    documentId: string,
    input: { file: Blob; contentType: string; name: string },
  ): Promise<{ value: { assetId: string }; etag: string }>;
}

/** What the editor last read from, or wrote to, the server. */
export interface HostedBase {
  documentId: string;
  revisionId: string;
  /** The revision this one was saved on (null for the first). */
  parentRevisionId: string | null;
  /**
   * The document's ETag. For a base adopted under a newer head (`confirmSave`), the head's: a
   * save from it names a revision that is not the head, so the server refuses it (409).
   */
  etag: string;
  schemaVersion: string;
  /** The revision's exact text. */
  yaml: string;
  board: Whiteboard;
}

export type SaveOutcome =
  | { kind: "saved"; base: HostedBase }
  /** The server answered with a failure; nothing was written. */
  | { kind: "failed"; status: number }
  /**
   * Another save came first (412 or 409); the editor keeps its board. `adopted` is the person's
   * own earlier save, found under the newer head after a lost acknowledgement: the base their
   * pending edits are measured against from now on.
   */
  | { kind: "stale"; adopted?: HostedBase }
  /**
   * Another save came after the person's lost one, and the revision chain is too long to tell
   * whether theirs landed (`CONFIRM_WALK_CEILING`): keeping their edits could add them twice, so
   * only discarding is offered.
   */
  | { kind: "unchecked" }
  /**
   * No answer arrived: the save of `sentYaml` on `base` may or may not have landed. `base` is the
   * revision the save was issued from, so the next "Try again" looks for exactly that save
   * (`sentYaml` is null when nothing was sent: a read failed before the save).
   */
  | { kind: "lost"; sentYaml: string | null; base: HostedBase };

/** The study can't read a revision's text as a board: an answer, not a lost one (`failed`). */
export class BoardSourceError extends Error {
  readonly status = 422;
}

/** The HTTP status of a managed client error (0 for a network failure), or null. */
function statusOf(error: unknown): number | null {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : null;
}

/** Parses a revision's text as a board; throws when the server holds a board the study can't read. */
export function boardOfText(text: string): Whiteboard {
  const { value, diagnostics } = parseWhiteboard(text);
  if (diagnostics.length > 0)
    throw new BoardSourceError(
      `whiteboard source: ${diagnostics.map((d) => `${d.path} ${d.message}`).join("; ")}`,
    );
  return value as Whiteboard;
}

/** Reads the document's head revision. */
export async function openHostedBoard(
  api: HostedBoardApi,
  documentId: string,
): Promise<HostedBase> {
  const document = await api.getDocument(documentId);
  const revision = await api.getRevision(
    documentId,
    document.value.headRevisionId,
  );
  return {
    documentId,
    revisionId: revision.id,
    parentRevisionId: revision.parentRevisionId,
    etag: document.etag,
    schemaVersion: revision.schemaVersion,
    yaml: revision.yaml,
    board: boardOfText(revision.yaml),
  };
}

/** The text a board is saved as. */
export const boardText = (board: Whiteboard): string => whiteboardYaml(board);

/**
 * Saves `board` on top of `base`. A board whose text equals the base's is not saved again.
 * Never retries by itself: every failure goes back to the person with its recovery choice.
 */
export async function saveHostedBoard(
  api: HostedBoardApi,
  base: HostedBase,
  board: Whiteboard,
): Promise<SaveOutcome> {
  const yaml = boardText(board);
  // Nothing to write; the base takes this board, so the editor sees it as saved.
  if (yaml === base.yaml) return { kind: "saved", base: { ...base, board } };
  try {
    const saved = await api.saveRevision(
      base.documentId,
      {
        expectedRevisionId: base.revisionId,
        yaml,
        schemaVersion: base.schemaVersion,
        summary: STUDY_SAVE_SUMMARY,
      },
      base.etag,
    );
    return {
      kind: "saved",
      base: {
        ...base,
        revisionId: saved.value.id,
        parentRevisionId: base.revisionId,
        etag: saved.etag,
        yaml,
        board,
      },
    };
  } catch (error) {
    const status = statusOf(error);
    if (status === 412 || status === 409) return { kind: "stale" };
    if (status === 0 || status === null)
      return { kind: "lost", sentYaml: yaml, base };
    return { kind: "failed", status };
  }
}

/**
 * At most this many revisions `confirmSave` reads back from the head looking for the person's
 * save; past it the outcome is `unchecked`. A safety bound only: the walk stops at the revision
 * whose parent is the base.
 */
export const CONFIRM_WALK_CEILING = 1000;

/**
 * The revision `sentYaml` wrote on `base`, looked for from `head` back along its parents: the
 * revision whose parent is `base`, when its text is `sentYaml` (`found`). `other` when the chain
 * reaches `base` through another save or ends; `unchecked` past `ceiling` reads.
 */
async function findSentRevision(
  api: HostedBoardApi,
  base: HostedBase,
  head: HostedBase,
  sentYaml: string,
  ceiling: number,
): Promise<
  { kind: "found"; adopted: HostedBase } | { kind: "other" | "unchecked" }
> {
  let revision: {
    id: string;
    parentRevisionId: string | null;
    yaml: string;
    schemaVersion: string;
  } = {
    id: head.revisionId,
    parentRevisionId: head.parentRevisionId,
    yaml: head.yaml,
    schemaVersion: head.schemaVersion,
  };
  for (let read = 0; ; read++) {
    if (revision.parentRevisionId === base.revisionId)
      return revision.yaml === sentYaml
        ? {
            kind: "found",
            adopted: {
              documentId: base.documentId,
              revisionId: revision.id,
              parentRevisionId: revision.parentRevisionId,
              etag: head.etag,
              schemaVersion: revision.schemaVersion,
              yaml: revision.yaml,
              board: boardOfText(revision.yaml),
            },
          }
        : { kind: "other" };
    if (revision.parentRevisionId === null) return { kind: "other" };
    if (read >= ceiling) return { kind: "unchecked" };
    revision = await api.getRevision(
      base.documentId,
      revision.parentRevisionId,
    );
  }
}

/**
 * A read that failed, while the person's save stays unsaved on `base`: no answer is `lost`
 * (nothing known); an answer, or a revision the study can't read, is `failed`.
 */
function readFailure(
  error: unknown,
  base: HostedBase,
  sentYaml: string | null,
): SaveOutcome {
  const status = statusOf(error);
  return status === 0 || status === null
    ? { kind: "lost", sentYaml, base }
    : { kind: "failed", status };
}

/**
 * "Try again" after a failed or unacknowledged save. Reads the head first, so a save that landed
 * without its answer is adopted instead of written twice:
 * - the head is still `base`: nothing landed; save `board` now;
 * - the head is the revision `sentYaml` wrote on `base` (its parent is `base` and its text is
 *   `sentYaml`): that save landed; adopt it, then save any edit made since;
 * - that revision lies further back (another save came after it): stale, naming it as `adopted`,
 *   so "Reload and keep my changes" merges from it and does not add the person's edits again;
 * - the chain is longer than `ceiling` reads: `unchecked`;
 * - anything else: another save came first (stale).
 * A read that fails settles as `failed` or `lost`, never leaves the save running.
 */
export async function confirmSave(
  api: HostedBoardApi,
  base: HostedBase,
  board: Whiteboard,
  sentYaml: string | null,
  ceiling: number = CONFIRM_WALK_CEILING,
): Promise<SaveOutcome> {
  let head: HostedBase;
  try {
    head = await openHostedBoard(api, base.documentId);
  } catch (error) {
    return readFailure(error, base, sentYaml);
  }
  if (head.revisionId === base.revisionId)
    return saveHostedBoard(api, { ...base, etag: head.etag }, board);
  if (sentYaml === null) return { kind: "stale" };
  if (head.yaml === sentYaml && head.parentRevisionId === base.revisionId)
    return saveHostedBoard(api, head, board);
  try {
    const found = await findSentRevision(api, base, head, sentYaml, ceiling);
    if (found.kind === "found")
      return { kind: "stale", adopted: found.adopted };
    return found.kind === "unchecked"
      ? { kind: "unchecked" }
      : { kind: "stale" };
  } catch (error) {
    return readFailure(error, base, sentYaml);
  }
}

// ---- Keeping the person's edits over a newer head ----------------------------------------------

/** Deep equality of plain JSON values, key order ignored. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const list = b as unknown[];
    return a.length === list.length && a.every((v, i) => sameValue(v, list[i]));
  }
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  const ka = Object.keys(ra).filter((k) => ra[k] !== undefined);
  const kb = Object.keys(rb).filter((k) => rb[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => sameValue(ra[k], rb[k]));
}

interface Identified {
  id: string;
}

/**
 * Three-way by ID: the person's edits (`mine` against `base`) laid over `head`. An element the
 * person did not change keeps the head's version; one they changed takes theirs; one they
 * removed is removed; one they added is appended. Returns the merged list and the IDs the person
 * changed or added that the head does not hold, or holds as the other save's own (`missing`),
 * and the person's elements in the list (`ours`: references are renamed in these only).
 */
function mergeById<T extends Identified>(
  base: readonly T[],
  mine: readonly T[],
  head: readonly T[],
): { list: T[]; missing: string[]; ours: Set<T> } {
  const baseById = new Map(base.map((x) => [x.id, x]));
  const mineById = new Map(mine.map((x) => [x.id, x]));
  const headIds = new Set(head.map((x) => x.id));
  const changed = new Map<string, T>();
  for (const item of mine) {
    const before = baseById.get(item.id);
    if (!before || !sameValue(before, item)) changed.set(item.id, item);
  }
  const removed = new Set(
    base.filter((x) => !mineById.has(x.id)).map((x) => x.id),
  );
  // Only an element the base held is replaced in place: one the person added under an ID the
  // head also holds is the other save's own element, never overwritten. It is kept even when
  // equal to the person's (two people may draw the same default sticky): the person's own landed
  // save is recognised by `confirmSave` (`adopted`), not by comparing values here.
  const list = head
    .filter((x) => !removed.has(x.id))
    .map((x) => (baseById.has(x.id) ? (changed.get(x.id) ?? x) : x));
  const missing: string[] = [];
  for (const item of mine)
    if (
      changed.has(item.id) &&
      (!headIds.has(item.id) || !baseById.has(item.id))
    ) {
      list.push(item);
      missing.push(item.id);
    }
  return { list, missing, ours: new Set(changed.values()) };
}

const renameEnd = (
  end: WbConnectorEnd,
  rename: ReadonlyMap<string, string>,
): WbConnectorEnd =>
  "object" in end && rename.has(end.object)
    ? { ...end, object: rename.get(end.object)! }
    : end;

const renameList = (
  ids: readonly string[],
  rename: ReadonlyMap<string, string>,
) => ids.map((id) => rename.get(id) ?? id);

/** `object` with every reference in `rename` (and its own ID) renamed. */
function renameObject(
  object: WbObject,
  rename: ReadonlyMap<string, string>,
): WbObject {
  const next = {
    ...object,
    id: rename.get(object.id) ?? object.id,
  } as WbObject;
  if (next.type === "connector")
    return {
      ...next,
      from: renameEnd(next.from, rename),
      to: renameEnd(next.to, rename),
    };
  if (next.type === "frame" || next.type === "group")
    return { ...next, members: renameList(next.members, rename) };
  if (next.type === "layout")
    return {
      ...next,
      cells: next.cells.map((cell) => ({
        ...cell,
        members: renameList(cell.members, rename),
      })),
    };
  return next;
}

function renameStep(step: WbStep, rename: ReadonlyMap<string, string>): WbStep {
  const view = step.view;
  if ("objects" in view)
    return { ...step, view: { objects: renameList(view.objects, rename) } };
  if ("frame" in view && rename.has(view.frame))
    return { ...step, view: { frame: rename.get(view.frame)! } };
  if ("layout" in view && rename.has(view.layout))
    return { ...step, view: { layout: rename.get(view.layout)! } };
  return step;
}

/** A fresh ID for `id` (its letters, the next free number), outside `taken`. */
function freshId(id: string, taken: Set<string>): string {
  const prefix = id.replace(/\d+$/, "") || "o";
  for (let n = 1; ; n++) {
    const next = `${prefix}${n}`;
    if (!taken.has(next)) {
      taken.add(next);
      return next;
    }
  }
}

/**
 * The person's pending edits (`mine` against `base`) re-applied on the newer `head`, so the
 * other save's edits are kept as well (S6 stale recovery). Objects, areas and steps merge by ID;
 * the title, style and overview take the person's value only where they changed it.
 *
 * An object the person added or changed that the head does not hold (they added it, or the other
 * save removed it) is kept under a fresh ID when its ID is taken or was ever used on either side
 * (invariant 2: an ID is never reused, and the other save may have used it), with every reference
 * to it renamed. Nothing either side wrote is dropped silently: the only edits lost are the other
 * save's changes to an object the person changed as well, where the person's version wins.
 */
export function keepMyEdits(
  base: Whiteboard,
  mine: Whiteboard,
  head: Whiteboard,
  retired: ReadonlySet<string> = new Set(),
): Whiteboard {
  const objects = mergeById(base.objects, mine.objects, head.objects);
  const areas = mergeById<WbArea>(
    base.areas ?? [],
    mine.areas ?? [],
    head.areas ?? [],
  );
  const steps = mergeById<WbStep>(
    base.steps ?? [],
    mine.steps ?? [],
    head.steps ?? [],
  );
  const used = new Set<string>([
    ...retired,
    ...head.objects.map((o) => o.id),
    ...(head.steps ?? []).map((s) => s.id),
    ...(head.areas ?? []).map((a) => a.id),
    ...base.objects.map((o) => o.id),
  ]);
  const taken = new Set<string>([
    ...used,
    ...mine.objects.map((o) => o.id),
    ...(mine.steps ?? []).map((s) => s.id),
  ]);
  const rename = new Map<string, string>();
  // An ID the person re-adds must be new to both revision chains: the head holds it (the other
  // save added the same ID) or the base held it (the other save removed it, so it is retired).
  for (const id of objects.missing)
    if (used.has(id)) rename.set(id, freshId(id, taken));
  const merged: Whiteboard = {
    ...head,
    objects:
      rename.size === 0
        ? objects.list
        : objects.list.map((o) =>
            objects.ours.has(o) ? renameObject(o, rename) : o,
          ),
  };
  if (areas.list.length > 0 || head.areas) merged.areas = areas.list;
  if (steps.list.length > 0 || head.steps)
    merged.steps =
      rename.size === 0
        ? steps.list
        : steps.list.map((s) =>
            steps.ours.has(s) ? renameStep(s, rename) : s,
          );
  for (const key of ["title", "style", "overview"] as const)
    if (!sameValue(base[key], mine[key])) {
      if (mine[key] === undefined) delete merged[key];
      else (merged as unknown as Record<string, unknown>)[key] = mine[key];
    }
  return merged;
}
