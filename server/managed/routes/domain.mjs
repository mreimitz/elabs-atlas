import { randomUUID } from "node:crypto";
import { json, logSafely } from "../http.mjs";
import {
  CursorError,
  PageLimitError,
  cursorContextFromActor,
} from "../cursors.mjs";
import { IdentityError } from "../identity-errors.mjs";
import {
  isChoiceRenameRefusal,
  REFUSAL_MESSAGES,
  refusalRule,
} from "../store-errors.mjs";
import { copyRefusalMessage } from "../approval-copy-refusals.mjs";
import { ownedByParentMessage, ownedChartMessage } from "../owned-charts.mjs";
import { proposalOpenMessage } from "../archived-drafts.mjs";
import {
  TransportError,
  clearedSessionCookies,
  managedCookies,
  answerConditionally,
  answerTag,
  publicError,
  singleHeader,
} from "./transport.mjs";
import { readJsonBody, requireJsonContentType } from "./body.mjs";
import {
  storyRefusalMessage,
  storyRefusalProblems,
} from "../story-save-problems.mjs";

/** Canonical lowercase UUID; alternate spellings never name a resource. */
export const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const anonymous = () =>
  new TransportError(
    401,
    "authentication-required",
    "Authentication is required.",
  );
const unavailable = (cause) =>
  new TransportError(
    503,
    "service-unavailable",
    "Managed services are unavailable.",
    cause === undefined ? undefined : { cause },
  );
export const invalid = () =>
  new TransportError(400, "invalid-request", "Invalid request.");
const notFound = () =>
  new TransportError(404, "not-found", "Resource was not found.");

/**
 * DG-204: a write refused because another person holds the document's live
 * draft lock. The holder's display name (sanitized by lock-services.mjs) is
 * the only detail; the save's own authorization already ran, so only a
 * writer ever sees it.
 */
function lockedError(holderName) {
  const who =
    typeof holderName === "string" && holderName.length
      ? holderName
      : "Someone else";
  return new TransportError(
    409,
    "locked",
    `${who} is editing this document. Ask them to hand it over, or try again once their lock expires.`,
  );
}

/**
 * Maps internal service failures to public transport errors. Unreadable and
 * missing resources are both 404 `not-found`; anything unrecognized is 503,
 * which keeps the original failure as its `cause` for the `request-failed`
 * log. Identity failures keep their own mapping in `publicError`.
 */
export function domainError(error) {
  if (error instanceof TransportError) return error;
  if (error instanceof CursorError || error?.name === "CursorError")
    return new TransportError(400, "invalid-cursor", new CursorError().message);
  if (error instanceof PageLimitError) return invalid();
  if (error instanceof IdentityError || error?.name === "IdentityError")
    return error;
  switch (
    error?.name === "StoreError" || error?.name === "ManagedReadError"
      ? error.code
      : undefined
  ) {
    case "authentication-required":
      return anonymous();
    case "not-found":
      return notFound();
    case "invalid-input":
      return withRule(invalid(), error);
    case "locked":
      return lockedError(error.holderName);
    case "capacity-exceeded":
    case "read-budget-exceeded":
      return new TransportError(
        429,
        "capacity-exceeded",
        "Request limit was exceeded.",
      );
    default:
      return unavailable(error);
  }
}

/** Query validators. Each receives the single decoded value. */
export const queryValue = Object.freeze({
  cursor: (value) => {
    if (!value) throw invalid();
    return value;
  },
  limit: (value) => value,
  uuid: (value) => {
    if (!UUID.test(value)) throw invalid();
    return value;
  },
  oneOf:
    (...allowed) =>
    (value) => {
      if (!allowed.includes(value)) throw invalid();
      return value;
    },
});

/**
 * Strict query parsing: only declared keys, each at most once; `required`
 * keys must be present. Unknown or repeated keys are 400 invalid-request.
 */
export function parseQuery(target, spec = {}, required = []) {
  const index = target.indexOf("?");
  const params = new URLSearchParams(index < 0 ? "" : target.slice(index + 1));
  const out = {};
  for (const [key, value] of params) {
    if (!Object.hasOwn(spec, key) || Object.hasOwn(out, key)) throw invalid();
    out[key] = spec[key](value);
  }
  for (const key of required) if (!Object.hasOwn(out, key)) throw invalid();
  return out;
}

/** DG-338: the response keys whose values are per-answer snapshot tokens (strict response
 * schemas: no free-form object in these bodies can carry such a key). */
const SNAPSHOT_TOKEN_KEYS = new Set([
  "snapshotId",
  "snapshotIds",
  "baseSnapshotId",
  "targetSnapshotId",
]);
const SNAPSHOT_TOKEN = /^snapshot:[A-Za-z0-9_-]{1,100}$/;

/**
 * DG-338: the body's JSON with every snapshot token replaced by the order of its first
 * appearance (equal tokens stay equal, distinct ones distinct). Anything else, including a
 * value under such a key that is not a snapshot token, is kept as it is.
 */
export function readTagText(body) {
  const order = new Map();
  const number = (value) =>
    typeof value === "string" && SNAPSHOT_TOKEN.test(value)
      ? `snapshot:#${order.get(value) ?? order.set(value, order.size).get(value)}`
      : value;
  return JSON.stringify(body, (key, value) =>
    !SNAPSHOT_TOKEN_KEYS.has(key)
      ? value
      : Array.isArray(value)
        ? value.map(number)
        : number(value),
  );
}

/**
 * Wraps a protected read. Order: session cookie (absent is 401 before any
 * service is consulted), services present (else 503), identity recheck,
 * then path-parameter and query validation, then the service call. Every
 * read goes through the composed policy-checked services in `reads`; a read
 * that also needs the write adapter (folder grants) lists `"writes"` in
 * `services` and receives it as `writes`. `mapError` (default `domainError`)
 * maps service failures; a read over command services passes `writeError`
 * so a concurrent policy change is 409 rather than 503.
 *
 * DG-338: a `conditional` read answers with the strong `ETag` of its exact JSON body
 * (`answerTag`) and 304 with no body when the request's `If-None-Match` names it. The tag is
 * computed after the service authorized this reader and built this reader's body, so it
 * covers every part that varies by reader, and a refused read throws before it: whatever tag
 * a reader without access sends, they get today's refusal. A body tag replaces any
 * `result.etag` the service returned.
 *
 * Snapshot IDs are fresh opaque tokens in every answer (scope-local, never stored, and
 * meant to differ between two reads of the same revision), so the tag counts each one by
 * its first position instead of its value (`readTagText`): two answers that differ only in
 * those tokens share a tag, and a 304 leaves the reader with an equally valid earlier copy.
 * Every other byte of the body is in the tag.
 *
 * DG-607: `answer(req, res, result)`, when given, sends the authorized result instead of the
 * JSON body (a download such as DESIGN.md). It runs at the same place the JSON answer would,
 * after every check above, so a read that answers a file keeps this wrapper's whole order and
 * error mapping; it must not throw after it started writing.
 */
export function protectedRead(
  {
    query = {},
    required = [],
    services = [],
    mapError = domainError,
    conditional = false,
    answer = null,
  } = {},
  run,
) {
  return async ({ req, res, params = {}, dependencies }) => {
    const cookies = managedCookies(req);
    if (!cookies.session) throw anonymous();
    const { identity, reads } = dependencies;
    if (
      typeof identity?.authenticate !== "function" ||
      !reads ||
      services.some((name) => !dependencies[name])
    )
      throw unavailable();
    try {
      const actor = await identity.authenticate({
        sessionToken: cookies.session,
      });
      for (const value of Object.values(params))
        if (!UUID.test(value)) throw invalid();
      const result = await run({
        actor,
        params,
        query: parseQuery(req.url, query, required),
        reads,
        ...(services.includes("writes") ? { writes: dependencies.writes } : {}),
      });
      if (answer) return answer(req, res, result);
      if (conditional)
        return answerConditionally(
          req,
          res,
          result.body,
          answerTag(readTagText(result.body)),
        );
      if (result.etag) res.setHeader("ETag", result.etag);
      json(req, res, 200, result.body);
    } catch (error) {
      const mapped = withRule(mapError(error), error);
      // Same rule as /api/session: clear only after a definitive denial of a
      // presented cookie; outages keep it so a retry can succeed.
      if (publicError(mapped).status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      throw mapped;
    }
  };
}

/**
 * One public page. The cursor is opened (binding, purpose, filters, limit,
 * expiry) before the scan. The service reports the policy epoch its own read
 * transaction evaluated; `pagination.page` discards the page with
 * `invalid-cursor` when that differs from the cursor's bound version, and
 * binds it into the next cursor. The cursor only carries a position: the
 * service reauthorizes every page. A service's `unreadableCount` (a
 * whiteboard's Used in, DG-541) rides along on the page as it came.
 */
export async function paginate({
  actor,
  reads,
  purpose,
  filters,
  query,
  list,
}) {
  const pagination = reads.pagination;
  if (!pagination) throw unavailable();
  const context = cursorContextFromActor(actor, { tenantId: reads.tenantId });
  const request = pagination.begin({
    purpose,
    context,
    filters,
    cursor: query.cursor,
    limit: query.limit,
  });
  const { policyVersion, unreadableCount, ...result } = await list({
    position: request.position,
    limit: request.limit,
  });
  const page = pagination.page({
    request,
    context: { ...context, policyVersion },
    filters,
    result,
  });
  return unreadableCount === undefined ? page : { ...page, unreadableCount };
}

/** DG-132: the one sentence a mover or folder manager is told (owner decision 2026-10-27). */
export const LOCKOUT_WARNING =
  "Some people who use this in their diagrams or documents will no longer be able to open them.";
export const conflict = () =>
  new TransportError(409, "conflict", "Request conflicts with current state.");
/**
 * DG-343: `mapped` (a route's public answer for `error`) with the named rule
 * the service refused with (`StoreError.rule`, store-errors.mjs
 * `refusalRule`), so the body says which rule the request met. Only a listed
 * rule on its own status rides along; anything else is `mapped` unchanged.
 */
export function withRule(mapped, error) {
  if (!(mapped instanceof TransportError) || mapped.rule !== undefined)
    return mapped;
  const rule = refusalRule(error, mapped.status);
  if (rule === undefined) return mapped;
  const named = new TransportError(
    mapped.status,
    mapped.code,
    REFUSAL_MESSAGES[rule] ?? mapped.message,
    { cause: mapped.cause },
  );
  if (mapped.problems) named.problems = mapped.problems;
  named.rule = rule;
  // DG-610: what the refusal tells beside its rule (http.mjs `brandRefusalDetails`).
  if (error.brandRefusal) named.brandRefusal = error.brandRefusal;
  return named;
}
/**
 * The retained-publication rule (`docs/managed-storage.md`): a published version keeps the
 * document it came from. Reloading never changes that, so this conflict says why by itself.
 */
export const DOCUMENT_IN_USE_MESSAGE =
  "A published version came from this document, so it stays.";
/**
 * A `ws/` link fit to quote in an error message: 1 to 256 code points after
 * `ws/`, none of them a control character.
 */
const namedLink = (reference) => {
  if (typeof reference !== "string" || !reference.startsWith("ws/"))
    return false;
  const rest = [...reference.slice(3)];
  return (
    rest.length >= 1 &&
    rest.length <= 256 &&
    rest.every((ch) => {
      const code = ch.codePointAt(0);
      return code >= 0x20 && code !== 0x7f;
    })
  );
};
/** A `catalog/<vendor>/<part>` reference fit to quote in an error message. */
const namedCatalogReference = (reference) =>
  typeof reference === "string" &&
  /^catalog\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}\/[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/.test(
    reference,
  );
/**
 * DG-157: the sentence for a full Media, by the bound a write would pass
 * (`error.limit` on the service's `media-full`). No number is quoted: the
 * listing's `limits` carries them.
 */
const MEDIA_FULL = Object.freeze({
  items:
    "This document's Media cannot hold more pictures. Delete pictures it no longer needs, then try again.",
  folders:
    "This document's Media cannot hold more folders. Delete folders it no longer needs, then try again.",
  depth: "Folders in Media cannot be nested any deeper.",
});
/**
 * DG-157: whose name a Media rename, move or new folder takes
 * (`error.mediaKind`): folder and picture names are unique separately.
 */
const MEDIA_NAME_TAKEN = Object.freeze({
  folder:
    "Another folder in this folder already has this name. Choose another name.",
  picture:
    "Another picture in this folder already has this name. Choose another name.",
});
/** DG-157: why a Media folder move is refused (`error.reason`). */
const MEDIA_MOVE = Object.freeze({
  cycle: "A folder cannot be moved into itself or into one of its sub-folders.",
  depth: "Folders in Media cannot be nested any deeper.",
});
/** DG-561: a refused chart's blocking checks as the 422's problems (the contract's `Error.problems`). */
function chartCheckProblems(checks) {
  return (Array.isArray(checks) ? checks : []).slice(0, 16).map((check) => ({
    message: String(check.message).slice(0, 2000),
    sceneId: null,
    line: null,
    code: check.id,
    route: check.route,
  }));
}
/**
 * DG-222-D: the sentence of a refused design or (DG-547) theme package version from the
 * service's `reasons` (plain strings), control characters removed, within the
 * 2000-character error budget; a generic sentence when there are none.
 */
function templateRefusal(reasons, lead = "This version cannot be published.") {
  const clean = (Array.isArray(reasons) ? reasons : [])
    .filter((reason) => typeof reason === "string")
    .map((reason) =>
      [...reason]
        .map((ch) => {
          const code = ch.codePointAt(0);
          return code < 0x20 || code === 0x7f ? " " : ch;
        })
        .join(""),
    )
    .join(" ");
  const text = `${lead} ${clean}`.trim();
  return clean ? [...text].slice(0, 2000).join("") : lead;
}
const SECTION_ID = /^[a-z][a-z0-9-]{0,63}$/;
const SECTION_CHANGE = Object.freeze({
  "section-removed": (section) => `section ${section} is removed`,
  "exit-removed": (section, name) =>
    `exit ${name} of section ${section} is removed`,
  "input-required": (section, name) =>
    `input ${name} of section ${section} becomes required`,
  "input-removed": (section, name) =>
    `input ${name} of section ${section} is removed`,
  "input-retyped": (section, name) =>
    `input ${name} of section ${section} changes type`,
});
/**
 * DG-294: the sentence of a story approval refused for its section interfaces: the changes
 * that break a consumer (ids checked against the envelope id grammar), the affected stories
 * the approver may read (control characters removed, each at most 200 characters, at most
 * 10), how many others, and the two ways out. At most 2000 characters.
 */
function sectionRefusalSentence({ problems, consumers, others }) {
  const clean = (text) =>
    [...text]
      .map((ch) => {
        const code = ch.codePointAt(0);
        return code < 0x20 || code === 0x7f ? " " : ch;
      })
      .slice(0, 200)
      .join("");
  const changes = (Array.isArray(problems) ? problems : [])
    .filter(
      (p) =>
        Object.hasOwn(SECTION_CHANGE, p?.code) &&
        SECTION_ID.test(p.section) &&
        (p.code === "section-removed" || SECTION_ID.test(p.name)),
    )
    .map((p) => SECTION_CHANGE[p.code](p.section, p.name));
  const titles = (Array.isArray(consumers) ? consumers : [])
    .filter((title) => typeof title === "string")
    .slice(0, 10)
    .map((title) => `"${clean(title)}"`);
  const count = Number.isSafeInteger(others) && others > 0 ? others : 0;
  const who = [
    ...titles,
    ...(count ? [`${count} other ${count === 1 ? "story" : "stories"}`] : []),
  ];
  const text = [
    "This story cannot be published: it would break stories that use its sections.",
    changes.length ? `Changed: ${changes.join("; ")}.` : "",
    who.length ? `Used by: ${who.join(", ")}.` : "",
    "Keep the old exit name under exitAliases, or publish the change as a new story. The draft is kept.",
  ]
    .filter(Boolean)
    .join(" ");
  return [...text].slice(0, 2000).join("");
}
/** One of a table's own sentences, else the fallback (never an inherited key). */
const sentence = (table, key, fallback) =>
  typeof key === "string" && Object.hasOwn(table, key) ? table[key] : fallback;
/**
 * Maps command failures: the precondition, conflict and content codes only
 * commands raise, then everything else exactly as `domainError`. Missing and
 * unauthorized resources stay one 404 `not-found`.
 */
/** DG-301: why a document cannot carry grants of its own. */
export const ASSET_GRANTS_REFUSED = Object.freeze({
  "private-copy":
    "A private copy cannot be shared on its own. Share the original instead.",
  catalog: "Catalog items are shared through the Catalog, not one by one.",
  public: "Items in Public are shared through their folder, not one by one.",
  // DG-320: everyone signed in reads the Design area; its design owners are
  // named by an administrator, never one item at a time.
  design:
    "Designs are shared with everyone through the Design area, not one by one.",
});
/** DG-506: why a folder cannot take the General access a SetGrants named. */
export const GENERAL_ACCESS_REFUSED = Object.freeze({
  curated:
    "Public, the Catalog and Design have no General access choice: send accessMode instead.",
  "no-parent":
    "This folder has no folder above it, so it cannot have the same access as a parent folder.",
});
/** DG-227: the generic create's refusal of a story (kind `story`). */
export const STORY_CREATE_ELSEWHERE =
  'A story (kind "story") is created with POST /api/v1/stories (the MCP tool story, verb create), never with POST /api/v1/documents.';

/**
 * DG-504: the `Idempotency-Key` header of a route that declares it optional:
 * undefined when absent, else one canonical UUID (400 for any other value
 * or a repeated header). `"forbidden"`: any value is 400. DG-611 `"required"`: as optional,
 * and absent is 400 too.
 */
export function optionalKey(req, idempotency) {
  const key = singleHeader(req, "idempotency-key");
  if (key === undefined) {
    if (idempotency === "required") throw invalid();
    return undefined;
  }
  if (
    (idempotency !== "optional" && idempotency !== "required") ||
    !UUID.test(key)
  )
    throw invalid();
  return key;
}

/**
 * DG-504: the optional Idempotency-Key's refusals, for the HTTP routes that
 * declare the key only (the emails and, from milestone 2, the creates). `writeError` (and every mapper an MCP tool uses)
 * never answers these codes: the tools learn them with their own contract
 * bump. Returns undefined for any other failure.
 */
export function idempotencyError(error) {
  switch (error?.name === "StoreError" ? error.code : undefined) {
    case "conflict":
      // A keyed content create's other request under the same key: the
      // content services mark that conflict (HTTP keys only).
      return error.idempotency === true
        ? idempotencyError({ name: "StoreError", code: "idempotency-conflict" })
        : undefined;
    case "idempotency-conflict":
      return new TransportError(
        409,
        "idempotency-conflict",
        "This request key was already used for another request. Send a new key for a new request.",
      );
    case "idempotency-in-progress":
      return new TransportError(
        409,
        "idempotency-in-progress",
        "A request with this key is still being sent, or stopped before it finished. Wait for its answer; it is not sent again with this key.",
      );
    default:
      return undefined;
  }
}

/** `writeError` plus the Idempotency-Key refusals: HTTP routes only. */
export function keyedWriteError(error) {
  return idempotencyError(error) ?? writeError(error);
}

/**
 * DG-585: a definition save's refusals. A table save renaming choice options
 * (`renameOptions`) rewrites the rows holding the old word in its own
 * transaction; someone who may change the definition but not those rows (a
 * table with `rows.own` holding rows of other people) is refused `forbidden`.
 * That is 403, never the outage `writeError` answers for a code it does not
 * know. Only a writer of the definition gets this far. Only that refusal:
 * the rename step marks it (`asChoiceRenameRefusal`); any other `forbidden`
 * on a save stays the outage `writeError` answers.
 */
export function saveError(error) {
  if (isChoiceRenameRefusal(error))
    return new TransportError(
      403,
      "forbidden",
      "You may not change every row this rename moves, so the table was not saved.",
    );
  return writeError(error);
}

/** `saveError` plus the Idempotency-Key refusals: the HTTP save route. */
export function keyedSaveError(error) {
  return idempotencyError(error) ?? saveError(error);
}

export function writeError(error) {
  switch (error?.name === "StoreError" ? error.code : undefined) {
    case "precondition-required":
      return new TransportError(
        428,
        "precondition-required",
        "A precondition is required.",
      );
    case "precondition-failed":
      return new TransportError(
        412,
        "precondition-failed",
        "Precondition failed.",
      );
    case "conflict":
    case "stale-base": {
      // DG-593: an approval whose fixed copy of a table's rows no longer fits says so, and no more.
      const changed =
        error.code === "conflict" ? copyRefusalMessage(error.refusal) : null;
      return changed === null
        ? withRule(conflict(), error)
        : new TransportError(409, "conflict", changed);
    }
    case "document-in-use":
      return new TransportError(409, "conflict", DOCUMENT_IN_USE_MESSAGE);
    case "owned-by-parent":
      // DG-574: only someone who may do this to the chart's parent gets this
      // far (everyone else 404).
      return new TransportError(409, "conflict", ownedByParentMessage(error));
    case "proposal-open":
      // DG-570: only someone who may trash the draft gets this far; the
      // design is named for the proposal's author only.
      return new TransportError(409, "conflict", proposalOpenMessage(error));
    case "owned-chart-refused":
      // DG-557: a board's chart is named only when the approver may read it
      // (review-services sets `title` and `reason` only then).
      return ownedChartMessage(error) === null
        ? conflict()
        : new TransportError(409, "conflict", ownedChartMessage(error));
    case "rows-not-at-publication":
      // DG-584: a table's copy "with" rows of a publication that is not of the table's current
      // definition (content-services `rowsAtPublication`); only a reader of the publication
      // gets this far, and it names nothing they cannot already read.
      return new TransportError(
        409,
        "rows-not-at-publication",
        "This version is not the table's current definition, so its rows do not belong to it. Copy the table itself with its rows, or copy this version empty.",
      );
    case "rows-copy-not-allowed":
      // DG-591: a copy with rows, or a template with example rows, of a table whose downloads
      // are switched off for this person (table-downloads `decideTaking`); decided after the
      // read of the rows, so only someone who sees them learns it.
      return new TransportError(
        403,
        "rows-copy-not-allowed",
        "The owner does not allow this table's rows to be taken out, so you can copy it or make a template of it only without its rows. The owner can allow downloads.",
      );
    case "merge-conflict":
      // DG-315: approval of a stale suggestion whose changes clash with the
      // current publication (or merge into content that is not valid).
      return new TransportError(
        409,
        "merge-conflict",
        "The current version changed since this suggestion and the changes clash. The person who suggested it updates it to the current version and suggests it again.",
      );
    case "asset-grants-refused":
      // DG-301: only someone who may manage the document's place learns
      // this (everyone else gets 404): its sharing follows its folder.
      return new TransportError(
        409,
        "conflict",
        ASSET_GRANTS_REFUSED[error.reason] ?? ASSET_GRANTS_REFUSED.public,
      );
    case "general-access-refused":
      // DG-506: a SetGrants generalAccess the folder cannot take. Only a
      // current manager of the folder gets this far (everyone else 404).
      return new TransportError(
        422,
        "validation-failed",
        GENERAL_ACCESS_REFUSED[error.reason] ?? GENERAL_ACCESS_REFUSED.curated,
      );
    case "dependency-unpublished":
      // DG-137 (D11), DG-315 (owner decision 2026-11-05): approval of a
      // document that references a draft part. A publication publishes the
      // parts its publisher may publish along with it, so this is left only
      // for a part the publisher may not publish and that has no
      // publication they may read. Named only when the approver may read
      // the part (review-services).
      if (error.followed === true)
        return namedLink(error.reference)
          ? new TransportError(
              409,
              "conflict",
              `The document references ${error.reference}, which is not published, and you may not publish it. Ask the owner of ${error.reference} to publish it, or remove the reference, then try again.`,
            )
          : conflict();
      // A proposal into Public of a diagram that uses a catalog file outside
      // the Catalog area (DG-129, DG-299); the reference is from the YAML.
      if (namedCatalogReference(error.reference))
        return new TransportError(
          409,
          "conflict",
          `The diagram uses ${error.reference} from a catalog file that is not in the Catalog. Propose that catalog file into the Catalog first, or use the Public version, then propose again.`,
        );
      // Approval of a proposal that links an unpublished draft the approver
      // may read (review-services); the reference is from the YAML under
      // review. Anything else unprovable stays 404 `not-found`.
      return namedLink(error.reference)
        ? new TransportError(
            409,
            "conflict",
            `The proposal links ${error.reference} at a draft that is not published. Publish that version of ${error.reference} first, then approve again.`,
          )
        : conflict();
    case "design-not-published":
      // DG-325: an administrator named a design default that has no current
      // publication of that kind in the Design area (setDesignDefault).
      return new TransportError(
        409,
        "design-not-published",
        "No design of that kind published in the Design area has this name. Publish it there first, then make it the default.",
      );
    case "catalog-slot-taken":
      // DG-129: another Public/Catalog entry already holds this (role,
      // vendor) slot; the person may read that the slot is taken.
      return new TransportError(
        409,
        "conflict",
        "Another Public catalog entry already provides this catalog file. Propose your change to that entry instead.",
      );
    case "design-name-taken":
    case "document-design-name-taken":
    case "theme-name-taken":
      // DG-327, DG-548: a new design's name that one of its kind already uses (or a reserved
      // one). Only someone who may start a design in that section gets this far; the name is
      // their own.
      return new TransportError(
        409,
        "conflict",
        typeof error.sentence === "string"
          ? error.sentence
          : "Another design already uses this name. Choose another name.",
      );
    case "private-source":
      // DG-145: a promote from a private copy or private draft, which the
      // caller may write and so already knows is private.
      return new TransportError(
        409,
        "conflict",
        "This document is a private copy or draft. Promote the image from the original shared document instead.",
      );
    // DG-157 document Media: each refusal has its own public code so the
    // browser can say what to do; none names anything the caller may not
    // already read (they can read the document's Media).
    case "media-in-use":
      return new TransportError(
        409,
        "media-in-use",
        "This picture is used in the document's saved text. Remove it from the text and save, then delete it.",
      );
    case "media-name-taken":
      return new TransportError(
        409,
        "media-name-taken",
        sentence(
          MEDIA_NAME_TAKEN,
          error.mediaKind,
          "This name is already taken in this folder. Choose another name.",
        ),
      );
    case "media-full":
      return new TransportError(
        409,
        "media-full",
        sentence(MEDIA_FULL, error.limit, "This document's Media is full."),
      );
    case "media-move-invalid":
      return new TransportError(
        409,
        "media-move-invalid",
        sentence(
          MEDIA_MOVE,
          error.reason,
          "This folder cannot be moved there.",
        ),
      );
    // DG-227: the generic create (POST /api/v1/documents) never makes a
    // story; it names the create that does. Nothing was read.
    case "story-create-elsewhere":
      return new TransportError(400, "invalid-request", STORY_CREATE_ELSEWHERE);
    // DG-260 project files and folders (RS-23 contract §2, §3; RS-22 §3,
    // §5). None names another project or anything the caller may not read.
    case "project-placement":
      return new TransportError(
        400,
        "invalid-request",
        "A project file sits only in a folder below Public › Projects or in a folder of your Personal area, never in a fixed folder or directly at the top of Personal.",
      );
    case "project-folder-create":
      return new TransportError(
        400,
        "invalid-request",
        "Public › Projects holds only project folders: create a project instead.",
      );
    case "profile-key-readonly":
      return new TransportError(
        400,
        "invalid-request",
        "`contributors` is not written through the text: people join a project through its apply flow or Add person.",
      );
    case "project-owner-forbidden":
      return new TransportError(
        403,
        "forbidden",
        "Only the project's owner or an administrator may change `owner`.",
      );
    // DG-262 (RS-23 contract §4): owner hand-over, applications, follows.
    case "project-owner-target":
      return new TransportError(
        409,
        "conflict",
        "The new owner must already be a co-owner of the project's folder; an administrator may hand it to anyone.",
      );
    case "project-member":
      return new TransportError(
        409,
        "conflict",
        "You are already a member of this project: its owner and contributors follow it and need not apply.",
      );
    case "project-application-open":
      return new TransportError(
        409,
        "conflict",
        "You already have an open application to this project.",
      );
    case "application-decided":
      return new TransportError(
        409,
        "conflict",
        "This application has already been decided or withdrawn.",
      );
    case "project-file-taken":
      return new TransportError(
        409,
        "conflict",
        "This folder already holds a project.",
      );
    case "project-nested":
      return new TransportError(
        409,
        "conflict",
        "A project folder cannot hold another project folder, or sit inside one.",
      );
    case "project-rename":
      return new TransportError(409, "conflict", "Rename the project instead.");
    case "lockout-unacknowledged":
      // DG-132 (owner decisions 2026-10-27): reached only by a caller the
      // policy already allowed to make the change, after every other check;
      // the same plain warning the preview showed, nothing more.
      return new TransportError(409, "conflict", LOCKOUT_WARNING);
    case "design-default-in-use":
      return new TransportError(
        409,
        "design-default-in-use",
        "This design is the default. Make another design the default first, then move it.",
      );
    case "project-file-move":
      return new TransportError(
        409,
        "conflict",
        "Move the project folder instead.",
      );
    case "project-slug-taken":
      return new TransportError(
        409,
        "conflict",
        "Another Public project already has this slug: choose another slug.",
      );
    // DG-256 product files and folders (RS-22 contract §3, §5). None names
    // another product or anything the caller may not read.
    case "product-placement":
      return new TransportError(
        400,
        "invalid-request",
        "A product file sits only in a folder below Public › Products or in a folder of your Personal area, never in a fixed folder or directly at the top of Personal.",
      );
    case "product-file-taken":
      return new TransportError(
        409,
        "conflict",
        "This folder already holds a product.",
      );
    case "product-rename":
      return new TransportError(409, "conflict", "Rename the product instead.");
    case "product-file-move":
      return new TransportError(
        409,
        "conflict",
        "Move the product folder instead.",
      );
    case "product-slug-taken":
      return new TransportError(
        409,
        "conflict",
        "Another Public product already has this slug: choose another slug.",
      );
    // DG-258 (RS-22 §3): the entry is held by another Public product; it is
    // named only when the caller may read it (product-catalog.mjs).
    case "product-catalog-bound": {
      const entry =
        typeof error.reference === "string" &&
        /^catalog(?:\/[a-z0-9][a-z0-9-]*){2,9}$/.test(error.reference)
          ? error.reference
          : "This catalog entry";
      return new TransportError(
        409,
        "conflict",
        typeof error.productName === "string" && error.productName.trim()
          ? `${entry} is bound to the product ${error.productName.trim().slice(0, 200)}.`
          : `${entry} is bound to another product.`,
      );
    }
    // DG-256: the item is named by its `ws/<id>` (from the approved text) and
    // its title only when the approver may read it (profile-placement.mjs).
    case "product-draft-default": {
      const path =
        typeof error.reason === "string" &&
        /^[a-z.]+(\[[0-9]+\])?$/.test(error.reason)
          ? `\`${error.reason}\``
          : "This product";
      const reference =
        typeof error.reference === "string" &&
        /^ws\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
          error.reference,
        )
          ? error.reference
          : null;
      const title =
        typeof error.title === "string" &&
        error.title.trim() &&
        // eslint-disable-next-line no-control-regex -- a title with control characters is not shown
        !/[\u0000-\u001f\u007f]/.test(error.title)
          ? error.title.trim().slice(0, 200)
          : null;
      const item =
        reference === null
          ? "an item"
          : title === null
            ? reference
            : `${title} (${reference})`;
      return new TransportError(
        409,
        "conflict",
        `${path} names ${item}, which is not published yet: publish it first.`,
      );
    }
    case "content-too-large":
      return new TransportError(
        413,
        "request-too-large",
        "Request body is too large.",
      );
    case "invalid-content":
      return Object.assign(
        new TransportError(
          422,
          "validation-failed",
          storyRefusalMessage(error.storyProblems),
        ),
        { problems: storyRefusalProblems(error.storyProblems) },
      );
    case "section-interface-refused":
      // DG-294 (S22): a story's republication would break stories that link
      // its sections. Ids are envelope ids; titles are only those the
      // approver may read (story-consumers.mjs); the others are counted.
      return new TransportError(
        422,
        "validation-failed",
        sectionRefusalSentence(error),
      );
    case "template-version-refused":
      // DG-222-D: a brand template's version rules refused the approval. The
      // reasons are plain sentences that name versions only, never a kind,
      // layout, region or template name (DG-228 D3, story-templates.mjs).
      // DG-551: a refusal before any approval (a draft, an import) brings its own `lead`, a
      // fixed sentence of the service, since nothing was to be published.
      return new TransportError(
        422,
        "validation-failed",
        templateRefusal(error.reasons, error.lead),
      );
    case "chart-checks-refused":
      // DG-561: a chart with a blocking check is never published (chart-publish-checks.mjs). The
      // sentence names the chart and each check's fix; each problem carries the check's id and
      // the route to the editor control that fixes it.
      return Object.assign(
        new TransportError(
          422,
          "validation-failed",
          templateRefusal(
            (Array.isArray(error.checks) ? error.checks : []).map(
              (check) =>
                `“${error.title || "Untitled chart"}”: ${check.message}`,
            ),
            "This chart cannot be published.",
          ),
        ),
        { problems: chartCheckProblems(error.checks) },
      );
    case "story-sections-refused":
      // DG-294: the story's section instance tree has an error at approval
      // (an empty required input, a cycle, too deep a nesting). The
      // compiler's messages name the consumer's own sections and the parts
      // the approver may read; a cycle through any other part names none.
      return new TransportError(
        422,
        "validation-failed",
        templateRefusal(
          (Array.isArray(error.diagnostics) ? error.diagnostics : []).map(
            (d) => d?.sentence ?? d?.message,
          ),
          "This story cannot be published.",
        ),
      );
    default:
      return domainError(error);
  }
}

/**
 * DG-443: an approval refused because a stored revision is past a YAML bound (`yamlLimitError`)
 * answers its 422 with the bound's diagnostic as the problem, as MCP names it, not the bare
 * "Content failed validation.". Every other error maps as `writeError` does. Shared by the
 * proposal and folder-publication approvals (DG-445).
 */
export function approvalError(error) {
  if (
    error?.name === "StoreError" &&
    error.code === "invalid-content" &&
    error.yamlLimit === true &&
    Array.isArray(error.diagnostics) &&
    !error.storyProblems
  )
    return writeError({
      name: "StoreError",
      code: "invalid-content",
      storyProblems: error.diagnostics.map((diagnostic) => ({
        message: String(diagnostic.message),
        sceneId: null,
        line: null,
      })),
    });
  return writeError(error);
}

/**
 * Body-less protected command for DELETE. The same order as `protectedWrite`
 * without the body steps: session cookie (401), identity and the command's
 * adapter `dependencies[service]` (503), exact Origin plus session-bound
 * `X-CSRF-Token` (403 `csrf-invalid`), identity recheck, canonical UUID
 * parameters and an empty query (400), `Idempotency-Key` refused (400),
 * `If-Match` required (428) or, with `ifMatch: "forbidden"` (DG-262: a
 * per-person setting such as a follow, which has no version), refused
 * (400). The route declares no `maxBodyBytes`, so the server refuses any
 * request body before this runs; the same holds for a body-less PUT. The
 * run receives the adapter under its `service` name; success is 204, with
 * the `etag` the run returns, if any, or 200 with the `body` it returns.
 * `mapError` (default `writeError`) maps failures.
 */
export function protectedDelete(
  { service = "writes", mapError = writeError, ifMatch = "required" } = {},
  run,
) {
  if (!["required", "forbidden"].includes(ifMatch))
    throw new Error("Invalid protected delete precondition mode.");
  return async ({ req, res, params = {}, dependencies, requestId, logger }) => {
    const cookies = managedCookies(req);
    if (!cookies.session) throw anonymous();
    const identity = dependencies?.identity;
    const adapter = dependencies?.[service];
    if (
      typeof identity?.authenticate !== "function" ||
      typeof identity?.authenticateUnsafe !== "function" ||
      !adapter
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
      const precondition = singleHeader(req, "if-match");
      if (ifMatch === "forbidden" && precondition !== undefined)
        throw invalid();
      if (ifMatch === "required" && precondition === undefined)
        throw writeError({ name: "StoreError", code: "precondition-required" });
      const auditRequestId = randomUUID();
      const result = await run({
        actor,
        params,
        ifMatch: precondition,
        requestId: auditRequestId,
        [service]: adapter,
      });
      if (logger)
        logSafely(logger, {
          event: "command-audited",
          requestId,
          auditRequestId,
        });
      if (result?.etag) res.setHeader("ETag", result.etag);
      if (result?.body !== undefined) {
        json(req, res, 200, result.body);
        return;
      }
      res.writeHead(204);
      res.end();
    } catch (error) {
      const mapped = withRule(mapError(error), error);
      if (publicError(mapped).status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      throw mapped;
    }
  };
}

/**
 * Wraps a protected command (an unsafe method with a JSON body). Order:
 *
 * 1. session cookie (absent is 401 before any service is consulted);
 * 2. identity, write services and the route's body limit present (else 503);
 * 3. exact configured Origin plus the `X-CSRF-Token` header, which must match
 *    the CSRF hash of the presented session (the logout check; the cookie is
 *    never substituted): any mismatch is 403 `csrf-invalid`;
 * 4. identity recheck (eligibility evidence);
 * 5. path parameters (canonical UUIDs) and an empty query string;
 * 6. headers: `Idempotency-Key` is refused, except where `idempotency:
 *    "optional"` (DG-504, the two sharing emails): absent passes, present
 *    must be one canonical UUID (else 400) and reaches the run as
 *    `idempotencyKey`; with `idempotency: "required"` (DG-611, the folder design-system
 *    publish) absent is 400 too; `If-Match` is required (absent is 428) where `ifMatch: "required"`
 *    and refused where `"forbidden"`; its format and freshness are the
 *    service's (malformed 400, stale 412);
 * 7. `Content-Type: application/json`, then the streamed, byte-bounded body;
 * 8. the policy-checked service, which reauthorizes in its own transaction.
 *
 * The run returns `{body, etag?}`; `etag` is sent only where the contract
 * declares a response ETag. `mapError` (default `writeError`) maps service
 * failures; only a route that involves no existing resource may map a
 * refusal to 403.
 *
 * The audit request ID handed to the service is a fresh server-generated
 * UUID, never the client-influenced `X-Request-Id`. A `command-audited` log
 * entry links the two (the response request ID and the audit request ID).
 */
export function protectedWrite(
  {
    status = 200,
    ifMatch = "forbidden",
    mapError = writeError,
    idempotency = "forbidden",
  },
  run,
) {
  if (!["required", "forbidden"].includes(ifMatch))
    throw new Error("Invalid protected write precondition mode.");
  if (!["optional", "required", "forbidden"].includes(idempotency))
    throw new Error("Invalid protected write idempotency mode.");
  return async ({
    req,
    res,
    params = {},
    dependencies,
    requestId,
    bodyLimit,
    logger,
  }) => {
    const cookies = managedCookies(req);
    if (!cookies.session) throw anonymous();
    const { identity, writes, reads } = dependencies;
    if (
      typeof identity?.authenticate !== "function" ||
      typeof identity?.authenticateUnsafe !== "function" ||
      !writes ||
      !Number.isSafeInteger(bodyLimit)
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
      const idempotencyKey = optionalKey(req, idempotency);
      const precondition = singleHeader(req, "if-match");
      if (ifMatch === "forbidden" && precondition !== undefined)
        throw invalid();
      if (ifMatch === "required" && precondition === undefined)
        throw writeError({ name: "StoreError", code: "precondition-required" });
      requireJsonContentType(req);
      const body = await readJsonBody(req, bodyLimit);
      const auditRequestId = randomUUID();
      const result = await run({
        actor,
        params,
        body,
        ifMatch: precondition,
        requestId: auditRequestId,
        writes,
        reads,
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      });
      if (logger)
        logSafely(logger, {
          event: "command-audited",
          requestId,
          auditRequestId,
        });
      if (result.etag) res.setHeader("ETag", result.etag);
      json(req, res, status, result.body);
    } catch (error) {
      const mapped = withRule(mapError(error), error);
      if (publicError(mapped).status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      throw mapped;
    }
  };
}
