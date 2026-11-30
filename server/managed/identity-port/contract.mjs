import { IdentityError } from "../identity-errors.mjs";

/**
 * The identity port (DG-395, contract D1 in docs/managed-identity.md): what
 * an identity adapter is and what it hands the shared session layer. Pure
 * shape checks only; this module reads no environment, opens no connection
 * and writes nothing.
 *
 * An adapter proves who signs in and answers directory questions about
 * people. Everything after "who is this" (the session issuance, the
 * G-REVOCATION re-check, cookies, CSRF and logout) is one shared
 * implementation in identity.mjs and session-issue.mjs that no adapter
 * replaces.
 */

/** The registered adapter kinds. `better-auth` joins with DG-397. */
export const IDENTITY_PROVIDER_KINDS = Object.freeze([
  "entra",
  "development",
  "better-auth",
]);

/** What a directory may or may not offer; the UI hides what is false. */
export const IDENTITY_CAPABILITIES = Object.freeze([
  "groups",
  "peopleSearch",
  "administratorEvidence",
  "delegatedAccess",
]);

// The provider-name shape of contract D2 (`identity_provider`): only a value
// of that shape is named in an error or the start log, so a secret pasted
// into ATLAS_IDENTITY_PROVIDER by mistake is never echoed.
const SHOWN_KIND = /^[a-z][a-z0-9-]{0,31}$/;
const shownKind = (value) =>
  typeof value === "string" && SHOWN_KIND.test(value)
    ? JSON.stringify(value)
    : `of type ${value === null ? "null" : typeof value}`;

/**
 * Composition refused because of the configured adapter kind. It keeps the
 * kind only when it has the D2 provider-name shape (a lowercase letter, then
 * up to 31 lowercase letters, digits or hyphens: `identityProvider`),
 * otherwise only its type (`identityProviderType`), so start.mjs can log it
 * without echoing anything else.
 */
export class IdentityProviderKindError extends Error {
  constructor(value, message) {
    super(message);
    this.name = "IdentityProviderKindError";
    const shown = typeof value === "string" && SHOWN_KIND.test(value);
    this.identityProvider = shown ? value : null;
    this.identityProviderType = value === null ? "null" : typeof value;
  }
}

/**
 * The adapter kind configured for this deployment (`services.identityProvider`,
 * from ATLAS_IDENTITY_PROVIDER): a registered kind, or null when none is
 * configured (today's configuration). Any other value refuses composition
 * with the kind named; the message never carries anything but the kind.
 */
export function identityProviderKind(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === "string" && IDENTITY_PROVIDER_KINDS.includes(value))
    return value;
  throw new IdentityProviderKindError(
    value,
    `Unknown identity provider ${shownKind(value)}: Atlas accepts ${IDENTITY_PROVIDER_KINDS.map((kind) => `"${kind}"`).join(" or ")}.`,
  );
}

const isFunction = (value) => typeof value === "function";
const plainObject = (value) =>
  value !== null &&
  typeof value === "object" &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));

/**
 * True when `adapter` has the D1 members: a registered `kind`,
 * `validateConfig`, `create` (the three parts below) and `createIdentity`
 * (the parts assembled with the shared session layer), plus optional
 * `routes` of the form `{ prefix: "/api/identity/<kind>/", handle }`.
 */
export function isIdentityAdapter(adapter) {
  if (
    !adapter ||
    typeof adapter !== "object" ||
    !IDENTITY_PROVIDER_KINDS.includes(adapter.kind) ||
    !isFunction(adapter.validateConfig) ||
    !isFunction(adapter.create) ||
    !isFunction(adapter.createIdentity)
  )
    return false;
  if (adapter.routes === undefined) return true;
  return (
    plainObject(adapter.routes) &&
    adapter.routes.prefix === `/api/identity/${adapter.kind}/` &&
    isFunction(adapter.routes.handle)
  );
}

/** The four capability booleans, frozen; anything else is a broken adapter. */
export function identityCapabilities(value) {
  if (
    !plainObject(value) ||
    Object.keys(value).length !== IDENTITY_CAPABILITIES.length ||
    IDENTITY_CAPABILITIES.some((name) => typeof value[name] !== "boolean")
  )
    throw new IdentityError("identity-unavailable");
  return Object.freeze(
    Object.fromEntries(
      IDENTITY_CAPABILITIES.map((name) => [name, value[name]]),
    ),
  );
}

/**
 * Checks what an adapter's `create` returned and freezes its outer shape:
 *
 * - `proof`: `beginLogin` and `completeLogin`; `completeLogin` hands the
 *   proven subject to the `issuance` the adapter was given.
 * - `directory`: `inspect` is required (the session issuance and every
 *   re-check ask it). `inspectGroup`, `member`, `search`, `searchMembers`
 *   and `ready` are the rest of the directory; one an adapter lacks fails
 *   closed as `identity-unavailable` when called (principalInspection), and
 *   `capabilities` says which of them it really offers.
 * - `readiness`: `ready()`, true only when it can prove and inspect now.
 * - `session` (optional): `release(objectId)` after a session ends or a
 *   sign-in fails, and `signOut(tx, subject)` inside the logout transaction.
 * - `extras` (optional): adapter-specific members kept on the assembled
 *   identity (the development sign-in's `development`).
 *
 * A broken shape fails closed as `identity-unavailable`.
 */
export function identityParts(parts) {
  if (
    !parts ||
    typeof parts !== "object" ||
    !isFunction(parts.proof?.beginLogin) ||
    !isFunction(parts.proof?.completeLogin) ||
    !parts.directory ||
    typeof parts.directory !== "object" ||
    !isFunction(parts.directory.inspect) ||
    !isFunction(parts.readiness?.ready) ||
    (parts.session !== undefined &&
      (!parts.session ||
        typeof parts.session !== "object" ||
        (parts.session.release !== undefined &&
          !isFunction(parts.session.release)) ||
        (parts.session.signOut !== undefined &&
          !isFunction(parts.session.signOut)))) ||
    (parts.extras !== undefined && !plainObject(parts.extras))
  )
    throw new IdentityError("identity-unavailable");
  return Object.freeze({
    proof: parts.proof,
    directory: parts.directory,
    capabilities: identityCapabilities(parts.capabilities),
    readiness: parts.readiness,
    session: Object.freeze({
      release: parts.session?.release ?? (() => {}),
      signOut: parts.session?.signOut ?? null,
    }),
    extras: Object.freeze({ ...(parts.extras ?? {}) }),
  });
}
