/**
 * DG-308 (owner requirement 2026-11-01) — whether a modal dialog covers the app, so the
 * lightbulb can stay reachable above it. Detected from the markup every modal surface already
 * has, not from any one dialog: an open brand-ui overlay (`dialog-overlay`, `sheet-overlay`,
 * `alert-dialog-overlay`, `drawer-overlay`, any `*-overlay` slot), an open alert dialog, or an
 * element that declares itself `aria-modal`. Elements inside the feedback overlay never count.
 */
import { type RefObject, useEffect, useState } from "react";

export const MODAL_SELECTOR = [
  '[data-slot$="-overlay"][data-state="open"]',
  '[role="alertdialog"][data-state="open"]',
  '[role="dialog"][aria-modal="true"]',
].join(", ");

/** Marks the feedback overlay; nothing inside it counts as "a modal is open". */
export const FEEDBACK_OVERLAY_ATTRIBUTE = "data-feedback-overlay";

/** The first open modal surface in `root`, or `null`. */
export function findOpenModal(root: ParentNode): Element | null {
  for (const element of root.querySelectorAll(MODAL_SELECTOR)) {
    if (element.closest(`[${FEEDBACK_OVERLAY_ATTRIBUTE}]`)) continue;
    return element;
  }
  return null;
}

/**
 * The open modal dialog's own content, where focus belongs when the element that held it before
 * the capture is gone (a theme switch re-draws its control): the topmost open dialog outside the
 * feedback overlay, or `null`.
 */
export function findOpenDialog(root: ParentNode): HTMLElement | null {
  const dialogs = [
    ...root.querySelectorAll<HTMLElement>(
      '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]',
    ),
  ].filter((element) => !element.closest(`[${FEEDBACK_OVERLAY_ATTRIBUTE}]`));
  return dialogs.at(-1) ?? null;
}

/**
 * DG-422: whether an open modal covers `anchor`. A control inside the topmost open dialog (the
 * lightbulb in a phone's sidebar sheet) is reachable as it is, so nothing covers it; with no
 * anchor, any open modal does.
 */
export function modalCovers(root: ParentNode, anchor: Element | null): boolean {
  if (findOpenModal(root) === null) return false;
  if (!anchor) return true;
  const dialogs = [
    ...root.querySelectorAll(
      '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="dialog"][aria-modal="true"]',
    ),
  ].filter((element) => !element.closest(`[${FEEDBACK_OVERLAY_ATTRIBUTE}]`));
  return !dialogs.at(-1)?.contains(anchor);
}

/**
 * Follow the document and report whether a modal covers `anchor` (any open modal when there is
 * none): once now, then after every change that can open or close one (an element added or
 * removed, `data-state` or `aria-modal` changing), at most once per frame.
 */
export function watchOpenModal(
  doc: Document,
  onChange: (open: boolean) => void,
  anchor: () => Element | null = () => null,
): () => void {
  let open = modalCovers(doc, anchor());
  onChange(open);
  let frame = 0;
  const check = () => {
    frame = 0;
    const next = modalCovers(doc, anchor());
    if (next === open) return;
    open = next;
    onChange(open);
  };
  const view = doc.defaultView;
  const schedule = () => {
    if (frame) return;
    frame = view?.requestAnimationFrame
      ? view.requestAnimationFrame(check)
      : (setTimeout(check, 16) as unknown as number);
  };
  const observer = new (view?.MutationObserver ?? MutationObserver)(schedule);
  observer.observe(doc.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["data-state", "aria-modal"],
  });
  return () => {
    observer.disconnect();
    if (frame && view?.cancelAnimationFrame) view.cancelAnimationFrame(frame);
  };
}

/**
 * Whether a modal covers the app, or `anchor` when given; `enabled: false` stops watching (the
 * feedback overlay is up).
 */
export function useOpenModal(
  enabled: boolean,
  anchor?: RefObject<Element | null>,
): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!enabled || typeof document === "undefined") {
      setOpen(false);
      return;
    }
    return watchOpenModal(document, setOpen, () => anchor?.current ?? null);
  }, [enabled, anchor]);
  return open;
}
