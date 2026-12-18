// DG-582: prints how sharing changes fare under a stream of saves, measured with the load harness
// (sharing-load.mjs) through the real hosted store and services. Design prototypes are compared
// with this one tool.
//
//   node scripts/integration/helpers/measure-sharing-load.mjs --rate 60 --processes 1,2
//   node scripts/integration/helpers/measure-sharing-load.mjs --typists 20 --processes 2
//   node scripts/integration/helpers/measure-sharing-load.mjs --matrix        (the item's table)
//
// Options: --rate <n[,n]> saves a second (paced), --typists <n[,n]> people saving without pause,
// --processes <n[,n]> server processes (each case runs with every count named), --changes <n>
// sharing changes per case (20), --idle adds a case without saves, --rtt <ms> simulated round trip (2.2), --alone <n> saves one at
// a time first, for the round trips of one save (10; 0 skips), --stop-on-failure, --json, and
// --database-url <postgresql://...@127.0.0.1:port/db> to use a PostgreSQL you started yourself
// (the measurement makes and drops its own database in it). Without --database-url it starts a
// throwaway PostgreSQL container with a unique name and removes it afterwards.
//
// It holds the machine's heavy-run lock for the whole measurement, so its timings never overlap
// another heavy run (`pnpm gate --status` shows the queue).
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { holdHeavyLock } from "../../heavy-lock.mjs";
import {
  DEFAULT_RTT_MS,
  createLoadDatabase,
  measureSaveAlone,
  measureSharingUnderLoad,
  openLoadCluster,
} from "./sharing-load.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const argv = process.argv.slice(2);
const value = (flag) => {
  const at = argv.indexOf(flag);
  return at === -1 ? undefined : argv[at + 1];
};
const numbers = (flag, fallback) => {
  const raw = value(flag);
  if (raw === undefined) return fallback;
  const list = raw.split(",").map(Number);
  if (!list.length || list.some((n) => !Number.isFinite(n) || n < 0)) {
    console.error(`${flag} takes numbers, comma separated`);
    process.exit(2);
  }
  return list;
};
if (argv.includes("--help")) {
  console.log(
    "usage: node scripts/integration/helpers/measure-sharing-load.mjs [--matrix] [--rate n,..] [--typists n,..] [--processes n,..] [--idle] [--changes n] [--rtt ms] [--alone n] [--stop-on-failure] [--json] [--database-url url]",
  );
  process.exit(0);
}
const json = argv.includes("--json");
const changes = numbers("--changes", [20])[0];
const rttMs = numbers("--rtt", [DEFAULT_RTT_MS])[0];
const alone = numbers("--alone", [10])[0];
const stopOnFailure = argv.includes("--stop-on-failure");
const processCounts = argv.includes("--matrix")
  ? [1, 2]
  : numbers("--processes", [1]);
const loads = argv.includes("--matrix")
  ? [
      { rate: 20, typists: 0 },
      { rate: 30, typists: 0 },
      { rate: 60, typists: 0 },
      { rate: 0, typists: 20 },
    ]
  : numbers("--rate", [0]).flatMap((rate) =>
      numbers("--typists", [0]).map((typists) => ({ rate, typists })),
    );
// --idle (and --matrix) add a case without saves: what one sharing change costs alone.
const idle = argv.includes("--idle") || argv.includes("--matrix");
const cases = processCounts.flatMap((processes) =>
  [
    ...(idle ? [{ rate: 0, typists: 0 }] : []),
    ...loads.filter((l) => l.rate > 0 || l.typists > 0),
  ].map((l) => ({ ...l, processes })),
);
if (!cases.length) {
  console.error("Name a load: --rate, --typists, --idle or --matrix");
  process.exit(2);
}
const databaseUrl = value("--database-url");
if (databaseUrl && new URL(databaseUrl).hostname !== "127.0.0.1") {
  console.error("--database-url must point at 127.0.0.1");
  process.exit(2);
}

// The private content engine the services validate with (as the DB runner builds it).
{
  const engine = spawnSync(
    process.execPath,
    ["scripts/ensure-managed-engine.mjs"],
    { stdio: "inherit", cwd: root },
  );
  if (engine.status !== 0) process.exit(engine.status ?? 1);
}

const release = await holdHeavyLock(
  `DG-582 sharing load measurement (${argv.join(" ")})`,
);

const container = `atlas-sharing-load-${randomUUID()}`;
let created = false;
function docker(args, { allowFailure = false } = {}) {
  const result = spawnSync("docker", args, {
    encoding: "utf8",
    timeout: 60_000,
  });
  if (result.error?.code === "ETIMEDOUT")
    throw new Error(`Docker did not answer \`docker ${args[0]}\` within 60 s`);
  if (result.status !== 0) {
    if (allowFailure) return null;
    throw new Error(`docker ${args[0]} failed: ${result.stderr.trim()}`);
  }
  return result.stdout.trim();
}
async function throwawayPostgres() {
  const image = JSON.parse(
    docker(["image", "inspect", "postgres:16", "--format", "{{json .}}"]),
  );
  const digest = image.RepoDigests.find((v) =>
    v.startsWith("postgres@sha256:"),
  );
  if (!digest) throw new Error("Resolved PostgreSQL image digest required");
  const password = randomBytes(32).toString("hex");
  created = true;
  // The DB runner's label: a container left by a killed measurement is removed by the next run.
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
    "POSTGRES_USER=atlas_load",
    "--env",
    `POSTGRES_PASSWORD=${password}`,
    "--env",
    "POSTGRES_DB=atlas_load",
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
  if (binding?.length !== 1 || binding[0].HostIp !== "127.0.0.1")
    throw new Error("Loopback binding required");
  const url = `postgresql://atlas_load:${password}@127.0.0.1:${binding[0].HostPort}/atlas_load`;
  for (let attempt = 0; attempt < 100; attempt++) {
    const client = new pg.Client({
      connectionString: url,
      connectionTimeoutMillis: 1000,
    });
    try {
      await client.connect();
      await client.query("SELECT 1");
      return url;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    } finally {
      await client.end().catch(() => {});
    }
  }
  throw new Error("The throwaway PostgreSQL did not become ready");
}

const print = (line) => {
  if (!json) console.log(line);
};
const out = { cases: [] };
let database, cluster;
try {
  const adminUrl = databaseUrl ?? (await throwawayPostgres());
  database = await createLoadDatabase(adminUrl);
  const processes = Math.max(...cases.map((c) => c.processes));
  const seedStart = Date.now();
  cluster = await openLoadCluster({ url: database.url, processes });
  print(
    `seeded ${cluster.fixture.documents.length} documents, ${cluster.fixture.typists.length} people, ${processes} process(es) in ${Date.now() - seedStart} ms; round trip ${rttMs} ms`,
  );
  if (alone > 0) {
    out.saveAlone = await measureSaveAlone({ cluster, count: alone, rttMs });
    print(
      `one save alone: ${out.saveAlone.roundTrips.median} round trips (min ${out.saveAlone.roundTrips.min}, max ${out.saveAlone.roundTrips.max}), ${out.saveAlone.medianMs} ms median`,
    );
  }
  for (const c of cases) {
    const r = await measureSharingUnderLoad({
      cluster,
      ...c,
      changes,
      rttMs,
      stopOnFailure,
    });
    out.cases.push(r);
    const load =
      [
        c.rate ? `${c.rate} saves/s` : "",
        c.typists ? `${c.typists} typists` : "",
      ]
        .filter(Boolean)
        .join(" + ") || "no saves";
    print(
      `${load}, ${c.processes} process(es): sharing ${r.sharing.succeeded}/${r.sharing.made} succeeded, median ${r.sharing.medianMs} ms, slowest ${r.sharing.slowestMs} ms` +
        (r.sharing.refusals.length
          ? `; refused: ${r.sharing.refusals.map((x) => `#${x.index} p${x.process} ${[x.code, x.stage, x.cause].filter(Boolean).join("/")} after ${x.ms} ms`).join(", ")}`
          : ""),
    );
    print(
      `    saves: ${r.saves.done} done (${r.saves.perSecond}/s), ${r.saves.refused} refused${Object.keys(r.saves.refusals).length ? ` ${JSON.stringify(r.saves.refusals)}` : ""}, ${r.saves.skipped} skipped of ${r.saves.offered} offered; round trips per save median ${r.saves.roundTrips.median}, max ${r.saves.roundTrips.max}; save median ${r.saves.medianMs} ms, p95 ${r.saves.p95Ms} ms; ${r.seconds} s`,
    );
  }
  if (json) console.log(JSON.stringify(out, null, 1));
} catch (error) {
  console.error(error?.stack ?? error);
  process.exitCode = 1;
} finally {
  await cluster?.close().catch((e) => console.error(`close: ${e.message}`));
  await database?.drop().catch((e) => console.error(`drop: ${e.message}`));
  if (
    created &&
    docker(["rm", "--force", "--volumes", container], {
      allowFailure: true,
    }) === null
  ) {
    console.error(
      `Could not remove container ${container}; the next DB run removes it`,
    );
    process.exitCode = 1;
  }
  release();
}
