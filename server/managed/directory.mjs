import { createHash } from "node:crypto";
import { clientCredentialsGrant, refreshTokenGrant } from "openid-client";
import { actingPerson } from "./acting-person.mjs";
import { objectIdPattern, requireIdentityConfig } from "./identity-config.mjs";
import {
  DIRECTORY_SIGN_IN_REQUIRED,
  IdentityError,
} from "./identity-errors.mjs";

async function boundedJson(response, maximum, budget) {
  if (!response.ok) throw new IdentityError("identity-unavailable");
  return readBoundedJson(response, maximum, budget);
}
async function readBoundedJson(response, maximum, budget) {
  if (!response.body) throw new IdentityError("identity-unavailable");
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (budget) {
        budget.bytes += value.length;
        if (budget.bytes > budget.maxBytes)
          throw new IdentityError("identity-unavailable");
      }
      if (length > maximum) throw new IdentityError("identity-unavailable");
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally {
    await reader.cancel().catch(() => {});
  }
}

/** The body as bytes, or null when it is longer than `maximum`. */
async function readBoundedBytes(response, maximum) {
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > maximum) return null;
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  } finally {
    await reader.cancel().catch(() => {});
  }
}

/**
 * Evidence version of one user's eligibility under the current membership
 * configuration. Stable across unchanged refreshes; freshness is separate.
 * Identity recomputes it for persisted outage evidence, so any change to the
 * eligibility groups or membership mode invalidates that evidence.
 */
export function eligibilityVersion(
  config,
  objectId,
  groupIds,
  basis = "group",
) {
  if (!ELIGIBILITY_BASES.includes(basis))
    throw new IdentityError("identity-unavailable");
  return createHash("sha256")
    .update(
      JSON.stringify({
        tenantId: config.tenantId,
        objectId,
        userType: "Member",
        accountEnabled: true,
        groupIds,
        membershipMode: config.membershipMode,
        eligibilityGroupIds: config.eligibilityGroupIds,
        // Group evidence keeps its pre-DG-130 version, so existing sessions
        // and keys stay valid; invitation evidence can never stand in for it.
        ...(basis === "invitation" ? { eligibilityBasis: "invitation" } : {}),
      }),
    )
    .digest("hex");
}
/**
 * The two bases of eligibility (DG-130, owner decision 2026-10-11): an
 * enabled member of the tenant who is in a configured eligibility group, or
 * who holds an active Atlas invitation. Evidence on the invitation basis
 * carries `eligibilityBasis: "invitation"`; group evidence carries none.
 */
export const ELIGIBILITY_BASES = Object.freeze(["group", "invitation"]);
/**
 * Basis of persisted evidence (`groupIds`, `identityVersion`) under the
 * CURRENT configuration, or null when it no longer holds: group evidence
 * needs one of the eligibility groups, invitation evidence needs `invited`
 * (an active invitation read from the database now). Any configuration
 * change or tampered row yields null, so callers fail closed.
 */
export function persistedEligibilityBasis(
  config,
  objectId,
  groupIds,
  identityVersion,
  invited,
) {
  if (
    typeof identityVersion !== "string" ||
    !Array.isArray(groupIds) ||
    groupIds.some((id) => typeof id !== "string")
  )
    return null;
  if (
    eligibilityVersion(config, objectId, groupIds) === identityVersion &&
    config.eligibilityGroupIds.some((id) => groupIds.includes(id))
  )
    return "group";
  if (
    invited === true &&
    eligibilityVersion(config, objectId, groupIds, "invitation") ===
      identityVersion
  )
    return "invitation";
  return null;
}
/** Bounded display text of a directory user, or null. */
function directoryText(value, max) {
  return typeof value === "string" &&
    value.isWellFormed() &&
    value.trim().length > 0 &&
    [...value].length <= max &&
    ![...value].some(
      (ch) => ch.codePointAt(0) < 32 || ch.codePointAt(0) === 127,
    )
    ? value
    : null;
}
/** Message bodies: a well-formed, non-blank string of at most `max` units. */
function mailBody(value, max) {
  return (
    typeof value === "string" &&
    value.isWellFormed() &&
    value.trim().length > 0 &&
    value.length <= max
  );
}
export const MAIL_HTML_MAX = 100000;
/**
 * DG-312: the most BCC recipients of one announcement message, so that with
 * the sender (To) no message has more than 100 recipients.
 */
export const BULK_MAIL_BCC_MAX = 99;
// Inline images of an HTML message: PNG only, at most 8 and 1,000,000
// base64 characters together, so a message stays far below Microsoft
// Graph's 4 MB request limit.
const MAIL_IMAGES_MAX = 8,
  MAIL_IMAGE_BYTES_MAX = 1000000,
  imageKeys = ["contentBytes", "contentId", "contentType", "name"],
  imageId = /^[a-z0-9-]{1,64}$/,
  imageName = /^[a-z0-9-]{1,64}\.png$/,
  base64 = /^(?:[A-Za-z0-9+/]{4})+(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
/**
 * Whether `attachments` are valid inline images of an HTML message (the
 * shape and bounds above). Shared with the mail port (mail.mjs, DG-403), so
 * every adapter accepts exactly what the Graph send accepts.
 */
export function inlineImages(attachments) {
  if (!Array.isArray(attachments) || attachments.length > MAIL_IMAGES_MAX)
    return false;
  const ids = new Set();
  let size = 0;
  for (const a of attachments) {
    if (
      !a ||
      typeof a !== "object" ||
      Object.keys(a).sort().join() !== imageKeys.join() ||
      typeof a.name !== "string" ||
      !imageName.test(a.name) ||
      a.contentType !== "image/png" ||
      typeof a.contentId !== "string" ||
      !imageId.test(a.contentId) ||
      ids.has(a.contentId) ||
      typeof a.contentBytes !== "string" ||
      !base64.test(a.contentBytes)
    )
      return false;
    ids.add(a.contentId);
    size += a.contentBytes.length;
  }
  return size <= MAIL_IMAGE_BYTES_MAX;
}
const GRAPH_SCOPE = "https://graph.microsoft.com/";
/**
 * Delegated `Mail.Send` (owner decision 2026-10-11): an administrator sends
 * an invitation email from their own mailbox. Asked for only by the consent
 * sign-in (`signInScope(config, {mail: true})`), never by an ordinary one,
 * and redeemed separately from the held refresh token (`sendMail`).
 */
export const MAIL_SEND_SCOPE = `${GRAPH_SCOPE}Mail.Send`;
/**
 * Delegated `User.ReadBasic.All`: colleagues' basic profiles, which people
 * search, sharing with a person and invitations read. Never asked for at
 * sign-in, because a tenant may reserve it for administrator approval and
 * would then stop everyone else at the door (the organization's tenant, 2026-10-12). It is
 * redeemed separately from the held refresh token, so it works for exactly
 * the people who hold it (their own consent, or an administrator's).
 */
export const PROFILES_SCOPE = `${GRAPH_SCOPE}User.ReadBasic.All`;
/**
 * The scope of the sign-in request. Directory access `application` asks for
 * the ID token only; `delegated` also asks for a Microsoft Graph token of
 * the person (User.Read: their own profile and group IDs) and a refresh
 * token (offline_access), which the directory holds in memory; all of these
 * are low-risk permissions a person may consent to themselves. `mail: true`
 * (the consent sign-in, delegated only) adds `Mail.Send`; refreshes of the
 * held sign-in token always use the ordinary scope.
 */
export function signInScope(config, { mail = false } = {}) {
  if (config.directoryAccess !== "delegated") return "openid profile";
  return [
    "openid",
    "profile",
    "offline_access",
    `${GRAPH_SCOPE}User.Read`,
    ...(mail === true ? [MAIL_SEND_SCOPE] : []),
  ].join(" ");
}
// Entra's answers to a refresh-token grant that signing in again (with the
// consent sign-in) resolves: missing consent (AADSTS65001 arrives as
// invalid_grant), multi-factor or other interaction, an expired grant.
const CONSENT_ERRORS = new Set([
  "invalid_grant",
  "interaction_required",
  "consent_required",
  "login_required",
]);
// A deliverable address as Graph accepts it in `toRecipients`.
const ADDRESS = /^[^\s@]{1,64}@[^\s@]{1,255}$/;
const mailAddress = (value) => {
  const text = directoryText(value, 320);
  return text !== null && ADDRESS.test(text) ? text : null;
};
// Whether the scope Entra reports for a token covers one Graph `scope`, by
// its full or short name. A token reporting no scope is taken as granted.
const grantsScope = (reported, scope) =>
  typeof reported !== "string" ||
  reported
    .split(" ")
    .some((item) =>
      [scope.slice(GRAPH_SCOPE.length), scope]
        .map((name) => name.toLowerCase())
        .includes(item.toLowerCase()),
    );
/** Most people whose Graph tokens one process holds (delegated access). */
export const MAX_HELD_TOKENS = 10000;
// Pause after a failed refresh that Entra did not refuse (network, timeout).
export const REFRESH_RETRY_MS = 30000;
const MAX_TOKEN_LENGTH = 16384;
// A guest's user principal name carries `#EXT#`; a basic profile (User.ReadBasic.All)
// has no userType, so delegated access recognizes guests by name.
const guestName = (value) =>
  typeof value?.userPrincipalName !== "string" ||
  !value.userPrincipalName.length ||
  value.userPrincipalName.includes("#EXT#");
/**
 * Longest Graph `$skiptoken` a search continuation carries. The token ends
 * up inside a public cursor (at most 4096 characters, cursors.mjs) next to
 * the folder service's binding; a longer token fails closed rather than
 * overflowing it.
 */
export const MAX_SEARCH_SKIPTOKEN = 1536;
const validSkiptoken = (value) =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= MAX_SEARCH_SKIPTOKEN &&
  /^[\x21-\x7e]+$/.test(value);
export function createEntraDirectory({
  config,
  getOidcConfiguration,
  fetch: transport = globalThis.fetch,
  clock = Date.now,
  // Delegated access only: durable sealed custody of each person's refresh
  // token (held-token-vault.mjs); absent, tokens live in this process only.
  vault = null,
}) {
  requireIdentityConfig(config);
  if (
    vault !== null &&
    ["load", "save", "rotate", "remove"].some(
      (name) => typeof vault[name] !== "function",
    )
  )
    throw new IdentityError("identity-unavailable");
  // Group search and group inspection need a declared group read permission
  // on top of enabled search (identity-config.mjs); people search does not.
  const groupsEnabled =
    config.search.enabled && config.search.groupReadPermission !== null;
  // Directory access `delegated` (owner decision 2026-10-11): Graph is read
  // with the signed-in person's own token, never with the application's.
  const delegated = config.directoryAccess === "delegated";
  let token;
  let tokenUntil = 0;
  // The application's own token. Delegated access uses it only to prove at
  // readiness that the tenant accepts the client secret, never for Graph.
  async function applicationToken() {
    if (token && clock() < tokenUntil) return token;
    const result = await clientCredentialsGrant(await getOidcConfiguration(), {
      scope: "https://graph.microsoft.com/.default",
    });
    if (
      typeof result.access_token !== "string" ||
      !result.access_token ||
      !Number.isFinite(result.expires_in) ||
      result.expires_in <= 30
    )
      throw new IdentityError("identity-unavailable");
    token = result.access_token;
    tokenUntil = clock() + Math.min(result.expires_in - 30, 3600) * 1000;
    return token;
  }
  async function withinDeadline(fn, budget) {
    if (!budget) return fn();
    const ms = budget.deadline - clock();
    if (ms <= 0) throw new IdentityError("identity-unavailable");
    let timer;
    try {
      return await Promise.race([
        fn(),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            budget.controller.abort();
            reject(new IdentityError("identity-unavailable"));
          }, ms);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  // Delegated access: each signed-in person's Graph access and refresh
  // token, in this process for at most one absolute session after their
  // sign-in (never logged or returned). With a `vault` (owner decision
  // 2026-10-21, "keep directory link"; held-token-vault.mjs) the refresh
  // token alone is also kept sealed in the database, so after a restart or
  // on another replica it is loaded and redeemed again. Without one, a
  // restart or another replica holds none; checks that need one then fail
  // closed.
  const held = new Map();
  const vaulted = delegated && vault ? vault : null;
  // Per person, with a vault: the database write in flight (one person's
  // writes run in order and a load waits for them) and the load in flight
  // (one per person; a sign-in or release meanwhile cancels its result).
  const writing = new Map();
  const loading = new Map();
  const tokenValue = (value) =>
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_TOKEN_LENGTH;
  /** Queues one vault write of a person; the promise never rejects. */
  function write(id, operation) {
    const next = (writing.get(id) ?? Promise.resolve())
      .then(operation)
      .catch(() => {});
    writing.set(id, next);
    next.then(() => {
      if (writing.get(id) === next) writing.delete(id);
    });
    return next;
  }
  function cancelLoad(id) {
    const pending = loading.get(id);
    if (pending) pending.cancelled = true;
    loading.delete(id);
  }
  function put(id, entry) {
    held.delete(id);
    // Oldest first: Map order is insertion order.
    while (held.size >= MAX_HELD_TOKENS) held.delete(held.keys().next().value);
    held.set(id, entry);
  }
  /**
   * Holds the token response of one person's sign-in (delegated only). With
   * a vault it also stores the refresh token, replacing any earlier sign-in's
   * row, or removes that row when this sign-in carries none; the returned
   * promise settles when that is done and never rejects (best effort: a
   * failed store removes the row rather than leave an older one).
   */
  function hold(objectId, tokens) {
    if (!delegated) return;
    if (
      typeof objectId !== "string" ||
      !objectIdPattern.test(objectId) ||
      !tokenValue(tokens?.access_token) ||
      !Number.isFinite(tokens.expires_in) ||
      tokens.expires_in <= 30 ||
      (tokens.refresh_token !== undefined && !tokenValue(tokens.refresh_token))
    )
      throw new IdentityError("identity-unavailable");
    const id = objectId.toLowerCase();
    cancelLoad(id);
    const entry = {
      accessToken: tokens.access_token,
      accessUntil: clock() + Math.min(tokens.expires_in - 30, 3600) * 1000,
      refreshToken: tokens.refresh_token ?? null,
      holdUntil: clock() + config.absoluteSessionMs,
      retryAt: 0,
      refreshing: null,
    };
    put(id, entry);
    if (!vaulted) return;
    const { refreshToken, holdUntil } = entry;
    return write(id, async () => {
      try {
        if (refreshToken === null) await vaulted.remove(id);
        else await vaulted.save(id, { refreshToken, holdUntil });
      } catch {
        await vaulted.remove(id);
      }
    });
  }
  /**
   * Forgets one person's held tokens (sign-out, revocation), here and, with
   * a vault, in the database, whatever this process held. The returned
   * promise (vault only) settles when the row is gone or the removal failed;
   * it never rejects.
   */
  function release(objectId) {
    if (typeof objectId !== "string") return;
    const id = objectId.toLowerCase();
    held.delete(id);
    cancelLoad(id);
    if (!vaulted || !objectIdPattern.test(id)) return;
    return write(id, () => vaulted.remove(id));
  }
  /**
   * Forgets one held sign-in: here if it is still the held one, and its own
   * row (never a later sign-in's) in the vault.
   */
  function forget(id, entry) {
    if (held.get(id) === entry) held.delete(id);
    if (vaulted)
      write(id, () => vaulted.remove(id, { holdUntil: entry.holdUntil }));
  }
  /**
   * The held entry of one person, or null: from memory, or (vault) loaded
   * once from the database and held again with no access token yet. A
   * stored row whose hold has ended, or that this server cannot open, is
   * none. A failed load throws `identity-unavailable`.
   */
  async function entryFor(objectId, budget) {
    const entry = held.get(objectId);
    if (entry) return entry;
    if (
      !vaulted ||
      typeof objectId !== "string" ||
      !objectIdPattern.test(objectId)
    )
      return null;
    let pending = loading.get(objectId);
    if (!pending) {
      const load = { cancelled: false };
      load.promise = (async () => {
        try {
          await writing.get(objectId);
          if (load.cancelled) return held.get(objectId) ?? null;
          const stored = await vaulted.load(objectId);
          if (load.cancelled || held.has(objectId))
            return held.get(objectId) ?? null;
          if (
            stored === null ||
            !tokenValue(stored?.refreshToken) ||
            !Number.isFinite(stored.holdUntil) ||
            clock() >= stored.holdUntil
          )
            return null;
          const loaded = {
            accessToken: null,
            accessUntil: 0,
            refreshToken: stored.refreshToken,
            // The row's own sign-in (its generation in the vault).
            holdUntil: stored.holdUntil,
            retryAt: 0,
            refreshing: null,
          };
          put(objectId, loaded);
          return loaded;
        } catch (error) {
          throw new IdentityError("identity-unavailable", { cause: error });
        } finally {
          if (loading.get(objectId) === load) loading.delete(objectId);
        }
      })();
      loading.set(objectId, load);
      pending = load;
    }
    return withinDeadline(() => pending.promise, budget);
  }
  /**
   * A current Graph access token of one person, refreshed once when it has
   * expired, or null when none is held. Entra's refusal of the refresh
   * token (invalid_grant) or a malformed answer forgets the person; any
   * other failure keeps the refresh token for a retry after a pause. It
   * never decides eligibility (callers treat null as an outage, or, for
   * the acting person with nothing held any more, as a sign-in to repeat).
   */
  async function heldBearer(objectId, budget) {
    // A failed vault load throws `identity-unavailable` (an outage).
    const entry = await entryFor(objectId, budget);
    if (!entry) return null;
    if (clock() >= entry.holdUntil) {
      forget(objectId, entry);
      return null;
    }
    if (clock() < entry.accessUntil) return entry.accessToken;
    if (entry.refreshToken === null) {
      held.delete(objectId);
      return null;
    }
    if (clock() < entry.retryAt) return null;
    entry.refreshing ??= (async () => {
      try {
        const result = await refreshTokenGrant(
          await getOidcConfiguration(),
          entry.refreshToken,
          { scope: signInScope(config) },
        );
        if (
          !tokenValue(result?.access_token) ||
          !Number.isFinite(result.expires_in) ||
          result.expires_in <= 30 ||
          (result.refresh_token !== undefined &&
            !tokenValue(result.refresh_token))
        )
          throw new IdentityError("identity-unavailable");
        if (held.get(objectId) !== entry) return null;
        entry.accessToken = result.access_token;
        entry.accessUntil =
          clock() + Math.min(result.expires_in - 30, 3600) * 1000;
        if (
          result.refresh_token !== undefined &&
          result.refresh_token !== entry.refreshToken
        ) {
          entry.refreshToken = result.refresh_token;
          // Entra rotated it: the stored row of this sign-in follows (an
          // update only, so a row removed meanwhile stays removed).
          const { refreshToken, holdUntil } = entry;
          if (vaulted)
            await write(objectId, () =>
              vaulted.rotate(objectId, { refreshToken, holdUntil }),
            );
        }
        return entry.accessToken;
      } catch (error) {
        if (held.get(objectId) === entry) {
          if (
            error instanceof IdentityError ||
            error?.error === "invalid_grant"
          )
            forget(objectId, entry);
          else entry.retryAt = clock() + REFRESH_RETRY_MS;
        }
        return null;
      } finally {
        entry.refreshing = null;
      }
    })();
    return withinDeadline(() => entry.refreshing, budget);
  }
  /**
   * A Microsoft Graph token with one extra delegated `scope` for one
   * person, redeemed from their held refresh token with a separate grant
   * whose scope is that permission only (Entra refresh tokens are
   * multi-scope; consent lives at Entra) and kept on the held entry under
   * `slot` until it expires. Unlike `heldBearer` it never disturbs the held
   * sign-in tokens: any refusal leaves them as they are. No held or stored
   * token (none since a restart or on another replica without a vault, a
   * hold that ended, Entra's refusal of the sign-in token) is `missing`;
   * Entra answering that consent or interaction is missing is
   * `consent-required`; anything else is `identity-unavailable`.
   */
  async function scopedBearer(objectId, budget, scope, slot, missing) {
    const entry = await entryFor(objectId, budget);
    if (!entry || clock() >= entry.holdUntil || entry.refreshToken === null)
      throw new IdentityError(missing);
    if (entry[slot] && clock() < entry[slot].until) return entry[slot].token;
    const pending = `${slot}Refreshing`;
    entry[pending] ??= (async () => {
      try {
        const result = await refreshTokenGrant(
          await getOidcConfiguration(),
          entry.refreshToken,
          { scope },
        );
        if (
          !tokenValue(result?.access_token) ||
          !Number.isFinite(result.expires_in) ||
          result.expires_in <= 30
        )
          throw new IdentityError("identity-unavailable");
        if (!grantsScope(result.scope, scope))
          throw new IdentityError("consent-required");
        // A sign-in that replaced the entry meanwhile starts its own cache.
        if (held.get(objectId) === entry)
          entry[slot] = {
            token: result.access_token,
            until: clock() + Math.min(result.expires_in - 30, 3600) * 1000,
          };
        return result.access_token;
      } catch (error) {
        if (error instanceof IdentityError) throw error;
        if (CONSENT_ERRORS.has(error?.error))
          throw new IdentityError("consent-required", { cause: error });
        throw new IdentityError("identity-unavailable", { cause: error });
      } finally {
        entry[pending] = null;
      }
    })();
    return withinDeadline(() => entry[pending], budget);
  }
  /**
   * The invitation email's `Mail.Send` token (`scopedBearer`); its
   * `consent-required`, also when no sign-in token is held, is fixed by the
   * consent sign-in.
   */
  const mailBearer = (objectId, budget) =>
    scopedBearer(objectId, budget, MAIL_SEND_SCOPE, "mail", "consent-required");
  /**
   * The colleague-profile token of one person (`PROFILES_SCOPE`), or null
   * when they do not hold that permission or it cannot be redeemed now:
   * callers treat null as an outage, never as an answer about anyone. When
   * Atlas holds and stores no Microsoft sign-in for the person at all, it
   * throws `directory-sign-in-required`: signing in again restores it.
   */
  async function profilesBearer(objectId, budget) {
    try {
      return await scopedBearer(
        objectId,
        budget,
        PROFILES_SCOPE,
        "profiles",
        DIRECTORY_SIGN_IN_REQUIRED,
      );
    } catch (error) {
      if (error?.code === DIRECTORY_SIGN_IN_REQUIRED) throw error;
      return null;
    }
  }
  /**
   * The bearer of one search or administration operation: the
   * application's own token, or (delegated) the colleague-profile token of
   * the person the request acts as, kept on the budget for the whole
   * operation. Nobody, or no such token, fails closed
   * (`directory-sign-in-required` when no sign-in of the acting person is
   * held or stored at all).
   */
  async function operationBearer(budget) {
    if (!delegated) return withinDeadline(applicationToken, budget);
    if (budget.bearer === undefined) {
      const acting = actingPerson();
      budget.bearer =
        acting === null ? null : await profilesBearer(acting, budget);
    }
    if (typeof budget.bearer !== "string")
      throw new IdentityError("identity-unavailable");
    return budget.bearer;
  }
  /**
   * The sign-in eligibility check of one user. `invited: true` (the caller
   * read an active Atlas invitation from the database) admits an enabled
   * member of the tenant outside every eligibility group; guests, disabled
   * accounts and unknown users are refused either way.
   */
  async function inspect(objectId, budget, { invited = false } = {}) {
    if (typeof objectId !== "string" || !objectIdPattern.test(objectId))
      throw new IdentityError("authentication-required");
    objectId = objectId.toLowerCase();
    // Evidence time is taken before the first directory request, so a
    // revocation recorded while this check is in flight is never older than
    // the evidence it is compared with (sign-in race, touch marker).
    const verifiedAt = clock();
    const controller = budget?.controller ?? new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      Math.max(
        1,
        Math.min(
          config.networkTimeoutMs,
          (budget?.deadline ?? Infinity) - clock(),
        ),
      ),
    );
    try {
      // Delegated access: the person's own held token answers for the
      // person, outside any request (sign-in, session and key checks) or in
      // their own; inside someone else's request their token is never used,
      // and the acting person's colleague-profile token reads a basic
      // profile only (profileEvidence).
      let bearer;
      if (!delegated) bearer = await withinDeadline(applicationToken, budget);
      else {
        const acting = actingPerson();
        bearer =
          acting === null || acting === objectId
            ? await heldBearer(objectId, budget)
            : null;
        if (bearer === null) {
          const other = await actingBearer(objectId, budget);
          // The acting person asking about themselves with no sign-in held
          // or stored (none, refused by Entra, or its hold ended) signs in
          // again; nobody acting, or a held token that cannot be redeemed
          // now, is an outage.
          if (other === null)
            throw new IdentityError(
              acting === objectId && !held.has(objectId)
                ? DIRECTORY_SIGN_IN_REQUIRED
                : "identity-unavailable",
            );
          return await profileEvidence(
            objectId,
            other,
            controller.signal,
            budget,
            invited,
            verifiedAt,
          );
        }
      }
      const send = (url, init = {}) =>
        transport(url, {
          ...init,
          headers: {
            Authorization: `Bearer ${bearer}`,
            Accept: "application/json",
            ...init.headers,
          },
          redirect: "error",
          signal: controller.signal,
        });
      const request = (url) =>
        withinDeadline(
          async () =>
            boundedJson(await send(url), config.maxGraphResponseBytes, budget),
          budget,
        );
      // G-REVOCATION: only definitive directory answers are a loss of
      // eligibility (revocation); anything malformed, missing or failed is an
      // outage. Eligibility is decided before any enumeration or display check
      // so their bounds can never turn a definitive "no" into an outage.
      const user = await withinDeadline(async () => {
        const response = await send(
          delegated
            ? "https://graph.microsoft.com/v1.0/me?$select=id,userType,displayName,userPrincipalName"
            : `https://graph.microsoft.com/v1.0/users/${objectId}?$select=id,userType,accountEnabled,displayName`,
        );
        if (!delegated && response.status === 404) {
          // Deleted or never in this tenant, stated by Graph's own error code.
          const body = await readBoundedJson(
            response,
            config.maxGraphResponseBytes,
            budget,
          ).catch(() => null);
          throw new IdentityError(
            body?.error?.code === "Request_ResourceNotFound"
              ? "authentication-required"
              : "identity-unavailable",
          );
        }
        return boundedJson(response, config.maxGraphResponseBytes, budget);
      }, budget);
      if (delegated) {
        if (delegatedGuest(user, objectId))
          throw new IdentityError("authentication-required");
      } else {
        if (
          !user ||
          typeof user.id !== "string" ||
          user.id.toLowerCase() !== objectId ||
          !["Member", "Guest"].includes(user.userType) ||
          typeof user.accountEnabled !== "boolean"
        )
          throw new IdentityError("identity-unavailable");
        if (user.userType !== "Member" || user.accountEnabled !== true)
          throw new IdentityError("authentication-required");
      }
      // Bounded complete group evidence, which also decides eligibility.
      // Graph lists another user's transitive memberships under User.Read.All
      // alone (direct memberOf needs Directory.Read.All); the targeted
      // checkMemberGroups would add GroupMember.Read.All, so it is not used.
      // Any bound or failure here is an outage, also for an ineligible user.
      const groups = await membershipGroups(
        objectId,
        config.membershipMode === "direct",
        request,
        delegated,
      );
      const groupIds = [...groups].sort();
      // A complete listing without an approved group under the configured
      // mode is definitive (for example only nested membership in direct
      // mode), unless an active invitation admits the person (DG-130).
      const inGroup = config.eligibilityGroupIds.some((id) => groups.has(id));
      if (!inGroup && invited !== true)
        throw new IdentityError("authentication-required");
      const basis = inGroup ? "group" : "invitation";
      if (
        typeof user.displayName !== "string" ||
        user.displayName.length > 256 ||
        [...user.displayName].some(
          (character) =>
            character.codePointAt(0) < 32 || character.codePointAt(0) === 127,
        )
      )
        throw new IdentityError("identity-unavailable");
      if (
        budget &&
        (clock() >= budget.deadline || budget.controller.signal.aborted)
      )
        throw new IdentityError("identity-unavailable");
      return {
        tenantId: config.tenantId,
        objectId,
        displayName: user.displayName,
        groupIds,
        eligible: true,
        complete: true,
        identityVersion: eligibilityVersion(config, objectId, groupIds, basis),
        ...(basis === "invitation" ? { eligibilityBasis: "invitation" } : {}),
        verifiedAt,
        expiresAt: verifiedAt + config.evidenceMaxAgeMs,
      };
    } catch (error) {
      if (error instanceof IdentityError) throw error;
      throw new IdentityError("identity-unavailable");
    } finally {
      clearTimeout(timer);
    }
  }
  /**
   * Whether the delegated `/me` answer is a guest. Graph names the owner of
   * the token, so a token of anyone else can never stand in for the person.
   * userType may be absent; the user principal name then decides.
   * accountEnabled is not read: a disabled account obtains and refreshes no
   * token. Anything malformed is an outage.
   */
  function delegatedGuest(user, objectId) {
    if (
      !user ||
      typeof user.id !== "string" ||
      user.id.toLowerCase() !== objectId ||
      (user.userType != null && !["Member", "Guest"].includes(user.userType)) ||
      (user.userType == null && typeof user.userPrincipalName !== "string")
    )
      throw new IdentityError("identity-unavailable");
    return (
      user.userType === "Guest" || (user.userType == null && guestName(user))
    );
  }
  /**
   * The delegated token that may read someone else's basic profile: the
   * operation's own (search), or the colleague-profile token of the person
   * the request acts as. Null for nobody, for a person without that
   * permission, or when the person asked about is the acting person (their
   * own evidence never comes from a basic profile).
   */
  async function actingBearer(objectId, budget) {
    if (typeof budget?.bearer === "string") return budget.bearer;
    const acting = actingPerson();
    return acting === null || acting === objectId
      ? null
      : profilesBearer(acting, budget);
  }
  /**
   * Delegated evidence of someone other than the acting person, from their
   * basic profile (User.ReadBasic.All): they exist in the tenant and are not
   * a guest. Groups and account state are not readable this way, so it is
   * marked `profileOnly` and eligibility is decided again at that person's
   * own sign-in. It never backs a session or an API key.
   */
  async function profileEvidence(
    objectId,
    bearer,
    signal,
    budget,
    invited,
    verifiedAt,
  ) {
    const user = await withinDeadline(async () => {
      const response = await transport(
        `https://graph.microsoft.com/v1.0/users/${objectId}?$select=id,displayName,userPrincipalName`,
        {
          headers: {
            Authorization: `Bearer ${bearer}`,
            Accept: "application/json",
          },
          redirect: "error",
          signal,
        },
      );
      if (response.status === 404) {
        const body = await readBoundedJson(
          response,
          config.maxGraphResponseBytes,
          budget,
        ).catch(() => null);
        throw new IdentityError(
          body?.error?.code === "Request_ResourceNotFound"
            ? "authentication-required"
            : "identity-unavailable",
        );
      }
      return boundedJson(response, config.maxGraphResponseBytes, budget);
    }, budget);
    if (
      !user ||
      typeof user.id !== "string" ||
      user.id.toLowerCase() !== objectId ||
      typeof user.userPrincipalName !== "string"
    )
      throw new IdentityError("identity-unavailable");
    if (guestName(user)) throw new IdentityError("authentication-required");
    const displayName = directoryText(user.displayName, 256);
    if (
      displayName === null ||
      (budget &&
        (clock() >= budget.deadline || budget.controller.signal.aborted))
    )
      throw new IdentityError("identity-unavailable");
    const basis = invited === true ? "invitation" : "group";
    return {
      tenantId: config.tenantId,
      objectId,
      displayName,
      groupIds: [],
      eligible: true,
      complete: true,
      profileOnly: true,
      identityVersion: eligibilityVersion(config, objectId, [], basis),
      ...(basis === "invitation" ? { eligibilityBasis: "invitation" } : {}),
      verifiedAt,
      expiresAt: verifiedAt + config.evidenceMaxAgeMs,
    };
  }
  /**
   * Complete group IDs of one user from Graph `memberOf` (direct) or
   * `transitiveMemberOf`, each page read through `request` (bounded JSON
   * of one URL). Without a group read permission Graph still returns each
   * group's `@odata.type` and `id`, which is all this reads. Pagination
   * stays on the exact Graph host and membership path; a repeated link, a
   * malformed entry or any page/result bound is an outage.
   */
  async function membershipGroups(objectId, direct, request, me = false) {
    // `me`: the delegated listing of the token's own person (User.Read).
    const path = `/v1.0/${me ? "me" : `users/${objectId}`}/${direct ? "memberOf" : "transitiveMemberOf"}`;
    // Only IDs, in the largest page Graph serves: a person in hundreds of
    // groups is one small page instead of several full ones.
    let next = `https://graph.microsoft.com${path}?$select=id&$top=999`;
    const visited = new Set();
    const groups = new Set();
    let pages = 0,
      results = 0;
    while (next) {
      const url = new URL(next);
      if (
        url.origin !== "https://graph.microsoft.com" ||
        url.pathname !== path ||
        url.username ||
        url.password ||
        url.hash ||
        [...url.searchParams.keys()].some(
          (key) => !["$skiptoken", "$top", "$select"].includes(key),
        ) ||
        visited.has(url.href) ||
        ++pages > config.maxGraphPages
      )
        throw new IdentityError("identity-unavailable");
      visited.add(url.href);
      const page = await request(url.href);
      if (!page || !Array.isArray(page.value))
        throw new IdentityError("identity-unavailable");
      for (const entry of page.value) {
        if (
          ++results > config.maxGraphResults ||
          !entry ||
          typeof entry.id !== "string" ||
          !objectIdPattern.test(entry.id) ||
          typeof entry["@odata.type"] !== "string"
        )
          throw new IdentityError("identity-unavailable");
        if (entry["@odata.type"] === "#microsoft.graph.group")
          groups.add(entry.id.toLowerCase());
      }
      next = page["@odata.nextLink"];
      if (
        next !== undefined &&
        (typeof next !== "string" || !next || next.length > 8192)
      )
        throw new IdentityError("identity-unavailable");
    }
    return groups;
  }
  /**
   * Transitive membership of one user in the configured eligibility groups,
   * from the complete transitive listing (User.Read.All). True when any
   * holds; a malformed or unbounded listing is an outage.
   */
  async function inEligibilityGroup(objectId, budget) {
    if (clock() >= budget.deadline)
      throw new IdentityError("identity-unavailable");
    // Delegated access cannot read another person's groups (that needs
    // User.Read.All): administration shows no group access for anyone.
    if (delegated) return false;
    const bearer = await withinDeadline(applicationToken, budget);
    const groups = await membershipGroups(objectId, false, (url) =>
      withinDeadline(
        async () =>
          boundedJson(
            await transport(url, {
              headers: {
                Authorization: `Bearer ${bearer}`,
                Accept: "application/json",
              },
              redirect: "error",
              signal: budget.controller.signal,
            }),
            config.maxGraphResponseBytes,
            budget,
          ),
        budget,
      ),
    );
    return config.eligibilityGroupIds.some((id) => groups.has(id));
  }
  /** One enabled member of the tenant as administration shows it, or null. */
  function memberValue(value) {
    if (
      !value ||
      typeof value.id !== "string" ||
      !objectIdPattern.test(value.id)
    )
      throw new IdentityError("identity-unavailable");
    const displayName = directoryText(value.displayName, 256);
    // Only enabled members; a guest, a disabled account, an unknown user
    // type or an unusable name is never offered. A basic profile (delegated
    // access) shows no account state: a guest is recognized by name.
    if (
      (delegated
        ? guestName(value)
        : value.userType !== "Member" || value.accountEnabled !== true) ||
      displayName === null
    )
      return null;
    return {
      tenantId: config.tenantId,
      objectId: value.id.toLowerCase(),
      displayName,
      mail: directoryText(value.mail, 320),
    };
  }
  /**
   * Live directory answer for one person an administrator selected (DG-130
   * invitations): `{status:"unknown"}` (Graph: no such user in the tenant),
   * `{status:"ineligible"}` (a guest or a disabled account) or
   * `{status:"member",tenantId,objectId,displayName,mail,inGroup}`. Any
   * other failure is an outage (`identity-unavailable`).
   */
  async function member(objectId) {
    if (typeof objectId !== "string" || !objectIdPattern.test(objectId))
      throw new IdentityError("identity-unavailable");
    objectId = objectId.toLowerCase();
    const budget = operationBudget();
    const timer = setTimeout(
      () => budget.controller.abort(),
      config.networkTimeoutMs,
    );
    try {
      const bearer = await operationBearer(budget);
      const user = await withinDeadline(async () => {
        const response = await transport(
          `https://graph.microsoft.com/v1.0/users/${objectId}?$select=${delegated ? "id,displayName,mail,userPrincipalName" : "id,userType,accountEnabled,displayName,mail"}`,
          {
            headers: {
              Authorization: `Bearer ${bearer}`,
              Accept: "application/json",
            },
            redirect: "error",
            signal: budget.controller.signal,
          },
        );
        if (response.status === 404) {
          const body = await readBoundedJson(
            response,
            config.maxGraphResponseBytes,
            budget,
          ).catch(() => null);
          if (body?.error?.code === "Request_ResourceNotFound") return null;
          throw new IdentityError("identity-unavailable");
        }
        return boundedJson(response, config.maxGraphResponseBytes, budget);
      }, budget);
      if (user === null) return { status: "unknown" };
      if (
        typeof user?.id !== "string" ||
        user.id.toLowerCase() !== objectId ||
        (delegated
          ? typeof user.userPrincipalName !== "string"
          : !["Member", "Guest"].includes(user.userType) ||
            typeof user.accountEnabled !== "boolean")
      )
        throw new IdentityError("identity-unavailable");
      // Delegated: a guest by name; a disabled account is refused only at
      // its own sign-in, which it cannot complete.
      if (
        delegated
          ? guestName(user)
          : user.userType !== "Member" || user.accountEnabled !== true
      )
        return { status: "ineligible" };
      const value = memberValue(user);
      if (!value) throw new IdentityError("identity-unavailable");
      const inGroup = await inEligibilityGroup(objectId, budget);
      if (clock() >= budget.deadline || budget.controller.signal.aborted)
        throw new IdentityError("identity-unavailable");
      // Where an email to them goes: their mail, else (delegated access, a
      // member's sign-in name) their user principal name; null when neither
      // is a usable address.
      const address =
        mailAddress(user.mail) ??
        (delegated ? mailAddress(user.userPrincipalName) : null);
      return { status: "member", ...value, address, inGroup };
    } catch (error) {
      if (error instanceof IdentityError) throw error;
      throw new IdentityError("identity-unavailable");
    } finally {
      clearTimeout(timer);
    }
  }
  /**
   * Sends one message from the acting person's own mailbox (delegated
   * `Mail.Send`, owner decision 2026-10-11; delegated access only) to one
   * member of the tenant, whose address the directory resolves (`member`:
   * mail, else user principal name). The caller supplies the fixed subject
   * and either plain `text` or `html` with its inline PNG `attachments`
   * (referenced as `cid:<contentId>`), never the address. Throws only
   * `consent-required` (no held token, or Entra wants consent or
   * interaction); every other outcome is a status, so callers can tell
   * whether the message may have left:
   * `{status:"sent",address}`, `unknown` / `ineligible` (no such member),
   * `no-address`, `refused` (Graph 403/404: no mailbox, mailbox not enabled
   * for REST, access denied), `unavailable` (certainly not sent) or
   * `uncertain` (Graph was asked and did not answer clearly). Tokens and
   * Graph bodies are never returned, logged or kept.
   */
  async function sendMail({ objectId, subject, text, html, attachments } = {}) {
    if (
      typeof objectId !== "string" ||
      !objectIdPattern.test(objectId) ||
      directoryText(subject, 255) === null ||
      (html === undefined
        ? !mailBody(text, 4000) || attachments !== undefined
        : text !== undefined ||
          !mailBody(html, MAIL_HTML_MAX) ||
          !inlineImages(attachments ?? []))
    )
      throw new TypeError("Invalid mail request.");
    const acting = actingPerson();
    if (acting === null) return { status: "unavailable" };
    // Token, lookup (member) and send each get their own network deadline.
    let bearer;
    try {
      bearer = await mailBearer(acting, operationBudget());
    } catch (error) {
      if (error?.code === "consent-required") throw error;
      return { status: "unavailable" };
    }
    let person;
    try {
      person = await member(objectId);
    } catch {
      return { status: "unavailable" };
    }
    if (person.status !== "member") return { status: person.status };
    if (person.address === null) return { status: "no-address" };
    const budget = operationBudget();
    let response;
    try {
      response = await withinDeadline(
        () =>
          transport("https://graph.microsoft.com/v1.0/me/sendMail", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${bearer}`,
              Accept: "application/json",
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              message: {
                subject,
                body:
                  html === undefined
                    ? { contentType: "Text", content: text }
                    : { contentType: "HTML", content: html },
                toRecipients: [{ emailAddress: { address: person.address } }],
                ...(attachments?.length
                  ? {
                      attachments: attachments.map((a) => ({
                        "@odata.type": "#microsoft.graph.fileAttachment",
                        name: a.name,
                        contentType: a.contentType,
                        contentId: a.contentId,
                        isInline: true,
                        contentBytes: a.contentBytes,
                      })),
                    }
                  : {}),
              },
              saveToSentItems: true,
            }),
            redirect: "error",
            signal: budget.controller.signal,
          }),
        budget,
      );
    } catch {
      return { status: "uncertain" };
    }
    // Graph answers 202 with no body; an error body is never read.
    await response.body?.cancel().catch(() => {});
    if (response.ok) return { status: "sent", address: person.address };
    if (response.status === 401) {
      // Graph rejected the token itself: the next send redeems a new one.
      const entry = held.get(acting);
      if (entry) entry.mail = undefined;
      return { status: "unavailable" };
    }
    if (response.status === 403 || response.status === 404)
      return { status: "refused" };
    return response.status >= 500
      ? { status: "uncertain" }
      : { status: "unavailable" };
  }
  /**
   * DG-312: where an email to one member goes, from a lean Graph read of
   * their profile (no eligibility-group check: the announcement goes to the
   * people Atlas already knows). `{status:"member",address}` (address null
   * when neither mail nor, delegated, the sign-in name is usable),
   * `{status:"unknown"}` or `{status:"ineligible"}` (a guest). Any other
   * failure is an outage (`identity-unavailable`).
   */
  async function mailRecipient(objectId) {
    const budget = operationBudget();
    const timer = setTimeout(
      () => budget.controller.abort(),
      config.networkTimeoutMs,
    );
    try {
      const bearer = await operationBearer(budget);
      const user = await withinDeadline(async () => {
        const response = await transport(
          `https://graph.microsoft.com/v1.0/users/${objectId}?$select=id,userPrincipalName,mail`,
          {
            headers: {
              Authorization: `Bearer ${bearer}`,
              Accept: "application/json",
            },
            redirect: "error",
            signal: budget.controller.signal,
          },
        );
        if (response.status === 404) {
          const body = await readBoundedJson(
            response,
            config.maxGraphResponseBytes,
            budget,
          ).catch(() => null);
          if (body?.error?.code === "Request_ResourceNotFound") return null;
          throw new IdentityError("identity-unavailable");
        }
        return boundedJson(response, config.maxGraphResponseBytes, budget);
      }, budget);
      if (user === null) return { status: "unknown" };
      if (typeof user?.id !== "string" || user.id.toLowerCase() !== objectId)
        throw new IdentityError("identity-unavailable");
      if (delegated && guestName(user)) return { status: "ineligible" };
      return {
        status: "member",
        address:
          mailAddress(user.mail) ??
          (delegated ? mailAddress(user.userPrincipalName) : null),
      };
    } catch (error) {
      if (error instanceof IdentityError) throw error;
      throw new IdentityError("identity-unavailable");
    } finally {
      clearTimeout(timer);
    }
  }
  /**
   * DG-312 announcement email: one HTML message from the acting person's own
   * mailbox (delegated `Mail.Send`, delegated access only) addressed To that
   * person, with at most `BULK_MAIL_BCC_MAX` (99) other members of the
   * tenant as BCC, so no message has more than 100 recipients. `bcc` holds
   * Entra object IDs, never addresses: the directory resolves each one
   * (`mailRecipient`); a guest, an unknown person or one without a usable
   * address is skipped, an address appears once per message (compared
   * without case) and never both To and BCC. Throws `consent-required` or
   * `directory-sign-in-required` (nothing sent); every other outcome is a
   * status: `{status:"sent",addressed,skipped}` (addressed counts the BCC
   * addresses), `{status:"empty",skipped}` (no BCC member had an address,
   * nothing sent), `no-address` (the sender has none), `refused`,
   * `unavailable` (certainly not sent) or `uncertain`. Tokens, addresses and
   * Graph bodies are never logged or kept.
   */
  async function sendBulkMail({ bcc, subject, html, attachments } = {}) {
    if (
      !Array.isArray(bcc) ||
      bcc.length > BULK_MAIL_BCC_MAX ||
      bcc.some((id) => typeof id !== "string" || !objectIdPattern.test(id)) ||
      new Set(bcc.map((id) => id.toLowerCase())).size !== bcc.length ||
      directoryText(subject, 255) === null ||
      !mailBody(html, MAIL_HTML_MAX) ||
      !inlineImages(attachments ?? [])
    )
      throw new TypeError("Invalid mail request.");
    const acting = actingPerson();
    if (acting === null) return { status: "unavailable" };
    let bearer;
    try {
      bearer = await mailBearer(acting, operationBudget());
    } catch (error) {
      if (
        error?.code === "consent-required" ||
        error?.code === DIRECTORY_SIGN_IN_REQUIRED
      )
        throw error;
      return { status: "unavailable" };
    }
    // The sender first, then the BCC members a few at a time.
    const ids = [acting, ...bcc.map((id) => id.toLowerCase())];
    const found = new Array(ids.length);
    try {
      let next = 0;
      const worker = async () => {
        while (next < ids.length) {
          const index = next++;
          found[index] = await mailRecipient(ids[index]);
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(6, ids.length) }, worker),
      );
    } catch (error) {
      if (error?.code === DIRECTORY_SIGN_IN_REQUIRED) throw error;
      return { status: "unavailable" };
    }
    const self = found[0];
    if (self.status !== "member" || self.address === null)
      return { status: "no-address" };
    const seen = new Set([self.address.toLowerCase()]);
    const addresses = [];
    let skipped = 0;
    for (const person of found.slice(1)) {
      const key = person.address?.toLowerCase();
      if (person.status !== "member" || !key) skipped += 1;
      else if (!seen.has(key)) {
        seen.add(key);
        addresses.push(person.address);
      }
    }
    if (bcc.length > 0 && addresses.length === 0)
      return { status: "empty", skipped };
    const budget = operationBudget();
    let response;
    try {
      response = await withinDeadline(
        () =>
          transport("https://graph.microsoft.com/v1.0/me/sendMail", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${bearer}`,
              Accept: "application/json",
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              message: {
                subject,
                body: { contentType: "HTML", content: html },
                toRecipients: [{ emailAddress: { address: self.address } }],
                ...(addresses.length
                  ? {
                      bccRecipients: addresses.map((address) => ({
                        emailAddress: { address },
                      })),
                    }
                  : {}),
                ...(attachments?.length
                  ? {
                      attachments: attachments.map((a) => ({
                        "@odata.type": "#microsoft.graph.fileAttachment",
                        name: a.name,
                        contentType: a.contentType,
                        contentId: a.contentId,
                        isInline: true,
                        contentBytes: a.contentBytes,
                      })),
                    }
                  : {}),
              },
              saveToSentItems: true,
            }),
            redirect: "error",
            signal: budget.controller.signal,
          }),
        budget,
      );
    } catch {
      return { status: "uncertain" };
    }
    await response.body?.cancel().catch(() => {});
    if (response.ok)
      return { status: "sent", addressed: addresses.length, skipped };
    if (response.status === 401) {
      const entry = held.get(acting);
      if (entry) entry.mail = undefined;
      return { status: "unavailable" };
    }
    if (response.status === 403 || response.status === 404)
      return { status: "refused" };
    return response.status >= 500
      ? { status: "uncertain" }
      : { status: "unavailable" };
  }
  /**
   * Administration directory search (DG-130): enabled members of the tenant
   * by display name or mail, at most `limit` (one call, no continuation),
   * each with `inGroup` from a transitive eligibility-group check. Guests
   * and disabled accounts are never returned. Same switch and bounds as
   * principal search; any failure fails the whole search.
   */
  async function searchMembers({ query, limit = config.search.defaultLimit }) {
    if (!config.search.enabled) throw new IdentityError("identity-unavailable");
    queryInput(query);
    if (!Number.isInteger(limit) || limit < 1 || limit > config.search.maxLimit)
      throw new IdentityError("identity-unavailable");
    const top = Math.min(
        limit,
        config.search.maxCandidates,
        config.maxGraphResults,
      ),
      select = delegated
        ? "id,displayName,mail,userPrincipalName"
        : "id,displayName,mail,userType,accountEnabled",
      budget = operationBudget(),
      maxPages = Math.min(
        config.search.maxCandidatePages,
        config.maxGraphPages,
      );
    const timer = setTimeout(
        () => budget.controller.abort(),
        config.networkTimeoutMs,
      ),
      found = [],
      seen = new Set();
    let pages = 0,
      skiptoken = null;
    try {
      do {
        pages++;
        const page = await requestJson(
          candidateUrl("users", query, top, skiptoken, select).href,
          budget,
          { ConsistencyLevel: "eventual" },
        );
        if (!page || !Array.isArray(page.value) || page.value.length > top)
          throw new IdentityError("identity-unavailable");
        for (const value of page.value) {
          const entry = memberValue(value);
          if (!entry || seen.has(entry.objectId) || found.length >= limit)
            continue;
          seen.add(entry.objectId);
          found.push(entry);
        }
        skiptoken =
          page["@odata.nextLink"] === undefined
            ? null
            : nextSkiptoken(
                page["@odata.nextLink"],
                "users",
                query,
                top,
                skiptoken,
                select,
              );
      } while (skiptoken !== null && found.length < limit && pages < maxPages);
      if (found.length > config.search.maxUserInspections)
        throw new IdentityError("identity-unavailable");
      const groups = new Array(found.length);
      let next = 0;
      await Promise.all(
        Array.from(
          { length: Math.min(config.search.concurrency, found.length) },
          async () => {
            while (next < found.length) {
              const index = next++;
              groups[index] = await inEligibilityGroup(
                found[index].objectId,
                budget,
              );
            }
          },
        ),
      );
      if (clock() >= budget.deadline || budget.controller.signal.aborted)
        throw new IdentityError("identity-unavailable");
      return found.map((entry, i) => ({ ...entry, inGroup: groups[i] }));
    } catch (e) {
      budget.controller.abort();
      if (e instanceof IdentityError) throw e;
      throw new IdentityError("identity-unavailable");
    } finally {
      clearTimeout(timer);
    }
  }
  function queryInput(query) {
    if (
      typeof query !== "string" ||
      !query.isWellFormed() ||
      ![...query].length ||
      [...query].length > config.search.queryCodepoints ||
      Buffer.byteLength(query) > config.search.queryBytes ||
      [...query].some(
        (ch) => ch.codePointAt(0) < 32 || ch.codePointAt(0) === 127,
      )
    )
      throw new IdentityError("identity-unavailable");
  }
  function operationBudget() {
    return {
      controller: new AbortController(),
      deadline: clock() + config.networkTimeoutMs,
      bytes: 0,
      maxBytes: config.search.maxAggregateBytes,
      concurrency: config.search.concurrency,
      maxUserInspections: config.search.maxUserInspections,
    };
  }
  async function requestJson(url, budget, headers = {}) {
    if (clock() >= budget.deadline)
      throw new IdentityError("identity-unavailable");
    const bearer = await operationBearer(budget);
    return withinDeadline(
      async () =>
        boundedJson(
          await transport(url, {
            headers: {
              Authorization: `Bearer ${bearer}`,
              Accept: "application/json",
              ...headers,
            },
            redirect: "error",
            signal: budget.controller.signal,
          }),
          config.maxGraphResponseBytes,
          budget,
        ),
      budget,
    );
  }
  function groupValue(value, objectId) {
    if (
      !value ||
      typeof value.id !== "string" ||
      !objectIdPattern.test(value.id) ||
      (objectId && value.id.toLowerCase() !== objectId) ||
      typeof value.displayName !== "string" ||
      !value.displayName.isWellFormed() ||
      !value.displayName.length ||
      [...value.displayName].length > 256 ||
      [...value.displayName].some(
        (ch) => ch.codePointAt(0) < 32 || ch.codePointAt(0) === 127,
      )
    )
      throw new IdentityError("identity-unavailable");
    const verifiedAt = clock();
    return {
      tenantId: config.tenantId,
      objectId: value.id.toLowerCase(),
      displayName: value.displayName,
      complete: true,
      verifiedAt,
      expiresAt: verifiedAt + config.evidenceMaxAgeMs,
    };
  }
  async function inspectGroup(objectId, budget) {
    if (!groupsEnabled || !objectIdPattern.test(objectId))
      throw new IdentityError("identity-unavailable");
    objectId = objectId.toLowerCase();
    budget ??= operationBudget();
    const timer = setTimeout(
      () => budget.controller.abort(),
      Math.max(1, budget.deadline - clock()),
    );
    try {
      return groupValue(
        await requestJson(
          `https://graph.microsoft.com/v1.0/groups/${objectId}?$select=id,displayName`,
          budget,
        ),
        objectId,
      );
    } catch (e) {
      if (e instanceof IdentityError) throw e;
      throw new IdentityError("identity-unavailable");
    } finally {
      clearTimeout(timer);
    }
  }
  /**
   * One candidate page request: Graph `$search` over displayName and mail
   * (tokenized prefix match, so a surname finds "Given Surname"), exact
   * properties, no count or ordering. The query is one quoted phrase per
   * property with `\` and `"` escaped, so it can never add search terms or
   * operators; URLSearchParams encodes it.
   */
  function candidateUrl(stream, query, top, skiptoken = null, select = null) {
    const phrase = query.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
    const url = new URL(`https://graph.microsoft.com/v1.0/${stream}`);
    url.searchParams.set(
      "$search",
      `"displayName:${phrase}" OR "mail:${phrase}"`,
    );
    url.searchParams.set(
      "$select",
      select ??
        (stream === "users"
          ? delegated
            ? "id,displayName,userPrincipalName"
            : "id,displayName,userType,accountEnabled"
          : "id,displayName"),
    );
    url.searchParams.set("$top", String(top));
    if (skiptoken !== null) url.searchParams.set("$skiptoken", skiptoken);
    return url;
  }
  /**
   * The `$skiptoken` of a Graph next link. The link itself is never
   * followed: it must name Graph's origin, the same collection and exactly
   * the original search, selection and page size, with one bounded printable
   * skip token that differs from the current one; the next page is requested
   * from `candidateUrl` with that token only.
   */
  function nextSkiptoken(link, stream, query, top, current, select = null) {
    if (typeof link !== "string" || !link.length || link.length > 8192)
      throw new IdentityError("identity-unavailable");
    const url = new URL(link),
      base = candidateUrl(stream, query, top, null, select),
      keys = [...url.searchParams.keys()];
    const token = url.searchParams.get("$skiptoken");
    if (
      url.origin !== base.origin ||
      url.pathname !== base.pathname ||
      url.username ||
      url.password ||
      url.hash ||
      keys.some(
        (k) => !["$search", "$select", "$top", "$skiptoken"].includes(k),
      ) ||
      new Set(keys).size !== keys.length ||
      ["$search", "$select", "$top"].some(
        (k) => url.searchParams.get(k) !== base.searchParams.get(k),
      ) ||
      !validSkiptoken(token) ||
      token === current
    )
      throw new IdentityError("identity-unavailable");
    return token;
  }
  /**
   * Full eligibility inspection of candidate users (the sign-in check),
   * at most `search.concurrency` at once under the operation budget. A
   * definitive refusal (guest, disabled, outside the eligibility groups,
   * deleted) drops the candidate; any other failure aborts the rest and
   * fails the whole search.
   */
  async function inspectCandidates(ids, budget, invited = new Set()) {
    const results = new Array(ids.length).fill(null);
    let next = 0;
    async function worker() {
      while (next < ids.length) {
        if (budget.controller.signal.aborted)
          throw new IdentityError("identity-unavailable");
        const index = next++;
        try {
          results[index] = await inspect(ids[index], budget, {
            invited: invited.has(ids[index]),
          });
        } catch (e) {
          if (
            e instanceof IdentityError &&
            e.code === "authentication-required"
          )
            continue;
          budget.controller.abort();
          throw e;
        }
      }
    }
    await Promise.all(
      Array.from(
        { length: Math.min(config.search.concurrency, ids.length) },
        worker,
      ),
    );
    return results.filter(Boolean);
  }
  /**
   * Bounded principal search. Streams are users, then groups when group
   * search is configured (`type` narrows them; `type: "group"` without it is
   * an empty, exhausted page). One call requests at most
   * `search.maxCandidatePages` candidate pages of `top` records, and a
   * further page only while it has nothing to return, so no candidate is
   * ever buffered and every page holds at most `limit` items. Candidate
   * users are inspected exactly like a sign-in; only eligible employees are
   * returned. `invitedAmong(objectIds)` (optional) answers, as a Set, which
   * candidates hold an active Atlas invitation (read from the database), so
   * an invited person outside the eligibility groups is found too (DG-130).
   * The continuation is `{stream, skiptoken}`: compact enough for a public
   * cursor, with no Graph URL, token or count.
   */
  async function search({
    query,
    type,
    position = null,
    limit = config.search.defaultLimit,
    invitedAmong,
  }) {
    if (!config.search.enabled) throw new IdentityError("identity-unavailable");
    queryInput(query);
    if (
      (type !== undefined && !["user", "group"].includes(type)) ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > config.search.maxLimit
    )
      throw new IdentityError("identity-unavailable");
    const streams =
      type === "user"
        ? ["users"]
        : type === "group"
          ? groupsEnabled
            ? ["groups"]
            : []
          : groupsEnabled
            ? ["users", "groups"]
            : ["users"];
    let stream = 0,
      skiptoken = null;
    if (position !== null) {
      if (
        !position ||
        Object.getPrototypeOf(position) !== Object.prototype ||
        Object.keys(position).sort().join() !== "skiptoken,stream" ||
        !Number.isInteger(position.stream) ||
        position.stream < 0 ||
        position.stream >= streams.length ||
        (position.skiptoken !== null && !validSkiptoken(position.skiptoken))
      )
        throw new IdentityError("identity-unavailable");
      ({ stream, skiptoken } = position);
    }
    if (!streams.length)
      return { items: [], exhausted: true, nextPosition: null };
    const top = Math.min(
        limit,
        config.search.maxCandidates,
        config.maxGraphResults,
      ),
      budget = operationBudget(),
      maxPages = Math.min(
        config.search.maxCandidatePages,
        config.maxGraphPages,
      );
    const timer = setTimeout(
        () => budget.controller.abort(),
        config.networkTimeoutMs,
      ),
      items = [],
      seen = new Set();
    let pages = 0,
      inspections = 0;
    try {
      while (stream < streams.length && !items.length && pages < maxPages) {
        const name = streams[stream];
        pages++;
        const page = await requestJson(
          candidateUrl(name, query, top, skiptoken).href,
          budget,
          // Graph $search on directory objects is an advanced query.
          { ConsistencyLevel: "eventual" },
        );
        if (!page || !Array.isArray(page.value) || page.value.length > top)
          throw new IdentityError("identity-unavailable");
        const next =
          page["@odata.nextLink"] === undefined
            ? null
            : nextSkiptoken(
                page["@odata.nextLink"],
                name,
                query,
                top,
                skiptoken,
              );
        if (name === "groups")
          for (const value of page.value) {
            const g = groupValue(value);
            if (seen.has(`group:${g.objectId}`)) continue;
            seen.add(`group:${g.objectId}`);
            items.push({
              type: "group",
              tenantId: g.tenantId,
              objectId: g.objectId,
              displayName: g.displayName,
              subjectId: null,
            });
          }
        else {
          const candidates = [];
          for (const value of page.value) {
            if (
              !value ||
              typeof value.id !== "string" ||
              !objectIdPattern.test(value.id)
            )
              throw new IdentityError("identity-unavailable");
            const id = value.id.toLowerCase();
            // An explicit guest or disabled answer needs no inspection.
            if (
              value.userType === "Guest" ||
              value.accountEnabled === false ||
              (delegated && guestName(value)) ||
              seen.has(`user:${id}`)
            )
              continue;
            seen.add(`user:${id}`);
            candidates.push(id);
          }
          inspections += candidates.length;
          if (inspections > config.search.maxUserInspections)
            throw new IdentityError("identity-unavailable");
          let invited = new Set();
          if (invitedAmong !== undefined && candidates.length) {
            const answer = await invitedAmong([...candidates]);
            if (!(answer instanceof Set))
              throw new IdentityError("identity-unavailable");
            invited = answer;
          }
          for (const u of await inspectCandidates(candidates, budget, invited))
            items.push({
              type: "user",
              tenantId: u.tenantId,
              objectId: u.objectId,
              displayName: u.displayName,
              subjectId: null,
            });
        }
        if (next !== null) skiptoken = next;
        else {
          stream++;
          skiptoken = null;
        }
      }
      if (clock() >= budget.deadline || budget.controller.signal.aborted)
        throw new IdentityError("identity-unavailable");
      const exhausted = stream >= streams.length;
      return {
        items,
        exhausted,
        nextPosition: exhausted ? null : { stream, skiptoken },
      };
    } catch (e) {
      if (e instanceof IdentityError) throw e;
      throw new IdentityError("identity-unavailable");
    } finally {
      clearTimeout(timer);
    }
  }
  /**
   * The signed-in person's own directory photo (delegated access, User.Read):
   * `{ bytes }` (unchecked image bytes, at most `maxBytes`), `{ none: true }`
   * when the directory has no photo, or null when it cannot be read now (no
   * held token, another person's request, outage, oversize). Never decides
   * anything about access.
   */
  async function ownPhoto(objectId, maxBytes) {
    if (!delegated || typeof objectId !== "string") return null;
    const id = objectId.toLowerCase();
    if (!objectIdPattern.test(id) || actingPerson() !== id) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.networkTimeoutMs);
    try {
      const bearer = await heldBearer(id);
      if (bearer === null) return null;
      // A small square first; Graph answers 404 when that size or any photo
      // is missing, so the original is the fallback.
      for (const path of ["photos/240x240/$value", "photo/$value"]) {
        const response = await transport(
          `https://graph.microsoft.com/v1.0/me/${path}`,
          {
            headers: { Authorization: `Bearer ${bearer}`, Accept: "image/*" },
            redirect: "error",
            signal: controller.signal,
          },
        );
        if (response.status === 404) {
          await response.body?.cancel().catch(() => {});
          continue;
        }
        if (!response.ok || !response.body) return null;
        const bytes = await readBoundedBytes(response, maxBytes);
        return bytes === null || bytes.length === 0 ? null : { bytes };
      }
      return { none: true };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    inspect,
    inspectGroup,
    search,
    member,
    searchMembers,
    ownPhoto,
    // Invitation email from the acting person's own mailbox (delegated only).
    ...(delegated ? { sendMail } : {}),
    // DG-312 announcement email, To the acting person and BCC the rest.
    ...(delegated ? { sendBulkMail } : {}),
    operationBudget,
    operationTimeoutMs: config.networkTimeoutMs,
    hold,
    release,
    // Delegated access has no person to inspect at readiness: it proves only
    // that the tenant issues the application a token (client secret valid).
    ready: async () => {
      try {
        if (delegated) await applicationToken();
        else await inspect(config.readinessObjectId);
        return true;
      } catch {
        return false;
      }
    },
  };
}
