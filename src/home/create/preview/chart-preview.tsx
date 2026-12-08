/** DG-580: a new chart on its sheet, drawn at a column's width and scaled to fit whole. */
import { useMemo } from "react";
import { ChartSheet } from "../../../chart/chart-sheet";
import { loadChart } from "../../../spec/chart-source.mjs";
import { PreviewPicture, useSize, type PreviewProps } from "./picture";

/** The width the sheet is laid out at: wide enough for an arrangement's columns to show. */
const SHEET_PX = 640;

export default function ChartPreview({ text, onSettled }: PreviewProps) {
  const [frame, room] = useSize<HTMLDivElement>();
  const [sheet, drawn] = useSize<HTMLDivElement>();
  const chart = useMemo(() => loadChart(text).chart, [text]);
  const scale = Math.min(
    room.width / SHEET_PX,
    drawn.height > 0 ? room.height / drawn.height : 1,
  );
  return (
    <PreviewPicture
      type="chart"
      text={text}
      failed={!chart}
      settled={(root) =>
        root.querySelector('[data-part="chart-sheet-loading"]') === null &&
        root.querySelector("svg, table, [data-part]") !== null
      }
      onSettled={onSettled}
      className="bg-card"
    >
      <div ref={frame} className="absolute inset-0">
        <div
          ref={sheet}
          className="absolute top-1/2 left-1/2 w-160"
          style={{ transform: `translate(-50%, -50%) scale(${scale})` }}
        >
          {chart ? (
            <ChartSheet
              chart={chart}
              paper
              className="max-w-none! rounded-none! border-0! shadow-none!"
            />
          ) : null}
        </div>
      </div>
    </PreviewPicture>
  );
}
