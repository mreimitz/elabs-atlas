import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import pg from "pg";
import {
  queueUnits,
  runGrowingWorkers,
  suiteName,
  workerCount,
  nativePlatform,
  POSTGRES_TEST_IMAGE,
  testImage,
} from "./db-suite-plan.mjs";
import { runSuite } from "./db-suite-run.mjs";
import { DB_SUITES, inRunOrder } from "./db-suites.mjs";
import { holdHeavyLock, refuseProofRun } from "./heavy-lock.mjs";
// --suite <name>[,<name>…] runs only those suites (file names in scripts/integration/ without
// .test.mjs), in the full run's order whatever order they are named in; --from <name> resumes
// the selected order at that suite, after a failure. Both are checked before any container
// starts. --list prints the suites --suite selects (or all of them), in run order, and exits.
// --keep-going runs every selected suite after a failure and lists the failed ones at the end
// (the store, identity and seals suites share a database, so a failure in one may follow from
// an earlier one).
// --workers <n> (else ATLAS_DB_WORKERS, else 4) runs the suites on n workers at once, each with
// its own disposable PostgreSQL container; a free worker takes the longest suite left from one
// queue (scripts/db-suite-plan.mjs, DG-597). With more than one worker each suite's output is
// printed whole when it ends. Fewer workers start while the one-minute load is high
// (workersForLoad, under ATLAS_DB_LOAD_CEILING, else 12), and one more starts when the load has
// dropped, at most one a minute (runGrowingWorkers); each change prints a dbWorkers line. The run
// holds one heavy-lock slot whatever its worker count.
// --write-durations records the seconds of every passed suite in scripts/db-suite-durations.json.
// --measure-image <local image> runs the suites on that image exactly as it is on this machine,
// emulated or not, and never pulls (DG-597 milestone 2, scripts/db-image-timing.mjs): its
// evidence says measurement:true, and it refuses --write-durations, so a measured time never
// becomes a recorded one. --measure-migrations <n> first times n migrations of a fresh database
// on worker 1's container, one dbMigrationTiming line each.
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
const measureImage = valueOf("--measure-image");
const measureMigrations = Number(valueOf("--measure-migrations") ?? 0);
if (
  process.argv.includes("--measure-image") &&
  !/^postgres[:@][\w.:-]+$/.test(measureImage ?? "")
) {
  console.error("--measure-image names a local postgres image");
  process.exit(1);
}
if (measureImage && process.argv.includes("--write-durations")) {
  console.error(
    "--measure-image refuses --write-durations: a measured time is never recorded",
  );
  process.exit(1);
}
if (
  !Number.isInteger(measureMigrations) ||
  measureMigrations < 0 ||
  (measureMigrations > 0 && !measureImage)
) {
  console.error("--measure-migrations <n> needs --measure-image");
  process.exit(1);
}
// Docker Desktop sometimes wedges with a new container stuck in Created; unbounded, a run then
// waits silently for as long as Docker stays stuck (90 minutes on 2026-10-25).
const platform = nativePlatform();
const dockerTimeoutMs =
  Number(process.env.ATLAS_DB_DOCKER_TIMEOUT_MS) || 60_000;
function docker(
  args,
  { allowFailure = false, timeout = dockerTimeoutMs } = {},
) {
  const result = spawnSync("docker", args, {
    encoding: "utf8",
    timeout,
  });
  if (result.error?.code === "ETIMEDOUT")
    throw new Error(
      `Docker did not answer \`docker ${args[0]}\` within ${timeout / 1000} s; Docker Desktop is probably stuck: restart it and run again`,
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
// Every container this run started, removed at the end whatever happened.
const containers = [];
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
const urlFor = (port) =>
  `postgresql://${user}:${password}@127.0.0.1:${port}/${database}`;
// The container's loopback port, read before every suite: the store and seals suites restart
// their container, and a restarted container may publish a new port.
function loopbackPort(container) {
  const binding = JSON.parse(
    docker([
      "inspect",
      container,
      "--format",
      "{{json .NetworkSettings.Ports}}",
    ]),
  )["5432/tcp"];
  if (binding?.length !== 1 || binding[0].HostIp !== "127.0.0.1")
    throw new Error("Loopback binding required");
  return binding[0].HostPort;
}
function startContainer(digest, worker, runPlatform) {
  const container = `atlas-storage-test-${randomUUID()}`;
  // A timed-out run may still leave the container behind: clean up either way.
  containers.push(container);
  docker([
    "run",
    "--detach",
    "--name",
    container,
    "--label",
    "atlas.test=storage",
    "--label",
    `atlas.test.pid=${process.pid}`,
    "--label",
    `atlas.test.worker=${worker}`,
    "--platform",
    runPlatform,
    // A measurement never pulls: the image it names is on this machine or the run stops.
    ...(measureImage ? ["--pull", "never"] : []),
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
  return container;
}
async function untilReady(container, evidence) {
  const connectionString = urlFor(loopbackPort(container));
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
      databaseEvidence: { ...evidence, version, loopbackOnly: true, container },
    }),
  );
}
// Times `runs` migrations, each of a fresh database on the container: the schema work every
// suite repeats, apart from the suites' own tests (DG-597 milestone 2).
async function timeMigrations(container, runs) {
  const { migrateManaged } = await import("./migrate-managed.mjs");
  const base = urlFor(loopbackPort(container));
  const admin = new pg.Client({ connectionString: base });
  await admin.connect();
  try {
    for (let run = 1; run <= runs; run++) {
      const name = `atlas_migration_timing_${run}`;
      await admin.query(`CREATE DATABASE ${name}`);
      const url = new URL(base);
      url.pathname = `/${name}`;
      const began = Date.now();
      await migrateManaged({ connectionString: url.href, ssl: false });
      const seconds = Math.round((Date.now() - began) / 100) / 10;
      console.log(JSON.stringify({ dbMigrationTiming: { run, seconds } }));
    }
  } finally {
    await admin.end();
  }
}
try {
  removeLeftovers();
  // The pinned image, in this machine's own build: pulled when it is missing or only an
  // emulated build is here. A measurement takes its named image as it is and never pulls.
  const ref = measureImage ?? POSTGRES_TEST_IMAGE;
  const inspectImage = () => {
    const found = docker(["image", "inspect", ref, "--format", "{{json .}}"], {
      allowFailure: true,
    });
    return found ? JSON.parse(found) : null;
  };
  let image = inspectImage();
  if (!measureImage && `linux/${image?.Architecture}` !== platform) {
    console.log(`DB suites: pulling ${POSTGRES_TEST_IMAGE} for ${platform}.`);
    docker(["pull", "--quiet", "--platform", platform, POSTGRES_TEST_IMAGE], {
      timeout: 600_000,
    });
    image = inspectImage();
  }
  const { digest, runPlatform, evidence } = testImage(image, {
    ref,
    platform,
    measure: Boolean(measureImage),
  });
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
  // The scheduler reads the load after the heavy lock is held: it counts the runs sharing the machine.
  const requested = workerCount();
  const units = queueUnits(suites);
  const buffered = Math.min(requested, units.length) > 1;
  if (buffered)
    console.log(
      JSON.stringify({
        requestedWorkers: requested,
        dbQueue: units.map((unit) => ({
          recordedSeconds: unit.seconds,
          suites: unit.suites.map(suiteName),
        })),
      }),
    );
  const started = [];
  let announced = false;
  const measured = {};
  const runStarted = Date.now();
  const { failed, stopped, timeline, maxWorkers, failedStarts } =
    await runGrowingWorkers(
      units,
      async (suite, index) => {
        const container = started[index];
        const began = Date.now();
        const result = await runSuite(suite, {
          buffered,
          env: {
            ...process.env,
            ATLAS_DB_TEST_URL: urlFor(loopbackPort(container)),
            ATLAS_DB_TEST_CONTAINER: container,
            ATLAS_DB_TEST_HARNESS: "disposable-v1",
            ATLAS_DB_TEST_IMAGE_DIGEST: digest,
          },
        });
        const seconds = Math.round((Date.now() - began) / 100) / 10;
        const status = result.interrupted
          ? "stopped"
          : result.timedOut
            ? "timed-out"
            : result.status === 0
              ? "passed"
              : "failed";
        if (buffered)
          process.stdout.write(
            `\n=== ${suiteName(suite)}: ${status} on worker ${index + 1} in ${seconds} s ===\n${result.output}`,
          );
        if (status === "passed") measured[suiteName(suite)] = seconds;
        console.log(
          JSON.stringify({
            dbSuite: suiteName(suite),
            status,
            seconds,
            ...(buffered ? { worker: index + 1 } : {}),
          }),
        );
        return result;
      },
      {
        requested,
        keepGoing,
        startWorker: async (index) => {
          started[index] = startContainer(digest, index + 1, runPlatform);
          await untilReady(started[index], {
            ...evidence,
            ...(buffered ? { worker: index + 1 } : {}),
          });
          if (index === 0 && measureMigrations > 0)
            await timeMigrations(started[0], measureMigrations);
        },
        onChange: (change) => {
          if (!announced && change.active < Math.min(requested, units.length))
            console.log(
              `DB suites: ${change.active} of ${requested} workers, the one-minute load is ${change.load.toFixed(1)}.`,
            );
          console.log(
            JSON.stringify({
              dbWorkers: { ...change, load: Number(change.load.toFixed(2)) },
            }),
          );
          announced = true;
        },
      },
    );
  console.log(
    `DB run: ${maxWorkers} of ${requested} workers, ${failedStarts} late starts failed.`,
  );
  console.log(
    JSON.stringify({
      dbRun: {
        workers: maxWorkers,
        requestedWorkers: requested,
        failedStarts,
        suites: suites.length,
        seconds: Math.round((Date.now() - runStarted) / 100) / 10,
        workerTimeline: timeline,
      },
    }),
  );
  if (process.argv.includes("--write-durations")) {
    const file = new URL("./db-suite-durations.json", import.meta.url);
    const recorded = JSON.parse(readFileSync(file, "utf8"));
    const seconds = { ...recorded.seconds, ...measured };
    recorded.recorded = new Date().toISOString().slice(0, 10);
    recorded.seconds = Object.fromEntries(
      Object.keys(seconds)
        .sort()
        .map((name) => [name, seconds[name]]),
    );
    writeFileSync(file, `${JSON.stringify(recorded, null, 2)}\n`);
  }
  if (stopped) {
    // Stopped by hand: the containers are still removed below.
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
  // Only this run's own containers, whatever happened.
  for (const container of containers)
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
