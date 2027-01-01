import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  createAdministratorAuthority,
  createGroupAdministratorEvidence,
  loadAdministrationFacts,
} from "./facts.mjs";
import { failure, logRequestFailed, logSafely } from "./http.mjs";
import {
  readSamlAcsForm,
  SAML_ACS_PATH,
  SSO_CALLBACK_PATH,
} from "./identity-port/better-auth.mjs";
import { evaluateAdministration } from "./policy.mjs";
import { commandAudit, createServiceContext } from "./service-context.mjs";
import {
  CONNECTION_SETTING_KEYS,
  ConnectionError,
  connectionState,
  signInFrom,
} from "./setup-connections.mjs";
import {
  createSetupProbes,
  GROUP_DECISIONS,
  samlConnection,
} from "./setup-probes.mjs";
import { refusalBehind, StoreError } from "./store-errors.mjs";
import {
  createDeploymentSettingSeal,
  createSetupTestDigest,
  MAX_SEALED_TOKEN_BYTES,
} from "./token-seal.mjs";

/**
 * DG-399 D7a (criterion 6, owner decision 2026-12-01): an administrator
 * changes the enterprise single sign-on settings after setup, for example
 * rotates the client secret.
 *
 * - Only a platform administrator reads, tests or saves (the route's gate,
 *   then the administration decision `admin.sign-in.manage` here); anyone
 *   else gets 404, as every administration route.
 * - Only the single sign-on fields are edited (lead decision L2): protocol,
 *   issuer, client ID, client secret, the SAML sign-on address, certificate
 *   and entity ID, the admission and administrator groups and the groups
 *   claim. The sign-in kind is not switched here. A deployment not on single
 *   sign-on, or whose setup never completed (its stored settings never
 *   apply), is told so and nothing is saved (409).
 * - The values are checked exactly as setup checks them (signInFrom, lead
 *   decision L3): a field an environment key fixes may be omitted or sent
 *   unchanged (a fixed secret only as ""), another value is 422 naming the
 *   key; a secret is never answered, and "" or omitted keeps the one held.
 * - A change to a value a test proves (the digest: protocol, issuer, client
 *   ID and secret, or the SAML address, certificate and entity ID) needs a
 *   passed test of exactly those values first; the group mapping alone
 *   saves without one.
 * - A save writes only the changed fields, sealed where secret, and audits
 *   `admin.sign-in.update` naming the changed fields (never a value). The
 *   stored settings apply at the next start, as setup's do (lead decision
 *   L1): the answer says a restart is needed. An environment key still wins
 *   over the stored key of the same name at that start (setup-apply.mjs).
 *
 * The test sign-in (lead decision L6) reuses setup's probe: it starts with
 * the administrator's session and returns to the address a real single
 * sign-on uses, where `signInSettingsCallback` takes it only with the
 * binding cookie `__Host-atlas_sign_in_probe` (SameSite=None for SAML, else
 * Lax). The pending test and the last result are deployment settings under
 * reserved keys the start never reads (`sign-in-test.probe`,
 * `sign-in-test.result`), both sealed under ATLAS_CURSOR_KEYS. The pending
 * test is spent on first use by a compare-and-swap; clearing writes ""
 * (the runtime has no DELETE on deployment_settings). The tested identity
 * is never stored and never becomes anything: the result keeps the plain
 * message, the provider code and the group decision only.
 */

/** The administration action of every sign-in settings operation. */
export const SIGN_IN_SETTINGS_ACTION = "admin.sign-in.manage";
/** The audit action of a save that changed something (details: fields). */
export const SIGN_IN_SETTINGS_AUDIT_ACTION = "admin.sign-in.update";
/** The binding cookie of a pending administrator test sign-in. */
export const SIGN_IN_PROBE_COOKIE = "__Host-atlas_sign_in_probe";
export const SIGN_IN_PROBE_SECONDS = 15 * 60;
/** Where the test's window lands when the provider returned (D7b's page). */
export const SIGN_IN_TEST_RETURN_PATH = "/administration/sign-in-test";
/** The reserved settings that hold the pending test and the last result. */
export const SIGN_IN_TEST_KEYS = Object.freeze({
  probe: "sign-in-test.probe",
  result: "sign-in-test.result",
});
/** Why a deployment's sign-in settings cannot be changed here (409 code). */
export const NOT_SINGLE_SIGN_ON = "sso-not-configured";
export const SETTINGS_NOT_STORED = "settings-not-stored";

const SSO_KIND = "enterprise-sso";
const SSO_KEY = /^sso\./;
const BINDING = /^[A-Za-z0-9_-]{43}$/;
const sha256 = (text) =>
  createHash("sha256").update(text, "utf8").digest("base64url");
const sameText = (a, b) =>
  typeof a === "string" &&
  typeof b === "string" &&
  a.length === b.length &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** A refusal with its HTTP status, code and plain sentence. */
export class SignInSettingsError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "SignInSettingsError";
    this.status = status;
    this.code = code;
  }
}
const invalid = (message) =>
  new SignInSettingsError(422, "validation-failed", message);

/** The store rolled back; a sign-in settings refusal answers as itself. */
function asRefusal(error) {
  throw refusalBehind(error, [SignInSettingsError]);
}

/** The request body: exactly `{ sso }`, an object. */
function ssoOf(input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw invalid("The request is not valid.");
  const extra = Object.keys(input).find((field) => field !== "sso");
  if (extra)
    throw invalid(
      `The request has no field ${JSON.stringify(extra.slice(0, 32))}.`,
    );
  if (!input.sso || typeof input.sso !== "object" || Array.isArray(input.sso))
    throw invalid("The single sign-on settings are not valid.");
  return input.sso;
}

/**
 * The operator's own environment: `setup` (config.services.setup) without
 * the keys the start filled from stored settings (`storedKeys`), so a field
 * shows as fixed only when an environment key really sets it.
 */
export function operatorEnvironment(setup, storedKeys = []) {
  const filled = new Set(storedKeys);
  const environment = Object.fromEntries(
    Object.entries(setup?.environment ?? {}).filter(
      ([name]) => !filled.has(name),
    ),
  );
  const secrets = {};
  const held = setup?.secrets ?? {};
  for (const name of Object.getOwnPropertyNames(held))
    if (!filled.has(name))
      Object.defineProperty(secrets, name, {
        value: held[name],
        enumerable: false,
      });
  return { environment, secrets };
}

/**
 * `config`: `store`, `tenantId`, `clock`, the administrator seams the other
 * administration services take, plus `setup` (config.services.setup),
 * `storedSetupKeys` (config.services.storedSetupKeys), `keys` (the cursor
 * keyring, or null), `probes`, `random`, `allowLoopbackIssuer`.
 * `context` replaces the service context (a test seam, as the other
 * services take it); the administration decision itself is not replaceable.
 */
export function createSignInSettingsServices(config) {
  const {
    store,
    tenantId,
    setup,
    storedSetupKeys = [],
    keys = null,
    clock = () => new Date(),
    random = randomBytes,
    // DG-64 S3a: the operator's private-network policy for the tests.
    probes = createSetupProbes({
      privateNetworks: setup?.probePrivateNetworks ?? "allow",
    }),
    allowLoopbackIssuer = false,
  } = config;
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
   * Current administrator evidence for `admin.sign-in.manage`, else
   * not-found (as design-default-services.mjs decides it).
   */
  async function administrator(tx, actor) {
    const state = await c.authenticate(tx, actor);
    const facts = await loadAdministrationFacts(tx, {
      tenantId: c.settings.tenantId,
      actor,
      now: state.now,
      action: SIGN_IN_SETTINGS_ACTION,
      authority,
      readBudget: state.readBudget,
      subjectId: null,
      countAdministrators: false,
    });
    const decision = evaluateAdministration({
      actor,
      action: SIGN_IN_SETTINGS_ACTION,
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
  const { environment, secrets } = operatorEnvironment(setup, storedSetupKeys);
  const publicOrigin = setup?.publicOrigin ?? null;
  const seal = keys ? createDeploymentSettingSeal(keys) : null;
  const keyedTest = keys ? createSetupTestDigest(keys) : null;
  const tested = (digest) =>
    (keyedTest ? keyedTest(digest) : digest).toString("base64url");
  const now = () => new Date(clock());
  const signInOf = (draft, sources, full = false) =>
    signInFrom(draft, sources, {
      full,
      allowLoopbackIssuer: allowLoopbackIssuer === true,
    });
  const asValidation = (run) => {
    try {
      return run();
    } catch (error) {
      if (error instanceof ConnectionError)
        throw new SignInSettingsError(
          422,
          error.code ?? "validation-failed",
          error.message,
        );
      throw error;
    }
  };

  const sourcesOf = async (tx) => {
    const rows = await tx.setup.settings([...CONNECTION_SETTING_KEYS]);
    const stored = new Map();
    for (const [key, row] of rows) {
      if (!row.sealed) stored.set(key, row.value);
      else {
        const opened = seal?.open({ key, sealed: row.value }) ?? null;
        if (opened !== null) stored.set(key, opened);
      }
    }
    return { environment, secrets, stored };
  };

  /** One reserved setting opened and parsed, or null. */
  const held = async (tx, key) => {
    const row = (await tx.setup.settings([key])).get(key);
    if (!row?.sealed || !row.value || !seal) return null;
    try {
      const value = JSON.parse(seal.open({ key, sealed: row.value }));
      return value && typeof value === "object"
        ? { value, raw: row.value }
        : null;
    } catch {
      return null;
    }
  };

  /** The last test's result as answered (SetupSignInTest), or null. */
  const shownTest = (record) => {
    const result = record?.value?.result;
    if (!result || typeof result.message !== "string") return null;
    const { kind, message, providerCode, groups } = result;
    return {
      kind,
      message,
      ...(typeof providerCode === "string" ? { providerCode } : {}),
      ...(kind === "success" && GROUP_DECISIONS.includes(groups)
        ? { groups }
        : {}),
    };
  };

  /** Whether these settings may be changed here, and why not. */
  const editability = async (tx, sources) => {
    const state = connectionState(sources).signIn;
    if (state.provider.value !== SSO_KIND)
      return { state, reason: NOT_SINGLE_SIGN_ON };
    if (!(await tx.setup.state())?.completed_at)
      return { state, reason: SETTINGS_NOT_STORED };
    return { state, reason: null };
  };

  const REFUSALS = Object.freeze({
    [NOT_SINGLE_SIGN_ON]:
      "This deployment does not sign people in with enterprise single sign-on, so there are no single sign-on settings to change here.",
    [SETTINGS_NOT_STORED]:
      "This deployment's sign-in is set by its environment keys only: setup never stored it, so a change here would never apply. Change the environment keys instead.",
  });
  const editable = async (tx) => {
    const sources = await sourcesOf(tx);
    const { reason } = await editability(tx, sources);
    if (reason) throw new SignInSettingsError(409, reason, REFUSALS[reason]);
    return sources;
  };

  /** The page's view (SignInSettings). Secrets answer "" and secretSet. */
  const view = async (tx) => {
    const sources = await sourcesOf(tx);
    const { state, reason } = await editability(tx, sources);
    const sso = state.provider.value === SSO_KIND;
    return {
      provider: state.provider.value,
      editable: reason === null,
      ...(reason ? { reason, message: REFUSALS[reason] } : {}),
      sso: sso ? state.sso : null,
      signInTest: sso
        ? shownTest(await held(tx, SIGN_IN_TEST_KEYS.result))
        : null,
    };
  };

  /** The keyed digest of the values Atlas would use now, or null. */
  const currentDigest = (sources) => {
    try {
      return tested(signInOf({}, sources, true).digest);
    } catch (error) {
      if (error instanceof ConnectionError) return null;
      throw error;
    }
  };

  const recordResult = async (
    tx,
    { identity = null, ...result },
    digest,
    actorId,
  ) => {
    const passed =
      result.kind === "success" && digest !== null && identity !== null;
    await tx.setup.putSetting(
      SIGN_IN_TEST_KEYS.result,
      seal.seal({
        key: SIGN_IN_TEST_KEYS.result,
        value: JSON.stringify({
          result,
          tested: passed ? digest : null,
          at: now().toISOString(),
          actorId,
        }),
      }),
      true,
      now(),
    );
  };

  const service = {
    /** GET: the page's view. */
    read({ actor }) {
      return store.read(async (tx) => {
        await administrator(tx, actor);
        return view(tx);
      });
    },
    /**
     * Starts a test sign-in with `input.sso`'s values: `{ authorizationUrl,
     * binding, saml }` (the binding secret goes in the probe cookie) or
     * `{ result }`, a failure already recorded.
     */
    async beginTest({ actor, input }) {
      const draft = ssoOf(input);
      const resolved = await store.read(async (tx) => {
        await administrator(tx, actor);
        const sources = await editable(tx);
        return asValidation(() => signInOf({ sso: draft }, sources));
      });
      if (!publicOrigin)
        throw invalid(
          "Atlas cannot test sign-in: set ATLAS_PUBLIC_ORIGIN, the address people open Atlas at, and restart Atlas.",
        );
      if (!seal)
        throw invalid(
          "Atlas cannot test sign-in: set ATLAS_CURSOR_KEYS, the key Atlas locks stored secrets with, and restart Atlas.",
        );
      const { connection, digest } = resolved;
      const saml = samlConnection(connection);
      const redirectUri = `${publicOrigin}${saml ? SAML_ACS_PATH : SSO_CALLBACK_PATH}`;
      const begun = await probes.beginSignIn(connection, redirectUri);
      if (begun.result) {
        await store.transaction(async (tx) => {
          await administrator(tx, actor);
          await tx.setup.putSetting(SIGN_IN_TEST_KEYS.probe, "", false, now());
          await recordResult(tx, begun.result, null, actor.id);
        });
        const { identity: _identity, ...shown } = begun.result;
        return { result: Object.freeze(shown) };
      }
      const {
        authorizationUrl,
        state,
        nonce,
        pkceVerifier,
        held: engine,
      } = begun.start;
      const binding = random(32).toString("base64url");
      const probe = JSON.stringify({
        stateHash: sha256(state),
        bindingHash: sha256(binding),
        expiresAt: now().getTime() + SIGN_IN_PROBE_SECONDS * 1000,
        actorId: actor.id,
        attempt: {
          connection,
          redirectUri,
          nonce,
          pkceVerifier,
          ...(engine ? { held: engine } : {}),
          digest: digest.toString("base64url"),
        },
      });
      if (Buffer.byteLength(probe, "utf8") > MAX_SEALED_TOKEN_BYTES)
        throw invalid(
          "These sign-in settings are too large to test. Check the certificate and the other values.",
        );
      await store.transaction(async (tx) => {
        await administrator(tx, actor);
        // One pending test: a new one replaces it and clears the last result.
        await tx.setup.putSetting(
          SIGN_IN_TEST_KEYS.probe,
          seal.seal({ key: SIGN_IN_TEST_KEYS.probe, value: probe }),
          true,
          now(),
        );
        await tx.setup.putSetting(SIGN_IN_TEST_KEYS.result, "", false, now());
      });
      return { authorizationUrl, binding, saml };
    },
    /**
     * Finishes the pending test a callback at `path` returns (query
     * `search`, or the SAML `form`), when `binding` and the state match it
     * unexpired: spends it, exchanges the code and records the result.
     * `{ result }`, or null for any other callback.
     */
    async completeTest({ path, search = "", form, binding }) {
      if (!seal || typeof binding !== "string" || !BINDING.test(binding))
        return null;
      if (typeof search !== "string" || search.length > 16384) return null;
      const posted = Buffer.isBuffer(form);
      const states = posted
        ? new URLSearchParams(form.toString("utf8")).getAll("RelayState")
        : new URLSearchParams(search).getAll("state");
      if (states.length !== 1 || !states[0] || states[0].length > 512)
        return null;
      const [state] = states;
      const probe = await store.transaction(async (tx) => {
        const pending = await held(tx, SIGN_IN_TEST_KEYS.probe);
        const value = pending?.value;
        if (
          !value ||
          !sameText(value.stateHash, sha256(state)) ||
          !sameText(value.bindingHash, sha256(binding)) ||
          !(value.expiresAt > now().getTime())
        )
          return null;
        // Spent on first use: only one callback wins the swap.
        const spent = await tx.setup.replaceSetting(
          SIGN_IN_TEST_KEYS.probe,
          pending.raw,
          "",
          false,
          now(),
        );
        return spent ? value : null;
      });
      if (!probe) return null;
      const { attempt } = probe;
      const valid =
        attempt?.connection?.provider === SSO_KIND &&
        samlConnection(attempt.connection) === posted &&
        new URL(attempt.redirectUri).pathname === path;
      const result = valid
        ? await probes.completeSignIn(
            attempt,
            `${attempt.redirectUri}${search}`,
            state,
            posted ? { form: form.toString("utf8") } : {},
          )
        : Object.freeze({
            kind: "failure",
            message:
              "The test sign-in could not be finished. Start the test again.",
          });
      await store.transaction((tx) =>
        recordResult(
          tx,
          result,
          valid ? tested(Buffer.from(attempt.digest, "base64url")) : null,
          probe.actorId,
        ),
      );
      const { identity: _identity, ...shown } = result;
      return { result: Object.freeze(shown) };
    },
    /**
     * Saves `input.sso`: `{ settings, restart, changed }`, `changed` the
     * stored keys written (none when nothing changed: nothing is written or
     * audited then).
     */
    async save({ actor, input, requestId }) {
      const draft = ssoOf(input);
      const audit = commandAudit(
        actor,
        SIGN_IN_SETTINGS_AUDIT_ACTION,
        requestId,
      );
      return store.transaction(async (tx) => {
        await administrator(tx, actor);
        const sources = await editable(tx);
        const { digest, entries } = asValidation(() =>
          signInOf({ sso: draft }, sources, true),
        );
        const proven = tested(digest);
        if (proven !== currentDigest(sources)) {
          const last = await held(tx, SIGN_IN_TEST_KEYS.result);
          if (!sameText(last?.value?.tested, proven))
            throw invalid(
              "Test sign-in with these settings before saving them.",
            );
        }
        const changed = entries.filter(
          ({ key, value }) =>
            SSO_KEY.test(key) && sources.stored.get(key) !== value,
        );
        if (changed.some(({ secret }) => secret) && !seal)
          throw invalid(
            "Atlas cannot store a secret: set ATLAS_CURSOR_KEYS, the key Atlas locks stored secrets with, and restart Atlas. Or set this value as an environment key instead.",
          );
        for (const { key, value, secret = false } of changed)
          await tx.setup.putSetting(
            key,
            secret ? seal.seal({ key, value }) : value,
            secret,
            now(),
          );
        const fields = changed.map(({ key }) => key);
        if (fields.length)
          await tx.audit.append({
            ...audit,
            resourceId: tenantId,
            details: { fields },
          });
        return {
          settings: await view(tx),
          restart: fields.length > 0,
          changed: fields,
        };
      });
    },
  };
  // Every method's store callbacks: a refusal thrown in one reaches the route.
  for (const [name, method] of Object.entries(service))
    service[name] = (...args) => method(...args).catch(asRefusal);
  return Object.freeze(service);
}

// One `name` cookie value; a repeated or malformed one is none.
function cookieValue(req, name) {
  const values = [];
  for (const line of req.headersDistinct?.cookie ?? [])
    for (const part of line.split(";")) {
      const at = part.indexOf("=");
      if (at < 0) continue;
      if (part.slice(0, at).replace(/^[ \t]+|[ \t]+$/g, "") === name)
        values.push(part.slice(at + 1).replace(/^[ \t]+|[ \t]+$/g, ""));
    }
  return values.length === 1 && BINDING.test(values[0]) ? values[0] : null;
}

const clearCookie = (saml) =>
  `${SIGN_IN_PROBE_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=${saml ? "None" : "Lax"}`;

/** The binding cookie a started test sets. */
export const signInProbeCookie = (binding, saml) =>
  `${SIGN_IN_PROBE_COOKIE}=${binding}; Path=/; Max-Age=${SIGN_IN_PROBE_SECONDS}; Secure; HttpOnly; SameSite=${saml ? "None" : "Lax"}`;

/**
 * An administrator's test sign-in returning, before identity sees the
 * callback (after setupCallback): true when it was the test's (answered
 * here), false for every other request. A GET to the single sign-on
 * callback is the test's only with the `__Host-atlas_sign_in_probe` cookie
 * and a state matching the one pending, unexpired test; otherwise it goes
 * on to identity unchanged. A POST to the SAML assertion consumer service
 * with that cookie is the test's (the rule setup follows, lead decision
 * L6): its form is read with the ACS's own bounds (400 or 413), and a form
 * no pending test matches answers 400 and clears the cookie, so the next
 * real sign-in in that browser goes to identity. Success clears the cookie
 * and answers 303 to SIGN_IN_TEST_RETURN_PATH.
 */
export async function signInSettingsCallback({
  req,
  res,
  path,
  requestId,
  dependencies,
  logger,
}) {
  const settings = dependencies?.signInSettings;
  const acs = req.method === "POST" && path === SAML_ACS_PATH;
  if (
    typeof settings?.completeTest !== "function" ||
    (!acs && (req.method !== "GET" || path !== SSO_CALLBACK_PATH))
  )
    return false;
  const binding = cookieValue(req, SIGN_IN_PROBE_COOKIE);
  if (!binding) return false;
  const refuse = (status, code, message) => {
    res.setHeader("Set-Cookie", clearCookie(acs));
    failure(req, res, status, code, message, requestId);
    return true;
  };
  try {
    let form;
    if (acs)
      try {
        form = await readSamlAcsForm(req);
      } catch (error) {
        if (error?.code === "request-too-large")
          return refuse(413, "request-too-large", "The answer is too large.");
        return refuse(400, "invalid-request", "Invalid request.");
      }
    const query = req.url.indexOf("?");
    const done = await settings.completeTest({
      path,
      ...(acs ? { form } : { search: query < 0 ? "" : req.url.slice(query) }),
      binding,
    });
    if (!done && acs)
      return refuse(
        400,
        "invalid-request",
        "This answer belongs to no pending test sign-in. Start the test again.",
      );
    if (!done) return false;
    logSafely(logger ?? (() => {}), {
      event: "admin-sign-in-tested",
      result: done.result.kind,
      ...(done.result.providerCode
        ? { providerCode: done.result.providerCode }
        : {}),
    });
    res.setHeader("Set-Cookie", clearCookie(acs));
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.writeHead(303, { Location: SIGN_IN_TEST_RETURN_PATH });
    res.end();
    return true;
  } catch (error) {
    logRequestFailed(logger ?? (() => {}), {
      requestId,
      route: "sign-in-settings-callback",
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
