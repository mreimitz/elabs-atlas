/**
 * A small deterministic zip writer (deflate, UTF-8 names), shared by the served skills
 * (mcp/skill-package.mjs, DG-333) and the design system brand pack (design-export.mjs). Pure:
 * no I/O, no clock. The same entries give the same bytes: every entry carries the fixed time
 * 1980-01-01 00:00 and entries are written in sorted name order, so a client can compare
 * downloads. No zip64: the callers bound their archives far below 4 GiB.
 */
import { crc32, deflateRawSync } from "node:zlib";

// 1980-01-01 00:00, the earliest time a zip entry can carry: fixed so the bytes repeat.
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;

const bytesOf = (value) =>
  typeof value === "string" ? Buffer.from(value, "utf8") : Buffer.from(value);

/**
 * One packed zip entry: `{ path, name, data, packed, checksum }`, `data` the entry's bytes (a string
 * is written as UTF-8), `packed` its deflated bytes. A caller that bounds an archive packs each
 * entry first and sums `zipEntrySize` before it writes the archive (`zipPacked`).
 */
export function packZipEntry(path, value) {
  const data = bytesOf(value);
  return {
    path,
    name: Buffer.from(path, "utf8"),
    data,
    packed: deflateRawSync(data, { level: 9 }),
    checksum: crc32(data),
  };
}

/** The bytes one packed entry adds to an archive: its local and central headers and data. */
export const zipEntrySize = (entry) =>
  30 + 46 + 2 * entry.name.length + entry.packed.length;
/** The bytes an archive adds beside its entries (the end of central directory record). */
export const ZIP_END_BYTES = 22;

/** A zip archive of packed entries (`packZipEntry`), written in sorted name order. */
export function zipPacked(packedEntries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  const sorted = [...packedEntries].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
  for (const { name, data, packed, checksum } of sorted) {
    const header = (signature, central) => {
      const buffer = Buffer.alloc(central ? 46 : 30);
      let at = 0;
      const u16 = (value) => (at = buffer.writeUInt16LE(value, at));
      const u32 = (value) => (at = buffer.writeUInt32LE(value >>> 0, at));
      u32(signature);
      if (central) u16(20); // made by: version 2.0
      u16(20); // needed to extract: 2.0
      u16(0x0800); // the name is UTF-8
      u16(8); // deflate
      u16(DOS_TIME);
      u16(DOS_DATE);
      u32(checksum);
      u32(packed.length);
      u32(data.length);
      u16(name.length);
      u16(0); // extra field
      if (central) {
        u16(0); // comment
        u16(0); // disk
        u16(0); // internal attributes
        u32(0); // external attributes
        u32(offset);
      }
      return buffer;
    };
    const local = Buffer.concat([header(0x04034b50, false), name, packed]);
    centrals.push(Buffer.concat([header(0x02014b50, true), name]));
    locals.push(local);
    offset += local.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(ZIP_END_BYTES);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(centrals.length, 8);
  end.writeUInt16LE(centrals.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/** A zip archive of `entries`, a Map of full entry names to text or bytes. */
export function zipEntries(entries) {
  return zipPacked(
    [...entries].map(([path, value]) => packZipEntry(path, value)),
  );
}
