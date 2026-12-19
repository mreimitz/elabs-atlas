import { createHash, randomBytes } from "node:crypto";
import { objectIdPattern } from "./identity-config.mjs";
import { IdentityError } from "./identity-errors.mjs";
import { COOKIE_NAMES } from "./routes/transport.mjs";
import {
  IDENTITY_PROVIDER_PATTERN,
  validExternalSubject,
} from "./repositories/identity.mjs";

/**
 * Shared session issuance (DG-72; owner decisions of 2026-10-04).
 *
 * A sign-in provider proves WHO is signing in, each in its own way: the Entra
 * identity through the OIDC callback (login attempt, state, nonce, PKCE,
 * ID-token signature, tenant and object ID claims), the development provider
 * of `pnpm dev:managed` through a one-time code bound to the browser's login
 * attempt. Everything after that is the same for every provider and lives
 * only here, so neither copies the session-creating transaction and a rule
 * added here applies to all of them at once:
 *
 * 1. Live directory evidence for the proven object ID, from the identity's
 *    own directory. A definitive refusal ("not eligible") revokes every
 *    session of a person Atlas knows at once and records when
 *    (G-REVOCATION), before the refusal returns.
 * 2. The evidence must name this tenant and object ID and be eligible,
 *    complete and unexpired.
 * 3. One exclusive policy transaction: the subject row is created (with
 *    the identity's provider kind and, for a provider whose own subject is
 *    not the object ID, that subject: schema 103, contract D2) or its
 *    display name refreshed; a new row whose provider subject another person
 *    already holds is refused by the subject key's unique index; a loss of
 *    eligibility recorded at or after this evidence was obtained refuses the
 *    sign-in (a sign-in racing a
 *    revocation); an Atlas suspension refuses it even while the directory
 *    still allows the person; the browser's previous session is revoked; and
 *    the new session stores the eligibility evidence (check time, identity
 *    version, group IDs) that the outage grace and administration read later.
 *    A refusal is the same non-leaking `authentication-required` and writes
 *    nothing (the transaction also rolls back the display-name upsert). The
 *    database records the person's last sign-in from the new session row
 *    (schema 9 trigger) and itself refuses a session for a suspended person.
 * 4. Fresh opaque session and CSRF tokens, of which only SHA-256 hashes are
 *    stored, as `__Host-` cookies; the login binding cookie is cleared.
 */

/** 32 random bytes as base64url: login binding, session and CSRF tokens. */
export const opaqueToken = () => randomBytes(32).toString("base64url");
/** The exact shape `opaqueToken` produces. */
export const validOpaqueToken = (value) =>
  typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
/** Hex SHA-256 of a token: the only form a token is stored or compared in. */
export const tokenHash = (value) =>
  createHash("sha256").update(value).digest("hex");
/** A Secure, HttpOnly, SameSite=Lax `__Host-` cookie descriptor. */
export const sessionCookie = (name, value, maxAge) => ({
  name,
  value,
  path: "/",
  secure: true,
  httpOnly: true,
  sameSite: "Lax",
  maxAge,
});

const authenticationRequired = () =>
  new IdentityError("authentication-required");

/**
 * The actor of a session. A live check may authorize writes for at most the
 * re-check window and never beyond its own evidence lifetime; persisted
 * outage-grace evidence carries its own `writableUntil`.
 */
export function sessionActor(config, subject, session, evidence) {
  return {
    ...evidence,
    writableUntil:
      evidence.writableUntil ??
      Math.min(
        evidence.verifiedAt + config.recheckWindowMs,
        evidence.expiresAt,
      ),
    id: subject.id,
    sessionId: session.id,
    sessionVersion: String(session.version),
  };
}

/** The eligibility evidence a session stores (schema 7). */
export function eligibilityRecord(evidence) {
  return {
    checkedAt: new Date(evidence.verifiedAt),
    identityVersion: evidence.identityVersion,
    groupIds: [...evidence.groupIds],
  };
}

/**
 * `createSessionIssuance({config,store,directory,provider,clock?})` for one
 * identity: `config` is its validated identity configuration, `directory`
 * the same directory that decides its later rechecks, and `provider` the
 * adapter kind (`identity_provider` of a subject it creates, contract D2),
 * fixed at composition, never taken from a sign-in.
 *
 * - `issue({objectId,externalSubject?,returnPath,previousSessionToken?})`
 *   after the provider has proven `objectId` and consumed the login attempt
 *   whose (validated) `returnPath` it passes on. `externalSubject` is the
 *   provider's own identifier for the person when that is not the object ID
 *   (1 to 255 characters); Entra and the development sign-in pass none.
 *   Returns the `completeLogin` result
 *   `{actor,subjectEvidence,returnPath,cookies}`.
 * - `revokeSubject(subjectId)`: the positive-loss revocation the identity's
 *   own recheck uses as well.
 */
export function createSessionIssuance({
  config,
  store,
  directory,
  provider,
  clock = Date.now,
}) {
  if (
    !config ||
    typeof provider !== "string" ||
    !IDENTITY_PROVIDER_PATTERN.test(provider) ||
    typeof store?.transaction !== "function" ||
    typeof store?.read !== "function" ||
    typeof directory?.inspect !== "function"
  )
    throw new IdentityError("identity-unavailable");
  const revokeSubject = (subjectId) =>
    store.transaction(
      (tx) => tx.sessions.revokeSubject({ subjectId, now: new Date(clock()) }),
      { policyMutation: true },
    );

  async function issue({
    objectId,
    externalSubject = null,
    returnPath,
    previousSessionToken,
  } = {}) {
    if (
      typeof objectId !== "string" ||
      !objectIdPattern.test(objectId) ||
      (externalSubject !== null && !validExternalSubject(externalSubject)) ||
      typeof returnPath !== "string"
    )
      throw authenticationRequired();
    const expected = objectId.toLowerCase();
    // A known person with an active invitation (DG-130) is eligible outside
    // the eligibility groups; the transaction below confirms it is still
    // active.
    const known = await store.read((tx) =>
      tx.subjects.find({ tenantId: config.tenantId, objectId: expected }),
    );
    let evidence;
    try {
      evidence = await directory.inspect(objectId, undefined, {
        invited: known?.invited === true,
      });
    } catch (error) {
      if (error?.code === "authentication-required" && known)
        await revokeSubject(known.id);
      throw error;
    }
    if (
      evidence?.tenantId !== config.tenantId ||
      evidence.objectId !== expected ||
      evidence.eligible !== true ||
      evidence.complete !== true ||
      // A basic profile (delegated access) never backs a session.
      evidence.profileOnly === true ||
      !Number.isFinite(evidence.expiresAt) ||
      evidence.expiresAt <= clock()
    )
      throw authenticationRequired();
    const sessionToken = opaqueToken(),
      csrfToken = opaqueToken();
    const actor = await store.transaction(
      async (tx) => {
        if (evidence.expiresAt <= clock()) throw authenticationRequired();
        let subject;
        try {
          subject = await tx.subjects.upsert({
            tenantId: config.tenantId,
            objectId: evidence.objectId,
            displayName: evidence.displayName,
            identityProvider: provider,
            externalSubject,
          });
        } catch (error) {
          // Another person holds this provider subject
          // (subjects_provider_subject): the same non-leaking refusal.
          if (error?.code === "conflict") throw authenticationRequired();
          throw error;
        }
        // DG-397 (DG-396 carry-over 1): a known row keeps the provider and
        // external subject it was created with; a proof from another
        // provider, or of another external subject, for the same object ID
        // is not this person's sign-in. Refused, nothing written (the
        // transaction rolls the display name back).
        if (
          (subject.identityProvider ?? "entra") !== provider ||
          (subject.externalSubject ?? null) !== externalSubject
        )
          throw authenticationRequired();
        // Same exclusive policy lock as revokeSubject: evidence obtained
        // before a recorded revocation cannot create a session after it.
        if (
          subject.eligibilityRevokedAt != null &&
          Date.parse(subject.eligibilityRevokedAt) >= evidence.verifiedAt
        )
          throw authenticationRequired();
        // Suspended in Atlas: no session even though the directory still
        // allows the person. Same non-leaking refusal, nothing written.
        if (subject.suspendedAt != null) throw authenticationRequired();
        // DG-400 S2: deactivated by the identity provider's SCIM client
        // (a directory block): the same refusal, nothing written.
        if (await tx.directoryBlocks.blocked(subject.id))
          throw authenticationRequired();
        // Invitation evidence: the invitation must still be active under the
        // same policy lock its cancellation takes.
        if (
          evidence.eligibilityBasis !== undefined &&
          (evidence.eligibilityBasis !== "invitation" ||
            (await tx.subjects.invited(subject.id)) !== true)
        )
          throw authenticationRequired();
        if (validOpaqueToken(previousSessionToken)) {
          const previous = await tx.sessions.findValid({
            tokenHash: tokenHash(previousSessionToken),
            now: new Date(clock()),
          });
          if (previous)
            await tx.sessions.revoke({
              id: previous.id,
              now: new Date(clock()),
            });
        }
        const session = await tx.sessions.create({
          subjectId: subject.id,
          tokenHash: tokenHash(sessionToken),
          csrfHash: tokenHash(csrfToken),
          absoluteExpiresAt: new Date(clock() + config.absoluteSessionMs),
          idleExpiresAt: new Date(clock() + config.idleSessionMs),
          eligibility: eligibilityRecord(evidence),
        });
        return sessionActor(config, subject, session, evidence);
      },
      { policyMutation: true },
    );
    const lifetime = Math.floor(config.absoluteSessionMs / 1000);
    return {
      actor,
      subjectEvidence: { ...actor },
      returnPath,
      cookies: [
        sessionCookie(COOKIE_NAMES.session, sessionToken, lifetime),
        sessionCookie(COOKIE_NAMES.csrf, csrfToken, lifetime),
        sessionCookie(COOKIE_NAMES.login, "", 0),
      ],
    };
  }

  return Object.freeze({ issue, revokeSubject });
}
