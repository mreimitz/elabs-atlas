import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { FACTS_READ_BUDGET } from "../../server/managed/facts.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  identityHarness,
  configInput,
  tenantId,
} from "../tests/helpers/identity-harness.mjs";
import { NARROWING, hidingStore } from "./per-item-store.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const cursorKeys = `it:${Buffer.alloc(32, 3).toString("base64url")}`;

function compose(store, { keys = cursorKeys } = {}) {
  const h = identityHarness({ store });
  return composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys: keys },
    seams: {
      store,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory: h.directory,
    },
  });
}

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-read-db-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies,
    logger: () => {},
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return server.address().port;
}

function call(port, path, token) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method: "GET",
        headers: token ? { Cookie: `__Host-atlas_session=${token}` } : {},
        agent: false,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const body = Buffer.concat(chunks).toString();
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body,
            json: body ? JSON.parse(body) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function assertError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
}

test("mounted read routes serve only policy-authorized PostgreSQL data", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_routes_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });

  const now = Date.now();
  const actors = new Map();
  async function employee(displayName) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
        csrfHash: "c".repeat(64),
        absoluteExpiresAt: new Date(now + 3600000),
        idleExpiresAt: new Date(now + 3600000),
      }),
    );
    const actor = {
      ...subject,
      eligible: true,
      complete: true,
      groupIds: [],
      verifiedAt: now - 1,
      expiresAt: now + 600000,
      writableUntil: now + 600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    const token = randomUUID().replaceAll("-", "").padEnd(43, "x");
    actors.set(token, actor);
    return { actor, token };
  }
  const owner = await employee("Owner"),
    author = await employee("Author"),
    reader = await employee("Reader"),
    stranger = await employee("Stranger");
  const audit = (who = owner) => ({
    actorId: who.actor.id,
    action: "routes.fixture",
    requestId: randomUUID(),
  });
  async function folder(folderName, grants, parentId) {
    return store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          audit: audit(),
          name: folderName,
          ownerIds: [owner.actor.id],
          accessMode: "restricted",
          ...(parentId ? { parentId } : {}),
        });
        for (const [who, role] of grants)
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: who.actor.objectId,
            role,
          });
        return f;
      },
      { policyMutation: true },
    );
  }
  const shared = await folder("Shared", [
    [owner, "folder-owner"],
    [author, "contributor"],
    [reader, "reader"],
  ]);
  const hidden = await folder("Hidden", [[owner, "folder-owner"]]);
  const yamlAt = (n) => `# rev ${n}\r\ndiagram: "1"\nnodes: []  \n`;
  const revision = (n, who = author) => ({
    actorId: who.actor.id,
    sourceBytes: Buffer.from(yamlAt(n)),
    valid: true,
    schemaVersion: "1",
    rendererVersion: "fixture",
  });
  const draft = await store.transaction((tx) =>
    tx.documents.create({
      folderId: shared.id,
      ownerId: owner.actor.id,
      title: "Shared draft",
      kind: "diagram",
      visibility: "shared",
      revision: revision(1),
      audit: audit(author),
    }),
  );
  let head = draft;
  for (const n of [2, 3])
    head = await store.transaction((tx) =>
      tx.documents.append({
        documentId: draft.id,
        expectedHeadRevisionId: head.headRevisionId,
        expectedVersion: head.version,
        revision: revision(n),
        audit: audit(author),
      }),
    );
  const mine = await store.transaction((tx) =>
    tx.documents.create({
      folderId: shared.id,
      ownerId: author.actor.id,
      title: "Private draft",
      kind: "diagram",
      visibility: "private",
      revision: revision(9),
      audit: audit(author),
    }),
  );

  const composed = compose(store);
  t.after(() => composed.close());
  assert.equal(composed.status.cursors, "configured");
  assert.equal(await composed.dependencies.policy.health(), true);
  const port = await serve(t, {
    ...composed.dependencies,
    // The identity recheck itself is covered by managed-auth-routes; this
    // suite maps cookies to stored sessions so every read service still
    // rechecks the real session row and evaluates real policy.
    identity: {
      authenticate: async ({ sessionToken }) => {
        const actor = actors.get(sessionToken);
        if (!actor)
          throw Object.assign(new Error(), {
            name: "IdentityError",
            code: "authentication-required",
          });
        return actor;
      },
    },
  });
  const get = (path, who) => call(port, path, who?.token);

  await t.test(
    "folders: visible items only, bound cursors, folder ETag",
    async () => {
      const all = await get("/api/v1/folders", author);
      assert.equal(all.status, 200, all.body);
      validateManagedModel("FolderPage", all.json);
      assert.deepEqual(
        all.json.items.map((f) => f.id),
        [shared.id],
      );
      const ownerPages = [];
      let next = "/api/v1/folders?limit=1";
      while (next) {
        const page = await get(next, owner);
        assert.equal(page.status, 200, page.body);
        ownerPages.push(...page.json.items.map((f) => f.id));
        next = page.json.nextCursor
          ? `/api/v1/folders?limit=1&cursor=${page.json.nextCursor}`
          : null;
      }
      assert.deepEqual(ownerPages.sort(), [shared.id, hidden.id].sort());
      const one = await get(`/api/v1/folders/${shared.id}`, reader);
      assert.equal(one.status, 200, one.body);
      validateManagedModel("Folder", one.json);
      assert.equal(
        one.headers.etag,
        aggregateEtag({
          tenantId,
          kind: "folder",
          id: shared.id,
          version: String(shared.version),
        }),
      );
      assert.equal(one.headers["cache-control"], "no-store");
      // List and single read share one projection: the folder aggregate
      // version, never the global policy epoch.
      const single = await get(`/api/v1/folders/${shared.id}`, author);
      // DG-611-c: a folder list item also carries its nearest design system, which the contract
      // keeps off the single read (Folder.design: "absent on other responses").
      const { design, ...listed } = all.json.items[0];
      assert.equal(design, null);
      assert.equal(Object.hasOwn(single.json, "design"), false);
      assert.deepEqual(listed, single.json);
      assert.equal(single.json.policyRevision, String(shared.version));
    },
  );

  await t.test(
    "lists never reveal counts of hidden folders or documents",
    async () => {
      const hiddenFolders = [];
      for (let n = 0; n < 12; n++)
        hiddenFolders.push(
          await folder(`Hidden ${n}`, [[owner, "folder-owner"]]),
        );
      for (let n = 0; n < 6; n++)
        await store.transaction((tx) =>
          tx.documents.create({
            folderId: hiddenFolders[n].id,
            ownerId: owner.actor.id,
            title: `Hidden shared ${n}`,
            kind: "diagram",
            visibility: "shared",
            revision: revision(20 + n, owner),
            audit: audit(),
          }),
        );
      // Step with limit=1: exactly one page per authorized item, and the
      // last one ends the listing whatever hidden candidates follow it.
      const step = async (first, who) => {
        const pages = [];
        let next = first;
        while (next) {
          const page = await get(next, who);
          assert.equal(page.status, 200, page.body);
          pages.push(page.json.items.map((item) => item.id));
          next = page.json.nextCursor
            ? `${first}&cursor=${page.json.nextCursor}`
            : null;
        }
        return pages;
      };
      assert.deepEqual(await step("/api/v1/folders?limit=1", author), [
        [shared.id],
      ]);
      assert.deepEqual(await step("/api/v1/folders?limit=1", stranger), [[]]);
      assert.deepEqual(
        await step(
          `/api/v1/documents?view=shared-drafts&folderId=${shared.id}&limit=1`,
          author,
        ),
        [[draft.id]],
      );
      assert.deepEqual(
        await step("/api/v1/documents?view=shared-drafts&limit=1", author),
        [[draft.id]],
      );
      assert.deepEqual(
        await step("/api/v1/documents?view=shared-drafts&limit=1", reader),
        [[]],
      );
      assert.deepEqual(
        await step("/api/v1/documents?view=mine&limit=1", author),
        [[mine.id]],
      );
      // A restricted folder filter and a non-existent folder are the same 404,
      // decided before any document candidate is read.
      const restricted = await get(
        `/api/v1/documents?view=shared-drafts&folderId=${hiddenFolders[0].id}&limit=1`,
        author,
      );
      const missing = await get(
        `/api/v1/documents?view=shared-drafts&folderId=${randomUUID()}&limit=1`,
        author,
      );
      assertError(restricted, 404, "not-found");
      assertError(missing, 404, "not-found");
      assert.equal(restricted.json.error, missing.json.error);
      assert.deepEqual(
        Object.keys(restricted.headers).sort(),
        Object.keys(missing.headers).sort(),
      );

      // Budget residual: with a tiny per-page candidate budget a page may stop
      // with no items and a continuation, but only because of the budget.
      // DG-245 leaves hidden folders out of the candidates; a tenant past
      // ROLE_MAP_FOLDERS still examines them, so that scan is measured here
      // (without the folder tree read, `folders.prefetchTree`, null past
      // that limit, and the narrowing inputs, NARROWING, nothing narrows).
      const small = createManagedReadServices({
        store: hidingStore(store, ["folders.prefetchTree", NARROWING]),
        tenantId,
        readBudget: { ...FACTS_READ_BUDGET, candidates: 1 },
      });
      let position = null,
        budgetStops = 0;
      const found = [];
      do {
        const page = await small.scan({
          actor: author.actor,
          collection: "folders",
          filters: {},
          position,
          limit: 1,
        });
        if (page.items.length === 0 && !page.exhausted) budgetStops++;
        found.push(...page.items.map((item) => item.id));
        position = page.nextPosition;
      } while (position !== null);
      assert.deepEqual(found, [shared.id]);
      // 14 folders, one visible, at most 4 examined per page: at least one
      // page between the visible item and the end is a budget stop.
      assert.ok(budgetStops >= 1);
    },
  );

  await t.test(
    "unreadable and unknown resources are the same 404",
    async () => {
      const unknown = randomUUID();
      for (const [path, who] of [
        [`/api/v1/folders/${hidden.id}`, author],
        [`/api/v1/folders/${unknown}`, author],
        [`/api/v1/documents/${draft.id}`, stranger],
        [`/api/v1/documents/${draft.id}`, reader],
        [`/api/v1/documents/${mine.id}`, owner],
        [`/api/v1/documents/${unknown}`, author],
        [`/api/v1/documents/${draft.id}/revisions`, stranger],
        [`/api/v1/documents/${unknown}/revisions`, author],
        [
          `/api/v1/documents/${draft.id}/revisions/${draft.headRevisionId}`,
          stranger,
        ],
        // A real revision under the wrong document never resolves.
        [
          `/api/v1/documents/${mine.id}/revisions/${draft.headRevisionId}`,
          author,
        ],
      ]) {
        const response = await get(path, who);
        assertError(response, 404, "not-found");
        assert.equal(response.json.error, "Resource was not found.");
      }
      const empty = await get("/api/v1/folders", stranger);
      assert.deepEqual(empty.json, { items: [], nextCursor: null });
      assertError(await get("/api/v1/folders"), 401, "authentication-required");
    },
  );

  await t.test(
    "documents: mine and shared drafts follow authoring policy",
    async () => {
      const drafts = await get("/api/v1/documents?view=shared-drafts", author);
      assert.equal(drafts.status, 200, drafts.body);
      validateManagedModel("DocumentPage", drafts.json);
      assert.deepEqual(
        drafts.json.items.map((d) => d.id),
        [draft.id],
      );
      const own = await get(
        `/api/v1/documents?view=mine&folderId=${shared.id}`,
        author,
      );
      assert.deepEqual(
        own.json.items.map((d) => d.id),
        [mine.id],
      );
      for (const who of [reader, stranger, owner]) {
        const list = await get("/api/v1/documents?view=mine", who);
        assert.deepEqual(list.json.items, [], who.actor.displayName);
      }
      const readerDrafts = await get(
        "/api/v1/documents?view=shared-drafts",
        reader,
      );
      assert.deepEqual(readerDrafts.json.items, []);
      const doc = await get(`/api/v1/documents/${draft.id}`, author);
      assert.equal(doc.status, 200, doc.body);
      validateManagedModel("Document", doc.json);
      assert.equal(doc.json.headRevisionId, head.headRevisionId);
      assert.equal(
        doc.headers.etag,
        aggregateEtag({
          tenantId,
          kind: "document",
          id: draft.id,
          version: String(head.version),
        }),
      );
    },
  );

  await t.test(
    "history pages newest first and returns exact YAML",
    async () => {
      const first = await get(
        `/api/v1/documents/${draft.id}/revisions?limit=2`,
        author,
      );
      assert.equal(first.status, 200, first.body);
      validateManagedModel("RevisionPage", first.json);
      assert.equal(first.json.items.length, 2);
      assert.ok(first.json.nextCursor);
      const rest = await get(
        `/api/v1/documents/${draft.id}/revisions?cursor=${first.json.nextCursor}`,
        author,
      );
      assert.equal(rest.status, 200, rest.body);
      assert.equal(rest.json.nextCursor, null);
      const yamls = [...first.json.items, ...rest.json.items].map(
        (r) => r.yaml,
      );
      assert.deepEqual(yamls, [yamlAt(3), yamlAt(2), yamlAt(1)]);
      const exact = await get(
        `/api/v1/documents/${draft.id}/revisions/${draft.headRevisionId}`,
        author,
      );
      assert.equal(exact.status, 200, exact.body);
      validateManagedModel("Revision", exact.json);
      assert.equal(exact.json.yaml, yamlAt(1));
      // A cursor is bound to its actor and document.
      assertError(
        await get(
          `/api/v1/documents/${draft.id}/revisions?cursor=${first.json.nextCursor}`,
          owner,
        ),
        400,
        "invalid-cursor",
      );
      assertError(
        await get(
          `/api/v1/documents/${mine.id}/revisions?cursor=${first.json.nextCursor}`,
          author,
        ),
        400,
        "invalid-cursor",
      );
    },
  );

  await t.test(
    "a policy change invalidates cursors; revocation takes effect on the next read",
    async () => {
      const first = await get("/api/v1/folders?limit=1", owner);
      assert.ok(first.json.nextCursor);
      await store.transaction(
        (tx) =>
          tx.grants.add({
            folderId: hidden.id,
            tenantId,
            principalType: "user",
            objectId: reader.actor.objectId,
            role: "reader",
          }),
        { policyMutation: true },
      );
      assertError(
        await get(
          `/api/v1/folders?limit=1&cursor=${first.json.nextCursor}`,
          owner,
        ),
        400,
        "invalid-cursor",
      );
      const readerFolders = await get("/api/v1/folders", reader);
      assert.equal(readerFolders.json.items.length, 2);

      await db.query(
        "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
        [shared.id, author.actor.objectId],
      );
      await db.query("UPDATE policy_state SET epoch=epoch+1");
      assertError(
        await get(`/api/v1/documents/${draft.id}`, author),
        404,
        "not-found",
      );
      assertError(
        await get(`/api/v1/folders/${shared.id}`, author),
        404,
        "not-found",
      );

      await db.query("UPDATE sessions SET revoked_at=now() WHERE id=$1", [
        reader.actor.sessionId,
      ]);
      assertError(
        await get(`/api/v1/folders/${shared.id}`, reader),
        401,
        "authentication-required",
      );
    },
  );

  await t.test(
    "without a cursor keyring readiness fails and reads are 503",
    async (t2) => {
      const keyless = compose(store, { keys: null });
      t2.after(() => keyless.close());
      assert.equal(keyless.status.cursors, "unconfigured");
      assert.equal(keyless.dependencies.reads, undefined);
      assert.equal(await keyless.dependencies.policy.health(), false);
      const invalid = compose(store, { keys: "bad" });
      t2.after(() => invalid.close());
      assert.equal(invalid.status.cursors, "invalid");
      const keylessPort = await serve(t2, {
        ...keyless.dependencies,
        identity: { authenticate: async () => owner.actor },
      });
      assertError(
        await call(keylessPort, "/api/v1/folders", owner.token),
        503,
        "service-unavailable",
      );
    },
  );
});
