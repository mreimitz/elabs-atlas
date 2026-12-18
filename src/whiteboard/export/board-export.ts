/**
 * DG-542 (slice B2): what the "Export whiteboard" dialog offers and sends, React-free.
 *
 * - PNG: one place of the board (the person's selection, the whole board or one frame) at a
 *   scale of 1, 2 or 3, in the light or the dark theme.
 * - PDF: frames and steps in the order the person arranges them, at most 30 pages.
 *
 * The board is already in the browser, so the dialog's preview is drawn from the same scene and
 * boxes the export page uses (`BoardExportPicture`, `exportPageBox`); only the file itself comes
 * from the server (`createWhiteboardExport`). The file hand-over and the toast come in as
 * dependencies, so the flow is tested without a browser
 * (scripts/tests/whiteboard-export-dialog.test.mjs).
 */
import type {
  CreateWhiteboardExportInput,
  ManagedClient,
} from "../../managed/client";
import { isAbort, isManagedApiError } from "../../managed/client";
import {
  exportBox,
  exportPageBox,
  exportPageToken,
  WHITEBOARD_EXPORT_MAX_PAGES,
} from "../../spec/whiteboard-export.mjs";
import type { Rect } from "../../spec/whiteboard-source.mjs";
import { pickLabel } from "../pick-label";
import type { Scene } from "../scene";
import { stepName } from "../walkthrough";
import { sceneItemBox } from "./board-export-picture";

/** The strings, in one place (`conventions/i18n-strings`). */
export const BOARD_EXPORT_LABELS = {
  export: "Export",
  menuItem: "Export…",
  dialogTitle: "Export whiteboard",
  dialogDescription:
    "Download a picture of part of the board, or a PDF of its frames and steps.",
  format: "Format",
  png: "PNG image",
  pdf: "PDF document",
  target: "What to export",
  selection: "Current selection",
  board: "Whole board",
  scale: "Scale",
  scaleOption: (scale: number) => `${scale}×`,
  theme: "Theme",
  light: "Light",
  dark: "Dark",
  pages: "Pages",
  selectAll: "Select all",
  preview: "Preview",
  pageNumber: (n: number) => `Page ${n}`,
  frame: "Frame",
  step: "Step",
  moveHint: "Drag a page, or press Alt with an arrow key, to change the order.",
  moved: (title: string, at: number, of: number) =>
    `${title} moved to page ${at} of ${of}.`,
  pixelSize: (width: number, height: number) => `${width} × ${height} pixels`,
  empty: "This board has nothing to export yet.",
  noPages: "Choose at least one frame or step.",
  tooMany: `Choose at most ${WHITEBOARD_EXPORT_MAX_PAGES} pages.`,
  confirm: "Export",
  exporting: "Exporting…",
  cancel: "Cancel",
  retry: "Try again",
  done: "Export ready",
  failed: "The export could not be made. Try again.",
  accessChanged: "This export was stopped because your access changed.",
  unavailable: "Export is not available on this server.",
  busy: "The export service is busy. Try again in a moment.",
  missing:
    "Part of what you chose is no longer on the board. Close the dialog and choose again.",
} as const;

/** A frame or a step the PDF can print, in board order. */
export interface BoardExportChoice {
  /** The page's address token (`f<n>`, `s<n>`): stable while the board is unchanged. */
  readonly token: string;
  readonly type: "frame" | "step";
  readonly id: string;
  readonly title: string;
  readonly caption: string;
  readonly box: Rect;
}

/** The board's frames, then its steps, each as a page the PDF can print. */
export function boardExportChoices(scene: Scene): BoardExportChoice[] {
  const board = scene.board;
  if (!board) return [];
  const rows: BoardExportChoice[] = [];
  for (const object of board.objects) {
    if (object.type !== "frame") continue;
    const page = { type: "frame" as const, id: object.id };
    const token = exportPageToken(board, page);
    const box = exportPageBox(board, page);
    if (token && box)
      rows.push({
        token,
        ...page,
        title: pickLabel(board, [object.id]),
        caption: "",
        box,
      });
  }
  for (const step of board.steps) {
    const page = { type: "step" as const, id: step.id };
    const token = exportPageToken(board, page);
    const box = exportPageBox(board, page);
    if (token && box)
      rows.push({
        token,
        ...page,
        title: stepName(board, step),
        caption: step.caption,
        box,
      });
  }
  return rows;
}

/** The rectangle the selected items fill together, as an export sends it, else null. */
export function selectionBox(
  scene: Scene,
  ids: readonly string[],
): Rect | null {
  const chosen = new Set(ids);
  let box: Rect | null = null;
  for (const item of scene.items) {
    if (!chosen.has(item.id)) continue;
    const next = sceneItemBox(item);
    if (!box) {
      box = next;
      continue;
    }
    const x = Math.min(box.x, next.x);
    const y = Math.min(box.y, next.y);
    box = {
      x,
      y,
      w: Math.max(box.x + box.w, next.x + next.w) - x,
      h: Math.max(box.y + box.h, next.y + next.h) - y,
    };
  }
  return box ? exportBox(box) : null;
}

/** What a PNG shows: the selection, the whole board or one frame. */
export type BoardPngTarget =
  | { readonly kind: "selection"; readonly box: Rect }
  | { readonly kind: "board" }
  | { readonly kind: "frame"; readonly id: string };

/** Where the PNG's target is on the board, for the preview and the pixel size; else null. */
export function pngTargetBox(
  scene: Scene,
  target: BoardPngTarget,
): Rect | null {
  if (target.kind === "selection") return target.box;
  if (target.kind === "board") return scene.home ? exportBox(scene.home) : null;
  return scene.board
    ? exportPageBox(scene.board, { type: "frame", id: target.id })
    : null;
}

export type BoardExportTheme = "light" | "dark";
export type BoardExportScale = 1 | 2 | 3;

/** The request for a PNG: a selection goes as its rectangle, a frame by its id. */
export function pngRequest(
  target: BoardPngTarget,
  theme: BoardExportTheme,
  scale: BoardExportScale,
): CreateWhiteboardExportInput {
  return {
    format: "png",
    theme,
    scale,
    scope:
      target.kind === "selection"
        ? { type: "rect", rect: target.box }
        : target.kind === "frame"
          ? { type: "frame", id: target.id }
          : { type: "board" },
  };
}

/** The request for a PDF: the pages in the order shown. */
export function pdfRequest(
  pages: readonly Pick<BoardExportChoice, "type" | "id">[],
  theme: BoardExportTheme,
): CreateWhiteboardExportInput {
  return {
    format: "pdf",
    theme,
    pages: pages.map((page) =>
      page.type === "frame" ? { frame: page.id } : { step: page.id },
    ),
  };
}

/** Why a PDF cannot be exported as chosen, else null. */
export function pdfPagesProblem(count: number): string | null {
  if (count === 0) return BOARD_EXPORT_LABELS.noPages;
  if (count > WHITEBOARD_EXPORT_MAX_PAGES) return BOARD_EXPORT_LABELS.tooMany;
  return null;
}

/** `list` with the entry at `from` moved to `to` (both clamped); the same list when unmoved. */
export function movePage<T>(list: readonly T[], from: number, to: number): T[] {
  const last = list.length - 1;
  const source = Math.min(Math.max(from, 0), last);
  const target = Math.min(Math.max(to, 0), last);
  if (list.length === 0 || source === target) return [...list];
  const next = [...list];
  const [entry] = next.splice(source, 1);
  next.splice(target, 0, entry!);
  return next;
}

/** How an export ended, as the dialog shows it. */
export type BoardExportOutcome =
  | { readonly kind: "saved"; readonly filename: string }
  | { readonly kind: "cancelled" }
  | {
      readonly kind: "failed";
      /** `unavailable`: this server has no render service; the dialog stops offering Export. */
      readonly reason:
        "access-changed" | "unavailable" | "busy" | "missing" | "failed";
      readonly message: string;
    };

/** The dialog's sentence for a refused or failed export. */
export function boardExportFailure(
  error: unknown,
): Extract<BoardExportOutcome, { kind: "failed" }> {
  const code = isManagedApiError(error) ? error.code : "";
  if (code === "export-access-changed")
    return {
      kind: "failed",
      reason: "access-changed",
      message: BOARD_EXPORT_LABELS.accessChanged,
    };
  if (code === "render-unavailable")
    return {
      kind: "failed",
      reason: "unavailable",
      message: BOARD_EXPORT_LABELS.unavailable,
    };
  if (code === "capacity-exceeded")
    return {
      kind: "failed",
      reason: "busy",
      message: BOARD_EXPORT_LABELS.busy,
    };
  if (code === "target-missing")
    return {
      kind: "failed",
      reason: "missing",
      message: BOARD_EXPORT_LABELS.missing,
    };
  return {
    kind: "failed",
    reason: "failed",
    message: BOARD_EXPORT_LABELS.failed,
  };
}

export interface BoardExportDeps {
  readonly client: Pick<ManagedClient, "createWhiteboardExport">;
  saveBlob(blob: Blob, name: string): void;
  /** The confirmation once the file is handed over. */
  done(message: string): void;
}

/**
 * Asks the server for the file and hands it to the browser. Cancel aborts the request; the
 * dialog stays open on any failure with the reason, so the person can try again.
 */
export async function runBoardExport(
  boardId: string,
  input: CreateWhiteboardExportInput,
  deps: BoardExportDeps,
  signal?: AbortSignal,
): Promise<BoardExportOutcome> {
  try {
    const file = await deps.client.createWhiteboardExport(
      boardId,
      input,
      signal,
    );
    if (signal?.aborted) return { kind: "cancelled" };
    deps.saveBlob(file.blob, file.filename);
    deps.done(BOARD_EXPORT_LABELS.done);
    return { kind: "saved", filename: file.filename };
  } catch (error) {
    if (signal?.aborted || isAbort(error)) return { kind: "cancelled" };
    return boardExportFailure(error);
  }
}
