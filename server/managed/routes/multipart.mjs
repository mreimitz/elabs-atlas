import { TransportError, singleHeader } from "./transport.mjs";
import { tooLarge } from "./body.mjs";

/**
 * DG-139 step 5: the `multipart/form-data` body of an image upload.
 *
 * `readMultipartForm(req, { limit, fields, file, optional, fieldBytes })` streams the
 * body with a hard byte cap (413 past `limit`, counted while reading, so a
 * chunked body without Content-Length is bounded too), then reads exactly the
 * named text `fields`, the one `file` part and, at most once each, the text
 * fields named in `optional` (DG-157: a Media upload's `folderId`; default
 * none). Each text field holds at most `fieldBytes` bytes (default 256).
 * Anything else is 400 `invalid-request`:
 * a missing or parameterised Content-Type other than one `boundary`, a
 * preamble, a part without `Content-Disposition: form-data; name="..."`, a
 * header other than Content-Disposition and Content-Type, a header block over
 * 4 KiB, a field with a file name or over `fieldBytes` or not UTF-8, a repeated
 * or unknown part name, a missing required part, more parts than asked for, and
 * anything after the closing delimiter but one CRLF. The file part's own
 * Content-Type is ignored. Its `filename` parameter is returned as
 * `fileName` (the header's bytes read as UTF-8, as browsers send it, with
 * %22, %0D and %0A decoded and backslashes kept; null
 * when absent or not UTF-8): only `uploadAsset` uses it, as the picture's
 * Media name (DG-157), never as a path or a type.
 *
 * Every step is linear in the body: each delimiter is found with one forward
 * search from where the previous part ended, and header blocks are bounded.
 */

const invalid = () =>
  new TransportError(400, "invalid-request", "Invalid request.");
const MULTIPART =
  /^multipart\/form-data[ \t]*;[ \t]*boundary=(?:"([0-9A-Za-z'()+_,\-./:=? ]{1,70})"|([0-9A-Za-z'+_\-.]{1,70}))[ \t]*$/i;
const MAX_HEADER_BYTES = 4096;
const MAX_FIELD_BYTES = 256;
const CRLF = Buffer.from("\r\n");
const HEADER_END = Buffer.from("\r\n\r\n");
const PARAMETER =
  /[ \t]*;[ \t]*([A-Za-z][A-Za-z0-9*-]*)=("(?:[^"\\\r\n]|\\[^\r\n])*"|[^;\s"]+)/y;

/** The boundary of a `multipart/form-data` Content-Type, else 400. */
export function multipartBoundary(contentType) {
  const match =
    typeof contentType === "string" ? MULTIPART.exec(contentType) : null;
  const boundary = match ? (match[1] ?? match[2]) : null;
  if (!boundary || boundary.endsWith(" ")) throw invalid();
  return boundary;
}

function disposition(value) {
  const head = /^form-data/i.exec(value);
  if (!head) throw invalid();
  const params = new Map();
  let at = head[0].length;
  while (at < value.length) {
    PARAMETER.lastIndex = at;
    const match = PARAMETER.exec(value);
    if (!match) {
      if (/^[ \t]*$/.test(value.slice(at))) break;
      throw invalid();
    }
    const key = match[1].toLowerCase();
    if (params.has(key) || !["name", "filename", "filename*"].includes(key))
      throw invalid();
    const raw = match[2];
    const quoted = raw.startsWith('"');
    const text = quoted ? raw.slice(1, -1) : raw;
    params.set(
      key,
      key === "filename"
        ? browserFileName(text)
        : quoted
          ? text.replace(/\\(.)/g, "$1")
          : text,
    );
    at = PARAMETER.lastIndex;
  }
  if (!params.has("name")) throw invalid();
  return {
    name: params.get("name"),
    file: params.size > 1,
    fileName: params.get("filename") ?? null,
  };
}

/**
 * A `filename` value as browsers write it (WHATWG HTML multipart/form-data
 * encoding): `"` is sent as %22 and CR and LF as %0D and %0A, and nothing is
 * backslash-escaped. So a backslash is kept as it is and only those three are
 * decoded; the CR and LF then become spaces in the Media name.
 */
const browserFileName = (value) =>
  value.replace(/%(22|0D|0A)/gi, (_, hex) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );

/** A control character other than tab (header values are one line). */
function controlled(line) {
  for (let i = 0; i < line.length; i++) {
    const code = line.charCodeAt(i);
    if ((code < 0x20 && code !== 0x09) || code === 0x7f) return true;
  }
  return false;
}

function partHeaders(body, start) {
  const end = body
    .subarray(start, start + MAX_HEADER_BYTES + HEADER_END.length)
    .indexOf(HEADER_END);
  if (end < 0) throw invalid();
  const text = body.subarray(start, start + end).toString("latin1");
  let found = null;
  let typed = false;
  for (const line of text.split("\r\n")) {
    const colon = line.indexOf(":");
    if (colon < 1 || controlled(line)) throw invalid();
    const name = line.slice(0, colon).toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (name === "content-disposition" && !found) found = disposition(value);
    else if (name === "content-type" && !typed) typed = true;
    else throw invalid();
  }
  if (!found) throw invalid();
  return { ...found, contentStart: start + end + HEADER_END.length };
}

/**
 * A route's part names: distinct strings, `optional` never repeating a
 * required name. A wrong spec is a programming error, never a 400.
 */
function partNames(fields, file, optional, fieldBytes) {
  if (!Number.isSafeInteger(fieldBytes) || fieldBytes < 1)
    throw new Error("Invalid multipart form specification.");
  const names =
    Array.isArray(fields) && Array.isArray(optional)
      ? [...fields, file, ...optional]
      : [];
  if (
    !names.length ||
    names.some((name) => typeof name !== "string" || !name) ||
    new Set(names).size !== names.length
  )
    throw new Error("Invalid multipart form specification.");
}

/** A header value read as latin1, decoded again as the UTF-8 it was; else null. */
function utf8(value) {
  if (value === null) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      Buffer.from(value, "latin1"),
    );
  } catch {
    return null;
  }
}

/**
 * Splits a complete body into `{ fields: {name: string}, file: Buffer,
 * fileName: string | null }`.
 * `fields` and `file` name the required parts; each must appear exactly
 * once. `optional` names text fields that may appear at most once; an absent
 * one is missing from `fields` (never an empty string).
 */
export function parseMultipartForm(
  body,
  boundary,
  { fields, file, optional = [], fieldBytes = MAX_FIELD_BYTES },
) {
  partNames(fields, file, optional, fieldBytes);
  if (!Buffer.isBuffer(body)) throw invalid();
  const opening = Buffer.from(`--${boundary}`);
  const delimiter = Buffer.from(`\r\n--${boundary}`);
  const expected = new Set([...fields, file]);
  const allowed = new Set(optional);
  const values = {};
  let bytes = null;
  let fileName = null;
  if (body.indexOf(opening) !== 0) throw invalid();
  let at = opening.length;
  for (;;) {
    // After a delimiter: CRLF starts another part, `--` closes the body.
    if (body[at] === 0x2d && body[at + 1] === 0x2d) {
      const rest = body.subarray(at + 2);
      if (rest.length && !(rest.length === 2 && rest.equals(CRLF)))
        throw invalid();
      break;
    }
    if (body[at] !== 0x0d || body[at + 1] !== 0x0a) throw invalid();
    const part = partHeaders(body, at + 2);
    if (!expected.delete(part.name) && !allowed.delete(part.name))
      throw invalid();
    const end = body.indexOf(delimiter, part.contentStart);
    if (end < 0) throw invalid();
    const content = body.subarray(part.contentStart, end);
    if (part.name === file) {
      bytes = content;
      fileName = utf8(part.fileName);
    } else {
      if (part.file || content.length > fieldBytes) throw invalid();
      try {
        values[part.name] = new TextDecoder("utf-8", {
          fatal: true,
          ignoreBOM: true,
        }).decode(content);
      } catch {
        throw invalid();
      }
    }
    at = end + delimiter.length;
  }
  if (expected.size || bytes === null) throw invalid();
  return { fields: values, file: bytes, fileName };
}

/** Reads at most `limit` bytes of `req` (413 past it); a stream failure is 400. */
export function readBodyBytes(req, limit) {
  if (!Number.isSafeInteger(limit) || limit < 1)
    return Promise.reject(invalid());
  if (req.destroyed || req.readableAborted) return Promise.reject(invalid());
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      req.off("data", onData);
      req.off("end", onEnd);
      req.off("error", onError);
      req.off("aborted", onError);
      if (error) {
        // Discard (never buffer) the rest, as readJsonBody does.
        req.on("error", () => {});
        req.resume();
        reject(error);
      } else resolve(value);
    };
    const onData = (chunk) => {
      size += chunk.length;
      if (size > limit) return finish(tooLarge());
      chunks.push(chunk);
    };
    const onEnd = () => finish(null, Buffer.concat(chunks, size));
    const onError = () => finish(invalid());
    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onError);
    req.on("aborted", onError);
  });
}

/** The Content-Type check, the capped read and the split, in that order. */
export async function readMultipartForm(
  req,
  { limit, fields, file, optional = [], fieldBytes = MAX_FIELD_BYTES },
) {
  partNames(fields, file, optional, fieldBytes);
  const boundary = multipartBoundary(singleHeader(req, "content-type"));
  const body = await readBodyBytes(req, limit);
  return parseMultipartForm(body, boundary, {
    fields,
    file,
    optional,
    fieldBytes,
  });
}
