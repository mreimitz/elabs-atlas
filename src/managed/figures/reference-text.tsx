/**
 * DG-177: what a document reference shows around its drawing, the same for every kind (diagram,
 * picture, story, element card, catalog entry): its own title and description above it, as a
 * chart shows them, and its footer (`caption`) below it. Each is the author's text from the
 * directive and is absent unless written: a reference shows only its drawing by default.
 *
 * The details a reader may want (what it is, its status, a link to open it) are a small card
 * that shows while the pointer is over the reference or focus is inside it, never on paper. It
 * stays in the page (not a portal), so a keyboard reaches its link.
 */
import type { ReactNode } from "react";
import { Text, cn } from "@elabs-ai/components-ui";

export function ReferenceHeading({
  title,
  description,
}: {
  title?: string;
  description?: string;
}) {
  if (!title && !description) return null;
  return (
    <div
      data-slot="reference-heading"
      className="flex min-w-0 flex-col gap-0.5"
    >
      {title ? (
        <Text
          as="span"
          data-slot="reference-title"
          className="font-semibold break-words text-foreground"
        >
          {title}
        </Text>
      ) : null}
      {description ? (
        <Text
          as="span"
          data-slot="reference-description"
          className="break-words text-muted-foreground"
        >
          {description}
        </Text>
      ) : null}
    </div>
  );
}

export function ReferenceFooter({
  id,
  children,
}: {
  id?: string;
  children?: ReactNode;
}) {
  if (children === undefined || children === null || children === "")
    return null;
  return (
    <figcaption
      id={id}
      data-slot="reference-footer"
      className="min-w-0 text-caption break-words text-muted-foreground"
    >
      {children}
    </figcaption>
  );
}

/**
 * The details card: shown over the reference's bottom right corner (the editor's Edit button
 * stands at the top) while it is hovered or holds focus. `children` is its content (a name,
 * marks, a link); nothing renders without it.
 *
 * Its width follows its content up to 20rem. It may be wider than a narrow reference (a small
 * picture, a figure in a narrow grid column): it never wraps below 12rem, and never runs wider
 * than the viewport.
 */
export function ReferenceDetails({
  children,
  className,
}: {
  children?: ReactNode;
  className?: string;
}) {
  if (!children) return null;
  return (
    <div
      data-slot="reference-details"
      className={cn(
        "pointer-events-none absolute end-2 bottom-2 z-10 flex w-max max-w-[min(20rem,max(calc(100%-1rem),12rem),calc(100vw-2rem))] flex-col gap-1 rounded-md border bg-popover px-3 py-2 text-popover-foreground opacity-0 shadow-md transition-opacity",
        "group-focus-within/reference:pointer-events-auto group-focus-within/reference:opacity-100 group-hover/reference:pointer-events-auto group-hover/reference:opacity-100",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** The class that makes an element the hover and focus group of its `ReferenceDetails`. */
export const REFERENCE_GROUP = "group/reference relative";
