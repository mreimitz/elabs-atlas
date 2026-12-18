import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import pg from "pg";
import { runSuite } from "./db-suite-run.mjs";
import { DB_SUITES, inRunOrder } from "./db-suites.mjs";
import { holdHeavyLock, refuseProofRun } from "./heavy-lock.mjs";
// --suite <name>[,<name>…] runs only those suites (file names in scripts/integration/ without
// .test.mjs), in the full run's order whatever order they are named in; --from <name> resumes
// the selected order at that suite, after a failure. Both are checked before any container
// starts. --list prints the suites --suite selects (or all of them), in run order, and exits.
// --keep-going runs every selected suite after a failure and lists the failed ones at the end
// (later suites share the database, so a failure after the first may follow from it).
const keepGoing = process.argv.includes("--keep-going");
const valueOf = (flag) => {
  const at = process.argv.indexOf(flag);
  return at === -1 ? undefined : process.argv[at + 1];
};
const suitePath = (name) => `scripts/integration/${name}.test.mjs`;
const only = valueOf("--suite")?.split(",").filter(Boolean);
const from = valueOf("--from");
for (const name of [...(only ?? []), ...(from ? [from] : [])])
  if (!existsSync(suitePath(name))) {
    console.error(`No DB integration suite ${suitePath(name)}`);
    process.exit(1);
  }
const selected = only && inRunOrder(only.map(suitePath));
if (process.argv.includes("--list")) {
  console.log((selected ?? DB_SUITES).join("\n"));
  process.exit(0);
}
const container = `atlas-storage-test-${randomUUID()}`;
// Docker Desktop sometimes wedges with a new container stuck in Created; unbounded, a run then
// waits silently for as long as Docker stays stuck (90 minutes on 2026-10-25).
const dockerTimeoutMs =
  Number(process.env.ATLAS_DB_DOCKER_TIMEOUT_MS) || 60_000;
function docker(args, { allowFailure = false } = {}) {
  const result = spawnSync("docker", args, {
    encoding: "utf8",
    timeout: dockerTimeoutMs,
  });
  if (result.error?.code === "ETIMEDOUT")
    throw new Error(
      `Docker did not answer \`docker ${args[0]}\` within ${dockerTimeoutMs / 1000} s; Docker Desktop is probably stuck: restart it and run again`,
    );
  if (result.status !== 0) {
    if (allowFailure) return null;
    throw new Error("Disposable PostgreSQL Docker command failed");
  }
  return result.stdout.trim();
}
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};
// A run killed before its own cleanup (a stopped gate, a closed session) leaves a whole
// PostgreSQL running. Each container names the run that owns it; one whose run is gone is
// removed, and one from before that label once it is older than any real run.
const UNLABELLED_AGE_MS = 6 * 60 * 60 * 1000;
function removeLeftovers() {
  const ids = docker([
    "ps",
    "--all",
    "--quiet",
    "--filter",
    "label=atlas.test=storage",
  ])
    .split("\n")
    .filter(Boolean);
  // One of them may be gone by now (another run removed it): try again next run.
  const listed = ids.length
    ? docker(["inspect", ...ids], { allowFailure: true })
    : null;
  if (!listed) return;
  for (const found of JSON.parse(listed)) {
    const owner = Number(found.Config.Labels?.["atlas.test.pid"]);
    const left = owner
      ? !alive(owner)
      : Date.now() - Date.parse(found.Created) > UNLABELLED_AGE_MS;
    // Another run may remove the same container first.
    if (
      left &&
      docker(["rm", "--force", "--volumes", found.Id], {
        allowFailure: true,
      }) !== null
    )
      console.log(
        JSON.stringify({
          cleanup: "removed-leftover-container",
          container: found.Name.replace(/^\//, ""),
        }),
      );
  }
}
const password = randomBytes(32).toString("hex");
const user = "atlas_test";
const database = "atlas_test";
let created = false;
// Every suite (no --suite and no --<name>-only) is a proof run, for the test supervisor only.
const proof =
  !only && !process.argv.some((arg) => /^--[a-z-]+-only$/.test(arg))
    ? refuseProofRun(from ? `Every DB suite from ${from} on` : "Every DB suite")
    : false;
// DG-428: the suites reach services that validate with the private content engine bundle;
// build it when it is missing or stale, in its own process (Vite's build sets NODE_ENV for
// the process that calls it, and the suites inherit this one's environment).
{
  const engine = spawnSync(
    process.execPath,
    ["scripts/ensure-managed-engine.mjs"],
    { stdio: "inherit" },
  );
  if (engine.status !== 0) process.exit(engine.status ?? 1);
}
// Queues behind any other heavy run (a gate, a whole suite, the walk) on this machine.
await holdHeavyLock(`DB suites (${process.argv.slice(2).join(" ") || "all"})`, {
  proof,
});
try {
  removeLeftovers();
  const image = JSON.parse(
    docker(["image", "inspect", "postgres:16", "--format", "{{json .}}"]),
  );
  const digest = image.RepoDigests.find((v) =>
    v.startsWith("postgres@sha256:"),
  );
  if (!digest) throw new Error("Resolved PostgreSQL image digest required");
  // A timed-out run may still leave the container behind: clean up either way.
  created = true;
  docker([
    "run",
    "--detach",
    "--name",
    container,
    "--label",
    "atlas.test=storage",
    "--label",
    `atlas.test.pid=${process.pid}`,
    "--publish",
    "127.0.0.1::5432",
    "--env",
    `POSTGRES_USER=${user}`,
    "--env",
    `POSTGRES_PASSWORD=${password}`,
    "--env",
    `POSTGRES_DB=${database}`,
    digest,
  ]);
  const binding = JSON.parse(
    docker([
      "inspect",
      container,
      "--format",
      "{{json .NetworkSettings.Ports}}",
    ]),
  )["5432/tcp"];
  if (binding.length !== 1 || binding[0].HostIp !== "127.0.0.1")
    throw new Error("Loopback binding required");
  const connectionString = `postgresql://${user}:${password}@127.0.0.1:${binding[0].HostPort}/${database}`;
  let version;
  for (let attempt = 0; attempt < 100; attempt++) {
    const client = new pg.Client({
      connectionString,
      connectionTimeoutMillis: 1000,
    });
    try {
      await client.connect();
      version = (await client.query("SELECT version() AS version")).rows[0]
        .version;
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    } finally {
      await client.end();
    }
  }
  if (!version) throw new Error("Disposable PostgreSQL did not become ready");
  console.log(
    JSON.stringify({
      databaseEvidence: {
        imageDigest: digest,
        imageId: image.Id,
        version,
        loopbackOnly: true,
        container,
      },
    }),
  );
  const suites = process.argv.includes("--areas-only")
    ? ["scripts/integration/managed-areas.test.mjs"]
    : process.argv.includes("--review-publication-only")
      ? ["scripts/integration/managed-review-publication.test.mjs"]
      : process.argv.includes("--content-workflows-only")
        ? ["scripts/integration/managed-content-workflows.test.mjs"]
        : process.argv.includes("--folder-workflows-only")
          ? ["scripts/integration/managed-folder-workflows.test.mjs"]
          : process.argv.includes("--facts-reads-only")
            ? ["scripts/integration/managed-facts-reads.test.mjs"]
            : process.argv.includes("--workflow-reads-only")
              ? ["scripts/integration/managed-workflow-read-models.test.mjs"]
              : process.argv.includes("--local-seed-only")
                ? ["scripts/integration/local-seed.test.mjs"]
                : process.argv.includes("--catalog-only")
                  ? ["scripts/integration/managed-catalog-store.test.mjs"]
                  : process.argv.includes("--seals-only")
                    ? ["scripts/integration/managed-seals.test.mjs"]
                    : process.argv.includes("--open-cost-only")
                      ? [
                          "scripts/integration/managed-document-open-cost.test.mjs",
                        ]
                      : [...DB_SUITES];
  // The store suite migrates the shared database the identity suite uses.
  if (process.argv.includes("--identity-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-store.test.mjs",
      "scripts/integration/managed-identity.test.mjs",
    );
  if (process.argv.includes("--held-directory-tokens-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-held-directory-tokens.test.mjs",
    );
  if (process.argv.includes("--folder-publications-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-folder-publications-migration.test.mjs",
      "scripts/integration/managed-folder-publications.test.mjs",
    );
  if (process.argv.includes("--documents-sections-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-documents-sections-migration.test.mjs",
    );
  if (process.argv.includes("--design-changes-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/hosted-design-changes.test.mjs",
    );
  if (process.argv.includes("--item-times-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-item-times.test.mjs",
    );
  if (process.argv.includes("--read-routes-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-read-routes.test.mjs",
    );
  if (process.argv.includes("--listing-cost-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-listing-cost.test.mjs",
    );
  if (process.argv.includes("--search-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-search.test.mjs",
    );
  if (process.argv.includes("--write-routes-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-write-routes.test.mjs",
    );
  if (process.argv.includes("--document-owner-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-document-owner.test.mjs",
    );
  if (process.argv.includes("--composed-folders-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-composed-folders.test.mjs",
    );
  if (process.argv.includes("--folder-delete-search-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-folder-delete-search.test.mjs",
    );
  if (process.argv.includes("--document-kind-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-document-kind.test.mjs",
    );
  if (process.argv.includes("--image-assets-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-image-asset.test.mjs",
      "scripts/integration/managed-image-promote.test.mjs",
    );
  if (process.argv.includes("--import-history-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-import-history.test.mjs",
    );
  if (process.argv.includes("--operator-export-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-operator-export.test.mjs",
    );
  if (process.argv.includes("--history-routes-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-history-routes.test.mjs",
    );
  if (process.argv.includes("--deletion-routes-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-deletion-routes.test.mjs",
    );
  if (process.argv.includes("--copy-routes-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-copy-routes.test.mjs",
    );
  if (process.argv.includes("--invitations-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-invitations.test.mjs",
    );
  if (process.argv.includes("--personal-areas-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-personal-areas.test.mjs",
    );
  if (process.argv.includes("--proposal-routes-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-proposal-routes.test.mjs",
    );
  if (process.argv.includes("--move-routes-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-move-routes.test.mjs",
    );
  if (process.argv.includes("--mcp-only"))
    suites.splice(0, suites.length, "scripts/integration/managed-mcp.test.mjs");
  if (process.argv.includes("--mcp-documents-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-mcp-documents.test.mjs",
      "scripts/integration/managed-mcp-document-flatten.test.mjs",
      "scripts/integration/managed-mcp-document-write.test.mjs",
      "scripts/integration/managed-mcp-document-lifecycle.test.mjs",
    );
  if (process.argv.includes("--import-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-import.test.mjs",
    );
  if (process.argv.includes("--administration-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-administration.test.mjs",
      "scripts/integration/managed-admin-mounted.test.mjs",
      "scripts/integration/managed-invitations.test.mjs",
    );
  if (process.argv.includes("--db-roles-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-db-roles.test.mjs",
    );
  if (process.argv.includes("--backup-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-backup.test.mjs",
    );
  if (process.argv.includes("--hosted-catalog-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/hosted-catalog-store.test.mjs",
    );
  if (process.argv.includes("--catalog-references-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-catalog-references.test.mjs",
    );
  if (process.argv.includes("--hosted-catalog-routes-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/hosted-catalog-routes.test.mjs",
    );
  if (process.argv.includes("--starter-content-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-starter-content.test.mjs",
    );
  if (process.argv.includes("--components-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-components.test.mjs",
    );
  if (process.argv.includes("--component-source-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-component-source.test.mjs",
    );
  if (process.argv.includes("--shutdown-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-shutdown.test.mjs",
    );
  if (process.argv.includes("--profile-only"))
    suites.splice(0, suites.length, "scripts/integration/profile.test.mjs");
  if (process.argv.includes("--api-keys-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-api-keys.test.mjs",
    );
  if (process.argv.includes("--document-references-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-document-references.test.mjs",
    );
  if (process.argv.includes("--document-reference-policy-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-document-reference-policy.test.mjs",
    );
  if (process.argv.includes("--document-resolution-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-document-resolution.test.mjs",
    );
  if (process.argv.includes("--document-includes-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-document-includes.test.mjs",
    );
  if (process.argv.includes("--document-assets-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-document-assets.test.mjs",
    );
  if (process.argv.includes("--reference-edges-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-reference-edges.test.mjs",
    );
  if (process.argv.includes("--used-in-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-used-in.test.mjs",
    );
  if (process.argv.includes("--inbox-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-inbox.test.mjs",
    );
  if (process.argv.includes("--comments-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-comments.test.mjs",
    );
  if (process.argv.includes("--reader-marks-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-reader-marks.test.mjs",
    );
  if (process.argv.includes("--document-overrides-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-document-overrides.test.mjs",
    );
  if (process.argv.includes("--override-inbox-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-override-inbox.test.mjs",
    );
  if (process.argv.includes("--document-exports-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-document-exports.test.mjs",
    );
  if (process.argv.includes("--document-media-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-document-media-migration.test.mjs",
      "scripts/integration/managed-document-media.test.mjs",
    );
  if (process.argv.includes("--document-media-save-only"))
    suites.splice(
      0,
      suites.length,
      "scripts/integration/managed-document-media-save.test.mjs",
    );
  if (selected) suites.splice(0, suites.length, ...selected);
  if (from) {
    const start = suites.indexOf(suitePath(from));
    if (start === -1)
      throw new Error(`--from ${from} is not in the selected suites`);
    suites.splice(0, start);
  }
  const failed = [];
  let stopped = "";
  for (const suite of suites) {
    const currentBinding = JSON.parse(
      docker([
        "inspect",
        container,
        "--format",
        "{{json .NetworkSettings.Ports}}",
      ]),
    )["5432/tcp"];
    if (currentBinding.length !== 1 || currentBinding[0].HostIp !== "127.0.0.1")
      throw new Error("Loopback binding required");
    const result = await runSuite(suite, {
      env: {
        ...process.env,
        ATLAS_DB_TEST_URL: `postgresql://${user}:${password}@127.0.0.1:${currentBinding[0].HostPort}/${database}`,
        ATLAS_DB_TEST_CONTAINER: container,
        ATLAS_DB_TEST_HARNESS: "disposable-v1",
        ATLAS_DB_TEST_IMAGE_DIGEST: digest,
      },
    });
    if (result.interrupted) {
      stopped = suite;
      break;
    }
    if (result.status === 0) continue;
    failed.push(suite);
    if (!keepGoing) break;
  }
  if (stopped) {
    // Stopped by hand: the container is still removed below.
    console.error(`Stopped during ${stopped}`);
    process.exitCode = 130;
  } else if (failed.length) {
    process.exitCode = 1;
    if (keepGoing) console.log(JSON.stringify({ failedSuites: failed }));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  if (created) {
    try {
      docker(["rm", "--force", "--volumes", container]);
      console.log(
        JSON.stringify({
          cleanup: "removed-own-container-and-volume",
          container,
        }),
      );
    } catch {
      console.error(
        "Own disposable PostgreSQL cleanup failed; the next run removes it",
      );
      process.exitCode = 1;
    }
  }
}
