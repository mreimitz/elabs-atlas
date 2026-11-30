import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { ORGANIZATION_ENVIRONMENT } from "./config.mjs";
import { failure, json, logRequestFailed, logSafely } from "./http.mjs";
import { readJsonBody, requireJsonContentType } from "./routes/body.mjs";
import { createDeploymentSettingSeal } from "./token-seal.mjs";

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
]);
/** The longest organization short name (owner decision 2026-11-30). */
export const SHORT_NAME_MAX = 24;
export const NAME_MAX = 120;

const TOKEN_PREFIX = "atlas-setup-";
const TOKEN = /^atlas-setup-[A-Za-z0-9_-]{43}$/;
const SESSION = /^[A-Za-z0-9_-]{43}$/;
const MAX_BODY_BYTES = 4096;
const CONTROL = /[\p{Cc}\p{Cf}\u2028\u2029]/u;

/** The stored keys of the organization settings. */
export const ORGANIZATION_SETTINGS = Object.freeze({
  name: "organization.name",
  shortName: "organization.short-name",
});

const sha256 = (text) => createHash("sha256").update(text, "utf8").digest();
const sameDigest = (a, b) =>
  Buffer.isBuffer(a) && a.length === b.length && timingSafeEqual(a, b);

/** A refusal a person must correct (422), with a plain sentence. */
export class SetupValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "SetupValidationError";
  }
}

/**
 * `store` is the managed store; `setup` is `config.services.setup`
 * (`{ publicOrigin, environment }`); `keys` the parsed ATLAS_CURSOR_KEYS
 * keyring or null.
 */
export function createSetupService({
  store,
  setup,
  keys = null,
  clock = () => new Date(),
  logger = () => {},
  random = randomBytes,
}) {
  const environment = setup?.environment ?? {};
  const publicOrigin = setup?.publicOrigin ?? null;
  const seal = keys ? createDeploymentSettingSeal(keys) : null;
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

  const stateOf = async (tx) => {
    const organization = await storedOrganization(tx);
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
    };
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
            message: `Atlas is not set up yet. Open ${publicOrigin ?? "Atlas"} and enter this one-time setup token; restarting Atlas replaces it.`,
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
    /** The stored organization override (server start reads it, slice C). */
    storedOrganization() {
      return store.read((tx) => storedOrganization(tx));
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

// One `__Host-atlas_setup` value; a repeated or malformed one is none.
function sessionCookie(req) {
  const header = req.headersDistinct?.cookie ?? [];
  const values = [];
  for (const line of header)
    for (const part of line.split(";")) {
      const at = part.indexOf("=");
      if (at < 0) continue;
      if (part.slice(0, at).replace(/^[ \t]+|[ \t]+$/g, "") === SETUP_COOKIE)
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

/** The setup routes and their one method each (contract 1.40.0). */
export const SETUP_ROUTES = Object.freeze({
  "/api/setup/token": "POST",
  "/api/setup/state": "GET",
  "/api/setup/organization": "PUT",
});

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
    const secret = sessionCookie(req);
    if (!secret) return notFound();
    if (path === "/api/setup/state") {
      const state = await setup.state(secret);
      return state ? json(req, res, 200, state) : notFound();
    }
    // PUT /api/setup/organization: the session is checked before the body
    // is read, so a caller without one learns nothing from a 400 or 422.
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
      const state = await setup.saveOrganization(secret, body);
      return state ? json(req, res, 200, state) : notFound();
    } catch (error) {
      if (error instanceof SetupValidationError)
        return failure(
          req,
          res,
          422,
          "validation-failed",
          error.message,
          requestId,
        );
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
