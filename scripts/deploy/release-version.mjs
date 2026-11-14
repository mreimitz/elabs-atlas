import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

/**
 * Release version rules of the deployment workflow
 * (.github/workflows/release.yml, docs/managed-deployment.md):
 *
 * - a release tag is exactly vMAJOR.MINOR.PATCH (no pre-release or build
 *   suffix: pre-releases are never deployed);
 * - a release may replace production only when its version is newer than
 *   the deployed one, unless the operator explicitly allows an older or
 *   equal version (a deliberate rollback or redeploy);
 * - the Container Apps revision suffix is derived from the version and the
 *   workflow run, so every attempt creates a distinct revision.
 *
 *   node scripts/deploy/release-version.mjs tag <tag>
 *   node scripts/deploy/release-version.mjs guard <candidate> <deployed|""> <allowOlder:true|false>
 *   node scripts/deploy/release-version.mjs suffix <version> <runId> <attempt>
 */

const TAG = /^v(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/;
const VERSION =
  /^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/;

export class ReleaseVersionError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** `v1.2.3` → `{version: "1.2.3", parts: [1, 2, 3]}`. */
export function parseReleaseTag(tag) {
  const match = typeof tag === "string" ? tag.match(TAG) : null;
  if (!match)
    throw new ReleaseVersionError(
      "tag-invalid",
      "A release tag must be vMAJOR.MINOR.PATCH, for example v1.4.0.",
    );
  return {
    version: tag.slice(1),
    parts: match.slice(1).map(Number),
  };
}

export function parseVersion(version) {
  const match = typeof version === "string" ? version.match(VERSION) : null;
  return match ? match.slice(1).map(Number) : null;
}

export function compareVersions(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}

/**
 * Whether `candidate` may replace the deployed release. `deployed` is the
 * ATLAS_RELEASE_VERSION of the revision that holds production traffic, or
 * empty when none is recorded (first provisioning).
 */
export function guardDeployment({ candidate, deployed, allowOlder }) {
  const next = parseVersion(candidate);
  if (!next)
    throw new ReleaseVersionError(
      "candidate-invalid",
      "The candidate version must be MAJOR.MINOR.PATCH.",
    );
  if (deployed === "" || deployed === undefined || deployed === null)
    return {
      allowed: true,
      reason: "No release version is recorded on the serving revision.",
    };
  const current = parseVersion(deployed);
  if (!current)
    return allowOlder
      ? {
          allowed: true,
          reason: `The deployed version "${String(deployed).slice(0, 64)}" is not MAJOR.MINOR.PATCH; deploying because older releases are allowed.`,
        }
      : {
          allowed: false,
          reason: `The deployed version "${String(deployed).slice(0, 64)}" is not MAJOR.MINOR.PATCH. Run the workflow by hand with allow_older to replace it.`,
        };
  const order = compareVersions(next, current);
  if (order > 0)
    return {
      allowed: true,
      reason: `${candidate} is newer than the deployed ${deployed}.`,
    };
  if (allowOlder)
    return {
      allowed: true,
      reason: `${candidate} is ${order === 0 ? "the same version as" : "older than"} the deployed ${deployed}; allowed by allow_older.`,
    };
  return {
    allowed: false,
    reason: `${candidate} is ${order === 0 ? "the same version as" : "older than"} the deployed ${deployed}. An older or equal release never replaces production automatically; run the workflow by hand with allow_older for a deliberate rollback or redeploy.`,
  };
}

/** Revision suffix: lowercase letters, digits and single hyphens. */
export function revisionSuffix({ version, runId, attempt }) {
  const parts = parseVersion(version);
  if (!parts)
    throw new ReleaseVersionError("candidate-invalid", "Invalid version.");
  if (!/^[1-9][0-9]{0,19}$/.test(String(runId)))
    throw new ReleaseVersionError("run-invalid", "Invalid run ID.");
  if (!/^[1-9][0-9]{0,3}$/.test(String(attempt)))
    throw new ReleaseVersionError("run-invalid", "Invalid run attempt.");
  return `v${parts.join("-")}-r${runId}-${attempt}`;
}

export function runReleaseVersion(argv) {
  const [command, ...args] = argv;
  if (command === "tag" && args.length === 1)
    return { output: parseReleaseTag(args[0]).version, exitCode: 0 };
  if (command === "guard" && args.length === 3) {
    if (args[2] !== "true" && args[2] !== "false")
      throw new ReleaseVersionError(
        "usage",
        "allowOlder must be true or false.",
      );
    const result = guardDeployment({
      candidate: args[0],
      deployed: args[1],
      allowOlder: args[2] === "true",
    });
    return { output: result.reason, exitCode: result.allowed ? 0 : 1 };
  }
  if (command === "suffix" && args.length === 3)
    return {
      output: revisionSuffix({
        version: args[0],
        runId: args[1],
        attempt: args[2],
      }),
      exitCode: 0,
    };
  throw new ReleaseVersionError(
    "usage",
    "Usage: release-version.mjs tag <tag> | guard <candidate> <deployed> <true|false> | suffix <version> <runId> <attempt>",
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const { output, exitCode } = runReleaseVersion(process.argv.slice(2));
    (exitCode === 0 ? console.log : console.error)(output);
    process.exitCode = exitCode;
  } catch (error) {
    console.error(
      error instanceof ReleaseVersionError ? error.message : "Failed.",
    );
    process.exitCode = error?.code === "usage" ? 2 : 1;
  }
}
