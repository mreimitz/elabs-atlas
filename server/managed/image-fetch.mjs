import { organizationWebsite } from "./organization.mjs";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { IMAGE_CONTENT_TYPES } from "./asset-validation.mjs";
import {
  DEFAULT_PORTS,
  LinkInfoError,
  REDIRECTS,
  abortable,
  decompressed,
  hostOf,
  isBlockedAddress,
  parseLinkTarget,
  pinnedLookup,
  systemResolve,
  tokenBuckets,
} from "./link-info.mjs";

/**
 * DG-313 guarded picture fetch: the server side of MCP `image_create` with a
 * `url`. It downloads one picture from a public https address so an outside
 * AI client can add it to Atlas without relaying the bytes itself.
 *
 * It reuses the DG-283 link-info address policy (link-info.mjs) unchanged
 * and is stricter where a download needs it:
 * - https only, on the default port, without credentials, with a
 *   multi-label host that is not a local name; checked again for every
 *   redirect hop (an https page that redirects to http is refused);
 * - a per-person token bucket (`rate-limited`) and a process-wide cap on
 *   concurrent downloads (`busy`), both with `retryAfterSeconds`;
 * - before every connection the host is resolved here and every resolved
 *   address must be public; the socket connects to that checked address (a
 *   pinned `lookup`, so DNS rebinding cannot swap it). A name that does not
 *   resolve and a name that resolves to a blocked address are the same
 *   `unreachable` answer, so the tool never reveals which internal names
 *   exist;
 * - GET only, no cookies or credentials, no connection reuse
 *   (`agent: false`), an Accept header for the four picture types, at most
 *   `maxRedirects` redirects followed by hand, and one deadline
 *   (`timeoutMs`) across DNS, every hop and the body;
 * - a byte cap: a declared Content-Length over it, or a body that grows
 *   past it (after any decompression), is refused as `too-large`, never
 *   truncated;
 * - the final response must be 2xx with a Content-Type of exactly one of
 *   PNG, JPEG, WebP or SVG (`not-image` otherwise). The caller still runs
 *   the bytes through `validateImageUpload`, as for an upload.
 *
 * DG-388: the same downloader fetches a file for MCP `file_import`, built
 * with its own `contentTypes` (the four imported types and
 * `application/octet-stream`), its own limits and so its own per-person
 * bucket; `not-image` then means "not one of `contentTypes`". The caller
 * checks the bytes' signature (convert-service-client.mjs).
 *
 * Errors are `ImageFetchError` with code `disallowed` (from the address
 * text alone), `unreachable` (DNS, blocked address, connection, TLS,
 * status, too many redirects, deadline), `too-large`, `not-image`,
 * `rate-limited` or `busy`.
 */

export const IMAGE_FETCH_LIMITS = Object.freeze({
  /** One deadline across DNS, every hop and the body. */
  timeoutMs: 8000,
  /** Largest picture accepted, in bytes (the web upload cap, DG-157). */
  maxBytes: 12_000_000,
  maxRedirects: 3,
  /** Per person: a burst of `rateCapacity`, refilled at this rate. */
  rateCapacity: 10,
  rateRefillPerMinute: 10,
  rateKeys: 10000,
  /** Concurrent downloads for the whole process. */
  maxInFlight: 4,
});

const IMAGE_FETCH_MESSAGES = Object.freeze({
  disallowed:
    "The picture address is not allowed: use a public https address on the default port, without a user name or password.",
  unreachable: "The picture could not be downloaded from that address.",
  "too-large": "The picture at that address is larger than the upload limit.",
  "not-image":
    "The address did not answer with a PNG, JPEG, WebP or SVG picture.",
  "rate-limited": "Too many picture downloads; try again later.",
  busy: "Too many picture downloads are running; try again shortly.",
});

const USER_AGENT = `AtlasImageFetch/1.0${organizationWebsite() ? ` (+${organizationWebsite()})` : ""}`;

export class ImageFetchError extends Error {
  /**
   * @param {keyof typeof IMAGE_FETCH_MESSAGES} code
   * @param {{ retryAfterSeconds?: number }} [options]
   */
  constructor(code, { retryAfterSeconds } = {}) {
    super(IMAGE_FETCH_MESSAGES[code] ?? IMAGE_FETCH_MESSAGES.unreachable);
    this.name = "ImageFetchError";
    this.code = code;
    if (retryAfterSeconds !== undefined)
      this.retryAfterSeconds = retryAfterSeconds;
  }
}

const fail = (code) => new ImageFetchError(code);

/** The media type of a Content-Type header, lowercase, without parameters. */
function mediaTypeOf(header) {
  return String(header ?? "")
    .split(";")[0]
    .trim()
    .replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

/**
 * The whole body, or `too-large` as soon as it would pass `maxBytes`
 * (after decompression). The connection is closed at the cap.
 */
function readWhole(response, maxBytes, signal) {
  return new Promise((resolve, reject) => {
    const stream = decompressed(response);
    if (!stream) {
      response.destroy();
      reject(fail("not-image"));
      return;
    }
    const chunks = [];
    let size = 0;
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      if (stream !== response) stream.destroy();
      response.destroy();
      if (error) reject(error);
      else resolve(Buffer.concat(chunks, size));
    };
    const onAbort = () => finish(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    stream.on("data", (chunk) => {
      if (size + chunk.length > maxBytes) {
        finish(fail("too-large"));
        return;
      }
      chunks.push(chunk);
      size += chunk.length;
    });
    stream.on("end", () => finish());
    stream.on("error", (error) => finish(error));
    response.on("aborted", () => finish(new Error("Response aborted.")));
  });
}

/**
 * Builds the picture fetch. Every option is a test seam; production calls
 * `createImageFetch()`.
 * - `resolve(hostname)`: `[{address, family}]` (default: the system resolver).
 * - `isBlocked(address)`: the address policy (default `isBlockedAddress`).
 * - `allowPort(url)`: the port policy (default: only the default port).
 * - `clock`: milliseconds, for the rate limit.
 * - `limits`: overrides of `IMAGE_FETCH_LIMITS`.
 * - `contentTypes`: the media types accepted (default the four picture
 *   types); also the Accept header.
 * - `request`: `{ "https:": fn }` with the `https.request` signature.
 *
 * The result is `{ fetchImage({ actor, url, maxBytes? }), checkAddress(url) }`.
 * `fetchImage` returns `{ bytes, contentType, url }` (the final address
 * after redirects) or throws an `ImageFetchError`; `checkAddress` throws
 * `disallowed` for an address the text rules refuse, without any lookup.
 */
export function createImageFetch({
  resolve = systemResolve,
  isBlocked = isBlockedAddress,
  allowPort,
  clock = Date.now,
  limits = {},
  contentTypes = IMAGE_CONTENT_TYPES,
  request = { "https:": httpsRequest },
} = {}) {
  const config = { ...IMAGE_FETCH_LIMITS, ...limits };
  for (const [name, value] of Object.entries(config))
    if (!Number.isFinite(value) || value <= 0)
      throw new Error(`Invalid image-fetch limit ${name}.`);
  if (typeof request?.["https:"] !== "function")
    throw new Error("Image fetch requires an https request function.");
  if (
    !Array.isArray(contentTypes) ||
    !contentTypes.length ||
    !contentTypes.every((type) => /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(type))
  )
    throw new Error("Image fetch requires its accepted media types.");
  const accepted = Object.freeze([...contentTypes]);
  const ACCEPT = `${accepted.join(",")};q=1`;
  const takeToken = tokenBuckets({
    capacity: config.rateCapacity,
    refillPerMinute: config.rateRefillPerMinute,
    maxKeys: config.rateKeys,
    now: clock,
  });
  let inFlight = 0;
  const portPolicy = allowPort ? { allowPort } : {};

  /** The address text checks: link-info's policy, then https only. */
  function checkedTarget(text) {
    let url;
    try {
      url = parseLinkTarget(text, portPolicy);
    } catch (error) {
      if (error instanceof LinkInfoError) throw fail("disallowed");
      throw error;
    }
    if (url.protocol !== "https:") throw fail("disallowed");
    return url;
  }

  /** The one public address to connect to, or `unreachable`. */
  async function checkedAddress(url, signal) {
    const host = hostOf(url);
    const literal = isIP(host);
    if (literal) {
      if (isBlocked(host)) throw fail("disallowed");
      return { address: host, family: literal };
    }
    let answers;
    try {
      answers = await abortable(Promise.resolve(resolve(host)), signal);
    } catch (error) {
      if (signal.aborted) throw error;
      throw fail("unreachable");
    }
    if (!Array.isArray(answers) || !answers.length) throw fail("unreachable");
    for (const answer of answers)
      if (!answer || isBlocked(answer.address)) throw fail("unreachable");
    const { address } = answers[0];
    return { address, family: isIP(address) };
  }

  function requestOnce(url, target, signal) {
    return new Promise((done, reject) => {
      const host = hostOf(url);
      const req = request["https:"](
        {
          protocol: url.protocol,
          hostname: host,
          port: url.port || DEFAULT_PORTS[url.protocol],
          path: `${url.pathname}${url.search}`,
          method: "GET",
          agent: false,
          signal,
          lookup: pinnedLookup(target.address, target.family),
          ...(isIP(host) ? {} : { servername: host }),
          maxHeaderSize: 16384,
          headers: {
            Accept: ACCEPT,
            "Accept-Encoding": "identity",
            "User-Agent": USER_AGENT,
          },
        },
        done,
      );
      req.on("error", reject);
      req.end();
    });
  }

  async function download(start, maxBytes) {
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(fail("unreachable")),
      config.timeoutMs,
    );
    const { signal } = controller;
    let current = start;
    try {
      for (let hop = 0; ; hop++) {
        if (hop > 0) current = checkedTarget(current.href);
        const target = await checkedAddress(current, signal);
        const response = await requestOnce(current, target, signal);
        const status = response.statusCode ?? 0;
        if (REDIRECTS.has(status)) {
          response.destroy();
          const location = response.headers.location;
          if (typeof location !== "string" || hop >= config.maxRedirects)
            throw fail("unreachable");
          try {
            current = new URL(location, current);
          } catch {
            throw fail("disallowed");
          }
          continue;
        }
        if (status < 200 || status > 299) {
          response.destroy();
          throw fail("unreachable");
        }
        const contentType = mediaTypeOf(response.headers["content-type"]);
        if (!accepted.includes(contentType)) {
          response.destroy();
          throw fail("not-image");
        }
        const declared = Number(response.headers["content-length"]);
        if (Number.isFinite(declared) && declared > maxBytes) {
          response.destroy();
          throw fail("too-large");
        }
        const bytes = await readWhole(response, maxBytes, signal);
        if (!bytes.length) throw fail("not-image");
        return { bytes, contentType, url: current.href };
      }
    } catch (error) {
      if (error instanceof ImageFetchError) throw error;
      // Connection, TLS, header and abort failures all look the same.
      throw fail("unreachable");
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchImage({ actor, url, maxBytes = config.maxBytes }) {
    const target = checkedTarget(url);
    const person = actor?.id;
    if (typeof person !== "string" || !person)
      throw new Error("Image fetch requires an actor.");
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1)
      throw new Error("Image fetch requires a positive byte cap.");
    const token = takeToken(person);
    if (!token.allowed)
      throw new ImageFetchError("rate-limited", {
        retryAfterSeconds: token.retryAfterSeconds,
      });
    if (inFlight >= config.maxInFlight)
      throw new ImageFetchError("busy", { retryAfterSeconds: 1 });
    inFlight += 1;
    try {
      return await download(target, Math.min(maxBytes, config.maxBytes));
    } finally {
      inFlight -= 1;
    }
  }

  return Object.freeze({
    fetchImage,
    checkAddress: (url) => {
      checkedTarget(url);
    },
  });
}
