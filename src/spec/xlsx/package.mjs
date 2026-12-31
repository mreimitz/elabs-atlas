/**
 * DG-592: an open workbook file: its parts as text within the limits, and their
 * relationships.
 */
import { attributes, bare, resolve } from "./xml.mjs";
import {
  crc32,
  entryChunks,
  ReadError,
  TOO_LARGE,
  UNREADABLE,
  zipEntries,
} from "./zip.mjs";

const DECLARATION = /<!(DOCTYPE|ENTITY)/i;

export class Package {
  constructor(bytes, limits) {
    this.bytes = bytes;
    this.limits = limits;
    this.entries = zipEntries(bytes, limits);
    this.spent = 0;
  }

  /**
   * One part's text, piece by piece. A part with a document type or entities, in UTF-16, or
   * whose bytes do not match their checksum is refused.
   */
  async *chunks(name) {
    const entry = this.entries.get(name);
    if (!entry) return;
    const { maxPartBytes, maxTotalBytes, maxRatio } = this.limits;
    const allow = (size, total) => {
      this.spent += size;
      if (
        total > maxPartBytes ||
        this.spent > maxTotalBytes ||
        (total > 1024 * 1024 && total > entry.packed * maxRatio)
      )
        throw new ReadError(TOO_LARGE);
    };
    const decoder = new TextDecoder("utf-8");
    let tail = "";
    const checked = (text) => {
      if (DECLARATION.test(text) || DECLARATION.test(tail + text.slice(0, 16)))
        throw new ReadError(UNREADABLE);
      tail = (tail + text.slice(-16)).slice(-16);
      return text;
    };
    let crc = 0;
    const start = [];
    for await (const piece of entryChunks(this.bytes, entry, allow)) {
      if (start.length < 2) {
        start.push(...piece.subarray(0, 2 - start.length));
        // A byte order mark of UTF-16, or its zero bytes without one.
        if (start.includes(0) || start[0] + (start[1] ?? 0) === 0x1fd)
          throw new ReadError(UNREADABLE);
      }
      crc = crc32(piece, crc);
      yield checked(decoder.decode(piece, { stream: true }));
    }
    if (crc !== entry.crc) throw new ReadError(UNREADABLE);
    yield checked(decoder.decode());
  }

  /** One part's text without element prefixes, or "" when there is none. */
  async xml(name) {
    const pieces = [];
    for await (const piece of this.chunks(name)) pieces.push(piece);
    return bare(pieces.join(""));
  }

  /** The relationships of a part, by id; a target outside the file keeps its address. */
  async relationships(part) {
    const at = part.lastIndexOf("/") + 1;
    const folder = part.slice(0, at);
    const xml = await this.xml(`${folder}_rels/${part.slice(at)}.rels`);
    const found = new Map();
    let count = 0;
    // Not `relationships` of xml.mjs: its pattern runs past the next tag in a broken part.
    for (const match of xml.matchAll(/<Relationship\b([^<>]*?)\/?>/g)) {
      const { Id, Target, Type = "", TargetMode } = attributes(match[1]);
      count += 1;
      if (count > this.limits.maxRelationships) throw new ReadError(TOO_LARGE);
      if (!Id || !Target) continue;
      found.set(
        Id,
        TargetMode === "External"
          ? { target: Target, type: Type, external: true }
          : { target: resolve(folder, Target), type: Type },
      );
    }
    return found;
  }
}
