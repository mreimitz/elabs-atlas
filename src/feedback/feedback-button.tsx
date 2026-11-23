/**
 * DG-308 — the lightbulb beside the notification bell: it freezes the screen and opens the
 * feedback overlay on the picture. Shown to every signed-in person on the hosted server (the
 * bell's own rule).
 *
 * Owner requirement (2026-11-01): the lightbulb stays usable while any modal dialog is open (the
 * Settings sheet, a confirm dialog), takes an on-brand highlight while one is, and captures the
 * screen WITH the modal, which it must not close or change. A modal makes everything outside it
 * inert in four ways: `pointer-events: none` on the body, `aria-hidden` on its siblings, a
 * dismissable layer that closes on any press or focus outside it, and a focus scope that pulls
 * focus back in. So while `useOpenModal` sees one, a copy of the button is drawn in a portal
 * exactly over the header button, above every layer, with `pointer-events: auto`. It is
 * mounted after the modal opened, so the modal did not hide it. Its press is handled by native
 * listeners that stop the event before it reaches the document (where the layer listens) and
 * cancel the mouse-down (so focus never leaves the modal); the click starts the capture. The
 * copy is marked `data-feedback-exclude`, so the picture shows the screen as it was. The
 * feedback overlay itself is a dialog nested above the modal; closing it returns focus to where
 * it was, inside the modal.
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
} from "react";
import { createPortal } from "react-dom";
import { Lightbulb } from "lucide-react";
import { IconButton, Separator, Spinner, toast } from "@elabs-ai/components-ui";
import { useInboxShown } from "../managed/inbox-button";
import { captureScreen, releaseCapture, type Capture } from "./capture";
import { FeedbackOverlay } from "./feedback-overlay";
import { FEEDBACK_LABELS } from "./labels";
import { findOpenDialog, useOpenModal } from "./modal-watch";

/** The lightbulb's look while a modal is open: lifted on the card surface, primary ink and ring. */
export const MODAL_HIGHLIGHT =
  "bg-card text-primary shadow-md ring-1 ring-primary/50 hover:bg-accent hover:text-primary";

/**
 * Closing the overlay hands focus back to the lightbulb (`returnFocus`), and Radix opens a
 * tooltip on any focus: "Send feedback" then stayed open over the page's toolbar (it covered a
 * document's Edit) until focus moved on. Only keyboard focus (or a pointer resting on the button)
 * shows it; a cancelled event skips Radix's own handler, as on the document tabs.
 */
export function tooltipOnKeyboardFocus(event: FocusEvent<HTMLElement>) {
  if (!event.currentTarget.matches(":focus-visible")) event.preventDefault();
}

/** Above every brand-ui layer (dialogs, sheets and popovers sit at z-50). */
const FLOAT_LAYER = 100;

/** The lightbulb and its separator from the bell: only for a signed-in person on the hosted server. */
export function FeedbackButton() {
  return useInboxShown() ? <HostedFeedbackButton /> : null;
}

function HostedFeedbackButton() {
  const button = useRef<HTMLButtonElement>(null);
  const [capture, setCapture] = useState<Capture | null>(null);
  const [busy, setBusy] = useState(false);
  const returnTo = useRef<HTMLElement | null>(null);
  // DG-422: inside a phone's open sidebar sheet the button itself is reachable; no copy.
  const modal = useOpenModal(capture === null, button);

  async function start() {
    if (busy || capture) return;
    const active = document.activeElement;
    returnTo.current =
      active instanceof HTMLElement && active !== document.body ? active : null;
    // Earlier toasts would cover the overlay's Send; the picture leaves them out as well.
    toast.dismiss();
    setBusy(true);
    try {
      setCapture(await captureScreen());
    } catch (error) {
      toast.error(FEEDBACK_LABELS.captureFailed, {
        description: FEEDBACK_LABELS.captureFailedDetail,
      });
      console.warn("feedback capture failed", error);
    } finally {
      setBusy(false);
    }
  }

  function close() {
    releaseCapture(capture);
    setCapture(null);
  }

  // The picture's object URL goes with the button.
  const held = useRef<Capture | null>(null);
  held.current = capture;
  useEffect(() => () => releaseCapture(held.current), []);

  const label = busy ? FEEDBACK_LABELS.capturing : FEEDBACK_LABELS.button;
  // While capturing, the lightbulb is hidden, not removed: the picture shows it (and leaves the
  // spinner out), so the frozen screen looks as it did before the press.
  const icon = (
    <>
      <Lightbulb
        aria-hidden="true"
        data-feedback-icon=""
        className={busy ? "hidden" : undefined}
      />
      {busy ? (
        <span data-feedback-exclude="" className="inline-flex">
          <Spinner aria-hidden="true" label={FEEDBACK_LABELS.capturing} />
        </span>
      ) : null}
    </>
  );
  return (
    <>
      <IconButton
        ref={button}
        variant="ghost"
        size="icon-sm"
        side="bottom"
        label={label}
        icon={icon}
        aria-busy={busy || undefined}
        data-feedback-button=""
        onFocus={tooltipOnKeyboardFocus}
        onClick={() => void start()}
      />
      <Separator
        orientation="vertical"
        data-slot="feedback-separator"
        className="mx-0.5 h-5"
      />
      {modal && !capture ? (
        <FloatingFeedbackButton
          anchor={button}
          label={label}
          icon={icon}
          busy={busy}
          onPress={() => void start()}
        />
      ) : null}
      {capture ? (
        <FeedbackOverlay
          capture={capture}
          onClose={close}
          returnFocus={() => {
            // Back where focus was; if that element is gone, into the modal that is still open
            // (the header button is inert under it), else onto the lightbulb.
            const target = returnTo.current;
            if (target?.isConnected) target.focus();
            else (findOpenDialog(document) ?? button.current)?.focus();
          }}
        />
      ) : null}
    </>
  );
}

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

function rectOf(element: HTMLElement | null): Rect | null {
  if (!element) return null;
  const { left, top, width, height } = element.getBoundingClientRect();
  return width > 0 && height > 0 ? { left, top, width, height } : null;
}

function sameRect(a: Rect | null, b: Rect | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.left === b.left &&
    a.top === b.top &&
    a.width === b.width &&
    a.height === b.height
  );
}

/** The copy over an open modal: same button, same place, highlighted, above every layer. */
function FloatingFeedbackButton({
  anchor,
  label,
  icon,
  busy,
  onPress,
}: {
  anchor: { current: HTMLButtonElement | null };
  label: string;
  icon: React.ReactNode;
  busy: boolean;
  onPress: () => void;
}) {
  const [rect, setRect] = useState<Rect | null>(() => rectOf(anchor.current));
  const own = useRef<HTMLButtonElement>(null);
  const press = useRef(onPress);
  press.current = onPress;

  // The header can still move while the modal opens (a route change re-lays the tab strip), so
  // the copy follows its button every frame while it is shown; a state update only on change.
  useLayoutEffect(() => {
    let frame = 0;
    const place = () => {
      const next = rectOf(anchor.current);
      setRect((current) => (sameRect(current, next) ? current : next));
      frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [anchor]);

  // Native listeners: the press must not reach the document, where the modal's dismissable
  // layer listens, and the mouse-down must not move focus out of the modal's focus scope.
  useEffect(() => {
    const element = own.current;
    if (!element) return;
    const hold = (event: Event) => {
      event.stopPropagation();
      event.preventDefault();
    };
    // A cancelled touch-start would also cancel the tap's click, so a touch is only stopped.
    const touch = (event: Event) => event.stopPropagation();
    const click = (event: Event) => {
      event.stopPropagation();
      event.preventDefault();
      press.current();
    };
    element.addEventListener("pointerdown", hold);
    element.addEventListener("mousedown", hold);
    element.addEventListener("touchstart", touch, { passive: true });
    element.addEventListener("click", click);
    return () => {
      element.removeEventListener("pointerdown", hold);
      element.removeEventListener("mousedown", hold);
      element.removeEventListener("touchstart", touch);
      element.removeEventListener("click", click);
    };
  }, [rect]);

  if (!rect || typeof document === "undefined") return null;
  return createPortal(
    <div
      data-feedback-exclude=""
      data-slot="feedback-floating"
      className="fixed flex items-center justify-center"
      style={{
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        zIndex: FLOAT_LAYER,
        pointerEvents: "auto",
      }}
    >
      <IconButton
        ref={own}
        variant="ghost"
        size="icon-sm"
        side="bottom"
        label={label}
        icon={icon}
        aria-busy={busy || undefined}
        data-feedback-button=""
        data-modal-open=""
        onFocus={tooltipOnKeyboardFocus}
        className={MODAL_HIGHLIGHT}
      />
    </div>,
    document.body,
  );
}
