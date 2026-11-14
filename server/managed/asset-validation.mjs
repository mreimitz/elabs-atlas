/**
 * Validation of an uploaded image before Atlas stores it, and the headers
 * Atlas sends when it serves the stored bytes (DG-139 step 4; contract
 * schema `StagedAsset`). Dependency-free: Node's `node:crypto` for the
 * content hash and nothing else; no I/O. The rules refuse; they never repair.
 *
 * Exports
 * - `validateImageUpload({ bytes, declaredType, maxBytes })` returns
 *   `{ ok: true, contentType, byteLength, contentHash }` or
 *   `{ ok: false, status, code, message, reason }`. `status` and `code` are
 *   the contract's upload errors (400 `invalid-request`, 413
 *   `request-too-large`, 422 `validation-failed`); `message` is a fixed plain
 *   sentence per reason that never echoes file content; `reason` is a stable
 *   token from `IMAGE_REFUSALS` for logs and tests. A `bytes` that is not a
 *   Uint8Array (a Buffer is one) or a `maxBytes` outside
 *   1..`DEFAULT_MAX_IMAGE_BYTES` is a caller defect and throws.
 * - `assetResponseHeaders({ contentType, contentHash, byteLength })` the
 *   headers for serving stored bytes; `assetEtag(contentHash)` its ETag.
 * - Frozen constants: `DEFAULT_MAX_IMAGE_BYTES`, `IMAGE_CONTENT_TYPES`,
 *   `IMAGE_REFUSALS`, `WEBP_LIMITS`, `SVG_LIMITS`, `SVG_NAMESPACE`,
 *   `XLINK_NAMESPACE`,
 *   `SVG_ELEMENTS`, `SVG_PRESENTATION_ATTRIBUTES`, `SVG_ATTRIBUTES`,
 *   `SVG_NAMESPACED_ATTRIBUTES`, `SVG_VALUE_FUNCTIONS`, `ASSET_FILENAMES`,
 *   `ASSET_CONTENT_SECURITY_POLICY`, `ASSET_CACHE_CONTROL`.
 *
 * Request. The declared type is required and must be one of the four
 * contract types, compared case-insensitively (ASCII) and exactly: no
 * parameters, no surrounding spaces, no aliases such as image/jpg; anything
 * else is 400. A file of 0 bytes is 422 and one above `maxBytes` (default and
 * maximum 16 MiB, the contract's `StagedAsset` bound; the G-CAPACITY asset
 * limit is still open) is 413, both before any byte is parsed.
 *
 * Type. The type is decided from the bytes alone, never from the declared
 * type or a file name, and must equal the declared type. PNG, JPEG and WebP
 * are recognised by their signatures; SVG is a file that passes the SVG rules
 * below. Bytes of one supported type declared as another are a type mismatch
 * (422); anything else, such as GIF, HTML, PDF, ZIP or plain text, is an
 * unsupported type (422).
 *
 * PNG. The signature, then chunks: each length at most 2^31-1 and inside the
 * file, a type of four ASCII letters with the reserved bit clear, and a
 * correct CRC. The first chunk is IHDR (13 bytes, valid dimensions, bit depth
 * and colour type, compression, filter and interlace methods), never
 * repeated. Critical chunks are only IHDR, PLTE, IDAT and IEND; IDAT chunks
 * are consecutive and at least one exists; PLTE comes before IDAT, holds 1 to
 * 256 entries, is required for an indexed image and refused for a grey one.
 * The file ends exactly at IEND (empty); a byte after it is refused. Pixel
 * data is not decompressed. Ancillary chunks, including text and XMP
 * metadata, are kept as they are.
 *
 * JPEG. SOI, then a walk over marker segments, each length inside the file,
 * with no stray bytes between segments: one frame (SOF0-3, 5-7, 9-11, 13-15
 * with precision 2-16, non-zero width and height, 1 to 4 components), DHT,
 * DAC, DQT, DRI (4 bytes), APP0-15 and COM; each SOS after the frame with 1
 * to 4 components, followed by entropy-coded data (stuffed FF00, RST0-7 and
 * fill bytes) up to the next marker; EOI after at least one scan. Markers
 * outside that set (TEM, reserved, a second SOI or frame, DNL, DHP, EXP,
 * JPG0-13, a restart outside a scan) are refused. Trailing bytes after EOI
 * are refused, so a camera file that appends extra data (for example a
 * second picture) after EOI must be re-saved first.
 *
 * WebP. `RIFF`, a size equal to the file length minus 8, `WEBP`, then
 * chunks that fill the file exactly (odd sizes padded with a zero byte). A
 * simple file is exactly one `VP8 ` (key frame, start code, non-zero size)
 * or `VP8L` (signature byte, version 0) chunk. An extended file starts with
 * a 10-byte `VP8X` (reserved bits clear, canvas at most 2^32-1 pixels)
 * followed only by ICCP, ANIM, ANMF, ALPH, `VP8 `, VP8L, EXIF and `XMP `
 * chunks. A still image has exactly one image chunk and at most one ALPH,
 * only before `VP8 `. An animation has one 6-byte ANIM before at least one
 * ANMF and no top-level image or ALPH; each ANMF has a 16-byte frame header
 * (reserved bits clear, frame inside the canvas) and then exactly one still
 * image (an optional ALPH and one image chunk, nothing else). ALPH holds a
 * valid header byte and at least one data byte; `VP8 ` and VP8L hold at
 * least their headers, so no image payload is empty. A file has at most
 * `WEBP_LIMITS.maxChunks` (4,096) top-level chunks.
 *
 * SVG. UTF-8 (an optional BOM; invalid UTF-8 and characters XML forbids are
 * refused), an optional leading XML declaration (version 1.0, encoding
 * UTF-8 if named), comments and whitespace, then exactly one root element
 * `svg` in the SVG namespace, then only comments and whitespace. A small
 * strict tokenizer reads it; anything not well-formed is refused, and so is
 * any DOCTYPE, entity declaration, entity reference other than the five XML
 * ones and numeric character references, processing instruction other than
 * the leading declaration, and CDATA section. A comment may not hold `<` or
 * `>` (an HTML parser would end `<!-->` early and read what follows as
 * markup if the bytes were ever placed in a page). Namespace declarations may
 * only bind the default namespace to SVG and a prefix to SVG or XLink.
 * Every element must be an SVG element in `SVG_ELEMENTS` and every attribute
 * in `SVG_ATTRIBUTES` (no namespace) or `SVG_NAMESPACED_ATTRIBUTES`
 * (`xlink:href`, `xml:space`, `xml:lang`); so `script` in any case or
 * prefix, `foreignObject`, `iframe`, `image`, `style` elements, every
 * animation element and every `on*` attribute are refused. The illustration
 * contract (RS-15) adds exactly the attributes in `ILLUSTRATION_ATTRIBUTES`
 * (`data-part`, `data-role`, `data-hover`, `data-axis`, `data-slot`), each
 * with a closed value pattern, and the value function `var` in the form
 * `var(--<token>)` or `var(--<token>, <fallback>)` with a token from
 * `ILLUSTRATION_TOKENS` and a fallback that holds no function call or comma;
 * any other `data-*` attribute and any other `var(` stays refused. Attribute
 * values, after entity decoding:
 * - hold no control or invisible formatting characters, no backslash and no
 *   CSS comment;
 * - hold no `javascript:`, `vbscript:`, `livescript:` or `data:`, after
 *   whitespace is removed and letters are lower-cased;
 * - `href` and `xlink:href` are exactly a same-document fragment `#id`;
 * - any other value holds no scheme (a letter-led word followed by a colon,
 *   after the same normalisation), calls only the functions in
 *   `SVG_VALUE_FUNCTIONS`, and a value that uses `url(` is exactly `url(#id)`
 *   (unquoted, nothing else in the value);
 * - `style` holds only `property: value` declarations (no braces, `@`,
 *   angle brackets) whose property is a presentation attribute and whose
 *   value passes the previous rule.
 * Ids are unique. Limits (`SVG_LIMITS`): nesting depth, element count,
 * attributes per element, characters per attribute value (1 MiB), and
 * elements after expanding every `use` reference (which also refuses a
 * `use` that refers to itself or an ancestor). Every check runs in time
 * linear in the file: the parser is iterative, and no regular expression
 * that can backtrack runs on unbounded attacker text.
 *
 * Serving. `assetResponseHeaders` returns the exact stored `Content-Type`,
 * `Content-Length`, `nosniff`, a content security policy that runs nothing
 * and loads nothing (`default-src 'none'; style-src 'unsafe-inline';
 * sandbox`), same-origin resource policy, `inline` disposition with a fixed
 * file name per type, `no-store` (the contract's rule for every managed
 * content response: nothing is cached, so every use is a fresh, authorized
 * fetch) and a strong ETag derived from the content hash.
 */
import { createHash } from "node:crypto";
import { SvgRefusal, SVG_REASONS, assertSvgText } from "./svg-contract.mjs";

// The SVG rules live in `svg-contract.mjs` (DG-183: shared with a drawing inside an illustration
// file); these names stay exported from here for the upload's callers.
export {
  ILLUSTRATION_ATTRIBUTES,
  ILLUSTRATION_TOKENS,
  SVG_ATTRIBUTES,
  SVG_ELEMENTS,
  SVG_LIMITS,
  SVG_NAMESPACE,
  SVG_NAMESPACED_ATTRIBUTES,
  SVG_PRESENTATION_ATTRIBUTES,
  SVG_VALUE_FUNCTIONS,
  XLINK_NAMESPACE,
} from "./svg-contract.mjs";

export const DEFAULT_MAX_IMAGE_BYTES = 16_777_216;

export const IMAGE_CONTENT_TYPES = Object.freeze([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
]);

export const WEBP_LIMITS = Object.freeze({
  /**
   * Top-level chunks in one WebP file. An animation has one ANMF chunk per
   * frame; 4,096 frames is over two minutes at 30 frames a second, and the
   * bound keeps a 16 MiB file of empty chunks from creating millions of
   * objects.
   */
  maxChunks: 4096,
});

/** Reasons only a drawing inside an illustration file can be refused for. */
const FIGURE_ONLY_REASONS = new Set(["svg-too-large", "svg-animation"]);

const refusal = (status, message) =>
  Object.freeze({
    status,
    code:
      status === 400
        ? "invalid-request"
        : status === 413
          ? "request-too-large"
          : "validation-failed",
    message,
  });

/** Every refusal by reason: HTTP status, contract error code, message. */
export const IMAGE_REFUSALS = Object.freeze({
  "declared-type-missing": refusal(
    400,
    "The upload does not say which type of image it is.",
  ),
  "declared-type-unknown": refusal(
    400,
    "The declared type must be image/png, image/jpeg, image/webp or image/svg+xml.",
  ),
  "declared-type-parameters": refusal(
    400,
    "The declared type must not carry parameters.",
  ),
  empty: refusal(422, "The file is empty."),
  "too-large": refusal(413, "The file is larger than the upload limit."),
  "type-unsupported": refusal(
    422,
    "The file is not a PNG, JPEG, WebP or SVG image.",
  ),
  "type-mismatch": refusal(
    422,
    "The file's content does not match its declared type.",
  ),
  "png-malformed": refusal(422, "The PNG image is damaged or not well formed."),
  "png-trailing-data": refusal(
    422,
    "The PNG image has extra data after its end.",
  ),
  "jpeg-malformed": refusal(
    422,
    "The JPEG image is damaged or not well formed.",
  ),
  "jpeg-trailing-data": refusal(
    422,
    "The JPEG image has extra data after its end.",
  ),
  "webp-malformed": refusal(
    422,
    "The WebP image is damaged or not well formed.",
  ),
  // The SVG reasons, worded once in `svg-contract.mjs`; the figure-only ones are not an upload's.
  ...Object.fromEntries(
    Object.entries(SVG_REASONS)
      .filter(([reason]) => !FIGURE_ONLY_REASONS.has(reason))
      .map(([reason, message]) => [reason, refusal(422, message)]),
  ),
});

export const ASSET_FILENAMES = Object.freeze({
  "image/png": "image.png",
  "image/jpeg": "image.jpg",
  "image/webp": "image.webp",
  "image/svg+xml": "image.svg",
});
export const ASSET_CONTENT_SECURITY_POLICY =
  "default-src 'none'; style-src 'unsafe-inline'; sandbox";
export const ASSET_CACHE_CONTROL = "no-store";

const CONTENT_HASH = /^sha256:[a-f0-9]{64}$/;

class Refusal extends Error {
  /** @param {string} reason */
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}
/** @param {string} reason @returns {never} */
const refuse = (reason) => {
  throw new Refusal(reason);
};

/**
 * @param {{ bytes: Uint8Array, declaredType: unknown, maxBytes?: number }} upload
 */
export function validateImageUpload({
  bytes,
  declaredType,
  maxBytes = DEFAULT_MAX_IMAGE_BYTES,
}) {
  if (!(bytes instanceof Uint8Array))
    throw new TypeError("bytes must be a Uint8Array");
  if (
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 1 ||
    maxBytes > DEFAULT_MAX_IMAGE_BYTES
  )
    throw new RangeError(`maxBytes must be 1..${DEFAULT_MAX_IMAGE_BYTES}`);
  try {
    const declared = declaredContentType(declaredType);
    if (bytes.length === 0) refuse("empty");
    if (bytes.length > maxBytes) refuse("too-large");
    checkContent(bytes, declared);
    return {
      ok: true,
      contentType: declared,
      byteLength: bytes.length,
      contentHash: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
    };
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    const { status, code, message } = IMAGE_REFUSALS[error.reason];
    return {
      ok: false,
      status,
      code,
      message:
        error.reason === "too-large"
          ? `The file is larger than the upload limit of ${sizeText(maxBytes)}.`
          : message,
      reason: error.reason,
    };
  }
}

/**
 * A byte limit as a person reads it (DG-157): decimal megabytes or
 * kilobytes, rounded down to one decimal place so the sentence never
 * promises more than the limit ("12 MB", "16.7 MB", "1 KB"), else bytes.
 * @param {number} bytes
 */
function sizeText(bytes) {
  for (const [unit, size] of [
    ["MB", 1_000_000],
    ["KB", 1000],
  ]) {
    if (bytes < size) continue;
    const tenths = Math.floor(bytes / (size / 10));
    return `${tenths % 10 === 0 ? tenths / 10 : (tenths / 10).toFixed(1)} ${unit}`;
  }
  return `${bytes} bytes`;
}

const asciiLower = (/** @type {string} */ text) =>
  text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

/** @param {unknown} declaredType */
function declaredContentType(declaredType) {
  if (typeof declaredType !== "string" || declaredType === "")
    refuse("declared-type-missing");
  if (declaredType.includes(";")) refuse("declared-type-parameters");
  const type = asciiLower(declaredType);
  if (!IMAGE_CONTENT_TYPES.includes(type)) refuse("declared-type-unknown");
  return type;
}

/** The signature type of `bytes`, supported or not, or null. */
function signatureType(/** @type {Uint8Array} */ bytes) {
  const starts = (/** @type {number[]} */ prefix, offset = 0) =>
    bytes.length >= offset + prefix.length &&
    prefix.every((byte, index) => bytes[offset + index] === byte);
  const ascii = (/** @type {string} */ text) =>
    [...text].map((character) => character.charCodeAt(0));
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return "image/png";
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts(ascii("RIFF")) && starts(ascii("WEBP"), 8)) return "image/webp";
  if (
    starts(ascii("GIF87a")) ||
    starts(ascii("GIF89a")) ||
    starts(ascii("%PDF-")) ||
    starts([0x50, 0x4b, 0x03, 0x04]) ||
    starts([0x50, 0x4b, 0x05, 0x06]) ||
    starts(ascii("ftyp"), 4) ||
    starts([0x49, 0x49, 0x2a, 0x00]) ||
    starts([0x4d, 0x4d, 0x00, 0x2a])
  )
    return "unsupported";
  return null;
}

const FORMAT_CHECKS = {
  "image/png": checkPng,
  "image/jpeg": checkJpeg,
  "image/webp": checkWebp,
};

/**
 * @param {Uint8Array} bytes
 * @param {string} declared
 */
function checkContent(bytes, declared) {
  const signature = signatureType(bytes);
  if (signature === "unsupported") refuse("type-unsupported");
  if (declared === "image/svg+xml") {
    if (signature !== null) refuse("type-mismatch");
    checkSvg(bytes);
    return;
  }
  if (signature === declared) {
    const failure =
      FORMAT_CHECKS[/** @type {keyof typeof FORMAT_CHECKS} */ (declared)](
        bytes,
      );
    if (failure) refuse(failure);
    return;
  }
  if (signature !== null) refuse("type-mismatch");
  // No binary signature: a mismatch only if the bytes are an acceptable SVG.
  try {
    checkSvg(bytes);
  } catch (error) {
    if (error instanceof Refusal) refuse("type-unsupported");
    throw error;
  }
  refuse("type-mismatch");
}

// ---------------------------------------------------------------- binary

const u32be = (/** @type {Uint8Array} */ b, /** @type {number} */ at) =>
  b[at] * 0x1000000 + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3];
const u32le = (/** @type {Uint8Array} */ b, /** @type {number} */ at) =>
  b[at + 3] * 0x1000000 + (b[at + 2] << 16) + (b[at + 1] << 8) + b[at];
const u24le = (/** @type {Uint8Array} */ b, /** @type {number} */ at) =>
  (b[at + 2] << 16) + (b[at + 1] << 8) + b[at];
const fourCc = (/** @type {Uint8Array} */ b, /** @type {number} */ at) =>
  String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 (ISO 3309, as PNG uses) of `b[start..end)`. */
function crc32(
  /** @type {Uint8Array} */ b,
  /** @type {number} */ start,
  /** @type {number} */ end,
) {
  let c = 0xffffffff;
  for (let i = start; i < end; i += 1)
    c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** @type {Record<number, number[]>} colour type -> allowed bit depths */
const PNG_BIT_DEPTHS = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};
const PNG_CRITICAL_CHUNKS = new Set(["IHDR", "PLTE", "IDAT", "IEND"]);
const isAsciiLetter = (/** @type {number} */ c) =>
  (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);

/** @param {Uint8Array} b @returns {string | null} a refusal reason or null */
function checkPng(b) {
  const bad = "png-malformed";
  const n = b.length;
  let pos = 8,
    colorType = -1,
    palette = false,
    data = false,
    dataClosed = false;
  while (pos + 12 <= n) {
    const size = u32be(b, pos);
    if (size > 0x7fffffff) return bad;
    const end = pos + 12 + size;
    if (end > n) return bad;
    for (let k = 4; k < 8; k += 1) if (!isAsciiLetter(b[pos + k])) return bad;
    if (b[pos + 6] & 0x20) return bad;
    if (crc32(b, pos + 4, pos + 8 + size) !== u32be(b, pos + 8 + size))
      return bad;
    const type = fourCc(b, pos + 4);
    const critical = (b[pos + 4] & 0x20) === 0;
    if (pos === 8) {
      if (type !== "IHDR" || size !== 13) return bad;
      const width = u32be(b, pos + 8),
        height = u32be(b, pos + 12);
      colorType = b[pos + 17];
      if (
        width < 1 ||
        width > 0x7fffffff ||
        height < 1 ||
        height > 0x7fffffff ||
        !PNG_BIT_DEPTHS[colorType]?.includes(b[pos + 16]) ||
        b[pos + 18] !== 0 ||
        b[pos + 19] !== 0 ||
        b[pos + 20] > 1
      )
        return bad;
    } else if (type === "IHDR") return bad;
    else if (critical && !PNG_CRITICAL_CHUNKS.has(type)) return bad;
    if (type === "IDAT") {
      if (dataClosed) return bad;
      data = true;
    } else if (data) dataClosed = true;
    if (type === "PLTE") {
      if (
        palette ||
        data ||
        colorType === 0 ||
        colorType === 4 ||
        size === 0 ||
        size % 3 !== 0 ||
        size > 768
      )
        return bad;
      palette = true;
    }
    if (type === "IEND") {
      if (size !== 0 || !data || (colorType === 3 && !palette)) return bad;
      return end === n ? null : "png-trailing-data";
    }
    pos = end;
  }
  return bad;
}

const JPEG_FRAMES = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);
/** DHT, DAC, DQT, DRI, APP0-15 and COM: segments read and skipped. */
const jpegSegment = (/** @type {number} */ marker) =>
  marker === 0xc4 ||
  marker === 0xcc ||
  marker === 0xdb ||
  marker === 0xdd ||
  (marker >= 0xe0 && marker <= 0xef) ||
  marker === 0xfe;

/** @param {Uint8Array} b @returns {string | null} */
function checkJpeg(b) {
  const bad = "jpeg-malformed";
  const n = b.length;
  let pos = 2,
    frame = false,
    scan = false;
  for (;;) {
    if (pos >= n || b[pos] !== 0xff) return bad;
    while (pos < n && b[pos] === 0xff) pos += 1;
    if (pos >= n) return bad;
    const marker = b[pos];
    pos += 1;
    if (marker === 0xd9) {
      if (!scan) return bad;
      return pos === n ? null : "jpeg-trailing-data";
    }
    if (!JPEG_FRAMES.has(marker) && marker !== 0xda && !jpegSegment(marker))
      return bad;
    if (pos + 2 > n) return bad;
    const size = (b[pos] << 8) | b[pos + 1];
    const start = pos + 2,
      end = pos + size;
    if (size < 2 || end > n) return bad;
    if (JPEG_FRAMES.has(marker)) {
      if (frame || size < 8) return bad;
      const precision = b[start],
        height = (b[start + 1] << 8) | b[start + 2],
        width = (b[start + 3] << 8) | b[start + 4],
        components = b[start + 5];
      if (
        precision < 2 ||
        precision > 16 ||
        height === 0 ||
        width === 0 ||
        components < 1 ||
        components > 4 ||
        size !== 8 + 3 * components
      )
        return bad;
      frame = true;
    } else if (marker === 0xda) {
      if (!frame || size < 3) return bad;
      const components = b[start];
      if (components < 1 || components > 4 || size !== 6 + 2 * components)
        return bad;
      scan = true;
      pos = end;
      // Entropy-coded data runs to the next marker other than a stuffed
      // FF00 or a restart marker; FF FF is a fill byte before a marker.
      for (;;) {
        const ff = b.indexOf(0xff, pos);
        if (ff < 0 || ff + 1 >= n) return bad;
        const next = b[ff + 1];
        if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) pos = ff + 2;
        else if (next === 0xff) pos = ff + 1;
        else {
          pos = ff;
          break;
        }
      }
      continue;
    } else if (marker === 0xdd && size !== 4) return bad;
    pos = end;
  }
}

/** Chunks an extended (VP8X) file may hold after VP8X. */
const WEBP_EXTENDED_CHUNKS = new Set([
  "ICCP",
  "ANIM",
  "ANMF",
  "ALPH",
  "VP8 ",
  "VP8L",
  "EXIF",
  "XMP ",
]);

/** @typedef {{ fourcc: string, start: number, size: number }} RiffChunk */

/**
 * The chunks that fill `b[from..to)` exactly (odd sizes padded with one zero
 * byte), at most `max` of them, or null.
 * @param {Uint8Array} b
 * @param {number} from
 * @param {number} to
 * @param {number} max
 * @returns {RiffChunk[] | null}
 */
function riffChunks(b, from, to, max) {
  /** @type {RiffChunk[]} */
  const chunks = [];
  let pos = from;
  while (pos < to) {
    if (pos + 8 > to || chunks.length >= max) return null;
    const size = u32le(b, pos + 4);
    const start = pos + 8,
      end = start + size,
      padded = end + (size & 1);
    if (padded > to || (size & 1 && b[end] !== 0)) return null;
    chunks.push({ fourcc: fourCc(b, pos), start, size });
    pos = padded;
  }
  return chunks;
}

const isWebpImage = (/** @type {RiffChunk} */ { fourcc }) =>
  fourcc === "VP8 " || fourcc === "VP8L";

/** @param {Uint8Array} b @param {RiffChunk} chunk */
function vp8Header(b, { start: s, size }) {
  if (size < 10) return false;
  const tag = b[s] | (b[s + 1] << 8) | (b[s + 2] << 16);
  return (
    (tag & 1) === 0 &&
    ((tag >> 1) & 7) <= 3 &&
    ((tag >> 4) & 1) === 1 &&
    tag >>> 5 <= size - 10 &&
    b[s + 3] === 0x9d &&
    b[s + 4] === 0x01 &&
    b[s + 5] === 0x2a &&
    ((b[s + 6] | (b[s + 7] << 8)) & 0x3fff) > 0 &&
    ((b[s + 8] | (b[s + 9] << 8)) & 0x3fff) > 0
  );
}

/** @param {Uint8Array} b @param {RiffChunk} chunk */
const vp8lHeader = (b, { start, size }) =>
  size >= 5 && b[start] === 0x2f && u32le(b, start + 1) >>> 29 === 0;

/** @param {Uint8Array} b @param {RiffChunk} chunk */
const webpImageHeader = (b, chunk) =>
  chunk.fourcc === "VP8 " ? vp8Header(b, chunk) : vp8lHeader(b, chunk);

/**
 * ALPH: a header byte (reserved bits clear, pre-processing 0-1, filtering
 * 0-3, compression 0-1) and at least one byte of alpha data.
 * @param {Uint8Array} b @param {RiffChunk} chunk
 */
const alphHeader = (b, { start, size }) =>
  size >= 2 &&
  (b[start] & 0xc0) === 0 &&
  (b[start] & 0x20) === 0 &&
  (b[start] & 0x03) <= 1;

/**
 * One still image: exactly one `VP8 ` or VP8L chunk, and at most one ALPH,
 * only before a `VP8 ` chunk.
 * @param {Uint8Array} b @param {RiffChunk[]} chunks
 */
function webpStillImage(b, chunks) {
  const images = chunks.filter(isWebpImage);
  const alphas = chunks.filter(({ fourcc }) => fourcc === "ALPH");
  if (images.length !== 1 || alphas.length > 1) return false;
  const [image] = images;
  if (alphas.length === 1) {
    const [alpha] = alphas;
    if (
      image.fourcc !== "VP8 " ||
      chunks.indexOf(alpha) > chunks.indexOf(image) ||
      !alphHeader(b, alpha)
    )
      return false;
  }
  return webpImageHeader(b, image);
}

/**
 * ANMF: a 16-byte frame header (offsets, size, duration; reserved flag bits
 * clear) for a frame that fits the canvas, then frame data that is exactly
 * one still image (an optional ALPH and one image chunk, nothing else).
 * @param {Uint8Array} b @param {RiffChunk} frame
 * @param {number} canvasWidth @param {number} canvasHeight
 */
function webpFrame(b, { start, size }, canvasWidth, canvasHeight) {
  if (size < 16 + 8) return false;
  const x = u24le(b, start) * 2,
    y = u24le(b, start + 3) * 2,
    width = u24le(b, start + 6) + 1,
    height = u24le(b, start + 9) + 1;
  if (x + width > canvasWidth || y + height > canvasHeight) return false;
  if (b[start + 15] & 0xfc) return false;
  const parts = riffChunks(b, start + 16, start + size, 2);
  return (
    parts !== null &&
    parts.every((part) => part.fourcc === "ALPH" || isWebpImage(part)) &&
    webpStillImage(b, parts)
  );
}

/** @param {Uint8Array} b @returns {string | null} */
function checkWebp(b) {
  const bad = "webp-malformed";
  const n = b.length;
  if (n < 20 || u32le(b, 4) !== n - 8) return bad;
  const chunks = riffChunks(b, 12, n, WEBP_LIMITS.maxChunks);
  if (chunks === null || chunks.length === 0) return bad;
  const [first, ...rest] = chunks;
  if (first.fourcc === "VP8 " || first.fourcc === "VP8L")
    return rest.length === 0 && webpImageHeader(b, first) ? null : bad;
  if (first.fourcc !== "VP8X" || first.size !== 10) return bad;
  const flags = b[first.start];
  const canvasWidth = u24le(b, first.start + 4) + 1,
    canvasHeight = u24le(b, first.start + 7) + 1;
  if (
    flags & 0xc1 ||
    b[first.start + 1] ||
    b[first.start + 2] ||
    b[first.start + 3] ||
    canvasWidth * canvasHeight > 0xffffffff
  )
    return bad;
  if (rest.some(({ fourcc }) => !WEBP_EXTENDED_CHUNKS.has(fourcc))) return bad;
  const count = (/** @type {string} */ fourcc) =>
    rest.filter((chunk) => chunk.fourcc === fourcc).length;
  if (count("ICCP") > 1 || count("EXIF") > 1 || count("XMP ") > 1) return bad;
  if (!(flags & 0x02))
    return count("ANIM") === 0 && count("ANMF") === 0 && webpStillImage(b, rest)
      ? null
      : bad;
  // An animation: one 6-byte ANIM before at least one valid ANMF frame, and
  // no top-level image or alpha.
  const anim = rest.findIndex(({ fourcc }) => fourcc === "ANIM");
  const firstFrame = rest.findIndex(({ fourcc }) => fourcc === "ANMF");
  if (
    count("ANIM") !== 1 ||
    rest[anim].size !== 6 ||
    firstFrame < anim ||
    count("ALPH") ||
    rest.some(isWebpImage)
  )
    return bad;
  return rest.every(
    (chunk) =>
      chunk.fourcc !== "ANMF" || webpFrame(b, chunk, canvasWidth, canvasHeight),
  )
    ? null
    : bad;
}

// ------------------------------------------------------------------- SVG

/** The upload's SVG check: UTF-8 text, then the shared rules (`svg-contract.mjs`). */
function checkSvg(/** @type {Uint8Array} */ bytes) {
  let text;
  try {
    // A leading UTF-8 BOM is removed; a second one is content and refused.
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    refuse("svg-encoding");
  }
  try {
    assertSvgText(text);
  } catch (error) {
    if (error instanceof SvgRefusal) refuse(error.reason);
    throw error;
  }
}

// --------------------------------------------------------------- serving

/** Strong ETag for stored bytes, domain-separated from every other ETag. */
export function assetEtag(/** @type {string} */ contentHash) {
  if (typeof contentHash !== "string" || !CONTENT_HASH.test(contentHash))
    throw new TypeError("contentHash must be sha256:<64 hex>");
  return `"${createHash("sha256")
    .update(JSON.stringify(["atlas.asset-content.etag.v1", contentHash]))
    .digest("base64url")}"`;
}

/**
 * The headers for serving a stored image. The caller sets them after the
 * server's defaults (which they override) and only after authorizing the
 * owning revision, proposal or publication.
 * @param {{ contentType: string, contentHash: string, byteLength: number }} asset
 */
export function assetResponseHeaders({ contentType, contentHash, byteLength }) {
  if (!Object.hasOwn(ASSET_FILENAMES, contentType))
    throw new TypeError("contentType must be one of IMAGE_CONTENT_TYPES");
  if (
    !Number.isSafeInteger(byteLength) ||
    byteLength < 1 ||
    byteLength > DEFAULT_MAX_IMAGE_BYTES
  )
    throw new RangeError(`byteLength must be 1..${DEFAULT_MAX_IMAGE_BYTES}`);
  const etag = assetEtag(contentHash);
  return Object.freeze({
    "Content-Type": contentType,
    "Content-Length": String(byteLength),
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": ASSET_CONTENT_SECURITY_POLICY,
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Disposition": `inline; filename="${ASSET_FILENAMES[/** @type {keyof typeof ASSET_FILENAMES} */ (contentType)]}"`,
    "Cache-Control": ASSET_CACHE_CONTROL,
    ETag: etag,
  });
}
