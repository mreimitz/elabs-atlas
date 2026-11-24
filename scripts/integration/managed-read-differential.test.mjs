// DG-337 (RS-28 section 5.1): the differential proof. Hosted reads decide
// access from set reads: the tenant's folder tree and role map cached per
// policy epoch (`folders.accessTree`), the tree entered into a read
// transaction (`folders.prefetchTree`, with the folder seeds it enables),
// document facts read as sets (`documents.prefetchRecords`) and candidate
// pages prefetched (`listCandidates` with `prefetch`). Every one of them has
// a per-item fallback that its caller takes when the entry point is absent:
// each folder, owner, grant, document and revision read on its own.
//
// This suite seeds one tenant with every policy fixture kind (owner, editor,
// viewer, group grant, user grant, everyone grant, inherited, restricted,
// broadened, revoked grant, suspended owner and grantee, Personal, Shared,
// Public, the curated Catalog area, drafts, approved publications, submitted
// and withdrawn proposals, an older revision, a cross-folder pin, a trashed
// document and a trashed folder, projects) and reads it as every kind of
// actor (owner, contributor, reader, group member only, outsider,
// administrator, suspended, not eligible, another tenant) through two
// compositions over the same database:
//
//   - the set path: the production composition, unchanged;
//   - the per-item path: the same composition over `perItemStore(store)`
//     (`per-item-store.mjs`), a test-only store that hides the set entry
//     points from every read model and repository it hands out
//     (`SET_ENTRY_POINTS`; so each caller takes its documented fallback).
//     Nothing in `server/managed/` can build it: the services configure
//     only the set path.
//
// It then fails on any difference in what a route returns (status, ETag,
// every item, their order, counts, every embedded access answer and every
// cursor, decrypted and compared without its expiry, following each page
// to the end), in any policy decision a facts load leads to, or in any
// folder decision a role map answered. Each path's calls of the set entry
// points are counted: the per-item path makes none, the set path calls each
// one the fixtures reach. Seeded divergences show the comparisons catch a
// fault: one grant dropped from the set statements (on a restricted root
// and on an inherited child, in the route and the decision comparison),
// one follower dropped from the set read of a project list's followers,
// and one folder tag dropped from the set read of folder tags.
//
// Not covered here: the per-request memo of a read transaction (`memo()`
// in `read-models.mjs`, its `once` and `sharedSeen` entries) is common to
// both paths and is covered by its own tests. So are the multi-row
// statements that were already the per-item fallbacks before DG-337 and
// that both paths send alike: a project list's followers
// (`projects.followersOf`) and each kind's profiles (`projects.profilesOf`),
// folder tags (`tags.folderTags`), a folder's subtree document IDs
// (`documents.listSubtreeDocumentIds`) and a view-count batch's totals
// (`view-services.mjs` `totals`). Each answers both sides from the same
// statement, so this suite cannot tell a fault in one of them.
//
// The lock view's viewer `seenAt` is compared as "a valid timestamp" on
// `/lock` routes only (`lockSeenAt`).
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import {
  createDecipheriv,
  createHash,
  hkdfSync,
  randomUUID,
} from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { isDeepStrictEqual } from "node:util";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import {
  bindAdministratorEvidence,
  createAdministratorAuthority,
  createFactsLoader,
  createGroupAdministratorEvidence,
  FACTS_READ_BUDGET,
  normalizeFactsConfig,
  touchesPublicArea,
} from "../../server/managed/facts.mjs";
import {
  effectiveFolderAccess,
  evaluatePolicy,
} from "../../server/managed/policy.mjs";
import { createRoleMapCache } from "../../server/managed/role-map-cache.mjs";
import { indexPublication } from "../../server/managed/search-text.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  configInput,
  identityHarness,
  tenantId,
} from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";
import {
  NARROWING_INPUTS,
  SEED_STATEMENT,
  SET_ENTRY_POINTS,
  SET_ENTRY_POINT_NAMES,
  isSeedStatement,
  perItemStore,
  withoutPrefetch,
  wrappedStore,
} from "./per-item-store.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const ORIGIN = configInput.origin;
const CURSOR_KEY = Buffer.alloc(32, 7);
const cursorKeys = `it:${CURSOR_KEY.toString("base64url")}`;

/**
 * The set entry points the seeded fixtures reach on the set path (each must
 * be called at least once there). Not reached by design:
 * `projects.profilesByKind` (only taken where `profilesAndFolderTags` is
 * missing).
 */
const REACHED_SET_ENTRY_POINTS = Object.freeze([
  "folders.prefetchTree",
  "folders.accessTree",
  "documents.prefetchRecords",
  "documents.prefetchedRows",
  "subjects.getWithSession",
  "projects.followersAndPeople",
  "projects.profilesAndFolderTags",
  "designChanges.piecesAndArtRows",
  SEED_STATEMENT,
]);
/** The count name of a call with a `prefetch` option. */
const PREFETCH_OPTION = "({prefetch})";
/**
 * The count name of a candidate read `method` (`repository.method`) with
 * its narrowing input `key` (NARROWING_INPUTS).
 */
const narrowedCall = (method, key) => `${method}({${key}})`;
const NARROWED_CALLS = Object.freeze(
  Object.entries(NARROWING_INPUTS).flatMap(([method, keys]) =>
    keys.map((key) => narrowedCall(method, key)),
  ),
);

/**
 * `models` with every call of a set entry point, every call with a
 * `prefetch` option and every candidate read with a narrowing input
 * (NARROWING_INPUTS) counted in `counts` (name to calls); every instance it
 * makes the same. The calls themselves are unchanged.
 */
function countedModels(models, counts) {
  const out = {};
  for (const [name, value] of Object.entries(models)) {
    if (name === "withMetadataBudget")
      out[name] = (v) => countedModels(models.withMetadataBudget(v), counts);
    else if (value && typeof value === "object")
      out[name] = countedRepository(
        name,
        value,
        SET_ENTRY_POINTS.readModels[name] ?? [],
        counts,
        true,
      );
    else out[name] = value;
  }
  return out;
}
/**
 * `repository` with its `methods` counted (and, with `prefetch`, every call
 * with a `prefetch` option or a narrowing input).
 */
function countedRepository(name, repository, methods, counts, prefetch) {
  const count = (key) => counts.set(key, (counts.get(key) ?? 0) + 1);
  const out = {};
  for (const [method, fn] of Object.entries(repository))
    out[method] =
      typeof fn !== "function" || (!prefetch && !methods.includes(method))
        ? fn
        : (...args) => {
            if (methods.includes(method)) count(`${name}.${method}`);
            if (prefetch && withoutPrefetch(args[0]) !== args[0])
              count(`${name}.${method}${PREFETCH_OPTION}`);
            if (prefetch)
              for (const key of NARROWING_INPUTS[`${name}.${method}`] ?? [])
                if (args[0]?.[key] !== undefined)
                  count(narrowedCall(`${name}.${method}`, key));
            return fn(...args);
          };
  return out;
}
/**
 * A store that counts in `counts` every call its services make of a set
 * entry point (or with a `prefetch` option). Under `perItemStore` it counts
 * what the per-item path reaches past the stripping: nothing, if the path
 * is per-item throughout.
 */
const countingStore = (store, counts) =>
  wrappedStore(store, (tx) => {
    tx.readModels = countedModels(tx.readModels, counts);
    for (const [repository, methods] of Object.entries(
      SET_ENTRY_POINTS.transaction,
    ))
      if (tx[repository] && typeof tx[repository] === "object")
        tx[repository] = countedRepository(
          repository,
          tx[repository],
          methods,
          counts,
          false,
        );
    const query = tx.query;
    tx.query = (sql, ...rest) => {
      if (isSeedStatement(sql))
        counts.set(SEED_STATEMENT, (counts.get(SEED_STATEMENT) ?? 0) + 1);
      return query.call(tx, sql, ...rest);
    };
  });
/** `counts` as a sorted plain object, for a message. */
const countsOf = (counts) =>
  Object.fromEntries([...counts].sort(([a], [b]) => a.localeCompare(b)));

/**
 * The seeded divergence: a store on the set path whose set statements (any
 * result column holding a JSON array: the tree, seed and set reads) never
 * return the grant `grantId`. The per-row reads (one grant per row) still
 * return it.
 */
const droppedGrantStore = (store, grantId) =>
  wrappedStore(store, (tx) => {
    const query = tx.query;
    tx.query = async (...args) => {
      const result = await query.apply(tx, args);
      for (const row of result?.rows ?? [])
        for (const [k, v] of Object.entries(row))
          if (Array.isArray(v) && v.some((g) => g?.id === grantId))
            row[k] = v.filter((g) => g?.id !== grantId);
      return result;
    };
  });

/**
 * The folder tag divergence: a store on the set path whose set read of
 * folder tags (`projects.profilesAndFolderTags`) never answers the tag
 * `label`. The per-item reads (`tags.folderTags`) still do.
 */
const droppedTagStore = (store, label) =>
  wrappedStore(store, (tx) => {
    const projects = tx.projects;
    if (typeof projects?.profilesAndFolderTags !== "function") return;
    tx.projects = {
      ...projects,
      async profilesAndFolderTags(...args) {
        const found = await projects.profilesAndFolderTags(...args);
        for (const [id, labels] of Object.entries(found.tags ?? {}))
          found.tags[id] = labels.filter((l) => l !== label);
        return found;
      },
    };
  });

/**
 * The second seeded divergence: a store on the set path whose set read of
 * a project page's followers (`projects.followersAndPeople`) never answers
 * the follower `subjectId`. The per-item reads (`followersOf`) still do.
 */
const droppedFollowerStore = (store, subjectId) =>
  wrappedStore(store, (tx) => {
    const projects = tx.projects;
    if (typeof projects?.followersAndPeople !== "function") return;
    tx.projects = {
      ...projects,
      async followersAndPeople(...args) {
        const found = await projects.followersAndPeople(...args);
        for (const [id, followers] of found.followers)
          found.followers.set(
            id,
            followers.filter((f) => f !== subjectId),
          );
        return found;
      },
    };
  });

// ---------------------------------------------------------------------------
// HTTP and cursors.

function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const parts = [];
        res.on("data", (chunk) => parts.push(chunk));
        res.on("end", () => {
          const bytes = Buffer.concat(parts);
          const isJson = /^application\/json/.test(
            res.headers["content-type"] ?? "",
          );
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: bytes.toString(),
            json: isJson && bytes.length ? JSON.parse(bytes) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

/**
 * A public cursor's payload (see `cursors.mjs`): its binding, limit,
 * position and policy version, without its expiry (which follows the
 * clock). The envelope's nonce is random, so the text itself never repeats.
 */
function cursorPayload(cursor) {
  try {
    const bytes = Buffer.from(cursor, "base64url");
    const bodyStart = 2 + bytes[1];
    const salt = bytes.subarray(bodyStart, bodyStart + 16),
      nonce = bytes.subarray(bodyStart + 16, bodyStart + 28),
      tag = bytes.subarray(bytes.length - 16);
    const key = Buffer.from(
      hkdfSync(
        "sha256",
        CURSOR_KEY,
        salt,
        Buffer.from("atlas-public-cursor-v1"),
        32,
      ),
    );
    const decipher = createDecipheriv("aes-256-gcm", key, nonce, {
      authTagLength: 16,
    });
    decipher.setAAD(bytes.subarray(0, bodyStart));
    decipher.setAuthTag(tag);
    const { e: _expiry, ...payload } = JSON.parse(
      Buffer.concat([
        decipher.update(bytes.subarray(bodyStart + 28, bytes.length - 16)),
        decipher.final(),
      ]).toString("utf8"),
    );
    return { cursor: payload };
  } catch {
    return { undecodableCursor: cursor };
  }
}

/**
 * `value` with every cursor replaced by its payload, without the request id
 * an error names (a fresh one for every request), and with every snapshot
 * token (random per assembly, `snapshot-assembly.mjs`) replaced by its
 * order of first appearance, so the snapshot's shape is still compared.
 */
function normalized(value, tokens = new Map()) {
  if (Array.isArray(value)) return value.map((v) => normalized(v, tokens));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => k !== "requestId")
        .map(([k, v]) => [
          k,
          /cursor$/i.test(k) && typeof v === "string"
            ? cursorPayload(v)
            : normalized(v, tokens),
        ]),
    );
  if (typeof value === "string" && /^snapshot:[\w-]{32}$/.test(value)) {
    if (!tokens.has(value)) tokens.set(value, `snapshot #${tokens.size + 1}`);
    return tokens.get(value);
  }
  return value;
}

/**
 * A lock view (`GET /api/v1/documents/{id}/lock`, `lock-services.mjs`
 * `view`) with each viewer's `seenAt` replaced by "a valid timestamp": every
 * lock read records its reader as a viewer at request time, so the set and
 * per-item reads of one lock always differ by milliseconds there. Which
 * viewers are listed, and in which order, is still compared exactly; every
 * other route, and every other timestamp, is compared as it is.
 */
function lockSeenAt(path, json) {
  if (
    !/^\/api\/v1\/documents\/[^/?]+\/lock(?:\?|$)/.test(path) ||
    !Array.isArray(json?.viewers)
  )
    return json;
  return {
    ...json,
    viewers: json.viewers.map((v) =>
      v &&
      typeof v === "object" &&
      typeof v.seenAt === "string" &&
      !Number.isNaN(Date.parse(v.seenAt))
        ? { ...v, seenAt: "<seen at the time of this read>" }
        : v,
    ),
  };
}

/** What a response to `path` says, for comparison. */
const answer = (r, path) => ({
  status: r.status,
  etag: r.headers.etag ?? null,
  cacheControl: r.headers["cache-control"] ?? null,
  vary: r.headers.vary ?? null,
  contentType: r.headers["content-type"] ?? null,
  body: r.json === undefined ? r.body : normalized(lockSeenAt(path, r.json)),
});

/** The continuation of a page, if any (a list's, or an area's children). */
const nextCursor = (json) =>
  typeof json?.nextCursor === "string"
    ? json.nextCursor
    : typeof json?.children?.nextCursor === "string"
      ? json.children.nextCursor
      : null;

// ---------------------------------------------------------------------------
// The tenant.

const plain = Buffer.from('diagram: "1"\nnodes: []\nedges: []\n');

async function workspace(t) {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_diff_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  t.after(async () => {
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });

  const now = Date.now();
  const adminGroup = randomUUID();
  const teamGroup = randomUUID();
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const sessions = new Map();
  async function employee(displayName, groupIds = [], extra = {}) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const token = randomUUID().replaceAll("-", "").padEnd(43, "x");
    const csrf = randomUUID().replaceAll("-", "").padEnd(43, "y");
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: createHash("sha256").update(token).digest("hex"),
        csrfHash: createHash("sha256").update(csrf).digest("hex"),
        absoluteExpiresAt: new Date(now + 3600000),
        idleExpiresAt: new Date(now + 3600000),
      }),
    );
    const actor = {
      ...subject,
      eligible: true,
      complete: true,
      groupIds,
      verifiedAt: now - 1,
      expiresAt: now + 3600000,
      writableUntil: now + 3600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
      ...extra,
    };
    sessions.set(token, actor);
    return { name: displayName, actor, token, csrf };
  }

  /**
   * One composition and HTTP server over the database. `store` is what its
   * services read through; `seams` replace service constructors.
   */
  async function launch(over = store, seams = {}) {
    const h = identityHarness({ store: over });
    const composed = composeManagedServices({
      services: { store: null, identity: configInput, cursorKeys },
      seams: {
        store: over,
        oidcConfigurationFactory: async () => {
          throw new Error("no provider in this suite");
        },
        directory: h.directory,
        catalogVersionCheckMs: 3600000,
        administratorEvidence,
        ...seams,
      },
    });
    t.after(() => composed.close());
    const dir = await mkdtemp(join(tmpdir(), "atlas-diff-db-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    await mkdir(join(dir, "dist"));
    await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
    await writeFile(
      join(dir, "dist/.atlas-managed-build.json"),
      '{"version":1,"mode":"managed"}',
    );
    const server = await createManagedServer({
      config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
      dependencies: {
        ...composed.dependencies,
        identity: {
          ...composed.dependencies.identity,
          authenticateUnsafe(input) {
            return unsafeThenAuthenticate(this, input);
          },
          authenticate: async ({ sessionToken }) => {
            const actor = sessions.get(sessionToken);
            if (!actor)
              throw Object.assign(new Error(), {
                name: "IdentityError",
                code: "authentication-required",
              });
            return actor;
          },
        },
      },
      logger: () => {},
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
    const port = server.address().port;
    const get = (who, path) =>
      call(port, path, {
        headers: { Cookie: `__Host-atlas_session=${who.token}` },
      });
    const send = (who, method, path, payload, extra = {}) => {
      const text = payload === undefined ? "" : JSON.stringify(payload);
      return call(port, path, {
        method,
        headers: {
          Cookie: `__Host-atlas_session=${who.token}`,
          Origin: ORIGIN,
          "X-CSRF-Token": who.csrf,
          ...(payload === undefined
            ? {}
            : { "Content-Type": "application/json" }),
          "Content-Length": Buffer.byteLength(text),
          ...extra,
        },
        body: text,
      });
    };
    return { composed, get, send };
  }

  return {
    store,
    now,
    adminGroup,
    teamGroup,
    administratorEvidence,
    employee,
    launch,
  };
}

const ok = async (response, status = 200) => {
  assert.equal(response.status, status, response.body);
  return response.json;
};

const audit = (who) => ({
  actorId: who.actor.id,
  action: "differential.fixture",
  requestId: randomUUID(),
});

/** A grant principal: a person, a group id, or `tenantId` (everyone). */
const principal = (who) =>
  typeof who === "string"
    ? who === tenantId
      ? { principalType: "everyone-signed-in", objectId: tenantId }
      : { principalType: "group", objectId: who }
    : { principalType: "user", objectId: who.actor.objectId };

/** The seeded tenant: every fixture kind, and the ids the reads need. */
async function seed(w, main) {
  const { store, teamGroup } = w;
  const people = {};
  for (const [name, groups] of [
    ["Alice", [teamGroup]],
    ["Bob", [teamGroup]],
    ["Carol", []],
    ["Dana", []],
    ["Erin", [w.adminGroup]],
    ["Gina", [teamGroup]],
    ["Sam", [teamGroup]],
  ])
    people[name.toLowerCase()] = await w.employee(name, groups);
  const { alice, bob, carol, erin, sam } = people;

  // The release catalog, converted to Catalog-area documents (the curated
  // area), before any area is read.
  assert.equal((await main.composed.seedCatalog()).seeded, true);
  const converted = await main.composed.convertCatalog({
    actor: erin.actor,
    budgetMs: 600000,
  });
  assert.ok(converted.converted > 0, JSON.stringify(converted));

  // Every area each person reads, provisioned by a first read now so no
  // compared read is the one that provisions it.
  const personal = {};
  for (const [key, who] of Object.entries(people))
    personal[key] = (await ok(await main.get(who, "/api/v1/personal"))).root;
  const publicArea = await ok(await main.get(erin, "/api/v1/public"));
  const catalogArea = await ok(await main.get(erin, "/api/v1/catalog-area"));
  await ok(await main.get(erin, "/api/v1/design-area"));

  const grantIds = {};
  /** Folders made in one transaction; `specs` run in order. */
  const folders = (specs) =>
    store.transaction(
      async (tx) => {
        const made = [];
        for (const spec of specs) {
          const f = await tx.folders.create({
            audit: audit(spec.owner),
            name: spec.name,
            ownerIds: [spec.owner.actor.id],
            accessMode: spec.accessMode ?? "inherited",
            ...(spec.parentId ? { parentId: spec.parentId } : {}),
          });
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            ...principal(spec.owner),
            role: "folder-owner",
          });
          for (const [who, role, label] of spec.grants ?? []) {
            const g = await tx.grants.add({
              folderId: f.id,
              tenantId,
              ...principal(who),
              role,
            });
            if (label) grantIds[label] = g.id;
          }
          made.push(f);
        }
        return made;
      },
      { policyMutation: true },
    );
  const one = async (spec) => (await folders([spec]))[0];

  const f = {};
  // Personal: Alice's own folder, one she shares with Bob (a user grant on a
  // restricted folder), Bob's own.
  f.aliceNotes = await one({
    name: "Alice notes",
    owner: alice,
    parentId: personal.alice.id,
  });
  f.aliceShares = await one({
    name: "Alice shares",
    owner: alice,
    parentId: personal.alice.id,
    accessMode: "restricted",
    grants: [[bob, "reader"]],
  });
  f.bobMine = await one({
    name: "Bob mine",
    owner: bob,
    parentId: personal.bob.id,
  });
  // Shared: a team root open to the team group (group grant), with an
  // inherited child, a restricted child Bob edits (user grant), a restricted
  // child nobody else sees, a restricted child Carol reads, a broadened
  // inherited child Carol also reads, and an inherited grandchild.
  f.team = await one({
    name: "Team",
    owner: alice,
    accessMode: "restricted",
    grants: [[teamGroup, "contributor"]],
  });
  f.teamOpen = await one({ name: "Open", owner: alice, parentId: f.team.id });
  f.teamBob = await one({
    name: "Bob edits",
    owner: alice,
    parentId: f.team.id,
    accessMode: "restricted",
    grants: [[bob, "contributor"]],
  });
  f.teamHidden = await one({
    name: "Hidden",
    owner: alice,
    parentId: f.team.id,
    accessMode: "restricted",
  });
  f.teamCarol = await one({
    name: "Carol reads",
    owner: alice,
    parentId: f.team.id,
    accessMode: "restricted",
    grants: [[carol, "reader"]],
  });
  f.teamBroad = await one({
    name: "Broadened",
    owner: alice,
    parentId: f.team.id,
    grants: [[carol, "reader", "carolBroad"]],
  });
  f.teamDeep = await one({
    name: "Deep",
    owner: alice,
    parentId: f.teamBob.id,
  });
  // A second root: Bob edits (user grant), Carol reads (the grant the seeded
  // divergence drops from the set statements).
  f.second = await one({
    name: "Second",
    owner: alice,
    accessMode: "restricted",
    grants: [
      [bob, "contributor"],
      [carol, "reader", "carolSecond"],
    ],
  });
  // Everyone signed in reads it.
  f.everyone = await one({
    name: "Everyone",
    owner: alice,
    accessMode: "restricted",
    grants: [[tenantId, "reader"]],
  });
  // Carol's grant revoked after the fact; Sam (suspended below) contributes.
  f.revoked = await one({
    name: "Revoked",
    owner: alice,
    accessMode: "restricted",
    grants: [
      [carol, "reader", "carolRevoked"],
      [sam, "contributor"],
    ],
  });
  // Owned by Sam (suspended below), read by the team group.
  f.sams = await one({
    name: "Sam's",
    owner: sam,
    accessMode: "restricted",
    grants: [[teamGroup, "reader"]],
  });
  // Public: a folder of the administrator's, one below it Bob contributes to.
  f.public = await one({
    name: "Public one",
    owner: erin,
    parentId: publicArea.root.id,
  });
  f.publicTeam = await one({
    name: "Public team",
    owner: erin,
    parentId: f.public.id,
    grants: [[bob, "contributor"]],
  });
  // The Catalog area (curated).
  f.catalog = await one({
    name: "Catalog one",
    owner: erin,
    parentId: catalogArea.root.id,
  });
  // A folder that goes to the Trash with its document.
  f.doomed = await one({ name: "Doomed", owner: alice, parentId: f.team.id });

  // Documents: in every folder a shared draft and a private draft of its
  // owner's, and a published (approved) shared document.
  let fixed = 0;
  const createDoc = (tx, author, folderId, visibility) =>
    tx.documents.create({
      id: `00000000-0000-4000-8000-${String(++fixed).padStart(12, "0")}`,
      folderId,
      ownerId: author.actor.id,
      title: `Document ${fixed}`,
      kind: "diagram",
      visibility,
      revision: {
        actorId: author.actor.id,
        sourceBytes: plain,
        valid: true,
        schemaVersion: "1",
        rendererVersion: "fixture",
      },
      audit: audit(author),
    });
  async function proposal(tx, owner, doc, expectedPublicationId = null) {
    return tx.proposals.insert({
      tenantId,
      targetDocumentId: doc.id,
      submittedDocumentId: doc.id,
      submittedRevisionId: doc.headRevisionId,
      expectedPublicationId,
      authorId: owner.actor.id,
      submittedTitle: doc.title,
      submittedKind: doc.kind,
      submissionSummary: "Fixture",
      audit: audit(owner),
    });
  }
  async function decide(tx, owner, p, status) {
    await tx.query(
      "UPDATE proposals SET status=$3,decision_comment='',decision_actor_id=$2,decision_at=now(),version=version+1 WHERE id=$1",
      [p.id, owner.actor.id, status],
    );
    await tx.audit.append({
      ...audit(owner),
      resourceId: p.id,
      resourceVersion: "2",
    });
  }
  async function publish(tx, owner, doc) {
    const p = await proposal(tx, owner, doc);
    await decide(tx, owner, p, "approved");
    // The publication binds the renderer version its revision was written
    // with (a fixture's "fixture", an API-written revision's the server's),
    // as an approval does; a publication snapshot checks the two agree.
    const { rendererVersion } = (
      await tx.query(
        'SELECT renderer_version AS "rendererVersion" FROM revisions WHERE id=$1',
        [doc.headRevisionId],
      )
    ).rows[0];
    const pub = await tx.publications.insert({
      tenantId,
      documentId: doc.id,
      number: 1,
      revisionDocumentId: doc.id,
      revisionId: doc.headRevisionId,
      proposalId: p.id,
      authorId: owner.actor.id,
      approverId: owner.actor.id,
      rendererVersion,
      audit: audit(owner),
    });
    await tx.query(
      "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
      [doc.id, pub.id],
    );
    await indexPublication(tx, doc.id, pub.id);
    await tx.audit.append({
      ...audit(owner),
      resourceId: doc.id,
      resourceVersion: (await tx.documents.get(doc.id)).version,
    });
    return pub;
  }
  const ownerOf = {
    aliceNotes: alice,
    aliceShares: alice,
    bobMine: bob,
    sams: sam,
    public: erin,
    publicTeam: erin,
    catalog: erin,
  };
  const docs = {};
  for (const [key, folder] of Object.entries(f)) {
    const owner = ownerOf[key] ?? alice;
    await store.transaction(async (tx) => {
      const shared = await createDoc(tx, owner, folder.id, "shared");
      const own = await createDoc(tx, owner, folder.id, "private");
      const published = await createDoc(tx, owner, folder.id, "shared");
      await publish(tx, owner, published);
      docs[key] = { shared, own, published };
    });
  }
  // Bob's own drafts in the Public team folder (a contributor's).
  await store.transaction(async (tx) => {
    docs.bobPublic = {
      shared: await createDoc(tx, bob, f.publicTeam.id, "shared"),
      own: await createDoc(tx, bob, f.publicTeam.id, "private"),
    };
  });
  // A submitted proposal and a withdrawn one (on the Second root's drafts).
  await store.transaction(async (tx) => {
    await proposal(tx, alice, docs.second.shared);
    await decide(
      tx,
      alice,
      await proposal(tx, alice, docs.teamOpen.shared),
      "withdrawn",
    );
  });

  // A part in Bob's restricted folder and a diagram in the open folder that
  // pins it (a closure across folders the team group does not all read).
  const part = await ok(
    await main.send(alice, "POST", "/api/v1/documents", {
      folderId: f.teamBob.id,
      title: "Part",
      kind: "component",
      yaml: 'diagram: "1"\nnodes:\n  - id: part\nedges: []\n',
      schemaVersion: "1",
      dependencySelections: [],
    }),
    201,
  );
  const pinned = await ok(
    await main.send(alice, "POST", "/api/v1/documents", {
      folderId: f.teamOpen.id,
      title: "Pins a part",
      kind: "diagram",
      yaml: 'diagram: "1"\nnodes: [{id: a, ref: ws/components/part}]\nedges: []\n',
      schemaVersion: "1",
      dependencySelections: [
        {
          kind: "diagram",
          reference: "ws/components/part",
          source: {
            type: "revision",
            documentId: part.id,
            revisionId: part.headRevisionId,
          },
        },
      ],
    }),
    201,
  );
  // A published document with a later draft revision (two revisions to
  // read: the published one and the head).
  const revised = await ok(
    await main.send(alice, "POST", "/api/v1/documents", {
      folderId: f.second.id,
      title: "Revised",
      kind: "diagram",
      yaml: 'diagram: "1"\nnodes: [{id: first}]\nedges: []\n',
      schemaVersion: "1",
      dependencySelections: [],
    }),
    201,
  );
  await store.transaction((tx) => publish(tx, alice, revised));
  const revisedRead = await main.get(alice, `/api/v1/documents/${revised.id}`);
  await ok(revisedRead);
  const second = await ok(
    await main.send(
      alice,
      "POST",
      `/api/v1/documents/${revised.id}/revisions`,
      {
        expectedRevisionId: revised.headRevisionId,
        yaml: 'diagram: "1"\nnodes: [{id: first}, {id: second}]\nedges: []\n',
        schemaVersion: "1",
        summary: "Second",
      },
      { "If-Match": revisedRead.headers.etag },
    ),
    201,
  );
  assert.notEqual(second.id, revised.headRevisionId);

  // Projects: a Public one (the administrator's) and a Personal one of
  // Bob's relating Public documents, made through the project routes.
  const projects = [];
  async function project(who, parentFolderId, slug, related) {
    const created = await ok(
      await main.send(who, "POST", "/api/v1/projects", {
        parentFolderId,
        name: `Project ${slug}`,
        slug,
        type: "software",
        summary: `Project ${slug}`,
      }),
      201,
    );
    const read = await main.get(who, `/api/v1/projects/${created.document.id}`);
    await ok(read);
    if (related.length)
      await ok(
        await main.send(
          who,
          "PUT",
          `/api/v1/projects/${created.document.id}`,
          { related: related.map((id) => `ws/${id}`) },
          { "If-Match": read.json.etag },
        ),
      );
    projects.push(created.document.id);
  }
  const publicProjects = (
    await ok(await main.get(erin, "/api/v1/public"))
  ).children.items.find((x) => x.slot === "public-projects");
  await project(erin, publicProjects.id, "pub-one", []);
  await project(bob, f.bobMine.id, "bob-one", [
    docs.public.published.id,
    docs.publicTeam.published.id,
  ]);
  // Follows and folder tags, so the set reads of followers
  // (`followersAndPeople`) and of folder tags (`profilesAndFolderTags`)
  // answer something to compare: Carol follows both projects (a member of
  // neither), Alice the Public one; tags on a Shared root, its restricted
  // child, the Second root, a Public folder and Bob's project folder.
  const [pubOne, bobOne] = projects;
  await store.transaction(async (tx) => {
    await tx.projects.follow(pubOne, carol.actor.id);
    await tx.projects.follow(bobOne, carol.actor.id);
    await tx.projects.follow(pubOne, alice.actor.id);
    for (const [folder, tags] of [
      [f.team, ["Fixture tag", "Team"]],
      [f.teamCarol, ["Fixture tag"]],
      [f.second, ["Second tag"]],
      [f.public, ["Fixture tag"]],
      [f.bobMine, ["Bob tag"]],
    ])
      assert.equal(await tx.tags.addFolderTags(folder.id, tags), tags.length);
  });

  // Products: a Public one (the administrator's) and a Personal one of
  // Bob's, made through the product route.
  const products = [];
  const publicProducts = (
    await ok(await main.get(erin, "/api/v1/public"))
  ).children.items.find((x) => x.slot === "public-products");
  for (const [who, parentFolderId, slug] of [
    [erin, publicProducts.id, "pub-prod"],
    [bob, f.bobMine.id, "bob-prod"],
  ])
    products.push(
      (
        await ok(
          await main.send(who, "POST", "/api/v1/products", {
            parentFolderId,
            name: `Product ${slug}`,
            slug,
            summary: `Product ${slug}`,
          }),
          201,
        )
      ).document.id,
    );

  // The Trash: one document, and a folder with its documents.
  const trashedDoc = docs.teamOpen.shared;
  const docRead = await main.get(alice, `/api/v1/documents/${trashedDoc.id}`);
  await ok(docRead);
  await ok(
    await main.send(
      alice,
      "DELETE",
      `/api/v1/documents/${trashedDoc.id}`,
      undefined,
      { "If-Match": docRead.headers.etag },
    ),
    204,
  );
  const folderRead = await main.get(alice, `/api/v1/folders/${f.doomed.id}`);
  await ok(folderRead);
  const folderDeleted = await main.send(
    alice,
    "DELETE",
    `/api/v1/folders/${f.doomed.id}`,
    undefined,
    { "If-Match": folderRead.headers.etag },
  );
  assert.ok(
    [200, 204].includes(folderDeleted.status),
    `${folderDeleted.status} ${folderDeleted.body}`,
  );

  // Revoked: Carol's grant removed again (an access change: the epoch moves).
  await store.transaction(
    (tx) =>
      tx.query("DELETE FROM folder_grants WHERE id=$1", [
        grantIds.carolRevoked,
      ]),
    { policyMutation: true },
  );
  // Suspended: Sam, owner of one folder and contributor to another.
  // (with its version, audit row and revoked sessions, as administration
  // writes it; this suite's sign-in stub still presents Sam, so every read
  // of Sam's is decided by the suspension the facts load).
  await store.transaction(
    async (tx) => {
      const version = (
        await tx.query(
          "UPDATE subjects SET suspended_at=clock_timestamp(),suspended_by=$2,suspension_reason='Left the team',admin_version=admin_version+1 WHERE id=$1 RETURNING admin_version",
          [sam.actor.id, erin.actor.id],
        )
      ).rows[0].admin_version;
      await tx.sessions.revokeAll({ subjectId: sam.actor.id });
      await tx.audit.append({
        ...audit(erin),
        action: "admin.user.suspend",
        resourceId: sam.actor.id,
        resourceVersion: String(version),
      });
    },
    { policyMutation: true },
  );
  await main.composed.publicCatchUpIdle();

  // The readers: every person, one who is signed in but not eligible, and
  // one of another tenant.
  const guest = await w.employee("Guest", [teamGroup], { eligible: false });
  const foreign = await w.employee("Foreign", [teamGroup], {
    tenantId: randomUUID(),
  });
  const ids = await store.read(async (tx) => ({
    folders: (
      await tx.query("SELECT id::text FROM folders ORDER BY id")
    ).rows.map((r) => r.id),
    documents: (
      await tx.query(
        "SELECT id::text,head_revision_id::text AS head,deleted_at IS NOT NULL AS deleted,folder_id::text AS folder FROM documents ORDER BY id",
      )
    ).rows,
    revisions: (
      await tx.query(
        "SELECT id::text,document_id::text AS document FROM revisions ORDER BY document_id,id",
      )
    ).rows,
    proposals: (
      await tx.query("SELECT id::text FROM proposals ORDER BY id")
    ).rows.map((r) => r.id),
  }));
  return {
    people,
    readers: [...Object.values(people), guest, foreign],
    folders: f,
    docs,
    part,
    pinned,
    revised,
    projects,
    products,
    grantIds,
    ids,
  };
}

// ---------------------------------------------------------------------------
// The reads.

/** The routes one reader reads (`pages`: follow every continuation). */
function routes(s) {
  const own = new Set(Object.values(s.folders).map((f) => f.id));
  const seededDocs = s.ids.documents.filter((d) => own.has(d.folder));
  const list = [
    ["/api/v1/personal?limit=2", true],
    ["/api/v1/shared?limit=2", true],
    ["/api/v1/public?limit=2", true],
    ["/api/v1/catalog-area?limit=2", true],
    ["/api/v1/design-area", false],
    ["/api/v1/personal", false],
    ["/api/v1/shared", false],
    ["/api/v1/shared/folders", false],
    ["/api/v1/shared/documents", false],
    ["/api/v1/products", false],
    ["/api/v1/public", false],
    ["/api/v1/folders?limit=7", true],
    ["/api/v1/documents?view=mine&limit=3", true],
    ["/api/v1/documents?view=shared-drafts&limit=3", true],
    ["/api/v1/projects?limit=1", true],
    ["/api/v1/projects?scope=mine", true],
    ["/api/v1/library?limit=4", true],
    ["/api/v1/proposals?view=mine", true],
    ["/api/v1/proposals?view=reviewable", true],
    ["/api/v1/deleted-documents", true],
    ["/api/v1/deleted-folders", true],
    ["/api/v1/search?query=Document&limit=5", true],
    // DG-337: tag terms alone read without the index, so their candidates
    // are narrowed by `readScope`.
    ["/api/v1/search?query=tag%3ATeam&limit=5", true],
    ["/api/v1/search?query=tag%3A%22Fixture%20tag%22&limit=1", true],
    [
      `/api/v1/stats/views?documentIds=${seededDocs
        .slice(0, 100)
        .map((d) => d.id)
        .join(",")}`,
      false,
    ],
    ["/api/catalog/all", false],
  ];
  for (const folderId of s.ids.folders) {
    list.push([`/api/v1/folders/${folderId}`, false]);
    if (!own.has(folderId)) continue;
    list.push([
      `/api/v1/documents?view=shared-drafts&folderId=${folderId}&limit=2`,
      true,
    ]);
    list.push([`/api/v1/documents?view=mine&folderId=${folderId}`, true]);
    list.push([`/api/v1/library?folderId=${folderId}`, true]);
  }
  const documents = [
    ...seededDocs,
    ...s.ids.documents.filter((d) => !own.has(d.folder)).slice(0, 8),
  ];
  for (const d of documents) {
    const path = `/api/v1/documents/${d.id}`;
    list.push([path, false]);
    list.push([`${path}/access`, false]);
    list.push([`${path}/lock`, false]);
    list.push([`${path}/revisions`, true]);
    list.push([`${path}/publications`, true]);
    list.push([`${path}/published`, false]);
    list.push([`/api/v1/deleted-documents/${d.id}`, false]);
    for (const r of s.ids.revisions.filter((r) => r.document === d.id))
      list.push([`${path}/revisions/${r.id}`, false]);
  }
  for (const id of s.projects) list.push([`/api/v1/projects/${id}`, false]);
  for (const id of s.products) list.push([`/api/v1/products/${id}`, false]);
  for (const id of s.ids.proposals)
    list.push([`/api/v1/proposals/${id}`, false]);
  return list;
}

/**
 * Every route for every reader on `a` and `b`, request by request (a's
 * then b's, so the two see the same database), every page followed on each
 * side with its own cursor. Returns the reads made and every difference.
 */
async function differences(
  a,
  b,
  readers,
  list,
  { stopAfter = Infinity, watch = null } = {},
) {
  // `watch`: a store whose policy epoch is checked after every read; each
  // read that moved it is reported (a comparison must read one epoch).
  const moves = [];
  let last = watch ? await epochNow(watch) : null;
  const found = [];
  let reads = 0;
  const statuses = new Map(),
    unusual = new Set();
  for (const reader of readers)
    for (const [path, pages] of list) {
      let pathA = path,
        pathB = path;
      for (let page = 1; page <= 100; page++) {
        const ra = await a.get(reader, pathA),
          rb = await b.get(reader, pathB);
        reads++;
        if (watch) {
          const now = await epochNow(watch);
          if (now !== last)
            moves.push(`${last}->${now} ${reader.name} ${path}`);
          last = now;
        }
        const status = `${ra.status}`;
        statuses.set(status, (statuses.get(status) ?? 0) + 1);
        if (ra.status === 409 || ra.status >= 500)
          unusual.add(`${ra.status} ${reader.name} ${path.split("?")[0]}`);
        const wa = answer(ra, pathA),
          wb = answer(rb, pathB);
        if (!isDeepStrictEqual(wa, wb)) {
          found.push({ reader: reader.name, path, page, set: wa, perItem: wb });
          if (found.length >= stopAfter)
            return { reads, found, statuses, unusual, moves };
          break;
        }
        const ca = pages && nextCursor(ra.json),
          cb = pages && nextCursor(rb.json);
        if (!ca || !cb) break;
        const join = path.includes("?") ? "&" : "?";
        pathA = `${path}${join}cursor=${encodeURIComponent(ca)}`;
        pathB = `${path}${join}cursor=${encodeURIComponent(cb)}`;
      }
    }
  return { reads, found, statuses, unusual, moves };
}

/** A short account of the first differences, for a failure message. */
const describe = (found) =>
  found
    .slice(0, 5)
    .map((d) => {
      const [at, x, y] = firstDifference(d.set, d.perItem);
      return `${d.reader} ${d.path} page ${d.page}, at ${at}\n  set:      ${JSON.stringify(x)?.slice(0, 600)}\n  per-item: ${JSON.stringify(y)?.slice(0, 600)}`;
    })
    .join("\n");

/** Where `a` and `b` first differ: `[path, a's value, b's value]`. */
function firstDifference(a, b, at = "$") {
  if (
    a &&
    b &&
    typeof a === "object" &&
    typeof b === "object" &&
    Array.isArray(a) === Array.isArray(b)
  ) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
    for (const k of keys)
      if (!isDeepStrictEqual(a[k], b[k]))
        return firstDifference(a[k], b[k], `${at}.${k}`);
  }
  return [at, a, b];
}

/** The tenant's policy epoch now. */
const epochNow = (store) => store.read(async (tx) => String(tx.policyEpoch));

/** The actions each resource is decided for in the facts comparison. */
const FOLDER_ACTIONS = [
  ["folder.read", { visibleParent: true }],
  ["folder.list", {}],
  ["folder.create", {}],
  ["folder.manage", {}],
  ["folder.delete", {}],
];
const DOCUMENT_ACTIONS = [
  ["document.read", {}],
  ["document.write", {}],
  ["document.delete", {}],
  ["document.owner.manage", {}],
  ["history.read", {}],
  ["copy.create", {}],
];
const DELETED_ACTIONS = [
  ["document.deleted.read", {}],
  ["document.restore", {}],
];

/**
 * One policy decision on `store`'s path: a facts load in its own read
 * transaction (`prefetch`: the tree entered first, as an area page or
 * listing does), the actor's administrator evidence bound where the facts
 * reach a curated area (as the read services bind it), and the policy's
 * whole answer, or the load's refusal.
 */
async function decision(store, loader, prefetch, evidence, input) {
  try {
    return await store.read(async (tx) => {
      if (prefetch)
        await tx.readModels
          .withMetadataBudget({
            maxBytes: String(FACTS_READ_BUDGET.metadataBytes),
            repeatable: true,
            shared: true,
          })
          .folders.prefetchTree({ tenantId, maxFolders: 5000 });
      const facts = await loader.load(tx, input);
      if (
        evidence &&
        facts.administrator === undefined &&
        touchesPublicArea(facts)
      )
        bindAdministratorEvidence(facts, { action: input.action, evidence });
      return evaluatePolicy({ ...input, facts });
    });
  } catch (error) {
    return { refused: error.code ?? error.message };
  }
}

// ---------------------------------------------------------------------------

test("DG-337 differential: the set path answers exactly as the per-item path, for every policy fixture", async (t) => {
  const w = await workspace(t);
  // The set path, with a role map cache that records every map it answers.
  const roleMaps = createRoleMapCache();
  const captured = [];
  const recording = {
    ...roleMaps,
    roleMap(snapshot, epoch, base) {
      const roles = roleMaps.roleMap(snapshot, epoch, base);
      if (roles)
        captured.push({ epoch: String(epoch), base, roles: new Map(roles) });
      return roles;
    },
  };
  // Each path's calls of the set entry points are counted (`countingStore`).
  const setCounts = new Map(),
    perItemCounts = new Map();
  const setPath = await w.launch(countingStore(w.store, setCounts), {
    createReadServices: (config) =>
      createManagedReadServices({ ...config, roleMaps: recording }),
  });
  const s = await seed(w, setPath);
  // Only the maps of the seeded tenant's final epoch are compared (an
  // earlier epoch's facts can no longer be loaded), and only the set
  // entry point calls of the compared reads are counted.
  captured.length = 0;
  setCounts.clear();
  // The per-item path: the same composition, with the same services, over
  // the per-item store. Its calls are counted below the stripping (the
  // per-item store over the counting one): any set entry point it still
  // reached would be counted.
  const perItem = await w.launch(
    perItemStore(countingStore(w.store, perItemCounts)),
  );
  // Start-up work of the second composition (its once-per-start catch-up)
  // settles before anything is compared; every comparison then reads one
  // policy epoch, checked again at the end of the route comparison.
  await perItem.composed.publicCatchUpIdle();
  const epoch = await epochNow(w.store);
  const list = routes(s);

  await t.test(
    "every route, page, cursor and item, for every reader",
    async () => {
      const { reads, found, statuses, unusual, moves } = await differences(
        setPath,
        perItem,
        s.readers,
        list,
        { watch: w.store },
      );
      t.diagnostic(
        `${s.readers.length} readers, ${list.length} routes each, ${reads} compared reads; statuses ${JSON.stringify(Object.fromEntries(statuses))}; 409 and 5xx answers (both paths alike): ${JSON.stringify([...unusual].sort().reverse().slice(0, 12))}`,
      );
      t.diagnostic(
        `set entry point calls: set path ${JSON.stringify(countsOf(setCounts))}; per-item path ${JSON.stringify(countsOf(perItemCounts))}`,
      );
      if (found.length)
        t.diagnostic(`${found.length} differences\n${describe(found)}`);
      assert.deepEqual(
        moves,
        [],
        "a read moved the policy epoch while the paths were compared",
      );
      assert.equal(await epochNow(w.store), epoch);
      assert.equal(
        found.length,
        0,
        `${found.length} differences\n${describe(found)}`,
      );
      // Both answers and refusals were compared, and the set path ran: the
      // tree was cached and role maps answered folder decisions.
      assert.ok(statuses.get("200") > 1000, JSON.stringify([...statuses]));
      assert.ok(statuses.get("404") > 100, JSON.stringify([...statuses]));
      assert.ok(statuses.get("401") > 100, JSON.stringify([...statuses]));
      assert.ok(roleMaps.size().trees >= 1, JSON.stringify(roleMaps.size()));
      assert.ok(captured.length > 0, "no role map answered");
      // No compared read answered from a server failure on either path.
      const failed = [...statuses.keys()].filter((k) => Number(k) >= 500);
      assert.deepEqual(
        failed,
        [],
        `5xx answers: ${JSON.stringify([...unusual].filter((u) => u.startsWith("5")))}`,
      );
      // The per-item composition made no call of any set entry point, nor
      // any call with a `prefetch` option or a narrowing input (since it
      // launched, start-up work included); the set composition called each
      // one the fixtures reach, read candidates with a `prefetch` option,
      // and narrowed document candidates by the caller's draft roles.
      assert.deepEqual(
        countsOf(perItemCounts),
        {},
        "the per-item path reached a set entry point",
      );
      for (const name of REACHED_SET_ENTRY_POINTS)
        assert.ok(
          setCounts.get(name) > 0,
          `the set path never called ${name}: ${JSON.stringify(countsOf(setCounts))}`,
        );
      assert.ok(
        [...setCounts.keys()].some((k) => k.endsWith(PREFETCH_OPTION)),
        `the set path never read with a prefetch option: ${JSON.stringify(countsOf(setCounts))}`,
      );
      assert.ok(
        setCounts.get(narrowedCall("documents.listCandidates", "draftScope")) >
          0,
        `the set path never narrowed document candidates: ${JSON.stringify(countsOf(setCounts))}`,
      );
      assert.ok(
        setCounts.get(narrowedCall("documents.listCandidates", "readScope")) >
          0,
        `the set path never narrowed search candidates without the index: ${JSON.stringify(countsOf(setCounts))}`,
      );
      assert.ok(
        [...setCounts.keys()].every(
          (k) =>
            k.endsWith(PREFETCH_OPTION) ||
            NARROWED_CALLS.includes(k) ||
            k === SEED_STATEMENT ||
            SET_ENTRY_POINT_NAMES.includes(k),
        ),
        JSON.stringify(countsOf(setCounts)),
      );
      // The follows and folder tags were compared as answered, not as
      // empty lists: both paths show them.
      const [pubOne, bobOne] = s.projects;
      const { erin, bob, alice } = s.people;
      for (const via of [setPath, perItem]) {
        const team = await ok(
          await via.get(alice, `/api/v1/folders/${s.folders.team.id}`),
        );
        assert.ok(
          JSON.stringify(team).includes('"tags":["Fixture tag","Team"]'),
          JSON.stringify(team).slice(0, 600),
        );
        for (const [who, id, least] of [
          [erin, pubOne, 2],
          [bob, bobOne, 2],
        ]) {
          const cards = [];
          for (const path of [
            "/api/v1/projects",
            "/api/v1/projects?scope=mine",
          ])
            for (let at = path, page = 0; at && page < 50; page++) {
              const json = await ok(await via.get(who, at));
              cards.push(...(json.items ?? []));
              const next = nextCursor(json);
              at = next
                ? `${path}${path.includes("?") ? "&" : "?"}cursor=${encodeURIComponent(next)}`
                : null;
            }
          const card = cards.find((c) => c.documentId === id);
          assert.ok(
            card && card.followerCount >= least,
            `${who.name}: ${JSON.stringify(card ?? cards.map((c) => c.documentId))}`,
          );
        }
      }
    },
  );

  await t.test(
    "every role-map folder decision equals that folder's own load",
    async () => {
      const loader = createFactsLoader(normalizeFactsConfig({ tenantId })),
        itemCounts = new Map(),
        perItemReads = perItemStore(countingStore(w.store, itemCounts));
      const seen = new Set();
      let decisions = 0;
      const found = [];
      for (const { epoch, base, roles } of captured) {
        const key = JSON.stringify([epoch, base.actor, base.administrator]);
        if (seen.has(key)) continue;
        seen.add(key);
        for (const [folderId, decided] of roles) {
          decisions++;
          const own = await perItemReads.read(async (tx) => {
            try {
              const facts = await loader.load(tx, {
                actor: base.actor,
                now: base.now,
                action: "folder.read",
                resource: { kind: "folder", id: folderId },
                operation: { visibleParent: true },
              });
              if (facts.policyVersion !== epoch)
                return { stale: facts.policyVersion };
              if (base.administrator && touchesPublicArea(facts))
                bindAdministratorEvidence(facts, {
                  action: "folder.read",
                  evidence: base.administrator,
                });
              return effectiveFolderAccess({
                actor: base.actor,
                folderId,
                facts,
                now: base.now,
              });
            } catch (error) {
              return { error: error.code ?? error.message };
            }
          });
          if (!isDeepStrictEqual({ ...decided }, { ...own }))
            found.push({
              actor: base.actor.displayName,
              folderId,
              decided,
              own,
            });
        }
      }
      t.diagnostic(`${seen.size} role maps, ${decisions} folder decisions`);
      assert.ok(decisions >= 100, `${decisions} decisions`);
      assert.deepEqual(found, []);
      assert.deepEqual(countsOf(itemCounts), {});
    },
  );

  await t.test(
    "every policy decision of every reader on every seeded folder and document",
    async () => {
      const settings = normalizeFactsConfig({ tenantId });
      const setLoader = createFactsLoader({
          ...settings,
          sharedReads: true,
          treeCache: createRoleMapCache(),
        }),
        itemLoader = createFactsLoader({
          ...settings,
          sharedReads: true,
        }),
        itemCounts = new Map(),
        itemStore = perItemStore(countingStore(w.store, itemCounts));
      const own = new Set(Object.values(s.folders).map((f) => f.id));
      const resources = [
        ...[...own].flatMap((id) =>
          FOLDER_ACTIONS.map(([action, operation]) => [
            { kind: "folder", id },
            action,
            operation,
          ]),
        ),
        ...s.ids.documents
          .filter((d) => own.has(d.folder))
          .flatMap((d) =>
            (d.deleted ? DELETED_ACTIONS : DOCUMENT_ACTIONS).map(
              ([action, operation]) => [
                { kind: "document", id: d.id },
                action,
                operation,
              ],
            ),
          ),
      ];
      const administrators = createAdministratorAuthority({
        tenantId,
        groupEvidence: w.administratorEvidence,
      });
      const now = Date.now();
      let decisions = 0;
      const allowed = { true: 0, false: 0, refused: 0 };
      const found = [];
      for (const reader of s.readers) {
        const evidence = await w.store.read((tx) =>
          administrators.evidence(tx, { actor: reader.actor, now }),
        );
        for (const [resource, action, operation] of resources) {
          const input = {
            actor: reader.actor,
            now,
            action,
            resource,
            operation,
          };
          const expected = await decision(
            itemStore,
            itemLoader,
            false,
            evidence,
            input,
          );
          for (const prefetch of [false, true]) {
            const actual = await decision(
              w.store,
              setLoader,
              prefetch,
              evidence,
              input,
            );
            decisions++;
            if (!isDeepStrictEqual(actual, expected))
              found.push({
                reader: reader.name,
                action,
                resource,
                prefetch,
                actual,
                expected,
              });
          }
          if (expected.refused) allowed.refused++;
          else allowed[String(expected.allowed)]++;
        }
      }
      t.diagnostic(
        `${decisions} decisions compared; per-item answers ${JSON.stringify(allowed)}`,
      );
      assert.ok(
        allowed.true > 100 && allowed.false > 100,
        JSON.stringify(allowed),
      );
      assert.deepEqual(found.slice(0, 5), []);
      assert.deepEqual(countsOf(itemCounts), {});

      // The seeded divergence of this comparison: Carol's grant on the
      // Second root dropped from the set statements of a fresh set loader
      // (a tree cache of its own, so no tree the honest loads cached
      // answers). The same comparison reports her decisions there.
      const faultyLoader = createFactsLoader({
          ...settings,
          sharedReads: true,
          treeCache: createRoleMapCache(),
        }),
        faultyStore = droppedGrantStore(w.store, s.grantIds.carolSecond);
      const carol = s.people.carol;
      const carolEvidence = await w.store.read((tx) =>
        administrators.evidence(tx, { actor: carol.actor, now }),
      );
      const secondDocs = new Set(
        s.ids.documents
          .filter((d) => d.folder === s.folders.second.id)
          .map((d) => d.id),
      );
      const caught = [];
      let faultyDecisions = 0;
      for (const [resource, action, operation] of resources) {
        if (
          resource.kind === "folder"
            ? resource.id !== s.folders.second.id
            : !secondDocs.has(resource.id)
        )
          continue;
        const input = { actor: carol.actor, now, action, resource, operation };
        const expected = await decision(
          itemStore,
          itemLoader,
          false,
          carolEvidence,
          input,
        );
        for (const prefetch of [false, true]) {
          faultyDecisions++;
          const actual = await decision(
            faultyStore,
            faultyLoader,
            prefetch,
            carolEvidence,
            input,
          );
          if (!isDeepStrictEqual(actual, expected))
            caught.push({ action, resource, prefetch, actual, expected });
        }
      }
      t.diagnostic(
        `seeded divergence: ${caught.length} of ${faultyDecisions} decisions of Carol on "Second" differ with her grant dropped from the set statements`,
      );
      assert.ok(faultyDecisions > 0, "no decision on the Second root");
      assert.ok(caught.length > 0, "the dropped grant went unnoticed");
      assert.ok(
        caught.some(
          (d) => d.expected.allowed === true && d.actual.allowed !== true,
        ),
        JSON.stringify(caught.slice(0, 3)),
      );
    },
  );

  await t.test(
    "seeded divergence: one grant dropped from the set statements is caught",
    async () => {
      const faulty = await w.launch(
        droppedGrantStore(w.store, s.grantIds.carolSecond),
      );
      const carol = s.people.carol;
      const { found } = await differences(faulty, perItem, [carol], list);
      t.diagnostic(
        `${found.length} differences for Carol with her grant on "Second" dropped from the set statements: ${found.map((d) => d.path).join(", ")}\n${describe(found)}`,
      );
      assert.ok(found.length > 0, "the dropped grant went unnoticed");
      // The fault is where it was seeded: Carol's view of the Second root.
      assert.ok(
        found.some(
          (d) =>
            d.path.startsWith("/api/v1/shared") ||
            d.path.includes(s.folders.second.id),
        ),
        describe(found),
      );
    },
  );

  await t.test(
    "seeded divergence: one grant on an inherited child dropped from the set statements is caught",
    async () => {
      // Carol reads "Broadened" (inherited below the restricted Team root)
      // by her own grant: every walk that reaches it enters its grants
      // from a set statement (the tree, the role map's tree and the folder
      // seed of an ancestry walk).
      const faulty = await w.launch(
        droppedGrantStore(w.store, s.grantIds.carolBroad),
      );
      const carol = s.people.carol;
      const broad = s.folders.teamBroad.id;
      const broadDocs = s.ids.documents
        .filter((d) => d.folder === broad)
        .map((d) => d.id);
      const { found } = await differences(faulty, perItem, [carol], list);
      t.diagnostic(
        `${found.length} differences for Carol with her grant on "Broadened" dropped from the set statements: ${found.map((d) => d.path.slice(0, 120)).join(", ")}\n${describe(found)}`,
      );
      assert.ok(found.length > 0, "the dropped grant went unnoticed");
      // The fault is where it was seeded: the inherited child itself, or a
      // document in it.
      assert.ok(
        found.some(
          (d) =>
            d.path.startsWith(`/api/v1/folders/${broad}`) ||
            broadDocs.some((id) =>
              d.path.startsWith(`/api/v1/documents/${id}`),
            ),
        ),
        describe(found),
      );
    },
  );

  await t.test(
    "seeded divergence: one folder tag dropped from the set read of folder tags is caught",
    async () => {
      const faulty = await w.launch(droppedTagStore(w.store, "Team"));
      const alice = s.people.alice;
      const team = s.folders.team.id;
      const folderRoutes = list.filter(
        ([path]) => path.includes(team) || path.startsWith("/api/v1/shared"),
      );
      const { found } = await differences(
        faulty,
        perItem,
        [alice],
        folderRoutes,
      );
      t.diagnostic(
        `${found.length} differences for Alice with "Team" dropped from the set read of folder tags: ${found.map((d) => d.path).join(", ")}\n${describe(found)}`,
      );
      assert.ok(found.length > 0, "the dropped tag went unnoticed");
      assert.ok(
        found.some((d) => d.path === `/api/v1/folders/${team}`),
        describe(found),
      );
    },
  );

  await t.test(
    "seeded divergence: one follower dropped from the set read of followers is caught",
    async () => {
      const faulty = await w.launch(
        droppedFollowerStore(w.store, s.people.carol.actor.id),
      );
      const { erin, bob, carol } = s.people;
      const projectRoutes = list.filter(([path]) =>
        path.startsWith("/api/v1/projects"),
      );
      const { found } = await differences(
        faulty,
        perItem,
        [erin, bob, carol],
        projectRoutes,
      );
      t.diagnostic(
        `${found.length} differences with Carol dropped from the set read of followers: ${found.map((d) => `${d.reader} ${d.path}`).join(", ")}\n${describe(found)}`,
      );
      assert.ok(found.length > 0, "the dropped follower went unnoticed");
      // The fault is where it was seeded: the project list's cards.
      assert.ok(
        found.some((d) => d.path.startsWith("/api/v1/projects?")),
        describe(found),
      );
    },
  );
});
