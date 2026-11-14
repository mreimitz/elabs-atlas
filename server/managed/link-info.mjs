import { organizationWebsite } from "./organization.mjs";
import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

/**
 * DG-283 outside-link details: the guarded server fetch behind
 * `GET /api/v1/link-info` (routes/link-info.mjs).
 *
 * The fetch reads only an outside page's text details (title, summary,
 * picture address, site name) and whether the page lets itself be framed. It
 * never relays the page or the picture; the reader's browser loads those
 * directly under the relaxed Content-Security-Policy (http.mjs).
 *
 * Guards, in order:
 * - the address is an absolute http(s) URL without credentials, on the
 *   scheme's default port, with a multi-label host name that is not a local
 *   name (`localhost`, `.local`, `.internal`, ...);
 * - a per-person token bucket (429 when empty), then a bounded LRU cache
 *   (shared: the fetch carries no credentials, so the result is the same for
 *   everyone), then a cap on concurrent outbound fetches;
 * - before every connection, including every redirect hop, the host is
 *   resolved here and every resolved address must be public (otherwise
 *   nothing is fetched and the answer is the one for an unknown name): IPv4 private,
 *   loopback, link-local (cloud metadata), shared, reserved and multicast
 *   ranges, Azure's platform address 168.63.129.16 and the AS112 sinks,
 *   and every IPv6 address outside global unicast 2000::/3 (so `::1`,
 *   `fc00::/7`, `fe80::/10` and IPv4-mapped `::ffff:0:0/96`), plus 6to4,
 *   Teredo and documentation prefixes, are refused. The socket connects to
 *   the checked address (a pinned `lookup`), so a second DNS answer cannot
 *   swap it (DNS rebinding);
 * - GET only, no cookies or credentials, no connection reuse, at most
 *   `maxRedirects` redirects followed by hand, one deadline (`timeoutMs`)
 *   across DNS, every hop and the body, and a body cap (`maxBytes`, after
 *   decompression);
 * - only a 2xx `text/html` body is parsed, as data: a linear scan for
 *   `<meta>` and `<title>` tags outside comments, scripts and styles. Nothing
 *   from the page is executed or rendered; every text is entity-decoded,
 *   stripped of control and direction-override characters, collapsed and
 *   length-limited, and the picture must resolve to an absolute https URL.
 *
 * An address refused from its text alone (scheme, credentials, port, a
 * literal blocked IP, a local or single-label name, length), before or after
 * a redirect, is a `LinkInfoError` with code `disallowed`; an empty bucket
 * `rate-limited` and a full fetch pool `busy`, both with
 * `retryAfterSeconds`. Every upstream failure (DNS, a name that resolves to
 * a blocked address, connection, timeout, status, too many redirects, not
 * HTML) is a normal result whose nullable fields are null: a refusal decided
 * at DNS time looks exactly like a name that does not exist.
 */

export const LINK_INFO_LIMITS = Object.freeze({
  /** One deadline across DNS, every hop and the body. */
  timeoutMs: 5000,
  /** Body bytes read (after decompression); the rest is discarded. */
  maxBytes: 512 * 1024,
  maxRedirects: 3,
  cacheEntries: 500,
  cacheTtlMs: 10 * 60 * 1000,
  /** A failed fetch is remembered for a shorter time. */
  failureTtlMs: 60 * 1000,
  /** Per person: a burst of `rateCapacity`, refilled at this rate. */
  rateCapacity: 30,
  rateRefillPerMinute: 30,
  rateKeys: 10000,
  /** Concurrent outbound fetches for the whole process. */
  maxInFlight: 16,
});

/** Longest accepted address, in characters (as given and once parsed). */
export const MAX_LINK_URL_LENGTH = 2048;
/** Longest DNS name, without the root dot. */
const MAX_HOST_LENGTH = 253;

const TEXT_LIMITS = Object.freeze({
  title: 300,
  description: 1000,
  siteName: 200,
});
export const REDIRECTS = new Set([301, 302, 303, 307, 308]);
export const DEFAULT_PORTS = Object.freeze({ "http:": "80", "https:": "443" });
const LOCAL_SUFFIXES = Object.freeze([
  ".localhost",
  ".local",
  ".internal",
  ".intranet",
  ".lan",
  ".home",
  ".corp",
  ".home.arpa",
  ".in-addr.arpa",
  ".ip6.arpa",
]);
const USER_AGENT = `AtlasLinkPreview/1.0${organizationWebsite() ? ` (+${organizationWebsite()})` : ""}`;

export class LinkInfoError extends Error {
  constructor(code, { retryAfterSeconds } = {}) {
    super(
      code === "disallowed"
        ? "The address is not allowed."
        : "Request limit was exceeded.",
    );
    this.name = "LinkInfoError";
    this.code = code;
    if (retryAfterSeconds !== undefined)
      this.retryAfterSeconds = retryAfterSeconds;
  }
}

const disallowed = () => new LinkInfoError("disallowed");

// --- Address policy -------------------------------------------------------
// The policy and the fetch helpers below are also used, unchanged, by the
// DG-313 picture fetch (image-fetch.mjs).

const blockedV4 = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], // "this network", including 0.0.0.0
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // shared address space (carrier NAT, some metadata)
  ["127.0.0.0", 8], // loopback
  ["168.63.129.16", 32], // Azure platform (WireServer, platform DNS, probes)
  ["169.254.0.0", 16], // link-local, including 169.254.169.254 metadata
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.88.99.0", 24], // 6to4 relay anycast
  ["192.168.0.0", 16], // private
  ["192.175.48.0", 24], // AS112 reverse-DNS sink
  ["192.31.196.0", 24], // AS112 (DNAME redirection)
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, including 255.255.255.255
])
  blockedV4.addSubnet(network, prefix, "ipv4");

const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
const blockedGlobalV6 = new BlockList();
for (const [network, prefix] of [
  ["2001::", 32], // Teredo (embeds an IPv4 address)
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4 (embeds an IPv4 address)
  ["3fff::", 20], // documentation
])
  blockedGlobalV6.addSubnet(network, prefix, "ipv6");

/**
 * Whether an IP address must never be fetched. Anything that is not a valid
 * IPv4 or IPv6 literal is blocked too.
 */
export function isBlockedAddress(address) {
  if (typeof address !== "string") return true;
  const bare = address.replace(/^\[|\]$/g, "");
  const family = isIP(bare);
  if (family === 4) return blockedV4.check(bare, "ipv4");
  if (family === 6) {
    // Zone identifiers (fe80::1%eth0) only ever name local links.
    if (bare.includes("%")) return true;
    return !globalV6.check(bare, "ipv6") || blockedGlobalV6.check(bare, "ipv6");
  }
  return true;
}

export const hostOf = (url) => url.hostname.replace(/^\[|\]$/g, "");

/**
 * Parses and checks an address without any network access. Returns the URL
 * (fragment removed) or throws `disallowed`.
 */
export function parseLinkTarget(
  text,
  { allowPort = (url) => url.port === "" } = {},
) {
  if (typeof text !== "string" || !text || text.length > MAX_LINK_URL_LENGTH)
    throw disallowed();
  let url;
  try {
    url = new URL(text);
  } catch {
    throw disallowed();
  }
  if (!Object.hasOwn(DEFAULT_PORTS, url.protocol)) throw disallowed();
  if (url.username || url.password) throw disallowed();
  if (!allowPort(url)) throw disallowed();
  const host = hostOf(url).toLowerCase();
  if (!host) throw disallowed();
  if (isIP(host)) {
    if (isBlockedAddress(host)) throw disallowed();
  } else {
    const name = host.endsWith(".") ? host.slice(0, -1) : host;
    if (
      name.length > MAX_HOST_LENGTH ||
      !name.includes(".") ||
      name === "localhost" ||
      LOCAL_SUFFIXES.some((suffix) => name.endsWith(suffix))
    )
      throw disallowed();
  }
  url.hash = "";
  // Percent-encoding can lengthen the address; the answer echoes it.
  if (url.href.length > MAX_LINK_URL_LENGTH) throw disallowed();
  return url;
}

// --- Page parsing (data only) --------------------------------------------

const NAMED_ENTITIES = Object.freeze({
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  laquo: "«",
  raquo: "»",
  middot: "·",
  bull: "•",
  copy: "©",
  reg: "®",
  trade: "™",
});

function decodeEntities(text) {
  return text.replace(
    /&(#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z]{2,8});?/g,
    (match, body) => {
      if (body[0] === "#") {
        const code =
          body[1] === "x" || body[1] === "X"
            ? parseInt(body.slice(2), 16)
            : parseInt(body.slice(1), 10);
        return code > 0 &&
          code <= 0x10ffff &&
          !(code >= 0xd800 && code <= 0xdfff)
          ? String.fromCodePoint(code)
          : "";
      }
      return NAMED_ENTITIES[body.toLowerCase()] ?? match;
    },
  );
}

/** Control, bidirectional-override and other invisible formatting characters. */
const UNSAFE_CHARS =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\ufff9-\ufffb]/g;

/** Plain, single-line, length-limited text, or null when nothing is left. */
export function cleanText(value, limit) {
  if (typeof value !== "string") return null;
  const text = decodeEntities(value)
    .replace(/[\t\n\r\f\v]/g, " ")
    .replace(UNSAFE_CHARS, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;
  const points = Array.from(text);
  return points.length > limit
    ? `${points
        .slice(0, limit - 1)
        .join("")
        .trimEnd()}…`
    : text;
}

/** An absolute https picture address resolved against the page, or null. */
function cleanImage(value, base) {
  if (typeof value !== "string") return null;
  const raw = decodeEntities(value).replace(UNSAFE_CHARS, "").trim();
  if (!raw) return null;
  let url;
  try {
    url = new URL(raw, base);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  const href = url.href;
  return href.length > MAX_LINK_URL_LENGTH ? null : href;
}

const ATTRIBUTE =
  /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const MAX_TAG_LENGTH = 8192;

function attributesOf(tagText) {
  const out = {};
  for (const [, name, double, single, bare] of tagText.matchAll(ATTRIBUTE)) {
    const key = name.toLowerCase();
    if (!Object.hasOwn(out, key)) out[key] = double ?? single ?? bare ?? "";
  }
  return out;
}

/**
 * End of a tag starting at `start` ("<"), honoring quotes, as `{ end }`; an
 * unclosed tag is `{ end: -1, stop }`, where the scan gave up. The caller
 * resumes at `stop`, so every character is scanned at most once.
 */
function tagEnd(html, start) {
  let quote = null;
  const stop = Math.min(html.length, start + MAX_TAG_LENGTH);
  for (let index = start + 1; index < stop; index++) {
    const char = html[index];
    if (quote) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") quote = char;
    else if (char === ">") return { end: index };
  }
  return { end: -1, stop };
}

const nameAt = (lower, index, name) =>
  lower.startsWith(name, index) &&
  !/[a-z0-9-]/.test(lower[index + name.length] ?? "");

/**
 * Reads the link details from an HTML text, as data. Open Graph values win;
 * `<title>` and `<meta name="description">` (then Twitter card values) are
 * the fallbacks. Linear in the text length.
 */
export function extractLinkMetadata(html, baseUrl) {
  const meta = {};
  let title = null;
  // ASCII only: a full Unicode lowercase can change the length ("İ" becomes
  // two code units), and every offset below indexes both strings.
  const lower = html.replace(/[A-Z]/g, (char) => char.toLowerCase());
  let index = 0;
  while (index < html.length) {
    const open = html.indexOf("<", index);
    if (open < 0) break;
    if (lower.startsWith("<!--", open)) {
      const close = html.indexOf("-->", open + 4);
      if (close < 0) break;
      index = close + 3;
      continue;
    }
    if (lower.startsWith("</head", open) || nameAt(lower, open + 1, "body"))
      break;
    const raw =
      nameAt(lower, open + 1, "script") ||
      nameAt(lower, open + 1, "style") ||
      nameAt(lower, open + 1, "textarea") ||
      nameAt(lower, open + 1, "noscript") ||
      nameAt(lower, open + 1, "template") ||
      nameAt(lower, open + 1, "title");
    if (!/[a-z/]/.test(lower[open + 1] ?? "")) {
      index = open + 1;
      continue;
    }
    const { end, stop } = tagEnd(html, open);
    if (end < 0) {
      index = stop;
      continue;
    }
    if (nameAt(lower, open + 1, "meta")) {
      const attrs = attributesOf(html.slice(open + 5, end));
      const key = (attrs.property ?? attrs.name ?? "").trim().toLowerCase();
      if (key && typeof attrs.content === "string" && !Object.hasOwn(meta, key))
        meta[key] = attrs.content;
      index = end + 1;
      continue;
    }
    if (raw) {
      const tag = lower.slice(open + 1).match(/^[a-z]+/)[0];
      const close = lower.indexOf(`</${tag}`, end + 1);
      if (tag === "title" && title === null)
        title = html.slice(end + 1, close < 0 ? html.length : close);
      if (close < 0) break;
      index = close + tag.length + 2;
      continue;
    }
    index = end + 1;
  }
  const first = (...values) =>
    values.find((value) => typeof value === "string" && value.trim());
  const text = (limit, ...values) => cleanText(first(...values) ?? null, limit);
  return {
    title: text(
      TEXT_LIMITS.title,
      meta["og:title"],
      title,
      meta["twitter:title"],
    ),
    description: text(
      TEXT_LIMITS.description,
      meta["og:description"],
      meta.description,
      meta["twitter:description"],
    ),
    image:
      [
        meta["og:image:secure_url"],
        meta["og:image"],
        meta["og:image:url"],
        meta["twitter:image"],
        meta["twitter:image:src"],
      ]
        .map((value) => cleanImage(value, baseUrl))
        .find(Boolean) ?? null,
    siteName: text(TEXT_LIMITS.siteName, meta["og:site_name"]),
  };
}

// --- Framing --------------------------------------------------------------

const PERMISSIVE_ANCESTORS = new Set(["*", "https:", "https://*"]);

/**
 * Whether a response lets any outside page frame it: false for an
 * `X-Frame-Options` of DENY, SAMEORIGIN or ALLOW-FROM, or a
 * `Content-Security-Policy` `frame-ancestors` without `*`, `https:` or
 * `https://*`; true when neither restricts. `headers` maps lowercase names
 * to arrays of values (`IncomingMessage.headersDistinct`).
 */
export function frameableFrom(headers) {
  const values = (name) => {
    const value = headers?.[name];
    return value === undefined ? [] : [value].flat().map(String);
  };
  for (const value of values("x-frame-options"))
    for (const token of value.split(",")) {
      const option = token.trim().toLowerCase();
      if (
        option === "deny" ||
        option === "sameorigin" ||
        option.startsWith("allow-from")
      )
        return false;
    }
  for (const header of values("content-security-policy"))
    for (const policy of header.split(","))
      for (const directive of policy.split(";")) {
        const [name, ...sources] = directive.trim().toLowerCase().split(/\s+/);
        if (name !== "frame-ancestors") continue;
        if (!sources.some((source) => PERMISSIVE_ANCESTORS.has(source)))
          return false;
      }
  return true;
}

// --- Bounded state ---------------------------------------------------------

function lruCache(maxEntries, now) {
  const entries = new Map();
  return Object.freeze({
    get(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      entries.delete(key);
      if (entry.expires <= now()) return undefined;
      entries.set(key, entry);
      return entry.value;
    },
    set(key, value, ttlMs) {
      entries.delete(key);
      entries.set(key, { value, expires: now() + ttlMs });
      while (entries.size > maxEntries)
        entries.delete(entries.keys().next().value);
    },
    get size() {
      return entries.size;
    },
  });
}

export function tokenBuckets({ capacity, refillPerMinute, maxKeys, now }) {
  const buckets = new Map();
  const perMs = refillPerMinute / 60000;
  return (key) => {
    const at = now();
    const bucket = buckets.get(key) ?? { tokens: capacity, at };
    buckets.delete(key);
    const tokens = Math.min(capacity, bucket.tokens + (at - bucket.at) * perMs);
    if (tokens < 1) {
      buckets.set(key, { tokens, at });
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((1 - tokens) / perMs / 1000)),
      };
    }
    buckets.set(key, { tokens: tokens - 1, at });
    while (buckets.size > maxKeys) buckets.delete(buckets.keys().next().value);
    return { allowed: true };
  };
}

// --- Fetching -------------------------------------------------------------

/** The system resolver: every address of a host name. */
export async function systemResolve(hostname) {
  return dnsLookup(hostname, { all: true, verbatim: true });
}

export const pinnedLookup =
  (address, family) => (hostname, options, callback) => {
    const done = typeof options === "function" ? options : callback;
    if (typeof options === "object" && options?.all)
      done(null, [{ address, family }]);
    else done(null, address, family);
  };

export function abortable(promise, signal) {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

export function decompressed(response) {
  const encoding = String(response.headers["content-encoding"] ?? "")
    .trim()
    .toLowerCase();
  if (!encoding || encoding === "identity") return response;
  const decoder =
    encoding === "gzip" || encoding === "x-gzip"
      ? createGunzip()
      : encoding === "deflate"
        ? createInflate()
        : encoding === "br"
          ? createBrotliDecompress()
          : null;
  if (!decoder) return null;
  response.on("error", (error) => decoder.destroy(error));
  response.pipe(decoder);
  return decoder;
}

/** At most `maxBytes` of the body; the connection is closed at the cap. */
function readCapped(response, maxBytes, signal) {
  return new Promise((resolve, reject) => {
    const stream = decompressed(response);
    if (!stream) {
      response.destroy();
      resolve(null);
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
      const room = maxBytes - size;
      if (chunk.length >= room) {
        chunks.push(chunk.subarray(0, room));
        size += room;
        finish();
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

function charsetOf(contentType, bytes) {
  const declared = /;\s*charset\s*=\s*"?([^";\s]+)/i.exec(contentType)?.[1];
  if (declared) return declared;
  const head = bytes.subarray(0, 2048).toString("latin1");
  return (
    /<meta[^>]+charset\s*=\s*["']?([a-z0-9_.:-]+)/i.exec(head)?.[1] ?? "utf-8"
  );
}

function decodeBody(bytes, contentType) {
  try {
    return new TextDecoder(charsetOf(contentType, bytes)).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

const domainOf = (url) => url.hostname.replace(/^www\./i, "");

const emptyResult = (url, frameable = null) => ({
  url: url.href,
  domain: domainOf(url),
  title: null,
  description: null,
  image: null,
  siteName: null,
  frameable,
});

/**
 * Builds the link-info service. Every option is a test seam except where
 * noted; production calls `createLinkInfo()`.
 * - `resolve(hostname)`: `[{address, family}]` (default: the system resolver).
 * - `isBlocked(address)`: the address policy (default `isBlockedAddress`).
 * - `allowPort(url)`: the port policy (default: only the scheme's default).
 * - `clock`: milliseconds, for the cache and the rate limit.
 * - `limits`: overrides of `LINK_INFO_LIMITS`.
 * - `request`: `{ "http:": fn, "https:": fn }` with the `http.request`
 *   signature (default: node's).
 *
 * The result is `{ lookup({ actor, url }) }`, which returns the response
 * body of `GET /api/v1/link-info` or throws a `LinkInfoError`.
 */
export function createLinkInfo({
  resolve = systemResolve,
  isBlocked = isBlockedAddress,
  allowPort,
  clock = Date.now,
  limits = {},
  request = { "http:": httpRequest, "https:": httpsRequest },
} = {}) {
  const config = { ...LINK_INFO_LIMITS, ...limits };
  for (const [name, value] of Object.entries(config))
    if (!Number.isFinite(value) || value <= 0)
      throw new Error(`Invalid link-info limit ${name}.`);
  const cache = lruCache(config.cacheEntries, clock);
  const takeToken = tokenBuckets({
    capacity: config.rateCapacity,
    refillPerMinute: config.rateRefillPerMinute,
    maxKeys: config.rateKeys,
    now: clock,
  });
  const inFlight = new Map();
  const portPolicy = allowPort ? { allowPort } : {};

  /**
   * The one checked address to connect to for `url`. A literal blocked
   * address is `disallowed` (decided from the text). A name that does not
   * resolve, or that resolves to any blocked address, is null: the caller
   * answers both as an upstream failure, so the endpoint never reveals
   * whether an internal name exists, and connects to neither.
   */
  async function checkedAddress(url, signal) {
    const host = hostOf(url);
    const literal = isIP(host);
    if (literal) {
      if (isBlocked(host)) throw disallowed();
      return { address: host, family: literal };
    }
    let answers;
    try {
      answers = await abortable(Promise.resolve(resolve(host)), signal);
    } catch (error) {
      if (signal.aborted) throw error;
      return null;
    }
    if (!Array.isArray(answers) || !answers.length) return null;
    for (const answer of answers)
      if (!answer || isBlocked(answer.address)) return null;
    const { address } = answers[0];
    return { address, family: isIP(address) };
  }

  function requestOnce(url, target, signal) {
    return new Promise((done, fail) => {
      const host = hostOf(url);
      const req = request[url.protocol](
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
            Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
            "Accept-Encoding": "gzip, deflate, br",
            "Accept-Language": "en",
            "User-Agent": USER_AGENT,
          },
        },
        done,
      );
      req.on("error", fail);
      req.end();
    });
  }

  async function fetchDetails(start) {
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(new Error("Link-info fetch timed out.")),
      config.timeoutMs,
    );
    const { signal } = controller;
    let current = start;
    try {
      for (let hop = 0; ; hop++) {
        if (hop > 0) current = parseLinkTarget(current.href, portPolicy);
        const target = await checkedAddress(current, signal);
        if (!target) return { value: emptyResult(current), ok: false };
        const response = await requestOnce(current, target, signal);
        const status = response.statusCode ?? 0;
        if (REDIRECTS.has(status)) {
          response.destroy();
          const location = response.headers.location;
          if (typeof location !== "string" || hop >= config.maxRedirects)
            return { value: emptyResult(current), ok: false };
          let next;
          try {
            next = new URL(location, current);
          } catch {
            return { value: emptyResult(current), ok: false };
          }
          current = next;
          continue;
        }
        if (status < 200 || status > 299) {
          response.destroy();
          return { value: emptyResult(current), ok: false };
        }
        const frameable = frameableFrom(response.headersDistinct);
        const type = String(response.headers["content-type"] ?? "");
        if (!/^\s*text\/html\s*(;|$)/i.test(type)) {
          response.destroy();
          return { value: emptyResult(current, frameable), ok: true };
        }
        const bytes = await readCapped(response, config.maxBytes, signal);
        if (!bytes) return { value: emptyResult(current, frameable), ok: true };
        return {
          value: {
            ...emptyResult(current, frameable),
            ...extractLinkMetadata(decodeBody(bytes, type), current),
          },
          ok: true,
        };
      }
    } catch (error) {
      if (error instanceof LinkInfoError) throw error;
      return { value: emptyResult(current), ok: false };
    } finally {
      clearTimeout(timer);
    }
  }

  async function lookup({ actor, url }) {
    const target = parseLinkTarget(url, portPolicy);
    const person = actor?.id;
    if (typeof person !== "string" || !person)
      throw new Error("Link info requires an actor.");
    const token = takeToken(person);
    if (!token.allowed)
      throw new LinkInfoError("rate-limited", {
        retryAfterSeconds: token.retryAfterSeconds,
      });
    const key = target.href;
    const cached = cache.get(key);
    if (cached) return { ...cached };
    let pending = inFlight.get(key);
    if (!pending) {
      if (inFlight.size >= config.maxInFlight)
        throw new LinkInfoError("busy", { retryAfterSeconds: 1 });
      pending = fetchDetails(target)
        .then((result) => {
          cache.set(
            key,
            Object.freeze(result.value),
            result.ok ? config.cacheTtlMs : config.failureTtlMs,
          );
          return result.value;
        })
        .finally(() => inFlight.delete(key));
      inFlight.set(key, pending);
    }
    return { ...(await pending) };
  }

  return Object.freeze({ lookup });
}
