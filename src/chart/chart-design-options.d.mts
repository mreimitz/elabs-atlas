import type { Chart } from "../spec/chart-source.mjs";

export interface DesignChoice {
  id: string;
  label: string;
  /** The value written in `design`; undefined leaves the option out (Automatic). */
  value: unknown;
}
export interface DesignOption {
  id: string;
  path: readonly string[];
  label: string;
  kind: "choice" | "switch" | "number" | "text";
  choices?: readonly DesignChoice[];
  draws: readonly string[];
  more: boolean;
  time: boolean;
  help?: string;
  min?: number;
  max?: number;
}
export const DESIGN_OPTIONS: readonly DesignOption[];
export function designOptionsFor(chart: Chart): DesignOption[];
export function designValue(chart: Chart, option: DesignOption): unknown;
export function designChoice(
  option: DesignOption,
  value: unknown,
): DesignChoice | null;
export function checkDesignValue(
  option: DesignOption,
  value: unknown,
): string | null;
export function designSpec(chart: Chart): Record<string, unknown>;
