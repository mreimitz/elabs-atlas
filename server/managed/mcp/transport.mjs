import { createHash } from "node:crypto";
import { json } from "../http.mjs";
import { exceedsJsonDepth } from "../routes/body.mjs";

/**
 * HTTP helpers of the hosted MCP endpoint (DG-82): bearer parsing, Origin
 * allowance, the bounded body reader and JSON-RPC error responses. Pure
 * request/response plumbing; authentication and policy live elsewhere.
 */

/**
 * Largest MCP request body: a diagram_write call carries one revision's YAML
 * (at most 2,000,000 UTF-8 bytes) inside a JSON-RPC envelope, so the document
 * routes' 4 MiB plus 64 KiB for the envelope and the other arguments.
 */
export const MCP_BODY_BYTES = 4 * 1024 * 1024 + 64 * 1024;

/** JSON-RPC 2.0 error codes used on the wire. */
export const RPC = Object.freeze({
  parseError: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internalError: -32603,
  // Implementation-defined server error for HTTP-level refusals (the MCP SDKs
  // use the same code for transport errors; MCP 2026-07-28 keeps -32000 to
  // -32019 for such legacy implementation use).
  transport: -32000,
  // Defined by MCP 2026-07-28 (basic/index#error-codes): mirrored headers
  // missing or not matching the body, and a protocol version this server
  // does not implement. Both are HTTP 400; a dual-era client recognizes
  // them as answers of a modern server.
  headerMismatch: -32020,
  unsupportedVersion: -32022,
});

// RFC 6750: a case-insensitive scheme, then one b64token.
const BEARER = /^Bearer +([A-Za-z0-9\-._~+/]+=*) *$/i;

/**
 * The only secret this endpoint accepts: a personal Atlas API key exactly
 * as api-keys.mjs issues it, "atlas_" and the unpadded base64url
 * encoding of 48 bytes (70 characters; docs/managed-mcp.md,
 * Authentication). Anything else is refused as unauthenticated before the
 * rate limiter, the authenticator or the store sees it. Case-sensitive: the
 * scheme is not, the key is.
 */
export const API_KEY_SECRET = /^atlas_[A-Za-z0-9_-]{64}$/;

/**
 * The secret of exactly one `Authorization: Bearer <secret>` header, or null.
 * Cookies are never consulted: a browser session is not MCP authentication.
 */
export function bearerSecret(req) {
  const values = req.headersDistinct?.authorization;
  if (!Array.isArray(values) || values.length !== 1) return null;
  const match = BEARER.exec(values[0]);
  return match && API_KEY_SECRET.test(match[1]) ? match[1] : null;
}

/** Rate-limit key of a credential: SHA-256 hex of the secret. */
export const credentialKey = (secret) =>
  createHash("sha256").update(secret, "utf8").digest("hex");

/**
 * Absent-or-allowed Origin. Browsers send Origin on every POST, so a web
 * page on another origin (including a DNS-rebinding page) is refused before
 * authentication. A repeated Origin header is refused as well.
 */
export function originAllowed(req, allowed) {
  const values = req.headersDistinct?.origin;
  if (values === undefined) return true;
  return Array.isArray(values) && values.length === 1 && allowed.has(values[0]);
}

/** A single header value, `undefined` when absent, `null` when repeated. */
export function oneHeader(req, name) {
  const values = req.headersDistinct?.[name];
  if (values === undefined) return undefined;
  return Array.isArray(values) && values.length === 1 ? values[0] : null;
}

// MCP 2026-07-28 Streamable HTTP "Value Encoding": a mirrored value that is
// not plain ASCII travels as =?base64?<standard Base64 of its UTF-8>?=.
const SENTINEL = /^=\?base64\?([A-Za-z0-9+/]*={0,2})\?=$/;

/**
 * The value of a mirrored `Mcp-Name` header: plain text as sent, the
 * decoded text of the Base64 sentinel, or null for a sentinel that is not
 * canonical Base64 of valid UTF-8.
 */
export function mirroredValue(raw) {
  const match = SENTINEL.exec(raw);
  if (!match) return raw;
  const encoded = match[1];
  if (encoded.length % 4 !== 0) return null;
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.toString("base64") !== encoded) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    return null;
  }
}

// Requests whose params name a target that Mcp-Name must mirror.
const NAMED = new Set(["tools/call", "resources/read", "prompts/get"]);

/**
 * The standard request headers of a modern (2026-07-28) request
 * (Streamable HTTP "Standard Request Headers" and "Server Validation"):
 * exactly one `Mcp-Method` equal to the body's `method`; for `tools/call`
 * exactly one `Mcp-Name` equal to `params.name`; and any `Mcp-Name` sent
 * equal to the body's `params.name` (or `params.uri`). Returns null, or a
 * HeaderMismatch message that echoes no value. `Mcp-Param-*` headers are
 * ignored: no tool declares `x-mcp-header`.
 */
export function standardHeaderProblem(req, message) {
  const method = oneHeader(req, "mcp-method");
  if (typeof method !== "string" || method !== message.method)
    return "Header mismatch: Mcp-Method must equal the request's method.";
  const name = oneHeader(req, "mcp-name");
  if (name === null)
    return "Header mismatch: Mcp-Name must be sent at most once.";
  if (name === undefined)
    return NAMED.has(message.method)
      ? "Header mismatch: Mcp-Name is required for this method."
      : null;
  const params = message.params;
  const target =
    params !== null && typeof params === "object" && !Array.isArray(params)
      ? typeof params.name === "string"
        ? params.name
        : typeof params.uri === "string"
          ? params.uri
          : undefined
      : undefined;
  const decoded = mirroredValue(name);
  if (decoded === null || target === undefined || decoded !== target)
    return "Header mismatch: Mcp-Name must equal the request's params.name.";
  return null;
}

export const rpcError = (id, code, message, data) => ({
  jsonrpc: "2.0",
  id,
  error: { code, message, ...(data === undefined ? {} : { data }) },
});

/**
 * An HTTP-level refusal with a JSON-RPC error body. `id` is null unless the
 * request was parsed (a modern-era envelope refusal names its request).
 * `data.code` is the managed error code and `data.requestId` the
 * correlation ID; `detail` adds protocol-defined fields only (the
 * `supported` and `requested` versions of -32022, and a 429's
 * `retryAfterSeconds`, DG-343), never request content.
 */
export function refuse(
  req,
  res,
  status,
  {
    code,
    message,
    requestId,
    rpcCode = RPC.transport,
    headers = {},
    id = null,
    detail = {},
  },
) {
  for (const [name, value] of Object.entries(headers))
    res.setHeader(name, value);
  json(
    req,
    res,
    status,
    rpcError(id, rpcCode, message, { ...detail, code, requestId }),
  );
}

/**
 * Reads one request body of at most `limit` bytes. The count is enforced
 * while streaming, so a chunked body without Content-Length is bounded too;
 * past the limit the reader stops buffering and discards the rest. The text
 * must be valid UTF-8 without a byte-order mark, nest no deeper than
 * `MAX_JSON_DEPTH` (checked on the text before `JSON.parse`, as the API's
 * body reader does, DG-64) and parse as JSON.
 *
 * Resolves `{status: "ok", value, bytes}`, `{status: "too-large", bytes}`
 * or `{status: "invalid", bytes}` (unreadable, aborted, not UTF-8, nested
 * too deep or not JSON). `bytes` is what was read: the body's size, which bounds each
 * tool's arguments and part of the request's rate cost (for too-large, the
 * count that crossed the limit).
 */
export function readRpcBody(req, limit) {
  if (req.destroyed || req.readableAborted)
    return Promise.resolve({ status: "invalid", bytes: 0 });
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      req.off("data", onData);
      req.off("end", onEnd);
      req.off("error", onError);
      req.off("aborted", onError);
      if (result.status !== "ok") {
        // Discard (never buffer) whatever still arrives.
        req.on("error", () => {});
        req.resume();
      }
      resolve(result);
    };
    const onData = (chunk) => {
      size += chunk.length;
      if (size > limit) return finish({ status: "too-large", bytes: size });
      chunks.push(chunk);
    };
    const onEnd = () => {
      let value;
      try {
        const text = new TextDecoder("utf-8", {
          fatal: true,
          ignoreBOM: true,
        }).decode(Buffer.concat(chunks, size));
        if (exceedsJsonDepth(text))
          return finish({ status: "invalid", bytes: size });
        value = JSON.parse(text);
      } catch {
        return finish({ status: "invalid", bytes: size });
      }
      finish({ status: "ok", value, bytes: size });
    };
    const onError = () => finish({ status: "invalid", bytes: size });
    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onError);
    req.on("aborted", onError);
  });
}

/** Discards an unread request body after an early refusal. */
export function discardBody(req) {
  if (req.readableEnded || req.destroyed) return;
  req.on("error", () => {});
  req.resume();
}
