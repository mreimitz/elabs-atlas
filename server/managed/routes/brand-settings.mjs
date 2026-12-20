import { randomUUID } from "node:crypto";
import { json, logSafely } from "../http.mjs";
import { defineRoutes } from "./table.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import { optionalKey, parseQuery, writeError } from "./domain.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";
import { adminError } from "./admin.mjs";

/**
 * DG-610 (slice A): the workspace's brand settings (docs/managed-platform-contract.md, "Brand
 * mode and Public").
 *
 * - `GET /api/v1/admin/brand-settings` (`getBrandSettings`) → 200 `BrandSettings` with its
 *   `ETag`.
 * - `PUT /api/v1/admin/brand-settings` (`updateBrandSettings`): `If-Match` required (428
 *   without, 412 when stale), `BrandSettingsRequest` JSON (closed, both booleans) → 200
 *   `BrandSettings` with the new `ETag`. Audited `admin.brand-settings.update`.
 *
 * As every administration route: a browser session only (no API key), and a non-administrator
 * gets 404 before any header, query or body is examined.
 */
/** `{"offBrandPublic":false,"folderSystemsPublic":false}`, even fully escaped, is far below. */
export const BRAND_SETTINGS_BODY_BYTES = 1024;

/** - `settings`: `createBrandSettings(config)`. */
export function brandSettingsAdapter({ settings } = {}) {
  if (
    typeof settings?.settings !== "function" ||
    typeof settings?.save !== "function"
  )
    throw new Error(
      "Brand settings routes require the brand settings services.",
    );
  return Object.freeze({
    settings: (input) => settings.settings(input),
    save: (input) => settings.save(input),
  });
}

const anonymous = () =>
  new TransportError(
    401,
    "authentication-required",
    "Authentication is required.",
  );
const unavailable = () =>
  new TransportError(
    503,
    "service-unavailable",
    "Managed services are unavailable.",
  );

function brandSettingsRoute({ unsafe = false }, run) {
  return async ({ req, res, dependencies, requestId, bodyLimit, logger }) => {
    const cookies = managedCookies(req);
    if (!cookies.session) throw anonymous();
    const identity = dependencies?.identity,
      service = dependencies?.brandSettings;
    if (
      typeof identity?.authenticate !== "function" ||
      typeof service?.settings !== "function" ||
      typeof service?.save !== "function" ||
      typeof dependencies?.admin?.gate !== "function" ||
      (unsafe &&
        (typeof identity?.authenticateUnsafe !== "function" ||
          !Number.isSafeInteger(bodyLimit)))
    )
      throw unavailable();
    let unread = unsafe;
    try {
      const actor = unsafe
        ? await identity.authenticateUnsafe({
            origin: singleHeader(req, "origin"),
            sessionToken: cookies.session,
            csrfToken: singleHeader(req, "x-csrf-token"),
          })
        : await identity.authenticate({ sessionToken: cookies.session });
      // As every administration route: a non-administrator gets 404 before
      // any header, query or body is examined.
      await dependencies.admin.gate({ actor });
      parseQuery(req.url, {});
      let input, ifMatch;
      if (unsafe) {
        optionalKey(req, "forbidden");
        ifMatch = singleHeader(req, "if-match");
        if (ifMatch === undefined)
          throw writeError({
            name: "StoreError",
            code: "precondition-required",
          });
        requireJsonContentType(req);
        unread = false;
        input = await readJsonBody(req, bodyLimit);
      }
      // Audit request IDs are server-generated, never the client's.
      const auditRequestId = unsafe ? randomUUID() : undefined;
      const { value, etag } = await run({
        actor,
        input,
        ifMatch,
        requestId: auditRequestId,
        service,
      });
      if (unsafe && logger)
        logSafely(logger, {
          event: "command-audited",
          requestId,
          auditRequestId,
        });
      res.setHeader("ETag", etag);
      json(req, res, 200, value);
    } catch (error) {
      if (unread) {
        req.on("error", () => {});
        req.resume();
      }
      const mapped = adminError(error);
      // As everywhere: clear cookies only after a definitive 401.
      if (publicError(mapped).status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      throw mapped;
    }
  };
}

const getBrandSettings = brandSettingsRoute({}, ({ actor, service }) =>
  service.settings({ actor }),
);

const updateBrandSettings = brandSettingsRoute(
  { unsafe: true },
  ({ actor, input, ifMatch, requestId, service }) =>
    service.save({ actor, ifMatch, input, requestId }),
);

export const brandSettingsRoutes = defineRoutes([
  {
    name: "admin-brand-settings-get",
    method: "GET",
    path: "/api/v1/admin/brand-settings",
    handler: getBrandSettings,
  },
  {
    name: "admin-brand-settings-update",
    method: "PUT",
    path: "/api/v1/admin/brand-settings",
    maxBodyBytes: BRAND_SETTINGS_BODY_BYTES,
    handler: updateBrandSettings,
  },
]);
