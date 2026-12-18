import type { Chart, ChartPanels } from "../spec/chart-source.mjs";

export declare const PANELS_NONE: "__none__";
export declare const PANELS_BY_SERIES: "__series__";
export declare const BASELINE_NONE: "__none__";

export interface PanelChoice {
  value: string;
  label: string;
}

export declare function splitBySeries(chart: Chart): boolean;
export declare function panelSplitChoices(chart: Chart): {
  value: string;
  choices: PanelChoice[];
};
export declare function panelSplitPatch(
  value: string,
): Partial<ChartPanels> | null;
export declare function baselineChoices(chart: Chart): PanelChoice[];
export declare function firstPanel(
  chart: Chart,
): { key: string; name: string } | null;
