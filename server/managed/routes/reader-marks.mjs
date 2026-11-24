import { defineRoutes } from "./table.mjs";
import { json } from "../http.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import { UUID, invalid, parseQuery, writeError } from "./domain.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";

/**
 * DG-143 step 4 reader change marks (server/managed/reader-marks-services.mjs):
 *
 * - `POST /api/v1/documents/{documentId}/visit` with exactly one of
 *   `{"publicationId": uuid}` or `{"revisionId": uuid}` → 200
 *   `DocumentVisit {first, changes}`: the parts of the live view that changed
 *   since this reader's last visit, then the reader's marks are replaced.
 *
 * Browser session only, as the inbox: the session cookie (401), the adapter
 * (503), exact Origin plus the session-bound `X-CSRF-Token` (403
 * `csrf-invalid`), identity recheck (401/503), canonical UUID path parameter
 * and an empty query (400), `Idempotency-Key` and `If-Match` refused (400),
 * `Content-Type: application/json` and a body of at most `maxBodyBytes`
 * (400/413). A personal API key, an unknown or unreadable document and a
 * publication of another document are the same 404 `not-found`. No audit
 * row: the marks are per-reader state.
 */
const ADAPTER_METHODS = Object.freeze(["visit"]);
/** The visit body limit (route and the MCP activity facade's visit). */
export const VISIT_BODY_BYTES = 4 * 1024;

/** - `marks`: `createReaderMarks(catalogConfig)`. */
export function readerMarksAdapter({ marks } = {}) {
  if (ADAPTER_METHODS.some((name) => typeof marks?.[name] !== "function"))
    throw new Error("Reader mark routes require the reader mark services.");
  return Object.freeze({
    visit: ({ actor, documentId, input }) =>
      marks.visit({ actor, documentId, input }),
  });
}

/**
 * DG-335 E2a: the hosted MCP reader mark adapter, over the same services as
 * `readerMarksAdapter`, for the `activity` facade's `visit` verb only
 * (composition passes it to mcpAdapter as `mcpReaderMarks`, never to a
 * route). It is the one caller that sets `apiKey: true`, which admits a
 * personal API key acting as its own person: the marks read and replaced are
 * that person's (`reader_id` is the actor), and the visit's view is recorded
 * on the mcp channel. The route adapter above never forwards `apiKey`, so the
 * visit route stays browser-session only.
 */
export function mcpReaderMarksAdapter({ marks } = {}) {
  if (ADAPTER_METHODS.some((name) => typeof marks?.[name] !== "function"))
    throw new Error("The MCP reader marks require the reader mark services.");
  return Object.freeze({
    visit: ({ actor, documentId, input }) =>
      marks.visit({ actor, documentId, input, apiKey: true }),
  });
}

const usable = (marks) =>
  marks && ADAPTER_METHODS.every((name) => typeof marks[name] === "function");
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

/** POST /api/v1/documents/{documentId}/visit (visitDocument) → DocumentVisit. */
async function visitDocument({
  req,
  res,
  params = {},
  dependencies,
  bodyLimit,
}) {
  const cookies = managedCookies(req);
  if (!cookies.session) throw anonymous();
  const identity = dependencies?.identity,
    marks = dependencies?.readerMarks;
  if (
    typeof identity?.authenticate !== "function" ||
    typeof identity?.authenticateUnsafe !== "function" ||
    !usable(marks) ||
    !Number.isSafeInteger(bodyLimit)
  )
    throw unavailable();
  try {
    const actor = await identity.authenticateUnsafe({
      origin: singleHeader(req, "origin"),
      sessionToken: cookies.session,
      csrfToken: singleHeader(req, "x-csrf-token"),
    });
    if (!UUID.test(params.documentId ?? "")) throw invalid();
    parseQuery(req.url);
    if (singleHeader(req, "idempotency-key") !== undefined) throw invalid();
    if (singleHeader(req, "if-match") !== undefined) throw invalid();
    requireJsonContentType(req);
    const input = await readJsonBody(req, bodyLimit);
    const body = await marks.visit({
      actor,
      documentId: params.documentId,
      input,
    });
    json(req, res, 200, body);
  } catch (error) {
    const mapped = writeError(error);
    // As everywhere: clear cookies only after a definitive 401.
    if (publicError(mapped).status === 401)
      res.setHeader("Set-Cookie", clearedSessionCookies());
    throw mapped;
  }
}

/** DG-143 step 4 fragment; mounted through `routes/index.mjs`. */
export const readerMarkRoutes = defineRoutes([
  {
    name: "documents-visit",
    method: "POST",
    path: "/api/v1/documents/{documentId}/visit",
    maxBodyBytes: VISIT_BODY_BYTES,
    handler: visitDocument,
  },
]);
