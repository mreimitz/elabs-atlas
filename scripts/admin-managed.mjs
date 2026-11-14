import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createPostgresStore } from "../server/managed/postgres.mjs";
import { createAdminServices } from "../server/managed/admin-services.mjs";
import { createEntraIdentity } from "../server/managed/identity.mjs";
import { validateIdentityConfig } from "../server/managed/identity-config.mjs";

/**
 * Operator bootstrap CLI for the Atlas administrator role, for when no
 * administrator exists yet (owner decision 2026-10-04). It grants or revokes
 * the Atlas administrator grant of one person, named by their Entra object
 * ID; that person must have signed in to Atlas once. Preview is the default
 * and writes nothing; writing needs --apply together with the reviewed
 * preview's --expect-plan digest, like scripts/import-managed.mjs.
 *
 * Authority is the operator's database credential. The operator's own
 * signed-in managed session (whose subject must equal --actor) attributes
 * the audit row (`operator.role.grant` / `operator.role.revoke` with reason,
 * ticket and plan digest). Company administrator group membership is never
 * changed here.
 *
 *   node scripts/admin-managed.mjs --actor <operator subject uuid> \
 *     --object-id <entra object id> (--grant|--revoke) \
 *     --reason <text> --ticket <reference> [--json]
 *   node scripts/admin-managed.mjs ... --apply --expect-plan <sha256:...>
 *
 * The identity settings (managed-identity.md, without the client secret) come
 * from exactly one of ATLAS_ADMIN_IDENTITY_CONFIG, a JSON file, or
 * ATLAS_ADMIN_IDENTITY_CONFIG_JSON, the same JSON as a value (the atlas-admin
 * Container Apps job, whose execution template cannot mount a file).
 */
export class AdminCliError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.code = code;
  }
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const USAGE =
  "Usage: node scripts/admin-managed.mjs --actor <uuid> --object-id <uuid> (--grant|--revoke) --reason <text> --ticket <reference> [--apply --expect-plan <digest>] [--json]";

export function parseAdminArgs(argv) {
  const out = {
    actorId: null,
    objectId: null,
    granted: null,
    reason: null,
    ticketReference: null,
    expectPlan: null,
    apply: false,
    json: false,
  };
  const valued = {
    "--actor": "actorId",
    "--object-id": "objectId",
    "--reason": "reason",
    "--ticket": "ticketReference",
    "--expect-plan": "expectPlan",
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--apply") out.apply = true;
    else if (arg === "--json") out.json = true;
    else if (arg === "--grant" || arg === "--revoke") {
      if (out.granted !== null)
        throw new AdminCliError(
          "usage",
          `Give exactly one of --grant or --revoke. ${USAGE}`,
        );
      out.granted = arg === "--grant";
    } else if (Object.hasOwn(valued, arg)) {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--"))
        throw new AdminCliError("usage", `${arg} needs a value. ${USAGE}`);
      if (out[valued[arg]] !== null)
        throw new AdminCliError("usage", `${arg} was given twice.`);
      out[valued[arg]] = value;
    } else
      throw new AdminCliError("usage", `Unexpected argument ${arg}. ${USAGE}`);
  }
  if (!uuid.test(out.actorId ?? "") || !uuid.test(out.objectId ?? ""))
    throw new AdminCliError(
      "usage",
      `--actor and --object-id must be lowercase UUIDs. ${USAGE}`,
    );
  if (out.granted === null)
    throw new AdminCliError("usage", `Give --grant or --revoke. ${USAGE}`);
  if (out.reason === null || out.ticketReference === null)
    throw new AdminCliError(
      "usage",
      `--reason and --ticket are required; both are recorded in the audit. ${USAGE}`,
    );
  if (out.expectPlan !== null && !out.apply)
    throw new AdminCliError("usage", "--expect-plan requires --apply.");
  if (out.apply && out.expectPlan === null)
    throw new AdminCliError(
      "usage",
      "--apply requires --expect-plan <digest> from a reviewed preview.",
    );
  if (out.expectPlan !== null && !/^sha256:[a-f0-9]{64}$/.test(out.expectPlan))
    throw new AdminCliError("usage", "--expect-plan must be a plan digest.");
  return out;
}

/** Explicit configuration only: no PG* defaults, no ambient identity, no simulated actor. */
export function loadAdminEnvironment(env) {
  const connectionString = env.ATLAS_ADMIN_DATABASE_URL;
  if (!connectionString)
    throw new AdminCliError(
      "database-config-required",
      "Set ATLAS_ADMIN_DATABASE_URL to the managed database. The command never falls back to defaults.",
    );
  const tls = env.ATLAS_ADMIN_DATABASE_TLS ?? "verify";
  if (!["verify", "disable"].includes(tls))
    throw new AdminCliError(
      "database-config-required",
      "ATLAS_ADMIN_DATABASE_TLS must be verify or disable.",
    );
  const identityConfigPath = env.ATLAS_ADMIN_IDENTITY_CONFIG || null,
    identityConfigJson = env.ATLAS_ADMIN_IDENTITY_CONFIG_JSON || null,
    clientSecret = env.ATLAS_ADMIN_CLIENT_SECRET,
    sessionToken = env.ATLAS_ADMIN_SESSION_TOKEN;
  if (
    (identityConfigPath === null) === (identityConfigJson === null) ||
    !clientSecret ||
    !sessionToken
  )
    throw new AdminCliError(
      "identity-required",
      "Set ATLAS_ADMIN_IDENTITY_CONFIG (a file) or ATLAS_ADMIN_IDENTITY_CONFIG_JSON (its JSON), not both, and ATLAS_ADMIN_CLIENT_SECRET and ATLAS_ADMIN_SESSION_TOKEN. The operator must hold their own signed-in managed session; the command never invents an identity.",
    );
  if (identityConfigJson !== null && identityConfigJson.length > 65536)
    throw new AdminCliError(
      "identity-required",
      "Identity configuration is unreadable.",
    );
  return Object.freeze({
    connectionString,
    caPath: env.ATLAS_ADMIN_DATABASE_CA || null,
    tls,
    identityConfigPath,
    identityConfigJson,
    clientSecret,
    sessionToken,
  });
}

const yesNo = (value) => (value ? "yes" : "no");
export function formatAdminReport(report) {
  const { plan } = report;
  const lines = [
    `Atlas administrator ${plan.action} ${report.mode} for ${plan.target.displayName} (Entra object ${plan.target.objectId})`,
    `Plan digest: ${report.planDigest}`,
    `Person: subject ${plan.target.subjectId}, ${plan.target.status}, eligibility ${plan.target.eligibility}, Atlas administrator ${yesNo(plan.target.administrator.atlas)}, administrator group ${yesNo(plan.target.administrator.group)}`,
    `Effect: ${plan.effect === "none" ? "none, already in that state" : plan.effect}`,
    `Effective Atlas administrators: ${plan.atlasAdministrators.before} before, ${plan.atlasAdministrators.after} after`,
    `Reason: ${plan.reason}`,
    `Ticket: ${plan.ticketReference}`,
  ];
  if (
    plan.atlasAdministrators.after === 0 &&
    !plan.administratorGroupConfigured
  )
    lines.push(
      "Warning: no Atlas administrator remains and no administrator group is configured.",
    );
  if (report.mode === "preview")
    lines.push(
      plan.effect === "none"
        ? "Nothing was written and nothing would change."
        : `Nothing was written. To apply exactly this plan, rerun with --apply --expect-plan ${report.planDigest}`,
    );
  else
    lines.push(
      report.applied ? "Applied and audited." : "Nothing needed to change.",
    );
  return lines.join("\n");
}

const failures = {
  "not-found": [
    "subject-unknown",
    "No Atlas person has this Entra object ID in the tenant. They must sign in to Atlas once first.",
  ],
  conflict: [
    "target-ineligible",
    "Atlas grants the administrator role only to active people whose last known eligibility is eligible.",
  ],
  "precondition-failed": [
    "plan-changed",
    "The plan changed since the preview (or the digest belongs to another plan). Preview again and review the new digest.",
  ],
  "invalid-input": [
    "input-invalid",
    "The reason (at most 500 characters) and ticket (at most 200) must be one line without control characters.",
  ],
  "authentication-required": [
    "session-invalid",
    "The operator session is not valid. Sign in to Atlas again and use the new session token.",
  ],
  "session-read-only": [
    "session-read-only",
    "Identity cannot be verified right now; nothing was written. Try again later.",
  ],
};
function cliError(error) {
  if (error instanceof AdminCliError) return error;
  const [code, message] = failures[error?.code] ?? [
    "admin-failed",
    `The administrator change failed (${typeof error?.code === "string" ? error.code : "error"}).`,
  ];
  return new AdminCliError(code, message);
}

export async function runAdminCli({
  argv,
  env,
  cwd = process.cwd(),
  deps = {},
}) {
  const args = parseAdminArgs(argv);
  const config = loadAdminEnvironment(env);
  let identityInput;
  try {
    identityInput = JSON.parse(
      config.identityConfigJson ??
        (await readFile(resolve(cwd, config.identityConfigPath), "utf8")),
    );
  } catch {
    throw new AdminCliError(
      "identity-required",
      "Identity configuration is unreadable.",
    );
  }
  let identityConfig;
  try {
    identityConfig = validateIdentityConfig({
      ...identityInput,
      clientSecret: config.clientSecret,
    });
  } catch {
    throw new AdminCliError(
      "identity-required",
      "Identity configuration is invalid.",
    );
  }
  const ssl =
    config.tls === "disable"
      ? false
      : config.caPath
        ? {
            rejectUnauthorized: true,
            ca: await readFile(resolve(cwd, config.caPath), "utf8"),
          }
        : { rejectUnauthorized: true };
  const store = (deps.createStore ?? createPostgresStore)({
    connectionString: config.connectionString,
    ssl,
  });
  try {
    if (!(await store.ready()))
      throw new AdminCliError(
        "store-not-ready",
        "The managed database schema is not ready.",
      );
    const identity = (deps.createIdentity ?? createEntraIdentity)({
      config: identityConfig,
      store,
    });
    const actor = await identity.authenticate({
      sessionToken: config.sessionToken,
    });
    if (actor.id !== args.actorId)
      throw new AdminCliError(
        "actor-mismatch",
        "The signed-in session does not belong to --actor.",
      );
    const admin = (deps.createAdminServices ?? createAdminServices)({
      store,
      tenantId: identityConfig.tenantId,
    });
    const request = {
      actor,
      objectId: args.objectId,
      granted: args.granted,
      reason: args.reason,
      ticketReference: args.ticketReference,
    };
    if (!args.apply) {
      const { plan, planDigest } = await admin.operator.plan(request);
      return { mode: "preview", plan, planDigest };
    }
    const { plan, planDigest, applied } = await admin.operator.apply({
      ...request,
      expectedPlanDigest: args.expectPlan,
      requestId: `admin-${randomUUID()}`,
    });
    return { mode: "apply", plan, planDigest, applied };
  } catch (error) {
    throw cliError(error);
  } finally {
    await store.close();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const json = process.argv.includes("--json");
  try {
    const report = await runAdminCli({
      argv: process.argv.slice(2),
      env: process.env,
    });
    console.log(
      json ? JSON.stringify(report, null, 2) : formatAdminReport(report),
    );
  } catch (error) {
    // Codes and fixed messages only: never echo connection strings or tokens.
    const failure = cliError(error);
    if (json)
      console.error(JSON.stringify({ admin: "failed", code: failure.code }));
    else console.error(failure.message);
    process.exitCode = failure.code === "usage" ? 2 : 1;
  }
}
