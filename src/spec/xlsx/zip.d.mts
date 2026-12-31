/** Types of zip.mjs (DG-592). */
export declare class ReadError extends Error {}
export declare const UNREADABLE: string;
export declare const TOO_LARGE: string;
export declare const PASSWORD: string;
export declare const u16: (bytes: Uint8Array, at: number) => number;
export declare const u32: (bytes: Uint8Array, at: number) => number;
export interface ZipEntry {
  /** General purpose bits; bit 0 marks an encrypted entry. */
  flags: number;
  method: number;
  crc: number;
  packed: number;
  size: number;
  offset: number;
}
export declare function zipEntries(
  bytes: Uint8Array,
  limits?: import("./limits.mjs").XlsxLimits,
): Map<string, ZipEntry>;
export declare function crc32(bytes: Uint8Array, before?: number): number;
export declare function entryChunks(
  bytes: Uint8Array,
  entry: ZipEntry,
  allow: (size: number, total: number) => void,
): AsyncGenerator<Uint8Array>;
