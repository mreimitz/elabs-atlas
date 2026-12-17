/**
 * Pictures for the theme artwork tests (DG-551), built from bytes: no binary file is committed.
 */
const segment = (marker, payload) =>
  Buffer.concat([
    Buffer.from([
      0xff,
      marker,
      (payload.length + 2) >> 8,
      (payload.length + 2) & 0xff,
    ]),
    payload,
  ]);

/**
 * A valid 1x1 grey JPEG of at least `atLeast` bytes, made long with comment segments. `mark`
 * goes into the comment, so two marks are two pictures with two hashes.
 */
export function jpegPicture({ atLeast = 0, mark = "" } = {}) {
  const comments = [segment(0xfe, Buffer.from(`atlas ${mark}`))];
  for (let size = 0; size < atLeast; size += 65_000)
    comments.push(segment(0xfe, Buffer.alloc(65_000, 0x61)));
  const code = (id) =>
    segment(0xc4, Buffer.from([id, 1, ...Array(15).fill(0), 0]));
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xe0, Buffer.from("JFIF\0\x01\x01\0\0\x01\0\x01\0\0", "latin1")),
    ...comments,
    segment(0xdb, Buffer.concat([Buffer.from([0]), Buffer.alloc(64, 1)])),
    segment(0xc0, Buffer.from([8, 0, 1, 0, 1, 1, 1, 0x11, 0])),
    code(0x00),
    code(0x10),
    segment(0xda, Buffer.from([1, 1, 0x00, 0, 63, 0])),
    Buffer.from([0x3f, 0xff, 0xd9]),
  ]);
}

/** The widely used 1x1 lossy WebP test image. */
export const WEBP_PICTURE = Buffer.from(
  "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA",
  "base64",
);

/** An inert SVG; `mark` makes it a picture of its own. */
export const svgPicture = (mark = "") =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><title>${mark}</title><rect width="10" height="10"/></svg>`,
  );
