/**
 * DG-542: copying part of a board onto another board, or onto the same one, React free. A copy
 * puts a clip (`clipOf`, src/spec/whiteboard-remap.mjs) on the clipboard with the board it came
 * from; a paste on a board reads it back before anything else (`BoardPaste.give`), leaves out what
 * the person cannot open there, copies the pictures into the target board's own Media, and puts
 * the rest on the board as one edit (`pasteClip`), so one undo takes it away and the ordinary save
 * (etag, retry key) writes it.
 *
 * The clip travels in three forms: an Atlas type for a paste in the same browser, the same JSON
 * in a data attribute of the HTML (the one rich form every browser's clipboard keeps), and the
 * objects' words as plain text for a paste anywhere else.
 */
import {
  clipOf,
  isClip,
  pasteClip,
  type LeaveOutReason,
  type RemapNote,
  type WhiteboardClip,
} from "../../spec/whiteboard-remap.mjs";
import type { Point } from "../../spec/whiteboard-source.mjs";

/** The type a copy in this browser carries the clip under. */
export const CLIP_TYPE = "application/x-atlas-whiteboard-clip";
const ATTRIBUTE = "data-atlas-whiteboard-clip";

/** A clip and where it came from. */
export interface ClipEnvelope {
  readonly clip: WhiteboardClip;
  /** The board it was copied from (its document ID); null for a board that is not stored. */
  readonly board: string | null;
  /** What the copy itself left behind (`clipOf`'s notes). */
  readonly notes: readonly RemapNote[];
}

/** The clip of `ids` on board `text`, or null when there is nothing to copy. */
export function envelopeOf(
  text: string,
  ids: readonly string[],
  board: string | null,
): ClipEnvelope | null {
  if (ids.length === 0) return null;
  const read = clipOf(text, ids);
  return read.ok ? { clip: read.clip, board, notes: read.notes } : null;
}

const escape = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const unescape = (text: string) =>
  text.replace(/&(amp|lt|gt|quot|#39|#x27|#34|#x22);/g, (_, name: string) => {
    switch (name) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "#39":
      case "#x27":
        return "'";
      default:
        return '"';
    }
  });

/** The words of the copied objects, one per line, for a paste outside a board. */
export function clipWords(clip: WhiteboardClip): string {
  const words = clip.objects.flatMap((object) =>
    [object.title, object.text, object.label].filter(
      (value): value is string => typeof value === "string" && value !== "",
    ),
  );
  return words.length > 0
    ? words.join("\n")
    : `${clip.objects.length} whiteboard objects`;
}

const json = (envelope: ClipEnvelope) =>
  JSON.stringify({
    clip: envelope.clip,
    board: envelope.board,
    notes: envelope.notes,
  });

/** The clipboard's forms of `envelope`, by type. */
export function clipForms(envelope: ClipEnvelope): Record<string, string> {
  const text = json(envelope);
  const words = clipWords(envelope.clip);
  return {
    [CLIP_TYPE]: text,
    "text/html": `<span ${ATTRIBUTE}="${escape(text)}">${escape(words)}</span>`,
    "text/plain": words,
  };
}

/** Writes `envelope` into the data of a copy event. */
export function writeClip(
  data: Pick<DataTransfer, "setData">,
  envelope: ClipEnvelope,
): void {
  for (const [type, value] of Object.entries(clipForms(envelope)))
    data.setData(type, value);
}

/** The forms the asynchronous clipboard takes (it keeps HTML and plain text only). */
export function clipItemForms(envelope: ClipEnvelope): Record<string, Blob> {
  const forms = clipForms(envelope);
  return Object.fromEntries(
    ["text/html", "text/plain"].map((type) => [
      type,
      new Blob([forms[type]!], { type }),
    ]),
  );
}

/**
 * Puts `envelope` on the clipboard for the menu's "Copy": through a copy command first, which
 * keeps the Atlas type, else through the asynchronous clipboard. False when neither took it.
 */
export async function copyEnvelope(
  envelope: ClipEnvelope,
  doc: Pick<Document, "addEventListener" | "removeEventListener"> & {
    execCommand?: (command: string) => boolean;
  } = document,
  clipboard: Pick<Clipboard, "write"> | undefined = typeof navigator ===
  "undefined"
    ? undefined
    : navigator.clipboard,
): Promise<boolean> {
  let written = false;
  const onCopy = (event: Event) => {
    const data = (event as ClipboardEvent).clipboardData;
    if (!data) return;
    writeClip(data, envelope);
    event.preventDefault();
    // The board's own copy listener does not write it a second time.
    event.stopImmediatePropagation();
    written = true;
  };
  doc.addEventListener("copy", onCopy, true);
  try {
    doc.execCommand?.("copy");
  } catch {
    // Not offered here: the asynchronous clipboard is tried.
  } finally {
    doc.removeEventListener("copy", onCopy, true);
  }
  if (written) return true;
  if (!clipboard?.write || typeof ClipboardItem !== "function") return false;
  try {
    await clipboard.write([new ClipboardItem(clipItemForms(envelope))]);
    return true;
  } catch {
    return false;
  }
}

function envelopeFrom(text: string): ClipEnvelope | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (value === null || typeof value !== "object") return null;
  const { clip, board, notes } = value as Record<string, unknown>;
  if (!isClip(clip)) return null;
  return {
    clip,
    board: typeof board === "string" && board !== "" ? board : null,
    notes: Array.isArray(notes)
      ? notes.filter(
          (note): note is RemapNote =>
            note !== null &&
            typeof note === "object" &&
            typeof (note as RemapNote).code === "string" &&
            typeof (note as RemapNote).id === "string",
        )
      : [],
  };
}

/** The clip a paste carries, or null when it carries none. */
export function readClip(
  data: Pick<DataTransfer, "getData"> | null,
): ClipEnvelope | null {
  if (!data) return null;
  const own = data.getData(CLIP_TYPE);
  if (own) {
    const envelope = envelopeFrom(own);
    if (envelope) return envelope;
  }
  const html = data.getData("text/html");
  const found = html ? new RegExp(`${ATTRIBUTE}="([^"]*)"`).exec(html) : null;
  return found ? envelopeFrom(unescape(found[1]!)) : null;
}

/** One placement's access for the person, as the board's placement states answer it. */
export interface PlacementAccess {
  readonly id: string;
  readonly access: "ok" | "restricted" | "missing";
}

/** What a paste of a clip needs from the server. */
export interface ClipServer {
  /** The board pasted on (its document ID). */
  readonly board: string | null;
  /** The access of the placements on board `board` for this person. */
  states(
    board: string,
    signal: AbortSignal,
  ): Promise<readonly PlacementAccess[]>;
  /** Copies picture `media` into the target board's Media: its new ID there. */
  picture(media: string, signal: AbortSignal): Promise<string>;
}

/** What the server says the paste leaves out, and the pictures' new IDs. */
export interface ClipTaking {
  readonly leaveOut: Record<string, LeaveOutReason>;
  readonly media: Record<string, string>;
}

/**
 * What of `envelope` this person can take onto the target board. A placement the source board
 * says this person cannot open stays out; when its answer cannot be read, every placement stays
 * out (nothing is copied that was not checked). A picture from another board is copied into the
 * target's Media first; one that fails stays out.
 */
export async function takingOf(
  envelope: ClipEnvelope,
  server: ClipServer,
  signal: AbortSignal,
): Promise<ClipTaking> {
  const leaveOut: Record<string, LeaveOutReason> = {};
  const media: Record<string, string> = {};
  const { objects } = envelope.clip;
  const placements = objects.filter((object) => object.type === "placement");
  if (placements.length > 0) {
    let restricted: ((id: string) => boolean) | null = null;
    if (envelope.board) {
      try {
        const states = await server.states(envelope.board, signal);
        const shut = new Set(
          states
            .filter(({ access }) => access === "restricted")
            .map(({ id }) => id),
        );
        restricted = (id) => shut.has(id);
      } catch {
        restricted = null;
      }
    }
    for (const { id } of placements)
      if (!restricted || restricted(String(id)))
        leaveOut[String(id)] = "restricted";
  }
  const sameBoard = envelope.board !== null && envelope.board === server.board;
  if (!sameBoard) {
    const pictures = new Map<string, string[]>();
    for (const object of objects)
      if (object.type === "image" && typeof object.media === "string")
        pictures.set(object.media, [
          ...(pictures.get(object.media) ?? []),
          String(object.id),
        ]);
    for (const [source, ids] of pictures) {
      signal.throwIfAborted();
      try {
        media[source] = await server.picture(source, signal);
      } catch (error) {
        if (signal.aborted) throw error;
        for (const id of ids) leaveOut[id] = "picture";
      }
    }
  }
  return { leaveOut, media };
}

/** The notice's lines: what kinds of things were not copied, and how many. */
export interface ClipNotice {
  /** How many things were not copied. */
  readonly count: number;
  readonly lines: readonly {
    kind: "restricted" | "picture" | "connector";
    count: number;
  }[];
}

/** The notice for the notes of a copy and its paste, or null when everything came. */
export function noticeOf(notes: readonly RemapNote[]): ClipNotice | null {
  const kinds = new Map<"restricted" | "picture" | "connector", Set<string>>();
  const add = (kind: "restricted" | "picture" | "connector", id: string) =>
    kinds.set(kind, (kinds.get(kind) ?? new Set()).add(id));
  for (const note of notes) {
    if (note.code === "left-out")
      add(note.reason === "picture" ? "picture" : "restricted", note.id);
    // A copied connector whose end became free came along: only one left behind counts.
    else if (note.code === "connector-outside") add("connector", note.id);
  }
  const lines = (["restricted", "picture", "connector"] as const).flatMap(
    (kind) => {
      const ids = kinds.get(kind);
      return ids ? [{ kind, count: ids.size }] : [];
    },
  );
  const count = lines.reduce((sum, { count }) => sum + count, 0);
  return count > 0 ? { count, lines } : null;
}

/** The answer of a paste of a clip on board `text`. */
export function placeClip(
  text: string,
  envelope: ClipEnvelope,
  taking: ClipTaking,
  at: Point,
  options: Parameters<typeof pasteClip>[2] = {},
) {
  return pasteClip(text, envelope.clip, {
    ...options,
    at,
    leaveOut: taking.leaveOut,
    media: taking.media,
  });
}
