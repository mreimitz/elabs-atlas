import { TransportError, singleHeader } from "./transport.mjs";

const invalid = () =>
  new TransportError(400, "invalid-request", "Invalid request.");
export const tooLarge = () =>
  new TransportError(413, "request-too-large", "Request body is too large.");

// `application/json`, optionally with an explicit UTF-8 charset. Anything else
// (including a missing header, form encodings and text/plain) is refused.
const JSON_MEDIA_TYPE =
  /^application\/json[ \t]*(?:;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8")[ \t]*)?$/i;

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
 * anything else is 400 `invalid-request`. Schema validation is the service's.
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
