import { TransportError } from "./transport.mjs";

/**
 * Route fragments and the path-template matcher for managed `/api` routes.
 *
 * A fragment is a frozen array of `{name, method, path, handler}` built with
 * `defineRoutes`. Templates use literal lowercase segments and `{param}`
 * segments. Matching is exact and case-sensitive on the already decoded,
 * charset-checked request path; the raw request target must equal that path
 * byte for byte, so percent-encoded variants (including encoded slashes)
 * never reach a handler. `..`, empty and dot segments are refused earlier by
 * `requestPath` and again here. Two templates that could match the same path
 * for the same method are rejected when the table is compiled, so matching
 * order never decides which handler runs.
 */

const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
const LITERAL = /^[a-z0-9][a-z0-9-]{0,63}$/;
const PARAMETER = /^\{([a-z][A-Za-z0-9]{0,63})\}$/;
const NAME = /^[a-z][a-z0-9-]{0,63}$/;
// A path segment that requestPath already allowed, minus dot-led segments.
const SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,255}$/;

function compileTemplate(path) {
  if (typeof path !== "string" || !path.startsWith("/api/"))
    throw new Error(`Invalid managed route template: ${path}`);
  const names = new Set();
  const segments = path
    .slice(1)
    .split("/")
    .map((part) => {
      if (LITERAL.test(part)) return { literal: part };
      const match = PARAMETER.exec(part);
      if (!match || names.has(match[1]))
        throw new Error(`Invalid managed route template: ${path}`);
      names.add(match[1]);
      return { param: match[1] };
    });
  return Object.freeze(segments);
}

// Largest per-route JSON body a route may declare (8 MiB). Routes without
// `maxBodyBytes` accept no body at all.
export const MAX_ROUTE_BODY_BYTES = 8 * 1024 * 1024;
// DG-139 step 5: the one larger body, a multipart image upload that sets
// `upload: true` (a 16 MiB image plus at most 64 KiB of multipart framing).
export const MAX_UPLOAD_BODY_BYTES = 16 * 1024 * 1024 + 64 * 1024;

/**
 * Validates and freezes one route fragment (a module's route list). A route
 * that accepts a request body declares `maxBodyBytes` (a positive integer up
 * to MAX_ROUTE_BODY_BYTES); only POST/PUT/PATCH routes may declare one. The
 * one exception is a DELETE that sets `deleteBody: true` (DG-108: local mode's
 * `DELETE /api/catalog/entry` carries a JSON body); no other DELETE may.
 */
export function defineRoutes(routes) {
  if (!Array.isArray(routes)) throw new Error("Invalid managed route list.");
  return Object.freeze(
    routes.map((route) => {
      if (
        !route ||
        !NAME.test(route.name ?? "") ||
        !METHODS.has(route.method) ||
        typeof route.handler !== "function" ||
        (route.maxBodyBytes !== undefined &&
          ((!["POST", "PUT", "PATCH"].includes(route.method) &&
            !(route.method === "DELETE" && route.deleteBody === true)) ||
            !Number.isSafeInteger(route.maxBodyBytes) ||
            route.maxBodyBytes < 1 ||
            route.maxBodyBytes >
              (route.upload === true && route.method === "POST"
                ? MAX_UPLOAD_BODY_BYTES
                : MAX_ROUTE_BODY_BYTES)))
      )
        throw new Error(`Invalid managed route: ${route?.name}`);
      return Object.freeze({
        name: route.name,
        method: route.method,
        path: route.path,
        handler: route.handler,
        maxBodyBytes: route.maxBodyBytes,
        segments: compileTemplate(route.path),
      });
    }),
  );
}

const overlaps = (a, b) =>
  a.method === b.method &&
  a.segments.length === b.segments.length &&
  a.segments.every(
    (segment, index) =>
      segment.param !== undefined ||
      b.segments[index].param !== undefined ||
      segment.literal === b.segments[index].literal,
  );

const refusal = () =>
  new TransportError(
    401,
    "authentication-required",
    "Authentication is required.",
  );

function rawPath(target) {
  if (typeof target !== "string") return null;
  const index = target.indexOf("?");
  return index < 0 ? target : target.slice(0, index);
}

/**
 * Compiles route fragments into `match(path, method)`. A match returns the
 * route name, its declared `maxBodyBytes` (undefined: no body accepted) and a
 * handler bound to the frozen path parameters and that body limit. Parameters
 * are syntactically bounded segments only; handlers validate their format
 * (all current managed IDs are UUIDs) after authentication.
 */
export function compileRoutes(fragments) {
  const routes = fragments.flat();
  const names = new Set();
  for (const [index, route] of routes.entries()) {
    if (!Object.isFrozen(route) || !route.segments)
      throw new Error("Managed routes must come from defineRoutes.");
    if (names.has(`${route.method} ${route.name}`))
      throw new Error(`Duplicate managed route name: ${route.name}`);
    names.add(`${route.method} ${route.name}`);
    for (const other of routes.slice(index + 1))
      if (overlaps(route, other))
        throw new Error(
          `Ambiguous managed routes: ${route.method} ${route.path} / ${other.path}`,
        );
  }
  return function match(path, method) {
    if (typeof path !== "string" || !path.startsWith("/api/")) return undefined;
    const parts = path.slice(1).split("/");
    for (const route of routes) {
      if (route.method !== method || route.segments.length !== parts.length)
        continue;
      const params = {};
      const matched = route.segments.every((segment, index) => {
        const part = parts[index];
        if (segment.literal !== undefined) return segment.literal === part;
        if (!SEGMENT.test(part)) return false;
        params[segment.param] = part;
        return true;
      });
      if (!matched) continue;
      const frozen = Object.freeze(params);
      return Object.freeze({
        name: route.name,
        maxBodyBytes: route.maxBodyBytes,
        handler: (context) => {
          // Encoded or otherwise non-canonical targets are not this route.
          if (rawPath(context.req?.url) !== path) throw refusal();
          return route.handler({
            ...context,
            params: frozen,
            bodyLimit: route.maxBodyBytes,
          });
        },
      });
    }
    return undefined;
  };
}
