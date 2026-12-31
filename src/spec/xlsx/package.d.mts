/** Types of package.mjs (DG-592). */
import type { XlsxLimits } from "./limits.mjs";
import type { ZipEntry } from "./zip.mjs";

export interface Relationship {
  target: string;
  type: string;
  external?: boolean;
}
export declare class Package {
  constructor(bytes: Uint8Array, limits: XlsxLimits);
  readonly bytes: Uint8Array;
  readonly limits: XlsxLimits;
  readonly entries: Map<string, ZipEntry>;
  /** Inflated bytes counted against `maxTotalBytes`. */
  spent: number;
  chunks(name: string): AsyncGenerator<string>;
  xml(name: string): Promise<string>;
  relationships(part: string): Promise<Map<string, Relationship>>;
}
