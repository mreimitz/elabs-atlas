// DG-323 deliverable B (fold and freeze; RS-27 concept §3.3, §3.6 and §7) through the composed
// and mounted managed server on PostgreSQL, over the DG-178 design changes (migrations 035 and
// 050) a tenant made before migration 082: a replaced and a retired release piece.
//
// - Migration 082 freezes the four DG-178 tables: every insert is refused, the rows stay.
// - Every /api/catalog/design write answers 409 design-moved, "Design changes now go through
//   Design", for an administrator and anyone else alike; nothing is written.
// - The reads stay: before the fold from the frozen rows, read-only (editable false).
// - The fold (design-fold.mjs, run by the starter delivery after the release designs are
//   seeded) writes both effects into the default theme's artwork as a published minor, records
//   its marker once, and folding again changes nothing.
// - After the fold the reads answer from the default theme: the catalog, the served picture and
//   MCP's document_validate keep the replaced picture and the retired piece; a later theme
//   publication (a change made in Design) is what the reads then show.
// - A fold interrupted after its save resumes that draft at the next start, whichever
//   administrator the next start acts as.
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { randomUUID } from "node:crypto";
import { createHash, randomUUID as uuid } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import pg from "pg";
import * as oidc from "openid-client";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { eligibilityVersion } from "../../server/managed/directory.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { MIGRATION_FILES } from "./migration-expectations.mjs";
import { stageStarterContent } from "../build-managed.mjs";
import YAML from "yaml";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import {
  DESIGN_FOLD_SUMMARY,
  foldDesignArtwork,
  foldedArtwork,
  foldedThemeText,
} from "../../server/managed/design-fold.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import {
  readStarterDesigns,
  seedStarterDesigns,
} from "../../server/managed/starter-seed.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { DESIGN_SLUGS } from "../../server/managed/design-catalog.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { flowAdapter } from "../../server/managed/routes/mcp.mjs";
import {
  configInput,
  groupId,
  identityHarness,
  tenantId,
} from "../tests/helpers/identity-harness.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const ORIGIN = configInput.origin;
const repoRoot = new URL("../../", import.meta.url);
const [REPLACED, RETIRED] = DESIGN_SLUGS;
const RED = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="red"/></svg>',
);
const REVISION = createHash("sha256").update(RED).digest("hex");
const MOVED = "Design changes now go through Design";
const cursorKeys = `it:${Buffer.alloc(32, 7).toString("base64url")}`;
const long = { absoluteSessionMs: 6 * 3600000, idleSessionMs: 6 * 3600000 };

function call(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks);
          const text = raw.toString();
          resolve({
            status: res.statusCode,
            headers: res.headers,
            raw,
            body: text,
            json: text.startsWith("{") ? JSON.parse(text) : undefined,
          });
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

test("DG-323: the DG-178 changes fold into the default theme; the tables freeze and every write is refused", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_design_changes_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  // The database stops at schema 81 (before the freeze), where the tenant's DG-178 changes are
  // written as the retired services wrote them; then it migrates to the current schema.
  const prefixDirectory = await mkdtemp(join(tmpdir(), "atlas-design-fold-"));
  t.after(() => rm(prefixDirectory, { recursive: true, force: true }));
  const FREEZE = MIGRATION_FILES.indexOf("082-design-fold-freeze.sql");
  assert.ok(FREEZE > 0);
  for (const file of MIGRATION_FILES.slice(0, FREEZE))
    await writeFile(
      join(prefixDirectory, file),
      await readFile(
        new URL(`../../server/managed/migrations/${file}`, import.meta.url),
      ),
    );
  await migrateManaged({
    connectionString: url.href,
    ssl: false,
    directory: prefixDirectory,
  });
  const before = new pg.Client({ connectionString: url.href });
  await before.connect();
  const formerAdmin = randomUUID();
  await before.query(
    "INSERT INTO subjects(id,tenant_id,object_id,display_name) VALUES($1,$2,$3,'Former admin')",
    [formerAdmin, tenantId, randomUUID()],
  );
  await before.query(
    "INSERT INTO hosted_design_seeds(tenant_id,slug) SELECT $1, unnest($2::text[])",
    [tenantId, [...DESIGN_SLUGS]],
  );
  await before.query(
    "INSERT INTO hosted_design_art(id,tenant_id,slug,media_type,image_bytes,revision,undoes,actor_id) VALUES($1,$2,$3,'image/svg+xml',$4,$5,NULL,$6)",
    [randomUUID(), tenantId, REPLACED, RED, REVISION, formerAdmin],
  );
  await before.query(
    "INSERT INTO hosted_design_pieces(id,tenant_id,slug,entry,media_type,image_bytes,revision,undoes,actor_id) VALUES($1,$2,$3,NULL,NULL,NULL,NULL,NULL,$4)",
    [randomUUID(), tenantId, RETIRED, formerAdmin],
  );
  await before.end();
  await migrateManaged({ connectionString: url.href, ssl: false });
  const pgStore = createPostgresStore({
    connectionString: url.href,
    ssl: false,
  });
  // The identity harness reads the commit count to check each sign-in commits once.
  const state = { commits: 0 };
  const store = {
    state,
    read: (fn) => pgStore.read(fn),
    ready: () => pgStore.ready(),
    transaction: async (fn, options) => {
      const result = await pgStore.transaction(fn, options);
      state.commits++;
      return result;
    },
  };
  const dir = await mkdtemp(join(tmpdir(), "atlas-design-changes-"));
  t.after(async () => {
    await pgStore.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(dir, { recursive: true, force: true });
  });
  await buildManagedEngine({ outDir: dir });
  const engine = await import(
    pathToFileURL(join(dir, "content-engine.mjs")).href
  );

  const h = identityHarness({ input: long, store });
  const adminGroup = randomUUID();
  const people = new Map();
  const directory = {
    operationTimeoutMs: 1000,
    async ready() {
      return true;
    },
    async inspect(objectId) {
      const id = objectId.toLowerCase();
      const person = people.get(id);
      if (!person) throw new IdentityError("authentication-required");
      const groupIds = [...person.groupIds].sort(),
        verifiedAt = Date.now();
      return {
        tenantId,
        objectId: id,
        displayName: person.displayName,
        groupIds,
        eligible: true,
        complete: true,
        identityVersion: eligibilityVersion(h.config, id, groupIds),
        verifiedAt,
        expiresAt: verifiedAt + h.config.evidenceMaxAgeMs,
      };
    },
    async inspectGroup() {
      throw new IdentityError("identity-unavailable");
    },
  };
  const logs = [];
  const composed = composeManagedServices({
    logger: (entry) => logs.push(entry),
    services: {
      store: null,
      identity: { ...configInput, ...long },
      cursorKeys,
    },
    seams: {
      store,
      directory,
      loadEngine: () => engine,
      catalogVersionCheckMs: 0,
      administratorEvidence: createGroupAdministratorEvidence({
        tenantId,
        groupObjectId: adminGroup,
      }),
      oidcConfigurationFactory: (config) =>
        oidc.discovery(
          new URL(config.issuer),
          config.clientId,
          {
            client_secret: config.clientSecret,
            id_token_signed_response_alg: "RS256",
          },
          oidc.ClientSecretPost(config.clientSecret),
          { [oidc.customFetch]: h.transport },
        ),
    },
  });
  t.after(() => composed.close());
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies: composed.dependencies,
    logger: () => {},
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  const port = server.address().port;

  const identity = composed.dependencies.identity;
  async function employee(displayName, groupIds = [groupId]) {
    const person = { objectId: randomUUID(), displayName };
    people.set(person.objectId, { displayName, groupIds });
    const login = await identity.beginLogin({ returnPath: "/" });
    h.controls.claims = { oid: person.objectId, sub: person.objectId };
    const attempt = h.callbackFor(login);
    const result = await identity.completeLogin({
      callbackUrl: attempt.callbackUrl,
      bindingToken: attempt.bindingToken,
    });
    return { token: result.cookies[0].value, csrf: result.cookies[1].value };
  }
  const get = (who, path) =>
    call(port, path, {
      headers: who ? { Cookie: `__Host-atlas_session=${who.token}` } : {},
    });
  const send = (who, method, path, body) => {
    const text = JSON.stringify(body);
    return call(port, path, {
      method,
      headers: {
        Cookie: `__Host-atlas_session=${who.token}`,
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
  };
  const gail = await employee("Gail Admin", [groupId, adminGroup]);
  const bob = await employee("Bob");
  const actorOf = (who) => identity.authenticate({ sessionToken: who.token });
  const gailActor = await actorOf(gail);
  const bobActor = await actorOf(bob);
  const deps = composed.dependencies;
  const catalog = deps.catalog;
  const designState = async (who) => {
    const read = await get(who, "/api/catalog/design");
    assert.equal(read.status, 200, read.body);
    return read.json;
  };
  /** Both effects, as the reads and the catalog show them. */
  async function bothEffects(where) {
    for (const who of [gail, bob]) {
      const state = await designState(who);
      assert.deepEqual(
        state.pieces.map((p) => [p.slug, p.revision, p.mediaType]),
        [[REPLACED, REVISION, "image/svg+xml"]],
        where,
      );
      assert.deepEqual(
        state.retired.map((p) => p.slug),
        [RETIRED],
        where,
      );
      assert.deepEqual(state.added, [], where);
      assert.equal(state.editable, false, where);
      assert.ok(
        state.pieces.every((p) => p.canUndo === false),
        where,
      );
    }
    const art = await get(
      bob,
      `/api/catalog/design-art/${REPLACED}/${REVISION}.svg`,
    );
    assert.equal(art.status, 200, where);
    assert.match(art.body, /fill="red"/, where);
    const all = await catalog.readAll({ actor: bobActor, scope: "mine" });
    const names = all.design.entries.map((e) => e.name);
    assert.ok(!names.includes(`design/${RETIRED}`), where);
    const replaced = all.design.entries.find(
      (e) => e.name === `design/${REPLACED}`,
    );
    assert.equal(
      replaced?.src,
      `/api/catalog/design-art/${REPLACED}/${REVISION}.svg`,
      where,
    );
  }
  assert.equal((await get(null, "/api/catalog/design")).status, 401);
  await bothEffects("before the fold");
  // DG-569: a frozen picture belongs to its slug; its hash under another slug is not found.
  const artAt = (slug, hash) =>
    get(bob, `/api/catalog/design-art/${slug}/${hash}.svg`);
  assert.equal((await artAt(RETIRED, REVISION)).status, 404);

  // DG-338: the design state is version first. Every input moves the tenant's design
  // generation to a value never seen before; the tag stays the SHA-256 of the state's JSON, so
  // a 304 means what it meant (DG-279): the state the caller holds is the state now.
  const generation = () =>
    store.read((tx) => tx.designChanges.generation({ tenantId }));
  const generations = [];
  const moved = async (where) => {
    const value = await generation();
    assert.match(value, /^[a-f0-9]{64}$/, where);
    assert.ok(!generations.includes(value), `${where}: a new generation`);
    generations.push(value);
  };
  const ask = (who, tag) =>
    call(port, "/api/catalog/design", {
      headers: {
        Cookie: `__Host-atlas_session=${who.token}`,
        ...(tag ? { "If-None-Match": tag } : {}),
      },
    });
  /** The state's tag now; that tag then answers 304 from the generation alone. */
  const tagNow = async (where) => {
    const full = await ask(bob);
    assert.equal(full.status, 200, where);
    const tag = full.headers.etag;
    assert.equal(
      tag,
      `"${createHash("sha256").update(full.raw).digest("hex")}"`,
      where,
    );
    for (const who of [bob, gail]) {
      const same = await ask(who, tag);
      assert.equal(same.status, 304, where);
      assert.equal(same.raw.length, 0, where);
      assert.equal(same.headers.etag, tag, where);
      assert.equal(same.headers["cache-control"], "no-store", where);
    }
    assert.deepEqual(
      await catalog.readDesign({ actor: bobActor, ifNoneMatch: tag }),
      { etag: tag, state: null },
      `${where}: the 304 skips the state`,
    );
    return tag;
  };
  /** `tag` is no longer current: a full 200 under another tag. */
  const stale = async (tag, where) => {
    const full = await ask(bob, tag);
    assert.equal(full.status, 200, where);
    assert.notEqual(full.headers.etag, tag, where);
  };
  /** The state did not change although its generation moved: `tag` still answers 304. */
  const unchanged = async (tag, where) => {
    const same = await ask(gail, tag);
    assert.equal(same.status, 304, where);
    assert.equal(await tagNow(where), tag, where);
  };
  await moved("before the fold");
  const unfolded = await tagNow("before the fold");
  assert.equal((await ask(bob, '"other"')).status, 200);
  assert.equal((await get(null, "/api/catalog/design")).status, 401);

  // Every write is refused with the stable code and the exact message, whoever sends it.
  const svg = `data:image/svg+xml;base64,${RED.toString("base64")}`;
  for (const who of [gail, bob])
    for (const [method, path, body] of [
      ["PUT", "/api/catalog/design/art", { slug: REPLACED, data: svg }],
      ["PUT", "/api/catalog/design/art", { slug: REPLACED, data: null }],
      [
        "PUT",
        "/api/catalog/design/layout",
        { design: "whitepaper", placements: [] },
      ],
      ["POST", "/api/catalog/design/piece", { name: "Moon", data: svg }],
      ["POST", "/api/catalog/design/retire", { slug: REPLACED }],
      ["POST", "/api/catalog/design/undo", { target: "piece", key: RETIRED }],
      ["POST", "/api/catalog/design/undo", { target: "art", key: REPLACED }],
    ]) {
      const refused = await send(who, method, path, body);
      assert.equal(refused.status, 409, `${path} ${refused.body}`);
      assert.equal(refused.json.code, "design-moved", path);
      // The managed error shape is exactly {error, code, requestId}: the message is `error`.
      assert.equal(refused.json.error, MOVED, path);
    }

  // The freeze: every insert into the four tables is refused, whoever writes; the rows stay.
  const counts = async () =>
    (
      await store.read((tx) =>
        tx.query(
          "SELECT (SELECT count(*) FROM hosted_design_art) AS art,(SELECT count(*) FROM hosted_design_pieces) AS pieces,(SELECT count(*) FROM hosted_design_layouts) AS layouts,(SELECT count(*) FROM hosted_design_seeds) AS seeds",
        ),
      )
    ).rows[0];
  assert.deepEqual(await counts(), {
    art: "1",
    pieces: "1",
    layouts: "0",
    seeds: String(DESIGN_SLUGS.length),
  });
  for (const [sql, values] of [
    [
      "INSERT INTO hosted_design_art(id,tenant_id,slug,media_type,image_bytes,revision,undoes,actor_id) VALUES($1,$2,$3,NULL,NULL,NULL,NULL,$4)",
      [uuid(), tenantId, REPLACED, gailActor.id],
    ],
    [
      "INSERT INTO hosted_design_pieces(id,tenant_id,slug,entry,media_type,image_bytes,revision,undoes,actor_id) VALUES($1,$2,$3,NULL,NULL,NULL,NULL,NULL,$4)",
      [uuid(), tenantId, REPLACED, gailActor.id],
    ],
    [
      "INSERT INTO hosted_design_layouts(id,tenant_id,design_id,placements,undoes,actor_id) VALUES($1,$2,'whitepaper',NULL,NULL,$3)",
      [uuid(), tenantId, gailActor.id],
    ],
    [
      "INSERT INTO hosted_design_seeds(tenant_id,slug) VALUES($1,'new-piece')",
      [tenantId],
    ],
  ])
    await assert.rejects(
      store.transaction(async (tx) => {
        tx.write();
        await tx.query(sql, values);
      }),
      // The store reports a database failure as a StoreError; the refusal itself is its cause.
      (error) =>
        error?.cause?.code === "42501" &&
        /go through Design/.test(error?.cause?.message),
      sql,
    );
  assert.equal((await counts()).art, "1");

  // The fold, as the starter delivery runs it: the release designs first (the default theme),
  // then the fold, once.
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const out = join(dir, "starter-content");
  await stageStarterContent({ from: repoRoot.pathname, outDir: out });
  const seeded = await seedStarterDesigns({
    store,
    tenantId,
    directory,
    administratorEvidence,
    actor: gailActor,
    designs: await readStarterDesigns(out),
  });
  assert.equal(seeded.themesPublished, true);
  // The release designs (documents, publications, first defaults) move the generation; the
  // state still comes from the frozen rows until the fold, so the tag holds.
  await moved("after the release designs");
  await unchanged(unfolded, "after the release designs");
  const fold = () =>
    foldDesignArtwork({
      store,
      tenantId,
      administratorEvidence,
      actor: gailActor,
    });
  const folded = await fold();
  assert.equal(folded.result, "folded", JSON.stringify(folded));
  await moved("after the fold");
  await stale(unfolded, "after the fold");
  const foldedTag = await tagNow("after the fold");
  const marker = (
    await store.read((tx) =>
      tx.query(
        "SELECT f.theme_document_id,f.theme_publication_id,convert_from(r.source_bytes,'UTF8') AS text,d.publication_id FROM design_artwork_folds f JOIN publications p ON p.id=f.theme_publication_id JOIN revisions r ON r.id=p.revision_id JOIN documents d ON d.id=f.theme_document_id WHERE f.tenant_id=$1",
        [tenantId],
      ),
    )
  ).rows;
  assert.equal(marker.length, 1);
  assert.equal(marker[0].theme_publication_id, marker[0].publication_id);
  const theme = YAML.parse(marker[0].text);
  assert.equal(theme.theme, "corporate");
  assert.equal(theme.version, "1.1.0");
  assert.deepEqual(theme.artwork[REPLACED], {
    image: `sha256:${REVISION}`,
    format: "svg",
  });
  assert.equal(theme.artwork[RETIRED], null);
  await bothEffects("after the fold");

  // MCP's document_validate flags a decoration naming the retired piece, not the replaced one.
  const validate = createManagedTools({
    reads: deps.reads,
    writes: deps.writes,
    history: deps.history,
    deletions: deps.deletions,
    personal: deps.personal,
    proposals: deps.proposals,
    moves: deps.moves,
    catalog,
    references: deps.references,
    flow: flowAdapter({ loadEngine: async () => engine }),
  }).find((tool) => tool.name === "document_validate");
  const piecesText = [
    "# Pictures {#s-pic}",
    "",
    `::decoration{ref=design/${RETIRED}}`,
    "",
    `::decoration{ref=design/${REPLACED}}`,
    "",
  ].join("\n");
  const checked = await validate.run({
    actor: bobActor,
    args: { text: piecesText },
    requestId: uuid(),
  });
  assert.deepEqual(
    checked.diagnostics
      .filter((d) => d.code === "bad-ref")
      .map((d) => piecesText.slice(d.range[0], d.range[1])),
    [`design/${RETIRED}`],
  );

  // Folding again changes nothing: the marker is there; it is immutable.
  const publications = async () =>
    (
      await store.read((tx) =>
        tx.query(
          "SELECT count(*) AS n FROM publications WHERE document_id=$1",
          [marker[0].theme_document_id],
        ),
      )
    ).rows[0].n;
  const published = await publications();
  assert.deepEqual(await fold(), { result: "existing" });
  assert.equal(await publications(), published);
  await assert.rejects(
    store.transaction(async (tx) => {
      tx.write();
      await tx.query("DELETE FROM design_artwork_folds");
    }),
  );

  // A change made in Design (a theme publication bringing the retired piece back): the reads
  // follow the theme, not the frozen rows.
  const settings = { store, tenantId, clock: Date.now };
  const content = createContentServices({ ...settings, administratorEvidence });
  const review = createReviewServices({ ...settings, administratorEvidence });
  const doc = await store.read((tx) =>
    tx.documents.get(marker[0].theme_document_id),
  );
  const next = YAML.parse(marker[0].text);
  delete next.artwork[RETIRED];
  next.version = "1.2.0";
  await content.save({
    actor: gailActor,
    documentId: doc.id,
    input: {
      expectedRevisionId: doc.headRevisionId,
      yaml: YAML.stringify(next),
      schemaVersion: "1",
      summary: "Bring the piece back.",
      reviewBasePublicationId: doc.publicationId,
    },
    ifMatch: aggregateEtag({
      tenantId,
      kind: "document",
      id: doc.id,
      version: doc.version,
    }),
    requestId: uuid(),
  });
  // A new head of the default theme moves the generation; the state reads publications only.
  await moved("after a new theme head");
  await unchanged(foldedTag, "after a new theme head");
  const head = (await store.read((tx) => tx.documents.get(doc.id)))
    .headRevisionId;
  const proposal = await review.submit({
    actor: gailActor,
    input: {
      targetDocumentId: doc.id,
      submittedDocumentId: doc.id,
      submittedRevisionId: head,
      expectedPublicationId: doc.publicationId,
      summary: "Bring the piece back.",
    },
    requestId: uuid(),
  });
  const current = await review.proposal({
    actor: gailActor,
    proposalId: proposal.id,
  });
  await review.approve({
    actor: gailActor,
    proposalId: proposal.id,
    input: {
      expectedPublicationId: doc.publicationId,
      submittedRevisionId: head,
      comment: "Approved.",
    },
    ifMatch: current.etag,
    idempotencyKey: uuid(),
    requestId: uuid(),
  });
  const after = await designState(bob);
  assert.deepEqual(after.retired, []);
  assert.deepEqual(
    after.pieces.map((p) => [p.slug, p.revision]),
    [[REPLACED, REVISION]],
  );
  await moved("after the theme publication");
  await stale(foldedTag, "after the theme publication");
  const publishedTag = await tagNow("after the theme publication");
  // A default chosen again (the same theme): a new design_defaults row moves the generation.
  await store.transaction(async (tx) => {
    await tx.designRecords.insertDefault({
      tenantId,
      kind: "theme",
      documentId: doc.id,
      actorId: gailActor.id,
      requestId: uuid(),
    });
  });
  await moved("after a default chosen again");
  await unchanged(publishedTag, "after a default chosen again");
  // The default theme to the trash and back: each moves the generation (the document's version);
  // the state without a default theme differs, and back again it is the same state, same tag.
  const trashAndBack = async (step) =>
    store.transaction(
      async (tx) => {
        const current = await tx.documents.get(doc.id, true);
        await tx.documents[step]({
          id: doc.id,
          expectedVersion: current.version,
          audit: {
            actorId: gailActor.id,
            action:
              step === "softDelete" ? "document.delete" : "document.restore",
            requestId: uuid(),
          },
        });
      },
      { policyMutation: true },
    );
  await trashAndBack("softDelete");
  await moved("after the default theme went to the trash");
  await stale(publishedTag, "after the default theme went to the trash");
  await tagNow("after the default theme went to the trash");
  await trashAndBack("restoreDeleted");
  await moved("after the default theme came back");
  assert.equal(await tagNow("after the default theme came back"), publishedTag);
  // DG-682: a default counts only inside the Design area, so moving only a folder changes the
  // state: the theme's own row stays as it is, and the generation moves with the folder's.
  const themes = (
    await store.read((tx) =>
      tx.query("SELECT folder_id FROM documents WHERE id=$1", [doc.id]),
    )
  ).rows[0].folder_id;
  const fixture = () => ({
    actorId: gailActor.id,
    action: "fixture",
    requestId: uuid(),
  });
  const newFolder = (name, parentId) =>
    store.transaction(
      (tx) =>
        tx.folders.create({
          name,
          parentId,
          tenantId,
          ownerIds: [gailActor.id],
          grants: [
            {
              role: "folder-owner",
              principal: {
                tenantId,
                type: "user",
                objectId: gailActor.objectId,
              },
            },
          ],
          accessMode: parentId === null ? "restricted" : "inherited",
          audit: fixture(),
        }),
      { policyMutation: true },
    );
  const holder = await newFolder("Holds the default theme", themes),
    elsewhere = await newFolder("Outside Design", null);
  await store.transaction(
    async (tx) => {
      const { version } = await tx.documents.get(doc.id);
      await tx.documents.move({
        id: doc.id,
        expectedVersion: version,
        folderId: holder.id,
        audit: fixture(),
      });
    },
    { policyMutation: true },
  );
  await moved("after the default theme moved into a folder");
  await unchanged(publishedTag, "after the default theme moved into a folder");
  const themeVersion = async () =>
    (await store.read((tx) => tx.documents.get(doc.id))).version;
  const standing = await themeVersion();
  const moveHolder = (parentId) =>
    store.transaction(
      async (tx) => {
        const { version } = await tx.folders.get(holder.id);
        await tx.folders.move({
          id: holder.id,
          expectedVersion: version,
          parentId,
          audit: fixture(),
        });
      },
      { policyMutation: true },
    );
  await moveHolder(elsewhere.id);
  await moved("after only the folder left the Design area");
  await stale(publishedTag, "after only the folder left the Design area");
  await tagNow("after only the folder left the Design area");
  await moveHolder(themes);
  await moved("after only the folder came back");
  assert.equal(await tagNow("after only the folder came back"), publishedTag);
  assert.equal(await themeVersion(), standing, "the theme itself never moved");
  const again = await catalog.readAll({ actor: bobActor, scope: "mine" });
  assert.ok(
    again.design.entries.some((e) => e.name === `design/${RETIRED}`),
    "the theme brought it back",
  );

  // DG-569: the fold names the frozen picture by its hash and copies no bytes, so the picture
  // still answers under its own slug only.
  assert.equal((await artAt(RETIRED, REVISION)).status, 404);
  const own = await artAt(REPLACED, REVISION);
  assert.equal(own.status, 200, own.body);
  assert.deepEqual(own.raw, RED);
  // A frozen row whose bytes are not its hash's (the database checks only the hash's shape)
  // is never served, and one log line names it. Written past the freeze in this test only.
  const mismatched = "c".repeat(64);
  const raw = new pg.Client({ connectionString: url.href });
  await raw.connect();
  try {
    await raw.query("BEGIN");
    await raw.query("SET LOCAL session_replication_role = replica");
    await raw.query(
      "INSERT INTO hosted_design_art(id,tenant_id,slug,media_type,image_bytes,revision,undoes,actor_id) VALUES($1,$2,$3,'image/svg+xml',$4,$5,NULL,$6)",
      [randomUUID(), tenantId, REPLACED, RED, mismatched, formerAdmin],
    );
    await raw.query("COMMIT");
  } finally {
    await raw.end();
  }
  const mismatches = () =>
    logs.filter((entry) => entry.event === "design-art-mismatch");
  assert.deepEqual(mismatches(), []);
  assert.equal((await artAt(REPLACED, mismatched)).status, 404);
  assert.deepEqual(mismatches(), [
    { event: "design-art-mismatch", slug: REPLACED, expected: mismatched },
  ]);
  assert.equal((await artAt(REPLACED, REVISION)).status, 200);
});

/** A theme text a person would publish next: another version, without the fold's changes. */
const nextVersion = (text) => {
  assert.match(text, /^version: /m);
  return text.replace(/^version: .*$/m, "version: 9.0.0");
};

/**
 * A tenant with one frozen change, its release designs seeded and published, and the fold
 * interrupted just after its save: `first`, an administrator, holds the fold's text as the
 * theme's unpublished head, exactly as the fold's own save leaves it.
 */
async function interruptedFold(t) {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_design_resume_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  const prefix = await mkdtemp(join(tmpdir(), "atlas-design-resume-"));
  const freeze = MIGRATION_FILES.indexOf("082-design-fold-freeze.sql");
  assert.ok(freeze > 0);
  for (const file of MIGRATION_FILES.slice(0, freeze))
    await writeFile(
      join(prefix, file),
      await readFile(
        new URL(`../../server/managed/migrations/${file}`, import.meta.url),
      ),
    );
  await migrateManaged({
    connectionString: url.href,
    ssl: false,
    directory: prefix,
  });
  const before = new pg.Client({ connectionString: url.href });
  await before.connect();
  const formerAdmin = randomUUID();
  await before.query(
    "INSERT INTO subjects(id,tenant_id,object_id,display_name) VALUES($1,$2,$3,'Former admin')",
    [formerAdmin, tenantId, randomUUID()],
  );
  await before.query(
    "INSERT INTO hosted_design_art(id,tenant_id,slug,media_type,image_bytes,revision,undoes,actor_id) VALUES($1,$2,$3,'image/svg+xml',$4,$5,NULL,$6)",
    [randomUUID(), tenantId, REPLACED, RED, REVISION, formerAdmin],
  );
  await before.end();
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const dir = await mkdtemp(join(tmpdir(), "atlas-design-resume-out-"));
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(prefix, { recursive: true, force: true });
    await rm(dir, { recursive: true, force: true });
  });
  const now = Date.now();
  const adminGroup = randomUUID();
  const evidence = new Map();
  const administrator = async (displayName) => {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
        csrfHash: createHash("sha256").update(randomUUID()).digest("hex"),
        absoluteExpiresAt: new Date(now + 3600000),
        idleExpiresAt: new Date(now + 3600000),
      }),
    );
    const actor = {
      ...subject,
      eligible: true,
      complete: true,
      groupIds: [adminGroup],
      verifiedAt: now - 1,
      expiresAt: now + 600000,
      writableUntil: now + 600000,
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
  };
  const first = await administrator("Fay First");
  const next = await administrator("Nia Next");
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
  const out = join(dir, "starter-content");
  await stageStarterContent({ from: repoRoot.pathname, outDir: out });
  const seeded = await seedStarterDesigns({
    store,
    tenantId,
    directory,
    administratorEvidence,
    actor: first,
    designs: await readStarterDesigns(out),
  });
  assert.equal(seeded.themesPublished, true);

  const facts = await store.read(async (tx) => {
    const doc = await tx.documents.get(
      (await tx.designRecords.defaults(tenantId)).theme,
    );
    const [publication] = await tx.designRecords.publications([
      doc.publicationId,
    ]);
    return {
      doc,
      publication,
      published: (
        await tx.designRecords.revisionTexts([publication.revisionId])
      ).get(publication.revisionId),
      overrides: foldedArtwork({
        pieceRows: await tx.designChanges.pieceRows({ tenantId }),
        artRows: await tx.designChanges.artRows({ tenantId }),
      }),
    };
  });
  const text = foldedThemeText(facts.published, facts.overrides);
  assert.ok(text, "the frozen change has something to fold");
  const content = createContentServices({
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence,
  });
  await content.save({
    actor: first,
    documentId: facts.doc.id,
    input: {
      expectedRevisionId: facts.doc.headRevisionId,
      yaml: text,
      schemaVersion: "1",
      summary: "Design changes folded into the theme.",
      reviewBasePublicationId: facts.doc.publicationId,
    },
    ifMatch: aggregateEtag({
      tenantId,
      kind: "document",
      id: facts.doc.id,
      version: facts.doc.version,
    }),
    requestId: uuid(),
  });
  const draft = await store.read((tx) => tx.documents.get(facts.doc.id));
  assert.notEqual(draft.headRevisionId, facts.doc.headRevisionId);
  const fold = (actor, logger) =>
    foldDesignArtwork({
      store,
      tenantId,
      administratorEvidence,
      actor,
      ...(logger ? { logger } : {}),
    });
  /** Every revision of the theme since the publication the fold started from, oldest first. */
  const revisionsSince = async () =>
    (
      await db.query(
        "SELECT r.actor_id,convert_from(r.source_bytes,'UTF8') AS text FROM revisions r WHERE r.document_id=$1 AND r.created_at>(SELECT created_at FROM revisions WHERE id=$2) ORDER BY r.created_at,r.id",
        [facts.doc.id, facts.publication.revisionId],
      )
    ).rows;
  /** The theme's live publication: its text and who wrote that revision. */
  const live = async () =>
    (
      await db.query(
        "SELECT r.id AS revision_id,r.actor_id,convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN publications p ON p.id=d.publication_id JOIN revisions r ON r.id=p.revision_id WHERE d.id=$1",
        [facts.doc.id],
      )
    ).rows[0];
  const markerOf = async () =>
    (
      await db.query(
        "SELECT actor_id,theme_publication_id FROM design_artwork_folds WHERE tenant_id=$1",
        [tenantId],
      )
    ).rows;
  const review = createReviewServices({
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence,
  });
  /** The interruption between submit and approve: `actor` proposes the theme's head. */
  const submitted = async (actor, summary = DESIGN_FOLD_SUMMARY) => {
    const head = await store.read((tx) => tx.documents.get(facts.doc.id));
    return review.submit({
      actor,
      input: {
        targetDocumentId: facts.doc.id,
        submittedDocumentId: facts.doc.id,
        submittedRevisionId: head.headRevisionId,
        expectedPublicationId: facts.doc.publicationId,
        summary,
      },
      requestId: uuid(),
    });
  };
  /** `actor` saves `yaml`, by default the fold's text again, as a fold they started would. */
  const savedAgain = async (actor, yaml = text) => {
    const head = await store.read((tx) => tx.documents.get(facts.doc.id));
    await content.save({
      actor,
      documentId: facts.doc.id,
      input: {
        expectedRevisionId: head.headRevisionId,
        yaml,
        schemaVersion: "1",
        summary: DESIGN_FOLD_SUMMARY,
        reviewBasePublicationId: facts.doc.publicationId,
      },
      ifMatch: aggregateEtag({
        tenantId,
        kind: "document",
        id: facts.doc.id,
        version: head.version,
      }),
      requestId: uuid(),
    });
    return store.read((tx) => tx.documents.get(facts.doc.id));
  };
  /** The fold's read of its open proposal on the theme, with the fold's own summary. */
  const openFoldProposal = ({ revisionId, publicationId }) =>
    store.read((tx) =>
      tx.designChanges.openFoldProposal({
        documentId: facts.doc.id,
        revisionId,
        publicationId,
        summary: DESIGN_FOLD_SUMMARY,
      }),
    );
  /** `actor` answers proposal `proposalId` as a reviewer does. */
  const decided = async (actor, proposalId, decision) => {
    const open = await review.proposal({ actor, proposalId });
    return review.decide({
      actor,
      proposalId,
      input: { decision, comment: "Not this." },
      ifMatch: open.etag,
      requestId: uuid(),
    });
  };
  /** `actor` approves proposal `proposalId` as a reviewer does. */
  const approved = async (actor, proposalId) => {
    const open = await review.proposal({ actor, proposalId });
    return review.approve({
      actor,
      proposalId,
      input: {
        expectedPublicationId: open.value.expectedPublicationId,
        submittedRevisionId: open.value.submittedRevisionId,
        comment: "Reviewed.",
      },
      ifMatch: open.etag,
      idempotencyKey: uuid(),
      requestId: uuid(),
    });
  };
  /** Every proposal against the publication the fold started from, oldest first. */
  const proposalsOf = async () =>
    (
      await db.query(
        "SELECT id,status,author_id,decision_actor_id,submitted_revision_id FROM proposals WHERE target_document_id=$1 AND expected_publication_id=$2 ORDER BY created_at,id",
        [facts.doc.id, facts.doc.publicationId],
      )
    ).rows;
  /** Every proposal still open for the theme, whatever its base. */
  const openProposals = async () =>
    (
      await db.query(
        "SELECT id FROM proposals WHERE target_document_id=$1 AND status='submitted' ORDER BY created_at,id",
        [facts.doc.id],
      )
    ).rows.map((row) => row.id);
  return {
    first,
    next,
    text,
    draft,
    fold,
    revisionsSince,
    live,
    markerOf,
    submitted,
    savedAgain,
    proposalsOf,
    openProposals,
    openFoldProposal,
    decided,
    approved,
  };
}

test("DG-323: a fold interrupted after its save is resumed by the administrator who saved it", async (t) => {
  const { first, text, draft, fold, revisionsSince, live, markerOf } =
    await interruptedFold(t);
  const resumed = await fold(first);
  assert.equal(resumed.result, "folded", JSON.stringify(resumed));
  // Nothing is written twice: the draft itself is published.
  assert.deepEqual(await revisionsSince(), [{ actor_id: first.id, text }]);
  const publication = await live();
  assert.equal(publication.revision_id, draft.headRevisionId);
  assert.equal(publication.text, text);
  assert.deepEqual(
    (await markerOf()).map((row) => row.actor_id),
    [first.id],
  );
});

test("DG-323: a fold interrupted after its save is finished by another administrator, not refused at every start", async (t) => {
  const { first, next, text, draft, fold, revisionsSince, live, markerOf } =
    await interruptedFold(t);
  const resumed = await fold(next);
  assert.equal(resumed.result, "folded", JSON.stringify(resumed));
  // A proposal's revision must be its proposer's own: the same text, saved again as theirs.
  assert.deepEqual(await revisionsSince(), [
    { actor_id: first.id, text },
    { actor_id: next.id, text },
  ]);
  const publication = await live();
  assert.notEqual(publication.revision_id, draft.headRevisionId);
  assert.equal(publication.actor_id, next.id);
  assert.equal(publication.text, text);
  assert.deepEqual(
    (await markerOf()).map((row) => row.actor_id),
    [next.id],
  );
  // The next start finds the marker, whoever it acts as.
  assert.deepEqual(await fold(first), { result: "existing" });
});

test("DG-323: a fold interrupted between its submit and approval approves that proposal, leaving none open", async (t) => {
  const {
    first,
    text,
    draft,
    fold,
    submitted,
    revisionsSince,
    live,
    markerOf,
    proposalsOf,
    openProposals,
  } = await interruptedFold(t);
  const proposal = await submitted(first);
  assert.deepEqual(await openProposals(), [proposal.id]);
  const resumed = await fold(first);
  assert.equal(resumed.result, "folded", JSON.stringify(resumed));
  assert.deepEqual(await proposalsOf(), [
    {
      id: proposal.id,
      status: "approved",
      author_id: first.id,
      decision_actor_id: first.id,
      submitted_revision_id: draft.headRevisionId,
    },
  ]);
  assert.deepEqual(await openProposals(), []);
  assert.deepEqual(await revisionsSince(), [{ actor_id: first.id, text }]);
  assert.equal((await live()).revision_id, draft.headRevisionId);
  assert.deepEqual(
    (await markerOf()).map((row) => row.actor_id),
    [first.id],
  );
  assert.deepEqual(await fold(first), { result: "existing" });
});

test("DG-323: another administrator approves the fold's open proposal rather than proposing again", async (t) => {
  const {
    first,
    next,
    text,
    draft,
    fold,
    submitted,
    revisionsSince,
    live,
    markerOf,
    proposalsOf,
    openProposals,
  } = await interruptedFold(t);
  const proposal = await submitted(first);
  const resumed = await fold(next);
  assert.equal(resumed.result, "folded", JSON.stringify(resumed));
  assert.deepEqual(await proposalsOf(), [
    {
      id: proposal.id,
      status: "approved",
      author_id: first.id,
      decision_actor_id: next.id,
      submitted_revision_id: draft.headRevisionId,
    },
  ]);
  assert.deepEqual(await openProposals(), []);
  assert.deepEqual(await revisionsSince(), [{ actor_id: first.id, text }]);
  assert.equal((await live()).revision_id, draft.headRevisionId);
  assert.deepEqual(
    (await markerOf()).map((row) => row.actor_id),
    [next.id],
  );
});

test("DG-323: the fold's open proposal is the one from the publication it folds into", async (t) => {
  const { first, submitted, openFoldProposal, draft } =
    await interruptedFold(t);
  const proposal = await submitted(first);
  assert.equal(
    await openFoldProposal({
      revisionId: draft.headRevisionId,
      publicationId: draft.publicationId,
    }),
    proposal.id,
  );
  // The same revision and words, proposed from another publication than the theme's current one:
  // approving it would be refused, so the fold must not take it for its own.
  assert.equal(
    await openFoldProposal({
      revisionId: draft.headRevisionId,
      publicationId: randomUUID(),
    }),
    null,
  );
});

// DG-228 D5, ruled for the fold: the fold honours a reviewer. A proposal a person rejected or sent
// back is not proposed again at the next start, by the administrator who saved it or by another.
for (const [decision, status] of [
  ["reject", "rejected"],
  ["request-changes", "changes-requested"],
  ["withdraw", "withdrawn"],
])
  test(`DG-323: a fold proposal ${status} stays decided: the fold waits, proposes nothing, and a publication of the theme ends the wait`, async (t) => {
    const {
      first,
      next,
      text,
      draft,
      fold,
      submitted,
      decided,
      revisionsSince,
      live,
      markerOf,
      proposalsOf,
      openProposals,
      approved,
    } = await interruptedFold(t);
    const before = (await live()).revision_id;
    const proposal = await submitted(first);
    await decided(first, proposal.id, decision);
    const untouched = async () => {
      assert.deepEqual(
        (await proposalsOf()).map((row) => [row.id, row.status]),
        [[proposal.id, status]],
      );
      assert.deepEqual(await openProposals(), []);
      assert.deepEqual(await revisionsSince(), [{ actor_id: first.id, text }]);
      assert.equal((await live()).revision_id, before);
      assert.deepEqual(await markerOf(), []);
    };
    const logs = [];
    assert.deepEqual(await fold(first, (entry) => logs.push(entry)), {
      result: "waiting",
      reason: "decided",
    });
    assert.deepEqual(
      logs.map(({ event, result, reason }) => [event, result, reason]),
      [["design-fold", "waiting", "decided"]],
    );
    await untouched();
    // Another administrator's start, which would save the text as their own revision.
    assert.deepEqual(await fold(next), {
      result: "waiting",
      reason: "decided",
    });
    await untouched();

    // How it ends: the administrator who wrote the draft proposes it again, and a person
    // approves it. The theme then carries the changes, so the fold records its marker alone.
    const again = await submitted(
      first,
      "The frozen design changes, reviewed.",
    );
    await approved(next, again.id);
    assert.equal((await live()).revision_id, draft.headRevisionId);
    const finished = await fold(next);
    assert.equal(finished.result, "nothing", JSON.stringify(finished));
    assert.deepEqual(
      (await markerOf()).map((row) => row.actor_id),
      [next.id],
    );
    assert.equal((await live()).revision_id, draft.headRevisionId);
  });

// The decision outlives its draft: once the administrator discards the fold's text by publishing
// something else, the theme still lacks the changes and the fold does not propose them over it.
test("DG-323: a fold proposal rejected before a later publication is not proposed again from that publication", async (t) => {
  const {
    first,
    next,
    fold,
    submitted,
    decided,
    approved,
    savedAgain,
    live,
    markerOf,
    openProposals,
  } = await interruptedFold(t);
  const rejected = await submitted(first);
  await decided(first, rejected.id, "reject");
  const elsewhere = await savedAgain(next, nextVersion((await live()).text));
  const theirs = await submitted(next, "A person's change.");
  await approved(first, theirs.id);
  assert.equal((await live()).revision_id, elsewhere.headRevisionId);
  assert.deepEqual(await fold(first), { result: "waiting", reason: "decided" });
  assert.deepEqual(await openProposals(), []);
  assert.deepEqual(await markerOf(), []);
  assert.equal((await live()).revision_id, elsewhere.headRevisionId);
});

// The fold's rule names its own proposals and the head: a person's rejected proposal with other
// words, of a draft that is no longer the head, says nothing about the fold.
test("DG-323: a person's proposal rejected before a later publication does not stop the fold", async (t) => {
  const { first, next, fold, submitted, decided, approved, live, savedAgain } =
    await interruptedFold(t);
  const ownWords = await submitted(first, "My own change.");
  await decided(first, ownWords.id, "reject");
  // While that revision is the head, its decision holds whatever its words.
  assert.deepEqual(await fold(first), { result: "waiting", reason: "decided" });
  const elsewhere = await savedAgain(next, nextVersion((await live()).text));
  const theirs = await submitted(next, "A person's change.");
  await approved(first, theirs.id);
  assert.equal((await live()).revision_id, elsewhere.headRevisionId);
  const folded = await fold(first);
  assert.equal(folded.result, "folded", JSON.stringify(folded));
});

test("DG-323: the fold approves only its own proposal of the current head, and leaves any other open", async (t) => {
  const person = await interruptedFold(t);
  // A person proposed the same head with their own words: their proposal, not the fold's.
  const theirs = await person.submitted(person.first, "My own change.");
  const folded = await person.fold(person.first);
  assert.equal(folded.result, "folded", JSON.stringify(folded));
  const rows = await person.proposalsOf();
  assert.equal(rows.length, 2);
  assert.equal(rows.find((row) => row.id === theirs.id).status, "submitted");
  assert.deepEqual(await person.openProposals(), [theirs.id]);
});

test("DG-323: the fold does not approve its earlier proposal once the head has moved on", async (t) => {
  const moved = await interruptedFold(t);
  const earlier = await moved.submitted(moved.first);
  const head = await moved.savedAgain(moved.next);
  const folded = await moved.fold(moved.next);
  assert.equal(folded.result, "folded", JSON.stringify(folded));
  assert.equal((await moved.live()).revision_id, head.headRevisionId);
  const rows = await moved.proposalsOf();
  assert.equal(rows.length, 2);
  assert.equal(rows.find((row) => row.id === earlier.id).status, "submitted");
});

test("DG-337: a tenant's design pieces and art rows in one read deep-equal the two reads it replaced", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_design_rows_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  // The rows are written before the freeze (schema 81), as the retired
  // services wrote them; then the database migrates to the current schema.
  const prefix = await mkdtemp(join(tmpdir(), "atlas-design-rows-"));
  const freeze = MIGRATION_FILES.indexOf("082-design-fold-freeze.sql");
  assert.ok(freeze > 0);
  for (const file of MIGRATION_FILES.slice(0, freeze))
    await writeFile(
      join(prefix, file),
      await readFile(
        new URL(`../../server/managed/migrations/${file}`, import.meta.url),
      ),
    );
  await migrateManaged({
    connectionString: url.href,
    ssl: false,
    directory: prefix,
  });
  const before = new pg.Client({ connectionString: url.href });
  await before.connect();
  const formerAdmin = randomUUID(),
    otherTenant = randomUUID(),
    otherAdmin = randomUUID();
  await before.query(
    "INSERT INTO subjects(id,tenant_id,object_id,display_name) VALUES($1,$2,$3,'Former admin'),($4,$5,$6,'Other admin')",
    [
      formerAdmin,
      tenantId,
      randomUUID(),
      otherAdmin,
      otherTenant,
      randomUUID(),
    ],
  );
  // Per tenant: a replaced picture and its undo, an added piece (entry,
  // picture) and a retired one that undoes it; the other tenant's rows
  // must not appear.
  const write = async (tenant, actor) => {
    const art = randomUUID(),
      piece = randomUUID();
    await before.query(
      "INSERT INTO hosted_design_art(id,tenant_id,slug,media_type,image_bytes,revision,undoes,actor_id) VALUES($1,$2,$3,'image/svg+xml',$4,$5,NULL,$6)",
      [art, tenant, REPLACED, RED, REVISION, actor],
    );
    await before.query(
      "INSERT INTO hosted_design_pieces(id,tenant_id,slug,entry,media_type,image_bytes,revision,undoes,actor_id) VALUES($1,$2,'dg337-added',$3::jsonb,'image/svg+xml',$4,$5,NULL,$6)",
      [
        piece,
        tenant,
        JSON.stringify({ name: "Added", size: 2 }),
        RED,
        REVISION,
        actor,
      ],
    );
    await before.query(
      "INSERT INTO hosted_design_art(id,tenant_id,slug,media_type,image_bytes,revision,undoes,actor_id) VALUES($1,$2,$3,NULL,NULL,NULL,$4,$5)",
      [randomUUID(), tenant, REPLACED, art, actor],
    );
    await before.query(
      "INSERT INTO hosted_design_pieces(id,tenant_id,slug,entry,media_type,image_bytes,revision,undoes,actor_id) VALUES($1,$2,$3,NULL,NULL,NULL,NULL,$4,$5)",
      [randomUUID(), tenant, RETIRED, piece, actor],
    );
  };
  await write(tenantId, formerAdmin);
  await write(otherTenant, otherAdmin);
  await before.end();
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  t.after(async () => {
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(prefix, { recursive: true, force: true });
  });
  const merged = await store.read((tx) =>
    tx.designChanges.piecesAndArtRows({ tenantId }),
  );
  const separate = await store.read(async (tx) => ({
    pieces: await tx.designChanges.pieceRows({ tenantId }),
    art: await tx.designChanges.artRows({ tenantId }),
  }));
  assert.deepEqual(merged, separate);
  assert.equal(merged.pieces.length, 2);
  assert.equal(merged.art.length, 2);
  assert.ok(merged.pieces.some((p) => p.entry?.name === "Added"));
});
