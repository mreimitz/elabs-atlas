import pg from "pg";
import {
  ManagedConfigError,
  ORGANIZATION_ENVIRONMENT,
  SETUP_ENVIRONMENT,
  loadManagedConfig,
} from "./config.mjs";
import { parseCursorKeyring } from "./cursors.mjs";
import { postgresPoolOptions } from "./postgres-options.mjs";
import {
  CONNECTION_SETTING_KEYS,
  environmentFromStored,
  environmentKeyOf,
} from "./setup-connections.mjs";
import { StoreError } from "./store-errors.mjs";
import { createDeploymentSettingSeal } from "./token-seal.mjs";

/**
 * DG-401 slice C1: the settings a completed setup stored, applied at start.
 *
 * `startManagedServer` awaits `configWithStoredSetup(env)` once, before it
 * composes the services. It reads the setup state and the stored settings
 * in one read-only transaction on a single connection it then closes, and
 * returns `loadManagedConfig` of the environment with the stored values
 * filled in where the environment sets nothing: the environment always wins.
 *
 * - Only a key on the SETUP_ENVIRONMENT allowlist is ever filled. A stored
 *   row can set no other key (not the database, the keyring or the API key
 *   pepper), whatever it is named.
 * - Without a database, with an unmigrated one, or while setup is not
 *   complete, the configuration is exactly the environment's, as before.
 *   So it is with database settings that cannot name a database at all (a
 *   bad ATLAS_DATABASE_TLS, a URL the store refuses): the start stays live
 *   with readiness 503 and the store reports them, as `servicesFrom` in
 *   config.mjs promises; nothing could be read with them anyway.
 * - A stored secret is opened with the ATLAS_CURSOR_KEYS keyring. When that
 *   keyring is missing or is not the one that sealed it, Atlas does not
 *   start and says which setting it could not open (never its value); it
 *   never starts without it. An environment value for that key wins and
 *   needs no opening.
 * - When the database cannot be read at all for about 30 s, Atlas does
 *   not start either (lead decision 2026-11-30, confirmed by the
 *   supervisor): it cannot know whether setup completed, and starting
 *   without the stored sign-in would leave a deployment nobody can sign in
 *   to until the next restart. The orchestrator restarts it.
 */

const ORGANIZATION_KEYS = Object.freeze({
  "organization.name": ORGANIZATION_ENVIRONMENT.name,
  "organization.short-name": ORGANIZATION_ENVIRONMENT.shortName,
});
const STORED_KEYS = Object.freeze([
  ...CONNECTION_SETTING_KEYS,
  ...Object.keys(ORGANIZATION_KEYS),
]);
/** Every environment key a stored setting may fill. */
export const STORED_SETUP_ALLOWLIST = Object.freeze([
  ...SETUP_ENVIRONMENT.plain,
  ...SETUP_ENVIRONMENT.secret,
]);

const present = (value) => typeof value === "string" && value !== "";
const UNREADABLE =
  "Atlas cannot read its setup from the database (ATLAS_DATABASE_URL), so it does not start: it would not know how people sign in. Check that the database is reachable and Atlas's database settings are right, then start Atlas again.";

/**
 * The environment keys the stored values fill, `{ [key]: value }`: only
 * allowlisted keys the environment `env` does not set. `stored` maps a
 * stored key to its value, secrets already opened. `map` turns stored
 * connection settings into environment keys (a test seam).
 */
export function storedEnvironment(
  stored,
  env,
  { map = environmentFromStored } = {},
) {
  const candidates = { ...map(stored) };
  for (const [key, name] of Object.entries(ORGANIZATION_KEYS))
    if (stored.has(key)) candidates[name] = stored.get(key);
  const filled = {};
  for (const name of STORED_SETUP_ALLOWLIST)
    if (present(candidates[name]) && !present(env[name]))
      filled[name] = candidates[name];
  return filled;
}

/**
 * The stored values a completed setup holds, `Map(stored key, value)`,
 * secrets opened; null when setup is not complete or the database has no
 * setup tables yet. `query` runs one SQL statement on the read
 * transaction. A secret whose environment key `env` sets is not opened.
 */
export async function readStoredSetup(query, { keyring, env }) {
  let state;
  try {
    state = await query(
      "SELECT completed_at FROM public.setup_state WHERE singleton",
    );
  } catch (error) {
    // An unmigrated database: no setup to apply.
    if (error?.code === "42P01") return null;
    throw error;
  }
  if (!state.rows[0]?.completed_at) return null;
  const { rows } = await query(
    "SELECT key, value, sealed FROM public.deployment_settings WHERE key = ANY($1::text[])",
    [STORED_KEYS],
  );
  const stored = new Map();
  let seal;
  for (const row of rows) {
    if (!row.sealed) {
      stored.set(row.key, row.value);
      continue;
    }
    const name = environmentKeyOf(row.key);
    if (name === undefined || present(env[name])) continue;
    seal ??= sealFrom(keyring, name);
    const opened = seal.open({ key: row.key, sealed: row.value });
    if (opened === null)
      throw new ManagedConfigError(
        `Atlas cannot open the ${name} that setup stored: ATLAS_CURSOR_KEYS is not the keyring it was sealed with. Restore that keyring, or set ${name} in the environment, then start Atlas again.`,
        { setting: name, reason: "setup-secret-unopened" },
      );
    stored.set(row.key, opened);
  }
  return stored;
}

function sealFrom(keyring, name) {
  if (present(keyring)) {
    try {
      return createDeploymentSettingSeal(parseCursorKeyring(keyring));
    } catch {
      // Falls through to the plain refusal below.
    }
  }
  throw new ManagedConfigError(
    `Atlas cannot open the ${name} that setup stored: ATLAS_CURSOR_KEYS is missing or not a valid keyring. Set it to the keyring setup ran with, or set ${name} in the environment, then start Atlas again.`,
    { setting: "ATLAS_CURSOR_KEYS", reason: "setup-secret-unopened" },
  );
}

/** How long a start keeps trying to read the setup, and the pause between tries. */
export const SETUP_READ_RETRY_MS = 30_000;
const SETUP_READ_PAUSE_MS = 2_000;

/**
 * The managed configuration with a completed setup's stored settings
 * applied (see above). `connect` opens the read connection (a test seam):
 * it returns `{ query(sql, values), close() }`.
 *
 * A database that cannot be read is tried again for `retryFor` ms (about
 * 30 s; supervisor decision 2026-11-30), so a database failover while a
 * new revision starts does not stop it in a loop; each try is bounded by
 * the connection timeout. A stored secret that cannot be opened is not
 * retried: a new try would read the same row with the same keyring.
 * `sleep` and `now` are test seams.
 */
export async function configWithStoredSetup(
  env = process.env,
  {
    connect = connectReadOnly,
    retryFor = SETUP_READ_RETRY_MS,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now = Date.now,
  } = {},
) {
  // DG-509: the checks that need the stored settings (email and password
  // off needs Google or single sign-on) wait for them; every return below
  // loads the configuration again with them in force.
  const base = loadManagedConfig(env, { storedSetupFollows: true });
  const store = base.services?.store;
  if (!store) return loadManagedConfig(env);
  const deadline = now() + retryFor;
  let stored;
  for (;;) {
    let connection;
    try {
      connection = await connect(store);
      stored = await readStoredSetup(connection.query, {
        keyring: base.services.cursorKeys,
        env,
      });
      break;
    } catch (error) {
      if (error instanceof ManagedConfigError) throw error;
      if (invalidStore(error)) return loadManagedConfig(env);
      if (now() + SETUP_READ_PAUSE_MS > deadline)
        throw new ManagedConfigError(UNREADABLE, {
          setting: "ATLAS_DATABASE_URL",
          reason: "setup-unreadable",
        });
    } finally {
      await connection?.close().catch(() => {});
    }
    await sleep(SETUP_READ_PAUSE_MS);
  }
  if (stored === null) return loadManagedConfig(env);
  const filled = storedEnvironment(stored, env);
  let config;
  try {
    config = loadManagedConfig({ ...env, ...filled });
  } catch (error) {
    throw storedConflict(error, filled);
  }
  return withStoredKeys(config, Object.keys(filled));
}

/**
 * DG-399 D7a: `services.storedSetupKeys` names the environment keys a
 * stored setting filled (names only, never values). `services.setup` keeps
 * them as the start applied them; the administrator's single sign-on
 * settings page leaves them out of what it shows as fixed by an
 * environment key, so it shows as fixed only a field the operator's own
 * environment sets (criterion 6). `services` and `organization` stay
 * non-enumerable, as loadManagedConfig makes them.
 */
function withStoredKeys(config, keys) {
  if (!config.services) return config;
  return Object.freeze(
    Object.defineProperties(
      { ...config },
      {
        services: {
          value: Object.freeze({
            ...config.services,
            storedSetupKeys: Object.freeze([...keys]),
          }),
          enumerable: false,
        },
        organization: { value: config.organization, enumerable: false },
      },
    ),
  );
}

/**
 * DG-399 D1 (owner decision 2026-12-01, Q4): stored and environment keys
 * apply strictly key by key, so a combination neither would make alone (an
 * environment ATLAS_AUTH_SSO_PROTOCOL=saml over stored OpenID Connect keys)
 * stops the start with the same check as the environment's own keys. The
 * refusal then also says which keys it names came from setup, since the
 * operator cannot see them in the environment. Names keys, never values.
 */
function storedConflict(error, filled) {
  const message = typeof error?.message === "string" ? error.message : "";
  const named = Object.keys(filled).filter((name) =>
    new RegExp(`\\b${name}\\b`).test(message),
  );
  if (!named.length) return error;
  return new ManagedConfigError(
    `${message} Setup stored ${named.join(", ")}: an environment key wins only over the stored key of the same name, so make the environment agree with the stored settings.`,
    {
      setting: error.setting ?? named[0],
      ...(error.value !== undefined ? { value: error.value } : {}),
      reason: "setup-stored-conflict",
    },
  );
}

const invalidStore = (error) =>
  error instanceof StoreError && error.code === "invalid-store-config";

/** One connection in a read-only transaction, rolled back on close. */
async function connectReadOnly(store) {
  if (!["verify", "disable"].includes(store.tls))
    throw new StoreError("invalid-store-config");
  const options = postgresPoolOptions({
    connectionString: store.connectionString,
    ssl: store.tls === "disable" ? false : { rejectUnauthorized: true },
    poolMax: 1,
  });
  if (!options) throw new StoreError("invalid-store-config");
  const client = new pg.Client({
    ...options,
    application_name: "atlas-setup-apply",
  });
  client.on("error", () => {});
  await client.connect();
  try {
    await client.query("BEGIN TRANSACTION READ ONLY");
  } catch (error) {
    await client.end().catch(() => {});
    throw error;
  }
  return {
    query: (text, values = []) => client.query({ text, values }),
    close: async () => {
      await client.query("ROLLBACK").catch(() => {});
      await client.end();
    },
  };
}
