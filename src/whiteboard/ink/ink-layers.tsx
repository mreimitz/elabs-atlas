/**
 * DG-535: what the pen and the eraser draw while they are used. Each layer reads one channel of
 * the ink session, so a sample renders the live stroke and no object, no bar and no canvas.
 */
import { memo, useSyncExternalStore } from "react";
import { roleStroke } from "../scene";
import { inkOpacity } from "./ink-path";
import type { InkSession } from "./ink-session";

const Piece = memo(function Piece({ d }: { d: string }) {
  return <path d={d} />;
});

/** The stroke in progress and Smart assist's outline over it, in board units. */
export const LiveInkLayer = memo(function LiveInkLayer({
  ink,
}: {
  ink: InkSession;
}) {
  const live = useSyncExternalStore(ink.live.subscribe, ink.live.get);
  const offer = useSyncExternalStore(ink.offer.subscribe, ink.offer.get);
  return (
    <>
      {live && (
        // The opacity is the group's: where two pieces meet, a highlighter is not darker.
        <g
          data-slot="whiteboard-live-ink"
          fill={roleStroke(live.style.color)}
          opacity={inkOpacity(live.style.brush)}
        >
          {live.chunks.map((d, index) => (
            <Piece key={index} d={d} />
          ))}
          <path d={live.tail} />
        </g>
      )}
      {offer && (
        <path
          data-slot="whiteboard-ink-offer"
          data-offer={offer.kind}
          d={offer.path}
          fill="none"
          stroke="var(--wb-selection)"
          strokeWidth={2}
          strokeDasharray="6 4"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </>
  );
});

/** The pen's dot or the eraser's ring, in screen pixels. */
export const InkMarkLayer = memo(function InkMarkLayer({
  ink,
}: {
  ink: InkSession;
}) {
  const mark = useSyncExternalStore(ink.mark.subscribe, ink.mark.get);
  if (!mark) return null;
  const dot = mark.kind === "dot";
  return (
    <circle
      data-slot="whiteboard-ink-mark"
      data-mark={mark.kind}
      cx={mark.screen.x}
      cy={mark.screen.y}
      r={mark.radius}
      fill={dot ? roleStroke(mark.color) : "none"}
      stroke={dot ? "none" : "var(--foreground)"}
      strokeWidth={1.5}
    />
  );
});
