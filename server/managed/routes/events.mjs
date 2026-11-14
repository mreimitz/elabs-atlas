import { defineRoutes } from "./table.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import { domainError, parseQuery } from "./domain.mjs";

/**
 * DG-338 change stream: `GET /api/v1/events` → 200 `text/event-stream`
 * (server/managed/event-stream.mjs). Each event is an `Event` of a
 * type in DELIVERED_EVENT_TYPES the caller may read at delivery time; its SSE `id` is an opaque
 * resume ID the browser sends back as `Last-Event-ID` when it reconnects.
 *
 * Browser session only. Checks in order, each before any byte of the stream:
 * the server setting (503 `events-disabled` while `ATLAS_EVENT_STREAM_ENABLED`
 * is off, before any credential is read), the session cookie (401), identity
 * recheck (401/503, a refused cookie is cleared), no query (400
 * `invalid-request`), a single `Last-Event-ID` (400), the stream bounds (429
 * `capacity-exceeded`), the resume ID (400 `invalid-cursor`: another session's,
 * expired, tampered or past the outbox head) and a session recheck in the
 * first database read. Once the stream is open, a failure ends it; the
 * browser reconnects and every check runs again.
 */
const disabled = () =>
  new TransportError(
    503,
    "events-disabled",
    "The change stream is not enabled on this server.",
  );
const anonymous = () =>
  new TransportError(
    401,
    "authentication-required",
    "Authentication is required.",
  );

async function subscribe({ req, res, requestId, dependencies }) {
  const hub = dependencies.events;
  if (typeof hub?.open !== "function") throw disabled();
  const cookies = managedCookies(req);
  if (!cookies.session) throw anonymous();
  const { identity } = dependencies;
  if (typeof identity?.authenticate !== "function")
    throw domainError(new Error("identity-unavailable"));
  const sessionToken = cookies.session;
  try {
    const actor = await identity.authenticate({ sessionToken });
    parseQuery(req.url);
    const lastEventId = singleHeader(req, "last-event-id");
    await hub.open({
      res,
      actor,
      lastEventId,
      requestId,
      reauthenticate: () => identity.authenticate({ sessionToken }),
    });
  } catch (error) {
    const mapped = domainError(error);
    // As protectedRead: clear only after a definitive denial of the cookie.
    if (!res.headersSent && publicError(mapped).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw mapped;
  }
}

export const eventRoutes = defineRoutes([
  {
    name: "events-subscribe",
    method: "GET",
    path: "/api/v1/events",
    handler: subscribe,
  },
]);
