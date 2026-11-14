/**
 * DG-85 — a cover composed from the diagram's own structure: its zones as plates, its nodes as
 * marks, its flows as a strip of hairline ticks. HTML and tokens only (vendor marks are HTML),
 * so it is crisp at any size and follows the theme. Decorative: the card's title names the item.
 * No file writes, no hidden canvases.
 */
import { useMemo } from "react";
import { Text, cn } from "@elabs-ai/components-ui";
import { useCatalog } from "../catalog/catalog-service";
import { ArchMark } from "../nodes/arch-mark";
import type { DiagramShape, ShapeMark } from "../workspace/diagram-shape";
import { fingerprintLayout } from "./fingerprint-layout";

const TIER_CLASS = {
  0: "bg-surface-muted",
  1: "bg-card",
  2: "bg-surface-elevated",
} as const;

function Mark({ icon }: { icon: string | undefined }) {
  return (
    <span
      data-slot="fingerprint-mark"
      className="flex size-7 shrink-0 items-center justify-center rounded-sm border border-border bg-card"
    >
      <ArchMark icon={icon} size={16} />
    </span>
  );
}

export function FingerprintCover({
  shape,
  className,
}: {
  shape: DiagramShape;
  className?: string;
}) {
  const { entries } = useCatalog();
  const print = useMemo(() => fingerprintLayout(shape), [shape]);
  const iconOf = (mark: ShapeMark) =>
    mark.icon ??
    (mark.ref?.startsWith("catalog/")
      ? entries.get(mark.ref.slice("catalog/".length))?.icon
      : undefined);
  return (
    <div
      data-slot="fingerprint"
      aria-hidden="true"
      className={cn(
        "relative flex h-full w-full flex-col justify-between gap-3 overflow-hidden p-4",
        className,
      )}
    >
      <div className="flex min-h-0 flex-1 flex-wrap content-start items-start gap-2">
        {print.plates.map((plate) => (
          <div
            key={plate.id}
            data-slot="fingerprint-plate"
            data-tier={plate.tier}
            className={cn(
              "flex max-w-full flex-col gap-1.5 rounded-md border border-border p-2",
              TIER_CLASS[plate.tier],
              plate.tier === 1 && "ms-3",
              plate.tier === 2 && "ms-6",
            )}
          >
            {plate.title ? (
              <Text
                as="span"
                variant="meta"
                tone="muted"
                className="max-w-48 truncate"
              >
                {plate.title}
              </Text>
            ) : null}
            <div className="flex flex-wrap items-center gap-1.5">
              {plate.marks.map((mark) => (
                <Mark key={mark.id} icon={iconOf(mark)} />
              ))}
              {plate.more ? (
                <Text as="span" variant="meta" tone="muted">
                  +{plate.more}
                </Text>
              ) : null}
            </div>
          </div>
        ))}
        {print.loose.length ? (
          <div className="flex flex-wrap items-center gap-1.5 p-1">
            {print.loose.map((mark) => (
              <Mark key={mark.id} icon={iconOf(mark)} />
            ))}
          </div>
        ) : null}
      </div>
      {print.ticks ? (
        <div
          data-slot="fingerprint-flows"
          className="flex shrink-0 items-center gap-1"
        >
          {Array.from({ length: print.ticks }, (_, index) => (
            <span key={index} className="h-px w-3 bg-border-strong" />
          ))}
          {print.moreFlows ? (
            <Text as="span" variant="meta" tone="muted" className="ms-1">
              +{print.moreFlows}
            </Text>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Whether a shape has anything a cover can draw. */
export function hasFingerprint(
  shape: DiagramShape | undefined,
): shape is DiagramShape {
  return Boolean(
    shape &&
    (shape.zones.some((zone) => zone.marks.length) || shape.nodes.length),
  );
}
