import { randomUUID } from "node:crypto";
import { defineRoutes } from "./table.mjs";
import { json, logSafely } from "../http.mjs";
import {
  TransportError,
  clearedSessionCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";
import {
  UUID,
  domainError,
  invalid,
  optionalKey,
  parseQuery,
  writeError,
} from "./domain.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";
import { StoreError } from "../store-errors.mjs";
import { TableRowsError } from "../table-rows.mjs";
import {
  DetailedError,
  deferredSession,
  rowsActor,
  tableRowsError,
} from "./table-rows.mjs";

/**
 * DG-590: answering a form (RS-45 contract, section 6.2), over
 * server/managed/form-services.mjs.
 *
 * - `GET /api/v1/forms/{formId}/fill`: the published questions, whether the
 *   form takes answers, and the caller's own answers.
 * - `POST /api/v1/forms/{formId}/answers`: `{answers: {[question id]: value}}`
 *   with a required `Idempotency-Key`; 201 `{sent: true}`, and nothing that
 *   names the row.
 * - `PUT /api/v1/forms/{formId}/answers/{answerId}`: the whole own answer
 *   again; `{saved: true}`.
 * - `GET /api/v1/forms/{formId}/totals`: `{totals}`, null without a reason.
 *
 * Credentials as the rows API takes them (routes/table-rows.mjs).
 *
 * Failures, none of which names the table or a column: a form one may not
 * answer, an unknown one, one never published and an answer that is not one's
 * own are all 404 `not-found`; 409 `form-closed` and `already-answered`; an
 * answer that does not fit 400 `invalid-answer` with `reason` and, where it is
 * about one question, `question`; 429 `capacity-exceeded`.
 */
const ADAPTER_METHODS = Object.freeze(["fill", "send", "change", "totals"]);
/** A row's 32 KiB and its quoting, with room for an operator's larger row. */
export const ANSWERS_BODY_BYTES = 256 * 1024;

/** - `forms`: `createFormServices(serviceConfig)`. */
export function formsAdapter({ forms } = {}) {
  if (ADAPTER_METHODS.some((name) => typeof forms?.[name] !== "function"))
    throw new Error("Form routes require the form services.");
  return Object.freeze(
    Object.fromEntries(
      ADAPTER_METHODS.map((name) => [name, (input) => forms[name](input)]),
    ),
  );
}

const unavailable = () =>
  new TransportError(
    503,
    "service-unavailable",
    "Managed services are unavailable.",
  );

const WORDS = Object.freeze({
  required: "Please answer the questions that need an answer.",
  "does-not-fit": "This answer does not fit its question.",
  "not-a-name": "Please pick a name from the list.",
  "too-many": "This question takes fewer names.",
  "too-long": "This answer is too long.",
  "not-asked":
    "The form has changed since you opened it. Open it again to answer.",
});

/** The failure mapping (see the module comment). */
export function formsError(error) {
  if (!(error instanceof TableRowsError)) return writeError(error);
  switch (error.code) {
    case "form-closed":
      return new TransportError(
        409,
        "form-closed",
        "This form takes no answers now. Nothing was saved.",
      );
    case "already-answered":
      return new TransportError(
        409,
        "already-answered",
        "You have already answered this form. Nothing was saved.",
      );
    case "not-own-answer":
      return domainError(new StoreError("not-found"));
    case "capacity-exceeded":
      return new TransportError(
        429,
        "capacity-exceeded",
        "This form cannot take more answers now. Nothing was saved.",
      );
    case "invalid-input": {
      const { reason, question } = error.details ?? {};
      if (!Object.hasOwn(WORDS, reason ?? "")) return invalid();
      return new DetailedError(
        400,
        "invalid-answer",
        `${WORDS[reason]} Nothing was saved.`,
        { reason, ...(question === undefined ? {} : { question }) },
      );
    }
    case "idempotency-conflict":
    case "credential-revoked":
    case "policy-changed":
    case "transaction-retry-required":
      return tableRowsError(error);
    // Whatever else the row store says is about the table.
    default:
      return unavailable();
  }
}

const plain = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** The body of an answer: `{ answers }`, every value checked by the service. */
export function answersBody(body) {
  if (!plain(body)) throw invalid();
  for (const key of Object.keys(body)) if (key !== "answers") throw invalid();
  if (!plain(body.answers)) throw invalid();
  return { answers: body.answers };
}

/**
 * One form route (the history routes' handler shape, routes/table-history.mjs).
 * `run({ actor, params, body, key, forms })` answers `{ status, body }`.
 */
function formRoute({ unsafe = false, body = null, keyed = false }, run) {
  return async ({
    req,
    res,
    params = {},
    dependencies,
    bodyLimit,
    requestId,
    logger,
  }) => {
    const held = [];
    const release = () => {
      for (const done of held.splice(0)) {
        try {
          done();
        } catch {
          // A slot's release never fails a response.
        }
      }
    };
    res.once?.("close", release);
    try {
      const forms = dependencies?.forms;
      if (
        ADAPTER_METHODS.some((name) => typeof forms?.[name] !== "function") ||
        (body && !Number.isSafeInteger(bodyLimit))
      )
        throw unavailable();
      const fullCheck = () =>
        rowsActor({ req, res, dependencies, requestId, held, unsafe });
      const deferred = deferredSession({ req, dependencies, unsafe });
      let actor = deferred ? deferred.credential : await fullCheck();
      let result;
      try {
        let parsed = null;
        try {
          if (!UUID.test(params.formId ?? "")) throw invalid();
          if (params.answerId !== undefined && !UUID.test(params.answerId))
            throw invalid();
          parseQuery(req.url, {});
          const key = optionalKey(req, keyed ? "required" : "forbidden");
          if (singleHeader(req, "if-match") !== undefined) throw invalid();
          let input;
          if (body) {
            requireJsonContentType(req);
            input = body(await readJsonBody(req, bodyLimit));
          }
          parsed = { params, body: input, key };
          result = await run({ actor, ...parsed, forms });
        } catch (error) {
          // As the rows routes: a deferred session the service did not
          // accept takes the full check, which answers first.
          if (!deferred || deferred.outcome() === "authenticated") throw error;
          actor = await fullCheck();
          if (parsed === null || deferred.outcome() !== "full-check")
            throw error;
          result = await run({ actor, ...parsed, forms });
        }
        // Neither the form nor the answer: the line stands beside the request.
        if (unsafe && logger)
          logSafely(logger, {
            event: "command-audited",
            requestId,
            auditRequestId: randomUUID(),
          });
      } catch (error) {
        const mapped =
          error instanceof TransportError ? error : formsError(error);
        if (
          publicError(mapped).status === 401 &&
          actor.credential !== "api-key"
        )
          res.setHeader("Set-Cookie", clearedSessionCookies());
        if (mapped.status === 401 && actor.credential === "api-key")
          res.setHeader("WWW-Authenticate", 'Bearer realm="atlas"');
        throw mapped;
      }
      res.setHeader("Cache-Control", "no-store");
      json(req, res, result.status, result.body);
    } catch (error) {
      if (error instanceof DetailedError) {
        res.setHeader("Cache-Control", "no-store");
        json(req, res, error.status, {
          error: error.message,
          code: error.code,
          requestId,
          ...error.details,
        });
        return;
      }
      throw error;
    } finally {
      if (res.writableEnded) release();
    }
  };
}

/** DG-590 fragment; mounted through `routes/index.mjs`. */
export const formRoutes = defineRoutes([
  {
    name: "form-fill",
    method: "GET",
    path: "/api/v1/forms/{formId}/fill",
    handler: formRoute({}, async ({ actor, params, forms }) => ({
      status: 200,
      body: await forms.fill({ actor, formId: params.formId }),
    })),
  },
  {
    name: "form-answer-send",
    method: "POST",
    path: "/api/v1/forms/{formId}/answers",
    maxBodyBytes: ANSWERS_BODY_BYTES,
    handler: formRoute(
      { unsafe: true, body: answersBody, keyed: true },
      async ({ actor, params, body, key, forms }) => ({
        status: 201,
        body: await forms.send({
          actor,
          formId: params.formId,
          key,
          answers: body.answers,
        }),
      }),
    ),
  },
  {
    name: "form-answer-change",
    method: "PUT",
    path: "/api/v1/forms/{formId}/answers/{answerId}",
    maxBodyBytes: ANSWERS_BODY_BYTES,
    handler: formRoute(
      { unsafe: true, body: answersBody },
      async ({ actor, params, body, forms }) => ({
        status: 200,
        body: await forms.change({
          actor,
          formId: params.formId,
          answerId: params.answerId,
          answers: body.answers,
        }),
      }),
    ),
  },
  {
    name: "form-totals",
    method: "GET",
    path: "/api/v1/forms/{formId}/totals",
    handler: formRoute({}, async ({ actor, params, forms }) => ({
      status: 200,
      body: await forms.totals({ actor, formId: params.formId }),
    })),
  },
]);
