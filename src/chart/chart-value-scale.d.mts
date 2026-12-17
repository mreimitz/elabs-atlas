import type { ChartSpec } from "@elabs-ai/components-charts";

export interface ValueScale {
  domain: [number, number];
  ticks: number[];
}
export declare function niceScale(low: number, high: number): ValueScale;
export declare function stackDomain(
  stacks: readonly (readonly unknown[])[],
  others?: readonly unknown[],
): [number, number];
export declare function fromMiddle(
  amounts: readonly (number | null)[],
): (number | null)[];
export declare const NO_VALUE_AXIS: string;
export declare function withoutValueAxis(spec: ChartSpec): ChartSpec;
