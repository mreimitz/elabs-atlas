/** Types of pack-layering.mjs (organization pack layering rule). */
export declare class PackLayerError extends Error {
  readonly code: "pack-layer-invalid";
  readonly id: string | null;
  readonly field: string | null;
}
export declare function layerById<T extends Record<string, unknown>>(
  base: readonly T[],
  pack?: readonly Partial<T>[],
  options?: { key?: string; overridable?: readonly string[] },
): T[];
export declare function layerMap<T>(
  base: Readonly<Record<string, T>>,
  pack?: Readonly<Record<string, T>>,
): Record<string, T>;
