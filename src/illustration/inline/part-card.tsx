/**
 * DG-183: the card a part of an inline illustration shows while it is hovered or stepped to with
 * the keyboard: its title and its documentation (Markdown, drawn by the documentation renderer as
 * safe prose). The same ui `Popover` and size caps as a node's detail card
 * (`interaction/details-card.tsx`), anchored on the part's live box. It never takes focus, so the
 * keyboard stays on the drawing; it is portaled, so an export never contains it.
 */
import { useRef } from "react";
import {
  Heading,
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@elabs-ai/components-ui";
import { DocumentationMarkdown } from "../../documentation/documentation-markdown";
import { DETAILS_CARD_CLASS } from "../../interaction/details-card-class";

/** What an illustration file says about one of its parts (by `data-part` id). */
export interface IllustrationPartInfo {
  title?: string;
  /** Markdown. */
  documentation?: string;
}

export function IllustrationPartCard({
  part,
  info,
  label,
  titleId,
  onPointerEnter,
  onPointerLeave,
  onDismiss,
}: {
  /** The part's live element; the card stands beside it. */
  part: Element;
  info: IllustrationPartInfo;
  /** The heading when the part has no title of its own. */
  label: string;
  titleId: string;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
  onDismiss: () => void;
}) {
  const shown = useRef(part);
  shown.current = part;
  const anchor = useRef({
    getBoundingClientRect: () =>
      shown.current.isConnected
        ? shown.current.getBoundingClientRect()
        : new DOMRect(),
  });
  const title = info.title?.trim() || label;
  const documentation = info.documentation?.trim();
  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) onDismiss();
      }}
    >
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent
        side="right"
        align="start"
        collisionPadding={8}
        aria-labelledby={titleId}
        data-slot="illustration-part-card"
        data-diagram-export="exclude"
        className={DETAILS_CARD_CLASS}
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <div
          data-slot="details-card-header"
          className={
            documentation
              ? "flex min-w-0 flex-col border-b border-border pb-3"
              : "flex min-w-0 flex-col"
          }
        >
          <Heading
            level={2}
            size="subtitle"
            id={titleId}
            className="break-words"
          >
            {title}
          </Heading>
        </div>
        {documentation ? <DocumentationMarkdown text={documentation} /> : null}
      </PopoverContent>
    </Popover>
  );
}
