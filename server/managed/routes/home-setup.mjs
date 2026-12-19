import { defineRoutes } from "./table.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import { invalid, parseQuery, protectedRead, writeError } from "./domain.mjs";

/**
 * DG-491 Home setup facts (home-setup-services.mjs; contract "Setup facts
 * (DG-491)"), the same transport rules as the DG-488 Home routes
 * (routes/inbox.mjs):
 *
 * - `GET /api/v1/me/setup` → 200 `{ signedIn, hasKey, ownsAsset, follows,
 *   hidden }`; no query
 * - `POST /api/v1/me/setup/hide` → 204; hides the caller's setup list, and a
 *   second call changes nothing
 *
 * Browser session only: the session cookie (401), the setup adapter (503);
 * for the POST exact Origin plus the session-bound `X-CSRF-Token` (403
 * `csrf-invalid`), no query, `Idempotency-Key` and `If-Match` refused (400)
 * and no `maxBodyBytes`, so the server refuses any request body before the
 * route runs. The adapter never forwards `apiKey`, so a personal API key
 * reaches the read only through the hosted MCP adapter.
 */
export function homeSetupAdapter({ setup } = {}) {
  if (typeof setup?.setup !== "function" || typeof setup?.hide !== "function")
    throw new Error("Home setup routes require the setup services.");
  return Object.freeze({
    setup: ({ actor }) => setup.setup({ actor }),
    hide: ({ actor }) => setup.hide({ actor }),
  });
}

const usable = (setup) =>
  typeof setup?.setup === "function" && typeof setup?.hide === "function";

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

/** GET /api/v1/me/setup (getMySetup) → the five facts; no query. */
const readSetup = protectedRead({}, async ({ actor, reads }) => ({
  body: await reads.setup({ actor }),
}));
function getMySetup(context) {
  const setup = context.dependencies?.homeSetup;
  return readSetup({
    ...context,
    dependencies: {
      ...context.dependencies,
      reads: usable(setup) ? setup : undefined,
    },
  });
}

/** POST /api/v1/me/setup/hide (hideMySetup) → 204. */
async function hideMySetup({ req, res, dependencies }) {
  const cookies = managedCookies(req);
  if (!cookies.session) throw anonymous();
  const identity = dependencies?.identity,
    setup = dependencies?.homeSetup;
  if (
    typeof identity?.authenticate !== "function" ||
    typeof identity?.authenticateUnsafe !== "function" ||
    !usable(setup)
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
    await setup.hide({ actor });
    res.writeHead(204);
    res.end();
  } catch (error) {
    const mapped = writeError(error);
    if (publicError(mapped).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw mapped;
  }
}

export const homeSetupRoutes = defineRoutes([
  {
    name: "me-setup",
    method: "GET",
    path: "/api/v1/me/setup",
    handler: getMySetup,
  },
  {
    name: "me-setup-hide",
    method: "POST",
    path: "/api/v1/me/setup/hide",
    handler: hideMySetup,
  },
]);
