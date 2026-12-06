/** Types of chart-frame.mjs: the frame texts of a chart and its data download (DG-562). */
import type { FrameText } from "../spec/chart-schema.mjs";
import type { Chart } from "../spec/chart-source.mjs";

export declare const FRAME_TEXT_LABELS: Readonly<Record<FrameText, string>>;
export declare function hiddenFrameTexts(
  chart: Pick<Chart, "text">,
): FrameText[];
export declare function chartDataCsv(chart: Pick<Chart, "data">): string;
export declare function chartDataFileName(chart: Pick<Chart, "title">): string;
export declare function chartDataHref(chart: Pick<Chart, "data">): string;
