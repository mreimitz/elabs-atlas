/**
 * DG-536: what a paste puts on the board, React free. The content comes from the browser's own
 * paste (Mod+V), from the clipboard when the menu's "Paste" reads it, or from the "Paste here"
 * dialog, which is asked for when the browser does not let the page read the clipboard. All three end
 * in `give`, so they place the same.
 *
 * The clipboard is read only on the person's own command, and only its picture or plain words are
 * used (`pastedOnBoard`).
 *
 * DG-542: objects copied from a board come first. Their clip (`board-clip.ts`) is checked with the
 * server, then placed as one edit at the pointer or in the middle of the view; what stayed out is
 * told in the notice above the canvas.
 */
import type { Point } from "../../spec/whiteboard-source.mjs";
import { isAssetContentType } from "../../managed/document-assets";
import type { RemapNote } from "../../spec/whiteboard-remap.mjs";
import { pasteOnBoard, whenFree } from "./atlas-links";
import {
  noticeOf,
  placeClip,
  readClip,
  takingOf,
  type ClipEnvelope,
  type ClipNotice,
  type ClipServer,
  type ClipTaking,
} from "./board-clip";
import type { EditorController } from "./editor-controller";
import { EDITOR_LABELS } from "./editor-labels";
import { pastedOnBoard } from "./file-drop";
import { TOLD_MS, type ImageUploads } from "./image-uploads";

/** Where a paste goes (null: the view's centre), and whether its words become sticky notes. */
export interface PasteRequest {
  readonly at: Point | null;
  readonly stickies: boolean;
  /** It came from the keys, so `at` is where the pointer was and no menu was open. */
  readonly keyed?: boolean;
}

type Pasted = Pick<DataTransfer, "files" | "getData">;

/** Clipboard items in the form a paste event has, one file for each picture. */
async function transferOf(items: readonly ClipboardItem[]): Promise<Pasted> {
  const files: File[] = [];
  const words = new Map<string, string>();
  for (const item of items) {
    const picture = item.types.find(isAssetContentType);
    if (picture) {
      const blob = await item.getType(picture);
      files.push(new File([blob], "image", { type: picture }));
    }
    for (const type of ["text/plain", "text/html"])
      if (item.types.includes(type))
        words.set(
          type,
          [words.get(type), await (await item.getType(type)).text()]
            .filter((part) => part !== undefined)
            .join("\n"),
        );
  }
  return {
    files: files as unknown as FileList,
    getData: (type) => words.get(type) ?? "",
  };
}

export class BoardPaste {
  private session: AbortController | null = null;

  constructor(
    private controller: EditorController,
    private uploads: Pick<ImageUploads, "enabled" | "add">,
    /** Opens the dialog that takes a paste for `request`. */
    private ask: (request: PasteRequest) => void,
    private clipboard: () => Pick<Clipboard, "read"> | undefined = () =>
      navigator.clipboard,
    /** DG-542: the server a pasted clip is checked with; none: placements and pictures stay out. */
    private clips: () => ClipServer | undefined = () => undefined,
    /** DG-542: tells what a pasted clip left out (null: nothing). */
    private notice: (notice: ClipNotice | null) => void = () => undefined,
  ) {}

  open(): void {
    this.close();
    this.session = new AbortController();
  }
  /** The board was left: nothing that is still read arrives. */
  close(): void {
    this.session?.abort();
    this.session = null;
  }

  /** The menu's "Paste" and "Paste as stickies". */
  async read(request: PasteRequest): Promise<void> {
    const signal = this.session?.signal;
    if (!signal) return;
    let pasted: Pasted;
    try {
      const clipboard = this.clipboard();
      if (!clipboard?.read) throw new Error("no clipboard");
      pasted = await transferOf(await clipboard.read());
    } catch {
      // Not allowed, or not there in this browser: the person's own paste always works.
      if (!signal.aborted) this.ask(request);
      return;
    }
    if (signal.aborted) return;
    if (!this.give(pasted, request)) this.nothing();
  }

  /** Says that a paste had nothing the board takes. */
  nothing(): void {
    this.controller.store.setStatus(EDITOR_LABELS.pasteEmpty);
  }

  /**
   * Puts what was pasted on the board; false when there is nothing in it to place. `told`: the
   * status says what was placed, for a person who pasted somewhere else than on the board.
   */
  give(
    pasted: Pasted | null,
    { at, stickies }: PasteRequest,
    told = false,
  ): boolean {
    const signal = this.session?.signal;
    if (!signal) return false;
    const envelope = stickies ? null : readClip(pasted);
    if (envelope) {
      void this.placeClip(envelope, at, signal);
      return true;
    }
    const { files, text } = pastedOnBoard(pasted);
    if (stickies) {
      if (text === "") return false;
      this.controller.previewStickies(text, at);
      return true;
    }
    if (files.length > 0) {
      if (!this.uploads.enabled) return false;
      void this.uploads.add(files, at, true, told);
      return true;
    }
    if (text.trim() === "") return false;
    void pasteOnBoard(this.controller, text, at, signal).then((placed) => {
      if (placed && told && !signal.aborted)
        this.controller.store.setStatus(EDITOR_LABELS.textPlaced, TOLD_MS);
    });
    return true;
  }

  /** Puts a copied clip on the board at `at` (null: the view's centre), once the server is asked. */
  private async placeClip(
    envelope: ClipEnvelope,
    at: Point | null,
    signal: AbortSignal,
  ): Promise<void> {
    const { controller } = this;
    // Where the paste was made, also when the board is moved meanwhile.
    const point = at ?? controller.viewCentre();
    let taking: ClipTaking;
    try {
      taking = await takingOf(envelope, this.clips() ?? NO_SERVER, signal);
    } catch {
      return;
    }
    if (signal.aborted) return;
    whenFree(controller, signal, () => {
      const result = placeClip(
        controller.store.text,
        envelope,
        taking,
        point,
        controller.options(),
      );
      if (!result.ok) {
        // Everything stayed out: the status says so, and the notice what.
        controller.store.setStatus(result.detail);
        const left = Object.entries(taking.leaveOut).map(
          ([id, reason]): RemapNote => ({
            code: "left-out",
            id,
            reason,
            message: "",
          }),
        );
        this.notice(noticeOf([...envelope.notes, ...left]));
        return;
      }
      if (!controller.run(EDITOR_LABELS.pasteObjects, result, result.ids))
        return;
      controller.store.setStatus(
        EDITOR_LABELS.objectsPasted(result.ids?.length ?? 0),
        TOLD_MS,
      );
      this.notice(noticeOf([...envelope.notes, ...result.notes]));
    });
  }
}

/** Without a server nothing can be checked: every placement and picture stays out. */
const NO_SERVER: ClipServer = {
  board: null,
  states: () => Promise.reject(new Error("no server")),
  picture: () => Promise.reject(new Error("no server")),
};
