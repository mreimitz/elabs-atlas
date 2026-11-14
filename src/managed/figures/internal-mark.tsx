/**
 * DG-138 step 7: the "Internal" mark of a document's internal content. An `:::internal` block
 * shows its content under the mark; an embed the grammar marks internal (its own
 * `internal=true`, or an enclosing internal container) shows the mark above itself. One mark
 * covers everything inside it: an embed or an `:::internal` block within a marked block or a
 * marked embed (an override container's body) draws none of its own. Every hosted reader is internal today, so
 * nothing is hidden: the mark only says what a customer audience would not see. The mark is the
 * published outline `Badge`, as on the canvas, named by `data-slot="document-internal-mark"`.
 *
 * DG-141: on a surface drawn for a customer (a customer export's print view, `figure-display.ts`)
 * an internal block and an internal embed draw nothing at all, in the document and in every text
 * it includes.
 */
import { createContext, useContext, type ReactNode } from "react";
import { Badge } from "@elabs-ai/components-ui";
import { useFigureDisplay } from "./figure-display";

export const INTERNAL_LABELS = {
  mark: "Internal",
} as const;

/** True inside a marked `:::internal` block or internal embed, whose mark covers everything in it. */
const InsideInternalBlock = createContext(false);

export function InternalMark() {
  return (
    <Badge
      variant="outline"
      data-slot="document-internal-mark"
      className="self-start"
    >
      {INTERNAL_LABELS.mark}
    </Badge>
  );
}

/** An `:::internal` block: the mark (unless a mark around it covers it), then its content. */
export function InternalBlock({ children }: { children?: ReactNode }) {
  const covered = useContext(InsideInternalBlock);
  const { audience } = useFigureDisplay();
  if (audience === "customer") return null;
  return (
    <InsideInternalBlock.Provider value={true}>
      <div
        data-slot="document-internal"
        className="flex min-w-0 flex-col gap-3 rounded-md border border-dashed border-border px-4 py-3"
      >
        {covered ? null : <InternalMark />}
        {children}
      </div>
    </InsideInternalBlock.Provider>
  );
}

/** An internal embed: the mark above it, unless a mark around it covers it. */
export function InternalEmbed({ children }: { children?: ReactNode }) {
  const covered = useContext(InsideInternalBlock);
  const { audience } = useFigureDisplay();
  if (audience === "customer") return null;
  if (covered) return <>{children}</>;
  return (
    <InsideInternalBlock.Provider value={true}>
      <div
        data-slot="document-internal-embed"
        className="flex min-w-0 flex-col gap-2"
      >
        <InternalMark />
        {children}
      </div>
    </InsideInternalBlock.Provider>
  );
}
