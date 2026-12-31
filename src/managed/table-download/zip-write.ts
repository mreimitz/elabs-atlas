/**
 * DG-591: a ZIP archive written in the browser with the platform's
 * `CompressionStream("deflate-raw")`, for the Excel download. Each part arrives as pieces of text
 * and is packed piece by piece, so a large sheet is never one string. No ZIP64: under 4 GB.
 */

export interface ZipPart {
  readonly name: string;
  /** Read once, when the part's turn comes. */
  readonly chunks: Iterable<string>;
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

/** CRC-32 of `bytes`, continuing from `crc`. */
export function crc32(bytes: Uint8Array, crc = 0): number {
  let c = ~crc;
  for (let i = 0; i < bytes.length; i += 1)
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

async function deflate(chunks: Iterable<string>) {
  const encoder = new TextEncoder();
  const iterator = chunks[Symbol.iterator]();
  let crc = 0;
  let size = 0;
  const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      const next = iterator.next();
      if (next.done) return controller.close();
      const bytes = encoder.encode(next.value);
      crc = crc32(bytes, crc);
      size += bytes.length;
      controller.enqueue(bytes);
    },
  });
  const packed = await new Response(
    source.pipeThrough(new CompressionStream("deflate-raw")),
  ).blob();
  return { packed, crc, size };
}

/** A record of little-endian fields: `[bytes, value]` pairs. */
function record(fields: readonly (readonly [2 | 4, number])[]) {
  const out = new Uint8Array(fields.reduce((n, [width]) => n + width, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [width, value] of fields) {
    if (width === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += width;
  }
  return out;
}

export async function zipBlob(
  parts: readonly ZipPart[],
  modified: Date,
  type: string,
): Promise<Blob> {
  const time =
    (modified.getHours() << 11) |
    (modified.getMinutes() << 5) |
    (modified.getSeconds() >> 1);
  const date =
    (Math.max(0, modified.getFullYear() - 1980) << 9) |
    ((modified.getMonth() + 1) << 5) |
    modified.getDate();
  const body: BlobPart[] = [];
  const directory: BlobPart[] = [];
  let offset = 0;
  let directorySize = 0;
  for (const part of parts) {
    const name = new TextEncoder().encode(part.name);
    const { packed, crc, size } = await deflate(part.chunks);
    // Version 2.0, names in UTF-8, deflated.
    const shared = [
      [2, 20],
      [2, 0x800],
      [2, 8],
      [2, time],
      [2, date],
      [4, crc],
      [4, packed.size],
      [4, size],
      [2, name.length],
      [2, 0],
    ] as const;
    const local = record([[4, 0x04034b50], ...shared]);
    const central = record([
      [4, 0x02014b50],
      [2, 20],
      ...shared,
      [2, 0],
      [2, 0],
      [2, 0],
      [4, 0],
      [4, offset],
    ]);
    body.push(local, name, packed);
    directory.push(central, name);
    offset += local.length + name.length + packed.size;
    directorySize += central.length + name.length;
  }
  if (offset + directorySize > 0xffffffff)
    throw new Error("The file is too large to make.");
  const end = record([
    [4, 0x06054b50],
    [2, 0],
    [2, 0],
    [2, parts.length],
    [2, parts.length],
    [4, directorySize],
    [4, offset],
    [2, 0],
  ]);
  return new Blob([...body, ...directory, end], { type });
}
