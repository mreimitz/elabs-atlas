/**
 * Runs inside the `admin` service of compose.entra.yaml (the unchanged ops image),
 * started by infra/local-entra/admin.sh. It gives the existing administrator CLI,
 * scripts/admin-managed.mjs, the environment the atlas-admin job gets on Azure
 * (infra/azure/modules/jobs.bicep): the app's database credential, the client
 * secret and the public identity settings as JSON. The operator's Atlas subject ID
 * (--actor) comes from the app's own GET /api/session for the operator's session,
 * so only the Entra object ID of the person to grant is needed. The CLI itself
 * proves the session again and refuses when it does not belong to that subject.
 *
 *   node infra/local-entra/admin-bootstrap.mjs --object-id <uuid> [--expect-plan <sha256:...>]
 *
 * Without --expect-plan it previews and writes nothing; with it, it applies exactly
 * that previewed plan. The session token arrives only in ATLAS_ADMIN_SESSION_TOKEN
 * and is never printed.
 */
import { readFile } from "node:fs/promises";
import {
  AdminCliError,
  formatAdminReport,
  runAdminCli,
} from "../../scripts/admin-managed.mjs";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function fail(message) {
  console.error(message);
  process.exit(1);
}

const argv = process.argv.slice(2);
const option = (name) => {
  const at = argv.indexOf(name);
  return at === -1 ? undefined : argv[at + 1];
};
const objectId = option("--object-id");
const expectPlan = option("--expect-plan");
if (
  !uuid.test(objectId ?? "") ||
  (argv.includes("--expect-plan") && !expectPlan)
)
  fail(
    "Usage: admin-bootstrap.mjs --object-id <lowercase uuid> [--expect-plan <digest>]",
  );
const env = process.env;
// The stack's public origin (its HTTPS port is the pack's local entraPort).
const origin = env.ATLAS_PUBLIC_ORIGIN ?? "the local Entra stack";
const sessionToken = env.ATLAS_ADMIN_SESSION_TOKEN ?? "";
if (!/^[A-Za-z0-9_-]{43}$/.test(sessionToken))
  fail("No valid session cookie value was passed.");

// The operator's subject, from the same Session v2 the Settings Access tab shows.
let response;
try {
  response = await fetch("http://atlas:8080/api/session", {
    headers: { cookie: `__Host-atlas_session=${sessionToken}` },
    signal: AbortSignal.timeout(15000),
  });
} catch {
  fail("Atlas did not answer. Start the stack with pnpm local:entra.");
}
if (response.status === 401)
  fail(
    `This session is not signed in or has expired. Sign in at ${origin} and copy the new cookie value.`,
  );
if (!response.ok)
  fail(
    `Atlas could not check the session (HTTP ${response.status}). Check ${origin}/health/ready.`,
  );
const session = await response.json().catch(() => null);
const actorId = session?.version === 2 ? session.subject?.id : undefined;
if (!uuid.test(actorId ?? ""))
  fail("Atlas answered the session check in an unexpected form.");

// The app's own credential (atlas_runtime), as the Azure job's database-url secret.
const appEnv = await readFile("/run/atlas/app.env", "utf8");
const databaseUrl = /^ATLAS_DATABASE_URL=(.+)$/m.exec(appEnv)?.[1];
if (!databaseUrl) fail("The stack's database settings are missing.");

// The same JSON as adminIdentityConfig in infra/azure/main.bicep.
const number = (name) => Number(env[name]);
const identityConfig = {
  tenantId: env.ATLAS_ENTRA_TENANT_ID,
  clientId: env.ATLAS_ENTRA_CLIENT_ID,
  origin: env.ATLAS_PUBLIC_ORIGIN,
  callbackUrl: `${env.ATLAS_PUBLIC_ORIGIN}/api/auth/callback`,
  eligibilityGroupIds: (env.ATLAS_ENTRA_ELIGIBILITY_GROUP_IDS ?? "")
    .split(",")
    .map((id) => id.trim()),
  membershipMode: env.ATLAS_ENTRA_MEMBERSHIP_MODE,
  directoryAccess: env.ATLAS_ENTRA_DIRECTORY_ACCESS || undefined,
  readinessObjectId: env.ATLAS_ENTRA_READINESS_OBJECT_ID,
  absoluteSessionMs: number("ATLAS_SESSION_ABSOLUTE_MS"),
  idleSessionMs: number("ATLAS_SESSION_IDLE_MS"),
  evidenceMaxAgeMs: number("ATLAS_IDENTITY_EVIDENCE_MAX_AGE_MS"),
  attemptTtlMs: number("ATLAS_LOGIN_ATTEMPT_TTL_MS"),
  networkTimeoutMs: number("ATLAS_IDENTITY_NETWORK_TIMEOUT_MS"),
  maxGraphPages: number("ATLAS_GRAPH_MAX_PAGES"),
  maxGraphResults: number("ATLAS_GRAPH_MAX_RESULTS"),
  maxGraphResponseBytes: number("ATLAS_GRAPH_MAX_RESPONSE_BYTES"),
};

try {
  const report = await runAdminCli({
    argv: [
      "--actor",
      actorId,
      "--object-id",
      objectId,
      "--grant",
      "--reason",
      "First Atlas administrator of the local Entra stack",
      "--ticket",
      "local-entra",
      ...(expectPlan ? ["--apply", "--expect-plan", expectPlan] : []),
    ],
    env: {
      ATLAS_ADMIN_DATABASE_URL: databaseUrl,
      ATLAS_ADMIN_DATABASE_TLS: "verify",
      ATLAS_ADMIN_DATABASE_CA: "/run/atlas/ca.crt",
      ATLAS_ADMIN_CLIENT_SECRET: env.ATLAS_ENTRA_CLIENT_SECRET,
      ATLAS_ADMIN_IDENTITY_CONFIG_JSON: JSON.stringify(identityConfig),
      ATLAS_ADMIN_SESSION_TOKEN: sessionToken,
    },
  });
  console.log(formatAdminReport(report));
} catch (error) {
  // The CLI's errors carry fixed messages only, never tokens or connection strings.
  fail(
    error instanceof AdminCliError
      ? error.message
      : "The administrator change failed.",
  );
}
