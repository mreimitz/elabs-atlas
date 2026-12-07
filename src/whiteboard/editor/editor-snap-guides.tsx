import type { ReactNode } from "react";
import type { Rect } from "../../spec/whiteboard-source.mjs";
import type { SnapGuide } from "../../spec/whiteboard-snap.mjs";
import type { ViewTransform } from "../view-transform";

const STROKE = "var(--wb-selection)";
const MARK = 4;
const crisp = (screen: number) => Math.floor(screen) + 0.5;

function drawGuide(
  guide: Exclude<SnapGuide, { kind: "grid" }>,
  camera: ViewTransform,
  selection: Rect | null,
): ReactNode {
  const vertical = guide.axis === "x";
  const onAxis = (value: number) =>
    value * camera.k + (vertical ? camera.x : camera.y);
  const across = (value: number) =>
    value * camera.k + (vertical ? camera.y : camera.x);
  const segment = (a: number, b: number, c: number, d: number) =>
    vertical ? (
      <line x1={a} y1={b} x2={c} y2={d} />
    ) : (
      <line x1={b} y1={a} x2={d} y2={c} />
    );

  if (guide.kind === "reusable") {
    const at = crisp(onAxis(guide.at));
    return vertical ? (
      <line x1={at} x2={at} y1="0" y2="100%" />
    ) : (
      <line x1="0" x2="100%" y1={at} y2={at} />
    );
  }
  if (guide.kind === "line") {
    const at = crisp(onAxis(guide.at));
    const cross =
      selection && guide.anchor === "centre"
        ? across(
            vertical
              ? selection.y + selection.h / 2
              : selection.x + selection.w / 2,
          )
        : null;
    return (
      <>
        {segment(at, across(guide.from), at, across(guide.to))}
        {cross !== null && segment(at - MARK, cross, at + MARK, cross)}
      </>
    );
  }
  const cross = crisp(across(guide.cross));
  return guide.spans.map(([start, end]) => {
    const a = crisp(onAxis(start));
    const b = crisp(onAxis(end));
    const mid = (a + b) / 2;
    return (
      <g key={start}>
        {segment(a, cross - MARK, a, cross + MARK)}
        {segment(a, cross, b, cross)}
        {segment(b, cross - MARK, b, cross + MARK)}
        <text
          x={vertical ? mid : cross + 6}
          y={vertical ? cross - 6 : mid}
          textAnchor={vertical ? "middle" : "start"}
          stroke="var(--surface-elevated)"
          strokeWidth={3}
          strokeLinejoin="round"
          paintOrder="stroke"
          className="fill-(--wb-selection) text-xs tabular-nums"
        >
          {guide.gap}
        </text>
      </g>
    );
  });
}

export function EditorSnapGuides({
  guides,
  camera,
  selection,
}: {
  guides: readonly SnapGuide[];
  camera: ViewTransform;
  selection: Rect | null;
}) {
  return (
    <svg
      data-slot="whiteboard-snap-guides"
      className="absolute inset-0 size-full"
    >
      {guides.map(
        (guide) =>
          guide.kind !== "grid" && (
            <g
              key={guide.axis}
              data-axis={guide.axis}
              data-at={guide.at}
              data-kind={guide.kind}
              stroke={STROKE}
              strokeWidth={1}
            >
              {drawGuide(guide, camera, selection)}
            </g>
          ),
      )}
    </svg>
  );
}
