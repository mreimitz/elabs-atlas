/**
 * DG-592: the ZIP container of a workbook, read through its central directory, with deflated
 * entries through `DecompressionStream("deflate-raw")`. No library; Node and browser alike.
 * The limits against hostile files are the caller's (`limits.mjs`); this module enforces the
 * ones it is given and nothing more.
 */

export class ReadError extends Error {}

export const UNREADABLE = "The file is not a readable Excel file.";
export const TOO_LARGE = "The workbook is too large to read.";
export const PASSWORD =
  "The workbook is protected by a password. Remove the password in Excel, then upload it again.";

export const u16 = (bytes, at) => bytes[at] | (bytes[at + 1] << 8);
export const u32 = (bytes, at) =>
  (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16)) +
  bytes[at + 3] * 0x1000000;

/** The entries of a ZIP archive by name, from its central directory. */
export function zipEntries(bytes, limits) {
  const floor = Math.max(0, bytes.length - 0xffff - 22);
  let end = -1;
  for (let at = bytes.length - 22; at >= floor; at -= 1)
    if (u32(bytes, at) === 0x06054b50) {
      end = at;
      break;
    }
  if (end < 0) throw new ReadError(UNREADABLE);
  const count = u16(bytes, end + 10);
  if (limits && count > limits.maxEntries) throw new ReadError(TOO_LARGE);
  let at = u32(bytes, end + 16);
  const entries = new Map();
  const names = new TextDecoder("utf-8");
  let declared = 0;
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > bytes.length || u32(bytes, at) !== 0x02014b50)
      throw new ReadError(UNREADABLE);
    const flags = u16(bytes, at + 8);
    const method = u16(bytes, at + 10);
    const crc = u32(bytes, at + 16);
    const packed = u32(bytes, at + 20);
    const size = u32(bytes, at + 24);
    const nameLength = u16(bytes, at + 28);
    const extraLength = u16(bytes, at + 30);
    const commentLength = u16(bytes, at + 32);
    const offset = u32(bytes, at + 42);
    const name = names.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    if (limits) {
      if (
        nameLength > limits.maxNameLength ||
        /^\/|\\|\0|(^|\/)\.\.(\/|$)/.test(name) ||
        entries.has(name)
      )
        throw new ReadError(UNREADABLE);
      declared += size;
      if (size > limits.maxPartBytes || declared > limits.maxTotalBytes)
        throw new ReadError(TOO_LARGE);
    }
    entries.set(name, { flags, method, crc, packed, size, offset });
    at += 46 + nameLength + extraLength + commentLength;
  }
  // The directory holds exactly the entries it says it holds.
  if (
    limits &&
    (at !== u32(bytes, end + 16) + u32(bytes, end + 12) ||
      u32(bytes, at) === 0x02014b50)
  )
    throw new ReadError(UNREADABLE);
  return entries;
}

const CRC = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1)
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

/** The CRC-32 of more bytes; start at 0. */
export function crc32(bytes, before = 0) {
  let value = ~before;
  for (let at = 0; at < bytes.length; at += 1)
    value = CRC[(value ^ bytes[at]) & 0xff] ^ (value >>> 8);
  return ~value >>> 0;
}

/**
 * One entry's bytes, inflated, piece by piece. `allow(size, total)` is told each piece's size
 * and the entry's size so far, and throws to stop.
 */
export async function* entryChunks(bytes, entry, allow) {
  if (entry.flags & 1) throw new ReadError(PASSWORD);
  const at = entry.offset;
  if (u32(bytes, at) !== 0x04034b50) throw new ReadError(UNREADABLE);
  const start = at + 30 + u16(bytes, at + 26) + u16(bytes, at + 28);
  const data = bytes.subarray(start, start + entry.packed);
  if (entry.method === 0) {
    let total = 0;
    for (let from = 0; from < data.length; from += 65_536) {
      const piece = data.subarray(from, from + 65_536);
      total += piece.length;
      allow(piece.length, total);
      yield piece;
    }
    return;
  }
  if (entry.method !== 8)
    throw new ReadError("The workbook is packed in a way Atlas cannot read.");
  if (typeof DecompressionStream === "undefined")
    throw new ReadError(
      "This browser cannot open Excel files. Save the sheet as CSV and upload that.",
    );
  const reader = new Blob([data])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"))
    .getReader();
  let total = 0;
  let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      allow(value.length, total);
      yield value;
    }
    finished = true;
  } finally {
    if (!finished) await reader.cancel().catch(() => {});
  }
}
