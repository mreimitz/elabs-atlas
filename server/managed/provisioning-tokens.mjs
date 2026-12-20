import { randomBytes, randomUUID } from "node:crypto";
import {
  createAdministratorAuthority,
  createGroupAdministratorEvidence,
  loadAdministrationFacts,
} from "./facts.mjs";
import {
  hashProvisioningSecret,
  PROVISIONING_SECRET_PREFIX,
} from "./identity-port/scim.mjs";
import { evaluateAdministration } from "./policy.mjs";
import { currentRequestId } from "./request-id.mjs";
import { commandAudit, createServiceContext } from "./service-context.mjs";
import { StoreError } from "./store-errors.mjs";

/**
 * DG-400 S1 (deliverable D2): the deployment's SCIM provisioning tokens, per
 * docs/managed-platform-contract.md, "SCIM provisioning (DG-400, contract
 * 1.57.0)", bullet "Provisioning tokens".
 *
 * - Only a platform administrator lists, creates or revokes (the route's
 *   gate, then the administration decision `admin.provisioning.manage`
 *   here, in each operation's own transaction); anyone else gets 404
 *   `not-found` and nothing is written.
 * - A token's secret is `atlas-scim-` and 43 base64url characters (32
 *   random bytes), answered once by create. Only its SHA-256 and its first
 *   17 characters (the prefix) reach the repository; neither the secret, the
 *   hash nor the prefix is audited or logged.
 * - At most five active tokens (not revoked, not expired), counted under a
 *   tenant advisory lock so two creates cannot both pass; a sixth is 409
 *   `conflict` and nothing is written.
 * - Create audits `admin.provisioning-token.create` `{tokenId, name,
 *   expiresAt}`, revoke `admin.provisioning-token.revoke` `{tokenId}`, each
 *   on the tenant and in the operation's transaction. Revoking an unknown or
 *   already revoked token is 404 and writes nothing.
 *
 * `createProvisioningTokenLookup` is the identity layer's side: the SCIM
 * adapter's and verifier's token lookup, which records the last use.
 */

/** The administration action of every provisioning token operation. */
export const PROVISIONING_TOKEN_ACTION = "admin.provisioning.manage";
/** The same action under the name the admin routes' notes use. */
export const ADMIN_PROVISIONING_ACTION = PROVISIONING_TOKEN_ACTION;
/** The audit actions (details never hold the secret, its hash or prefix). */
export const PROVISIONING_TOKEN_AUDIT_ACTIONS = Object.freeze({
  create: "admin.provisioning-token.create",
  revoke: "admin.provisioning-token.revoke",
});
/**
 * DG-617: the audit of the deployment's first successful SCIM write, the
 * moment SCIM groups start deciding admission (`{tokenId}`, on the tenant).
 */
export const SCIM_IN_USE_AUDIT_ACTION = "scim.in-use";
/** Active tokens at once (lead recommendation, pending owner). */
export const PROVISIONING_TOKEN_LIMIT = 5;
/** Validity in days: default and bounds (lead recommendation, pending owner). */
export const PROVISIONING_TOKEN_DAYS = Object.freeze({
  default: 365,
  min: 1,
  max: 730,
});
/** The stored, shown prefix: the first 17 characters of the secret. */
export const PROVISIONING_PREFIX_LENGTH = 17;

const DAY_MS = 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// CreateProvisioningTokenRequest.name: one line, not only whitespace.
const ONE_LINE = new RegExp(
  // eslint-disable-next-line no-control-regex -- the schema pattern names these controls.
  "^[^\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]*[^\\s\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029][^\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]*$",
  "u",
);
const REQUEST_KEYS = new Set(["name", "expiresInDays"]);

const invalidInput = () => new StoreError("invalid-input");

/**
 * The body `{name, expiresInDays?}` as CreateProvisioningTokenRequest
 * allows it: `{name, days}`, the name trimmed. Anything else is
 * `invalid-input` (400).
 */
export function provisioningTokenRequest(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Object.getPrototypeOf(input) !== Object.prototype ||
    Object.keys(input).some((key) => !REQUEST_KEYS.has(key))
  )
    throw invalidInput();
  const { name, expiresInDays } = input;
  if (
    typeof name !== "string" ||
    !name.isWellFormed() ||
    [...name].length > 64 ||
    !ONE_LINE.test(name)
  )
    throw invalidInput();
  const trimmed = name.trim();
  if (!trimmed || !ONE_LINE.test(trimmed)) throw invalidInput();
  let days = PROVISIONING_TOKEN_DAYS.default;
  if (expiresInDays !== undefined) {
    if (
      !Number.isSafeInteger(expiresInDays) ||
      expiresInDays < PROVISIONING_TOKEN_DAYS.min ||
      expiresInDays > PROVISIONING_TOKEN_DAYS.max
    )
      throw invalidInput();
    days = expiresInDays;
  }
  return { name: trimmed, days };
}

const iso = (value) => new Date(value).toISOString();

/** A repository row as ProvisioningToken (Dates as ISO strings). */
function tokenModel(row) {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    createdAt: iso(row.createdAt),
    createdBy: row.createdBy,
    expiresAt: iso(row.expiresAt),
    lastUsedAt:
      row.lastUsedAt === null || row.lastUsedAt === undefined
        ? null
        : iso(row.lastUsedAt),
  };
}

/** A new secret: `atlas-scim-` and base64url of 32 random bytes. */
function newSecret(random) {
  const bytes = random(32);
  if (!Buffer.isBuffer(bytes) || bytes.length !== 32)
    throw new Error("The random source did not give 32 bytes.");
  return `${PROVISIONING_SECRET_PREFIX}${bytes.toString("base64url")}`;
}

/**
 * `config`: `store`, `tenantId`, `clock`, the administrator seam the other
 * administration services take (`administratorEvidence`), and `random` (a
 * test seam for the secret's bytes). `context` replaces the service context
 * (a test seam, as the other services take it); the administration
 * decision itself is not replaceable.
 *
 * - `list({actor})` → ProvisioningTokenList, newest first; no audit.
 * - `create({actor, input, requestId})` → CreatedProvisioningToken.
 * - `revoke({actor, tokenId, requestId})` → `{revoked: true}`.
 */
export function createProvisioningTokenServices(config) {
  const { store, tenantId, random = randomBytes } = config;
  const {
    administratorEvidence = createGroupAdministratorEvidence({ tenantId }),
  } = config;
  const c =
    config.context ??
    createServiceContext({ ...config, administratorEvidence });
  const authority = createAdministratorAuthority({
    tenantId: c.settings.tenantId,
    groupEvidence: administratorEvidence,
  });

  /**
   * Current administrator evidence for `admin.provisioning.manage`, else
   * not-found (as sign-in-settings.mjs decides it). Always authenticates
   * first, in the caller's transaction.
   */
  async function administrator(tx, actor) {
    const state = await c.authenticate(tx, actor);
    const facts = await loadAdministrationFacts(tx, {
      tenantId: c.settings.tenantId,
      actor,
      now: state.now,
      action: PROVISIONING_TOKEN_ACTION,
      authority,
      readBudget: state.readBudget,
      subjectId: null,
      countAdministrators: false,
    });
    const decision = evaluateAdministration({
      actor,
      action: PROVISIONING_TOKEN_ACTION,
      facts,
      now: state.now,
    });
    if (!decision.allowed)
      throw new StoreError(
        decision.code === "authentication-required"
          ? "authentication-required"
          : decision.code === "policy-unavailable"
            ? "unavailable"
            : "not-found",
      );
    return state;
  }

  return Object.freeze({
    /** GET: the active tokens, newest first, without secrets. */
    list({ actor }) {
      return store.read(async (tx) => {
        const state = await administrator(tx, actor);
        const rows = await tx.provisioningTokens.listActive({
          tenantId,
          now: new Date(state.now),
        });
        return { items: rows.map(tokenModel) };
      });
    },
    /**
     * POST: a new token and its secret, shown only here. A sixth active
     * token is `conflict` (409) and nothing is written.
     */
    create({ actor, input, requestId }) {
      return store.transaction(async (tx) => {
        const state = await administrator(tx, actor);
        const { name, days } = provisioningTokenRequest(input);
        const audit = commandAudit(
          actor,
          PROVISIONING_TOKEN_AUDIT_ACTIONS.create,
          requestId,
        );
        await tx.provisioningTokens.lockTenant({ tenantId });
        const now = new Date(state.now);
        const active = await tx.provisioningTokens.countActive({
          tenantId,
          now,
        });
        if (active >= PROVISIONING_TOKEN_LIMIT)
          throw new StoreError("conflict");
        const id = randomUUID();
        const secret = newSecret(random);
        const row = await tx.provisioningTokens.create({
          id,
          tenantId,
          name,
          prefix: secret.slice(0, PROVISIONING_PREFIX_LENGTH),
          secretHash: hashProvisioningSecret(secret),
          createdBy: actor.id,
          createdAt: now,
          expiresAt: new Date(state.now + days * DAY_MS),
        });
        const token = tokenModel(row);
        await tx.audit.append({
          ...audit,
          resourceId: tenantId,
          details: {
            tokenId: token.id,
            name: token.name,
            expiresAt: token.expiresAt,
          },
        });
        return { token, secret };
      });
    },
    /**
     * DELETE: revokes one active token. Unknown or already revoked is
     * `not-found` (404) and nothing is written.
     */
    revoke({ actor, tokenId, requestId }) {
      return store.transaction(async (tx) => {
        const state = await administrator(tx, actor);
        if (typeof tokenId !== "string" || !UUID.test(tokenId))
          throw new StoreError("not-found");
        const audit = commandAudit(
          actor,
          PROVISIONING_TOKEN_AUDIT_ACTIONS.revoke,
          requestId,
        );
        const revoked = await tx.provisioningTokens.revoke({
          tenantId,
          id: tokenId,
          revokedAt: new Date(state.now),
        });
        if (revoked !== true) throw new StoreError("not-found");
        await tx.audit.append({
          ...audit,
          resourceId: tenantId,
          details: { tokenId },
        });
        return { revoked: true };
      });
    },
  });
}

/**
 * DG-617: whether SCIM is in use, and the record that makes it so (contract
 * "Groups decide admission"). SCIM is in use from the identity provider's
 * first successful SCIM user or group write on, made with any of the
 * tenant's tokens; creating a token alone changes nothing, and revoking
 * every token does not switch back (the record stays on the revoked token).
 *
 * - `inUse()`: `() => Promise<boolean>`, read through the Atlas store; once
 *   true it stays true in this process without another read, since tokens
 *   and their first-write record are never deleted. A failed read is
 *   thrown, never answered as false.
 * - `recordWrite({tokenId})`: the SCIM mount calls it after the engine
 *   committed a write and answered with success. In one Atlas transaction
 *   under the tenant's token lock it records the token's first write
 *   (`first_write_at`, migration 163) and, when it is the tenant's first,
 *   audits `scim.in-use` `{tokenId}` with the token's creator as actor. It
 *   runs at most once per token in this process once it succeeded; a
 *   failure is thrown (the mount logs it, keeps the success answer, and the
 *   next successful write retries).
 */
export function createScimUse({ store, tenantId, clock = () => new Date() }) {
  let inUse = false;
  // Tokens whose first write this process recorded or found recorded.
  const recorded = new Set();
  return Object.freeze({
    async inUse() {
      if (inUse) return true;
      inUse = await store.read((tx) =>
        tx.provisioningTokens.anyWritten({ tenantId }),
      );
      return inUse;
    },
    async recordWrite({ tokenId }) {
      if (typeof tokenId !== "string" || !UUID.test(tokenId))
        throw new TypeError("A SCIM write record needs the token ID.");
      if (recorded.has(tokenId)) return;
      const at = new Date(clock());
      const requestId = currentRequestId() ?? randomUUID();
      // Identity layer, no actor session: the SCIM request was
      // authenticated by this token (the lookup below). It writes only the
      // token's first-write time and, once per tenant, an audit row; the
      // admission decisions themselves are the engine's. A reviewed
      // identity exemption in scripts/tests/managed-revocation-window.test.mjs.
      await store.transaction(async (tx) => {
        await tx.provisioningTokens.lockTenant({ tenantId });
        const before = await tx.provisioningTokens.anyWritten({ tenantId });
        const first = await tx.provisioningTokens.recordFirstWrite({
          tenantId,
          id: tokenId,
          at,
        });
        // Nothing recorded and no token of the tenant has written: the token
        // is not this tenant's, so neither this process nor the database
        // may count SCIM as in use.
        if (!first && !before)
          throw new Error("The SCIM request's token is not this tenant's.");
        if (!first || before) return;
        const actorId = await tx.provisioningTokens.creator({
          tenantId,
          id: tokenId,
        });
        if (!actorId)
          throw new Error("The SCIM request's token is not this tenant's.");
        await tx.audit.append({
          actorId,
          action: SCIM_IN_USE_AUDIT_ACTION,
          resourceId: tenantId,
          requestId,
          details: { tokenId },
        });
      });
      recorded.add(tokenId);
      inUse = true;
    },
  });
}

/**
 * The token lookup the SCIM adapter and the plugin's verifier call
 * (`lookupToken` of identity-port/scim.mjs): `({prefix, secretHash}) =>
 * {id, secretHash, expiresAt, revokedAt}` or null. Records the last use
 * (the repository writes it at most once a minute) only for a row that is
 * neither revoked nor expired now. A failure is thrown, never answered as
 * null: the adapter answers it 503.
 */
export function createProvisioningTokenLookup({
  store,
  tenantId,
  clock = () => new Date(),
}) {
  return ({ prefix, secretHash }) =>
    // Identity layer, no actor: this is the provisioning token's own
    // authentication (the SCIM bearer check), so there is no session to
    // gate. It reads one token row and writes only its last use, for a row
    // that is live now; it grants no access. A reviewed identity exemption
    // in scripts/tests/managed-revocation-window.test.mjs, like the API
    // keys' last-use record.
    store.transaction(async (tx) => {
      const row = await tx.provisioningTokens.lookup({
        tenantId,
        prefix,
        secretHash,
      });
      const at = new Date(clock());
      if (
        row &&
        (row.revokedAt === null || row.revokedAt === undefined) &&
        new Date(row.expiresAt).getTime() > at.getTime()
      )
        await tx.provisioningTokens.recordUse({ id: row.id, at });
      return row ?? null;
    });
}
