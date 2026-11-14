import { FlowNodeCard, type NodeProps } from "../../compat/flow";
import type { SeqNoteNode } from "./sequence-data";

/** Size of the folded corner. */
const FOLD = 10;

/**
 * `seq/note` — a UML note: a sheet with a folded top-right corner, in the architecture note's
 * quiet ink (`bg-surface-muted`, strong dashed-weight border carried by the outline). A
 * `FlowNodeCard`, so it keeps the selection ring and the proxied focus indicator; the card's
 * own border and fill are replaced by the outline drawn behind the text.
 */
export function SequenceNoteNode({ data, selected }: NodeProps<SeqNoteNode>) {
  const { width, height } = data.geometry.rect;
  return (
    <FlowNodeCard
      data-slot="seq-note"
      selected={selected}
      className="rounded-none border-0 bg-transparent shadow-none"
      style={{ width, height }}
    >
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-visible"
        width={width}
        height={height}
      >
        <path
          data-slot="seq-note-sheet"
          className="fill-surface-muted stroke-border-strong"
          strokeWidth={1.5}
          strokeLinejoin="round"
          d={`M0 0H${width - FOLD}L${width} ${FOLD}V${height}H0Z`}
        />
        <path
          className="fill-card stroke-border-strong"
          strokeWidth={1.5}
          strokeLinejoin="round"
          d={`M${width - FOLD} 0V${FOLD}H${width}`}
        />
      </svg>
      <p
        className="nodrag relative flex h-full select-text items-center break-words px-3 pe-4 text-caption text-foreground"
        data-slot="seq-note-text"
      >
        {data.text}
      </p>
    </FlowNodeCard>
  );
}
