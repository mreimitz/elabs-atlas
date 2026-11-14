import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@elabs-ai/components-ui";
import { passEscapeThrough } from "./layer-stack"; // owner 2026-10-25: one Escape

/**
 * The breadcrumb, with the folder path card when `shown` (the bar cut it down to its name).
 * One tree either way: a managed document's folders arrive after its page shows and the bar
 * can narrow later, and swapping the tree would rebuild the open File menu closed (hosted walk
 * 2026-10-25).
 */
export function PathCard({
  path,
  shown,
  children,
}: {
  path: string[];
  shown: boolean;
  children: ReactNode;
}) {
  return (
    <CollapsedTrail path={path} shown={shown}>
      {children}
    </CollapsedTrail>
  );
}

/** An open dialog or menu, above which the breadcrumb's path card never opens. */
const OPEN_OVERLAY =
  '[role="dialog"][data-state="open"],[role="alertdialog"][data-state="open"],[role="menu"][data-state="open"]';

/**
 * Owner 2026-10-10: the whole folder path of a breadcrumb cut down to its name, on hover or
 * focus. Visual only (the folders stay in the breadcrumb for screen readers); a click opens
 * the File menu and closes this card. Portaled like the capability box's card, so the bar's
 * truncating crumbs never clip it.
 */
function CollapsedTrail({
  path,
  shown,
  children,
}: {
  path: string[];
  shown: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <HoverCard
      openDelay={300}
      closeDelay={100}
      // A bar that widens again shows the folders themselves, and the card goes.
      open={open && shown}
      // The File menu hands the focus back to its trigger, inside this card's, when it closes,
      // also after it opened History or another dialog. The card would then open above that
      // dialog and take its Escape (2026-10-20), so it never opens while a dialog or menu is.
      onOpenChange={(next) =>
        setOpen(next && shown && !document.querySelector(OPEN_OVERLAY))
      }
    >
      <HoverCardTrigger asChild onPointerDown={() => setOpen(false)}>
        {children}
      </HoverCardTrigger>
      {shown &&
        createPortal(
          <div className="pointer-events-none">
            <HoverCardContent
              aria-hidden="true"
              align="start"
              collisionPadding={12}
              data-slot="breadcrumb-trail-card"
              // It closes on Escape and lets the key through: one Escape also closes the
              // Details panel or the layer beneath (owner decision 2026-10-25).
              onEscapeKeyDown={passEscapeThrough}
              className="pointer-events-none w-auto max-w-96 text-caption"
            >
              <p className="flex flex-wrap items-center gap-1 text-muted-foreground">
                {path.map((part, index) => (
                  <span key={`${index}-${part}`} className="contents">
                    {index > 0 ? <span aria-hidden="true">›</span> : null}
                    <span
                      className={
                        index === path.length - 1
                          ? "font-medium text-foreground"
                          : undefined
                      }
                    >
                      {part}
                    </span>
                  </span>
                ))}
              </p>
            </HoverCardContent>
          </div>,
          document.body,
        )}
    </HoverCard>
  );
}
