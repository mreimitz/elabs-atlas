import { defineRoutes } from "./table.mjs";
import { json } from "../http.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import { invalid, parseQuery, writeError } from "./domain.mjs";
import {
  PIN_AREA_MESSAGE,
  PIN_LIMIT_MESSAGE,
  pinRefusal,
} from "../home-pins-services.mjs";

/**
 * DG-493 Pins on Home (home-pins-services.mjs; draft contract RS-39 "Home
 * reads" section 6):
 *
 * - `GET /api/v1/me/pins` → 200 `{ items }`, the caller's pins they may
 *   still read, in their order; no query
 * - `PUT /api/v1/me/pins` `{ items: [{ type, id }] }` → 200 `{ items }`,
 *   the whole ordered list replaced and answered as GET answers it; a
 *   target the caller may not read is dropped silently. More than eight is
 *   400 `invalid-request` with `PIN_LIMIT_MESSAGE`; an area root (a folder
 *   without a parent) is 400 `invalid-request` with `PIN_AREA_MESSAGE`; a
 *   malformed body, entry or duplicate is 400 `invalid-request`.
 *
 * Browser session only, as every /api/v1/me route (the person's pins reach
 * hosted MCP through its own adapter, never these routes). The order is the
 * inbox choice routes' (routes/inbox.mjs): the session cookie (401), the
 * pins service (503), for PUT exact Origin plus the session-bound
 * `X-CSRF-Token` (403 `csrf-invalid`), identity recheck (401/503), no query
 * (400), `Idempotency-Key` and `If-Match` refused (400), for PUT a JSON body
 * of at most `PINS_BODY_BYTES` (400/413). A PUT is a whole replacement, so a
 * repeat answers the same; the last write wins. No audit row: the person's
 * own preference.
 */
export const PINS_BODY_BYTES = 2048;

const PINS_PATH = "/api/v1/me/pins";

const unavailable = () =>
  new TransportError(
    503,
    "service-unavailable",
    "Managed services are unavailable.",
  );
const anonymous = () =>
  new TransportError(
    401,
    "authentication-required",
    "Authentication is required.",
  );

const usable = (pins) =>
  typeof pins?.pins === "function" && typeof pins?.setPins === "function";

/**
 * The public answer for a pins refusal; anything else as every write. The
 * hosted MCP `inbox` verbs `pins` and `set-pins` map their failures through it
 * too, so a refusal there is the route's code and sentence.
 */
export function pinsError(error) {
  switch (pinRefusal(error)) {
    case "limit":
      return new TransportError(400, "invalid-request", PIN_LIMIT_MESSAGE);
    case "area":
      return new TransportError(400, "invalid-request", PIN_AREA_MESSAGE);
    default:
      return writeError(error);
  }
}

/** GET reads, PUT replaces; `run({ actor, body, pins })` returns the 200 body. */
function pinsRoute({ unsafe }, run) {
  return async ({ req, res, dependencies, bodyLimit }) => {
    const cookies = managedCookies(req);
    if (!cookies.session) throw anonymous();
    const identity = dependencies?.identity,
      pins = dependencies?.homePins;
    if (
      typeof identity?.authenticate !== "function" ||
      typeof identity?.authenticateUnsafe !== "function" ||
      !usable(pins) ||
      (unsafe && !Number.isSafeInteger(bodyLimit))
    )
      throw unavailable();
    let result;
    try {
      const actor = unsafe
        ? await identity.authenticateUnsafe({
            origin: singleHeader(req, "origin"),
            sessionToken: cookies.session,
            csrfToken: singleHeader(req, "x-csrf-token"),
          })
        : await identity.authenticate({ sessionToken: cookies.session });
      parseQuery(req.url);
      if (singleHeader(req, "idempotency-key") !== undefined) throw invalid();
      if (singleHeader(req, "if-match") !== undefined) throw invalid();
      let body;
      if (unsafe) {
        requireJsonContentType(req);
        body = await readJsonBody(req, bodyLimit);
        if (body === null || typeof body !== "object" || Array.isArray(body))
          throw invalid();
      }
      result = await run({ actor, body, pins });
    } catch (error) {
      const mapped = pinsError(error);
      // As everywhere: clear cookies only after a definitive 401.
      if (publicError(mapped).status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      throw mapped;
    }
    json(req, res, 200, result);
  };
}

export const homePinRoutes = defineRoutes([
  {
    name: "me-pins-read",
    method: "GET",
    path: PINS_PATH,
    handler: pinsRoute({ unsafe: false }, ({ actor, pins }) =>
      pins.pins({ actor }),
    ),
  },
  {
    name: "me-pins-set",
    method: "PUT",
    path: PINS_PATH,
    maxBodyBytes: PINS_BODY_BYTES,
    handler: pinsRoute({ unsafe: true }, ({ actor, body, pins }) => {
      const keys = Object.keys(body);
      if (keys.length !== 1 || keys[0] !== "items") throw invalid();
      return pins.setPins({ actor, items: body.items });
    }),
  },
]);
