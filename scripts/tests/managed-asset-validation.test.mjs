import { test } from "node:test";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import {
  ASSET_CACHE_CONTROL,
  ASSET_CONTENT_SECURITY_POLICY,
  ASSET_FILENAMES,
  DEFAULT_MAX_IMAGE_BYTES,
  IMAGE_CONTENT_TYPES,
  IMAGE_REFUSALS,
  ILLUSTRATION_ATTRIBUTES,
  ILLUSTRATION_TOKENS,
  SVG_ATTRIBUTES,
  SVG_ELEMENTS,
  SVG_LIMITS,
  WEBP_LIMITS,
  SVG_NAMESPACED_ATTRIBUTES,
  SVG_PRESENTATION_ATTRIBUTES,
  SVG_VALUE_FUNCTIONS,
  assetEtag,
  assetResponseHeaders,
  validateImageUpload,
} from "../../server/managed/asset-validation.mjs";

// DG-139 step 4: uploaded images are sniffed and validated before they are
// stored, and served with headers that let nothing run. Fixtures are built
// here from bytes; no binary file is committed.

/** Planted in hostile inputs: no refusal message may repeat it. */
const MARKER = "PAYLOAD-7f3a";
const SVG_NS = "http://www.w3.org/2000/svg";
const XLINK_NS = "http://www.w3.org/1999/xlink";

// ------------------------------------------------------------- fixtures

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
function pngChunk(type, data = Buffer.alloc(0)) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, "latin1");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(
    crc32(chunk.subarray(4, 8 + data.length)),
    8 + data.length,
  );
  return chunk;
}
function ihdr({ colorType = 6, depth = 8 } = {}) {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(1, 0);
  data.writeUInt32BE(1, 4);
  data[8] = depth;
  data[9] = colorType;
  return pngChunk("IHDR", data);
}
/** One red RGBA pixel: filter byte 0, then R G B A. */
const IDAT = pngChunk("IDAT", deflateSync(Buffer.from([0, 255, 0, 0, 255])));
const IEND = pngChunk("IEND");
const png = (...middle) =>
  Buffer.concat([PNG_SIGNATURE, ihdr(), ...middle, IDAT, IEND]);
const PNG = png();

function jpegSegment(marker, payload) {
  const size = payload.length + 2;
  return Buffer.concat([
    Buffer.from([0xff, marker, size >> 8, size & 0xff]),
    payload,
  ]);
}
/**
 * A 1x1 greyscale baseline JPEG: JFIF, one quantisation table, a frame, one
 * DC and one AC Huffman table with a single code each, a scan whose entropy
 * byte 0x3F codes DC difference 0 then end-of-block (padded with 1 bits).
 */
function jpeg({ entropy = [0x3f], before = [], after = [] } = {}) {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    jpegSegment(
      0xe0,
      Buffer.from("JFIF\0\x01\x01\0\0\x01\0\x01\0\0", "latin1"),
    ),
    jpegSegment(0xfe, Buffer.from("comment")),
    jpegSegment(0xdb, Buffer.concat([Buffer.from([0]), Buffer.alloc(64, 1)])),
    ...before,
    jpegSegment(0xc0, Buffer.from([8, 0, 1, 0, 1, 1, 1, 0x11, 0])),
    jpegSegment(0xc4, Buffer.from([0x00, 1, ...Array(15).fill(0), 0])),
    jpegSegment(0xc4, Buffer.from([0x10, 1, ...Array(15).fill(0), 0])),
    jpegSegment(0xda, Buffer.from([1, 1, 0x00, 0, 63, 0])),
    Buffer.from(entropy),
    Buffer.from([0xff, 0xd9]),
    Buffer.from(after),
  ]);
}
const JPEG = jpeg();

// The widely used 1x1 WebP test images (lossy and lossless).
const WEBP_LOSSY = Buffer.from(
  "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA",
  "base64",
);
const WEBP_LOSSLESS = Buffer.from(
  "UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==",
  "base64",
);
function riffChunk(fourcc, data) {
  const head = Buffer.alloc(8);
  head.write(fourcc, 0, "latin1");
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([
    head,
    data,
    Buffer.alloc(data.length % 2), // pad an odd size with one zero byte
  ]);
}
function webp(...chunks) {
  const body = Buffer.concat([Buffer.from("WEBP"), ...chunks]);
  const head = Buffer.alloc(8);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}
const VP8L_DATA = WEBP_LOSSLESS.subarray(20, 33);
const VP8_DATA = WEBP_LOSSY.subarray(20, 42);
/** VP8X: alpha flag, canvas 1x1. */
const VP8X = riffChunk("VP8X", Buffer.from([0x10, 0, 0, 0, 0, 0, 0, 0, 0, 0]));

const svgText = (body, attributes = "") =>
  `<svg xmlns="${SVG_NS}"${attributes}>${body}</svg>`;
const VALID_SVG = `\uFEFF<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!-- Diagram export -->
<svg xmlns="${SVG_NS}" xmlns:xlink="${XLINK_NS}" viewBox="0 0 100 100" width="100" height="100" role="img" aria-label="Sample">
  <title>Sample &amp; test</title>
  <desc>Shapes &lt;and&gt; text &#x41;&#66;</desc>
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1" gradientUnits="objectBoundingBox">
      <stop offset="0" stop-color="#009845"/>
      <stop offset="1" style="stop-color:rgb(0, 0, 0);stop-opacity:0.5"/>
    </linearGradient>
    <radialGradient id="r" href="#g" cx="0.5" cy="0.5" r="0.5" fx="0.5" fy="0.5"/>
    <clipPath id="clip" clipPathUnits="userSpaceOnUse"><rect width="100" height="100" rx="4"/></clipPath>
    <mask id="m"><circle cx="50" cy="50" r="40" fill="#fff"/></mask>
    <marker id="arrow" markerWidth="10" markerHeight="10" refX="5" refY="5" orient="auto"><path d="M0,0 L10,5 L0,10 z"/></marker>
    <pattern id="p" width="4" height="4" patternUnits="userSpaceOnUse"><line x1="0" y1="0" x2="4" y2="4" stroke="#ccc"/></pattern>
    <symbol id="box" viewBox="0 0 10 10"><rect width="10" height="10"/></symbol>
    <path id="curve" d="M10 80 Q 50 10 90 80"/>
  </defs>
  <g clip-path="url(#clip)" transform="translate(1, 1) rotate(0)">
    <rect x="0" y="0" width="100" height="100" fill="url(#g)" mask="url(#m)"/>
    <polyline points="0,0 10,10 20,0" fill="none" stroke="url(#p)" marker-end="URL(#arrow)"/>
    <use href="#box" x="10" y="10" width="10" height="10"/>
    <use xlink:href="#box" x="30" y="10"/>
    <use href="#not-defined"/>
    <text x="10" y="90" font-family="'Open Sans', sans-serif" xml:space="preserve">Atlas <tspan font-weight="bold">diagram</tspan> ]]</text>
    <text><textPath href="#curve" startOffset="10">along a path</textPath></text>
    <ellipse cx="50" cy="50" rx="5" ry="3" style="fill: red !important; stroke-width: 2;"/>
    <polygon points="1,1 2,2 3,1" fill="url(#r)"/>
  </g>
</svg>
<!-- end -->
`;

// -------------------------------------------------------------- helpers

const sha256 = (bytes) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

function accepted(bytes, declaredType, contentType = declaredType) {
  const result = validateImageUpload({ bytes, declaredType });
  assert.deepEqual(result, {
    ok: true,
    contentType,
    byteLength: bytes.length,
    contentHash: sha256(bytes),
  });
}

function refused(upload, reason, label = reason) {
  const result = validateImageUpload(upload);
  const expected = IMAGE_REFUSALS[reason];
  assert.ok(expected, `unknown reason ${reason}`);
  assert.equal(result.ok, false, `${label}: accepted`);
  assert.equal(result.reason, reason, label);
  assert.equal(result.status, expected.status, label);
  assert.equal(result.code, expected.code, label);
  if (reason !== "too-large") assert.equal(result.message, expected.message);
  assert.ok(!result.message.includes(MARKER), `${label}: message echoes input`);
  assert.deepEqual(Object.keys(result).sort(), [
    "code",
    "message",
    "ok",
    "reason",
    "status",
  ]);
}

const refusedSvg = (text, reason) =>
  refused(
    { bytes: Buffer.from(text, "utf8"), declaredType: "image/svg+xml" },
    reason,
    text.slice(0, 160),
  );
const acceptedSvg = (text) =>
  accepted(Buffer.from(text, "utf8"), "image/svg+xml");

// ------------------------------------------------------- valid images

test("a minimal PNG, JPEG, WebP and SVG pass with their SHA-256 hash", () => {
  accepted(PNG, "image/png");
  accepted(JPEG, "image/jpeg");
  accepted(WEBP_LOSSY, "image/webp");
  accepted(WEBP_LOSSLESS, "image/webp");
  accepted(webp(VP8X, riffChunk("VP8L", VP8L_DATA)), "image/webp");
  accepted(
    webp(
      VP8X,
      riffChunk("ALPH", Buffer.from([0, 255])),
      riffChunk("VP8 ", VP8_DATA),
    ),
    "image/webp",
  );
  acceptedSvg(VALID_SVG);
  acceptedSvg(svgText(""));
  // A prefixed SVG root and children, as some editors write them.
  acceptedSvg(
    `<s:svg xmlns:s="${SVG_NS}"><s:rect width="1" height="1"/></s:svg>`,
  );
  const { contentHash } = validateImageUpload({
    bytes: PNG,
    declaredType: "image/png",
  });
  assert.match(contentHash, /^sha256:[a-f0-9]{64}$/);
});

test("the declared type is compared case-insensitively and returned in lower case", () => {
  accepted(PNG, "IMAGE/PNG", "image/png");
  accepted(JPEG, "Image/Jpeg", "image/jpeg");
  accepted(Buffer.from(svgText("")), "image/SVG+XML", "image/svg+xml");
});

test("PNG metadata, palettes, grey images and interlacing are accepted", () => {
  // Text and XMP metadata (as macOS screenshots carry) are kept as they are.
  accepted(
    png(
      pngChunk("tEXt", Buffer.from("Comment\0<html><script>x</script>")),
      pngChunk(
        "iTXt",
        Buffer.from("XML:com.adobe.xmp\0\0\0\0\0<x:xmpmeta/>", "latin1"),
      ),
    ),
    "image/png",
  );
  const palette = Buffer.concat([
    PNG_SIGNATURE,
    ihdr({ colorType: 3, depth: 8 }),
    pngChunk("PLTE", Buffer.from([255, 0, 0])),
    pngChunk("IDAT", deflateSync(Buffer.from([0, 0]))),
    IEND,
  ]);
  accepted(palette, "image/png");
  const grey = Buffer.concat([
    PNG_SIGNATURE,
    ihdr({ colorType: 0, depth: 16 }),
    pngChunk("IDAT", deflateSync(Buffer.from([0, 0, 0]))),
    pngChunk("IDAT", deflateSync(Buffer.alloc(0))),
    IEND,
  ]);
  accepted(grey, "image/png");
  const interlaced = Buffer.from(PNG);
  interlaced[8 + 8 + 12] = 1;
  interlaced.writeUInt32BE(crc32(interlaced.subarray(12, 29)), 29);
  accepted(interlaced, "image/png");
});

test("JPEG fill bytes, stuffed bytes, restarts, DRI and progressive scans are accepted", () => {
  accepted(
    jpeg({
      entropy: [0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xff],
      before: [jpegSegment(0xdd, Buffer.from([0, 4]))],
    }),
    "image/jpeg",
  );
  // A second scan (as a progressive JPEG has) and an APP1 segment.
  const progressive = Buffer.concat([
    JPEG.subarray(0, JPEG.length - 2),
    jpegSegment(0xe1, Buffer.from("Exif\0\0")),
    jpegSegment(0xda, Buffer.from([1, 1, 0x00, 1, 63, 0])),
    Buffer.from([0x00, 0xff, 0xd9]),
  ]);
  accepted(progressive, "image/jpeg");
});

// ------------------------------------------------- request and size rules

test("a missing, unknown or parameterised declared type is 400 invalid-request", () => {
  for (const declaredType of [undefined, null, "", 7, ["image/png"]])
    refused(
      { bytes: PNG, declaredType },
      "declared-type-missing",
      String(declaredType),
    );
  for (const declaredType of [
    "image/gif",
    "image/jpg",
    "image/pjpeg",
    "text/plain",
    "text/html",
    "application/octet-stream",
    "image/svg",
    " image/png",
    "image/png ",
    "image/png\n",
    "image/*",
  ])
    refused(
      { bytes: PNG, declaredType },
      "declared-type-unknown",
      declaredType,
    );
  for (const declaredType of [
    "image/png; charset=binary",
    "image/svg+xml;charset=utf-8",
    "image/png;",
  ])
    refused(
      { bytes: PNG, declaredType },
      "declared-type-parameters",
      declaredType,
    );
});

test("an empty or oversize file is refused before any parsing", () => {
  refused({ bytes: Buffer.alloc(0), declaredType: "image/png" }, "empty");
  refused({ bytes: new Uint8Array(0), declaredType: "image/svg+xml" }, "empty");
  // Oversize garbage is 413, not a type error: the bytes are never read.
  const garbage = Buffer.from(`${MARKER} not an image at all`);
  refused(
    { bytes: garbage, declaredType: "image/png", maxBytes: 8 },
    "too-large",
  );
  const result = validateImageUpload({
    bytes: PNG,
    declaredType: "image/png",
    maxBytes: PNG.length - 1,
  });
  assert.equal(result.status, 413);
  assert.equal(result.code, "request-too-large");
  assert.equal(
    result.message,
    `The file is larger than the upload limit of ${PNG.length - 1} bytes.`,
  );
  assert.equal(
    validateImageUpload({
      bytes: PNG,
      declaredType: "image/png",
      maxBytes: PNG.length,
    }).ok,
    true,
  );
  assert.match(
    validateImageUpload({
      bytes: Buffer.alloc(2048),
      declaredType: "image/png",
      maxBytes: 1024,
    }).message,
    /upload limit of 1 KB\.$/,
  );
  // The default limit is the contract's 16 MiB bound, read in decimal
  // megabytes rounded down (DG-157); the code stays request-too-large.
  assert.match(
    validateImageUpload({
      bytes: Buffer.alloc(12_000_001),
      declaredType: "image/png",
      maxBytes: 12_000_000,
    }).message,
    /upload limit of 12 MB\.$/,
  );
  assert.equal(DEFAULT_MAX_IMAGE_BYTES, 16 * 1024 * 1024);
  const huge = Buffer.alloc(DEFAULT_MAX_IMAGE_BYTES + 1);
  const big = validateImageUpload({ bytes: huge, declaredType: "image/png" });
  assert.equal(big.reason, "too-large");
  assert.equal(
    big.message,
    "The file is larger than the upload limit of 16.7 MB.",
  );
});

test("a caller defect throws instead of returning a refusal", () => {
  assert.throws(
    () => validateImageUpload({ bytes: "png", declaredType: "image/png" }),
    TypeError,
  );
  assert.throws(
    () => validateImageUpload({ bytes: [137, 80], declaredType: "image/png" }),
    TypeError,
  );
  for (const maxBytes of [0, -1, 1.5, Number.NaN, DEFAULT_MAX_IMAGE_BYTES + 1])
    assert.throws(
      () =>
        validateImageUpload({
          bytes: PNG,
          declaredType: "image/png",
          maxBytes,
        }),
      RangeError,
    );
});

// ------------------------------------------------------------ sniffing

test("bytes of one type declared as another are a type mismatch, both ways", () => {
  refused({ bytes: PNG, declaredType: "image/jpeg" }, "type-mismatch");
  refused({ bytes: JPEG, declaredType: "image/png" }, "type-mismatch");
  refused({ bytes: WEBP_LOSSY, declaredType: "image/png" }, "type-mismatch");
  refused({ bytes: PNG, declaredType: "image/webp" }, "type-mismatch");
  refused({ bytes: PNG, declaredType: "image/svg+xml" }, "type-mismatch");
  refused({ bytes: JPEG, declaredType: "image/svg+xml" }, "type-mismatch");
  refused(
    { bytes: Buffer.from(svgText("")), declaredType: "image/png" },
    "type-mismatch",
  );
  refused(
    { bytes: Buffer.from(VALID_SVG), declaredType: "image/jpeg" },
    "type-mismatch",
  );
});

test("GIF, HTML, PDF, ZIP, other formats and text are an unsupported type", () => {
  const cases = {
    gif: Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(20)]),
    gif87: Buffer.concat([Buffer.from("GIF87a"), Buffer.alloc(20)]),
    html: Buffer.from(`<!doctype html><script>alert("${MARKER}")</script>`),
    pdf: Buffer.from(`%PDF-1.7\n${MARKER}`),
    zip: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]),
    avif: Buffer.concat([
      Buffer.from([0, 0, 0, 0x1c]),
      Buffer.from("ftypavif"),
    ]),
    tiff: Buffer.from([0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0]),
    text: Buffer.from(`hello ${MARKER}`),
    // An SVG that breaks the SVG rules is not an acceptable image at all.
    unsafeSvg: Buffer.from(svgText(`<script>${MARKER}</script>`)),
  };
  for (const [label, bytes] of Object.entries(cases))
    for (const declaredType of ["image/png", "image/jpeg", "image/webp"])
      refused(
        { bytes, declaredType },
        "type-unsupported",
        `${label} as ${declaredType}`,
      );
  for (const label of ["gif", "gif87", "pdf", "zip", "avif", "tiff"])
    refused(
      { bytes: cases[label], declaredType: "image/svg+xml" },
      "type-unsupported",
      label,
    );
  refused({ bytes: cases.html, declaredType: "image/svg+xml" }, "svg-doctype");
  refused(
    {
      bytes: Buffer.from(`<html>${MARKER}</html>`),
      declaredType: "image/svg+xml",
    },
    "svg-root",
  );
  refused(
    { bytes: cases.text, declaredType: "image/svg+xml" },
    "svg-malformed",
  );
});

test("PNG/HTML polyglots are refused", () => {
  // HTML first, the PNG inside a comment.
  const htmlFirst = Buffer.concat([
    Buffer.from("<html><!--"),
    PNG,
    Buffer.from(`--><script>${MARKER}</script></html>`),
  ]);
  refused({ bytes: htmlFirst, declaredType: "image/png" }, "type-unsupported");
  refused({ bytes: htmlFirst, declaredType: "image/svg+xml" }, "svg-encoding");
  // A PNG with an HTML page or a ZIP archive appended after IEND.
  const pngThenHtml = Buffer.concat([
    PNG,
    Buffer.from(`<html><script>${MARKER}</script></html>`),
  ]);
  refused(
    { bytes: pngThenHtml, declaredType: "image/png" },
    "png-trailing-data",
  );
  const pngThenZip = Buffer.concat([
    PNG,
    Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0]),
  ]);
  refused(
    { bytes: pngThenZip, declaredType: "image/png" },
    "png-trailing-data",
  );
  // HTML smuggled into a chunk whose CRC no longer matches.
  const smuggled = Buffer.from(
    png(pngChunk("tEXt", Buffer.from("a\0bbbbbbbb"))),
  );
  smuggled.write("<script>", 8 + 25 + 10, "latin1");
  refused({ bytes: smuggled, declaredType: "image/png" }, "png-malformed");
});

// ---------------------------------------------------------------- PNG

test("malformed PNG chunk sequences are refused", () => {
  const bad = (bytes, label) =>
    refused({ bytes, declaredType: "image/png" }, "png-malformed", label);
  bad(PNG.subarray(0, 8), "signature only");
  bad(PNG.subarray(0, PNG.length - 5), "truncated");
  bad(PNG.subarray(0, PNG.length - IEND.length), "no IEND");
  const longChunk = Buffer.from(PNG);
  longChunk.writeUInt32BE(0x00ffffff, 8 + 25); // IDAT longer than the file
  bad(longChunk, "IDAT length past the end");
  const hugeChunk = Buffer.from(PNG);
  hugeChunk.writeUInt32BE(0x80000000, 8 + 25);
  bad(hugeChunk, "length above 2^31-1");
  const badCrc = Buffer.from(PNG);
  badCrc[8 + 25 + 8] ^= 1; // one data bit of IDAT
  bad(badCrc, "CRC mismatch");
  bad(Buffer.concat([PNG_SIGNATURE, IDAT, ihdr(), IEND]), "IDAT before IHDR");
  bad(Buffer.concat([PNG_SIGNATURE, ihdr(), IEND]), "no IDAT");
  bad(png(ihdr()), "second IHDR");
  bad(png(pngChunk("ABCD", Buffer.from("x"))), "unknown critical chunk");
  bad(png(pngChunk("abcd", Buffer.from("x"))), "reserved bit set");
  bad(png(pngChunk("ab1d", Buffer.from("x"))), "non-letter chunk type");
  bad(
    Buffer.concat([
      PNG_SIGNATURE,
      ihdr(),
      IDAT,
      pngChunk("tEXt", Buffer.from("a\0b")),
      IDAT,
      IEND,
    ]),
    "IDAT chunks not consecutive",
  );
  bad(
    Buffer.concat([PNG_SIGNATURE, ihdr({ colorType: 3 }), IDAT, IEND]),
    "indexed image without PLTE",
  );
  bad(
    Buffer.concat([
      PNG_SIGNATURE,
      ihdr({ colorType: 0 }),
      pngChunk("PLTE", Buffer.from([1, 2, 3])),
      IDAT,
      IEND,
    ]),
    "PLTE in a grey image",
  );
  bad(png(pngChunk("PLTE", Buffer.from([1, 2]))), "PLTE length not 3n");
  bad(
    Buffer.concat([
      PNG_SIGNATURE,
      ihdr({ colorType: 2, depth: 4 }),
      IDAT,
      IEND,
    ]),
    "invalid bit depth for colour type",
  );
  bad(
    Buffer.concat([PNG_SIGNATURE, ihdr({ colorType: 5 }), IDAT, IEND]),
    "invalid colour type",
  );
  const zeroWidth = Buffer.from(PNG);
  zeroWidth.writeUInt32BE(0, 16);
  zeroWidth.writeUInt32BE(crc32(zeroWidth.subarray(12, 29)), 29);
  bad(zeroWidth, "zero width");
  bad(
    Buffer.concat([
      PNG_SIGNATURE,
      ihdr(),
      IDAT,
      pngChunk("IEND", Buffer.from("x")),
    ]),
    "IEND with data",
  );
});

// --------------------------------------------------------------- JPEG

test("malformed JPEG segment walks are refused, and so are bytes after EOI", () => {
  const bad = (bytes, label) =>
    refused({ bytes, declaredType: "image/jpeg" }, "jpeg-malformed", label);
  refused(
    {
      bytes: jpeg({ after: [...Buffer.from(`<html>${MARKER}`)] }),
      declaredType: "image/jpeg",
    },
    "jpeg-trailing-data",
  );
  refused(
    { bytes: jpeg({ after: [0] }), declaredType: "image/jpeg" },
    "jpeg-trailing-data",
  );
  bad(JPEG.subarray(0, JPEG.length - 2), "no EOI");
  bad(JPEG.subarray(0, 30), "truncated in a segment");
  bad(Buffer.from([0xff, 0xd8, 0xff, 0xd9]), "EOI without a frame or scan");
  const longSegment = Buffer.from(JPEG);
  longSegment.writeUInt16BE(0xfff0, 4); // APP0 length past the end
  bad(longSegment, "segment length past the end");
  const shortSegment = Buffer.from(JPEG);
  shortSegment.writeUInt16BE(1, 4);
  bad(shortSegment, "segment length below 2");
  bad(
    Buffer.concat([
      JPEG.subarray(0, 20),
      Buffer.from("junk"),
      JPEG.subarray(20),
    ]),
    "stray bytes between segments",
  );
  const sos = jpegSegment(0xda, Buffer.from([1, 1, 0x00, 0, 63, 0]));
  bad(
    Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      sos,
      Buffer.from([0x3f, 0xff, 0xd9]),
    ]),
    "scan before frame",
  );
  bad(
    jpeg({
      before: [jpegSegment(0xc0, Buffer.from([8, 0, 1, 0, 1, 1, 1, 0x11, 0]))],
    }),
    "two frames",
  );
  bad(jpeg({ before: [Buffer.from([0xff, 0xd8])] }), "second SOI");
  bad(jpeg({ before: [Buffer.from([0xff, 0x01])] }), "TEM marker");
  bad(jpeg({ before: [Buffer.from([0xff, 0xd0])] }), "restart outside a scan");
  bad(
    jpeg({ before: [jpegSegment(0xf7, Buffer.from([0]))] }),
    "JPG7 (JPEG-LS)",
  );
  bad(jpeg({ before: [jpegSegment(0xde, Buffer.from([0]))] }), "DHP");
  bad(
    jpeg({ before: [jpegSegment(0x02, Buffer.from([0]))] }),
    "reserved marker",
  );
  bad(
    jpeg({ before: [jpegSegment(0xdd, Buffer.from([0, 4, 0]))] }),
    "DRI size",
  );
  const zeroHeight = jpeg();
  const frameAt = zeroHeight.indexOf(Buffer.from([0xff, 0xc0]));
  zeroHeight.writeUInt16BE(0, frameAt + 5);
  bad(zeroHeight, "zero height (DNL)");
  bad(
    jpeg({ entropy: [0x3f, 0xff] }).subarray(0, -2),
    "scan running off the end",
  );
});

// --------------------------------------------------------------- WebP

test("malformed WebP containers are refused", () => {
  const bad = (bytes, label) =>
    refused({ bytes, declaredType: "image/webp" }, "webp-malformed", label);
  const wrongSize = Buffer.from(WEBP_LOSSY);
  wrongSize.writeUInt32LE(wrongSize.length - 8 + 2, 4);
  bad(wrongSize, "RIFF size larger than the file");
  const shortSize = Buffer.from(WEBP_LOSSY);
  shortSize.writeUInt32LE(shortSize.length - 10, 4);
  bad(shortSize, "RIFF size smaller than the file");
  const trailing = Buffer.concat([WEBP_LOSSY, Buffer.from(MARKER)]);
  bad(trailing, "bytes after the RIFF size");
  bad(webp(riffChunk("ABCD", Buffer.alloc(10))), "unknown first chunk");
  bad(
    webp(riffChunk("VP8 ", VP8_DATA), riffChunk("EXIF", Buffer.alloc(4))),
    "simple file with a second chunk",
  );
  bad(
    webp(riffChunk("VP8L", Buffer.from([0x2e, 0, 0, 0, 0]))),
    "VP8L signature byte",
  );
  bad(
    webp(riffChunk("VP8L", Buffer.from([0x2f, 0, 0, 0, 0x20]))),
    "VP8L version",
  );
  const startCode = Buffer.from(VP8_DATA);
  startCode[3] = 0;
  bad(webp(riffChunk("VP8 ", startCode)), "VP8 start code");
  bad(webp(VP8X), "VP8X without an image");
  bad(
    webp(
      VP8X,
      riffChunk("ABCD", Buffer.alloc(2)),
      riffChunk("VP8L", VP8L_DATA),
    ),
    "unknown chunk after VP8X",
  );
  bad(
    webp(VP8X, riffChunk("VP8L", VP8L_DATA), riffChunk("VP8 ", VP8_DATA)),
    "two images",
  );
  bad(
    webp(
      VP8X,
      riffChunk("ALPH", Buffer.from([0, 255])),
      riffChunk("VP8L", VP8L_DATA),
    ),
    "ALPH with VP8L",
  );
  bad(
    webp(
      riffChunk("VP8X", Buffer.from([0x80, 0, 0, 0, 0, 0, 0, 0, 0, 0])),
      riffChunk("VP8L", VP8L_DATA),
    ),
    "VP8X reserved bit",
  );
  bad(
    webp(
      riffChunk("VP8X", Buffer.from([0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0])),
      riffChunk("VP8L", VP8L_DATA),
    ),
    "animation flag without ANIM and ANMF",
  );
  const odd = webp(riffChunk("VP8L", VP8L_DATA));
  odd[odd.length - 1] = 7;
  bad(odd, "non-zero padding byte");
  bad(WEBP_LOSSLESS.subarray(0, 24), "truncated");
});

// ---------------------------------------------------------------- SVG

const ANIM = riffChunk("ANIM", Buffer.alloc(6));
function animated(width = 1, height = 1) {
  const data = Buffer.alloc(10);
  data[0] = 0x02; // animation flag
  data.writeUIntLE(width - 1, 4, 3);
  data.writeUIntLE(height - 1, 7, 3);
  return riffChunk("VP8X", data);
}
function anmf({
  x = 0,
  y = 0,
  width = 1,
  height = 1,
  flags = 0,
  parts = [riffChunk("VP8L", VP8L_DATA)],
} = {}) {
  const header = Buffer.alloc(16);
  header.writeUIntLE(x / 2, 0, 3);
  header.writeUIntLE(y / 2, 3, 3);
  header.writeUIntLE(width - 1, 6, 3);
  header.writeUIntLE(height - 1, 9, 3);
  header.writeUIntLE(100, 12, 3); // duration in milliseconds
  header[15] = flags;
  return riffChunk("ANMF", Buffer.concat([header, ...parts]));
}

test("WebP animation frames and alpha must not be empty, and chunks are bounded", () => {
  const bad = (bytes, label) =>
    refused({ bytes, declaredType: "image/webp" }, "webp-malformed", label);
  const alph = riffChunk("ALPH", Buffer.from([0, 255]));
  const vp8 = riffChunk("VP8 ", VP8_DATA);
  accepted(webp(animated(), ANIM, anmf(), anmf()), "image/webp");
  accepted(
    webp(
      animated(4, 2),
      ANIM,
      anmf({ x: 2, y: 0, width: 2, height: 2, flags: 3, parts: [alph, vp8] }),
    ),
    "image/webp",
  );
  bad(webp(animated(), ANIM, riffChunk("ANMF", Buffer.alloc(0))), "empty ANMF");
  bad(webp(animated(), ANIM, anmf({ parts: [] })), "ANMF without an image");
  bad(webp(animated(), ANIM, anmf({ parts: [alph] })), "ANMF with only alpha");
  bad(
    webp(
      animated(),
      ANIM,
      anmf({ parts: [alph, vp8, riffChunk("VP8L", VP8L_DATA)] }),
    ),
    "ANMF with three subchunks",
  );
  bad(
    webp(
      animated(),
      ANIM,
      anmf({
        parts: [
          riffChunk("VP8L", VP8L_DATA),
          riffChunk("EXIF", Buffer.alloc(4)),
        ],
      }),
    ),
    "ANMF with an unknown subchunk",
  );
  bad(
    webp(
      animated(),
      ANIM,
      anmf({ parts: [riffChunk("VP8L", Buffer.alloc(0))] }),
    ),
    "ANMF with an empty VP8L",
  );
  bad(
    webp(animated(), ANIM, anmf({ width: 2 })),
    "frame wider than the canvas",
  );
  bad(
    webp(animated(2, 1), ANIM, anmf({ x: 2 })),
    "frame offset past the canvas",
  );
  bad(webp(animated(), ANIM, anmf({ flags: 0x04 })), "frame reserved bits");
  bad(
    webp(animated(), riffChunk("ANIM", Buffer.alloc(0)), anmf()),
    "empty ANIM",
  );
  bad(
    webp(animated(), riffChunk("ANIM", Buffer.alloc(5)), anmf()),
    "short ANIM",
  );
  bad(webp(animated(), anmf(), ANIM), "ANIM after the frames");
  bad(webp(animated(), ANIM), "animation without frames");
  bad(
    webp(animated(), ANIM, anmf(), riffChunk("VP8L", VP8L_DATA)),
    "top-level image in an animation",
  );
  bad(webp(VP8X, riffChunk("ALPH", Buffer.alloc(0)), vp8), "empty ALPH");
  bad(
    webp(VP8X, riffChunk("ALPH", Buffer.from([0])), vp8),
    "ALPH without data",
  );
  bad(
    webp(VP8X, riffChunk("ALPH", Buffer.from([0x02, 255])), vp8),
    "ALPH compression 2",
  );
  bad(
    webp(VP8X, riffChunk("ALPH", Buffer.from([0x40, 255])), vp8),
    "ALPH reserved bits",
  );
  bad(webp(riffChunk("VP8 ", Buffer.alloc(0))), "empty VP8");
  bad(webp(riffChunk("VP8L", Buffer.alloc(0))), "empty VP8L");
  bad(webp(VP8X, riffChunk("VP8L", Buffer.alloc(0))), "empty VP8L after VP8X");

  // VP8X + ANIM + frames: exactly the bound passes, one more chunk does not.
  assert.equal(WEBP_LIMITS.maxChunks, 4096);
  const frames = (count) => Array.from({ length: count }, () => anmf());
  accepted(
    webp(animated(), ANIM, ...frames(WEBP_LIMITS.maxChunks - 2)),
    "image/webp",
  );
  bad(
    webp(animated(), ANIM, ...frames(WEBP_LIMITS.maxChunks - 1)),
    "chunk count above the bound",
  );
  // A million empty chunks (8 MB) stop at the bound instead of building a million objects.
  const empties = Buffer.alloc(8 * 1_000_000);
  for (let i = 0; i < empties.length; i += 8)
    empties.write("EXIF", i, "latin1");
  const started = performance.now();
  bad(
    webp(VP8X, riffChunk("VP8L", VP8L_DATA), empties),
    "a million empty chunks",
  );
  assert.ok(
    performance.now() - started < 1000,
    "the chunk walk stops at the bound",
  );
});

test("SVG text must be UTF-8 and use only the XML 1.0 UTF-8 declaration", () => {
  const invalid = (...bytes) =>
    refused(
      {
        bytes: Buffer.concat([
          Buffer.from(`<svg xmlns="${SVG_NS}"><text>`),
          Buffer.from(bytes),
          Buffer.from("</text></svg>"),
        ]),
        declaredType: "image/svg+xml",
      },
      "svg-encoding",
    );
  invalid(0xc3, 0x28);
  invalid(0xc0, 0xaf); // overlong "/"
  invalid(0xed, 0xa0, 0x80); // an encoded surrogate
  invalid(0xff);
  const utf16 = Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from(svgText(""), "utf16le"),
  ]);
  refused({ bytes: utf16, declaredType: "image/svg+xml" }, "svg-encoding");
  refusedSvg(
    `<?xml version="1.0" encoding="ISO-8859-1"?>${svgText("")}`,
    "svg-encoding",
  );
  acceptedSvg(`<?xml version='1.0' encoding='utf-8'?>${svgText("")}`);
  refusedSvg(`<?xml version="1.1"?>${svgText("")}`, "svg-malformed");
  refusedSvg(`<?xml?>${svgText("")}`, "svg-malformed");
  refusedSvg(
    `\uFEFF${svgText("")}`.replace("<svg", "\uFEFF<svg"),
    "svg-malformed",
  );
  refusedSvg(svgText("<text>a\u0000b</text>"), "svg-malformed");
  refusedSvg(svgText("<text>a\u0007b</text>"), "svg-malformed");
  refusedSvg(svgText("<text>\uFFFE</text>"), "svg-malformed");
});

test("script elements are refused in any case, prefix or namespace", () => {
  const script = `<script>alert("${MARKER}")</script>`;
  refusedSvg(svgText(script), "svg-element");
  refusedSvg(svgText(script.replaceAll("script", "SCRIPT")), "svg-element");
  refusedSvg(svgText(script.replaceAll("script", "Script")), "svg-element");
  // An unbound prefix is not namespace-well-formed.
  refusedSvg(svgText(`<svg:script>${MARKER}</svg:script>`), "svg-malformed");
  refusedSvg(
    svgText(`<svg:script>${MARKER}</svg:script>`, ` xmlns:svg="${SVG_NS}"`),
    "svg-element",
  );
  refusedSvg(
    svgText(`<a:script xmlns:a="${SVG_NS}">${MARKER}</a:script>`),
    "svg-element",
  );
  refusedSvg(
    svgText(`<script xmlns="http://www.w3.org/1999/xhtml">${MARKER}</script>`),
    "svg-namespace",
  );
  // A root that is itself a script.
  refusedSvg(`<script xmlns="${SVG_NS}">${MARKER}</script>`, "svg-root");
});

test("embedding, styling, animation and link elements are refused", () => {
  for (const element of [
    `<foreignObject><div xmlns="http://www.w3.org/1999/xhtml">${MARKER}</div></foreignObject>`,
    `<image href="#a"/>`,
    `<image href="https://example.com/${MARKER}.png"/>`,
    `<style>rect { fill: url(https://example.com/${MARKER}) }</style>`,
    `<animate attributeName="href" to="javascript:alert(1)"/>`,
    `<set attributeName="href" to="javascript:alert(1)"/>`,
    `<animateTransform attributeName="transform" type="rotate"/>`,
    `<animateMotion path="M0 0"/>`,
    `<iframe src="https://example.com"/>`,
    `<a href="#a"><rect/></a>`,
    `<filter id="f"><feImage href="https://example.com/x.png"/></filter>`,
    `<metadata/>`,
    `<switch/>`,
    `<Rect/>`,
  ])
    refusedSvg(svgText(element), "svg-element");
});

test("event handler attributes are refused in any case", () => {
  refusedSvg(svgText("", ` onload="alert('${MARKER}')"`), "svg-event-handler");
  refusedSvg(
    svgText(`<rect ONLOAD="alert('${MARKER}')"/>`),
    "svg-event-handler",
  );
  refusedSvg(svgText(`<rect onClick="x"/>`), "svg-event-handler");
  refusedSvg(svgText(`<rect onmouseover="x"/>`), "svg-event-handler");
  refusedSvg(
    svgText(`<rect a:onload="x" xmlns:a="${SVG_NS}"/>`),
    "svg-event-handler",
  );
});

test("href is only a same-document fragment, and script URLs are refused after decoding", () => {
  const use = (href, extra = "") => svgText(`<use${extra} href="${href}"/>`);
  refusedSvg(use(`javascript:alert('${MARKER}')`), "svg-script-url");
  refusedSvg(use(`&#106;avascript:alert('${MARKER}')`), "svg-script-url");
  refusedSvg(use("&#x6A;&#x61;vascript:alert(1)"), "svg-script-url");
  refusedSvg(use("java&#x09;script:alert(1)"), "svg-script-url");
  refusedSvg(use("java\nscript:alert(1)"), "svg-script-url");
  refusedSvg(use(" JaVaScRiPt:alert(1)"), "svg-script-url");
  refusedSvg(use("vbscript:msgbox(1)"), "svg-script-url");
  refusedSvg(use(`data:image/svg+xml;base64,${MARKER}`), "svg-script-url");
  refusedSvg(
    svgText(
      `<use xlink:href="http://example.com/${MARKER}.svg#a"/>`,
      ` xmlns:xlink="${XLINK_NS}"`,
    ),
    "svg-external-reference",
  );
  refusedSvg(
    svgText(
      `<use l:href="https://example.com/x.svg#a" xmlns:l="${XLINK_NS}"/>`,
    ),
    "svg-external-reference",
  );
  refusedSvg(use("other.svg#a"), "svg-external-reference");
  refusedSvg(use("//example.com/x.svg#a"), "svg-external-reference");
  refusedSvg(use("#a b"), "svg-external-reference");
  refusedSvg(use("#a&#10;"), "svg-external-reference");
  refusedSvg(use("#"), "svg-external-reference");
  refusedSvg(use("#xpointer(id('a'))"), "svg-external-reference");
  refusedSvg(
    svgText(`<text><textPath href="https://example.com/p"/></text>`),
    "svg-external-reference",
  );
  refusedSvg(
    svgText(`<linearGradient href="file:///etc/passwd"/>`),
    "svg-external-reference",
  );
  // Any scheme in any other value.
  refusedSvg(
    svgText(`<rect class="https://example.com"/>`),
    "svg-external-reference",
  );
  refusedSvg(svgText(`<rect fill="javascript:alert(1)"/>`), "svg-script-url");
});

test("url() is allowed only as exactly url(#id), in attributes and styles", () => {
  refusedSvg(
    svgText(`<rect style="background:url(http://x/${MARKER})"/>`),
    "svg-external-reference",
  );
  refusedSvg(
    svgText(`<rect style="fill:url(http://x)"/>`),
    "svg-external-reference",
  );
  refusedSvg(
    svgText(`<rect style="fill:url(evil.svg#g)"/>`),
    "svg-external-reference",
  );
  refusedSvg(
    svgText(`<rect fill="url(evil.svg#g)"/>`),
    "svg-external-reference",
  );
  refusedSvg(svgText(`<rect fill="url('#g')"/>`), "svg-external-reference");
  refusedSvg(svgText(`<rect fill="url(#g) red"/>`), "svg-external-reference");
  refusedSvg(svgText(`<rect fill="url( #g )"/>`), "svg-external-reference");
  refusedSvg(
    svgText(`<rect fill="u&#114;l(//example.com/x)"/>`),
    "svg-external-reference",
  );
  refusedSvg(svgText(`<rect mask="url(data:image/png,x)"/>`), "svg-script-url");
  // Functions outside the allowlist, CSS escapes and comments.
  refusedSvg(svgText(`<rect mask="image-set('x.png')"/>`), "svg-value");
  refusedSvg(svgText(`<rect fill="expression(alert(1))"/>`), "svg-value");
  refusedSvg(svgText(`<rect fill="var(--x)"/>`), "svg-value");
  refusedSvg(svgText(`<rect style="fill:u\\72l(x)"/>`), "svg-value");
  refusedSvg(svgText(`<rect style="fill:u/**/rl(x)"/>`), "svg-value");
  acceptedSvg(
    svgText(
      `<defs><linearGradient id="g"/></defs><rect fill="url(#g)" style="stroke:url(#g)"/>`,
    ),
  );
});

test("style attributes hold only presentation declarations", () => {
  refusedSvg(svgText(`<rect style="behavior:url(#x)"/>`), "svg-style");
  refusedSvg(
    svgText(`<rect style="fill:red;-moz-binding:none"/>`),
    "svg-style",
  );
  refusedSvg(svgText(`<rect style="--x:red"/>`), "svg-style");
  refusedSvg(svgText(`<rect style="fill:red} rect{fill:blue"/>`), "svg-style");
  refusedSvg(svgText(`<rect style="@import 'x.css'"/>`), "svg-style");
  refusedSvg(svgText(`<rect style="fill:'red"/>`), "svg-style");
  refusedSvg(svgText(`<rect style="fill"/>`), "svg-style");
  refusedSvg(svgText(`<rect style="fill:"/>`), "svg-style");
  refusedSvg(svgText(`<rect style="background-image:none"/>`), "svg-style");
  acceptedSvg(
    svgText(`<rect style="FILL:#000;font-family:'A;B'; stroke : none ;"/>`),
  );
});

test("only allowlisted attributes, and no hidden characters in values", () => {
  for (const attribute of [
    `data-x="1"`,
    `VIEWBOX="0 0 1 1"`,
    `requiredExtensions="x"`,
    `xml:base="https://example.com/"`,
    `xlink:title="x" xmlns:xlink="${XLINK_NS}"`,
    `s:fill="red" xmlns:s="${SVG_NS}"`,
    `attributeName="href"`,
    `src="x"`,
    `content="x"`,
  ])
    refusedSvg(svgText(`<rect ${attribute}/>`), "svg-attribute");
  refusedSvg(svgText(`<rect fill="re&#x200B;d"/>`), "svg-value");
  refusedSvg(svgText(`<rect class="a&#x85;b"/>`), "svg-value");
  refusedSvg(svgText(`<rect class="a&#x202E;b"/>`), "svg-value");
  refusedSvg(svgText(`<rect class="a\\b"/>`), "svg-value");
});

test("the illustration contract: its part attributes with closed values, and var() with its tokens", () => {
  // RS-15: a contract asset names colours through tokens and tags its parts.
  acceptedSvg(
    svgText(
      `<g data-part="layer-3" data-role="slab" data-hover="lift" data-axis="z"><rect fill="var(--paper)" stroke="var(--ink, #4a4a4a)" style="stroke-width:1;fill:var(--wash,#fff)"/><text data-slot="label" fill="var(--accent-2)">A</text></g>`,
    ),
  );
  for (const attribute of [
    `data-part=""`,
    `data-part="3d"`,
    `data-part="a b"`,
    `data-part="${"a".repeat(65)}"`,
    `data-role="machine"`,
    `data-hover="spin"`,
    `data-axis="w"`,
    `data-slot="href"`,
    `data-part="x&#x200B;y"`,
  ])
    refusedSvg(svgText(`<g ${attribute}/>`), "svg-value");
  for (const [value, reason] of [
    [`var(--x)`, "svg-value"],
    [`var(--ink-strong)`, "svg-value"],
    [`var(ink)`, "svg-value"],
    [`var(--ink, var(--x))`, "svg-value"],
    [`var(--ink, rgb(1,2,3))`, "svg-value"],
    [`var(--ink, a, b)`, "svg-value"],
    [`var(--ink`, "svg-value"],
    [`VAR(--Ink, javascript:x)`, "svg-script-url"],
    [`var(--ink, url(x))`, "svg-value"],
    [`var(--ink, https://x)`, "svg-external-reference"],
  ])
    refusedSvg(svgText(`<rect fill="${value}"/>`), reason);
  // Another data- attribute is still not allowed at all.
  refusedSvg(svgText(`<g data-parts="a"/>`), "svg-attribute");
});

test("DOCTYPE, entities, processing instructions and CDATA are refused", () => {
  refusedSvg(
    `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">${svgText("")}`,
    "svg-doctype",
  );
  refusedSvg(
    `<!DOCTYPE svg [<!ENTITY x "${MARKER}">]>${svgText("<text>&x;</text>")}`,
    "svg-doctype",
  );
  refusedSvg(`<!doctype svg>${svgText("")}`, "svg-doctype");
  refusedSvg(svgText("<!DOCTYPE svg>"), "svg-doctype");
  refusedSvg(svgText(`<!ENTITY x "${MARKER}">`), "svg-entity");
  refusedSvg(svgText("<text>&x;</text>"), "svg-entity");
  refusedSvg(svgText("<text>&nbsp;</text>"), "svg-entity");
  refusedSvg(svgText(`<rect class="&x;"/>`), "svg-entity");
  refusedSvg(
    `<?xml-stylesheet href="https://example.com/${MARKER}.css"?>${svgText("")}`,
    "svg-processing-instruction",
  );
  refusedSvg(
    svgText(`<?php echo "${MARKER}" ?>`),
    "svg-processing-instruction",
  );
  refusedSvg(
    ` <?xml version="1.0"?>${svgText("")}`,
    "svg-processing-instruction",
  );
  refusedSvg(
    `${svgText("")}<?xml version="1.0"?>`,
    "svg-processing-instruction",
  );
  refusedSvg(
    svgText(`<text><![CDATA[<script>${MARKER}</script>]]></text>`),
    "svg-cdata",
  );
  refusedSvg(`<![CDATA[x]]>${svgText("")}`, "svg-cdata");
});

test("comments an HTML parser would end early, or that hold markup, are refused", () => {
  // Valid XML comments, but `<!-->` and `<!--->` end at once in HTML.
  refusedSvg(svgText(`<!--><script>${MARKER}</script>-->`), "svg-comment");
  refusedSvg(svgText(`<!---><script>${MARKER}</script>-->`), "svg-comment");
  refusedSvg(`<!--><script>${MARKER}</script>-->${svgText("")}`, "svg-comment");
  refusedSvg(
    svgText(`<title>a<!-- </title><script>${MARKER}</script> --></title>`),
    "svg-comment",
  );
  refusedSvg(`${svgText("")}<!-- a > b -->`, "svg-comment");
  refusedSvg(svgText("<!-- a --!> b -->"), "svg-malformed");
  acceptedSvg(
    `<!-- Generator: Adobe Illustrator 27.0.0, SVG Export Plug-In . SVG Version: 6.00 Build 0)  -->${svgText("<!---->")}`,
  );
});

test("exactly one svg root element in the SVG namespace", () => {
  refusedSvg(`${svgText("")}${svgText("")}`, "svg-root");
  refusedSvg(`${svgText("")}<rect/>`, "svg-root");
  refusedSvg("<svg></svg>", "svg-root");
  refusedSvg(`<html xmlns:x="${SVG_NS}"></html>`, "svg-root");
  refusedSvg(`<g xmlns="${SVG_NS}"/>`, "svg-root");
  refusedSvg(`<x:svg xmlns:x="${XLINK_NS}"/>`, "svg-root");
  refusedSvg("<!-- only a comment -->", "svg-root");
  refused(
    { bytes: Buffer.from([0xef, 0xbb, 0xbf]), declaredType: "image/svg+xml" },
    "svg-root",
  );
  refusedSvg(`<svg xmlns="http://www.w3.org/1999/xhtml"/>`, "svg-namespace");
  refusedSvg(
    svgText("", ` xmlns:foo="https://example.com/${MARKER}"`),
    "svg-namespace",
  );
  refusedSvg(svgText("", ` xmlns:xml="${SVG_NS}"`), "svg-namespace");
  refusedSvg(svgText(`<g xmlns=""/>`), "svg-namespace");
  refusedSvg(svgText(`<g xmlns="${XLINK_NS}"/>`), "svg-namespace");
});

test("anything not well-formed is refused", () => {
  for (const text of [
    `<svg xmlns="${SVG_NS}"><g>`,
    `<svg xmlns="${SVG_NS}"><g></svg>`,
    `<svg xmlns="${SVG_NS}"><g></g>`,
    `<svg xmlns="${SVG_NS}" width=1/>`,
    `<svg xmlns="${SVG_NS}" width="1" width="2"/>`,
    `<svg xmlns="${SVG_NS}"width="1"/>`,
    `<svg xmlns="${SVG_NS}" width="1/>`,
    `<svg xmlns="${SVG_NS}" class="<"/>`,
    `<svg xmlns="${SVG_NS}" xmlns:a="${XLINK_NS}" xmlns:b="${XLINK_NS}"><use a:href="#x" b:href="#y"/></svg>`,
    `${svgText("")} trailing text`,
    `text before ${svgText("")}`,
    svgText("<text>a ]]> b</text>"),
    svgText("<!-- a -- b -->"),
    svgText("<!-- a --->"),
    svgText("<!-- unclosed"),
    svgText("<text>a & b</text>"),
    svgText("<text>&#0;</text>"),
    svgText("<text>&#xD800;</text>"),
    svgText("<text>&#99999999;</text>"),
    svgText("<text>&#;</text>"),
    svgText("<1rect/>"),
    svgText("<rect:a:b/>"),
    svgText("<xmlns:rect/>"),
    svgText("</rect>"),
    `<svg xmlns="${SVG_NS}"/`,
  ])
    refusedSvg(text, "svg-malformed");
});

test("nesting depth, element count, attributes and use expansion are bounded", () => {
  assert.deepEqual(SVG_LIMITS, {
    maxDepth: 64,
    maxElements: 50_000,
    maxRenderedElements: 100_000,
    maxAttributesPerElement: 64,
    maxAttributeValueLength: 1_048_576,
  });
  const nested = (levels) =>
    svgText(`${"<g>".repeat(levels)}${"</g>".repeat(levels)}`);
  acceptedSvg(nested(SVG_LIMITS.maxDepth - 1)); // root plus 63 groups
  refusedSvg(nested(SVG_LIMITS.maxDepth), "svg-too-deep");
  // Very deep input is refused at the limit, without recursion.
  refusedSvg(nested(200_000), "svg-too-deep");

  acceptedSvg(svgText("<rect/>".repeat(SVG_LIMITS.maxElements - 1)));
  refusedSvg(
    svgText("<rect/>".repeat(SVG_LIMITS.maxElements)),
    "svg-too-many-elements",
  );

  const names = SVG_ATTRIBUTES.filter(
    (name) => name !== "style" && name !== "href",
  );
  const rect = (count) =>
    svgText(
      `<rect ${names
        .slice(0, count)
        .map((name) => `${name}="1"`)
        .join(" ")}/>`,
    );
  acceptedSvg(rect(SVG_LIMITS.maxAttributesPerElement));
  refusedSvg(
    rect(SVG_LIMITS.maxAttributesPerElement + 1),
    "svg-too-many-attributes",
  );

  // A use bomb: few elements, each level repeating the one below ten times.
  const bomb = (levels) => {
    let defs = `<g id="l0"><rect/></g>`;
    for (let level = 1; level <= levels; level += 1)
      defs += `<g id="l${level}">${`<use href="#l${level - 1}"/>`.repeat(10)}</g>`;
    return svgText(`<defs>${defs}</defs><use href="#l${levels}"/>`);
  };
  acceptedSvg(bomb(3));
  refusedSvg(bomb(6), "svg-too-many-elements");
  refusedSvg(svgText(`<g id="a"><use href="#a"/></g>`), "svg-use-cycle");
  refusedSvg(svgText(`<use id="u" href="#u"/>`), "svg-use-cycle");
  refusedSvg(
    svgText(
      `<g id="a"><use href="#b"/></g><g id="b"><use xlink:href="#a"/></g>`,
      ` xmlns:xlink="${XLINK_NS}"`,
    ),
    "svg-use-cycle",
  );
  refusedSvg(svgText(`<use href="#root"/>`, ` id="root"`), "svg-use-cycle");
  refusedSvg(svgText(`<rect id="a"/><circle id="a"/>`), "svg-duplicate-id");
});

// ------------------------------------------------------------ contract

/**
 * Runs in a child process so that a validator that hangs (a backtracking
 * regular expression blocks the event loop) fails this test at the deadline
 * instead of hanging the suite. Each case is `[before, letters, after,
 * declaredType]`: the bytes are before + "a" x letters + after.
 */
const TIMED_VALIDATION = `
const { validateImageUpload } = await import(process.argv[1]);
const cases = JSON.parse(process.argv[2]);
const results = cases.map(([before, letters, after, declaredType]) => {
  const bytes = Buffer.from(before + "a".repeat(letters) + after);
  const started = performance.now();
  const { ok, reason } = validateImageUpload({ bytes, declaredType });
  return { ok, reason: reason ?? null, ms: performance.now() - started };
});
process.stdout.write(JSON.stringify(results));
`;

test("long attribute values are checked in linear time", () => {
  const huge = 4 * 1024 * 1024;
  const cap = SVG_LIMITS.maxAttributeValueLength;
  const open = `<svg xmlns="${SVG_NS}" `;
  const cases = [
    // [before, letters, after, declaredType, expected reason or null]
    [`${open}class="`, huge, `"/>`, "image/svg+xml", "svg-attribute-too-long"],
    [
      `${open}style="fill:`,
      huge,
      `"/>`,
      "image/svg+xml",
      "svg-attribute-too-long",
    ],
    [`${open}class="`, huge, `"/>`, "image/png", "type-unsupported"],
    // At the cap: accepted, so the scheme scan itself runs on 1 MiB.
    [`${open}class="`, cap, `"/>`, "image/svg+xml", null],
    [`${open}style="fill:`, cap - 5, `"/>`, "image/svg+xml", null],
    [`${open}class="`, cap, `"/>`, "image/png", "type-mismatch"],
    [
      `${open}class="`,
      cap + 1,
      `"/>`,
      "image/svg+xml",
      "svg-attribute-too-long",
    ],
  ];
  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      TIMED_VALIDATION,
      new URL("../../server/managed/asset-validation.mjs", import.meta.url)
        .href,
      JSON.stringify(cases.map((entry) => entry.slice(0, 4))),
    ],
    { encoding: "utf8", timeout: 20_000 },
  );
  assert.equal(child.signal, null, "validation did not finish within 20 s");
  assert.equal(child.status, 0, child.stderr);
  const results = JSON.parse(child.stdout);
  cases.forEach(([, letters, , declaredType, reason], index) => {
    const label = `${letters} letters as ${declaredType}`;
    assert.equal(results[index].ok, reason === null, label);
    assert.equal(results[index].reason, reason, label);
    assert.ok(results[index].ms < 1000, `${label}: ${results[index].ms} ms`);
  });
});

test("the refusal table uses the contract's statuses, codes and plain messages", () => {
  const codes = {
    400: "invalid-request",
    413: "request-too-large",
    422: "validation-failed",
  };
  for (const [reason, { status, code, message }] of Object.entries(
    IMAGE_REFUSALS,
  )) {
    assert.equal(code, codes[status], reason);
    assert.match(message, /^[A-Z].{8,120}\.$/, reason);
  }
  const contract = JSON.parse(
    readFileSync(
      new URL("../../schema/managed-api.v1.json", import.meta.url),
      "utf8",
    ),
  );
  const staged = contract.components.schemas.StagedAsset.properties;
  assert.deepEqual(staged.contentType.enum, [...IMAGE_CONTENT_TYPES]);
  assert.equal(staged.byteLength.minimum, 1);
  assert.equal(staged.byteLength.maximum, DEFAULT_MAX_IMAGE_BYTES);
  const { contentHash } = validateImageUpload({
    bytes: PNG,
    declaredType: "image/png",
  });
  assert.match(contentHash, new RegExp(staged.contentHash.pattern));
  const upload = contract.paths["/api/v1/documents/{documentId}/assets"].post;
  for (const status of ["400", "413", "422"])
    assert.ok(upload.responses[status], status);
  const description =
    contract.components.schemas.Error.properties.code.description;
  for (const [status, code] of Object.entries(codes))
    assert.ok(description.includes(`${status} ${code}`), code);
});

test("the allowlists and limits are frozen", () => {
  for (const constant of [
    IMAGE_CONTENT_TYPES,
    IMAGE_REFUSALS,
    ...Object.values(IMAGE_REFUSALS),
    SVG_LIMITS,
    WEBP_LIMITS,
    SVG_ELEMENTS,
    SVG_ATTRIBUTES,
    SVG_PRESENTATION_ATTRIBUTES,
    SVG_NAMESPACED_ATTRIBUTES,
    ...Object.values(SVG_NAMESPACED_ATTRIBUTES),
    SVG_VALUE_FUNCTIONS,
    ILLUSTRATION_TOKENS,
    ILLUSTRATION_ATTRIBUTES,
    ASSET_FILENAMES,
  ])
    assert.ok(Object.isFrozen(constant));
  // Exactly six part attributes plus the separately checked, root-only profile marker.
  assert.deepEqual(
    SVG_ATTRIBUTES.filter((name) => name.startsWith("data-")),
    [...Object.keys(ILLUSTRATION_ATTRIBUTES), "data-illustration-profile"],
  );
  for (const forbidden of [
    "script",
    "foreignObject",
    "image",
    "style",
    "animate",
    "set",
    "a",
    "iframe",
  ])
    assert.ok(!SVG_ELEMENTS.includes(forbidden), forbidden);
  assert.ok(!SVG_ATTRIBUTES.some((name) => /^on/i.test(name)));
  assert.deepEqual(SVG_NAMESPACED_ATTRIBUTES, {
    [XLINK_NS]: ["href"],
    "http://www.w3.org/XML/1998/namespace": ["space", "lang"],
  });
});

// ------------------------------------------------------------ serving

test("served bytes carry the exact type, nosniff, a closed CSP and no-store", () => {
  const hash = sha256(Buffer.from("x"));
  for (const [contentType, filename] of [
    ["image/png", "image.png"],
    ["image/jpeg", "image.jpg"],
    ["image/webp", "image.webp"],
    ["image/svg+xml", "image.svg"],
  ]) {
    const headers = assetResponseHeaders({
      contentType,
      contentHash: hash,
      byteLength: 1234,
    });
    assert.deepEqual(
      { ...headers },
      {
        "Content-Type": contentType,
        "Content-Length": "1234",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        "Cross-Origin-Resource-Policy": "same-origin",
        "Content-Disposition": `inline; filename="${filename}"`,
        "Cache-Control": "no-store",
        ETag: assetEtag(hash),
      },
    );
    assert.ok(Object.isFrozen(headers));
  }
  assert.equal(
    ASSET_CONTENT_SECURITY_POLICY,
    "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  );
  assert.equal(ASSET_CACHE_CONTROL, "no-store");
});

test("the ETag is strong, stable per content hash and does not expose the hash", () => {
  const first = sha256(Buffer.from("a"));
  const second = sha256(Buffer.from("b"));
  assert.match(assetEtag(first), /^"[A-Za-z0-9_-]{43}"$/);
  assert.equal(assetEtag(first), assetEtag(first));
  assert.notEqual(assetEtag(first), assetEtag(second));
  assert.ok(!assetEtag(first).includes(first.slice(7, 20)));
  for (const bad of ["", "sha256:abc", first.toUpperCase(), `${first} `, null])
    assert.throws(() => assetEtag(bad), TypeError);
});

test("header inputs outside the stored-asset shape throw", () => {
  const hash = sha256(Buffer.from("x"));
  for (const contentType of [
    "image/gif",
    "IMAGE/PNG",
    "text/html",
    "toString",
    undefined,
  ])
    assert.throws(
      () =>
        assetResponseHeaders({ contentType, contentHash: hash, byteLength: 1 }),
      TypeError,
    );
  for (const byteLength of [0, -1, 1.5, "12", 12n, DEFAULT_MAX_IMAGE_BYTES + 1])
    assert.throws(
      () =>
        assetResponseHeaders({
          contentType: "image/png",
          contentHash: hash,
          byteLength,
        }),
      RangeError,
    );
  assert.throws(
    () =>
      assetResponseHeaders({
        contentType: "image/png",
        contentHash: "sha256:x",
        byteLength: 1,
      }),
    TypeError,
  );
});
