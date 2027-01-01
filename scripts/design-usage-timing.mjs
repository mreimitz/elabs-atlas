/**
 * DG-625: where the time of the three design system reads goes, statement by
 * statement: `design-system-get` (one system, the corporate package),
 * `design-systems-list` (the whole list, no `view`) and `design-area-get` (as
 * the page asks it, `loadHostedDesign`: limit 100, `include: "designs"`). Each
 * is its route's read service call, for a signed-in reader who is no
 * administrator and for an administrator. A measurement, not a gate, and not
 * HTTP: a route's own credential check, its serialisation and the network are
 * not in it. It changes no product code: statements are timed by wrapping
 * `pg.Client.prototype.query` in this process only, and the store's own
 * counter (server/managed/request-cost.mjs) is printed beside it.
 *
 * Per read it prints the wall time; the database time (the union of the
 * statements' intervals); the sum of the statements' times, which exceeds the
 * union by what ran at once (statements queued on one client count their wait
 * in both); and the remainder, wall minus union (parsing, checking,
 * resolving, and waiting for a pool connection). Then, by statement (SQL text
 * with spaces and numbers normalised): calls per read, ms per read, median ms
 * per call, rows per read and the share of the read's wall time (shares can
 * add up to more than the database share where statements ran at once).
 *
 * The server keeps the parsed texts of content it has read (`contentSubjects`),
 * so the rounds are warm. The first reads after each step of new content are
 * printed on their own: the walk writes content between its reads, so its
 * reads lie between the two.
 *
 * The data size, and what is not known about it. It is meant to be the size of
 * the browser walk where an ordinary reader's first Themes view missed 1 s
 * (`designAreaWalk`). Read from that run's server log (full walk on
 * c40245065), up to the failing `design-system-get` (1172 ms, 190 statements,
 * 978 ms in the database): 835 successful `documents-create`, 127
 * `stories-create`, 21 `copies-create`, 107 `proposals-approve`, 177
 * `folders-create`. The log names no document kind, so the split between
 * documents and diagrams is NOT derivable: 250 and 600 are an assumption, and
 * 130 stories follows the 127. Trashed and deleted content is not subtracted.
 * The three systems (corporate and two more) are an assumption too. THESE
 * DEFAULTS ARE NOT CALIBRATED: compare the printed statement counts with the
 * walk's (190 for design-system-get, 92 for design-area-get, both including
 * the route's credential check) before reading the times as the walk's, and
 * move the sizes with the variables below. The walk's medians were 940 ms
 * (design-system-get) and 967 ms (design-systems-list), on a loaded machine.
 *
 * The fixture: the starter designs seeded and published as a release seeds
 * them (`seedStarterDesigns`); a story design for corporate and, per further
 * system, a theme, a story design and a document design, written and
 * published through the repositories; all moved into theme packages by the
 * release's own `backfillDesignPackages`. Content is written through the
 * repositories (`createWithRevision`, and for one in nine the proposal and
 * publication rows an approval leaves, as scripts/integration/
 * design-packages-fixture.mjs `publishStored`): the reads see the rows an
 * authoring service writes, without its per-save checks. Half of it follows
 * the default, the rest names a system's theme (diagrams), story design
 * (stories) or document design (documents), and a quarter of the diagrams
 * names `base`. A third of the folders is open to the reader and owned by the
 * administrator; the rest only by its author. Every published asset lies in
 * that third, and a folder's reader reads only what is published: so the
 * READER READS ONE NINTH of the content and the administrator a third. The
 * walk's own shares are not known.
 *
 *   node scripts/design-usage-timing.mjs postgresql://postgres:x@127.0.0.1:PORT/postgres
 *
 * The URL must name a throwaway PostgreSQL on 127.0.0.1. The script creates
 * its own database there, migrates it, seeds, times, and drops the database.
 * It needs the content engine bundle (`node scripts/ensure-managed-engine.mjs`).
 * Environment: ATLAS_USAGE_STORIES (130), ATLAS_USAGE_DOCS (250),
 * ATLAS_USAGE_DIAGRAMS (600), ATLAS_USAGE_SYSTEMS (3, 1 to 20),
 * ATLAS_USAGE_SIZES (default `0,walk,2000`: total content assets to time at,
 * `walk` the sum of the three above, each size in the same mix; usage counting
 * takes the newest 500 of each kind and stops at 500 permission checks, so the
 * last is meant to be past both, and the walk's 600 diagrams are past the
 * first: counts over a bound skip the per-layout and per-artwork usage),
 * ATLAS_USAGE_ROUNDS (default 20, after 3 warm-up rounds),
 * ATLAS_USAGE_LOAD_LIMIT (default 4, as scripts/design-overview-timing.mjs).
 *
 * Exit: 0 a quiet run, 4 not quiet.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { parseDocument } from "yaml";
import { createPostgresStore } from "../server/managed/postgres.mjs";
import { createManagedReadServices } from "../server/managed/read-services.mjs";
import { createFolderServices } from "../server/managed/folder-services.mjs";
import { createGroupAdministratorEvidence } from "../server/managed/facts.mjs";
import { backfillDesignPackages } from "../server/managed/design-package-backfill.mjs";
import { subjectData } from "../server/managed/design-resolution.mjs";
import { CONTENT_RENDERER } from "../server/managed/source-selection.mjs";
import { IdentityError } from "../server/managed/identity-errors.mjs";
import {
  readStarterDesigns,
  seedStarterDesigns,
} from "../server/managed/starter-seed.mjs";
import {
  requestCost,
  withRequestCost,
} from "../server/managed/request-cost.mjs";
import { stageStarterContent } from "./build-managed.mjs";
import { migrateManaged } from "./migrate-managed.mjs";
import { loadLine, loadWatch } from "./load-watch.mjs";

const whole = (name, fallback, low, high) => {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < low || value > high)
    throw Error(`${name} must be ${low} to ${high}`);
  return value;
};
const ROUNDS = whole("ATLAS_USAGE_ROUNDS", 20, 5, 1000);
const MIX = Object.freeze({
  story: whole("ATLAS_USAGE_STORIES", 130, 0, 5000),
  doc: whole("ATLAS_USAGE_DOCS", 250, 0, 5000),
  diagram: whole("ATLAS_USAGE_DIAGRAMS", 600, 0, 5000),
});
const SYSTEMS = whole("ATLAS_USAGE_SYSTEMS", 3, 1, 20);
const WALK = MIX.story + MIX.doc + MIX.diagram;
if (WALK === 0) throw Error("the content mix must not be empty");
const SIZES = [
  ...new Set(
    (process.env.ATLAS_USAGE_SIZES ?? "0,walk,2000")
      .split(",")
      .map((size) => (size.trim() === "walk" ? WALK : Number(size))),
  ),
].sort((a, b) => a - b);
if (SIZES.some((size) => !Number.isInteger(size) || size < 0 || size > 10000))
  throw Error("ATLAS_USAGE_SIZES lists whole numbers to 10000, or `walk`");
const LOAD_LIMIT = Number(process.env.ATLAS_USAGE_LOAD_LIMIT ?? 4);
if (!Number.isFinite(LOAD_LIMIT) || LOAD_LIMIT <= 0)
  throw Error("ATLAS_USAGE_LOAD_LIMIT must be a positive number");
const WARMUP = 3;
const FOLDERS = 120;
const PUBLISHED_EVERY = 9;
const AREA_LIMIT = 100;
const HOUR_MS = 60 * 60 * 1000;
const ROOT = new URL("../", import.meta.url);

let base;
try {
  base = new URL(process.argv[2] ?? "");
} catch {
  base = null;
}
if (
  !base ||
  !/^postgres(?:ql)?:$/.test(base.protocol) ||
  base.hostname !== "127.0.0.1" ||
  // A `?host=` would send the driver elsewhere.
  base.search
) {
  console.error(
    "usage: node scripts/design-usage-timing.mjs postgresql://user:pass@127.0.0.1:PORT/db (a throwaway PostgreSQL)",
  );
  process.exit(2);
}

// Every statement of a timed read, from the client it is sent on. The scope is
// set only around a timed read, so seeding records nothing.
const recording = new AsyncLocalStorage();
const send = pg.Client.prototype.query;
pg.Client.prototype.query = function query(...args) {
  const statements = recording.getStore();
  const [first] = args;
  if (!statements || typeof first?.submit === "function")
    return send.apply(this, args);
  const from = performance.now();
  const done = (result) => {
    statements.push({
      sql: typeof first === "string" ? first : first.text,
      from,
      to: performance.now(),
      rows: []
        .concat(result ?? [])
        .reduce((sum, one) => sum + (one.rowCount ?? 0), 0),
    });
  };
  const callback = args.at(-1);
  if (typeof callback === "function")
    return send.apply(this, [
      ...args.slice(0, -1),
      (error, result) => {
        done(result);
        callback(error, result);
      },
    ]);
  return send.apply(this, args).then(
    (result) => {
      done(result);
      return result;
    },
    (error) => {
      done();
      throw error;
    },
  );
};

const name = `atlas_usage_timing_${process.pid}`;
const server = new pg.Client({ connectionString: base.href });
await server.connect();
await server.query(`CREATE DATABASE ${name}`);
const url = new URL(base.href);
url.pathname = `/${name}`;
const staging = await mkdtemp(join(tmpdir(), "atlas-usage-timing-"));
let store;
let watch;
let quiet = true;
try {
  await migrateManaged({ connectionString: url.href, ssl: false });
  store = createPostgresStore({ connectionString: url.href, ssl: false });
  const world = await fixture(store, staging);
  // Before the content: this lists the systems, which would parse its texts.
  const reads = await world.reads();
  let seeded = 0;
  for (const size of SIZES) {
    await world.addContent(seeded, size);
    seeded = size;
    await analyze(url.href);
    // In this order: the first read of all is the one that parses the new texts.
    const first = [];
    for (const read of reads) first.push(await timed(read));
    for (let i = 1; i < WARMUP; i += 1)
      for (const read of reads) await timed(read);
    const rounds = reads.map(() => []);
    watch = loadWatch({ limit: LOAD_LIMIT });
    watch.start();
    for (let i = 0; i < ROUNDS; i += 1)
      for (const [n, read] of reads.entries())
        rounds[n].push(await timed(read));
    const measured = watch.stop();
    console.log(
      `\n=== ${size} content assets, ${SYSTEMS} design systems and base, ${ROUNDS} rounds ===`,
    );
    console.log("\nfirst reads after the new content, in the order made:");
    for (const [n, { title }] of reads.entries()) {
      const { ms, statements } = first[n];
      console.log(
        `  ${title.padEnd(40)} ${ms.toFixed(1).padStart(8)} ms, ${statements.length} statements, database ${covered(statements).toFixed(1)} ms`,
      );
    }
    for (const [n, read] of reads.entries()) report(read, rounds[n]);
    await world.usage();
    console.log(loadLine(measured));
    quiet &&= measured?.quiet ?? true;
  }
} finally {
  watch?.stop();
  await store?.close();
  await server.query(`DROP DATABASE IF EXISTS ${name}`);
  await server.end();
  await rm(staging, { recursive: true, force: true });
}
process.exit(quiet ? 0 : 4);

/**
 * Table statistics for what was just inserted. Without them the plans, and so
 * the times, would depend on whether autovacuum happened to run first.
 */
async function analyze(connectionString) {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query("ANALYZE");
  } finally {
    await client.end();
  }
}

/**
 * A fresh tenant with its people, the designs in their packages and the
 * content folders. `addContent(from, to)` writes content number `from` up to
 * `to`; `reads()` answers the timed reads, having checked that the systems
 * are all there; `usage()` prints the usage totals.
 */
async function fixture(target, folder) {
  const tenantId = randomUUID();
  const adminGroup = randomUUID();
  const now = Date.now();
  const evidence = new Map();
  const sha = (value) => createHash("sha256").update(value).digest("hex");
  const opaque = () => randomBytes(32).toString("base64url");
  async function person(displayName, groupIds = []) {
    const subject = await target.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const session = await target.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: sha(opaque()),
        csrfHash: sha(opaque()),
        absoluteExpiresAt: new Date(now + 4 * HOUR_MS),
        idleExpiresAt: new Date(now + 4 * HOUR_MS),
      }),
    );
    const actor = {
      ...subject,
      eligible: true,
      complete: true,
      groupIds,
      verifiedAt: now - 1,
      expiresAt: now + 4 * HOUR_MS,
      writableUntil: now + 4 * HOUR_MS,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return actor;
  }
  const administrator = await person("Administrator", [adminGroup]);
  const reader = await person("Reader");
  const author = await person("Author");
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      const found = evidence.get(objectId);
      if (!found) throw new IdentityError("authentication-required");
      return found;
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const settings = { store: target, tenantId, clock: Date.now };
  const audit = (actor) => ({
    actorId: actor.id,
    action: "design-usage-timing.fixture",
    requestId: randomUUID(),
  });

  /** One document with one revision; with `publish`, its first publication. */
  const write = (owner, folderId, kind, title, text, publish) =>
    target.transaction(async (tx) => {
      const created = await tx.documents.createWithRevision({
        folderId,
        ownerId: owner.id,
        title,
        kind,
        visibility: "shared",
        revision: {
          sourceBytes: Buffer.from(text),
          actorId: owner.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
        },
        audit: audit(owner),
      });
      const id = created.document?.id ?? created.id;
      if (!publish) return id;
      const { headRevisionId } = await tx.documents.get(id);
      const proposal = await tx.proposals.insert({
        tenantId,
        targetDocumentId: id,
        submittedDocumentId: id,
        submittedRevisionId: headRevisionId,
        expectedPublicationId: null,
        authorId: owner.id,
        submittedTitle: title,
        submittedKind: kind,
        submissionSummary: "Timing",
        audit: audit(owner),
      });
      await tx.query(
        "UPDATE proposals SET status='approved',decision_comment='',decision_actor_id=$2,decision_at=now(),version=version+1 WHERE id=$1",
        [proposal.id, owner.id],
      );
      await tx.audit.append({
        ...audit(owner),
        resourceId: proposal.id,
        resourceVersion: "2",
      });
      const publication = await tx.publications.insert({
        tenantId,
        documentId: id,
        number: 1,
        revisionDocumentId: id,
        revisionId: headRevisionId,
        proposalId: proposal.id,
        authorId: owner.id,
        approverId: owner.id,
        rendererVersion: CONTENT_RENDERER,
        audit: audit(owner),
      });
      await tx.query(
        "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
        [id, publication.id],
      );
      await tx.audit.append({
        ...audit(owner),
        resourceId: id,
        resourceVersion: (await tx.documents.get(id)).version,
      });
      return id;
    });

  // The starter designs, as a release seeds them (provisions the Design area).
  const staged = join(folder, "starter-content");
  await stageStarterContent({
    from: fileURLToPath(ROOT),
    outDir: staged,
  });
  const designs = await readStarterDesigns(staged);
  const seedDesigns = () =>
    seedStarterDesigns({
      store: target,
      tenantId,
      directory,
      administratorEvidence,
      actor: administrator,
      designs,
    });
  const seededDesigns = await seedDesigns();
  const failed = seededDesigns.items.filter(
    (item) => item.result !== "published",
  );
  if (failed.length)
    throw Error(
      `starter designs not seeded: ${failed.map((item) => `${item.path} ${item.result}`).join(", ")}`,
    );
  const { children: sections } = await createFolderServices({
    ...settings,
    directory,
    administratorEvidence,
  }).ensureDesignArea({ actor: administrator, requestId: randomUUID() });

  // One story design for corporate, and three designs per further system.
  const source = (path) => readFile(new URL(path, ROOT), "utf8");
  const themeSource = await source(
    "tests/fixtures/design/corporate.theme.yaml",
  );
  const templateSource = await source(
    "pack/neutral/workspace/templates/corporate.story-template.yaml",
  );
  const paperSource = await source(
    "tests/fixtures/design/native-print.document-design.yaml",
  );
  const design = async (kind, slot, title, text) => {
    if (kind !== "theme" && !subjectData(kind, text))
      throw Error(`the ${kind} of ${title} does not parse`);
    await write(administrator, sections[slot].id, kind, title, text, true);
  };
  const systems = [{ theme: "corporate", story: "corporate", paper: null }];
  for (let n = 1; n < SYSTEMS; n += 1) {
    const system = {
      theme: `timing-system-${n}`,
      story: `timing-story-${n}`,
      paper: `timing-paper-${n}`,
    };
    systems.push(system);
    const theme = parseDocument(themeSource);
    theme.set("theme", system.theme);
    theme.set("label", `Timing system ${n}`);
    theme.delete("artwork");
    theme.delete("logos");
    await design("theme", "design-themes", system.theme, String(theme));
    const paper = parseDocument(paperSource);
    paper.set("design", system.paper);
    paper.set("label", system.paper);
    paper.set("theme", system.theme);
    await design(
      "document-design",
      "design-documents",
      system.paper,
      String(paper),
    );
  }
  for (const system of systems)
    await design(
      "story-template",
      "design-stories",
      system.story,
      templateSource
        .replace(/^template: corporate$/m, `template: ${system.story}`)
        .replace(/^theme: corporate$/m, `theme: ${system.theme}`),
    );
  // The default story design waits for a published one, as in a release's seed.
  const { defaults } = await seedDesigns();
  if (defaults["story-template"] !== "recorded")
    throw Error(
      `no default story design: ${defaults["story-template"] ?? "not tried"}`,
    );
  // The release's own move into theme packages, batch by batch.
  for (;;) {
    const moved = await backfillDesignPackages({
      store: target,
      tenantId,
      directory,
      administratorEvidence,
      actor: administrator,
      logger: (entry) => {
        if (entry.event === "design-package-not-added")
          console.log(JSON.stringify(entry));
      },
    });
    if (moved.complete) break;
    if (!moved.published) throw Error("the designs did not reach packages");
  }

  // Content folders: every third one readable by the reader and administrator.
  const folders = [];
  for (let i = 0; i < FOLDERS; i += 1) {
    const created = await target.transaction(
      async (tx) => {
        const made = await tx.folders.create({
          name: `usage-timing-${i}`,
          ownerIds: [author.id],
          accessMode: "restricted",
          audit: audit(author),
        });
        const grants = [[author, "folder-owner"]];
        if (i % 3 === 0)
          grants.push([administrator, "folder-owner"], [reader, "reader"]);
        for (const [who, role] of grants)
          await tx.grants.add({
            folderId: made.id,
            tenantId,
            principalType: "user",
            objectId: who.objectId,
            role,
          });
        return made;
      },
      { policyMutation: true },
    );
    folders.push(created.id);
  }

  const reads = createManagedReadServices({
    ...settings,
    administratorEvidence,
  });
  return {
    async addContent(from, to) {
      // The kinds interleave in the mix's proportion at every size, so the
      // newest 500 of each kind are spread over folders and systems alike.
      const made = { story: 0, doc: 0, diagram: 0 };
      for (let i = 0; i < to; i += 1) {
        const kind = Object.keys(MIX).reduce((best, next) =>
          MIX[next] * (i + 1) - made[next] * WALK >
          MIX[best] * (i + 1) - made[best] * WALK
            ? next
            : best,
        );
        const n = made[kind];
        made[kind] += 1;
        if (i < from) continue;
        const title = `Timing ${kind} ${i}`;
        const text = contentText(kind, n, title, systems);
        if (!subjectData(kind, text)) throw Error(`${title} does not parse`);
        // Folder and publication by the asset's own number, so each is mixed
        // with every way of naming a design.
        await write(
          author,
          folders[(i * 7) % FOLDERS],
          kind,
          title,
          text,
          i % PUBLISHED_EVERY === 0,
        );
      }
    },
    /** What the counting came to, so a run that counted nothing shows. */
    async usage() {
      for (const [who, actor] of [
        ["reader", reader],
        ["administrator", administrator],
      ]) {
        const { systems: listed } = await reads.designSystems({ actor });
        console.log(
          `\nusage the ${who} reads: ${listed.map((system) => `${system.name} ${system.usage.total}`).join(", ")}`,
        );
      }
    },
    async reads() {
      const { systems: listed } = await reads.designSystems({
        actor: administrator,
      });
      const missing = systems.filter(
        (system) => !listed.some((found) => found.name === system.theme),
      );
      if (missing.length)
        throw Error(
          `no design system for ${missing.map((system) => system.theme).join(", ")}`,
        );
      const corporate = listed.find((system) => system.name === "corporate").id;
      return [
        [
          "design-system-get",
          (actor) => reads.designSystem({ actor, system: corporate }),
          "walk: 190 statements, 1172 ms, 978 ms in the database",
        ],
        [
          "design-systems-list",
          (actor) => reads.designSystems({ actor }),
          "walk: median 967 ms",
        ],
        [
          "design-area-get",
          (actor) =>
            reads.designArea({
              actor,
              position: null,
              limit: AREA_LIMIT,
              include: "designs",
            }),
          "walk: 92 statements, 374 ms",
        ],
      ].flatMap(([title, call, reference]) =>
        [
          ["reader", reader],
          ["administrator", administrator],
        ].map(([who, actor]) => ({
          title: `${title} as the ${who}`,
          reference,
          run: () => call(actor),
        })),
      );
    },
  };
}

/** The text of the `n`th content asset of `kind`: how it names its design. */
function contentText(kind, n, title, systems) {
  const system = systems[(n >> 2) % systems.length];
  if (kind === "diagram") {
    const theme = [null, system.theme, null, "base"][n % 4];
    return [
      'diagram: "1"',
      `title: ${title}`,
      ...(theme ? [`theme: ${theme}`] : []),
      "nodes:",
      "  - id: one",
      "    title: One",
      "",
    ].join("\n");
  }
  if (kind === "doc") {
    const paper = n % 2 ? system.paper : null;
    return [
      "---",
      `title: ${title}`,
      ...(paper ? [`design: ${paper}`] : []),
      "---",
      "",
      `# ${title}`,
      "",
      "One paragraph.",
      "",
    ].join("\n");
  }
  return [
    "---",
    "kind: customer-pitch",
    ...(n % 2 ? [`template: ${system.story}`] : []),
    `title: "${title}"`,
    "customer: Timing",
    "story:",
    "  scenes:",
    "    - type: slide",
    "      id: s-open",
    '      explanation: "What the story is about."',
    "  connections: []",
    "  routes:",
    "    - id: rt-main",
    "      title: Main",
    "      default: true",
    "      stops: [s-open]",
    "---",
    "",
    "--- {#s-open layout=cover}",
    `# ${title}`,
    "",
  ].join("\n");
}

/** One read: its wall time, its statements and the store's count of them. */
function timed({ run }) {
  const statements = [];
  return withRequestCost(() =>
    recording.run(statements, async () => {
      const from = performance.now();
      await run();
      const ms = performance.now() - from;
      if (!statements.length) throw Error("no statement was recorded");
      return { ms, statements, counted: requestCost().dbStatements };
    }),
  );
}

/** The time covered by at least one of `statements`. */
function covered(statements) {
  let total = 0;
  let end = -Infinity;
  for (const { from, to } of statements.toSorted((a, b) => a.from - b.from)) {
    total += Math.max(0, to - Math.max(from, end));
    end = Math.max(end, to);
  }
  return total;
}

/** The `q` quantile of `values` (the nearest rank). */
function quantile(values, q) {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
}

/** The statement without what changes from call to call. */
function normalise(sql) {
  return sql
    .replace(/\s+/g, " ")
    .replace(/(?<![$\w])\d+(?!\w)/g, "?")
    .replace(/\$\d+(?:\s*,\s*\$\d+)*/g, "$n")
    .trim();
}

function report({ title, reference }, rounds) {
  const line = (label, values) =>
    console.log(
      `  ${label.padEnd(36)} median ${quantile(values, 0.5).toFixed(1).padStart(8)} ms, p95 ${quantile(values, 0.95).toFixed(1).padStart(8)} ms`,
    );
  const db = rounds.map((r) => covered(r.statements));
  console.log(`\n${title} (${reference})`);
  console.log(
    `  statements: ${quantile(
      rounds.map((r) => r.statements.length),
      0.5,
    )} recorded, ${quantile(
      rounds.map((r) => r.counted),
      0.5,
    )} counted by the store (medians, without the route's credential check)`,
  );
  line(
    "the read, wall",
    rounds.map((r) => r.ms),
  );
  line("database (some statement running)", db);
  line(
    "sum of the statements' times",
    rounds.map((r) => r.statements.reduce((sum, s) => sum + s.to - s.from, 0)),
  );
  line(
    "remainder outside statements",
    rounds.map((r, i) => r.ms - db[i]),
  );

  const groups = new Map();
  for (const [i, round] of rounds.entries())
    for (const statement of round.statements) {
      const sql = normalise(statement.sql);
      let group = groups.get(sql);
      if (!group) {
        const zeros = () => rounds.map(() => 0);
        group = { calls: [], count: zeros(), ms: zeros(), rows: zeros() };
        groups.set(sql, group);
      }
      group.calls.push(statement.to - statement.from);
      group.count[i] += 1;
      group.ms[i] += statement.to - statement.from;
      group.rows[i] += statement.rows;
    }
  const total = quantile(
    rounds.map((r) => r.ms),
    0.5,
  );
  console.log("  count  total ms  ms/call    rows  share  statement");
  for (const [sql, group] of [...groups].sort(
    ([, a], [, b]) => quantile(b.ms, 0.5) - quantile(a.ms, 0.5),
  )) {
    const ms = quantile(group.ms, 0.5);
    console.log(
      `  ${String(quantile(group.count, 0.5)).padStart(5)} ${ms.toFixed(1).padStart(9)} ${quantile(group.calls, 0.5).toFixed(2).padStart(8)} ${String(quantile(group.rows, 0.5)).padStart(7)} ${((100 * ms) / total).toFixed(1).padStart(5)}%  ${sql.slice(0, 100)}`,
    );
  }
}
