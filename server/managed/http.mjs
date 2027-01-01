import { randomUUID } from "node:crypto";
import { errorChain } from "./error-chain.mjs";
import { REQUEST_ID_PATTERN } from "./request-id.mjs";
import { isColourName } from "./colour-names.mjs";
import { BRAND_BROKEN } from "./store-errors.mjs";

// Monaco uses same-origin workers and dynamic styles. No external scripts/connections.
// DG-283: outside link pictures and embedded outside pages load directly in the
// reader's browser, so images and frames also allow any https: origin.
// DG-290 (owner decision 2026-11-06, RS-26 study 7): a story's video scene plays an outside
// https video file, so media also allows any https: origin; frames are unchanged.
const headers = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; media-src 'self' https:; frame-src 'self' https:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cache-Control": "no-store",
  // DG-64: browsers keep to HTTPS for a year. No includeSubDomains or preload:
  // those bind other hosts of the organisation's domain (an owner call).
  "Strict-Transport-Security": "max-age=31536000",
};

export function initializeResponse(req, res) {
  const candidate = req.headers["x-request-id"];
  const requestId =
    typeof candidate === "string" && REQUEST_ID_PATTERN.test(candidate)
      ? candidate
      : randomUUID();
  for (const [name, value] of Object.entries(headers))
    res.setHeader(name, value);
  res.setHeader("X-Request-Id", requestId);
  return requestId;
}

export function json(req, res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(req.method === "HEAD" ? undefined : body);
}

/**
 * DG-610: the workspace setting each brand rule of a Public refusal follows (brand-mode.mjs
 * `RULE_SETTING`; brand-refusal-details.test.mjs compares the two).
 */
export const BRAND_RULE_SETTING = Object.freeze({
  "off-brand-public": "offBrandPublic",
  "folder-design-system-public": "folderSystemsPublic",
});
/** The settings a refusal of `rule` can name: a document in the Trash stops a move for either. */
const settingsOf = (rule) =>
  rule === "public-move-trashed"
    ? Object.values(BRAND_RULE_SETTING)
    : Object.hasOwn(BRAND_RULE_SETTING, rule ?? "")
      ? [BRAND_RULE_SETTING[rule]]
      : [];
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// A hex colour, or a colour function with its arguments (nested one level), whose end may be cut.
// Each repeat starts at a bracket the part before it cannot hold, so the match takes linear time.
const COLOUR_VALUE =
  /^(?:#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*(?:\([^()]*\)[^()]*)*(?:\)|\([^()]*)?)$/i;
const MAX_COLOUR_VALUES = 20;
const MAX_COLOUR_LENGTH = 120;
const MAX_SYSTEM_NAME = 512;

/** `value` as one line of a colour value (brand-mode.mjs `brandFacts`), or null when it is none. */
function namedColour(value) {
  if (typeof value !== "string" || value.length > MAX_COLOUR_LENGTH)
    return null;
  // YAML and HTML may break a function over lines, a control or an invisible character (one that
  // turns the reading direction too) is never shown, and a cut may halve the last character.
  const line = value
    .replace(/[\p{Cc}\p{Cf}]+ */gu, " ")
    .replace(/[\ud800-\udbff]$/, "")
    .trim();
  return (COLOUR_VALUE.test(line) && line.isWellFormed()) || isColourName(line)
    ? line
    : null;
}

/** `value` as `{ id, name }` of a design system, or null when it is not one. */
function namedSystem(value) {
  const { id, name: written } = value ?? {};
  if (typeof written !== "string") return null;
  // An invisible character, one that turns the reading direction too, is never shown.
  const name = written.replace(/\p{Cf}+/gu, "");
  return typeof id === "string" &&
    UUID.test(id) &&
    name.trim() !== "" &&
    name.length <= MAX_SYSTEM_NAME &&
    name.isWellFormed() &&
    !/\p{Cc}/u.test(name)
    ? { id, name }
    : null;
}

/**
 * DG-610: what a caller is told beside a brand rule's refusal, copied field by field from the
 * service error's `brandRefusal`: `{ documentId, designSystem: { id, name } | null, setting,
 * redraw, colourValues }`. Undefined for any other rule, or when the asset or the setting is not
 * what the rule says; the refusal then answers its rule alone. A malformed system is null, a
 * malformed colour value is left out, and a redraw is offered only for an empty list of them.
 * The name and the colour values are the workspace's own text: a reader shows them as data.
 */
export function brandRefusalDetails(rule, value) {
  if (!value) return undefined;
  const { documentId, designSystem, setting, redraw, colourValues } = value;
  if (
    typeof documentId !== "string" ||
    !UUID.test(documentId) ||
    !settingsOf(rule).includes(setting)
  )
    return undefined;
  const given = Array.isArray(colourValues) ? colourValues : [];
  // Distinct without case, each as first written.
  const colours = new Map();
  for (const colour of given.map(namedColour))
    if (colour !== null && !colours.has(colour.toLowerCase()))
      colours.set(colour.toLowerCase(), colour);
  return {
    documentId,
    designSystem: namedSystem(designSystem),
    setting,
    // A value left out above still stands in the text, so it still rules out a redraw.
    redraw:
      redraw === true && Array.isArray(colourValues) && given.length === 0,
    colourValues: [...colours.values()].slice(0, MAX_COLOUR_VALUES),
  };
}

/** A wrong value as one line to show: no control or invisible character, bounded, well formed. */
const shownLine = (value, max) =>
  value
    .slice(0, max)
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+ */gu, " ")
    .toWellFormed()
    .trim();
/** The most characters of a brand line's message (src/spec/brand-rules.mjs `readBrand`). */
const MAX_BRAND_MESSAGE = 400;

/**
 * DG-610: what a brand refusal says and advises (MCP `hint`) where its rule's own sentence would
 * not be true, by a state the service found. Code constants, never user data.
 */
const BRAND_CASES = Object.freeze({
  // `off-brand-public` for a brand line that says neither on nor off.
  invalid: {
    error:
      'The brand line of an asset cannot be read, so the asset may not go to Public. It must be "brand: on" or "brand: off".',
    hint: "Refused by rule off-brand-public: the brand line of an asset says neither on nor off, so Atlas cannot tell whether the asset is on brand; no setting allows that in Public. brandRefusal (when present) names the asset. Write brand: on or brand: off, in lower case at the top level (a story or document: in the front matter), or remove the line, and propose again; for a move, what is published counts, so publish the corrected asset first. brand: off goes to Public only where the workspace allows it.",
  },
  // `off-brand-public` for a text whose YAML cannot be read.
  unreadable: {
    error:
      "The text of an asset cannot be read (its YAML is not valid), so Atlas cannot tell whether it is on brand and it may not go to Public.",
    hint: "Refused by rule off-brand-public: the YAML of an asset (a story or document: its front matter) is not valid, so Atlas cannot read its brand line; no setting allows that in Public. brandRefusal (when present) names the asset. Correct the YAML and propose again; for a move, what is published counts, so publish the corrected asset first.",
  },
  // `brand-colours-left` for an approval: the approver sent no text and can change none.
  merged: {
    error:
      "This suggestion puts the diagram or story back on brand, but together with the current version custom colours are left in it, so nothing was published. Its author removes the custom colours, or keeps the line brand: off, and suggests it again.",
    hint: "Refused by rule brand-colours-left: the suggestion merged with the current version is on brand and still holds custom colours, so nothing was published. Do not retry. The author of the suggestion updates it to the current version, then replaces each custom colour with a colour of the design (a diagram: a fill name in fill and titleFill; a story: a class of the design instead of the style), or keeps brand: off, and suggests it again.",
  },
});
/** The sentences of a brand refusal that its rule's own would not say truly, or null. */
export function brandCase(rule, value) {
  if (rule === "off-brand-public" && value?.[BRAND_BROKEN] === "invalid")
    return BRAND_CASES.invalid;
  if (rule === "off-brand-public" && value?.[BRAND_BROKEN] === "unreadable")
    return BRAND_CASES.unreadable;
  if (rule === "brand-colours-left" && value?.merged === true)
    return BRAND_CASES.merged;
  return null;
}

/**
 * DG-610: what the answer to a brand rule's refusal holds beside its rule, written by the rule
 * from the details the service error carried in `brandRefusal` (brand-mode.mjs `refusal`):
 *
 * - `brand-colours-left`: `brandColours: { values, more }`, the colours left in the text just
 *   sent, at most 20 of at most 120 characters; `more` says there are others. An approval's
 *   (`merged`) names none and says what the author does instead.
 * - `brand-line-invalid`: `error`, the message of the line itself instead of the rule's.
 * - a Public rule: `brandRefusal` (`brandRefusalDetails`), and for a brand line that cannot be
 *   read (`BRAND_BROKEN`) an `error` that says so: nobody knows that the asset is off brand.
 *
 * Empty for any other rule, or for details that are not what the rule says.
 */
export function brandAnswer(rule, value) {
  const told = brandCase(rule, value),
    sentence = told ? { error: told.error } : {};
  if (rule === "brand-colours-left") {
    const { values, more } = value?.brandColours ?? {};
    if (told || !Array.isArray(values)) return sentence;
    const shown = [
      ...new Set(
        values
          .filter((one) => typeof one === "string")
          .map((one) => shownLine(one, MAX_COLOUR_LENGTH))
          .filter((one) => one !== ""),
      ),
    ];
    return {
      brandColours: {
        values: shown.slice(0, MAX_COLOUR_VALUES),
        more: more === true || shown.length > MAX_COLOUR_VALUES,
      },
    };
  }
  if (rule === "brand-line-invalid") {
    const line = value?.brandLine;
    const error =
      typeof line === "string" ? shownLine(line, MAX_BRAND_MESSAGE) : "";
    return error ? { error } : {};
  }
  const brandRefusal = brandRefusalDetails(rule, value);
  return brandRefusal ? { ...sentence, brandRefusal } : sentence;
}

export function failure(
  req,
  res,
  status,
  code,
  error,
  requestId,
  problems,
  rule,
  brandRefusal,
) {
  json(req, res, status, {
    error,
    code,
    requestId,
    ...(problems?.length ? { problems } : {}),
    // DG-343: the named refusal rule (store-errors.mjs REFUSAL_RULES).
    ...(typeof rule === "string" ? { rule } : {}),
    // DG-610: what the author of a refused asset can do about it.
    ...brandAnswer(rule, brandRefusal),
  });
}

/** Parser failures have no trusted request headers or target to echo or log. */
export function socketFailure(socket, status, code, error) {
  if (!socket.writable || socket.destroyed) return;
  const requestId = randomUUID();
  const body = JSON.stringify({ error, code, requestId });
  const responseHeaders = {
    ...headers,
    "X-Request-Id": requestId,
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    Connection: "close",
  };
  const reason =
    status === 431 ? "Request Header Fields Too Large" : "Bad Request";
  socket.end(
    `HTTP/1.1 ${status} ${reason}\r\n${Object.entries(responseHeaders)
      .map(([key, value]) => `${key}: ${value}`)
      .join("\r\n")}\r\n\r\n${body}`,
  );
}

/** Inspect the original target before any URL normalization can discard dot segments. */
export function requestPath(target) {
  if (
    typeof target !== "string" ||
    target.length > 4096 ||
    !target.startsWith("/")
  )
    return null;
  let path;
  try {
    path = decodeURIComponent(target.split("?")[0]);
  } catch {
    return null;
  }
  if (!/^\/[a-zA-Z0-9/_.-]*$/.test(path) || path.includes("//")) return null;
  if (path.split("/").some((part) => part.startsWith("."))) return null;
  return path;
}

export function isNavigation(req, path) {
  const destination = req.headers["sec-fetch-dest"];
  const mode = req.headers["sec-fetch-mode"];
  return (
    !path.includes(".") &&
    /(?:^|,)\s*text\/html(?:\s*;|\s*,|\s*$)/i.test(req.headers.accept ?? "") &&
    (destination === undefined || destination === "document") &&
    (mode === undefined || mode === "navigate")
  );
}

export function logSafely(logger, entry) {
  try {
    logger(entry);
  } catch {
    /* Telemetry cannot change request outcomes. */
  }
}

/**
 * One `request-failed` entry for a 5xx answer to a caught internal failure
 * (DG-61): the response's request ID, route, status and public code, and the
 * sanitized cause chain (`errorChain`), never a message or content. A 4xx
 * logs nothing here.
 */
export function logRequestFailed(
  logger,
  { requestId, route, status, code, error },
) {
  if (!(status >= 500)) return;
  logSafely(logger, {
    event: "request-failed",
    requestId,
    route,
    status,
    code,
    cause: errorChain(error),
  });
}

/**
 * Lets one request wait up to `waitMs` on a slow service while it sends nothing. The server cuts a
 * socket that stays quiet for its idle limit (`idleTimeoutMs`, 15 s, app.mjs), which cut a file
 * import whose conversion ran longer while the server went on and saved the draft (fork report
 * 2026-11-25: the browser saw an error, imported again and got a duplicate). The socket's limit
 * is raised to `waitMs` (the service's own deadline plus room, so the server's `timeout` still
 * cuts a call that hangs) and put back when the response finishes or the request goes, unless
 * something else changed it meanwhile; a keep-alive socket never keeps the longer limit. A limit
 * already longer than `waitMs`, or none, is left as it is.
 */
export function holdForService(req, res, waitMs) {
  const socket = req.socket;
  const previous = socket?.timeout;
  if (
    !socket ||
    typeof socket.setTimeout !== "function" ||
    !Number.isSafeInteger(waitMs) ||
    !(previous > 0) ||
    previous >= waitMs
  )
    return;
  socket.setTimeout(waitMs);
  const restore = () => {
    if (!socket.destroyed && socket.timeout === waitMs)
      socket.setTimeout(previous);
  };
  res.once("finish", restore);
  res.once("close", restore);
}

export const structuredLogger = (entry) => console.log(JSON.stringify(entry));
