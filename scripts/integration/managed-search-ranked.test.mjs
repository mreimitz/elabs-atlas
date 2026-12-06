/**
 * DG-480 on PostgreSQL (RS-38 contracts 2 and 3): GET /api/v1/search answers
 * from the part index. The fixture corpus (`tests/fixtures/search/corpus.json`,
 * its real sources under `sources/`) is loaded as real documents through the
 * repository and the review services, in five folders the caller reads,
 * authors, owns or cannot see; then every case of `cases.json` runs through
 * the HTTP route and its first hit, order, stage, correction and first part
 * are the case's. The suite also holds the authorization rules A1 to A6
 * (scope in the statements, policy on the page, a stale indexed revision
 * dropped, the old path with `indexed: false` while the parts are unbuilt),
 * the facets (counts, the timeline for both dates, tag counts), the filters
 * (tags in any case, a date range, title only, kinds) and the answer fields
 * (tier, state, owner, dates, links, the old fields kept).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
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
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import {
  createContentCompatibility,
  hashMetadata,
} from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import {
  backfillSearchText,
  indexPublication,
} from "../../server/managed/search-text.mjs";
import {
  classifyMessage,
  createMcpProtocol,
} from "../../server/managed/mcp/protocol.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import {
  documentKindsFor,
  referenceKindsFor,
  FIND_HINTS,
} from "../../server/managed/mcp/document-tools.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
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

const engine = await import("../../.managed/content-engine.mjs");
const cursorKeys = `it:${Buffer.alloc(32, 7).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const fixtureUrl = (name) =>
  new URL(`../../tests/fixtures/search/${name}`, import.meta.url);
const corpus = JSON.parse(readFileSync(fixtureUrl("corpus.json"), "utf8"));
const { cases } = JSON.parse(readFileSync(fixtureUrl("cases.json"), "utf8"));
const source = (id, which) => {
  for (const ext of ["md", "yaml"])
    try {
      return readFileSync(fixtureUrl(`sources/${id}.${which}.${ext}`), "utf8");
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  return null;
};
const DAY = 86400000;

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-managed-search-ranked-"));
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

function call(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method: "GET", headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString();
          resolve({
            status: res.statusCode,
            body: text,
            json: text ? JSON.parse(text) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

test("the ranked search answers every fixture case through the HTTP route and keeps A1 to A6", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_ranked_${randomUUID().replaceAll("-", "")}`;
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
  const evidence = new Map();
  async function employee(displayName) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const token = opaque();
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: sha(token),
        csrfHash: sha(opaque()),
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
      expiresAt: now + 3600000,
      writableUntil: now + 3600000,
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
    return { actor, token };
  }
  // Olivia and Dave own every folder; Pat is the caller.
  const olivia = await employee("Olivia"),
    dave = await employee("Dave"),
    pat = await employee("Pat");
  const PAT_ROLE = {
    public: "reader",
    library: "reader",
    team: "contributor",
    personal: "folder-owner",
    secret: null,
  };
  const folders = {};
  for (const [key, role] of Object.entries(PAT_ROLE))
    folders[key] = await store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name: key,
          // A folder-owner grant names one of the folder's owners (policy).
          ownerIds: [
            olivia.actor.id,
            dave.actor.id,
            ...(role === "folder-owner" ? [pat.actor.id] : []),
          ],
          accessMode: "restricted",
          audit: {
            actorId: olivia.actor.id,
            action: "fixture",
            requestId: randomUUID(),
          },
        });
        for (const [who, r] of [
          [olivia, "folder-owner"],
          [dave, "folder-owner"],
          ...(role ? [[pat, role]] : []),
        ])
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: who.actor.objectId,
            role: r,
          });
        return f;
      },
      { policyMutation: true },
    );

  const settings = { store, tenantId, clock: Date.now };
  const compatibility = {
    contentCompatibility: createContentCompatibility({
      loadEngine: () => engine,
    }),
    catalogCompatibility: createCatalogCompatibility({
      loadEngine: () => engine,
    }),
  };
  const content = createContentServices({ ...settings, ...compatibility });
  const review = createReviewServices({ ...settings, ...compatibility });
  const row = async (id) =>
    (
      await db.query(
        "SELECT head_revision_id,publication_id,version FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];

  // The corpus: each document's first revision is its publication's source
  // (or its head's when it is not published), written by the repository
  // (a story, or a diagram whose flow names no node, as the corpus has it).
  const ids = new Map(),
    names = new Map();
  for (const doc of corpus.documents) {
    const published = source(doc.id, "publication"),
      head = source(doc.id, "head");
    const created = await store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId: folders[doc.folder].id,
        ownerId: olivia.actor.id,
        title: doc.title,
        kind: doc.kind,
        visibility: "shared",
        revision: {
          sourceBytes: Buffer.from(published ?? head),
          actorId: olivia.actor.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
        },
        audit: {
          actorId: olivia.actor.id,
          action: "search-ranked.fixture",
          requestId: randomUUID(),
        },
      }),
    );
    const id = created.document?.id ?? created.id;
    ids.set(doc.id, id);
    names.set(id, doc.id);
    if (published !== null) {
      const { head_revision_id: revision } = await row(id);
      const proposal = await review.submit({
        actor: olivia.actor,
        input: {
          targetDocumentId: id,
          submittedDocumentId: id,
          submittedRevisionId: revision,
          expectedPublicationId: null,
          summary: "Share it.",
        },
        requestId: randomUUID(),
      });
      await review.approve({
        actor: dave.actor,
        proposalId: proposal.id,
        input: {
          expectedPublicationId: null,
          submittedRevisionId: revision,
          comment: "Approved.",
        },
        ifMatch: (
          await review.proposal({ actor: dave.actor, proposalId: proposal.id })
        ).etag,
        idempotencyKey: randomUUID(),
        requestId: randomUUID(),
      });
      // A later head that differs from the publication (d07, d08).
      if (head !== null) {
        const d = await row(id);
        await content.save({
          actor: olivia.actor,
          documentId: id,
          input: {
            expectedRevisionId: d.head_revision_id,
            yaml: head,
            schemaVersion: "1",
            summary: "Edited in Atlas",
            reviewBasePublicationId: d.publication_id,
          },
          ifMatch: aggregateEtag({
            tenantId,
            kind: "document",
            id,
            version: String(d.version),
          }),
          requestId: randomUUID(),
        });
      }
    }
  }
  // The corpus's dates, as far before today as they are before its `now`;
  // a document was created 30 days before its last change.
  const shift = now - Date.parse(corpus.now);
  const updatedOf = (doc) => new Date(Date.parse(doc.updatedAt) + shift);
  const createdOf = (doc) => new Date(updatedOf(doc).getTime() - 30 * DAY);
  // A document's creation time is immutable (its identity trigger); the
  // fixture writes it with the triggers off, in one transaction.
  await db.query("BEGIN");
  await db.query("SET LOCAL session_replication_role = replica");
  for (const doc of corpus.documents) {
    const id = ids.get(doc.id);
    await db.query(
      "UPDATE documents SET created_at=$2,updated_at=$3 WHERE id=$1",
      [id, createdOf(doc), updatedOf(doc)],
    );
    await db.query(
      "UPDATE document_search_text SET updated_at=$2 WHERE document_id=$1",
      [id, updatedOf(doc)],
    );
  }
  await db.query("COMMIT");
  // The start-up step records that every part row is built.
  await backfillSearchText(store);
  assert.equal(
    (
      await db.query(
        "SELECT parts_built_at IS NOT NULL AS built FROM search_index_state",
      )
    ).rows[0].built,
    true,
  );

  const directory = {
    operationTimeoutMs: 1000,
    async inspect(objectId) {
      return evidence.get(objectId);
    },
    async inspectGroup() {
      return undefined;
    },
  };
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    seams: {
      store,
      loadEngine: () => engine,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory,
      createContentServices: (config) =>
        createContentServices({ ...config, ...compatibility }),
      createReviewServices: (config) =>
        createReviewServices({ ...config, ...compatibility }),
    },
  });
  t.after(() => composed.close());
  const port = await serve(t, {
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
  });

  /** One page of GET /api/v1/search for Pat, schema-checked. */
  const search = async (args, who = pat) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(args))
      if (value !== undefined)
        params.set(key, Array.isArray(value) ? value.join(",") : String(value));
    const response = await call(port, `/api/v1/search?${params}`, {
      Cookie: `__Host-atlas_session=${who.token}`,
    });
    assert.equal(response.status, 200, response.body);
    validateManagedModel("SearchPage", response.json);
    return response.json;
  };
  /** The case's input as request arguments (typing, as the modal sends it). */
  const argsOf = (input) => ({
    query: input.query,
    typing: input.typing === false ? undefined : "true",
    mode: input.mode,
    objective: input.objective,
    kinds: input.kinds,
    partTypes: input.partTypes,
  });
  const corpusId = (id) => names.get(id) ?? id;

  // Contract 3, section 6: each case's first hit, order, stage, correction
  // and first part, through the HTTP route.
  const failures = [];
  for (const c of cases) {
    let answer;
    try {
      answer = await search(argsOf(c.input));
    } catch (error) {
      failures.push(`${c.name}: ${error.message.split("\n")[0]}`);
      continue;
    }
    const { expect } = c;
    const problems = [];
    const fail = (text) => problems.push(text);
    if (expect.parts !== undefined) {
      const first = answer.items[0];
      const got = first?.part
        ? `${corpusId(first.id)}#${first.part.id}`
        : "(none)";
      if (got !== expect.parts)
        fail(`first part ${got}, expected ${expect.parts}`);
    } else {
      const found = answer.items.map((hit) => corpusId(hit.id));
      if (expect.stage !== undefined && answer.stage !== expect.stage)
        fail(`stage ${answer.stage}, expected ${expect.stage}`);
      if (
        expect.corrected !== undefined &&
        (answer.corrected ?? null) !== expect.corrected
      )
        fail(`corrected ${answer.corrected}, expected ${expect.corrected}`);
      if (expect.count !== undefined && found.length !== expect.count)
        fail(`${found.length} hits, expected ${expect.count}`);
      if (expect.top !== undefined && found[0] !== expect.top)
        fail(`top ${found[0] ?? "(none)"}, expected ${expect.top} (${found})`);
      for (const id of expect.contains ?? [])
        if (!found.includes(id)) fail(`missing ${id} (${found})`);
      for (const id of expect.absent ?? [])
        if (found.includes(id)) fail(`${id} must not be found`);
      if (expect.order) {
        const at = expect.order.map((id) => found.indexOf(id));
        if (at.some((i, n) => i < 0 || (n > 0 && i <= at[n - 1])))
          fail(`order ${found}, expected ${expect.order.join(" < ")}`);
      }
      for (const [id, part] of Object.entries(expect.bestPart ?? {})) {
        const got = answer.items.find((hit) => corpusId(hit.id) === id)
          ?.parts?.[0]?.id;
        if (got !== part)
          fail(`best part of ${id} is ${got}, expected ${part}`);
      }
    }
    if (problems.length) failures.push(`${c.name}: ${problems.join("; ")}`);
  }
  assert.deepEqual(
    failures,
    [],
    `${failures.length} of ${cases.length} fixture cases fail`,
  );

  // DG-481: the same cases through MCP find (contract 3, section 5), over
  // the same read services as the route. Asked the way find asks (no
  // `typing`, the document kinds of its `kind`), the route and find agree
  // on the first document, the stage, the correction and the first part;
  // find adds a hint exactly when the stage is not all (or the page is
  // empty, capped or partial). The catalog is empty here: its entries are
  // find's own and the route has none.
  const stub = {};
  const protocol = createMcpProtocol({
    tools: createManagedTools({
      reads: composed.dependencies.reads,
      proposals: composed.dependencies.proposals,
      writes: stub,
      history: stub,
      deletions: stub,
      personal: stub,
      moves: stub,
      catalog: { readAll: async () => ({ entries: [], problems: [] }) },
      references: {
        revisionReferences: async () => ({}),
        publicationReferences: async () => ({}),
      },
    }),
  });
  let rpc = 1;
  const find = async (args, who = pat) => {
    const body = {
      jsonrpc: "2.0",
      id: rpc++,
      method: "tools/call",
      params: { name: "find", arguments: { verb: "search", ...args } },
    };
    const response = await protocol.request(classifyMessage(body), {
      actor: who.actor,
      requestId: randomUUID(),
      logger: () => {},
      bodyBytes: Buffer.byteLength(JSON.stringify(body)),
      era: "legacy",
    });
    assert.ok(response.result, JSON.stringify(response));
    const value = JSON.parse(response.result.content[0].text);
    assert.notEqual(response.result.isError, true, JSON.stringify(value));
    return value;
  };
  // find's `kind` for a case's kinds (find has no kind for story files).
  const WANT_OF = { diagram: "diagram", doc: "include" };
  const mcpFailures = [];
  let compared = 0,
    hints = 0;
  for (const c of cases) {
    const { query, mode, kinds, partTypes } = c.input;
    const want = kinds ? WANT_OF[kinds.join(",")] : "any";
    if (!want) continue;
    const route = await search({
      query,
      mode,
      partTypes,
      objective: partTypes ? "reference" : undefined,
      // DG-515: find's reference search (partTypes, kind any) covers stories.
      kinds:
        partTypes && want === "any"
          ? [...referenceKindsFor(want), "story"]
          : documentKindsFor(want),
    });
    const found = await find({
      query,
      ...(mode ? { mode } : {}),
      ...(want === "any" ? {} : { kind: want }),
      ...(partTypes ? { partTypes } : {}),
    });
    compared++;
    const problems = [];
    const documents = found.items.filter((item) => item.source !== "catalog");
    const routeFirst = route.items[0],
      mcpFirst = documents[0];
    const label = (hit, part) =>
      hit ? `${corpusId(hit.id)}#${part?.id ?? "-"}` : "(none)";
    const routeKey = label(
        routeFirst,
        routeFirst?.part ?? routeFirst?.parts?.[0],
      ),
      mcpKey = label(mcpFirst, mcpFirst?.parts?.[0]);
    if (routeKey !== mcpKey)
      problems.push(`first ${mcpKey}, the route's ${routeKey}`);
    if (found.stage !== route.stage)
      problems.push(`stage ${found.stage}, the route's ${route.stage}`);
    if ((found.corrected ?? null) !== (route.corrected ?? null))
      problems.push(
        `corrected ${found.corrected}, the route's ${route.corrected}`,
      );
    if (typeof found.hint === "string") hints++;
    const hinted =
      found.stage !== "all" ||
      found.items.length === 0 ||
      found.capped === true ||
      found.partial === true;
    if ((typeof found.hint === "string") !== hinted)
      problems.push(
        `hint ${JSON.stringify(found.hint)} at stage ${found.stage}`,
      );
    if (problems.length) mcpFailures.push(`${c.name}: ${problems.join("; ")}`);
  }
  assert.deepEqual(
    mcpFailures,
    [],
    `${mcpFailures.length} of ${compared} fixture cases differ through MCP find`,
  );
  assert.ok(compared >= cases.length - 1, `${compared} cases compared`);
  assert.ok(hints > 0, "some case reaches a stage other than all");
  // DG-481: find's folder path for a document is the one the old search
  // gives for it (`folderPaths` on the ranked search, read services).
  const pathed = await find({ query: "hybrid architecture" });
  const legacy = await composed.dependencies.proposals.searchDocuments({
    actor: pat.actor,
    filters: { query: "hybrid architecture", folderPaths: true },
    position: null,
    limit: 20,
  });
  const inBoth = pathed.items.filter(
    (item) =>
      item.source === "ws" && legacy.items.some((hit) => hit.id === item.id),
  );
  assert.ok(inBoth.length > 0, "a document both searches find");
  for (const item of inBoth) {
    const hit = legacy.items.find((h) => h.id === item.id);
    assert.equal(item.folderId, hit.folderId, item.title);
    assert.equal(typeof legacy.folderPaths[hit.folderId], "string", item.title);
    assert.equal(item.folderPath, legacy.folderPaths[hit.folderId], item.title);
  }

  // The answer: tiers, the matched source's date, the creation date, the
  // owner, the state, ranges and the links of the evidence parts; the old
  // fields stay (titleMatch, titleRanges, matches).
  const hybrid = await search({ query: "hybrid architecture" });
  assert.equal(hybrid.stage, "all");
  assert.equal(hybrid.indexed, true);
  const d01 = hybrid.items.find((hit) => hit.id === ids.get("d01"));
  assert.equal(d01.tier, 0);
  assert.equal(d01.titleMatch, true);
  assert.deepEqual(d01.titleRanges, [
    { start: 0, end: 6 },
    { start: 7, end: 19 },
  ]);
  assert.equal(d01.state, "published");
  assert.equal(d01.source, "publication");
  assert.equal(d01.folderId, folders.public.id);
  assert.deepEqual(d01.owner, {
    id: olivia.actor.id,
    displayName: "Olivia",
  });
  const doc01 = corpus.documents.find((d) => d.id === "d01");
  assert.equal(Date.parse(d01.updatedAt), updatedOf(doc01).getTime());
  assert.equal(Date.parse(d01.createdAt), createdOf(doc01).getTime());
  const d02 = hybrid.items.find((hit) => hit.id === ids.get("d02"));
  assert.equal(d02.tier, 3, "body text was needed");
  assert.ok(d02.parts[0].snippet.ranges.length > 0);
  assert.ok(d02.matches.length > 0, "matches are filled from the parts");
  const d06 = hybrid.items.find((hit) => hit.id === ids.get("d06"));
  assert.equal(d06.state, "draft");
  assert.equal(d06.source, "head");

  const recovery = await search({ query: "disaster recovery" });
  const dr = recovery.items.find((hit) => hit.id === ids.get("d01")).parts[0];
  assert.equal(dr.type, "section");
  assert.equal(dr.link, `#m/doc/${ids.get("d01")}&section=s-dr`);
  assert.deepEqual(dr.labelRanges, [
    { start: 0, end: 8 },
    { start: 9, end: 17 },
  ]);
  assert.ok(dr.snippet.text.length <= 162);
  const slide = (await search({ query: "jurisdiction lock-in" })).items[0];
  assert.equal(slide.parts[0].link, `#story/${ids.get("d04")}/s-promise`);
  const flow = (await search({ query: "nightly batch" })).items[0];
  assert.equal(
    flow.parts[0].link,
    `#m/doc/${ids.get("d03")}&focus=${encodeURIComponent("salesforce -> s3-landing")}`,
  );
  // Stage any: each hit lists the words it lacks.
  const question = await search({
    query: "how does disaster recovery work in hybrid deployments",
    typing: "true",
  });
  assert.equal(question.stage, "any");
  assert.ok(question.items.every((hit) => Array.isArray(hit.missing)));
  assert.ok(question.items.every((hit) => hit.tier === 4));

  // A1: the unreadable document never joins a statement, a count or a
  // facet; A4: a reader never sees head text.
  const roadmap = await search({ query: "secret roadmap zebrafinch" });
  assert.ok(!roadmap.items.some((hit) => corpusId(hit.id) === "d07"), "A1");
  assert.equal(
    roadmap.counts?.all ?? 0,
    roadmap.items.length,
    "the count holds only what the caller may read",
  );
  // DG-64 S3b: the same through MCP find's match evidence (DG-481). d07,
  // in the folder Pat cannot read, matches every query below; it never
  // becomes an item, and no item's evidence (match, missing, parts and
  // their snippets) carries its text. d02, which Pat reads, answers the
  // same query with its evidence; Dave, who reads d07, gets d07's.
  const secretId = ids.get("d07");
  const evidenceText = (item) =>
    JSON.stringify([item.match, item.missing, item.parts]);
  for (const query of [
    "zebrafinch",
    "secret roadmap zebrafinch",
    "sovereign disaster recovery warehouse",
    "hybrid architecture",
  ]) {
    const found = await find({ query });
    for (const item of found.items) {
      assert.notEqual(item.id, secretId, `find ${query}: d07 is no item`);
      assert.notEqual(item.reference, `ws/${secretId}`, query);
      assert.doesNotMatch(evidenceText(item), /zebrafinch/i, query);
      assert.doesNotMatch(evidenceText(item), /warehouse and the/i, query);
    }
    assert.ok(!JSON.stringify(found.items).includes(secretId), query);
    // The whole answer too: its hint is a fixed sentence, its cursor sealed
    // and its timeline counts, so no field may carry d07's id or text.
    assert.ok(!JSON.stringify(found).includes(secretId), query);
    assert.doesNotMatch(JSON.stringify(found), /zebrafinch/i, query);
    // The reader control: Dave, who reads d07, finds it with this query.
    const davesItems = (await find({ query }, dave)).items;
    assert.ok(
      davesItems.some((item) => item.id === secretId),
      `find ${query}: d07 is Dave's item`,
    );
  }
  const readableEvidence = await find({ query: "hybrid architecture" });
  const d02Found = readableEvidence.items.find(
    (item) => item.id === ids.get("d02"),
  );
  assert.ok(d02Found, "the readable control is an item");
  assert.equal(typeof d02Found.match, "string");
  assert.ok(
    d02Found.parts?.some((part) => typeof part.snippet === "string"),
    `the readable control shows its evidence: ${JSON.stringify(d02Found)}`,
  );
  const davesFound = await find({ query: "zebrafinch" }, dave);
  const d07Found = davesFound.items.find((item) => item.id === secretId);
  assert.ok(d07Found, "d07 is Dave's to find");
  assert.equal(typeof d07Found.match, "string");
  assert.ok(
    d07Found.parts?.some((part) => /zebrafinch/i.test(part.snippet ?? "")),
    `Dave sees d07's evidence: ${JSON.stringify(d07Found)}`,
  );
  const quiet = await search({ query: "night", typing: "true" });
  assert.ok(
    !JSON.stringify(quiet).includes("quietude"),
    "the head's text never reaches a reader",
  );

  // Counts and the timeline: the hits of the stage that answered, before
  // paging; the timeline sums to the count for both dates.
  const all = await search({ query: "architecture" });
  assert.equal(all.counts.all, all.items.length);
  assert.equal(
    Object.values(all.counts.byKind).reduce((a, b) => a + b, 0),
    all.counts.all,
  );
  assert.ok(all.timeline.updated.length <= 36);
  assert.equal(all.timeline.updated.length, all.timeline.created.length);
  for (const date of ["updated", "created"])
    assert.equal(
      all.timeline[date].reduce((a, b) => a + b, 0),
      all.counts.all,
      `the ${date} timeline sums to the count`,
    );
  // Paging: the same hits in the same order, a page at a time.
  const paged = [];
  let cursor;
  do {
    const page = await search({ query: "architecture", limit: 2, cursor });
    assert.ok(page.items.length <= 2);
    if (cursor) {
      assert.equal(page.counts, undefined, "counts on the first page only");
      assert.equal(page.timeline, undefined);
    }
    paged.push(...page.items.map((hit) => hit.id));
    cursor = page.nextCursor ?? undefined;
  } while (cursor && paged.length < 50);
  assert.deepEqual(
    paged,
    all.items.map((hit) => hit.id),
  );
  // A page of the ranked answer holds at most 50 hits (contract 3), even
  // when the route's limit asks for more.
  assert.ok((await search({ query: "the", limit: 80 })).items.length <= 50);

  // A date range keeps exactly the matches inside it, and the timeline does
  // not change with it; on either date.
  for (const dateField of ["updated", "created"]) {
    const at = (hit) => Date.parse(hit[`${dateField}At`]);
    const times = all.items.map(at).sort((a, b) => a - b);
    const from = new Date(times[1]).toISOString(),
      to = new Date(times[times.length - 2]).toISOString();
    const ranged = await search({ query: "architecture", dateField, from, to });
    assert.deepEqual(
      ranged.items.map((hit) => hit.id).sort(),
      all.items
        .filter((hit) => at(hit) >= times[1] && at(hit) <= times.at(-2))
        .map((hit) => hit.id)
        .sort(),
      dateField,
    );
    assert.deepEqual(ranged.timeline, all.timeline, dateField);
  }

  // Tags: every tag asked for, in any case; each count is the number of
  // hits that tag leaves; the label as first written.
  for (const [doc, label, position] of [
    ["d01", "Ops", 0],
    ["d09", "OPS", 0],
    ["d01", "Cloud", 1],
  ])
    await db.query(
      "INSERT INTO document_tags(document_id,label,position) VALUES($1,$2,$3)",
      [ids.get(doc), label, position],
    );
  const tagged = await search({ query: "architecture" });
  const opsCount = tagged.tagCounts.find(
    (entry) => entry.tag.toLowerCase() === "ops",
  );
  assert.equal(opsCount.count, 2);
  const ops = await search({ query: "architecture", tags: "oPs" });
  assert.deepEqual(ops.items.map((hit) => corpusId(hit.id)).sort(), [
    "d01",
    "d09",
  ]);
  assert.equal(ops.items.length, opsCount.count);
  const both = await search({ query: "architecture", tags: ["ops", "CLOUD"] });
  assert.deepEqual(
    both.items.map((hit) => corpusId(hit.id)),
    ["d01"],
  );
  assert.equal(
    ops.tagCounts.find((entry) => entry.tag === "Cloud").count,
    both.items.length,
  );
  assert.deepEqual(ops.items.find((hit) => corpusId(hit.id) === "d01").tags, [
    "Ops",
    "Cloud",
  ]);

  // Title only: tiers 0 and 1.
  const titles = await search({ query: "architecture", titleOnly: "true" });
  assert.ok(titles.items.length > 0);
  assert.ok(titles.items.every((hit) => hit.tier <= 1 && hit.titleMatch));
  assert.ok(!titles.items.some((hit) => corpusId(hit.id) === "d02"));

  // A3: a hit whose indexed revision is not the one the policy authorized
  // (a save or publication landed in between) is dropped.
  const d08 = ids.get("d08");
  const runbook = await search({ query: "runbook" });
  assert.ok(runbook.items.some((hit) => hit.id === d08));
  const { head_revision_id: d08Head } = await row(d08);
  const { rows: before } = await db.query(
    "SELECT revision_id FROM document_search_text WHERE document_id=$1 AND source='publication'",
    [d08],
  );
  await db.query(
    "UPDATE document_search_text SET revision_id=$2 WHERE document_id=$1 AND source='publication'",
    [d08, d08Head],
  );
  const stale = await search({ query: "runbook" });
  assert.ok(!stale.items.some((hit) => hit.id === d08), "A3");
  await db.query(
    "UPDATE document_search_text SET revision_id=$2 WHERE document_id=$1 AND source='publication'",
    [d08, before[0].revision_id],
  );

  // A1 the other way: the scope follows the caller's roles; Dave owns the
  // folder Pat cannot read, so the document there is his to find.
  const daves = await search({ query: "zebrafinch" }, dave);
  assert.deepEqual(
    daves.items.map((hit) => corpusId(hit.id)),
    ["d07"],
  );

  // Item 9: a correction no hit survives the policy step is never shown. A
  // published diagram in a folder Pat reads pins a document in the folder
  // Pat cannot read; the typo's only correction finds that diagram alone.
  const plain = Buffer.from("diagram: 1\nnodes: []\nedges: []\n");
  const hidden = await store.transaction((tx) =>
    tx.documents.createWithRevision({
      folderId: folders.secret.id,
      ownerId: olivia.actor.id,
      title: "Pinned part",
      kind: "diagram",
      visibility: "shared",
      revision: {
        sourceBytes: plain,
        actorId: olivia.actor.id,
        valid: true,
        schemaVersion: "1",
        rendererVersion: CONTENT_RENDERER,
      },
      audit: {
        actorId: olivia.actor.id,
        action: "search-ranked.fixture",
        requestId: randomUUID(),
      },
    }),
  );
  const hiddenId = hidden.document?.id ?? hidden.id;
  const { head_revision_id: hiddenRevision } = await row(hiddenId);
  const pinnedSource = Buffer.from(
    'diagram: "1"\ntitle: Quillwort survey\nnodes:\n  - id: quillwort-bed\n    title: Quillwort bed\n    description: Quillwort grows here among bladderwort.\n',
  );
  const pinned = await store.transaction((tx) =>
    tx.documents.createWithRevision({
      folderId: folders.public.id,
      ownerId: olivia.actor.id,
      title: "Quillwort survey",
      kind: "diagram",
      visibility: "shared",
      revision: {
        sourceBytes: pinnedSource,
        actorId: olivia.actor.id,
        valid: true,
        schemaVersion: "1",
        rendererVersion: CONTENT_RENDERER,
        dependencies: [
          {
            kind: "diagram",
            reference: "ws/parts/pinned.yaml",
            documentId: hiddenId,
            revisionId: hiddenRevision,
            contentHash: `sha256:${sha(plain)}`,
            authority: { type: "direct" },
          },
        ],
      },
      audit: {
        actorId: olivia.actor.id,
        action: "search-ranked.fixture",
        requestId: randomUUID(),
      },
    }),
  );
  const pinnedId = pinned.document?.id ?? pinned.id;
  // Published as approved, written directly: the review would refuse a
  // publication whose closure the Public audience cannot read.
  async function publishDirectly(documentId, title) {
    const { head_revision_id: revisionId } = await row(documentId);
    await store.transaction(async (tx) => {
      const audit = () => ({
        actorId: dave.actor.id,
        action: "search-ranked.fixture",
        requestId: randomUUID(),
      });
      const proposal = await tx.proposals.insert({
        tenantId,
        targetDocumentId: documentId,
        submittedDocumentId: documentId,
        submittedRevisionId: revisionId,
        expectedPublicationId: null,
        authorId: olivia.actor.id,
        submittedTitle: title,
        submittedKind: "diagram",
        submissionSummary: "Fixture",
        audit: audit(),
      });
      await tx.query(
        "UPDATE proposals SET status='approved',decision_comment='',decision_actor_id=$2,decision_at=now(),version=version+1 WHERE id=$1",
        [proposal.id, dave.actor.id],
      );
      await tx.audit.append({
        ...audit(),
        resourceId: proposal.id,
        resourceVersion: "2",
      });
      const publication = await tx.publications.insert({
        tenantId,
        documentId,
        number: 1,
        revisionDocumentId: documentId,
        revisionId,
        proposalId: proposal.id,
        authorId: olivia.actor.id,
        approverId: dave.actor.id,
        rendererVersion: CONTENT_RENDERER,
        audit: audit(),
      });
      await tx.query(
        "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
        [documentId, publication.id],
      );
      await tx.audit.append({
        ...audit(),
        resourceId: documentId,
        resourceVersion: (await tx.documents.get(documentId)).version,
      });
      await indexPublication(tx, documentId, publication.id);
    });
  }
  await publishDirectly(pinnedId, "Quillwort survey");
  // DG-500: counts, timeline and tag counts take every row in scope, and
  // the scope leaves out a row whose stored closure reaches a part the
  // caller cannot read (checked below, beside a hit Pat may open).
  await db.query(
    "INSERT INTO document_tags(document_id,label,position) VALUES($1,$2,$3)",
    [pinnedId, "Fenland", 0],
  );
  const patsWord = await search({ query: "quillwort" });
  assert.deepEqual(patsWord.items, [], "the page policy drops it");
  // The scope leaves it out (its pinned part is in a folder Pat cannot
  // read), so the stage reveals no match and the answer has no facets.
  assert.equal(patsWord.stage, "none");
  assert.equal(patsWord.counts, undefined, "no counts");
  assert.equal(patsWord.timeline, undefined, "no timeline");
  assert.equal(patsWord.tagCounts, undefined, "no tag counts");

  // Fix round 3, item 1: the same for a catalog source, as the policy's
  // closure walk reads it (`revision_catalog_sources` of the indexed
  // revision, for a publication row too). A published diagram in a folder
  // Pat reads takes its catalog hierarchy from a catalog file in the folder
  // Pat cannot read.
  const hierarchyDescriptor = {
    format: "atlas-catalog-v1",
    role: "hierarchy",
    vendor: null,
  };
  const hierarchyBytes = Buffer.from("catalog: hierarchy\n");
  const hierarchy = await store.transaction((tx) =>
    tx.documents.createWithRevision({
      folderId: folders.secret.id,
      ownerId: olivia.actor.id,
      title: "Hierarchy",
      kind: "catalog-entry",
      visibility: "shared",
      catalogSource: hierarchyDescriptor,
      revision: {
        sourceBytes: hierarchyBytes,
        actorId: olivia.actor.id,
        valid: true,
        schemaVersion: "1",
        rendererVersion: CONTENT_RENDERER,
      },
      audit: {
        actorId: olivia.actor.id,
        action: "search-ranked.fixture",
        requestId: randomUUID(),
      },
    }),
  );
  const hierarchyId = hierarchy.document?.id ?? hierarchy.id;
  const { head_revision_id: hierarchyRevision } = await row(hierarchyId);
  const entry = { name: "lucide/cloud" };
  const catalogued = await store.transaction((tx) =>
    tx.documents.createWithRevision({
      folderId: folders.public.id,
      ownerId: olivia.actor.id,
      title: "Bladderwort survey",
      kind: "diagram",
      visibility: "shared",
      revision: {
        sourceBytes: Buffer.from(
          'diagram: "1"\ntitle: Bladderwort survey\nnodes:\n  - id: bladderwort-bed\n    title: Bladderwort bed\n    icon: catalog/lucide/cloud\n',
        ),
        actorId: olivia.actor.id,
        valid: true,
        schemaVersion: "1",
        rendererVersion: CONTENT_RENDERER,
        manifest: {
          version: 2,
          registrationSnapshot: {
            version: 1,
            complete: true,
            generation: "search-ranked",
            slots: [
              { descriptor: hierarchyDescriptor, documentId: hierarchyId },
            ],
          },
          catalogSnapshots: [
            {
              reference: "catalog/lucide/cloud",
              requestedReferences: ["catalog/lucide/cloud"],
              catalogEntry: entry,
              metadataHash: `sha256:${hashMetadata(entry)}`,
              adapterVersion: "atlas-catalog-v1",
              iconIndexHash: `sha256:${"a".repeat(64)}`,
              provenance: "managed-catalog",
              sources: [
                {
                  role: "hierarchy",
                  vendor: null,
                  documentId: hierarchyId,
                  revisionId: hierarchyRevision,
                  contentHash: `sha256:${sha(hierarchyBytes)}`,
                  authority: { type: "direct" },
                },
              ],
            },
          ],
        },
      },
      audit: {
        actorId: olivia.actor.id,
        action: "search-ranked.fixture",
        requestId: randomUUID(),
      },
    }),
  );
  const cataloguedId = catalogued.document?.id ?? catalogued.id;
  await publishDirectly(cataloguedId, "Bladderwort survey");
  // Beside them a published diagram Pat may open, so the page has a hit and
  // its facets are answered (item 2 drops them on an emptied page).
  const pond = await store.transaction((tx) =>
    tx.documents.createWithRevision({
      folderId: folders.public.id,
      ownerId: olivia.actor.id,
      title: "Bladderwort pond",
      kind: "diagram",
      visibility: "shared",
      revision: {
        sourceBytes: Buffer.from(
          'diagram: "1"\ntitle: Bladderwort pond\nnodes:\n  - id: pond\n    title: Pond\n',
        ),
        actorId: olivia.actor.id,
        valid: true,
        schemaVersion: "1",
        rendererVersion: CONTENT_RENDERER,
      },
      audit: {
        actorId: olivia.actor.id,
        action: "search-ranked.fixture",
        requestId: randomUUID(),
      },
    }),
  );
  const pondId = pond.document?.id ?? pond.id;
  await publishDirectly(pondId, "Bladderwort pond");
  await db.query(
    "INSERT INTO document_tags(document_id,label,position) VALUES($1,$2,$3)",
    [cataloguedId, "Mireland", 0],
  );
  // Dave reads the catalog file and the pinned part: he finds all three,
  // so the fixture is indexed and the policy lets a reader see them.
  const davesCatalogued = await search({ query: "bladderwort" }, dave);
  assert.deepEqual(
    davesCatalogued.items.map((hit) => hit.id).toSorted(),
    [cataloguedId, pinnedId, pondId].toSorted(),
  );
  // Pat: the scope keeps the pond alone (the other two reach parts he
  // cannot read), the policy keeps it, and the facets count the pond alone.
  const patsCatalogued = await search({ query: "bladderwort" });
  assert.deepEqual(
    patsCatalogued.items.map((hit) => hit.id),
    [pondId],
    "the page policy drops the pinned and the catalogued diagram",
  );
  assert.equal(patsCatalogued.stage, "all");
  assert.equal(patsCatalogued.counts.all, 1, "counts.all: the pond alone");
  assert.equal(patsCatalogued.counts.byKind.diagram, 1, "its kind too");
  const bucketed = (timeline) =>
    [...timeline.updated, ...timeline.created].reduce((a, n) => a + n, 0);
  assert.equal(
    bucketed(patsCatalogued.timeline),
    2,
    "the pond in one updated and one created bucket",
  );
  for (const tag of ["Fenland", "Mireland"])
    assert.ok(
      !patsCatalogued.tagCounts.some((entry) => entry.tag === tag),
      `${tag} is not counted`,
    );

  // Dave reads the pinned document: the correction finds it for him.
  const davesTypo = await search({ query: "quilwort" }, dave);
  assert.equal(davesTypo.stage, "corrected");
  assert.equal(davesTypo.corrected, "quillwort");
  assert.ok(davesTypo.items.some((hit) => hit.id === pinnedId));
  // Pat: the statement finds the publication in his scope, the policy
  // denies it, and the correction is never named.
  const patsTypo = await search({ query: "quilwort" });
  assert.equal(patsTypo.corrected, undefined, "no correction is shown");
  assert.equal(patsTypo.stage, "none");
  assert.deepEqual(patsTypo.items, []);
  assert.ok(!JSON.stringify(patsTypo).toLowerCase().includes("quillwort"));
  // DG-64 S3b: MCP find the same way. Pat's items are the pond alone, with
  // its evidence; the pinned and the catalogued diagram (readable folder,
  // unreadable part) are no item and lend no evidence; the typo names no
  // correction. Dave, who reads both parts, finds the pinned diagram.
  const patsFind = await find({ query: "bladderwort" });
  assert.deepEqual(
    patsFind.items.map((item) => item.id),
    [pondId],
  );
  assert.equal(typeof patsFind.items[0].match, "string");
  assert.doesNotMatch(JSON.stringify(patsFind.items), /quillwort/i);
  assert.ok(!JSON.stringify(patsFind.items).includes(pinnedId));
  assert.ok(!JSON.stringify(patsFind.items).includes(cataloguedId));
  const patsFindTypo = await find({ query: "quilwort" });
  assert.equal(patsFindTypo.corrected, undefined, "find names no correction");
  assert.deepEqual(patsFindTypo.items, []);
  const davesFind = await find({ query: "bladderwort" }, dave);
  const pinnedFound = davesFind.items.find((item) => item.id === pinnedId);
  assert.ok(pinnedFound, "the pinned diagram is Dave's to find");
  assert.equal(typeof pinnedFound.match, "string");

  // Fix round 1, item 1: a date-only `to` keeps its whole day; a document
  // whose matched text changed mid-day on that date is found.
  const d01Id = ids.get("d01");
  const { rows: d01Rows } = await db.query(
    "SELECT source,updated_at FROM document_search_text WHERE document_id=$1",
    [d01Id],
  );
  await db.query(
    "UPDATE document_search_text SET updated_at='2026-06-15T13:30:00Z' WHERE document_id=$1",
    [d01Id],
  );
  const sameDay = await search({
    query: "hybrid architecture",
    from: "2026-06-15",
    to: "2026-06-15",
  });
  assert.deepEqual(
    sameDay.items.map((hit) => corpusId(hit.id)),
    ["d01"],
    "a date-only to keeps its whole day",
  );
  const dayBefore = await search({
    query: "hybrid architecture",
    to: "2026-06-14",
  });
  assert.ok(!dayBefore.items.some((hit) => hit.id === d01Id));
  for (const r of d01Rows)
    await db.query(
      "UPDATE document_search_text SET updated_at=$3 WHERE document_id=$1 AND source=$2",
      [d01Id, r.source, r.updated_at],
    );

  // Item 5: objective jump answers the named hits only (tiers 0 to 2).
  const jump = await search({
    query: "hybrid architecture",
    objective: "jump",
  });
  assert.equal(jump.stage, "all");
  assert.ok(jump.items.some((hit) => hit.id === d01Id));
  assert.ok(jump.items.every((hit) => hit.tier <= 2));
  assert.ok(!jump.items.some((hit) => corpusId(hit.id) === "d02"));

  // Item 3: the store's bounded step on PostgreSQL: a statement past its
  // bound rolls the savepoint back, the transaction goes on, and both
  // settings are the transaction's own again, after a release too.
  const setting = async (tx) =>
    (
      await tx.query(
        "SELECT current_setting('statement_timeout') AS statement_timeout,current_setting('enable_seqscan') AS enable_seqscan",
      )
    ).rows[0];
  await store.read(async (tx) => {
    const own = await setting(tx);
    const inside = await tx.bounded(400, () => setting(tx));
    assert.deepEqual(inside, {
      finished: true,
      value: { statement_timeout: "400ms", enable_seqscan: "off" },
    });
    assert.deepEqual(await setting(tx), own, "restored after RELEASE");
    const slow = await tx.bounded(50, () => tx.query("SELECT pg_sleep(2)"));
    assert.deepEqual(slow, { finished: false });
    assert.deepEqual(await setting(tx), own, "restored after ROLLBACK TO");
    assert.equal((await tx.query("SELECT 1 AS one")).rows[0].one, 1);
  });

  // DG-515, step 2: a reference search's `target` leaves out the target and
  // every document that already includes it, directly or through another
  // document (a published chain outer -> includer -> target, beside a free
  // diagram), so no answered line makes an include cycle.
  async function sedgeDiagram(title, node, pin) {
    const bytes = Buffer.from(
      `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: ${node}\n    title: ${title} node\n`,
    );
    const created = await store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId: folders.public.id,
        ownerId: olivia.actor.id,
        title,
        kind: "diagram",
        visibility: "shared",
        revision: {
          sourceBytes: bytes,
          actorId: olivia.actor.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
          ...(pin
            ? {
                dependencies: [
                  {
                    kind: "diagram",
                    reference: `ws/parts/${pin.node}.yaml`,
                    documentId: pin.id,
                    revisionId: pin.revision,
                    contentHash: `sha256:${sha(pin.bytes)}`,
                    authority: { type: "direct" },
                  },
                ],
              }
            : {}),
        },
        audit: {
          actorId: olivia.actor.id,
          action: "search-ranked.fixture",
          requestId: randomUUID(),
        },
      }),
    );
    const id = created.document?.id ?? created.id;
    const { head_revision_id: revision } = await row(id);
    await publishDirectly(id, title);
    return { id, revision, bytes, node };
  }
  const sedgeTarget = await sedgeDiagram("Sedgewren target", "sedge-target");
  const sedgeIncluder = await sedgeDiagram(
    "Sedgewren includer",
    "sedge-includer",
    sedgeTarget,
  );
  const sedgeOuter = await sedgeDiagram(
    "Sedgewren outer",
    "sedge-outer",
    sedgeIncluder,
  );
  const sedgeFree = await sedgeDiagram("Sedgewren free", "sedge-free");
  const edges = await db.query(
    "SELECT source_document_id AS source,target_document_id AS target FROM reference_edges WHERE source_document_id=ANY($1::uuid[]) AND role='publication'",
    [[sedgeIncluder.id, sedgeOuter.id]],
  );
  assert.deepEqual(
    edges.rows.map((edge) => `${edge.source}>${edge.target}`).toSorted(),
    [
      `${sedgeIncluder.id}>${sedgeTarget.id}`,
      `${sedgeOuter.id}>${sedgeIncluder.id}`,
    ].toSorted(),
    "the fixture's chain is in the reference index",
  );
  const sedge = (target, who = pat) =>
    search(
      {
        query: "sedgewren",
        objective: "reference",
        partTypes: ["asset", "element"],
        target,
      },
      who,
    );
  const documentsOf = (page) => new Set(page.items.map((item) => item.id));
  const everySedge = documentsOf(await sedge(undefined));
  for (const doc of [sedgeTarget, sedgeIncluder, sedgeOuter, sedgeFree])
    assert.ok(everySedge.has(doc.id), "without a target every one is found");
  const intoTarget = documentsOf(await sedge(sedgeTarget.id));
  assert.ok(intoTarget.has(sedgeFree.id), "the free diagram stays");
  assert.ok(!intoTarget.has(sedgeTarget.id), "the target itself is left out");
  assert.ok(!intoTarget.has(sedgeIncluder.id), "a direct includer is left out");
  assert.ok(
    !intoTarget.has(sedgeOuter.id),
    "an includer through another document is left out",
  );
  const intoIncluder = documentsOf(await sedge(sedgeIncluder.id));
  assert.ok(intoIncluder.has(sedgeTarget.id), "what it includes stays");
  assert.ok(intoIncluder.has(sedgeFree.id));
  assert.ok(!intoIncluder.has(sedgeIncluder.id));
  assert.ok(!intoIncluder.has(sedgeOuter.id));
  // A target Pat cannot read (the secret part Dave reads) answers as a
  // missing one does: nothing found, nothing told.
  const unreadable = await sedge(hiddenId);
  assert.deepEqual(unreadable.items, []);
  assert.equal(unreadable.stage, "none");
  assert.deepEqual(unreadable, await sedge(randomUUID()));
  assert.ok(
    documentsOf(await sedge(hiddenId, dave)).has(sedgeFree.id),
    "a reader of the target finds the rest",
  );
  // `target` belongs to objective reference alone.
  const targetOnFind = await call(
    port,
    `/api/v1/search?${new URLSearchParams({ query: "sedgewren", target: sedgeTarget.id })}`,
    { Cookie: `__Host-atlas_session=${pat.token}` },
  );
  assert.equal(targetOnFind.status, 400, targetOnFind.body);

  // DG-515, step 3: `asset` answers whole documents of every pickable
  // kind, one item each without `part`, with the line the picker writes.
  for (const [query, corpusKey, line] of [
    ["lakehouse", "d03", "diagram"],
    ["deployment tiers", "d02", "include"],
    ["answers assistant", "d10", "product"],
    ["sovereign", "d04", "section"],
  ]) {
    const id = ids.get(corpusKey);
    const page = await search({
      query,
      objective: "reference",
      partTypes: "asset",
    });
    // DG-485: `asset` alone answers whole documents only, never a part
    // (before, it also answered every other part type: d10's card).
    assert.deepEqual(
      page.items.filter((item) => item.part !== undefined),
      [],
      `${corpusKey}: no part under asset alone`,
    );
    const whole = page.items.filter(
      (item) => item.id === id && item.part === undefined,
    );
    assert.equal(whole.length, 1, `${corpusKey}: one whole-document item`);
    assert.equal(whole[0].directive, `::${line}{ref="ws/${id}"}`, corpusKey);
  }

  // DG-514 (contract 3, section 3): the facets describe what the question
  // finds before the date range, whichever stage finds it.
  const NO_DAYS = { from: "2001-01-01", to: "2001-01-02" };
  // (a) A range that keeps nothing still answers the stage, no items and the
  // timeline the question has without the range; the tag counts come too.
  await t.test(
    "DG-514 (a): a range that keeps nothing keeps the stage and its facets",
    async () => {
      const unranged = await search({ query: "architecture" });
      assert.ok(unranged.items.length > 0);
      for (const dateField of ["updated", "created"]) {
        const empty = await search({
          query: "architecture",
          dateField,
          ...NO_DAYS,
        });
        assert.deepEqual(empty.items, [], dateField);
        assert.equal(empty.stage, "all", `(a) ${dateField}: the stage stays`);
        assert.deepEqual(
          empty.timeline,
          unranged.timeline,
          `(a) ${dateField}: the timeline of the question before the range`,
        );
        assert.equal(empty.counts?.all, 0, `(a) ${dateField}: none inside`);
        assert.ok(
          Array.isArray(empty.tagCounts),
          `(a) ${dateField}: tag counts`,
        );
      }
      // find answers the same: the same timeline, and a hint that the range
      // holds nothing.
      const foundEmpty = await find({
        query: "architecture",
        timeline: true,
        ...NO_DAYS,
      });
      assert.deepEqual(foundEmpty.items, []);
      assert.equal(foundEmpty.stage, "all");
      assert.equal(foundEmpty.hint, FIND_HINTS.emptyRange);
      assert.deepEqual(
        foundEmpty.timeline,
        (await find({ query: "architecture", timeline: true })).timeline,
        "(a) find: the timeline of the question before the range",
      );
    },
  );

  // (b) A range never moves the ladder on: an old diagram holds the word
  // whole, a recent one holds it inside a longer word. A range that keeps
  // only the recent one answers stage `all` with no items, not stage
  // `infix` with the recent one and another timeline.
  await t.test(
    "DG-514 (b): a range never moves the ladder to another stage",
    async () => {
      const fernIds = [];
      for (const [title, node] of [
        ["Ferncastle survey", "ferncastle-bed"],
        ["Megaferncastlequay plan", "megaferncastlequay-yard"],
      ]) {
        const created = await store.transaction((tx) =>
          tx.documents.createWithRevision({
            folderId: folders.public.id,
            ownerId: olivia.actor.id,
            title,
            kind: "diagram",
            visibility: "shared",
            revision: {
              sourceBytes: Buffer.from(
                `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: ${node}\n    title: ${title}\n`,
              ),
              actorId: olivia.actor.id,
              valid: true,
              schemaVersion: "1",
              rendererVersion: CONTENT_RENDERER,
            },
            audit: {
              actorId: olivia.actor.id,
              action: "search-ranked.fixture",
              requestId: randomUUID(),
            },
          }),
        );
        const id = created.document?.id ?? created.id;
        fernIds.push(id);
        await publishDirectly(id, title);
      }
      const [oldFern, newFern] = fernIds;
      await db.query("BEGIN");
      await db.query("SET LOCAL session_replication_role = replica");
      for (const [id, days] of [
        [oldFern, 400],
        [newFern, 2],
      ]) {
        const updated = new Date(now - days * DAY);
        await db.query(
          "UPDATE documents SET created_at=$2,updated_at=$3 WHERE id=$1",
          [id, new Date(updated.getTime() - 30 * DAY), updated],
        );
        await db.query(
          "UPDATE document_search_text SET updated_at=$2 WHERE document_id=$1",
          [id, updated],
        );
      }
      await db.query("COMMIT");
      const fern = await search({ query: "ferncastle" });
      assert.equal(fern.stage, "all");
      assert.deepEqual(
        fern.items.map((hit) => hit.id),
        [oldFern],
      );
      const lastMonth = { from: new Date(now - 30 * DAY).toISOString() };
      const fernRanged = await search({ query: "ferncastle", ...lastMonth });
      assert.equal(
        fernRanged.stage,
        "all",
        "(b) the range does not move the stage",
      );
      assert.deepEqual(fernRanged.items, []);
      assert.deepEqual(
        fernRanged.timeline,
        fern.timeline,
        "(b) the timeline of the stage the question answers without the range",
      );
      // Without the whole word anywhere, stage `infix` still answers.
      const infixOnly = await search({ query: "ferncastleq" });
      assert.equal(infixOnly.stage, "infix");
      assert.deepEqual(
        infixOnly.items.map((hit) => hit.id),
        [newFern],
      );
    },
  );

  // (c) The timeline counts per kind on the same axis: each kind's series
  // sums to that kind's count, so a kind tab's bars sum to the tab's count.
  await t.test("DG-514 (c): the timeline counts per kind", async () => {
    const cloud = await search({ query: "cloud" });
    const kinds = Object.keys(cloud.counts.byKind);
    assert.ok(kinds.length >= 2, `(c) several kinds: ${kinds}`);
    assert.deepEqual(
      Object.keys(cloud.timeline.byKind ?? {}).sort(),
      kinds.sort(),
      "(c) a series per kind",
    );
    const total = (series) => series.reduce((a, b) => a + b, 0);
    for (const kind of kinds)
      for (const date of ["updated", "created"]) {
        const series = cloud.timeline.byKind[kind][date];
        assert.equal(series.length, cloud.timeline[date].length);
        assert.equal(
          total(series),
          cloud.counts.byKind[kind],
          `(c) the ${kind} ${date} series sums to the ${kind} count`,
        );
      }
    // The kinds add up to the whole, bucket by bucket; a range changes none.
    for (const date of ["updated", "created"])
      cloud.timeline[date].forEach((n, i) =>
        assert.equal(
          kinds.reduce(
            (a, kind) => a + cloud.timeline.byKind[kind][date][i],
            0,
          ),
          n,
          `(c) ${date}[${i}]`,
        ),
      );
    assert.deepEqual(
      (await search({ query: "cloud", ...NO_DAYS })).timeline,
      cloud.timeline,
    );
    // find (no `kind`: every kind but stories, `documentKindsFor("any")`)
    // returns the route's timeline for the same kinds, series per kind too.
    const routeAny = await search({
      query: "cloud",
      kinds: documentKindsFor("any"),
    });
    assert.ok(Object.keys(routeAny.timeline.byKind).length >= 1);
    assert.deepEqual(
      (await find({ query: "cloud", timeline: true })).timeline,
      routeAny.timeline,
      "(c) find: the same timeline and series per kind",
    );
  });

  // A5: while the part index is not built, the old path answers with
  // `indexed: false` and no stage.
  await db.query("UPDATE search_index_state SET parts_built_at=NULL");
  const old = await search({ query: "hybrid architecture" });
  assert.equal(old.indexed, false);
  assert.equal(old.stage, undefined);
  assert.ok(old.items.some((hit) => hit.id === ids.get("d01")));
  // Item 7: the old path takes `tags` as its `tag:` terms.
  const oldAll = await search({ query: "architecture" });
  assert.equal(oldAll.indexed, false);
  assert.ok(
    oldAll.items.some((hit) => !["d01", "d09"].includes(corpusId(hit.id))),
  );
  const oldOps = await search({ query: "architecture", tags: "oPs" });
  assert.equal(oldOps.indexed, false);
  assert.ok(oldOps.items.some((hit) => hit.id === d01Id));
  assert.ok(
    oldOps.items.every((hit) => ["d01", "d09"].includes(corpusId(hit.id))),
  );
  await db.query("UPDATE search_index_state SET parts_built_at=now()");
  assert.equal((await search({ query: "hybrid" })).indexed, true);
});
