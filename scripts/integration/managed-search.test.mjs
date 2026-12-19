/**
 * DG-111 step 6: hosted full-text search (GET /api/v1/search) on PostgreSQL
 * through the real composition and route table. Proves that no result ever
 * reveals a document the caller cannot read: an unreadable document, another
 * person's private draft, a restricted subfolder's document, anything for a
 * revoked or ineligible caller, and no snippet of text the caller cannot read
 * (an author's unpublished head for a reader). Also proves node id,
 * reference and icon hits, cursors bound to the query, the read-only grace,
 * and that a hidden document's content never changes how pages stop.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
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
import { FACTS_READ_BUDGET } from "../../server/managed/facts.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const ORIGIN = configInput.origin;
const cursorKeys = `it:${Buffer.alloc(32, 7).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-search-db-"));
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

function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString();
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: text,
            json: text ? JSON.parse(text) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

/** A v1 diagram whose searchable fields are the given words. */
const diagramYaml = ({ title, nodeId, description, extra = "" }) =>
  [
    'diagram: "1"',
    `title: ${title}`,
    `description: ${description}`,
    "nodes:",
    `  - id: ${nodeId}`,
    "    ref: catalog/aws/databases/rds",
    "    title: Orders database",
    "  - id: monitor",
    "    icon: lucide/activity",
    "    title: Monitor",
    extra,
    "edges: []",
    "",
  ]
    .filter((line) => line !== "")
    .join("\n") + "\n";

test("hosted full-text search on PostgreSQL never reveals what the caller cannot read", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_search_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const engineDir = await mkdtemp(
    join(tmpdir(), "atlas-managed-search-engine-"),
  );
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(engineDir, { recursive: true, force: true });
  });
  await buildManagedEngine({ outDir: engineDir });
  const engine = await import(
    pathToFileURL(join(engineDir, "content-engine.mjs")).href
  );

  const now = Date.now();
  const actors = new Map();
  const evidence = new Map();
  async function employee(displayName) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const token = opaque();
    const csrf = opaque();
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: sha(token),
        csrfHash: sha(csrf),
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
    actors.set(token, actor);
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return { actor, token, csrf };
  }
  const owner = await employee("Owner"),
    author = await employee("Author"),
    reader = await employee("Reader"),
    stranger = await employee("Stranger");
  const audit = () => ({
    actorId: owner.actor.id,
    action: "search.fixture",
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
  const restricted = await folder(
    "Restricted",
    [[owner, "folder-owner"]],
    shared.id,
  );
  const hidden = await folder("Hidden", [[owner, "folder-owner"]]);

  const compatibility = {
    contentCompatibility: createContentCompatibility({
      loadEngine: () => engine,
    }),
    catalogCompatibility: createCatalogCompatibility({
      loadEngine: () => engine,
    }),
  };
  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      return evidence.get(objectId);
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const compose = (readBudget, readExtra = {}, seamStore = store) => {
    const composed = composeManagedServices({
      services: { store: null, identity: configInput, cursorKeys },
      seams: {
        store: seamStore,
        loadEngine: () => engine,
        oidcConfigurationFactory: async () => {
          throw new Error("no provider in this suite");
        },
        directory,
        createContentServices: (config) =>
          createContentServices({ ...config, ...compatibility }),
        createReviewServices: (config) =>
          createReviewServices({ ...config, ...compatibility }),
        ...(readBudget || Object.keys(readExtra).length
          ? {
              createReadServices: (config) =>
                createManagedReadServices({
                  ...config,
                  ...(readBudget ? { readBudget } : {}),
                  ...readExtra,
                }),
            }
          : {}),
      },
    });
    t.after(() => composed.close());
    return {
      ...composed.dependencies,
      identity: {
        ...composed.dependencies.identity,
        authenticateUnsafe(input) {
          return unsafeThenAuthenticate(this, input);
        },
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
    };
  };
  const serviceConfig = { store, tenantId, clock: Date.now };
  const content = createContentServices({ ...serviceConfig, ...compatibility });
  const port = await serve(t, compose());
  const tinyPort = await serve(
    t,
    compose({ ...FACTS_READ_BUDGET, candidates: 1 }),
  );
  // Security review: one document's text per page (any second match defers).
  const oneMatchPort = await serve(t, compose(null, { searchMatchBudget: 1 }));
  // Security review: a raw-byte read budget that holds one ~150 KB revision
  // but not two, nor one ~400 KB revision.
  const NEAR_RAW_BYTES = 250000;
  const nearPort = await serve(
    t,
    compose({ ...FACTS_READ_BUDGET, rawBytes: NEAR_RAW_BYTES }),
  );

  const post = (who, path, body, extra = {}) => {
    const text = JSON.stringify(body);
    return call(port, path, {
      method: "POST",
      headers: {
        Cookie: `__Host-atlas_session=${who.token}`,
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
        ...extra,
      },
      body: text,
    });
  };
  const get = (who, path, at = port) =>
    call(at, path, {
      headers: { Cookie: `__Host-atlas_session=${who.token}` },
    });
  const record = (id) =>
    store.read((tx) =>
      tx.readModels.documents.getProjectionRecord({ tenantId, id }),
    );
  const create = async (who, folderId, title, yaml) =>
    (
      await content.create({
        actor: who.actor,
        input: {
          folderId,
          title,
          kind: "diagram",
          yaml,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  const save = async (who, id, yaml) => {
    const d = await record(id);
    await content.save({
      actor: who.actor,
      documentId: id,
      input: {
        expectedRevisionId: d.headRevisionId,
        yaml,
        schemaVersion: "1",
        summary: "Edit",
      },
      ifMatch: aggregateEtag({
        tenantId,
        kind: "document",
        id,
        version: String(d.version),
      }),
      requestId: randomUUID(),
    });
    return record(id);
  };
  const publish = async (d) => {
    const submitted = await post(owner, "/api/v1/proposals", {
      targetDocumentId: d.id,
      submittedDocumentId: d.id,
      submittedRevisionId: d.headRevisionId,
      expectedPublicationId: null,
      summary: "Publish",
    });
    assert.equal(submitted.status, 201, submitted.body);
    const p = submitted.json;
    const read = await get(owner, `/api/v1/proposals/${p.id}`);
    const approved = await post(
      owner,
      `/api/v1/proposals/${p.id}/approve`,
      {
        expectedPublicationId: p.expectedPublicationId,
        submittedRevisionId: p.submittedRevisionId,
        comment: "Approved",
      },
      { "If-Match": read.headers.etag, "Idempotency-Key": randomUUID() },
    );
    assert.equal(approved.status, 201, approved.body);
    return approved.json;
  };
  /** Every page of a search (default limit), schema-checked. */
  const search = async (who, text, at = port) => {
    const items = [];
    const pages = [];
    const pageIds = [];
    const pageMs = [];
    let cursor = null;
    do {
      const started = performance.now();
      const response = await get(
        who,
        `/api/v1/search?query=${encodeURIComponent(text)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}${at === tinyPort ? "&limit=1" : ""}`,
        at,
      );
      pageMs.push(performance.now() - started);
      assert.equal(response.status, 200, response.body);
      validateManagedModel("SearchPage", response.json);
      assert.equal(response.headers["cache-control"], "no-store");
      items.push(...response.json.items);
      pageIds.push(response.json.items.map((hit) => hit.id));
      pages.push([
        response.json.items.length,
        response.json.nextCursor !== null,
      ]);
      cursor = response.json.nextCursor;
    } while (cursor && pages.length < 200);
    assert.equal(cursor, null, "the search ends");
    return { items, pages, pageIds, pageMs, body: JSON.stringify(items) };
  };
  const found = async (who, text, at) =>
    (await search(who, text, at)).items.map((hit) => hit.id).sort();

  // The published diagram: its publication carries pubnodealpha (a node id),
  // a catalog reference and an icon; its later head adds author-only text.
  const target = await create(
    owner,
    shared.id,
    "Search target",
    diagramYaml({
      title: "Search target",
      nodeId: "pubnodealpha",
      description: "Published description pubdescword",
    }),
  );
  await publish(target);
  await save(
    owner,
    target.id,
    diagramYaml({
      title: "Search target",
      nodeId: "pubnodealpha",
      description: "Published description pubdescword",
      extra:
        "  - id: headonlybeta\n    title: Draft box\n    description: headsecretgamma",
    }),
  );
  const inRestricted = await create(
    owner,
    restricted.id,
    "Restricted plan",
    diagramYaml({
      title: "Restricted plan",
      nodeId: "restrictedword",
      description: "Only owners",
    }),
  );
  await publish(inRestricted);
  const inHidden = await create(
    owner,
    hidden.id,
    "Hidden plan",
    diagramYaml({
      title: "Hidden plan",
      nodeId: "hiddenword",
      description: "Only owners",
    }),
  );
  await publish(inHidden);
  const draft = await create(
    owner,
    shared.id,
    "Shared draft",
    diagramYaml({
      title: "Shared draft",
      nodeId: "draftonlyword",
      description: "Never published",
    }),
  );
  // The author's private copy of the publication (in their Personal area),
  // then their own private edit. The author shares that Personal folder with
  // the owner (contributor) and the reader: the private draft stays theirs.
  const targetRecord = await record(target.id);
  const copy = (
    await content.copy({
      actor: author.actor,
      input: { sourcePublicationId: targetRecord.publicationId },
      requestId: randomUUID(),
    })
  ).value;
  await save(
    author,
    copy.documentId,
    diagramYaml({
      title: "Search target",
      nodeId: "pubnodealpha",
      description: "Private privatedraftword",
    }),
  );
  const personal = (await record(copy.documentId)).folderId;
  await store.transaction(
    async (tx) => {
      for (const [who, role] of [
        [owner, "contributor"],
        [reader, "reader"],
      ])
        await tx.grants.add({
          folderId: personal,
          tenantId,
          principalType: "user",
          objectId: who.actor.objectId,
          role,
        });
    },
    { policyMutation: true },
  );
  assert.equal((await record(copy.documentId)).visibility, "private");

  await t.test(
    "authors match head text, readers the publication only",
    async () => {
      assert.deepEqual(await found(owner, "headonlybeta"), [target.id]);
      assert.deepEqual(await found(author, "headsecretgamma"), [target.id]);
      assert.deepEqual(await found(owner, "draftonlyword"), [draft.id]);
      assert.deepEqual(await found(author, "draftonlyword"), [draft.id]);
      for (const word of ["headonlybeta", "headsecretgamma", "draftonlyword"])
        assert.deepEqual(await found(reader, word), [], word);

      const { items, body } = await search(reader, "pubnodealpha");
      assert.deepEqual(
        items.map((hit) => hit.id),
        [target.id],
      );
      const [hit] = items;
      assert.equal(hit.source, "publication");
      assert.equal(hit.title, "Search target");
      assert.equal(hit.kind, "diagram");
      assert.equal(hit.folderId, shared.id);
      assert.deepEqual(hit.matches, [
        { field: "id", text: "pubnodealpha", ranges: [{ start: 0, end: 12 }] },
      ]);
      // No snippet, title or field from the unpublished head reaches a reader.
      for (const secret of ["headonlybeta", "headsecretgamma", "Draft box"])
        assert.ok(!body.includes(secret), secret);

      const mine = await search(owner, "pubnodealpha");
      assert.deepEqual(
        mine.items.map((h) => [h.id, h.source]),
        [[target.id, "head"]],
      );
    },
  );

  await t.test(
    "node ids, references, icons and descriptions match",
    async () => {
      const field = async (who, text) =>
        (await search(who, text)).items.map((h) => [
          h.id,
          h.matches.map((m) => m.field).join(","),
        ]);
      assert.deepEqual(await field(reader, "databases/rds"), [
        [target.id, "ref"],
      ]);
      assert.deepEqual(await field(reader, "lucide/activity"), [
        [target.id, "icon"],
      ]);
      assert.deepEqual(await field(reader, "pubdescword"), [
        [target.id, "description"],
      ]);
      assert.deepEqual(await field(reader, "Orders"), [
        [target.id, "boxTitle"],
      ]);
      // Every word must match somewhere; accents and case are folded.
      assert.deepEqual(await found(reader, "SEARCH pubnodealpha"), [target.id]);
      assert.deepEqual(await found(reader, "pubnodealpha nowhere"), []);
      const title = (await search(reader, "search target")).items[0];
      assert.equal(title.titleMatch, true);
      assert.deepEqual(title.matches, []);
    },
  );

  await t.test(
    "restricted subfolders, hidden folders and private drafts stay hidden",
    async () => {
      assert.deepEqual(await found(owner, "restrictedword"), [inRestricted.id]);
      assert.equal(
        (await search(owner, "restrictedword")).items[0].folderId,
        restricted.id,
      );
      assert.deepEqual(await found(owner, "hiddenword"), [inHidden.id]);
      for (const who of [author, reader, stranger])
        for (const word of [
          "restrictedword",
          "hiddenword",
          "Restricted",
          "Hidden",
        ])
          assert.deepEqual(await found(who, word), [], word);
      // Only the copy's author finds their private draft, not the folder owner.
      assert.deepEqual(await found(author, "privatedraftword"), [
        copy.documentId,
      ]);
      for (const who of [owner, reader, stranger])
        assert.deepEqual(await found(who, "privatedraftword"), []);
      // The stranger reads nothing at all.
      for (const word of ["pubnodealpha", "search", "diagram", "o"])
        assert.deepEqual(await found(stranger, word), [], word);
    },
  );

  await t.test(
    "a hidden document's content never changes how pages stop",
    async () => {
      // One-candidate budget: at most four candidates examined per page. A
      // reader's pages for a word only hidden documents contain are exactly
      // those of a word no document contains.
      const hiddenOnly = await search(reader, "hiddenword", tinyPort);
      const nowhere = await search(reader, "zzznowhere", tinyPort);
      assert.deepEqual(hiddenOnly.items, []);
      assert.deepEqual(hiddenOnly.pages, nowhere.pages);
      assert.deepEqual(await found(reader, "pubnodealpha", tinyPort), [
        target.id,
      ]);
      // A cursor is bound to its query. Since DG-337 a search examines only
      // the documents the caller could read, so a word no document holds
      // ends on the first page without a cursor; the owner's "owners" (in
      // the restricted and the hidden plan) needs a second page at limit 1.
      const first = await get(
        owner,
        "/api/v1/search?query=owners&limit=1",
        tinyPort,
      );
      assert.ok(first.json.nextCursor);
      const reused = await get(
        owner,
        `/api/v1/search?query=hiddenword&limit=1&cursor=${encodeURIComponent(first.json.nextCursor)}`,
        tinyPort,
      );
      assert.equal(reused.status, 400, reused.body);
      assert.equal(reused.json.code, "invalid-cursor");
    },
  );

  await t.test(
    "security review: snippets stay schema-valid (64 ranges, no NUL)",
    async () => {
      const noisy = await create(
        owner,
        shared.id,
        "Noisy plan",
        diagramYaml({
          title: "Noisy plan",
          nodeId: "noisynode",
          // A YAML "\0" escape puts a NUL into the description.
          description: '"nulmarkword\\0tail"',
          extra: `  - id: manyas\n    description: ${"a ".repeat(80).trim()}`,
        }),
      );
      await publish(noisy);
      const nul = await search(reader, "nulmarkword");
      assert.deepEqual(
        nul.items.map((hit) => hit.id),
        [noisy.id],
      );
      assert.equal(nul.items[0].matches[0].text, "nulmarkword tail");
      // 80 occurrences in one short field: every page answers 200 and the
      // schema (checked by search) holds at most 64 ranges per match.
      const many = await search(reader, "a a a");
      const hit = many.items.find((h) => h.id === noisy.id);
      assert.ok(hit, "the noisy document is found");
      assert.ok(hit.matches.every((m) => m.ranges.length <= 64));
    },
  );

  await t.test(
    "security review: a page matches a bounded amount of text, then continues",
    async () => {
      // One document's text per page: the same results as the default
      // budget, never two matched documents on one page.
      const all = await found(owner, "monitor");
      assert.ok(all.length >= 3, all.join());
      const one = await search(owner, "monitor", oneMatchPort);
      assert.deepEqual(one.items.map((hit) => hit.id).sort(), all);
      assert.ok(
        one.pageIds.every((ids) => ids.length <= 1),
        JSON.stringify(one.pageIds),
      );
      // The review's case at the default budget: two documents of ~1.2 MB
      // of "a a a ..." each and a 16-word query of "a". A page never matches
      // both, and each page answers well inside the route timeout. Each
      // document's text is split over two scalars of ~600 KB (its
      // description and a node's description): a write refuses any one
      // scalar over 1 MiB (YAML_WRITE_LIMITS.lexeme, safe-yaml.mjs), so the
      // review's single 1.2 MB scalar can no longer be stored.
      const large = await folder("Large", [[owner, "folder-owner"]]);
      const big = [];
      for (const n of [1, 2])
        big.push(
          (
            await create(
              owner,
              large.id,
              `Large ${n}`,
              diagramYaml({
                title: `Large ${n}`,
                nodeId: `large${n}`,
                description: `largeword ${"a ".repeat(300000).trim()}`,
                extra: `  - id: large${n}more\n    description: ${"a ".repeat(300000).trim()}`,
              }),
            )
          ).id,
        );
      const query = ["largeword", ...Array(15).fill("a")].join(" ");
      const result = await search(owner, query);
      assert.deepEqual(
        result.items.map((hit) => hit.id).sort(),
        [...big].sort(),
      );
      assert.ok(
        result.pageIds.every((ids) => big.some((id) => !ids.includes(id))),
        JSON.stringify(result.pageIds),
      );
      for (const hit of result.items)
        assert.ok(hit.matches.every((m) => m.ranges.length <= 64));
      const slowest = Math.max(...result.pageMs);
      t.diagnostic(
        `16-word "a" search over two 1.2 MB documents: ${result.pageMs.length} pages, slowest ${slowest.toFixed(0)} ms wall`,
      );
      assert.ok(slowest < 10000, `${slowest} ms`);
    },
  );

  await t.test(
    "security review: only the closure that is matched is loaded and charged",
    async () => {
      // Head and publication of ~150 KB each: together over the 250 KB raw
      // budget, each alone inside it. A reader loads only the publication,
      // an author only the head, so neither search is stuck at 429.
      const near = await create(
        owner,
        shared.id,
        "Near limit",
        diagramYaml({
          title: "Near limit",
          nodeId: "nearnode",
          description: `nearlimitword ${"n ".repeat(75000).trim()}`,
        }),
      );
      await publish(near);
      await save(
        owner,
        near.id,
        diagramYaml({
          title: "Near limit",
          nodeId: "nearnode",
          description: `headnearword ${"h ".repeat(75000).trim()}`,
        }),
      );
      // A hidden ~400 KB document: over the budget on its own. A caller
      // who cannot reach its folder never loads (or is charged) its text.
      await create(
        owner,
        hidden.id,
        "Hidden huge",
        diagramYaml({
          title: "Hidden huge",
          nodeId: "hiddenhuge",
          description: `hiddenhugeword ${"y ".repeat(200000).trim()}`,
        }),
      );
      const byReader = await search(reader, "nearlimitword", nearPort);
      assert.deepEqual(
        byReader.items.map((hit) => [hit.id, hit.source]),
        [[near.id, "publication"]],
      );
      assert.deepEqual(
        (await search(reader, "headnearword", nearPort)).items,
        [],
      );
      const byAuthor = await search(author, "headnearword", nearPort);
      assert.deepEqual(
        byAuthor.items.map((hit) => [hit.id, hit.source]),
        [[near.id, "head"]],
      );
      for (const who of [reader, author, stranger])
        assert.deepEqual(await found(who, "hiddenhugeword", nearPort), []);
    },
  );

  await t.test(
    "titleOnly: authorized titles only, never text, its own cursor (DG-284, Q7)",
    async () => {
      /** Every page of a title-only search, schema-checked. */
      const titles = async (who, text, at = port) => {
        const items = [];
        let cursor = null;
        let pages = 0;
        do {
          const response = await get(
            who,
            `/api/v1/search?query=${encodeURIComponent(text)}&titleOnly=true${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}${at === tinyPort ? "&limit=1" : ""}`,
            at,
          );
          assert.equal(response.status, 200, response.body);
          validateManagedModel("SearchPage", response.json);
          assert.ok(!("comments" in response.json), "no comments");
          items.push(...response.json.items);
          cursor = response.json.nextCursor;
        } while (cursor && ++pages < 200);
        assert.equal(cursor, null, "the search ends");
        return items;
      };
      const ids = (items) => items.map((hit) => hit.id).sort();
      const byTitle = await titles(reader, "Search target");
      assert.ok(ids(byTitle).includes(target.id), JSON.stringify(byTitle));
      assert.ok(byTitle.every((hit) => hit.titleMatch === true));
      // Words in a document's text never match by title alone.
      for (const [who, word] of [
        [reader, "pubnodealpha"],
        [author, "headsecretgamma"],
        [owner, "draftonlyword"],
      ])
        assert.deepEqual(await titles(who, word), [], word);
      // Titles are authorized exactly as the whole search's hits are.
      assert.deepEqual(await titles(reader, "Hidden plan"), []);
      assert.deepEqual(await titles(stranger, "Search target"), []);
      assert.deepEqual(ids(await titles(owner, "Hidden plan")), [inHidden.id]);
      assert.deepEqual(ids(await titles(owner, "Hidden plan", tinyPort)), [
        inHidden.id,
      ]);
      // A title-only cursor never continues the whole search.
      const first = await get(
        owner,
        "/api/v1/search?query=plan&titleOnly=true&limit=1",
        tinyPort,
      );
      assert.equal(first.status, 200, first.body);
      assert.ok(first.json.nextCursor);
      const reused = await get(
        owner,
        `/api/v1/search?query=plan&limit=1&cursor=${encodeURIComponent(first.json.nextCursor)}`,
        tinyPort,
      );
      assert.equal(reused.status, 400, reused.body);
      assert.equal(reused.json.code, "invalid-cursor");
    },
  );

  await t.test(
    "DG-601: a search on one pooled connection finds the same after the tables it reads gain a column",
    async (st) => {
      // One connection, so the second search reuses the statements the
      // first one prepared on it.
      const logs = [];
      const pooled = createPostgresStore({
        connectionString: url.href,
        ssl: false,
        poolMax: 1,
        logger: (entry) => logs.push(entry),
      });
      // Closed with this subtest, before the suite drops its database.
      st.after(() => pooled.close());
      const at = await serve(st, compose(null, {}, pooled));
      const cases = [
        [reader, "pubnodealpha"],
        [owner, "pubnodealpha"],
        [author, "headsecretgamma"],
        [owner, "search target"],
        [reader, "rds"],
      ];
      const results = async () => {
        const out = [];
        for (const [who, text] of cases) {
          const { items, pages } = await search(who, text, at);
          out.push([text, pages, items]);
        }
        return out;
      };
      const before = await results();
      assert.ok(
        before.some(([, , items]) => items.length),
        "the cases find something",
      );
      const tables = ["documents", "folders", "publications", "asset_objects"];
      for (const table of tables)
        await db.query(`ALTER TABLE ${table} ADD COLUMN plan_probe int`);
      try {
        assert.deepEqual(await results(), before);
        assert.deepEqual(await results(), before, "and again");
      } finally {
        for (const table of tables)
          await db.query(`ALTER TABLE ${table} DROP COLUMN plan_probe`);
      }
      assert.deepEqual(await results(), before, "after the column went");
      // Named statements list their columns: a new column changes no
      // prepared result, so none goes stale.
      assert.deepEqual(logs, []);
    },
  );

  await t.test(
    "read-only grace keeps searching; ineligible and revoked callers find nothing",
    async () => {
      const live = actors.get(reader.token);
      actors.set(reader.token, { ...live, writableUntil: Date.now() - 1 });
      try {
        assert.deepEqual(await found(reader, "pubnodealpha"), [target.id]);
      } finally {
        actors.set(reader.token, live);
      }
      actors.set(reader.token, { ...live, eligible: false });
      try {
        const refused = await get(reader, "/api/v1/search?query=pubnodealpha");
        assert.notEqual(refused.status, 200, refused.body);
        assert.ok(!refused.body.includes(target.id));
      } finally {
        actors.set(reader.token, live);
      }
      await db.query(
        "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
        [shared.id, reader.actor.objectId],
      );
      await db.query("UPDATE policy_state SET epoch=epoch+1");
      for (const word of ["pubnodealpha", "search", "rds"])
        assert.deepEqual(await found(reader, word), [], word);
    },
  );
});
