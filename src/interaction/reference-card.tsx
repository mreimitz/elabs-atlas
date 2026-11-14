/**
 * DG-285: the parts of a referenced diagram's popup (RS-24 design specification, "Referenced-
 * diagram popup"; live review finding 13) that `CardBody` hands the shared card body.
 *
 * - Where it lives: `managed/reference-hosted` (the hosted folder; not in the published page).
 * - Its fitted preview with **Expand preview**: the same read-only `ComponentPreview`, larger, in
 *   brand-ui's `ExpandDialog` (as the link layer's Preview modal). Its trigger is a Radix
 *   `DialogTrigger`, so Escape and Close hand focus back to Expand preview.
 * - Its actions: **Open diagram** and **View usages** (the diagram's page with the Details
 *   panel's Used in tab, the place a Home card's Used in opens), both only when the reader may
 *   open the diagram's document.
 * - Its technical details, folded: the reference as written in YAML, copyable.
 *
 * Every word lives in `REFERENCE_LABELS` (`reference-labels.ts`). The previews themselves are
 * handed in (`preview`): the card draws `ComponentPreview`, and this file stays out of the
 * canvas's import cycle (DG-219 bound).
 */
import { useState, type ReactNode } from "react";
import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  CopyableValue,
  Dialog,
  DialogTrigger,
  ExpandDialog,
  Text,
  cn,
} from "@elabs-ai/components-ui";
import { ChevronRight, Maximize2 } from "lucide-react";
import { CanvasPreviewContext } from "./canvas-preview-context";
import { REFERENCE_LABELS, plainClick, referenceOf } from "./reference-labels";

export {
  REFERENCE_LABELS,
  plainClick,
  referenceName,
  referenceOf,
} from "./reference-labels";

/** The card's fitted preview and, under it, Expand preview. */
export function ReferencePreview({
  title,
  className,
  preview,
}: {
  title: string;
  className?: string;
  /** The diagram's read-only preview at a size (the card's, then the larger dialog's). */
  preview: (className: string | undefined) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div
      className="flex flex-col items-start gap-1"
      data-slot="reference-preview"
    >
      <CanvasPreviewContext.Provider value={true}>
        {preview(className)}
      </CanvasPreviewContext.Provider>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            data-slot="reference-preview-expand"
            aria-label={REFERENCE_LABELS.expandOf(title)}
          >
            <Maximize2 aria-hidden="true" />
            {REFERENCE_LABELS.expand}
          </Button>
        </DialogTrigger>
        <ExpandDialog
          data-slot="reference-preview-dialog"
          title={title}
          viewClassName="overflow-hidden p-0"
        >
          <CanvasPreviewContext.Provider value={true}>
            {preview("size-full min-h-[min(40rem,70dvh)]")}
          </CanvasPreviewContext.Provider>
        </ExpandDialog>
      </Dialog>
    </div>
  );
}

/** Open diagram and View usages, side by side at the card's foot. */
export function ReferenceActions({
  title,
  href,
  onOpen,
  onUsages,
}: {
  title: string;
  /** The diagram's page; absent: the reader may not open it, and neither action is offered. */
  href?: string;
  onOpen: () => void;
  /** Absent: its uses are not listed anywhere (local mode). */
  onUsages?: () => void;
}) {
  if (!href) return null;
  return (
    <div
      data-slot="details-card-actions"
      className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-3"
    >
      <Button asChild variant="link" size="sm" className="px-0">
        <a
          href={href}
          onClick={(event) => {
            if (!plainClick(event)) return;
            event.preventDefault();
            onOpen();
          }}
        >
          {REFERENCE_LABELS.open}
        </a>
      </Button>
      {onUsages ? (
        <Button asChild variant="link" size="sm" className="px-0">
          <a
            href={href}
            aria-label={REFERENCE_LABELS.usagesOf(title)}
            data-slot="details-card-view-usages"
            onClick={(event) => {
              if (!plainClick(event)) return;
              event.preventDefault();
              onUsages();
            }}
          >
            {REFERENCE_LABELS.usages}
          </a>
        </Button>
      ) : null}
    </div>
  );
}

/** The reference as written in YAML, folded away and copyable. */
export function ReferenceTechnical({
  componentPath,
}: {
  componentPath: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      data-slot="details-card-technical"
      className="flex flex-col items-start gap-2"
    >
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className="-ms-2">
          <ChevronRight
            aria-hidden="true"
            className={cn(
              "transition-transform duration-fast ease-standard motion-reduce:transition-none",
              open && "rotate-90",
            )}
          />
          {REFERENCE_LABELS.technical}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="flex w-full min-w-0 flex-col gap-1">
        <Text variant="meta" tone="muted" as="span">
          {REFERENCE_LABELS.reference}
        </Text>
        <CopyableValue
          value={referenceOf(componentPath)}
          hint={REFERENCE_LABELS.copy}
          data-slot="details-card-reference"
          className="max-w-full [overflow-wrap:anywhere]"
          translate="no"
        />
      </CollapsibleContent>
    </Collapsible>
  );
}
