/**
 * DG-141 step 4: a small zip writer for files built in the browser (the
 * Markdown export's `.md`, figures and images). Pure: no DOM beyond `Blob`,
 * no dependency, browser and Node alike.
 *
 * - Every entry is STORED (method 0, no compression): figures and images are
 *   already compressed, and a reader never needs an inflater.
 * - Each entry carries its CRC-32 (`crc32`, the IEEE 802.3 polynomial every
 *   zip reader checks), its size, and a DOS date and time taken from the
 *   `date` passed in (local time, as zip readers show it; clamped to the
 *   DOS range 1980-2107).
 * - A name that is not plain ASCII sets the UTF-8 flag (general purpose bit
 *   11), so readers decode it as UTF-8, not as code page 437.
 * - No ZIP64: more than 65,535 entries, or an entry, offset or archive of
 *   4 GiB or more, is refused (`ZipLimitError`) instead of written wrong.
 * - Names are checked, not repaired (callers make them, see
 *   `src/managed/document-export/safe-names.ts`): an empty name, a leading
 *   `/`, a `\`, a NUL or control character, an empty, `.` or `..` path
 *   segment, or a name used twice (ignoring case) is refused
 *   (`ZipNameError`), so an archive never extracts outside its folder.
 */

export interface ZipEntry {
  /** The path inside the archive, `/`-separated, e.g. `figures/1-shop.png`. */
  name: string;
  /** The file's bytes; a string is written as UTF-8. */
  data: Uint8Array | string;
}

export interface ZipOptions {
  /** The modification time written for every entry. */
  date: Date;
}

/**
 * The most entries a zip without ZIP64 records: 0xffff in the end record
 * means "see ZIP64", so a reader may take an archive of exactly 0xffff as one.
 */
export const ZIP_MAX_ENTRIES = 0xfffe;
/** Sizes and offsets must stay below this (0xffffffff means "see ZIP64"). */
export const ZIP_MAX_BYTES = 0xffffffff;

export class ZipLimitError extends Error {
  override readonly name = "ZipLimitError";
}

export class ZipNameError extends Error {
  override readonly name = "ZipNameError";
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** The CRC-32 (IEEE) of `data`, as an unsigned 32-bit number. */
export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++)
    crc = CRC_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** `date` as DOS `{ time, date }` words, clamped to 1980-01-01 .. 2107-12-31. */
export function dosDateTime(date: Date): { time: number; date: number } {
  const year = Number.isFinite(date.getTime()) ? date.getFullYear() : 0;
  if (year < 1980) return { time: 0, date: (1 << 5) | 1 };
  if (year > 2107)
    return {
      time: (23 << 11) | (59 << 5) | 29,
      date: (127 << 9) | (12 << 5) | 31,
    };
  return {
    time:
      (date.getHours() << 11) |
      (date.getMinutes() << 5) |
      Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

const ENCODER = new TextEncoder();
// eslint-disable-next-line no-control-regex -- control characters are refused on purpose.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

function checkName(name: string, seen: Set<string>): Uint8Array {
  if (typeof name !== "string" || name === "")
    throw new ZipNameError("A zip entry needs a name.");
  // `:` names a drive or an NTFS alternate data stream on Windows.
  if (
    name.startsWith("/") ||
    name.includes("\\") ||
    name.includes(":") ||
    CONTROL.test(name)
  )
    throw new ZipNameError(
      `The zip entry name ${JSON.stringify(name)} is unsafe.`,
    );
  if (
    name.split("/").some((part) => part === "" || part === "." || part === "..")
  )
    throw new ZipNameError(
      `The zip entry name ${JSON.stringify(name)} is unsafe.`,
    );
  const folded = name.toLowerCase();
  if (seen.has(folded))
    throw new ZipNameError(
      `The zip entry name ${JSON.stringify(name)} is used twice.`,
    );
  seen.add(folded);
  const bytes = ENCODER.encode(name);
  if (bytes.length > 0xffff)
    throw new ZipNameError("A zip entry name is too long.");
  return bytes;
}

/** Little-endian header writer. */
function header(size: number) {
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  let at = 0;
  const u16 = (value: number) => {
    view.setUint16(at, value, true);
    at += 2;
  };
  const u32 = (value: number) => {
    view.setUint32(at, value >>> 0, true);
    at += 4;
  };
  return { bytes, u16, u32 };
}

const LOCAL_SIGNATURE = 0x04034b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const END_SIGNATURE = 0x06054b50;
/** Version 2.0: what readers expect for stored files and the UTF-8 flag. */
const VERSION = 20;
const UTF8_FLAG = 0x0800;

/**
 * The archive of `entries`, in order, as byte chunks (local headers and
 * data, the central directory, the end record). Throws `ZipNameError` or
 * `ZipLimitError` before writing anything when it cannot be written.
 */
export function zipChunks(
  entries: readonly ZipEntry[],
  options: ZipOptions,
): Uint8Array[] {
  if (entries.length > ZIP_MAX_ENTRIES)
    throw new ZipLimitError(
      `A zip holds at most ${ZIP_MAX_ENTRIES} files without ZIP64.`,
    );
  const { time, date } = dosDateTime(options.date);
  const seen = new Set<string>();
  const files = entries.map((entry) => {
    const name = checkName(entry.name, seen);
    const data =
      typeof entry.data === "string" ? ENCODER.encode(entry.data) : entry.data;
    if (!(data instanceof Uint8Array))
      throw new TypeError("A zip entry's data must be bytes or a string.");
    if (data.length >= ZIP_MAX_BYTES)
      throw new ZipLimitError("A file of 4 GiB or more needs ZIP64.");
    const ascii = !/[^\x20-\x7e]/.test(entry.name);
    return { name, data, crc: crc32(data), flags: ascii ? 0 : UTF8_FLAG };
  });
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    if (offset >= ZIP_MAX_BYTES)
      throw new ZipLimitError("An archive of 4 GiB or more needs ZIP64.");
    const local = header(30 + file.name.length);
    local.u32(LOCAL_SIGNATURE);
    local.u16(VERSION);
    local.u16(file.flags);
    local.u16(0); // stored
    local.u16(time);
    local.u16(date);
    local.u32(file.crc);
    local.u32(file.data.length);
    local.u32(file.data.length);
    local.u16(file.name.length);
    local.u16(0); // no extra field
    local.bytes.set(file.name, 30);
    const record = header(46 + file.name.length);
    record.u32(CENTRAL_SIGNATURE);
    record.u16(VERSION); // made by
    record.u16(VERSION); // needed
    record.u16(file.flags);
    record.u16(0);
    record.u16(time);
    record.u16(date);
    record.u32(file.crc);
    record.u32(file.data.length);
    record.u32(file.data.length);
    record.u16(file.name.length);
    record.u16(0); // extra
    record.u16(0); // comment
    record.u16(0); // disk
    record.u16(0); // internal attributes
    record.u32(0); // external attributes
    record.u32(offset);
    record.bytes.set(file.name, 46);
    chunks.push(local.bytes, file.data);
    central.push(record.bytes);
    offset += local.bytes.length + file.data.length;
  }
  const centralSize = central.reduce((sum, chunk) => sum + chunk.length, 0);
  if (offset >= ZIP_MAX_BYTES || offset + centralSize >= ZIP_MAX_BYTES)
    throw new ZipLimitError("An archive of 4 GiB or more needs ZIP64.");
  const end = header(22);
  end.u32(END_SIGNATURE);
  end.u16(0); // this disk
  end.u16(0); // central directory disk
  end.u16(files.length);
  end.u16(files.length);
  end.u32(centralSize);
  end.u32(offset);
  end.u16(0); // comment
  return [...chunks, ...central, end.bytes];
}

/** The archive of `entries` as one byte array (tests, small archives). */
export function zipBytes(
  entries: readonly ZipEntry[],
  options: ZipOptions,
): Uint8Array {
  const chunks = zipChunks(entries, options);
  const out = new Uint8Array(chunks.reduce((sum, c) => sum + c.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** The archive of `entries` as an `application/zip` Blob. */
export function zipBlob(
  entries: readonly ZipEntry[],
  options: ZipOptions,
): Blob {
  return new Blob(zipChunks(entries, options) as BlobPart[], {
    type: "application/zip",
  });
}
