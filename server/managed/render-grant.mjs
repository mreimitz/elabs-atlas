import { createHash, randomBytes } from "node:crypto";
import { setActingPerson } from "./acting-person.mjs";
import { logSafely } from "./http.mjs";
import { IdentityError } from "./identity-errors.mjs";
import { StoreError } from "./store-errors.mjs";
import {
  RenderJobError,
  renderReadScope,
  renderScopeAllowlist,
} from "./render-jobs.mjs";
import { API_KEY_CREDENTIAL, recheckCredential } from "./service-context.mjs";
import { createRenderGrantSeal } from "./token-seal.mjs";
import {
  bindRenderGrantRequest,
  managedCookies,
  singleHeader,
} from "./routes/transport.mjs";

/**
 * DG-226 render grant (owner decision 2026-11-06, "where the renderer runs"). The private
 * render service draws a story's pages in a headless browser that loads the hosted app; the
 * web server hands it, per job, a short-lived grant that lets that browser read exactly what
 * the requesting person may read for that one job, and nothing else. The service never holds
 * an identity of its own.
 *
 * A grant is AES-256-GCM sealed claims (token-seal.mjs `createRenderGrantSeal`: the deployment's
 * ATLAS_CURSOR_KEYS keyring, its own HKDF info `atlas-render-grant-v1`, AAD bound to the tenant
 * and the public origin). The claims name the job, the person (a snapshot of the requester's
 * authenticated actor, which names the credential, a browser session or a personal API key,
 * that the person asked with), the story, the origin, the job's read scope (`renderReadScope`
 * of the manifest read as that person) and the issue and expiry times.
 *
 * The web server accepts it (`admitRenderGrant`, called once per request by app.mjs) only:
 * - in the header `X-Atlas-Render-Grant`, once, on a GET under `/api` with an origin-form
 *   target and no body, with no managed cookie and no `Authorization` header;
 * - when it opens under this tenant and origin, its version is known, it has not expired and
 *   the request's `Host` (and `Origin`, when sent) are the public origin's;
 * - for `GET /api/session` or a target the job's `renderScopeAllowlist` allows;
 * - after the requester's credential is rechecked in its own database read, exactly as every
 *   service rechecks a session or API key (`recheckCredential`): session or key still valid
 *   at its version, person not suspended or deleted, invitation basis still active. A grant
 *   never outlives the session or key it was minted from, nor the person's access.
 *
 * The request then runs through the ordinary route as that person: the route reads a per-request
 * stand-in session (`bindRenderGrantRequest`) that only the request's grant-scoped identity
 * accepts, and every service authorizes and rechecks again. The actor is read-only
 * (`writableUntil` before the grant was issued, so any write is `session-read-only`), and the
 * route sees only the dependencies the allowed reads need. Static assets stay public and the
 * grant is not consulted for them; everything else carrying a grant is refused with the
 * ordinary error body. The grant text is never logged; the log names the job and the person.
 *
 * Placed assets (DG-575): the scope also holds the charts and diagrams the drawn slides place,
 * resolved as the requester before minting (story-placed-assets.mjs), each as its one
 * publication or document revision, and marks the stories (`references`) whose live references
 * the page may read to learn what stands on their slides. Each mark is one of the scope's own
 * publications or revisions. An asset that did not resolve for this person is in no grant, and
 * every read of one that did is authorized again by its route.
 *
 * One design draft (DG-552): the scope may name the draft whose preview the page draws the root
 * in. It opens that preview and nothing else of the draft; the route decides again whether this
 * person may write the draft.
 *
 * One chart (DG-560, chart verb render): the job's root is the chart instead of a story, with no
 * scenes, so the scope is exactly the revision or the publication the person has just read.
 *
 * A revision grant (DG-226, owner decision 2026-11-07: thumbnails of the draft and of older
 * revisions) also seals `rev`, the story revision the job draws, which must be the root of the
 * manifest it was minted from and so in its scope. Its only story manifest read is the print
 * page's `&draft` read (`?view=revision-live`), and the admitted request's story manifests are
 * pinned to `rev` (`pinnedStoryManifests`): the root is that revision, read exactly as the
 * revision read reads it (story-resolution.mjs `revisionId`), as the person, on every request.
 * A grant for one revision can never read another revision's manifest, the head's or the
 * publication's. A replica that does not know `rev` refuses the grant (unknown claim).
 */

export const RENDER_GRANT_HEADER = "x-atlas-render-grant";
/**
 * Version 2 (2026-11-25): the actor carries a digest of its groups (`groups`), not
 * the group ids; see `groupDigest`. A version-1 grant (the group ids themselves) is refused.
 */
export const RENDER_GRANT_VERSION = 2;
/**
 * Lifetime of a grant: the job deadline (render-jobs.mjs DEFAULT_RENDER_DEADLINE_MS, 60 s) plus
 * 30 s for the service to open a browser context and for the HTTP round trips around it. The
 * service never queues a job (it answers 429 when busy), so a job's reads all happen within the
 * deadline after minting.
 */
export const RENDER_GRANT_TTL_MS = 90_000;
/** Longest deadline a grant can be minted for; the TTL is `deadlineMs + 30 s` at most this. */
export const MAX_RENDER_GRANT_TTL_MS = 120_000;
/** Issue times up to this far in the future (another web replica's clock) are accepted. */
const CLOCK_SKEW_MS = 5_000;
/**
 * At most this many publications, revisions, design pictures and font files (DG-549 part 2) in
 * one grant's scope, a placed
 * chart or diagram counted once however many slides place it. Past it the job is refused
 * (`render-scope-too-large`), never drawn in part.
 */
export const MAX_RENDER_GRANT_READS = 96;
/**
 * Longest sealed grant: the render service refuses longer ones (protocol v1), and it stays far
 * below the 16 KiB request header limit. Minting a longer one throws `render-scope-too-large`.
 */
export const MAX_RENDER_GRANT_CHARS = 8192;
/**
 * Most group ids an actor may bring to minting: the bound the identity read models apply to
 * stored evidence. The grant does not carry them (see `groupDigest`), so their number does not
 * change its length.
 */
const MAX_ACTOR_GROUPS = 10_000;
/** A `groupDigest`: SHA-256, base64url without padding. */
const GROUP_DIGEST = /^[A-Za-z0-9_-]{43}$/;
const MAX_NAME = 1024;
/** The one story manifest read a revision grant admits: the print page's `&draft` read. */
export const REVISION_GRANT_VIEW = "revision-live";
/** The response header that tells the app a grant answered (the Session body is closed). */
export const RENDER_RESPONSE_HEADER = "X-Atlas-Render";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PAIR =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VERSION = /^[1-9][0-9]{0,18}$/;
const SAFE_TIME = (value) => Number.isSafeInteger(value) && value > 0;
const ACTOR_KEYS = Object.freeze([
  "tenantId",
  "objectId",
  "displayName",
  "groups",
  "eligible",
  "complete",
  "identityVersion",
  "verifiedAt",
  "expiresAt",
  "writableUntil",
  "id",
  "sessionId",
  "sessionVersion",
]);
const CLAIM_KEYS = Object.freeze([
  "v",
  "job",
  "sub",
  "story",
  "origin",
  "iat",
  "exp",
  "scope",
  "actor",
]);
/** The dependencies the grant's reads use; a grant request's route sees no others. */
export const GRANT_DEPENDENCIES = Object.freeze([
  "sessions",
  "reads",
  "storyManifests",
  "proposals",
  "assets",
  "presentationContracts",
  // Revision snapshots (`/api/v1/documents/{d}/revisions/{r}/snapshot`) and uploaded
  // catalog images (`/icons/custom/<file>`) the print page draws.
  "history",
  "catalog",
  "themeArtwork",
  // DG-549 part 2: the font files of the story's theme (`/api/v1/theme-fonts?font=`).
  "themeFonts",
  // DG-575: what the job's slides place (`/references?view=live`).
  "references",
]);
/** An uploaded catalog image file (catalog-services.mjs `IMAGE_FILE`), no query, no further slash. */
const CATALOG_IMAGE = /^\/icons\/custom\/[a-z0-9][a-z0-9-]{0,63}\.(?:svg|png)$/;
/** Scope ids travel as 22-character base64url (16 bytes) instead of 36-character UUIDs. */
const COMPACT = /^[A-Za-z0-9_-]{22}$/;
const compactId = (id) =>
  Buffer.from(id.replace(/-/g, ""), "hex").toString("base64url");
/**
 * The UUID a compact id names, or null. Only the canonical text of 16 bytes is accepted
 * (22 base64url characters carry 132 bits, so 16 texts decode to each id): one id, one text.
 */
function expandId(text) {
  const hex = Buffer.from(text, "base64url").toString("hex");
  const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return UUID.test(id) && compactId(id) === text ? id : null;
}
/**
 * The scope in the claims: `{ s, p: [pub], r: [doc + rev], a?: [hash], t?: [hash], f?: [index],
 * d?: draft }`, ids compact. `f` names the `references` by their position in `p` followed by `r`;
 * `t` holds the theme's font files (DG-549 part 2) as `a` its pictures.
 */
function compactScope(scope) {
  const reads = [...scope.publications, ...scope.revisions];
  return {
    s: compactId(scope.story),
    p: scope.publications.map(compactId),
    r: scope.revisions.map((pair) => pair.split("/").map(compactId).join("")),
    ...(scope.artwork?.length
      ? {
          a: scope.artwork.map((hash) =>
            Buffer.from(hash, "hex").toString("base64url"),
          ),
        }
      : {}),
    ...(scope.fonts?.length
      ? {
          t: scope.fonts.map((hash) =>
            Buffer.from(hash, "hex").toString("base64url"),
          ),
        }
      : {}),
    ...(scope.references?.length
      ? { f: scope.references.map((root) => reads.indexOf(root)) }
      : {}),
    ...(scope.designDraft ? { d: compactId(scope.designDraft) } : {}),
  };
}
/** The claims' scope as `renderReadScope` returns it, or null. */
function expandScope(value) {
  if (
    !isPlain(value) ||
    !exactKeys(value, ["s", "p", "r"], ["a", "t", "f", "d"]) ||
    (value.d !== undefined &&
      (typeof value.d !== "string" || !COMPACT.test(value.d))) ||
    (value.f !== undefined &&
      (!Array.isArray(value.f) || !value.f.every(Number.isSafeInteger))) ||
    (value.a !== undefined &&
      (!Array.isArray(value.a) ||
        !value.a.every(
          (hash) =>
            typeof hash === "string" &&
            /^[A-Za-z0-9_-]{43}$/.test(hash) &&
            Buffer.from(hash, "base64url").toString("base64url") === hash,
        ))) ||
    (value.t !== undefined &&
      (!Array.isArray(value.t) ||
        !value.t.every(
          (hash) =>
            typeof hash === "string" &&
            /^[A-Za-z0-9_-]{43}$/.test(hash) &&
            Buffer.from(hash, "base64url").toString("base64url") === hash,
        ))) ||
    typeof value.s !== "string" ||
    !COMPACT.test(value.s) ||
    !Array.isArray(value.p) ||
    !Array.isArray(value.r) ||
    !value.p.every((id) => typeof id === "string" && COMPACT.test(id)) ||
    !value.r.every(
      (pair) => typeof pair === "string" && /^[A-Za-z0-9_-]{44}$/.test(pair),
    )
  )
    return null;
  const story = expandId(value.s);
  const publications = value.p.map(expandId);
  const halves = value.r.map((pair) => [
    expandId(pair.slice(0, 22)),
    expandId(pair.slice(22)),
  ]);
  if (
    !story ||
    publications.includes(null) ||
    halves.some(([doc, rev]) => !doc || !rev)
  )
    return null;
  const revisions = halves.map(([doc, rev]) => `${doc}/${rev}`);
  const reads = [...publications, ...revisions];
  const scope = {
    story,
    publications,
    revisions,
    ...(value.a?.length
      ? {
          artwork: value.a.map((hash) =>
            Buffer.from(hash, "base64url").toString("hex"),
          ),
        }
      : {}),
    ...(value.t?.length
      ? {
          fonts: value.t.map((hash) =>
            Buffer.from(hash, "base64url").toString("hex"),
          ),
        }
      : {}),
    // An index outside the scope is no read of its own: `validScope` refuses it.
    ...(value.f?.length
      ? { references: value.f.map((index) => reads[index]) }
      : {}),
    // No id at all (null) is refused by `validScope` too.
    ...(value.d === undefined ? {} : { designDraft: expandId(value.d) }),
  };
  return validScope(scope) ? scope : null;
}

const isPlain = (value) =>
  value !== null &&
  typeof value === "object" &&
  Object.getPrototypeOf(value) === Object.prototype;
const exactKeys = (value, required, optional = []) =>
  Object.keys(value).every(
    (key) => required.includes(key) || optional.includes(key),
  ) && required.every((key) => Object.hasOwn(value, key));
const uuid = (value) => typeof value === "string" && UUID.test(value);
const stringList = (value, test, max) =>
  Array.isArray(value) &&
  value.length <= max &&
  value.every((item) => typeof item === "string" && test(item)) &&
  new Set(value).size === value.length;

/** The canonical origin of an `http(s)` URL without path, query or credentials, or null. */
export function canonicalOrigin(value) {
  if (typeof value !== "string") return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== "/" && url.pathname !== "") ||
    value.replace(/\/$/, "") !== url.origin
  )
    return null;
  return url.origin;
}

/**
 * The digest a grant carries in place of the actor's group ids (claims version 2). Staff
 * of a large tenant are in hundreds of groups through transitive directory memberships, which
 * no grant within the render service's 8192-character limit can carry. The grant seals this
 * digest instead; `verify` takes the group ids from the requester's session or API key row,
 * read in its own recheck, and admits the request only when they hash to the sealed digest.
 * The route then runs with exactly the groups the requester had at minting, as before.
 * SHA-256 over the JSON of the ids in the actor's order (sorted and unique, as identity builds
 * them), base64url without padding.
 */
export function groupDigest(groupIds) {
  return createHash("sha256")
    .update(JSON.stringify(groupIds))
    .digest("base64url");
}

/**
 * The tx a grant's recheck runs in: the store's own, except that the session or API key row
 * the recheck reads is also recorded in `rows`, so `verify` can take its stored group ids.
 */
function recordingCredentialReads(tx, rows) {
  const recording = (repository) =>
    repository && typeof repository.getValid === "function"
      ? {
          ...repository,
          getValid: async (input) => {
            const row = await repository.getValid(input);
            rows.push(row);
            return row;
          },
        }
      : repository;
  return {
    ...tx,
    sessions: recording(tx.sessions),
    apiKeys: recording(tx.apiKeys),
  };
}

/** The actor fields a grant carries, checked; anything else is refused. */
function actorSnapshot(actor, tenantId) {
  if (!actor || typeof actor !== "object")
    throw new TypeError("Invalid render grant actor.");
  if (!stringList(actor.groupIds, (id) => id.length <= 64, MAX_ACTOR_GROUPS))
    throw new TypeError("Invalid render grant actor.");
  const snapshot = {};
  for (const key of ACTOR_KEYS)
    snapshot[key] = key === "groups" ? groupDigest(actor.groupIds) : actor[key];
  if (actor.eligibilityBasis !== undefined)
    snapshot.eligibilityBasis = actor.eligibilityBasis;
  if (actor.credential !== undefined) snapshot.credential = actor.credential;
  if (!validActor(snapshot, tenantId))
    throw new TypeError("Invalid render grant actor.");
  return snapshot;
}

function validActor(actor, tenantId) {
  return (
    isPlain(actor) &&
    exactKeys(actor, ACTOR_KEYS, ["eligibilityBasis", "credential"]) &&
    actor.tenantId === tenantId &&
    uuid(actor.objectId) &&
    typeof actor.displayName === "string" &&
    actor.displayName.length <= MAX_NAME &&
    typeof actor.groups === "string" &&
    GROUP_DIGEST.test(actor.groups) &&
    actor.eligible === true &&
    actor.complete === true &&
    typeof actor.identityVersion === "string" &&
    actor.identityVersion.length <= 128 &&
    SAFE_TIME(actor.verifiedAt) &&
    SAFE_TIME(actor.expiresAt) &&
    Number.isSafeInteger(actor.writableUntil) &&
    actor.writableUntil <= actor.expiresAt &&
    uuid(actor.id) &&
    uuid(actor.sessionId) &&
    typeof actor.sessionVersion === "string" &&
    VERSION.test(actor.sessionVersion) &&
    (actor.eligibilityBasis === undefined ||
      actor.eligibilityBasis === "invitation") &&
    (actor.credential === undefined || actor.credential === API_KEY_CREDENTIAL)
  );
}

function validScope(scope) {
  return (
    isPlain(scope) &&
    exactKeys(
      scope,
      ["story", "publications", "revisions"],
      ["artwork", "fonts", "references", "designDraft"],
    ) &&
    (scope.designDraft === undefined || uuid(scope.designDraft)) &&
    (scope.artwork === undefined ||
      stringList(
        scope.artwork,
        (hash) => /^[a-f0-9]{64}$/.test(hash),
        MAX_RENDER_GRANT_READS,
      )) &&
    (scope.fonts === undefined ||
      stringList(
        scope.fonts,
        (hash) => /^[a-f0-9]{64}$/.test(hash),
        MAX_RENDER_GRANT_READS,
      )) &&
    uuid(scope.story) &&
    stringList(
      scope.publications,
      (id) => UUID.test(id),
      MAX_RENDER_GRANT_READS,
    ) &&
    stringList(
      scope.revisions,
      (pair) => PAIR.test(pair),
      MAX_RENDER_GRANT_READS,
    ) &&
    scope.publications.length +
      scope.revisions.length +
      (scope.artwork?.length ?? 0) +
      (scope.fonts?.length ?? 0) <=
      MAX_RENDER_GRANT_READS &&
    // DG-575: only a story of this scope may have its references read.
    (scope.references === undefined ||
      stringList(
        scope.references,
        (root) =>
          scope.publications.includes(root) || scope.revisions.includes(root),
        MAX_RENDER_GRANT_READS,
      ))
  );
}

/** Parsed, checked claims, or null. Expiry and origin are checked by the caller. */
function parseClaims(text, tenantId, origin) {
  let claims;
  let scope = null;
  try {
    claims = JSON.parse(text);
  } catch {
    return null;
  }
  if (
    !isPlain(claims) ||
    !exactKeys(claims, CLAIM_KEYS, ["rev"]) ||
    claims.v !== RENDER_GRANT_VERSION ||
    !uuid(claims.job) ||
    !uuid(claims.story) ||
    claims.origin !== origin ||
    !SAFE_TIME(claims.iat) ||
    !SAFE_TIME(claims.exp) ||
    claims.exp <= claims.iat ||
    claims.exp - claims.iat > MAX_RENDER_GRANT_TTL_MS ||
    !(scope = expandScope(claims.scope)) ||
    scope.story !== claims.story ||
    !validActor(claims.actor, tenantId) ||
    claims.sub !== claims.actor.id ||
    (Object.hasOwn(claims, "rev") &&
      (!uuid(claims.rev) ||
        !scope.revisions.includes(`${claims.story}/${claims.rev}`)))
  )
    return null;
  return { ...claims, scope };
}

class GrantRefusal extends Error {
  constructor(status, code, message, reason) {
    super(message);
    this.status = status;
    this.code = code;
    this.reason = reason;
  }
}
const refuse = {
  ambiguous: (reason) =>
    new GrantRefusal(400, "invalid-request", "Invalid request.", reason),
  combined: () =>
    new GrantRefusal(
      400,
      "invalid-request",
      "A render grant cannot be combined with a session or another credential.",
      "combined-credential",
    ),
  invalid: (reason) =>
    new GrantRefusal(
      401,
      "authentication-required",
      "Authentication is required.",
      reason,
    ),
  scope: (reason) =>
    new GrantRefusal(
      403,
      "forbidden",
      "The render grant does not allow this request.",
      reason,
    ),
  unavailable: (reason) =>
    new GrantRefusal(
      503,
      "service-unavailable",
      "Managed services are unavailable.",
      reason,
    ),
};

/**
 * `createRenderGrants({ keys, tenantId, origin, store, clock?, ttlMs? })`: `keys` the parsed
 * ATLAS_CURSOR_KEYS keyring, `tenantId` and `origin` the deployment's (identity config),
 * `store` the managed store (`read(fn)`), used only to recheck the requester's credential.
 *
 * - `mint({ jobId, actor, manifest, revisionId?, deadlineMs? })` → `{ grant, expiresAt }`, where
 *   `actor` is the requester's authenticated actor and `manifest` the story manifest read AS that
 *   actor (render-jobs.mjs `createRequesterReader`); `revisionId` makes it a revision grant (see
 *   the module comment) and must be `manifest.revisionId`. Throws TypeError on any invalid input, and
 *   IdentityError `authentication-required` (401) when the actor's evidence has expired.
 * - `verify({ grant, method, target, host, origin })` → `{ claims, actor, allowsSession }`:
 *   the checks of `admitRenderGrant` without a request (tests and the gate).
 * - `end(jobId)`: best effort, this process only: a job whose result arrived refuses its grant
 *   from now on, on this replica.
 */
export function createRenderGrants({
  keys,
  tenantId,
  origin,
  store,
  clock = Date.now,
} = {}) {
  const publicOrigin = canonicalOrigin(origin);
  if (!uuid(tenantId) || !publicOrigin || typeof store?.read !== "function")
    throw new Error("Render grants require a tenant, origin and store.");
  const seal = createRenderGrantSeal(keys);
  const host = new URL(publicOrigin).host;
  const ended = new Map();
  const forgetEnded = (now) => {
    for (const [job, until] of ended) if (until <= now) ended.delete(job);
  };

  function mint({
    jobId,
    actor,
    manifest,
    revisionId,
    deadlineMs = 60_000,
  } = {}) {
    if (!uuid(jobId)) throw new TypeError("Invalid render grant job.");
    // A revision grant draws the root of the manifest it is minted from, nothing else.
    if (
      revisionId !== undefined &&
      (!uuid(revisionId) || revisionId !== manifest?.revisionId)
    )
      throw new TypeError("Invalid render grant revision.");
    if (
      !Number.isSafeInteger(deadlineMs) ||
      deadlineMs < 1000 ||
      deadlineMs + 30_000 > MAX_RENDER_GRANT_TTL_MS
    )
      throw new TypeError("Invalid render grant deadline.");
    const snapshot = actorSnapshot(actor, tenantId);
    const scope = renderReadScope(manifest);
    if (
      Array.isArray(scope?.publications) &&
      Array.isArray(scope?.revisions) &&
      scope.publications.length +
        scope.revisions.length +
        (scope.artwork?.length ?? 0) +
        (scope.fonts?.length ?? 0) >
        MAX_RENDER_GRANT_READS
    )
      throw new RenderJobError("render-scope-too-large", 413);
    if (!validScope(scope)) throw new TypeError("Invalid render grant scope.");
    const now = clock();
    // Never longer than the requester's own evidence: the grant would fail there anyway.
    const exp = Math.min(
      now + Math.min(RENDER_GRANT_TTL_MS, deadlineMs + 30_000),
      snapshot.expiresAt,
    );
    // An actor whose evidence ran out is a person to authenticate again, as everywhere else in
    // the managed server (`recheckSession`, `recheckApiKey`): 401, not a server fault.
    if (!(exp > now)) throw new IdentityError("authentication-required");
    const claims = JSON.stringify({
      v: RENDER_GRANT_VERSION,
      job: jobId,
      sub: snapshot.id,
      story: scope.story,
      origin: publicOrigin,
      iat: now,
      exp,
      scope: compactScope(scope),
      actor: snapshot,
      ...(revisionId === undefined ? {} : { rev: revisionId }),
    });
    // Too many readable parts for one grant: a client error the job route answers
    // as 413, never a truncated scope.
    const grant = seal.seal({ tenantId, origin: publicOrigin, claims });
    if (grant.length > MAX_RENDER_GRANT_CHARS)
      throw new RenderJobError("render-scope-too-large", 413);
    return Object.freeze({ grant, expiresAt: exp });
  }

  /** The request-independent checks; throws GrantRefusal. */
  async function verify({
    grant,
    method,
    target,
    host: requestHost,
    origin: requestOrigin,
  }) {
    const text = seal.open({ tenantId, origin: publicOrigin, sealed: grant });
    const claims =
      text === null ? null : parseClaims(text, tenantId, publicOrigin);
    if (!claims) throw refuse.invalid("unreadable");
    const now = clock();
    if (claims.iat > now + CLOCK_SKEW_MS) throw refuse.invalid("not-yet-valid");
    if (now >= claims.exp) throw refuse.invalid("expired");
    forgetEnded(now);
    if (ended.has(claims.job)) throw refuse.invalid("job-ended");
    if (requestHost !== host) throw refuse.invalid("host");
    if (requestOrigin !== undefined && requestOrigin !== publicOrigin)
      throw refuse.invalid("origin");
    if (method !== "GET") throw refuse.scope("method");
    // Origin-form only: the request line names a path on this server, never a URL.
    if (typeof target !== "string" || !target.startsWith("/"))
      throw refuse.scope("path");
    const allowsSession = target === "/api/session";
    // A revision grant reads its story's manifest only as the print page's `&draft` read.
    if (
      claims.rev !== undefined &&
      target.startsWith(`/api/v1/stories/${claims.story}/manifest`) &&
      target !==
        `/api/v1/stories/${claims.story}/manifest?view=${REVISION_GRANT_VIEW}`
    )
      throw refuse.scope("path");
    if (
      !allowsSession &&
      !CATALOG_IMAGE.test(target) &&
      !renderScopeAllowlist(claims.scope, { origin: publicOrigin }).allows(
        method,
        target,
      )
    )
      throw refuse.scope("path");
    // Read-only from the start: writableUntil before issue, never past the grant's expiry.
    // The groups come from the credential row the recheck reads (see `groupDigest`).
    const { groups: sealedGroups, ...sealedActor } = claims.actor;
    const rechecked = Object.freeze({
      ...sealedActor,
      groupIds: Object.freeze([]),
      expiresAt: Math.min(claims.actor.expiresAt, claims.exp),
      writableUntil: Math.min(
        claims.actor.writableUntil,
        claims.iat - 1,
        claims.actor.expiresAt,
        claims.exp,
      ),
    });
    const credentialRows = [];
    try {
      await store.read((tx) =>
        recheckCredential(
          {
            ...recordingCredentialReads(tx, credentialRows),
            subjects: {
              ...tx.subjects,
              // A person deleted since minting is a definitive denial, not an outage.
              get: async (id) => {
                const subject = await tx.subjects.get(id);
                if (!subject)
                  throw new IdentityError("authentication-required");
                return subject;
              },
            },
          },
          rechecked,
          clock(),
        ),
      );
    } catch (error) {
      // A definitive denial of the person or credential is 401; an outage is 503.
      if (
        error?.code === "authentication-required" ||
        error?.code === "not-found"
      )
        throw refuse.invalid("person");
      throw refuse.unavailable("recheck-failed");
    }
    // The recheck read exactly one valid row of the credential the grant names. Its stored
    // groups must be the ones sealed at minting: a newer directory check that changed them
    // (or any other row) refuses the request, as a changed person would be.
    const stored =
      credentialRows.length === 1
        ? credentialRows[0]?.eligibilityGroupIds
        : undefined;
    if (
      !stringList(stored, (id) => id.length <= 64, MAX_ACTOR_GROUPS) ||
      groupDigest(stored) !== sealedGroups
    )
      throw refuse.invalid("groups");
    const actor = Object.freeze({
      ...rechecked,
      groupIds: Object.freeze([...stored]),
    });
    return { claims, actor, allowsSession };
  }

  return Object.freeze({
    origin: publicOrigin,
    mint,
    verify,
    end(jobId) {
      if (!uuid(jobId)) return;
      const now = clock();
      forgetEnded(now);
      if (ended.size < 10_000) ended.set(jobId, now + MAX_RENDER_GRANT_TTL_MS);
    },
  });
}

/**
 * A revision grant's story manifests (`claims.rev`, see the module comment): only the grant's
 * story in the `revision-live` view, its root pinned to the sealed revision. Anything else is
 * `not-found`, as an unreadable story is. Tests and the render service fakes use it as the
 * admission does.
 */
export function pinnedStoryManifests(manifests, claims) {
  if (typeof manifests?.manifest !== "function")
    throw new TypeError("Pinned story manifests need the manifest service.");
  if (!uuid(claims?.story) || !uuid(claims?.rev))
    throw new TypeError("Pinned story manifests need a revision grant.");
  return Object.freeze({
    manifest: async (input = {}) => {
      if (
        input.documentId !== claims.story ||
        input.view !== REVISION_GRANT_VIEW ||
        input.revisionId !== undefined
      )
        throw new StoreError("not-found");
      return manifests.manifest({ ...input, revisionId: claims.rev });
    },
  });
}

/** The grant-scoped identity: accepts only this request's stand-in, refuses every other use. */
function grantIdentity(base, standIn, actor) {
  const denied = async () => {
    throw new IdentityError("authentication-required");
  };
  return Object.freeze({
    origin: base?.origin,
    health: base?.health,
    async authenticate({ sessionToken } = {}) {
      if (sessionToken !== standIn)
        throw new IdentityError("authentication-required");
      // Directory reads later in this request act as the requester, as for their session.
      setActingPerson(actor.objectId);
      return { ...actor, groupIds: [...actor.groupIds] };
    },
    beginLogin: denied,
    completeLogin: denied,
    csrf: denied,
    authenticateUnsafe: denied,
    assertUnsafe: denied,
    logout: denied,
  });
}

const hasBody = (req) => {
  const length = req.headers["content-length"];
  return Boolean(
    req.headers["transfer-encoding"] ||
    (length !== undefined && Number(length) !== 0),
  );
};

/**
 * The grant gate, called by app.mjs for every request before dispatch. Returns:
 * - null when the request carries no grant (ordinary handling), or when it is a GET or HEAD
 *   of a public static path (the grant is not consulted; static assets are public);
 * - `{ refusal: { status, code, message } }` to answer with the ordinary error body;
 * - `{ dependencies }` for an admitted grant request: the route runs as the requester with
 *   these dependencies (grant-scoped identity, only the reads the grant allows).
 */
export async function admitRenderGrant({
  req,
  res,
  path,
  dependencies,
  logger,
  requestId,
}) {
  const present = req.headersDistinct?.[RENDER_GRANT_HEADER];
  if (present === undefined) return null;
  const log = (entry) =>
    logSafely(logger ?? (() => {}), {
      event: "render-grant",
      requestId,
      ...entry,
    });
  let claims = null;
  try {
    let grant;
    try {
      grant = singleHeader(req, RENDER_GRANT_HEADER);
    } catch {
      throw refuse.ambiguous("repeated-header");
    }
    let cookies;
    try {
      cookies = managedCookies(req);
    } catch {
      throw refuse.ambiguous("ambiguous-cookie");
    }
    if (
      cookies.session !== undefined ||
      cookies.csrf !== undefined ||
      cookies.login !== undefined ||
      req.headersDistinct?.authorization !== undefined
    )
      throw refuse.combined();
    const lower = path.toLowerCase();
    const api = lower === "/api" || lower.startsWith("/api/");
    if (!api) {
      const mcp = lower === "/mcp" || lower.startsWith("/mcp/");
      const health = lower === "/health" || lower.startsWith("/health/");
      const catalogImage = lower.startsWith("/icons/custom/");
      if (
        !mcp &&
        !health &&
        !catalogImage &&
        (req.method === "GET" || req.method === "HEAD")
      )
        return null;
      // Uploaded catalog images are read as the person, like the API reads below.
      if (!catalogImage) throw refuse.scope("not-api");
    }
    if (req.method !== "GET") throw refuse.scope("method");
    if (hasBody(req)) throw refuse.ambiguous("body");
    if (typeof req.url !== "string" || !req.url.startsWith("/"))
      throw refuse.ambiguous("target");
    const grants = dependencies?.renderGrants;
    if (typeof grants?.verify !== "function")
      throw refuse.invalid("unconfigured");
    let host, origin;
    try {
      host = singleHeader(req, "host");
      origin = singleHeader(req, "origin");
    } catch {
      throw refuse.ambiguous("repeated-header");
    }
    const verified = await grants.verify({
      grant,
      method: req.method,
      target: req.url,
      host,
      origin,
    });
    claims = verified.claims;
    const standIn = randomBytes(32).toString("base64url");
    const scoped = {
      identity: grantIdentity(dependencies.identity, standIn, verified.actor),
    };
    for (const name of GRANT_DEPENDENCIES)
      if (dependencies[name] !== undefined) scoped[name] = dependencies[name];
    if (claims.rev !== undefined && scoped.storyManifests !== undefined)
      scoped.storyManifests = pinnedStoryManifests(
        scoped.storyManifests,
        claims,
      );
    bindRenderGrantRequest(req, standIn);
    res.setHeader(RENDER_RESPONSE_HEADER, "grant");
    log({
      outcome: "admitted",
      jobId: claims.job,
      subjectId: claims.sub,
    });
    return { dependencies: Object.freeze(scoped) };
  } catch (error) {
    if (!(error instanceof GrantRefusal)) throw error;
    log({
      outcome: "refused",
      reason: error.reason,
      status: error.status,
      ...(claims ? { jobId: claims.job, subjectId: claims.sub } : {}),
    });
    return {
      refusal: Object.freeze({
        status: error.status,
        code: error.code,
        message: error.message,
      }),
    };
  }
}
