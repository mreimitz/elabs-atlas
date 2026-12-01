import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { ORGANIZATION_ENVIRONMENT, plainName } from "./config.mjs";
import { failure, json, logRequestFailed, logSafely } from "./http.mjs";
import { readJsonBody, requireJsonContentType } from "./routes/body.mjs";
import {
  CONNECTION_SETTING_KEYS,
  ConnectionError,
  connectionState,
  mailFrom,
  signInFrom,
} from "./setup-connections.mjs";
import { createSetupProbes, SIGN_IN_PROVIDERS } from "./setup-probes.mjs";
import { validAddress } from "./mail-smtp.mjs";
import {
  PASSWORD_MAX,
  PASSWORD_MIN,
  hashEnginePassword,
  passwordText,
} from "./identity-port/engine-password.mjs";
import { normaliseInvitationEmail } from "./repositories/administration.mjs";
import {
  createDeploymentSettingSeal,
  createSetupTestDigest,
} from "./token-seal.mjs";

/**
 * DG-401 (setup wizard on an empty database), slice A: the server core.
 *
 * While setup is open (never completed, and no person and no owner account
 * exist), every server start issues a one-time setup token and prints it
 * once in the log (`setup-token`). Only the token's SHA-256 is stored
 * (setup_state, migration 112); a new start replaces it. The token works
 * once: `POST /api/setup/token` exchanges it for a setup session, an 8-hour
 * secret in the `__Host-atlas_setup` cookie whose hash only is stored. The
 * other setup routes need that session. Once a person or an owner account
 * exists, or setup completed, every setup route is closed.
 *
 * Every refusal is one uniform 404 `not-found` (owner 2026-11-30): no or a
 * wrong session, a wrong or spent token, setup closed, a missing or foreign
 * Origin on a write, a wrong method or content type. Nothing tells a caller
 * which state the server is in. Only a request with a valid session can get
 * a 400 (malformed body) or a 422 `validation-failed` (a value the wizard
 * must correct).
 *
 * Settings: an environment key always wins over a stored value, and the
 * state names that key so the wizard shows the field as fixed (contract D,
 * D5 and criterion 8). A secret setting is sealed under the ATLAS_CURSOR_KEYS
 * keyring (createDeploymentSettingSeal); without that key Atlas refuses to
 * store one and says why. A secret's value never comes back: the state
 * answers `""` and whether one is held.
 *
 * Slice B: sign-in and mail. `POST /api/setup/sign-in/test` starts a real
 * test sign-in with the draft's values and answers the provider's address;
 * the browser returns to the address a real sign-in uses (identity's own
 * callback), where `setupCallback` takes it only when the Lax binding cookie
 * `__Host-atlas_setup_probe` and the state match one pending, unexpired
 * test (nonce and PKCE are checked by the code exchange); the test is
 * spent on first use, and every other callback goes on to identity
 * unchanged (lead decision 2026-11-30). `POST /api/setup/mail/test` sends
 * one test email. `PUT /api/setup/sign-in` and `PUT /api/setup/mail` save
 * the values only when they are exactly those of the last passed test (a
 * digest match; lead decision 2026-11-30); the admission choices need no
 * new test.
 *
 * Slice C1: the first administrator and completion. A passed test sign-in
 * binds the identity that signed in (issuer and subject; for Microsoft
 * Entra the tenant and object IDs) to the tested values' digest (lead
 * decision 2026-11-30, migration 117); the name and email address are for
 * display only. `POST /api/setup/complete` makes exactly that identity the
 * first administrator and completes setup in one transaction, once, only
 * while the sign-in values Atlas would use are the tested ones; when they
 * changed after the test, it clears the test and asks for a new one. The
 * next start applies the stored settings (setup-apply.mjs).
 *
 * The setup routes act before any person exists, so they are excluded from
 * MCP by the owner (x-managed-mcp.exclusions, family `setup`) and their
 * actions are decided here, never by policy (outside `POLICY_ACTIONS`).
 */
export const SETUP_PATH_PREFIX = "/api/setup/";
export const SETUP_COOKIE = "__Host-atlas_setup";
export const SETUP_SESSION_SECONDS = 8 * 60 * 60;
/** The contract's authorization actions of the setup operations. */
export const SETUP_ACTIONS = Object.freeze([
  "setup.token.exchange",
  "setup.state.read",
  "setup.organization.write",
  "setup.sign-in.test",
  "setup.sign-in.write",
  "setup.mail.test",
  "setup.mail.write",
  "setup.complete",
]);
/** The audit action of the first administrator's grant (slice C1). */
export const SETUP_ADMINISTRATOR_AUDIT_ACTION = "setup.administrator.grant";
/** The binding cookie of a pending test sign-in (Lax: it rides the return). */
export const SETUP_PROBE_COOKIE = "__Host-atlas_setup_probe";
export const SETUP_PROBE_SECONDS = 15 * 60;
/** The seal binding of a pending test sign-in's held values. */
const PROBE_SEAL_KEY = "setup.sign-in-probe";
/** The longest organization short name (owner decision 2026-11-30). */
export const SHORT_NAME_MAX = 24;
export const NAME_MAX = 120;

const TOKEN_PREFIX = "atlas-setup-";
const TOKEN = /^atlas-setup-[A-Za-z0-9_-]{43}$/;
const SESSION = /^[A-Za-z0-9_-]{43}$/;
const MAX_BODY_BYTES = 16384;
const CONTROL = /[\p{Cc}\p{Cf}\u2028\u2029]/u;

/** The stored keys of the organization settings. */
export const ORGANIZATION_SETTINGS = Object.freeze({
  name: "organization.name",
  shortName: "organization.short-name",
});

const sha256 = (text) => createHash("sha256").update(text, "utf8").digest();
const sameDigest = (a, b) =>
  Buffer.isBuffer(a) && a.length === b.length && timingSafeEqual(a, b);

/**
 * A refusal a person must correct (422), with a plain sentence and `code`
 * (`validation-failed` unless a client must tell this refusal apart).
 */
export class SetupValidationError extends Error {
  constructor(message, code = "validation-failed") {
    super(message);
    this.name = "SetupValidationError";
    this.code = code;
  }
}

/**
 * DG-401 (owner decision 2026-12-01): a typed first administrator sent while
 * the stored sign-in is not Atlas's own with email and password on (409).
 */
export class SetupConflictError extends Error {
  constructor(message) {
    super(message);
    this.name = "SetupConflictError";
    this.code = ADMINISTRATOR_NOT_OFFERED;
  }
}
export const ADMINISTRATOR_NOT_OFFERED = "administrator-not-offered";
/** The code of a finish call that names no first administrator at all. */
export const ADMINISTRATOR_REQUIRED = "administrator-required";
const ADMINISTRATOR_NAME_MAX = 120;

/**
 * `store` is the managed store; `setup` is `config.services.setup`
 * (`{ publicOrigin, environment, secrets }`); `keys` the parsed
 * ATLAS_CURSOR_KEYS keyring or null; `probes` the connection tests
 * (setup-probes.mjs, a test seam); `applyOrganization` puts the
 * organization names in effect (composition passes organization.mjs's
 * setOrganizationOverride; nothing by default).
 */
export function createSetupService({
  store,
  setup,
  keys = null,
  clock = () => new Date(),
  logger = () => {},
  random = randomBytes,
  probes = createSetupProbes(),
  hashPassword = hashEnginePassword,
  applyOrganization = () => {},
}) {
  const environment = setup?.environment ?? {};
  const secrets = setup?.secrets ?? {};
  const publicOrigin = setup?.publicOrigin ?? null;
  const seal = keys ? createDeploymentSettingSeal(keys) : null;
  // Tested values are recorded keyed, never as a plain hash of a secret.
  const keyedTest = keys ? createSetupTestDigest(keys) : null;
  const tested = (digest) => (keyedTest ? keyedTest(digest) : digest);
  const now = () => new Date(clock());

  /** One setting as the wizard sees it: the environment key wins. */
  const setting = (storedValue, environmentKey, { secret = false } = {}) => {
    const fixed =
      environmentKey !== undefined &&
      Object.hasOwn(environment, environmentKey);
    const value = fixed ? environment[environmentKey] : storedValue;
    return {
      value: secret ? "" : (value ?? ""),
      source: fixed
        ? { kind: "environment", key: environmentKey }
        : { kind: "stored" },
      ...(secret ? { secret: true, secretSet: value != null } : {}),
    };
  };

  /** Stored values of `keys`, secrets opened (an unopenable one is absent). */
  const storedValues = async (tx, keyList) => {
    const rows = await tx.setup.settings(keyList);
    const values = new Map();
    for (const [key, row] of rows) {
      if (!row.sealed) values.set(key, row.value);
      else {
        const opened = seal?.open({ key, sealed: row.value }) ?? null;
        if (opened !== null) values.set(key, opened);
      }
    }
    return values;
  };

  /**
   * Writes settings in one transaction. A secret is sealed; without the
   * keyring Atlas refuses to store it and says why.
   */
  const writeSettings = async (tx, entries) => {
    for (const { key, value, secret = false } of entries) {
      if (secret && !seal)
        throw new SetupValidationError(
          "Atlas cannot store a secret yet: set ATLAS_CURSOR_KEYS, the key Atlas locks stored secrets with, and restart Atlas. Or set this value as an environment key instead.",
        );
      await tx.setup.putSetting(
        key,
        secret ? seal.seal({ key, value }) : value,
        secret,
        now(),
      );
    }
  };

  /**
   * The stored organization name and short name, or null for each one not
   * stored (owner decision 2026-11-30: they override the pack's). The one
   * place the stored name is read, so dropping the override is one change.
   */
  const storedOrganization = async (tx) => {
    const values = await storedValues(tx, Object.values(ORGANIZATION_SETTINGS));
    return {
      name: values.get(ORGANIZATION_SETTINGS.name) ?? null,
      shortName: values.get(ORGANIZATION_SETTINGS.shortName) ?? null,
    };
  };

  /**
   * DG-505: the organization's names in effect, `{ name, shortName }`, each
   * null when nothing sets it: the environment key, else the stored value
   * once setup completed, as a start reads them (setup-apply.mjs). Plain
   * text; whoever shows it escapes it.
   */
  const organizationInEffect = async (tx) => {
    const state = await tx.setup.state();
    const stored = state?.completed_at
      ? await storedOrganization(tx)
      : { name: null, shortName: null };
    const pick = (field) =>
      plainName(environment[ORGANIZATION_ENVIRONMENT[field]]) ??
      plainName(stored[field] ?? undefined);
    return { name: pick("name"), shortName: pick("shortName") };
  };

  /**
   * DG-505: puts the names in effect now, once setup completed. Setup is
   * already complete when this runs, so a failed read is logged and the
   * next start applies them.
   */
  const applyInEffect = async () => {
    try {
      applyOrganization(await store.read((tx) => organizationInEffect(tx)));
    } catch (error) {
      logSafely(logger, {
        event: "setup-organization-not-applied",
        code: typeof error?.code === "string" ? error.code : "store-failed",
      });
    }
  };

  /** Whether `secret` is the live setup session (setup open, unexpired). */
  const admitted = async (tx, secret) => {
    if (typeof secret !== "string" || !SESSION.test(secret)) return false;
    if (!(await tx.setup.open())) return false;
    const state = await tx.setup.state();
    return Boolean(
      state?.session_hash &&
      state.session_expires_at > now() &&
      sameDigest(state.session_hash, sha256(secret)),
    );
  };

  /** What the connection settings read: environment, secrets, stored. */
  const sourcesOf = async (tx) => ({
    environment,
    secrets,
    stored: await storedValues(tx, CONNECTION_SETTING_KEYS),
  });

  /** The last test sign-in's result, or null. */
  const signInTestOf = (row) => {
    if (typeof row?.sign_in_result !== "string") return null;
    try {
      const { kind, message, providerCode } = JSON.parse(row.sign_in_result);
      return {
        kind,
        message,
        ...(providerCode !== undefined ? { providerCode } : {}),
      };
    } catch {
      return null;
    }
  };

  /**
   * The sign-in Atlas would use now (stored values, the environment
   * winning): `{ provider, tested }`, `tested` the keyed digest a passed
   * test of exactly these values recorded; null while they are incomplete.
   */
  const currentSignIn = (sources) => {
    try {
      const { connection, digest } = signInFrom({}, sources, { full: true });
      return {
        provider: connection.provider,
        tested: tested(digest),
        // Personal sign-in: whether Google and email and password are on.
        // Entra has neither (its people sign in with Microsoft only).
        google: connection.provider === "entra" || connection.clientId !== "",
        emailPassword: connection.emailPassword === true,
      };
    } catch (error) {
      if (error instanceof ConnectionError) return null;
      throw error;
    }
  };

  /**
   * Whether the state row's tested identity belongs to `current`: a passed
   * test of exactly the values Atlas would use, by the provider's kind of
   * identity (Microsoft Entra names a tenant and object ID, Google not).
   */
  const bound = (row, current) =>
    Boolean(
      current &&
      row?.tested_issuer &&
      sameDigest(row.sign_in_tested, current.tested) &&
      (current.provider === "entra") === (row.tested_tenant_id !== null),
    );

  const stateOf = async (tx) => {
    const organization = await storedOrganization(tx);
    const row = await tx.setup.state();
    const sources = await sourcesOf(tx);
    const current = currentSignIn(sources);
    return {
      capabilities: {
        // DG-399 (Enterprise single sign-on) has not landed: hidden.
        identity: { entra: true, "better-auth": true, "enterprise-sso": false },
        // Owner decision 2026-11-30: open admission is built but hidden.
        admission: { open: false },
        // Owner decision 2026-11-30: the logo upload is deferred.
        logo: false,
      },
      organization: {
        name: setting(organization.name, ORGANIZATION_ENVIRONMENT.name),
        shortName: setting(
          organization.shortName,
          ORGANIZATION_ENVIRONMENT.shortName,
        ),
        // Always the environment's: the address cannot be stored.
        publicOrigin: {
          value: publicOrigin ?? "",
          source: { kind: "environment", key: "ATLAS_PUBLIC_ORIGIN" },
        },
      },
      ...connectionState(sources),
      signInTest: signInTestOf(row),
      // Who becomes the first administrator: the person whose test sign-in
      // passed with exactly the settings Atlas would use (read-only).
      administrator: bound(row, current)
        ? {
            provider: current.provider,
            name: row.tested_name ?? "",
            email: row.tested_email ?? "",
          }
        : null,
    };
  };

  /** A ConnectionError as the 422 the wizard shows. */
  const asValidation = (run) => {
    try {
      return run();
    } catch (error) {
      if (error instanceof ConnectionError)
        throw new SetupValidationError(error.message, error.code);
      throw error;
    }
  };

  /**
   * Records a test sign-in's result and, when it passed, the digest it
   * proved and the identity that signed in, which are written and cleared
   * together. The identity never enters the shown result.
   */
  const recordSignIn = (tx, { identity = null, ...result }, digest) => {
    const passed =
      result.kind === "success" && digest !== null && identity !== null;
    return tx.setup.recordSignInResult(
      JSON.stringify(result),
      passed ? digest : null,
      passed ? identity : null,
    );
  };

  return Object.freeze({
    publicOrigin,
    /**
     * At server start: while setup is open, a new token replaces any earlier
     * one (and ends its session) and is logged once. Never throws.
     */
    async issueToken() {
      try {
        const token = `${TOKEN_PREFIX}${random(32).toString("base64url")}`;
        const issued = await store.transaction(async (tx) => {
          if (!(await tx.setup.open())) return false;
          await tx.setup.state({ lock: true });
          await tx.setup.issueToken(sha256(token), now());
          return true;
        });
        if (issued)
          logSafely(logger, {
            event: "setup-token",
            token,
            message: publicOrigin
              ? `Atlas is not set up yet. Open ${publicOrigin}/setup and enter this one-time setup token; restarting Atlas replaces it.`
              : "Atlas is not set up yet. Open its address at /setup and enter this one-time setup token; restarting Atlas replaces it.",
          });
        return { issued };
      } catch (error) {
        logSafely(logger, {
          event: "setup-token-failed",
          code: typeof error?.code === "string" ? error.code : "store-failed",
        });
        return { issued: false };
      }
    },
    /** The new session secret for a valid unused token, else null. */
    async exchangeToken(token) {
      if (typeof token !== "string" || !TOKEN.test(token)) return null;
      const secret = random(32).toString("base64url");
      const at = now();
      const accepted = await store.transaction(async (tx) => {
        if (!(await tx.setup.open())) return false;
        const state = await tx.setup.state({ lock: true });
        if (
          !state?.token_hash ||
          state.token_used_at ||
          !sameDigest(state.token_hash, sha256(token))
        )
          return false;
        return tx.setup.useToken(
          sha256(secret),
          new Date(at.getTime() + SETUP_SESSION_SECONDS * 1000),
          at,
        );
      });
      return accepted ? secret : null;
    },
    /** Whether `secret` is the live setup session. */
    admits(secret) {
      return store.read((tx) => admitted(tx, secret));
    },
    /** The wizard's state, or null without a live session. */
    state(secret) {
      return store.read(async (tx) =>
        (await admitted(tx, secret)) ? stateOf(tx) : null,
      );
    },
    /**
     * Stores the organization's name and short name; null without a live
     * session. A field an environment key fixes may be omitted or sent
     * unchanged; anything else for it is refused.
     */
    saveOrganization(secret, input) {
      return store.transaction(async (tx) => {
        // The session first: a caller without one learns nothing from a
        // refused value.
        if (!(await admitted(tx, secret))) return null;
        await writeSettings(tx, organizationEntries(input));
        return stateOf(tx);
      });
    },
    /** Stores settings (secrets sealed); null without a live session. */
    saveSettings(secret, entries) {
      return store.transaction(async (tx) => {
        if (!(await admitted(tx, secret))) return null;
        await writeSettings(tx, entries);
        return true;
      });
    },
    /**
     * Starts a test sign-in with `draft`'s values; null without a live
     * session. `{ authorizationUrl, binding }` (the binding secret goes in
     * the probe cookie; only its hash and the state's are stored) or
     * `{ result }`, a failure already recorded.
     */
    async beginSignInTest(secret, draft) {
      const resolved = await store.read(async (tx) => {
        if (!(await admitted(tx, secret))) return null;
        const sources = await sourcesOf(tx);
        return asValidation(() => signInFrom(draft, sources));
      });
      if (!resolved) return null;
      if (resolved.connection.clientId === "")
        throw new SetupValidationError(
          "Sign-in with Google is off, so there is nothing to test: email and password needs no test. Save the settings.",
        );
      if (!publicOrigin)
        throw new SetupValidationError(
          "Atlas cannot test sign-in yet: set ATLAS_PUBLIC_ORIGIN, the address people open Atlas at, and restart Atlas.",
        );
      // The held attempt carries the secret: sealed, as a stored secret.
      if (!seal)
        throw new SetupValidationError(
          "Atlas cannot test sign-in yet: set ATLAS_CURSOR_KEYS, the key Atlas locks stored secrets with, and restart Atlas.",
        );
      const { connection, digest } = resolved;
      const redirectUri = `${publicOrigin}${SIGN_IN_PROVIDERS[connection.provider].callbackPath}`;
      const begun = await probes.beginSignIn(connection, redirectUri);
      if (begun.result) {
        const recorded = await store.transaction(async (tx) => {
          if (!(await admitted(tx, secret))) return false;
          await tx.setup.state({ lock: true });
          await recordSignIn(tx, begun.result, null);
          return true;
        });
        return recorded ? { result: begun.result } : null;
      }
      const { authorizationUrl, state, nonce, pkceVerifier } = begun.start;
      const binding = random(32).toString("base64url");
      const sealed = seal.seal({
        key: PROBE_SEAL_KEY,
        value: JSON.stringify({
          connection,
          redirectUri,
          nonce,
          pkceVerifier,
          digest: digest.toString("base64url"),
        }),
      });
      const held = await store.transaction(async (tx) => {
        if (!(await admitted(tx, secret))) return false;
        await tx.setup.state({ lock: true });
        return tx.setup.holdProbe({
          stateHash: sha256(state),
          bindingHash: sha256(binding),
          sealed,
          expiresAt: new Date(now().getTime() + SETUP_PROBE_SECONDS * 1000),
        });
      });
      return held ? { authorizationUrl, binding } : null;
    },
    /**
     * Finishes the test sign-in a callback at `path` with query `search`
     * returns, when `binding` (the probe cookie) and the callback's one
     * state match the pending, unexpired test while setup is open: spends
     * it (first use only), exchanges the code (nonce and PKCE checked) and
     * records the result. `{ result }`, or null for any other callback,
     * which then goes on to identity unchanged.
     */
    async completeSignInTest({ path, search, binding }) {
      if (!seal || typeof binding !== "string" || !SESSION.test(binding))
        return null;
      if (typeof search !== "string" || search.length > 16384) return null;
      const states = new URLSearchParams(search).getAll("state");
      if (states.length !== 1 || !states[0] || states[0].length > 512)
        return null;
      const [state] = states;
      const sealed = await store.transaction(async (tx) => {
        if (!(await tx.setup.open())) return null;
        return tx.setup.takeProbe({
          stateHash: sha256(state),
          bindingHash: sha256(binding),
          at: now(),
        });
      });
      if (!sealed) return null;
      let attempt = null;
      try {
        attempt = JSON.parse(seal.open({ key: PROBE_SEAL_KEY, sealed }));
      } catch {
        attempt = null;
      }
      const valid =
        attempt &&
        SIGN_IN_PROVIDERS[attempt.connection?.provider] &&
        new URL(attempt.redirectUri).pathname === path;
      const result = valid
        ? await probes.completeSignIn(
            attempt,
            `${attempt.redirectUri}${search}`,
            state,
          )
        : Object.freeze({
            kind: "failure",
            message:
              "The test sign-in could not be finished. Start the test again.",
          });
      await store.transaction(async (tx) => {
        // Setup may have completed during the exchange: record nothing then.
        if (!(await tx.setup.open())) return false;
        await tx.setup.state({ lock: true });
        await recordSignIn(
          tx,
          result,
          valid ? tested(Buffer.from(attempt.digest, "base64url")) : null,
        );
      });
      const { identity: _identity, ...shown } = result;
      return { result: Object.freeze(shown) };
    },
    /**
     * Sends one test email with `input.draft`'s SMTP values to `input.to`
     * and records whether they passed; null without a live session.
     */
    async testMail(secret, input) {
      const resolved = await store.read(async (tx) => {
        if (!(await admitted(tx, secret))) return null;
        const sources = await sourcesOf(tx);
        return asValidation(() => {
          const mail = mailFrom(input.draft, sources);
          if (!mail.smtp)
            throw new ConnectionError(
              "Only an SMTP server is tested; the other choices need no test.",
            );
          if (!validAddress(input.to))
            throw new ConnectionError(
              "Send the test email to one plain address such as you@example.org.",
            );
          return mail;
        });
      });
      if (!resolved) return null;
      // Its record would hash the password: only keyed, as a stored secret.
      if (!keyedTest && resolved.smtp.password)
        throw new SetupValidationError(
          "Atlas cannot test a mail password yet: set ATLAS_CURSOR_KEYS, the key Atlas locks stored secrets with, and restart Atlas.",
        );
      const result = await probes.testMail(resolved.smtp, input.to);
      const recorded = await store.transaction(async (tx) => {
        if (!(await admitted(tx, secret))) return false;
        await tx.setup.state({ lock: true });
        await tx.setup.recordMailTested(
          result.kind === "success" ? tested(resolved.digest) : null,
        );
        return true;
      });
      return recorded ? result : null;
    },
    /**
     * Saves the sign-in settings; null without a live session. The
     * connection values must be exactly those of the last passed test.
     */
    saveSignIn(secret, draft) {
      return store.transaction(async (tx) => {
        if (!(await admitted(tx, secret))) return null;
        const row = await tx.setup.state({ lock: true });
        const sources = await sourcesOf(tx);
        const { connection, digest, entries } = asValidation(() =>
          signInFrom(draft, sources, { full: true }),
        );
        // Without Google, personal sign-in has nothing a test proves.
        if (
          connection.clientId !== "" &&
          !sameDigest(row?.sign_in_tested, tested(digest))
        )
          throw new SetupValidationError(
            "Test sign-in with these settings before saving them.",
          );
        await writeSettings(tx, entries);
        return stateOf(tx);
      });
    },
    /**
     * Saves the mail settings; null without a live session. SMTP values
     * must be exactly those of the last passed test email.
     */
    saveMail(secret, draft) {
      return store.transaction(async (tx) => {
        if (!(await admitted(tx, secret))) return null;
        const row = await tx.setup.state({ lock: true });
        const sources = await sourcesOf(tx);
        const { digest, entries } = asValidation(() =>
          mailFrom(draft, sources),
        );
        if (digest && !sameDigest(row?.mail_tested, tested(digest)))
          throw new SetupValidationError(
            "Send a test email with these settings before saving them.",
          );
        await writeSettings(tx, entries);
        return stateOf(tx);
      });
    },
    /**
     * Completes setup (slice C1); null without a live session, so a second
     * call is the uniform 404. In one transaction: the identity of the
     * passed test sign-in becomes the first administrator, setup is marked
     * complete, and the session, the pending test, both tested digests and
     * the tested identity are cleared (migration 117 refuses any other
     * completion). When the sign-in values Atlas would use are no longer the
     * tested ones, the test is cleared instead and a new one is asked for.
     * `{ restart: true }`: the stored sign-in and mail settings apply at the
     * next start. The organization's names apply at once (DG-505, owner
     * decision 2026-12-01): this server shows them from the next page it
     * serves; another running instance picks them up at its next start.
     *
     * DG-401 (owner decision 2026-12-01): with Atlas's own sign-in and email
     * and password on, `administrator` (`{ email, password, name? }`, the
     * request body's) names the first administrator instead: whoever holds
     * the setup session becomes it, with no test sign-in. The password is
     * checked by the engine's rules and hashed by its hasher before the
     * transaction; the owner user, its password account and the completion
     * are one transaction. The password is never stored elsewhere, logged
     * or put in an answer. Sent under any other sign-in, it is refused
     * (SetupConflictError) and nothing changes.
     */
    async completeSetup(secret, { requestId, administrator } = {}) {
      const typed =
        administrator === undefined ? null : typedAdministrator(administrator);
      const passwordHash = typed ? await hashPassword(typed.password) : null;
      const outcome = await store.transaction(
        async (tx) => {
          if (!(await admitted(tx, secret))) return null;
          const row = await tx.setup.state({ lock: true });
          // A finish call that waited for the row lock while another one
          // completed setup answers the same 404 as any later call.
          if (!row || row.completed_at || !row.session_hash) return null;
          const organization = await storedOrganization(tx);
          // An environment name that is blank once made plain (config.mjs)
          // names nothing, as at start.
          if (
            !organization.name &&
            !plainName(environment[ORGANIZATION_ENVIRONMENT.name])
          )
            throw new SetupValidationError(
              "Name the organization before finishing setup.",
            );
          const current = currentSignIn(await sourcesOf(tx));
          if (!current)
            throw new SetupValidationError(
              "Save the sign-in settings before finishing setup.",
            );
          const at = now();
          if (typed) {
            if (current.provider !== "better-auth" || !current.emailPassword)
              throw new SetupConflictError(
                "The first administrator is named by email and password only when people sign in with Atlas's own sign-in and email and password is on.",
              );
            await tx.setup.createPasswordOwner({
              name: typed.name,
              email: typed.email,
              passwordHash,
              at,
            });
            if (!(await tx.setup.complete(at)))
              throw new Error("setup did not complete");
            return { restart: true };
          }
          if (!current.google)
            throw new SetupValidationError(
              "Name the first administrator: an email address and a password.",
              ADMINISTRATOR_REQUIRED,
            );
          if (!bound(row, current)) {
            // A test of other values (or an identity of another kind) no
            // longer proves anything: cleared, and this clearing commits.
            if (row?.sign_in_tested || row?.tested_issuer) {
              await tx.setup.clearSignInTest();
              return { retest: true };
            }
            throw new SetupValidationError(
              "Test sign-in before finishing setup: the person who signs in becomes the first administrator.",
            );
          }
          // The tested identity's provider: Entra's tenant and object ID, or
          // the Google account of Atlas's own sign-in.
          if (current.provider === "entra") {
            const subject = await tx.subjects.upsert({
              tenantId: row.tested_tenant_id,
              objectId: row.tested_object_id,
              displayName:
                row.tested_name ?? row.tested_email ?? row.tested_object_id,
              identityProvider: "entra",
              externalSubject: null,
            });
            const locked = await tx.administration.lock({
              tenantId: row.tested_tenant_id,
              id: subject.id,
            });
            // Invited: eligible outside the eligibility groups (DG-130).
            const invited = await tx.administration.invite({
              tenantId: row.tested_tenant_id,
              id: subject.id,
              expectedVersion: locked.adminVersion,
              invitedBy: subject.id,
            });
            const change = await tx.administration.grant({
              tenantId: row.tested_tenant_id,
              id: subject.id,
              expectedVersion: invited.version,
              grantedBy: subject.id,
              via: "operator",
            });
            await tx.audit.append({
              actorId: subject.id,
              action: SETUP_ADMINISTRATOR_AUDIT_ACTION,
              resourceId: subject.id,
              resourceVersion: change.version,
              requestId,
              details: {
                grantId: change.grantId,
                invitationId: invited.invitationId,
                authority: "setup",
              },
            });
          } else
            await tx.setup.createGoogleOwner({
              subject: row.tested_subject,
              name: row.tested_name ?? row.tested_email,
              email: row.tested_email,
              at,
            });
          if (!(await tx.setup.complete(at)))
            throw new Error("setup did not complete");
          return { restart: true };
        },
        { policyMutation: true },
      );
      if (outcome?.retest)
        throw new SetupValidationError(
          "The sign-in settings changed after the test. Test sign-in again; the person who signs in becomes the first administrator.",
        );
      if (outcome?.restart) await applyInEffect();
      return outcome;
    },
    /** The stored organization override (server start reads it, slice C). */
    storedOrganization() {
      return store.read((tx) => storedOrganization(tx));
    },
    /**
     * DG-505: the organization's names in effect (the environment's, else
     * what a completed setup stored), each null when nothing sets it. The
     * development start puts them in effect, as a deployment's start does.
     */
    organizationInEffect() {
      return store.read((tx) => organizationInEffect(tx));
    },
  });

  /** The organization step's settings, or a SetupValidationError. */
  function organizationEntries(input) {
    const entries = [];
    for (const [field, max, label] of [
      ["name", NAME_MAX, "The organization name"],
      ["shortName", SHORT_NAME_MAX, "The short name"],
    ]) {
      const environmentKey = ORGANIZATION_ENVIRONMENT[field];
      const raw = input?.[field];
      if (Object.hasOwn(environment, environmentKey)) {
        if (raw !== undefined && raw !== environment[environmentKey])
          throw new SetupValidationError(
            `${label} is set by ${environmentKey}; change it there.`,
          );
        continue;
      }
      if (typeof raw !== "string")
        throw new SetupValidationError(`${label} is required.`);
      const value = raw.trim();
      if (!value) throw new SetupValidationError(`${label} is required.`);
      if ([...value].length > max)
        throw new SetupValidationError(
          `${label} has at most ${max} characters.`,
        );
      if (CONTROL.test(value) || !value.isWellFormed())
        throw new SetupValidationError(
          `${label} contains a character Atlas cannot show.`,
        );
      entries.push({ key: ORGANIZATION_SETTINGS[field], value });
    }
    const extra = Object.keys(input ?? {}).find(
      (field) => field !== "name" && field !== "shortName",
    );
    if (extra)
      throw new SetupValidationError(
        `The organization has no setting ${JSON.stringify(extra.slice(0, 32))}.`,
      );
    return entries;
  }
}

/**
 * DG-401: the typed first administrator, `{ email, password, name }`, or a
 * SetupValidationError. Exactly `email`, `password` and an optional `name`;
 * the email address is normalised as an invitation's, the password follows
 * the engine's rules, and the name (the address when omitted) is plain text.
 * No refusal repeats a value.
 */
function typedAdministrator(input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new SetupValidationError("The first administrator is not valid.");
  const extra = Object.keys(input).find(
    (field) => !["email", "password", "name"].includes(field),
  );
  if (extra)
    throw new SetupValidationError(
      `The first administrator has no field ${JSON.stringify(extra.slice(0, 32))}.`,
    );
  const email = normaliseInvitationEmail(input.email);
  if (!email)
    throw new SetupValidationError(
      "Enter the administrator's email address, such as you@example.org.",
    );
  if (!passwordText(input.password))
    throw new SetupValidationError(
      `The password has ${PASSWORD_MIN} to ${PASSWORD_MAX} characters.`,
    );
  let name = email;
  if (input.name !== undefined) {
    if (typeof input.name !== "string")
      throw new SetupValidationError("The name is not valid text.");
    name = input.name.trim() || email;
    if ([...name].length > ADMINISTRATOR_NAME_MAX)
      throw new SetupValidationError(
        `The name has at most ${ADMINISTRATOR_NAME_MAX} characters.`,
      );
    if (CONTROL.test(name) || !name.isWellFormed())
      throw new SetupValidationError(
        "The name contains a character Atlas cannot show.",
      );
  }
  return { email, password: input.password, name };
}

// One `name` cookie value; a repeated or malformed one is none.
function cookieValue(req, name) {
  const header = req.headersDistinct?.cookie ?? [];
  const values = [];
  for (const line of header)
    for (const part of line.split(";")) {
      const at = part.indexOf("=");
      if (at < 0) continue;
      if (part.slice(0, at).replace(/^[ \t]+|[ \t]+$/g, "") === name)
        values.push(part.slice(at + 1).replace(/^[ \t]+|[ \t]+$/g, ""));
    }
  return values.length === 1 && SESSION.test(values[0]) ? values[0] : null;
}

// Exactly one Origin, the configured address; a Sec-Fetch-Site, if sent,
// says same-origin (better-auth.mjs assertSameOriginPost).
function sameOrigin(req, origin) {
  if (!origin) return false;
  const origins = req.headersDistinct?.origin ?? [];
  const sites = req.headersDistinct?.["sec-fetch-site"] ?? [];
  return (
    origins.length === 1 &&
    origins[0] === origin &&
    sites.length <= 1 &&
    (sites.length === 0 || sites[0] === "same-origin")
  );
}

/** The setup routes and their one method each (contract 1.43.0). */
export const SETUP_ROUTES = Object.freeze({
  "/api/setup/token": "POST",
  "/api/setup/state": "GET",
  "/api/setup/organization": "PUT",
  "/api/setup/sign-in/test": "POST",
  "/api/setup/sign-in": "PUT",
  "/api/setup/mail/test": "POST",
  "/api/setup/mail": "PUT",
  "/api/setup/complete": "POST",
});

/** Where a test sign-in returns: the addresses real sign-ins use. */
export const SETUP_CALLBACK_PATHS = Object.freeze(
  Object.values(SIGN_IN_PROVIDERS).map((provider) => provider.callbackPath),
);

// The request body's own fields: `draft` (an object) and, for the mail
// test, `to`; anything else is a 422.
function bodyOf(body, fields) {
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new SetupValidationError("The request is not valid.");
  const extra = Object.keys(body).find((field) => !fields.includes(field));
  if (extra)
    throw new SetupValidationError(
      `The request has no field ${JSON.stringify(extra.slice(0, 32))}.`,
    );
  if (
    body.draft !== undefined &&
    (!body.draft || typeof body.draft !== "object" || Array.isArray(body.draft))
  )
    throw new SetupValidationError("The settings are not valid.");
  return body;
}

/**
 * The setup routes under `/api/setup/`. `dependencies.setup` is the setup
 * service; without it (no store composed) every setup path is 404.
 */
export async function setupRoute({
  req,
  res,
  path,
  requestId,
  dependencies,
  logger,
}) {
  const setup = dependencies?.setup;
  const notFound = () =>
    failure(req, res, 404, "not-found", "Resource was not found.", requestId);
  const method = Object.hasOwn(SETUP_ROUTES, path)
    ? SETUP_ROUTES[path]
    : undefined;
  if (!setup || !method || req.method !== method) return notFound();
  try {
    if (method !== "GET") {
      if (!sameOrigin(req, setup.publicOrigin)) return notFound();
      try {
        requireJsonContentType(req);
      } catch {
        return notFound();
      }
    }
    if (path === "/api/setup/token") {
      let body;
      try {
        body = await readJsonBody(req, MAX_BODY_BYTES);
      } catch {
        return notFound();
      }
      const secret = await setup.exchangeToken(body.token);
      if (!secret) return notFound();
      logSafely(logger ?? (() => {}), { event: "setup-token-used" });
      res.setHeader(
        "Set-Cookie",
        `${SETUP_COOKIE}=${secret}; Path=/; Max-Age=${SETUP_SESSION_SECONDS}; Secure; HttpOnly; SameSite=Strict`,
      );
      res.writeHead(204);
      return res.end();
    }
    const secret = cookieValue(req, SETUP_COOKIE);
    if (!secret) return notFound();
    if (path === "/api/setup/state") {
      const state = await setup.state(secret);
      return state ? json(req, res, 200, state) : notFound();
    }
    // The writes and tests: the session is checked before the body is
    // read, so a caller without one learns nothing from a 400 or 422.
    if (!(await setup.admits(secret))) return notFound();
    let body;
    try {
      body = await readJsonBody(req, MAX_BODY_BYTES);
    } catch (error) {
      return failure(
        req,
        res,
        error?.status ?? 400,
        error?.code ?? "invalid-request",
        error?.message ?? "Invalid request.",
        requestId,
      );
    }
    try {
      if (path === "/api/setup/organization") {
        const state = await setup.saveOrganization(secret, body);
        return state ? json(req, res, 200, state) : notFound();
      }
      if (path === "/api/setup/sign-in/test") {
        const { draft } = bodyOf(body, ["draft"]);
        const begun = await setup.beginSignInTest(secret, draft);
        if (!begun) return notFound();
        if (begun.result) return json(req, res, 200, { result: begun.result });
        res.setHeader(
          "Set-Cookie",
          `${SETUP_PROBE_COOKIE}=${begun.binding}; Path=/; Max-Age=${SETUP_PROBE_SECONDS}; Secure; HttpOnly; SameSite=Lax`,
        );
        return json(req, res, 200, {
          authorizationUrl: begun.authorizationUrl,
        });
      }
      if (path === "/api/setup/complete") {
        const { administrator } = bodyOf(body, ["administrator"]);
        const done = await setup.completeSetup(secret, {
          requestId,
          ...(administrator === undefined ? {} : { administrator }),
        });
        if (!done) return notFound();
        logSafely(logger ?? (() => {}), { event: "setup-completed" });
        res.setHeader(
          "Set-Cookie",
          `${SETUP_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict`,
        );
        return json(req, res, 200, done);
      }
      if (path === "/api/setup/mail/test") {
        const input = bodyOf(body, ["draft", "to"]);
        const result = await setup.testMail(secret, input);
        return result ? json(req, res, 200, { result }) : notFound();
      }
      const { draft } = bodyOf(body, ["draft"]);
      const state =
        path === "/api/setup/sign-in"
          ? await setup.saveSignIn(secret, draft)
          : await setup.saveMail(secret, draft);
      return state ? json(req, res, 200, state) : notFound();
    } catch (error) {
      if (error instanceof SetupValidationError)
        return failure(req, res, 422, error.code, error.message, requestId);
      if (error instanceof SetupConflictError)
        return failure(req, res, 409, error.code, error.message, requestId);
      throw error;
    }
  } catch (error) {
    logRequestFailed(logger ?? (() => {}), {
      requestId,
      route: "setup",
      status: 503,
      code: "service-unavailable",
      error,
    });
    if (res.headersSent) return res.destroy();
    return failure(
      req,
      res,
      503,
      "service-unavailable",
      "Service is unavailable.",
      requestId,
    );
  }
}

/**
 * A test sign-in's return, before identity sees the callback: true when it
 * was the setup wizard's (answered here), false for every other request,
 * which goes on to identity unchanged. It takes a GET to a sign-in callback
 * address only with the `__Host-atlas_setup_probe` cookie, and only when
 * that cookie and the callback's state match the one pending, unexpired
 * test while setup is open (setup.completeSignInTest).
 */
export async function setupCallback({
  req,
  res,
  path,
  requestId,
  dependencies,
  logger,
}) {
  const setup = dependencies?.setup;
  if (!setup || req.method !== "GET" || !SETUP_CALLBACK_PATHS.includes(path))
    return false;
  const binding = cookieValue(req, SETUP_PROBE_COOKIE);
  if (!binding) return false;
  try {
    const query = req.url.indexOf("?");
    const done = await setup.completeSignInTest({
      path,
      search: query < 0 ? "" : req.url.slice(query),
      binding,
    });
    if (!done) return false;
    logSafely(logger ?? (() => {}), {
      event: "setup-sign-in-tested",
      result: done.result.kind,
      ...(done.result.providerCode
        ? { providerCode: done.result.providerCode }
        : {}),
    });
    res.setHeader(
      "Set-Cookie",
      `${SETUP_PROBE_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`,
    );
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    // The wizard's sign-in window returns to /setup, which tells the
    // wizard to read the result from its state (slice C2).
    res.writeHead(303, { Location: "/setup" });
    res.end();
    return true;
  } catch (error) {
    logRequestFailed(logger ?? (() => {}), {
      requestId,
      route: "setup-callback",
      status: 503,
      code: "service-unavailable",
      error,
    });
    if (res.headersSent) res.destroy();
    else
      failure(
        req,
        res,
        503,
        "service-unavailable",
        "Service is unavailable.",
        requestId,
      );
    return true;
  }
}
