export interface ValueScale {
  domain: [number, number];
  ticks: number[];
}
export declare function niceScale(low: number, high: number): ValueScale;
export declare function stackDomain(
  stacks: readonly (readonly unknown[])[],
  others?: readonly unknown[],
): [number, number];
