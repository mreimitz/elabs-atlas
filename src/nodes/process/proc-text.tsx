import { cn } from "@elabs-ai/components-ui";
import type { ProcTextBlock } from "../../spec/flow-spec/process-layout";
import {
  PROC_TEXT_CLASS,
  type ProcTextRole,
} from "../../layout/families/swimlane-layered-model";
import { local } from "../marketecture/marketecture-data";

/**
 * The one way process text is drawn (step titles, lane and phase headers, branch labels, notes):
 * the family's `ProcTextBlock` lines exactly as given, one per line, never re-wrapped, set in the
 * role's type classes (`PROC_TEXT_CLASS`: the same ones the family measured with), so the drawn
 * glyphs match the measured box at every density. The block's `fontSize` and `lineHeight` are
 * the default-density numbers the estimate used; they are not painted.
 */
export function ProcTextLines({
  block,
  role,
  align = "center",
  className,
}: {
  block: ProcTextBlock;
  role: ProcTextRole;
  align?: "center" | "start";
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex size-full flex-col justify-center text-foreground",
        PROC_TEXT_CLASS[role],
        align === "center" ? "items-center text-center" : "items-start",
        className,
      )}
    >
      {block.lines.map((line, index) => (
        <span key={index} className="block whitespace-pre">
          {line}
        </span>
      ))}
    </div>
  );
}

/** `ProcTextLines` placed in its box, in the coordinates of a node whose box starts at `origin`. */
export function ProcText({
  block,
  origin,
  role,
  align,
  slot,
}: {
  block: ProcTextBlock;
  origin: { x: number; y: number };
  role: ProcTextRole;
  align?: "center" | "start";
  slot: string;
}) {
  return (
    <div
      data-slot={slot}
      data-role={role}
      className="pointer-events-none absolute"
      style={local(block.box, origin)}
    >
      <ProcTextLines block={block} role={role} align={align} />
    </div>
  );
}
