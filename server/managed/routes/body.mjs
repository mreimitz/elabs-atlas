import { TransportError, singleHeader } from "./transport.mjs";

const invalid = () =>
  new TransportError(400, "invalid-request", "Invalid request.");
export const tooLarge = () =>
  new TransportError(413, "request-too-large", "Request body is too large.");

// `application/json`, optionally with an explicit UTF-8 charset. Anything else
// (including a missing header, form encodings and text/plain) is refused.
const JSON_MEDIA_TYPE =
  /^application\/json[ \t]*(?:;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8")[ \t]*)?$/i;

/**
 * The deepest JSON nesting a request body may have (DG-64). The deepest
 * legitimate body in `schema/managed-api.v1.json` (resolving every `$ref`)
 * is 6 levels: `POST /api/v1/documents`, `.../revisions`,
 * `/api/v1/components/link`, `/api/v1/spec/validate` and
 * `/api/v1/catalog/resolve`; no request schema accepts free-form nested JSON
 * (diagram content travels as a YAML string). 64 leaves a wide margin while
 * keeping `JSON.parse` and every recursive validator after it shallow.
 */
export const MAX_JSON_DEPTH = 64;

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const OPEN_ARRAY = 0x5b;
const CLOSE_ARRAY = 0x5d;
const OPEN_OBJECT = 0x7b;
const CLOSE_OBJECT = 0x7d;

/**
 * One linear scan of the raw text: counts `[`/`{` against `]`/`}` outside
 * strings (a backslash inside a string skips the next character, so `\"`
 * never ends one) and reports whether the nesting ever exceeds `limit`.
 * Constant memory; malformed text is left to `JSON.parse`.
 */
export function exceedsJsonDepth(text, limit = MAX_JSON_DEPTH) {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (inString) {
      if (code === BACKSLASH) i++;
      else if (code === QUOTE) inString = false;
    } else if (code === QUOTE) inString = true;
    else if (code === OPEN_ARRAY || code === OPEN_OBJECT) {
      if (++depth > limit) return true;
    } else if (code === CLOSE_ARRAY || code === CLOSE_OBJECT) depth--;
  }
  return false;
}

/** Refuses a request whose single Content-Type is not JSON (400). */
export function requireJsonContentType(req) {
  const type = singleHeader(req, "content-type");
  if (typeof type !== "string" || !JSON_MEDIA_TYPE.test(type)) throw invalid();
}

/**
 * Reads one request body of at most `limit` bytes and parses it as a strict
 * JSON object. The byte count is enforced while streaming, so a chunked body
 * without Content-Length is bounded too: past the limit the reader stops
 * buffering, discards the remainder and answers 413. The text must be valid
 * UTF-8 without a byte-order mark and its top level must be a JSON object;
 * anything else is 400 `invalid-request`, as is nesting deeper than
 * `MAX_JSON_DEPTH`, refused before `JSON.parse` runs. Schema validation is
 * the service's.
 */
export function readJsonBody(req, limit) {
  if (!Number.isSafeInteger(limit) || limit < 1)
    return Promise.reject(invalid());
  // An already aborted or destroyed request never emits `end`; refuse now.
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
        // Discard (never buffer) whatever is still arriving; the response
        // carries Connection: close and the request timeout bounds the drain.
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
    const onEnd = () => {
      let parsed;
      try {
        const text = new TextDecoder("utf-8", {
          fatal: true,
          ignoreBOM: true,
        }).decode(Buffer.concat(chunks, size));
        if (exceedsJsonDepth(text)) return finish(invalid());
        parsed = JSON.parse(text);
      } catch {
        return finish(invalid());
      }
      if (
        parsed === null ||
        typeof parsed !== "object" ||
        Array.isArray(parsed)
      )
        return finish(invalid());
      finish(null, parsed);
    };
    const onError = () => finish(invalid());
    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onError);
    req.on("aborted", onError);
  });
}
