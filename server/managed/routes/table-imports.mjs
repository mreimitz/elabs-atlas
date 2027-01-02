import { json } from "../http.mjs";
import { IMPORT_PART_BYTES } from "../table-import-limits.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";
import {
  UUID,
  idempotencyError,
  invalid,
  optionalKey,
  parseQuery,
  writeError,
} from "./domain.mjs";
import { readBodyBytes } from "./multipart.mjs";
import { defineRoutes } from "./table.mjs";
import { DetailedError } from "./table-rows.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
} from "./transport.mjs";

/**
 * DG-592: an Excel (`.xlsx`, `.xlsm`) or CSV file sent in parts, the plan Atlas works out from
 * it and the workbook made from both, over `dependencies.tableImports`
 * (table-import-services.mjs, which decides every right again at every step).
 *
 * - `POST /api/v1/folders/{folderId}/table-imports`: `{ fileName, bytes }` and a required
 *   `Idempotency-Key`. 201 with the import, 200 with `replayed: true` for the same key again.
 *   Another type is 415 and a larger file 413, before any part of it is sent.
 * - `PUT .../table-imports/{importId}/parts/{number}`: the bytes of one part
 *   (`application/octet-stream`), numbered from 1, each `partBytes` long and the last one
 *   shorter. Whether the part may come is decided before its bytes are read.
 * - `POST .../table-imports/{importId}/finish`: no body. 202 while the plan is worked out.
 * - `POST .../table-imports/{importId}/commit`: the person's choices (`{ name, leftOut?,
 *   suggestions?, dates?, savedValues? }`) and a required `Idempotency-Key`. 202 while the
 *   workbook is made, 200 once the same request is answered after its end. Choices that do not
 *   go with the plan are 422 with the reason.
 * - `GET .../table-imports/{importId}`: state, progress, once `ready` the plan, and once
 *   `done` the result with the workbook's id.
 * - `DELETE .../table-imports/{importId}`: stops it; import, file, plan and the rows written so
 *   far are gone. 204.
 *
 * Browser session only: every change needs the exact Origin and the session's `X-CSRF-Token`.
 * An expired import, a stopped one and another person's are the same 404. The file's name and
 * content are in no log line and in no error.
 */
const METHODS = Object.freeze([
  "start",
  "expectPart",
  "part",
  "finish",
  "commit",
  "read",
  "stop",
]);
const PART_TYPE = /^application\/octet-stream$/i;
const NUMBER = /^[1-9]\d{0,5}$/;
/** The choices of a file with many tables: keys of tables and columns, never values. */
export const COMMIT_BYTES = 256 * 1024;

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

/** The failure mapping of these routes (see the module comment). */
export function tableImportError(error) {
  if (error?.name === "StoreError") {
    if (error.code === "invalid-upload") {
      const { status, code, message, details } = error.upload;
      return details
        ? new DetailedError(status, code, message, details)
        : new TransportError(status, code, message);
    }
    if (error.code === "forbidden")
      return new TransportError(
        403,
        "forbidden",
        "You cannot create documents in this folder.",
      );
  }
  return idempotencyError(error) ?? writeError(error);
}

/** The rest of a body nobody reads, so the refusal still reaches the client. */
function drain(req) {
  req.on("error", () => {});
  req.resume();
}

/** One route: the person's session, the path's ids, an empty query; `run` answers the value. */
function handler({ status = 200, key = false, get = false }, run) {
  return async ({
    req,
    res,
    params = {},
    dependencies,
    requestId,
    bodyLimit,
  }) => {
    const cookies = managedCookies(req);
    if (!cookies.session) throw anonymous();
    const { identity, tableImports: imports } = dependencies ?? {};
    if (
      typeof identity?.authenticate !== "function" ||
      typeof identity?.authenticateUnsafe !== "function" ||
      METHODS.some((name) => typeof imports?.[name] !== "function")
    )
      throw unavailable();
    try {
      const actor = get
        ? await identity.authenticate({ sessionToken: cookies.session })
        : await identity.authenticateUnsafe({
            origin: singleHeader(req, "origin"),
            sessionToken: cookies.session,
            csrfToken: singleHeader(req, "x-csrf-token"),
          });
      const { folderId, importId, number } = params;
      for (const id of [folderId, importId])
        if (id !== undefined && !UUID.test(id)) throw invalid();
      if (number !== undefined && !NUMBER.test(number)) throw invalid();
      parseQuery(req.url);
      if (singleHeader(req, "if-match") !== undefined) throw invalid();
      const idempotencyKey = optionalKey(req, key ? "required" : undefined);
      const answer = await run({
        req,
        imports,
        bodyLimit,
        requestId,
        input: {
          actor,
          folderId: folderId.toLowerCase(),
          ...(importId === undefined
            ? {}
            : { importId: importId.toLowerCase() }),
          ...(number === undefined ? {} : { number: Number(number) }),
          ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
        },
      });
      res.setHeader("Cache-Control", "no-store");
      if (status === 204) {
        res.statusCode = 204;
        res.end();
        return;
      }
      json(req, res, answer.status ?? status, answer.value);
    } catch (error) {
      const mapped =
        error instanceof TransportError ? error : tableImportError(error);
      // Clear only after a definitive denial of the cookie.
      if (publicError(mapped).status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      if (!(mapped instanceof DetailedError)) throw mapped;
      const { retryAfterSeconds, ...details } = mapped.details;
      if (retryAfterSeconds)
        res.setHeader("Retry-After", String(retryAfterSeconds));
      res.setHeader("Cache-Control", "no-store");
      json(req, res, mapped.status, {
        error: mapped.message,
        code: mapped.code,
        requestId,
        ...details,
      });
    }
  };
}

const start = handler(
  { key: true },
  async ({ req, imports, bodyLimit, input }) => {
    requireJsonContentType(req);
    const body = await readJsonBody(req, bodyLimit);
    if (Object.keys(body).some((name) => !["fileName", "bytes"].includes(name)))
      throw invalid();
    const value = await imports.start({
      ...input,
      fileName: body.fileName,
      bytes: body.bytes,
    });
    return { status: value.replayed ? 200 : 201, value };
  },
);

const part = handler({}, async ({ req, imports, input }) => {
  let expected;
  try {
    if (!PART_TYPE.test(singleHeader(req, "content-type") ?? ""))
      throw new TransportError(
        415,
        "unsupported-media-type",
        "Send a part of the file as application/octet-stream.",
      );
    expected = await imports.expectPart(input);
  } catch (error) {
    drain(req);
    throw error;
  }
  const bytes = await readBodyBytes(req, expected.bytes);
  return { value: await imports.part({ ...input, bytes }) };
});

const finish = handler({}, async ({ imports, input }) => {
  const value = await imports.finish(input);
  return { status: value.state === "planning" ? 202 : 200, value };
});

const commit = handler(
  { key: true },
  async ({ req, imports, bodyLimit, requestId, input }) => {
    requireJsonContentType(req);
    const choices = await readJsonBody(req, bodyLimit);
    const value = await imports.commit({ ...input, choices, requestId });
    return { status: value.state === "committing" ? 202 : 200, value };
  },
);

const IMPORTS = "/api/v1/folders/{folderId}/table-imports";

/** DG-592 fragment; mounted through `routes/index.mjs`. */
export const tableImportRoutes = defineRoutes([
  {
    name: "table-import-start",
    method: "POST",
    path: IMPORTS,
    maxBodyBytes: 4096,
    handler: start,
  },
  {
    name: "table-import-part",
    method: "PUT",
    path: `${IMPORTS}/{importId}/parts/{number}`,
    maxBodyBytes: IMPORT_PART_BYTES,
    handler: part,
  },
  {
    name: "table-import-finish",
    method: "POST",
    path: `${IMPORTS}/{importId}/finish`,
    handler: finish,
  },
  {
    name: "table-import-commit",
    method: "POST",
    path: `${IMPORTS}/{importId}/commit`,
    maxBodyBytes: COMMIT_BYTES,
    handler: commit,
  },
  {
    name: "table-import-read",
    method: "GET",
    path: `${IMPORTS}/{importId}`,
    handler: handler({ get: true }, async ({ imports, input }) => ({
      value: await imports.read(input),
    })),
  },
  {
    name: "table-import-stop",
    method: "DELETE",
    path: `${IMPORTS}/{importId}`,
    handler: handler({ status: 204 }, async ({ imports, input }) => ({
      value: await imports.stop(input),
    })),
  },
]);
