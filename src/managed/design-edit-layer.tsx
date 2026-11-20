/**
 * DG-178: the paged view's artwork layer. Owner decision 2026-10-19: it shows only while the
 * document is in Edit mode. Owner report 2026-10-19: the document's own `::decoration` pictures
 * (`data-offset`, band artwork included) are grabbed by anyone who may edit the document: a move
 * writes `x`/`y` into the directive and a removal deletes it (`decoration-edit.ts`), through the
 * document's own text path (`edit`), so the editor, the save and the pages all follow. Undo takes
 * back the last change, in order.
 *
 * DG-328 (RS-27 concept section 4.1, owner decision H2): the pictures a page design places
 * (`img.atlas-page-art[data-rule]`, inside a band `img.atlas-band-art[data-rule]`) change only in
 * a design draft that reaches documents after approval. They are no longer moved, removed,
 * undone or restored here. In artwork editing they still rise over the text (`index.css`) so a
 * press on one answers "Design changes now go through Design" (DG-323, the server's refusal) and
 * nothing moves; a person who may change document designs (the Design area's viewer hint) also
 * sees that sentence in the bar with a link to this document's design in Design, where a draft
 * starts. Opening it starts nothing.
 *
 * A move is the picture's centre as shares of its page box (`design-edit.ts`), so the zoom does
 * not matter.
 */
import { Button, Text, cn } from "@elabs-ai/components-ui";
import { ImageOff, LocateFixed, Pencil, Undo2 } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { designPieces } from "../catalog/design-catalog";
import type { DocumentDesign } from "./document-export/designs/types";
import {
  EDITABLE_PICTURES,
  centreShare,
  designEditKey,
  documentDesignHome,
  type Box,
} from "./design-edit";
import { toHash } from "../routes/use-hash";
import {
  movedDecorationText,
  removedDecorationText,
  resetDecorationText,
} from "./decoration-edit";
import { useLayer } from "../shell/layer-stack"; // DG-186

/** How the layer writes the document's own decorations: its text now, and how to store a next one. */
export interface DecorationTextEdit {
  text: () => string;
  setText: (next: string) => void;
}

export const DESIGN_EDIT_LABELS = {
  edit: "Edit artwork",
  /** DG-285 (RS-24 "Artwork editing"): the artwork exit says what it ends; the app's own Done stays. */
  done: "Finish artwork",
  remove: "Remove picture",
  /** A document picture moved by hand goes back to the place its directive names. */
  reset: "Reset position",
  undo: "Undo",
  hint: "Drag a picture to move it. Select one to remove it, or move it with the arrow keys.",
  documentNotice:
    "Pictures placed in this document (dashed) move in this document only. The design's own pictures (dotted) change in Design.",
  selectedInDocument: (name: string) => `Selected: ${name} (this document)`,
  region: "Document artwork",
  /**
   * DG-323: the design's own pictures are no longer changed here; the server refuses every
   * design change write with this message (design-change-services.mjs `DESIGN_MOVED_MESSAGE`).
   */
  moved: "Design changes now go through Design",
  /** DG-328: the sentence a person who may change document designs reads in the bar. */
  designHome: "Design changes now go through Design.",
  /** Its link: this document's design in Design (the section when the design is not listed). */
  openDesign: (label: string) => `Open the ${label} design`,
} as const;

const L = DESIGN_EDIT_LABELS;

/** Where `name` is changed for the person reading (`documentDesignHome`); null: nowhere. */
export type DesignHomeLookup = (
  name: string,
  signal: AbortSignal,
) => Promise<{ documentId: string | null } | null>;

/** The hosted lookup: the session's client, loaded only once artwork editing opens. */
const hostedDesignHome: DesignHomeLookup = async (name) => {
  const { managedClient } = await import("./store");
  return documentDesignHome(managedClient(), name);
};
const PICTURE = EDITABLE_PICTURES;
/** Whether a picture is the document's own decoration (else a design rule's). */
const inDocument = (picture: Element) => picture.hasAttribute("data-offset");
/** The box a picture's centre is measured in: its page box (band art sits inside a band). */
const boxOf = (picture: HTMLElement): HTMLElement =>
  picture.closest<HTMLElement>(".pagedjs_pagebox") ?? picture.parentElement!;
/** A pointer that moves less than this many screen pixels clicked rather than dragged. */
const DRAG_THRESHOLD = 3;
const NUDGE_SAVE_MS = 600;

interface Drag {
  picture: HTMLImageElement;
  box: HTMLElement;
  pointer: number;
  startX: number;
  startY: number;
  /** The picture's centre at the start, as screen pixels relative to its page box. */
  centreX: number;
  centreY: number;
  moved: boolean;
}

const rectOf = (element: Element): Box => {
  const r = element.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
};

/** The name of the piece a picture draws, for the selection line. */
function pieceName(picture: HTMLImageElement | null): string {
  const src = picture?.getAttribute("data-src") ?? "";
  return designPieces().find((piece) => piece.name === src)?.label ?? src;
}

/** Shows the picture at `x`, `y` (shares of its page box) until the pages are laid out again. */
function place(picture: HTMLImageElement, x: number, y: number) {
  picture.style.removeProperty("right");
  picture.style.removeProperty("bottom");
  const box = boxOf(picture);
  if (box !== picture.parentElement && picture.parentElement) {
    // Band art: the band is its containing block, so the page share is turned into pixels.
    const b = box.getBoundingClientRect();
    const p = picture.parentElement.getBoundingClientRect();
    const zoom = b.width / box.offsetWidth || 1;
    picture.style.setProperty(
      "left",
      `${(b.left + x * b.width - p.left) / zoom}px`,
    );
    picture.style.setProperty(
      "top",
      `${(b.top + y * b.height - p.top) / zoom}px`,
    );
  } else {
    picture.style.setProperty("left", `${x * 100}%`);
    picture.style.setProperty("top", `${y * 100}%`);
  }
  picture.style.setProperty("transform", "translate(-50%, -50%)");
}

export function DesignEditLayer({
  sheets,
  design,
  ready,
  edit = null,
  designHome = hostedDesignHome,
}: {
  sheets: RefObject<HTMLDivElement | null>;
  /** The design the pages were laid out in (its name and label for the Design link). */
  design: Pick<DocumentDesign, "id" | "label"> | null;
  ready: boolean;
  /** The document's text path, when the reader may edit it; null shows no document controls. */
  edit?: DecorationTextEdit | null;
  /** Where the design is changed (tests pass their own; hosted reads the Design area). */
  designHome?: DesignHomeLookup;
}) {
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const editRef = useRef(edit);
  editRef.current = edit;
  // The changes made here, newest last: each puts the document's text before it back.
  const [history, setHistory] = useState<(() => void)[]>([]);
  // DG-328: the design's place in Design, for a person who may change it; null shows nothing.
  const [home, setHome] = useState<{
    name: string;
    documentId: string | null;
  } | null>(null);

  // A selected picture that the pages no longer hold counts as none.
  const picked = selected?.isConnected ? selected : null;
  // The layer exists only while the document is in Edit mode (`edit` is its text path).
  const canEdit = edit !== null;
  const designName = design?.id ?? null;
  // The Design sentence shows only for this design, once the read says this person may change it.
  const showsHome = Boolean(home && design && home.name === design.id);

  /** The document's text with `change` applied, stored; the text before it is undone to. */
  const writeText = (change: (text: string) => string | null): boolean => {
    const path = editRef.current;
    if (!path) return false;
    const before = path.text();
    const next = change(before);
    if (next === null || next === before) return false;
    path.setText(next);
    setHistory((h) => [...h, () => editRef.current?.setText(before)]);
    return true;
  };
  /** Stores a document picture's new centre; a design's picture is never written here. */
  const save = (picture: HTMLImageElement, at: { x: number; y: number }) => {
    if (!inDocument(picture)) return;
    const offset = Number(picture.getAttribute("data-offset"));
    if (Number.isInteger(offset))
      writeText((text) => movedDecorationText(text, offset, at));
  };
  const saveRef = useRef(save);
  saveRef.current = save;

  // Edit mode marks the sheets (the stylesheet lifts the pictures) and the selected picture.
  useEffect(() => {
    const host = sheets.current;
    if (!host || !editing) return;
    host.setAttribute("data-design-editing", "");
    return () => host.removeAttribute("data-design-editing");
  }, [sheets, editing, ready]);
  useEffect(() => {
    if (!selected) return;
    selected.setAttribute("data-design-selected", "");
    return () => selected.removeAttribute("data-design-selected");
  }, [selected]);
  // Leaving edit mode (or losing the right to edit) drops the selection.
  useEffect(() => {
    if (!editing) setSelected(null);
  }, [editing]);
  useEffect(() => {
    if (!canEdit) setEditing(false);
  }, [canEdit]);
  // DG-186: picture editing is a layer above the inspector and edit mode; Escape ends it alone.
  useLayer(editing, "picture-editing", () => setEditing(false));
  // DG-328: while artwork editing is open, whether this person may change the design, and where.
  useEffect(() => {
    if (!editing || designName === null) {
      setHome(null);
      return;
    }
    const controller = new AbortController();
    designHome(designName, controller.signal).then(
      (found) => {
        if (!controller.signal.aborted)
          setHome(found ? { name: designName, ...found } : null);
      },
      // A failed read shows nothing: the press on a design picture still says where to go.
      () => {
        if (!controller.signal.aborted) setHome(null);
      },
    );
    return () => controller.abort();
  }, [editing, designName, designHome]);

  // Dragging: pointer events on the sheets, so every page's pictures are covered.
  useEffect(() => {
    const host = sheets.current;
    if (!host || !editing) return;
    let drag: Drag | null = null;
    const down = (event: PointerEvent) => {
      if (event.button !== 0) return;
      const picture = (event.target as Element).closest<HTMLImageElement>(
        PICTURE,
      );
      if (!picture || !host.contains(picture)) {
        if (!(event.target as Element).closest(PICTURE)) setSelected(null);
        return;
      }
      // Only a document's own picture moves here, by its editor.
      if (!inDocument(picture) || !editRef.current) {
        // DG-323: a design's own picture changes in Design, never live here.
        if (!inDocument(picture)) setError(DESIGN_EDIT_LABELS.moved);
        return;
      }
      setError(null);
      const box = boxOf(picture);
      event.preventDefault();
      const r = rectOf(picture);
      const b = rectOf(box);
      drag = {
        picture,
        box,
        pointer: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        centreX: r.left + r.width / 2 - b.left,
        centreY: r.top + r.height / 2 - b.top,
        moved: false,
      };
      picture.setPointerCapture?.(event.pointerId);
      setSelected(picture);
    };
    const move = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointer) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      drag.moved = true;
      const b = rectOf(drag.box);
      if (b.width <= 0 || b.height <= 0) return;
      place(
        drag.picture,
        (drag.centreX + dx) / b.width,
        (drag.centreY + dy) / b.height,
      );
    };
    const up = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointer) return;
      const done = drag;
      drag = null;
      done.picture.releasePointerCapture?.(event.pointerId);
      if (!done.moved) return;
      saveRef.current(
        done.picture,
        centreShare(rectOf(done.picture), rectOf(done.box)),
      );
    };
    host.addEventListener("pointerdown", down);
    host.addEventListener("pointermove", move);
    host.addEventListener("pointerup", up);
    host.addEventListener("pointercancel", up);
    return () => {
      host.removeEventListener("pointerdown", down);
      host.removeEventListener("pointermove", move);
      host.removeEventListener("pointerup", up);
      host.removeEventListener("pointercancel", up);
    };
  }, [sheets, editing]);

  // The keyboard: arrows move the selected picture (saved once they rest), Delete removes it,
  // Escape ends edit mode. Keys typed into a field are left alone.
  useEffect(() => {
    if (!editing) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const key = (event: KeyboardEvent) => {
      // DG-186: an open overlay, or a key another layer already used, is left alone.
      const action = designEditKey(event, picked !== null);
      if (!action) return;
      if (action.kind === "end") {
        // Normally the shell's keymap pops this layer first (`useLayer` above); marking the key
        // keeps the inspector and edit mode beneath it either way.
        event.preventDefault();
        setEditing(false);
        return;
      }
      const picture = picked;
      // Only a document's own picture is ever selected; a design's is never written here.
      if (!picture || !inDocument(picture)) return;
      if (action.kind === "remove") {
        event.preventDefault();
        remove(picture);
        return;
      }
      if (!picture.parentElement) return;
      event.preventDefault();
      const box = rectOf(boxOf(picture));
      const at = centreShare(rectOf(picture), box);
      const next = { x: at.x + action.dx, y: at.y + action.dy };
      place(picture, next.x, next.y);
      clearTimeout(timer);
      timer = setTimeout(
        () =>
          saveRef.current(
            picture,
            centreShare(rectOf(picture), rectOf(boxOf(picture))),
          ),
        NUDGE_SAVE_MS,
      );
    };
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
      clearTimeout(timer);
    };
  });

  /** Takes a document picture's directive out of the text; a design's picture stays. */
  function remove(picture: HTMLImageElement) {
    if (!inDocument(picture)) return;
    const offset = Number(picture.getAttribute("data-offset"));
    if (!Number.isInteger(offset)) return;
    if (writeText((text) => removedDecorationText(text, offset))) {
      picture.remove();
      setSelected(null);
    }
  }

  /** The offset of a document picture that has a position of its own, else null. */
  function resettable(picture: HTMLImageElement | null): number | null {
    if (!picture || !inDocument(picture)) return null;
    const offset = Number(picture.getAttribute("data-offset"));
    const path = editRef.current;
    if (!Number.isInteger(offset) || !path) return null;
    return resetDecorationText(path.text(), offset) === null ? null : offset;
  }

  function resetPosition(picture: HTMLImageElement) {
    const offset = resettable(picture);
    if (offset === null) return;
    if (writeText((text) => resetDecorationText(text, offset)))
      setSelected(null);
  }

  function undo() {
    const last = history[history.length - 1];
    if (!last) return;
    setHistory((h) => h.slice(0, -1));
    setError(null);
    last();
  }

  if (!canEdit) return null;
  return (
    <div
      role="region"
      aria-label={L.region}
      data-slot="design-edit-layer"
      data-editing={editing ? "true" : "false"}
      // A bar across the top of the pages while editing (it covered the page's corner before);
      // a small button in the corner otherwise.
      className={cn(
        "absolute z-[4] flex gap-2 rounded-lg bg-surface-elevated p-2 shadow-ring-sm",
        editing
          ? "left-4 right-4 top-4 flex-row flex-wrap items-center"
          : "bottom-4 left-4 flex-col opacity-80 transition-opacity duration-fast hover:opacity-100 focus-within:opacity-100",
      )}
    >
      {editing ? (
        <>
          <Text
            variant="caption"
            tone="muted"
            data-slot="design-edit-hint"
            // DG-285: the guidance wraps instead of being cut off; the notice stays its title.
            className="min-w-48 flex-1 text-pretty"
            title={L.documentNotice}
          >
            {picked ? L.selectedInDocument(pieceName(picked)) : L.hint}
          </Text>
          <div className="flex flex-wrap items-center gap-1">
            <Button
              size="sm"
              variant="outline"
              disabled={!picked}
              onClick={() => picked && remove(picked)}
              data-design-action="remove"
            >
              <ImageOff aria-hidden="true" />
              {L.remove}
            </Button>
            {resettable(picked) !== null ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => picked && resetPosition(picked)}
                data-design-action="reset"
              >
                <LocateFixed aria-hidden="true" />
                {L.reset}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              disabled={history.length === 0}
              onClick={undo}
              data-design-action="undo"
            >
              <Undo2 aria-hidden="true" />
              {L.undo}
            </Button>
            <Button
              size="sm"
              onClick={() => setEditing(false)}
              data-design-action="done"
              className="ms-auto"
            >
              {L.done}
            </Button>
          </div>
          {/* A polite live region present from the start, so the sentence that arrives after the
              Design read is announced; it holds nothing for a person who may not change the design. */}
          <div
            role="status"
            aria-live="polite"
            data-slot="design-edit-home-status"
            className="basis-full empty:hidden"
          >
            {showsHome ? (
              <Text
                variant="caption"
                data-slot="design-edit-home"
                className="text-pretty"
              >
                {L.designHome}{" "}
                <Button
                  asChild
                  variant="link"
                  size="sm"
                  className="h-auto px-0"
                >
                  <a
                    href={toHash({
                      kind: "managed",
                      view: "design",
                      section: "documents",
                      ...(home?.documentId ? { id: home.documentId } : {}),
                    })}
                    data-design-action="open-design"
                  >
                    {L.openDesign(design?.label ?? "")}
                  </a>
                </Button>
              </Text>
            ) : null}
          </div>
          {/* The sentence above already says where design changes go: one message, not two. */}
          {error && !(showsHome && error === L.moved) ? (
            <Text variant="caption" role="alert" className="text-destructive">
              {error}
            </Text>
          ) : null}
        </>
      ) : (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setEditing(true)}
          data-design-action="edit"
        >
          <Pencil aria-hidden="true" />
          {L.edit}
        </Button>
      )}
    </div>
  );
}
