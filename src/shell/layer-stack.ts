/**
 * DG-186 — one overlay layer stack, and the Escape contract: Escape closes exactly the topmost
 * open layer and nothing beneath it.
 *
 * The stack, top first:
 * 1. Dialogs, menus, popovers and dropdown lists (the explorer is a dialog too). They are the
 *    design system's Radix layers: each closes itself on Escape, only the topmost one does, and
 *    it marks the key handled (`preventDefault`). They register here by being open in the
 *    page (`openOverlays`), whatever element the key came from: a check of the key's target
 *    alone misses a key pressed while focus sits outside the open layer. Keys other than
 *    Escape (story arrows, tab cycling) stop only for the layers that take the keyboard
 *    (`modalOverlayOpen`), not for a node's details card.
 * 2. App layers registered with `registerLayer` / `useLayer` while they are open, newest on
 *    top (a document's picture editing, `design-edit-layer.tsx`). The shell's keymap pops the
 *    top one (`popTopLayer`) before its own chain, so that Escape ends picture editing only.
 * 3. The shell's own chain, in the keymap: the inspector, then edit mode (which asks first when
 *    there are unsaved changes), then presenting (its own view owns that key).
 *
 * Every other Escape handler in the app asks `escapeOwnedByOverlay` first, so a key that closes
 * a dialog never also leaves edit mode, closes the explorer or ends a story.
 *
 * Menus also leave quickly (finding C2): a closing menu takes no clicks, its exit animation is
 * at most 120 ms, and after a keyboard dismissal it has none (`index.css`, `data-overlay-input`).
 */
import { useEffect, useRef, type RefObject } from "react";

/** Open Radix layers: a dialog, an alert, a menu, a dropdown list or a popover's content. */
const OPEN_OVERLAY = [
  '[role="dialog"][data-state="open"]',
  '[role="alertdialog"][data-state="open"]',
  '[role="menu"][data-state="open"]',
  '[role="listbox"][data-state="open"]',
  '[data-radix-popper-content-wrapper] > [data-state="open"]',
].join(", ");

/** Whether a dialog, menu, popover or dropdown list is open anywhere in the page. */
export function overlayOpen(
  root: ParentNode | undefined = globalThis.document,
): boolean {
  return (
    typeof root?.querySelector === "function" &&
    root.querySelector(OPEN_OVERLAY) !== null
  );
}

/**
 * The open layers that take the keyboard: dialogs, alerts, menus and dropdown lists. A node's
 * details card is a popover (`role="dialog"`) that a resting pointer opens; it takes no keys
 * but its own Escape, so it is not one. Nor is a person's card (`person-card.tsx`) that a resting
 * pointer opened; one that holds the keyboard's focus is.
 */
const MODAL_OVERLAY = [
  '[role="dialog"][data-state="open"]:not([data-slot="details-card"]):not([data-slot="person-pop"]:not(:focus-within))',
  '[role="alertdialog"][data-state="open"]',
  '[role="menu"][data-state="open"]',
  '[role="listbox"][data-state="open"]',
].join(", ");

/**
 * Whether a layer that takes the keyboard is open (`MODAL_OVERLAY`); one matching `except`
 * (the explorer, for the shell's tab keys) does not count.
 */
export function modalOverlayOpen(
  root: ParentNode | undefined = globalThis.document,
  except?: string,
): boolean {
  if (typeof root?.querySelectorAll !== "function") return false;
  return [...root.querySelectorAll(MODAL_OVERLAY)].some(
    (layer) => except === undefined || !layer.matches(except),
  );
}

/**
 * A card a resting pointer opens that takes no keys and shows nothing to act on (the title's
 * trail card, `top-bar.tsx`; a person's name unrolled from their face, `person-card.tsx`). Radix
 * closes it on Escape and marks the key used, but the same Escape still reaches the layer beneath
 * it: owner decision 2026-10-25, one Escape closes the Details panel while the card shows.
 */
const PASS_THROUGH_OVERLAY =
  '[data-slot="breadcrumb-trail-card"], [data-slot="person-pop"][data-mode="name"]';

/** The Escapes a pass-through card closed on (its `onEscapeKeyDown` adds them). */
const passedThrough = new WeakSet<object>();

/** A pass-through card's `onEscapeKeyDown`: the key it closes on still reaches the app. */
export function passEscapeThrough(event: object): void {
  passedThrough.add(event);
}

/**
 * A dialog, menu, list or popover still fading out (`data-state="closed"`, at most 120 ms after
 * a pointer picked an item, `index.css`). Its Radix layer still hears Escape and marks the key
 * used, though it is no longer a layer anyone sees.
 */
const CLOSING_OVERLAY = OPEN_OVERLAY.replaceAll('"open"', '"closed"');

/**
 * An Escape pressed while no overlay is open but one is still fading out belongs to the app:
 * one Escape right after a File menu choice closes the Details panel it opened (DG-246).
 */
function passClosingEscape(event: KeyboardEvent, root: ParentNode): void {
  if (event.key !== "Escape" || escapeOverlayOpen(root)) return;
  if (root.querySelector(CLOSING_OVERLAY)) passEscapeThrough(event);
}

/**
 * A handler uses a key a pass-through card closed on (DG-520: the story board's selection
 * beneath its hover tip): the key counts as used from here on, so the layers below wait.
 */
export function takeKey(event: Pick<KeyboardEvent, "preventDefault">): void {
  event.preventDefault();
  passedThrough.delete(event);
}

/** Whether a handler before this one used the key; a pass-through card's Escape is unused. */
export function keyUsed(
  event: Pick<KeyboardEvent, "defaultPrevented">,
): boolean {
  return event.defaultPrevented && !passedThrough.has(event);
}

/** Whether an overlay that owns Escape is open: any open overlay but a pass-through card. */
export function escapeOverlayOpen(
  root: ParentNode | undefined = globalThis.document,
): boolean {
  if (typeof root?.querySelectorAll !== "function") return false;
  return [...root.querySelectorAll(OPEN_OVERLAY)].some(
    (layer) => !layer.matches(PASS_THROUGH_OVERLAY),
  );
}

/**
 * Whether this Escape belongs to an open overlay (or was already used): the caller leaves it
 * alone. Overlays close themselves; an app layer beneath one must not react to the same key.
 * A pass-through card (`PASS_THROUGH_OVERLAY`) owns neither the key nor its use.
 */
export function escapeOwnedByOverlay(
  event: Pick<KeyboardEvent, "defaultPrevented">,
  root: ParentNode | undefined = globalThis.document,
): boolean {
  return keyUsed(event) || escapeOverlayOpen(root);
}

// ── App layers ─────────────────────────────────────────────────────────────────────────

export interface Layer {
  /** A name for tests and the keyboard documentation. */
  id: string;
  /** Closes the layer (Escape on the top layer calls it). */
  close: () => void;
}

const layers: Layer[] = [];

/** Puts `layer` on top of the stack; returns its removal. */
export function registerLayer(layer: Layer): () => void {
  layers.push(layer);
  return () => {
    const at = layers.lastIndexOf(layer);
    if (at >= 0) layers.splice(at, 1);
  };
}

/**
 * Escape for the app layers: when no overlay owns the key, the topmost registered layer closes,
 * and the key goes no further. True when a layer took it.
 */
export function popTopLayer(
  event: Pick<KeyboardEvent, "key" | "defaultPrevented" | "preventDefault"> &
    Partial<Pick<KeyboardEvent, "stopPropagation">>,
  root?: ParentNode,
): boolean {
  if (event.key !== "Escape" || escapeOwnedByOverlay(event, root)) return false;
  const top = layers.at(-1);
  if (!top) return false;
  event.preventDefault();
  event.stopPropagation?.();
  top.close();
  return true;
}

/** Registers a layer while `active` holds; `close` may change between renders. */
export function useLayer(active: boolean, id: string, close: () => void): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!active) return;
    return registerLayer({ id, close: () => latest.current() });
  }, [active, id]);
}

// ── A dialog over a dialog ─────────────────────────────────────────────────────────────

/**
 * DG-215: Escape for a dialog opened over another dialog (a decision's confirmation over the
 * Reviews modal). Radix works out which of its layers hears Escape while rendering
 * (`isHighestLayer` in DismissableLayer), so between the inner dialog mounting and both layers
 * rendering again, the outer dialog still holds the only Escape listener, and an Escape pressed
 * then closes the outer dialog instead of the inner one. While `open`, this listens on the
 * window in the capture phase (before Radix's document listeners): an Escape pressed inside
 * the inner dialog stops there and calls `close`. Any other key, or an Escape from outside it,
 * is left alone; the listener goes when `open` ends. `content` is the inner dialog's content or
 * any element inside it (a dialog that takes no ref, `ConfirmDialog`, gets a hidden marker).
 */
export function useNestedDialogEscape(
  open: boolean,
  content: RefObject<Element | null>,
  close: () => void,
): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      const inside =
        content.current?.closest('[role="dialog"], [role="alertdialog"]') ??
        null;
      if (event.key !== "Escape" || event.defaultPrevented || !inside) return;
      if (!(event.target instanceof Node) || !inside.contains(event.target))
        return;
      event.preventDefault();
      event.stopPropagation();
      latest.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, content]);
}

// ── How the last overlay was dismissed (C2) ────────────────────────────────────────────

/** `<html data-overlay-input="keyboard|pointer">`: the stylesheet drops the fade after a key. */
const OVERLAY_INPUT_ATTRIBUTE = "data-overlay-input";

/**
 * Records whether the last input was a key or a pointer, on the root element, before Radix
 * hears it (window, capture phase): a menu closed from the keyboard then unmounts at once
 * instead of fading. An Escape that only a fading overlay would take passes through to the app
 * (`passClosingEscape`). Returns the removal.
 */
export function trackOverlayInput(target: Window = window): () => void {
  const root = target.document.documentElement;
  const keyboard = (event: KeyboardEvent) => {
    root.setAttribute(OVERLAY_INPUT_ATTRIBUTE, "keyboard");
    passClosingEscape(event, target.document);
  };
  const pointer = () => root.setAttribute(OVERLAY_INPUT_ATTRIBUTE, "pointer");
  target.addEventListener("keydown", keyboard, true);
  target.addEventListener("pointerdown", pointer, true);
  return () => {
    target.removeEventListener("keydown", keyboard, true);
    target.removeEventListener("pointerdown", pointer, true);
  };
}
