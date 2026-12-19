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
import {
  UUID,
  invalid,
  paginate,
  parseQuery,
  protectedRead,
  queryValue,
  writeError,
} from "./domain.mjs";

/**
 * DG-143 owner inbox routes (server/managed/notification-services.mjs):
 *
 * - `GET /api/v1/me/inbox?cursor=&limit=` → 200 InboxPage, newest first,
 *   sealed cursor pages bound to the caller and the policy epoch
 * - `GET /api/v1/me/inbox/unread` → 200 InboxUnread
 * - `POST /api/v1/me/inbox/{entryId}/read` → 204; another person's entry and
 *   an unknown id are the same 404 `not-found`
 * - `POST /api/v1/me/inbox/read-all` → 204
 *
 * Browser session only, as every /api/v1/me route (the person's own inbox
 * reaches hosted MCP through `mcpInboxAdapter` below, DG-335, never through
 * these routes): the session cookie (401),
 * the inbox adapter (503), for the POST routes exact Origin plus the
 * session-bound `X-CSRF-Token` (403 `csrf-invalid`), identity recheck
 * (401/503), canonical UUID path parameter and the query (400),
 * `Idempotency-Key` and `If-Match` refused (400). The POST routes declare no
 * `maxBodyBytes`, so the server refuses any request body before they run.
 * The services recheck the session in their own transaction and refuse the
 * marks during read-only directory-outage grace (503 `session-read-only`).
 * Marking writes no audit row.
 *
 * DG-210 notification choices, same order (a JSON body of at most
 * `JSON_BODY_BYTES` for PUT, after the query and headers, 400/413):
 *
 * - `GET /api/v1/documents/{documentId}/watch` → 200 DocumentWatch
 * - `PUT /api/v1/documents/{documentId}/watch` `{ state }` → 200
 *   DocumentWatch; a document the caller may not comment on (not read) is
 *   404 `not-found`
 * - `GET /api/v1/me/notification-settings` → 200 NotificationSettings
 * - `PUT /api/v1/me/notification-settings` `{ offEvents, email? }` → 200
 *   NotificationSettings (DG-150: `email` is `off`, `each` or `daily`;
 *   absent keeps the choice)
 *
 * No audit row: these are the person's own preferences.
 */
const ADAPTER_METHODS = Object.freeze([
  "list",
  "unread",
  "markRead",
  "markAllRead",
  "watch",
  "setWatch",
  "settings",
  "setSettings",
]);
export const JSON_BODY_BYTES = 1024;

/**
 * - `inbox`: `createInbox(serviceConfig)`.
 * - `pagination`: the public cursor pagination (the read adapter's keyring).
 * - `tenantId`: the configured tenant, bound into every cursor.
 */
export function inboxAdapter({ inbox, pagination, tenantId } = {}) {
  if (
    ADAPTER_METHODS.some((name) => typeof inbox?.[name] !== "function") ||
    typeof pagination?.begin !== "function" ||
    typeof pagination?.page !== "function" ||
    typeof tenantId !== "string" ||
    !tenantId
  )
    throw new Error("Inbox routes require the inbox services.");
  return Object.freeze({
    tenantId,
    pagination,
    list: ({ actor, position, limit }) =>
      inbox.list({ actor, position, limit }),
    unread: ({ actor }) => inbox.unread({ actor }),
    markRead: ({ actor, entryId }) => inbox.markRead({ actor, entryId }),
    markAllRead: ({ actor }) => inbox.markAllRead({ actor }),
    watch: ({ actor, documentId }) => inbox.watch({ actor, documentId }),
    setWatch: ({ actor, documentId, state }) =>
      inbox.setWatch({ actor, documentId, state }),
    settings: ({ actor }) => inbox.settings({ actor }),
    setSettings: ({ actor, offEvents, email }) =>
      inbox.setSettings({ actor, offEvents, ...emailChoice(email) }),
  });
}

/** The inbox service methods the hosted MCP `inbox` facade reaches. */
export const MCP_INBOX_METHODS = Object.freeze([
  "list",
  "unread",
  "markRead",
  "markAllRead",
]);

/**
 * DG-335 E2a: the DG-210 notification choices the `inbox` facade's watch and
 * settings verbs reach. Optional on the MCP inbox adapter: services without
 * them leave those verbs answering service-unavailable, as the routes answer
 * 503 without the inbox adapter.
 */
export const MCP_NOTIFICATION_METHODS = Object.freeze([
  "watch",
  "setWatch",
  "settings",
  "setSettings",
]);

/**
 * DG-335: the hosted MCP inbox adapter, over the same inbox services as
 * `inboxAdapter`, for the `inbox` facade only (composition passes it to
 * mcpAdapter, never to a route). It is the one caller that sets `apiKey:
 * true`, which admits a personal API key acting as its own person: every
 * method still reads and marks only the caller's own entries (`recipient_id`
 * is the actor), and another person's entry is the route's `not-found`. The
 * HTTP adapter above never forwards `apiKey`, so the /api/v1/me routes stay
 * browser-session only. Same arguments as `inboxAdapter`. With the DG-210
 * choice methods (MCP_NOTIFICATION_METHODS) it also carries `watch`,
 * `setWatch`, `settings` and `setSettings`, each the caller's own choice
 * (`subject_id` is the actor), the document read as reading its comments.
 *
 * DG-488: with `home` (`{ needs, since }`, the Home services homeAdapter
 * takes) it also carries `needs` and `since`, the same service calls as GET
 * /api/v1/me/needs and GET /api/v1/me/since with `apiKey: true`. It never
 * carries `markSeen`: the MCP read never moves the Home mark (only POST
 * /api/v1/me/home/seen from Home in the browser does). Without `home`, or
 * with a home lacking either read, the `inbox` verbs `needs` and `since`
 * answer service-unavailable.
 *
 * DG-493: with `pins` (the Home pins service, home-pins-services.mjs) it also
 * carries `pins` and `setPins`, the same service calls as GET and PUT
 * /api/v1/me/pins with `apiKey: true`; each reads or replaces only the
 * caller's own list. Without `pins` the `inbox` verbs `pins` and `set-pins`
 * answer service-unavailable.
 * DG-491: with `setup` (the Home setup services, home-setup-services.mjs) it
 * also carries `setup`, the same service call as GET /api/v1/me/setup with
 * `apiKey: true`. It never carries `hide`: POST /api/v1/me/setup/hide stays
 * browser-session only. Without `setup` the `inbox` verb `setup` answers
 * service-unavailable.
 */
export function mcpInboxAdapter({
  inbox,
  pagination,
  tenantId,
  home,
  pins,
  setup,
} = {}) {
  if (
    MCP_INBOX_METHODS.some((name) => typeof inbox?.[name] !== "function") ||
    typeof pagination?.begin !== "function" ||
    typeof pagination?.page !== "function" ||
    typeof tenantId !== "string" ||
    !tenantId
  )
    throw new Error("The MCP inbox requires the inbox services.");
  return Object.freeze({
    tenantId,
    pagination,
    list: ({ actor, position, limit }) =>
      inbox.list({ actor, position, limit, apiKey: true }),
    unread: ({ actor }) => inbox.unread({ actor, apiKey: true }),
    markRead: ({ actor, entryId }) =>
      inbox.markRead({ actor, entryId, apiKey: true }),
    markAllRead: ({ actor }) => inbox.markAllRead({ actor, apiKey: true }),
    // DG-335 E2a: the person's own notification choices, same admission.
    ...(MCP_NOTIFICATION_METHODS.every(
      (name) => typeof inbox[name] === "function",
    )
      ? {
          watch: ({ actor, documentId }) =>
            inbox.watch({ actor, documentId, apiKey: true }),
          setWatch: ({ actor, documentId, state }) =>
            inbox.setWatch({ actor, documentId, state, apiKey: true }),
          settings: ({ actor }) => inbox.settings({ actor, apiKey: true }),
          setSettings: ({ actor, offEvents, email }) =>
            inbox.setSettings({
              actor,
              offEvents,
              ...emailChoice(email),
              apiKey: true,
            }),
        }
      : {}),
    // DG-488: the Home reads, same admission; never the mark.
    ...(typeof home?.needs?.needs === "function" &&
    typeof home?.since?.since === "function"
      ? {
          needs: ({ actor }) => home.needs.needs({ actor, apiKey: true }),
          since: ({ actor, limit }) =>
            home.since.since({ actor, limit, apiKey: true }),
        }
      : {}),
    // DG-493: the person's own pins on Home, same admission.
    ...(typeof pins?.pins === "function" && typeof pins?.setPins === "function"
      ? {
          pins: ({ actor }) => pins.pins({ actor, apiKey: true }),
          setPins: ({ actor, items }) =>
            pins.setPins({ actor, items, apiKey: true }),
        }
      : {}),
    // DG-491: the Home setup facts, same admission; never the hide.
    ...(typeof setup?.setup === "function"
      ? { setup: ({ actor }) => setup.setup({ actor, apiKey: true }) }
      : {}),
  });
}

const usable = (inbox) =>
  inbox && ADAPTER_METHODS.every((name) => typeof inbox[name] === "function");

/** Presents `dependencies.inbox` as the read service. */
function withInbox(handler) {
  return (context) => {
    const inbox = context.dependencies?.inbox;
    return handler({
      ...context,
      dependencies: {
        ...context.dependencies,
        reads: usable(inbox) ? inbox : undefined,
      },
    });
  };
}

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

/** GET /api/v1/me/inbox (listInbox) → InboxPage. */
const listInbox = withInbox(
  protectedRead(
    { query: { cursor: queryValue.cursor, limit: queryValue.limit } },
    async ({ actor, query, reads }) => ({
      body: await paginate({
        actor,
        reads,
        purpose: "me.inbox",
        filters: {},
        query,
        list: ({ position, limit }) => reads.list({ actor, position, limit }),
      }),
    }),
  ),
);

/** GET /api/v1/me/inbox/unread (getInboxUnread) → InboxUnread; no query. */
const getInboxUnread = withInbox(
  protectedRead({}, async ({ actor, reads }) => ({
    body: await reads.unread({ actor }),
  })),
);

/**
 * The body-less POST of a mark, in the order of the module comment; `run`
 * receives the authenticated actor and the path parameters.
 */
function mark(run) {
  return async ({ req, res, params = {}, dependencies }) => {
    const cookies = managedCookies(req);
    if (!cookies.session) throw anonymous();
    const identity = dependencies?.identity,
      inbox = dependencies?.inbox;
    if (
      typeof identity?.authenticate !== "function" ||
      typeof identity?.authenticateUnsafe !== "function" ||
      !usable(inbox)
    )
      throw unavailable();
    try {
      const actor = await identity.authenticateUnsafe({
        origin: singleHeader(req, "origin"),
        sessionToken: cookies.session,
        csrfToken: singleHeader(req, "x-csrf-token"),
      });
      for (const value of Object.values(params))
        if (!UUID.test(value)) throw invalid();
      parseQuery(req.url);
      if (singleHeader(req, "idempotency-key") !== undefined) throw invalid();
      if (singleHeader(req, "if-match") !== undefined) throw invalid();
      await run({ actor, params, inbox });
      res.writeHead(204);
      res.end();
    } catch (error) {
      const mapped = writeError(error);
      // As everywhere: clear cookies only after a definitive 401.
      if (publicError(mapped).status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      throw mapped;
    }
  };
}

/** POST /api/v1/me/inbox/{entryId}/read (markInboxEntryRead) → 204. */
const markInboxEntryRead = mark(({ actor, params, inbox }) =>
  inbox.markRead({ actor, entryId: params.entryId }),
);
/** POST /api/v1/me/inbox/read-all (markAllInboxRead) → 204. */
const markAllInboxRead = mark(({ actor, inbox }) =>
  inbox.markAllRead({ actor }),
);

/**
 * A DG-210 choice route: GET reads, PUT writes a JSON object body. `run({
 * actor, params, body, inbox })` returns the 200 body.
 */
function choice({ unsafe }, run) {
  return async ({ req, res, params = {}, dependencies, bodyLimit }) => {
    const cookies = managedCookies(req);
    if (!cookies.session) throw anonymous();
    const identity = dependencies?.identity,
      inbox = dependencies?.inbox;
    if (
      typeof identity?.authenticate !== "function" ||
      typeof identity?.authenticateUnsafe !== "function" ||
      !usable(inbox) ||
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
      for (const value of Object.values(params))
        if (!UUID.test(value)) throw invalid();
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
      result = await run({ actor, params, body, inbox });
    } catch (error) {
      const mapped = writeError(error);
      if (publicError(mapped).status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      throw mapped;
    }
    json(req, res, 200, result);
  };
}

/** Exactly the one named key in `body`. */
/** DG-150: the email choice travels only when given; absent keeps it. */
function emailChoice(email) {
  return email === undefined ? {} : { email };
}

function only(body, key) {
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== key) throw invalid();
  return body[key];
}

/**
 * DG-488 Home reads (home-needs-services.mjs, home-since-services.mjs;
 * contract "What needs you (DG-488)" and "Changed since your last visit
 * (DG-488)"), same transport rules as the inbox routes above:
 *
 * - `GET /api/v1/me/needs` → 200 `{ items, total }`; no query
 * - `GET /api/v1/me/since?limit=` → 200 `{ items, since, total }`; `limit`
 *   1 to 20, default 5
 * - `POST /api/v1/me/home/seen` → 204; moves the caller's mark to now
 *
 * Browser session only: the adapter never forwards `apiKey`, so a personal
 * API key reaches these reads only through `mcpInboxAdapter`'s `home`
 * (the `inbox` verbs `needs` and `since`), which never moves the mark.
 */
export function homeAdapter({ needs, since } = {}) {
  if (
    typeof needs?.needs !== "function" ||
    typeof since?.since !== "function" ||
    typeof since?.markSeen !== "function"
  )
    throw new Error("Home routes require the needs and since services.");
  return Object.freeze({
    needs: ({ actor }) => needs.needs({ actor }),
    since: ({ actor, limit }) => since.since({ actor, limit }),
    markSeen: ({ actor }) => since.markSeen({ actor }),
    claimGuideVisit: ({ actor }) => since.claimGuideVisit({ actor }),
  });
}

const usableHome = (home) =>
  ["needs", "since", "markSeen"].every(
    (name) => typeof home?.[name] === "function",
  );

/** Presents `dependencies.home` as the read service. */
function withHome(handler) {
  return (context) => {
    const home = context.dependencies?.home;
    return handler({
      ...context,
      dependencies: {
        ...context.dependencies,
        reads: usableHome(home) ? home : undefined,
      },
    });
  };
}

const SINCE_LIMIT = /^(?:[1-9]|1[0-9]|20)$/;

/** GET /api/v1/me/needs (listNeeds) → `{ items, total }`; no query. */
const listNeeds = withHome(
  protectedRead({}, async ({ actor, reads }) => ({
    body: await reads.needs({ actor }),
  })),
);

/** GET /api/v1/me/since (listSince) → `{ items, since, total }`. */
const listSince = withHome(
  protectedRead(
    {
      query: {
        limit: (value) => {
          if (!SINCE_LIMIT.test(value)) throw invalid();
          return Number(value);
        },
      },
    },
    async ({ actor, query, reads }) => ({
      body: await reads.since({ actor, limit: query.limit ?? 5 }),
    }),
  ),
);

/** POST /api/v1/me/home/seen (markHomeSeen) → 204; the inbox mark rules. */
async function homeWrite({ req, res, dependencies }, operation) {
  const cookies = managedCookies(req);
  if (!cookies.session) throw anonymous();
  const identity = dependencies?.identity,
    home = dependencies?.home;
  if (
    typeof identity?.authenticate !== "function" ||
    typeof identity?.authenticateUnsafe !== "function" ||
    !usableHome(home) ||
    typeof home[operation] !== "function"
  )
    throw unavailable();
  try {
    const actor = await identity.authenticateUnsafe({
      origin: singleHeader(req, "origin"),
      sessionToken: cookies.session,
      csrfToken: singleHeader(req, "x-csrf-token"),
    });
    parseQuery(req.url);
    if (singleHeader(req, "idempotency-key") !== undefined) throw invalid();
    if (singleHeader(req, "if-match") !== undefined) throw invalid();
    const result = await home[operation]({ actor });
    if (operation === "claimGuideVisit") {
      json(req, res, 200, result);
    } else {
      res.writeHead(204);
      res.end();
    }
  } catch (error) {
    const mapped = writeError(error);
    if (publicError(mapped).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw mapped;
  }
}

const WATCH = "/api/v1/documents/{documentId}/watch",
  SETTINGS = "/api/v1/me/notification-settings";

export const inboxRoutes = defineRoutes([
  {
    name: "me-inbox-list",
    method: "GET",
    path: "/api/v1/me/inbox",
    handler: listInbox,
  },
  {
    name: "me-inbox-unread",
    method: "GET",
    path: "/api/v1/me/inbox/unread",
    handler: getInboxUnread,
  },
  {
    name: "me-inbox-read-all",
    method: "POST",
    path: "/api/v1/me/inbox/read-all",
    handler: markAllInboxRead,
  },
  {
    name: "me-inbox-entry-read",
    method: "POST",
    path: "/api/v1/me/inbox/{entryId}/read",
    handler: markInboxEntryRead,
  },
  {
    name: "me-needs",
    method: "GET",
    path: "/api/v1/me/needs",
    handler: listNeeds,
  },
  {
    name: "me-since",
    method: "GET",
    path: "/api/v1/me/since",
    handler: listSince,
  },
  {
    name: "me-home-seen",
    method: "POST",
    path: "/api/v1/me/home/seen",
    handler: (context) => homeWrite(context, "markSeen"),
  },
  {
    name: "me-how-to-build-visit",
    method: "POST",
    path: "/api/v1/me/how-to-build/visit",
    handler: (context) => homeWrite(context, "claimGuideVisit"),
  },
  {
    name: "document-watch-read",
    method: "GET",
    path: WATCH,
    handler: choice({}, ({ actor, params, inbox }) =>
      inbox.watch({ actor, documentId: params.documentId }),
    ),
  },
  {
    name: "document-watch-set",
    method: "PUT",
    path: WATCH,
    maxBodyBytes: JSON_BODY_BYTES,
    handler: choice({ unsafe: true }, ({ actor, params, body, inbox }) => {
      const state = only(body, "state");
      if (typeof state !== "string") throw invalid();
      return inbox.setWatch({ actor, documentId: params.documentId, state });
    }),
  },
  {
    name: "me-notification-settings-read",
    method: "GET",
    path: SETTINGS,
    handler: choice({}, ({ actor, inbox }) => inbox.settings({ actor })),
  },
  {
    name: "me-notification-settings-set",
    method: "PUT",
    path: SETTINGS,
    maxBodyBytes: JSON_BODY_BYTES,
    handler: choice({ unsafe: true }, ({ actor, body, inbox }) => {
      // DG-150: `offEvents`, and the email choice when it is given.
      const keys = Object.keys(body);
      if (
        !keys.includes("offEvents") ||
        keys.some((key) => key !== "offEvents" && key !== "email")
      )
        throw invalid();
      const { offEvents, email } = body;
      if (!Array.isArray(offEvents)) throw invalid();
      if (email !== undefined && typeof email !== "string") throw invalid();
      return inbox.setSettings({ actor, offEvents, ...emailChoice(email) });
    }),
  },
]);
