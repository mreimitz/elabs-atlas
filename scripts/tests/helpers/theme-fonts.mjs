/**
 * DG-549: small font files whose headers pass Atlas's font check (src/spec/theme-font-rules.mjs),
 * for the unit and database suites. They are not drawable fonts: the check reads the header
 * only. `mark` makes the bytes, and so their hash, differ.
 */

/** A TrueType (`00 01 00 00`) or OpenType (`OTTO`) file: one table, its directory, `mark`. */
function sfnt(tag, mark) {
  const body = Buffer.from(`atlas test font ${mark}`);
  const head = Buffer.alloc(12 + 16);
  if (tag === "OTTO") head.write("OTTO", 0, "latin1");
  else head.writeUInt32BE(0x00010000, 0);
  head.writeUInt16BE(1, 4); // one table
  head.writeUInt16BE(16, 6); // searchRange
  head.writeUInt16BE(0, 8); // entrySelector
  head.writeUInt16BE(0, 10); // rangeShift
  head.write("name", 12, "latin1");
  head.writeUInt32BE(0, 16); // checksum
  head.writeUInt32BE(28, 20); // offset
  head.writeUInt32BE(body.length, 24); // length
  return Buffer.concat([head, body]);
}

/** A TrueType file. */
export const ttfFont = (mark = "a") => sfnt("true", mark);
/** An OpenType file with CFF outlines. */
export const otfFont = (mark = "a") => sfnt("OTTO", mark);

/** A WOFF2 file: its 48-byte header with its own length and one table, then `mark`. */
export function woff2Font(mark = "a") {
  const body = Buffer.from(`atlas test font ${mark}`);
  const head = Buffer.alloc(48);
  head.write("wOF2", 0, "latin1");
  head.writeUInt32BE(0x00010000, 4); // flavor
  head.writeUInt32BE(48 + body.length, 8); // length of the whole file
  head.writeUInt16BE(1, 12); // one table
  return Buffer.concat([head, body]);
}

/** `bytes` as the `{ data }` an upload takes. */
export const fontData = (bytes, type = "font/woff2") =>
  `data:${type};base64,${Buffer.from(bytes).toString("base64")}`;
