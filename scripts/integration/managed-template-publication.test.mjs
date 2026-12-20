import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import YAML from "yaml";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { corporate } from "../tests/helpers/presentation-brand.mjs";
import {
  contractFromManifest,
  parseTemplate,
} from "../../server/managed/story-template.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * DG-222-D: the version rules of publishing a brand template, the migration report of a major
 * publication and the presentation contract route, on PostgreSQL through the real managed server
 * and composition.
 *
 * - Approval (`POST /api/v1/proposals/{id}/approve`) of a `story-template` proposal runs
 *   the shared `checkPublication` rules: a removed layout published as minor is 422
 *   `validation-failed` naming the layout, and nothing is written; the same change as major is
 *   201; an added layout as minor is 201; a version not greater is refused; a second document
 *   publishing a taken template name is refused.
 * - A major publication's 201 carries `migrationReport`: every shared Presentation following the
 *   template (naming it without a pinned version) that the approver may read, with its
 *   diagnostics under the new version. A pinned Presentation and one the approver cannot read
 *   are not listed. A minor publication carries none.
 * - `GET /api/v1/story-contract?template=&version=` serves the derived contract of the
 *   highest (or the exact) readable version; unknown, unreadable and unpublished versions are
 *   the same 404, a bad query 400.
 */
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
const NAME = "house-brand";

async function serve(t, dependencies) {
  const dir = await mkdtemp(
    join(tmpdir(), "atlas-managed-template-publication-"),
  );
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
    let responded = false;
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        responded = true;
        const parts = [];
        res.on("data", (chunk) => parts.push(chunk));
        res.on("end", () => {
          const bytes = Buffer.concat(parts);
          const json = /^application\/json/.test(
            res.headers["content-type"] ?? "",
          );
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: bytes.toString(),
            json: json && bytes.length ? JSON.parse(bytes) : undefined,
          });
        });
      },
    );
    // The server may answer (413, a refusal) before it has read the whole body.
    req.on("error", (error) =>
      error.code === "EPIPE" || error.code === "ECONNRESET"
        ? undefined
        : reject(error),
    );
    // A connection closed without any response fails the call instead of leaving it pending.
    req.on("close", () => {
      if (!responded)
        reject(new Error(`${method} ${path}: closed without a response`));
    });
    req.end(body);
  });
}

function assertError(response, status, code) {
  assert.equal(response.status, status, response.body);
  assert.deepEqual(Object.keys(response.json), ["error", "code", "requestId"]);
  assert.equal(response.json.code, code);
  assert.equal(response.headers["cache-control"], "no-store");
}

test("brand template publication: version rules, migration report and contract on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_template_publication_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    FRESH_MIGRATION,
  );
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
  const adminGroup = randomUUID();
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
    stranger = await employee("Stranger");
  const restricted = (folderName, folderOwner, members) =>
    store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          audit: {
            actorId: folderOwner.actor.id,
            action: "template-publication.fixture",
            requestId: randomUUID(),
          },
          name: folderName,
          ownerIds: [folderOwner.actor.id],
          accessMode: "restricted",
        });
        for (const [who, role] of [[folderOwner, "folder-owner"], ...members])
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
  const brand = await restricted("Brand", owner, [[author, "contributor"]]);
  const hidden = await restricted("Hidden", stranger, []);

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
  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    seams: {
      store,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory,
      administratorEvidence,
      createContentServices: (config) =>
        createContentServices({ ...config, ...compatibility }),
      createReviewServices: (config) =>
        createReviewServices({ ...config, ...compatibility }),
    },
  });
  t.after(() => composed.close());
  // DG-228 D3: the composed adapter also carries the six template version reads and the
  // review story choice, in this order; DG-326 adds a design's impact report, DG-547 what
  // proposing a theme package draft would publish, DG-552 what proposed designs look like.
  assert.deepEqual(Object.keys(composed.dependencies.presentationContracts), [
    "contract",
    "publicationContract",
    "proposalContract",
    "proposalReview",
    "setReviewStories",
    "storyPanel",
    "migrationDetail",
    "draftPreview",
    "setDesignSamples",
    "packageBump",
    "draftPackage",
    "draftImpact",
    "designImpact",
    "designPreview",
  ]);
  const settings = {
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence,
    ...compatibility,
  };
  const content = createContentServices(settings);
  const review = createReviewServices(settings);
  const port = await serve(t, {
    ...composed.dependencies,
    identity: {
      ...composed.dependencies.identity,
      authenticateUnsafe(input) {
        return unsafeThenAuthenticate(this, input);
      },
      authenticate: async ({ sessionToken }) => {
        const actor = actors.get(sessionToken);
        if (!actor) throw new IdentityError("authentication-required");
        return actor;
      },
    },
  });

  const headers = (who, extra = {}) => ({
    Cookie: `__Host-atlas_session=${who.token}`,
    Origin: ORIGIN,
    "X-CSRF-Token": who.csrf,
    ...extra,
  });
  const counts = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM documents) AS documents,(SELECT count(*)::int FROM revisions) AS revisions,(SELECT count(*)::int FROM publications) AS publications,(SELECT count(*)::int FROM proposals WHERE status='approved') AS approved,(SELECT count(*)::int FROM audit) AS audit",
      )
    ).rows[0];
  const record = (id) =>
    store.read((tx) =>
      tx.readModels.documents.getProjectionRecord({ tenantId, id }),
    );
  const docEtag = (d) =>
    aggregateEtag({ tenantId, kind: "document", id: d.id, version: d.version });

  // The manifests: the corporate starter renamed, every value read from the starter file.
  const base = {
    ...(await corporate()),
    template: NAME,
    version: "1.0.0",
  };
  const manifest = (version, change = () => {}) => {
    const next = structuredClone(base);
    next.version = version;
    change(next);
    return YAML.stringify(next);
  };
  // The layout goes with every kind outline that starts a story on it: a template naming a
  // layout it does not define is invalid and its save is refused.
  const withoutSection = (m) => {
    delete m.layouts.section;
    delete m.parts.section;
    for (const kind of Object.values(m.kinds ?? {}))
      kind.outline = kind.outline?.filter((layout) => layout !== "section");
  };

  const createTemplate = async (who, title, yaml) =>
    (
      await content.createTemplate({
        actor: who.actor,
        folderId: brand.id,
        title,
        manifest: yaml,
        requestId: randomUUID(),
      })
    ).value;
  // No service creates a Presentation yet (DG-227's story verb write will), so the fixture
  // stores them through the store's repository, as a later save would leave them.
  const presentation = (who, folderId, title, text) =>
    store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId,
        ownerId: who.actor.id,
        title,
        kind: "story",
        visibility: "shared",
        revision: {
          sourceBytes: Buffer.from(text),
          actorId: who.actor.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: "fixture",
        },
        audit: {
          actorId: who.actor.id,
          action: "template-publication.fixture",
          requestId: randomUUID(),
        },
      }),
    );
  const save = async (who, documentId, yaml) => {
    const d = await record(documentId);
    return content.save({
      actor: who.actor,
      documentId,
      input: {
        expectedRevisionId: d.headRevisionId,
        yaml,
        schemaVersion: "1",
        summary: "Next version",
        reviewBasePublicationId: d.publicationId ?? null,
      },
      ifMatch: docEtag(d),
      requestId: randomUUID(),
    });
  };
  const propose = async (who, documentId) => {
    const d = await record(documentId);
    return review.submit({
      actor: who.actor,
      input: {
        targetDocumentId: documentId,
        submittedDocumentId: documentId,
        submittedRevisionId: d.headRevisionId,
        expectedPublicationId: d.publicationId ?? null,
        summary: "Template version",
      },
      requestId: randomUUID(),
    });
  };
  const approve = async (who, proposal, key = randomUUID()) => {
    const current = await call(port, `/api/v1/proposals/${proposal.id}`, {
      headers: headers(who),
    });
    assert.equal(current.status, 200, current.body);
    return call(port, `/api/v1/proposals/${proposal.id}/approve`, {
      method: "POST",
      headers: headers(who, {
        "Content-Type": "application/json",
        "If-Match": current.headers.etag,
        "Idempotency-Key": key,
      }),
      body: JSON.stringify({
        expectedPublicationId: proposal.expectedPublicationId,
        submittedRevisionId: proposal.submittedRevisionId,
        comment: "Approved.",
      }),
    });
  };
  const publish = async (documentId, yaml) => {
    if (yaml) await save(author, documentId, yaml);
    return approve(owner, await propose(author, documentId));
  };
  const contract = (who, query) =>
    call(port, `/api/v1/story-contract?${query}`, {
      headers: headers(who),
    });

  const hasLayout = (response, id) =>
    response.json.contract.layouts.some((layout) => layout.id === id);

  // First publication: 1.0.0, no report.
  const template = await createTemplate(
    author,
    "House brand",
    manifest("1.0.0"),
  );
  const first = await publish(template.id);
  assert.equal(first.status, 201, first.body);
  assert.equal(first.json.kind, "story-template");
  assert.equal("migrationReport" in first.json, false);

  // The contract of the only version, readable by the template folder's members. DG-321 D2
  // (RS-27 concept §3.5) adds the template's effective theme; managed-theme-resolution checks
  // its values and reader scope.
  const served = await contract(author, `template=${NAME}`);
  assert.equal(served.status, 200, served.body);
  assert.deepEqual(Object.keys(served.json), [
    "template",
    "version",
    "publicationId",
    "documentId",
    "contract",
    "theme",
  ]);
  assert.equal(served.json.template, NAME);
  assert.equal(served.json.version, "1.0.0");
  assert.equal(served.json.publicationId, first.json.id);
  assert.equal(served.json.documentId, template.id);
  assert.ok(hasLayout(served, "section"));
  assert.equal(served.headers["cache-control"], "no-store");
  // DG-287: the route was GET /api/v1/presentation-contract; it is renamed
  // without an alias, so the old path answers as an unknown route does
  // (404), for the same reader and query. The new one serves, field for
  // field, the contract the published manifest compiles to, derived here
  // from the manifest text this test wrote, not from any route. Only each
  // icon set's icons come from the content engine's catalog inventory, so
  // those are compared without them.
  const { manifest: published, diagnostics } = parseTemplate(manifest("1.0.0"));
  assert.deepEqual(diagnostics, []);
  const expected = contractFromManifest(published);
  assert.deepEqual(expected.template, { name: NAME, version: "1.0.0" });
  const withoutIcons = (value) => ({ ...value, icons: null });
  assert.deepEqual(withoutIcons(served.json.contract), withoutIcons(expected));
  const setsWithoutIcons = (value) =>
    value.icons.sets.map((set) => ({ ...set, icons: null }));
  assert.deepEqual(
    setsWithoutIcons(served.json.contract),
    setsWithoutIcons(expected),
  );
  assert.deepEqual(
    Object.keys(served.json.contract.icons),
    Object.keys(expected.icons),
  );
  const unknownRoute = await call(
    port,
    `/api/v1/no-such-route?template=${NAME}`,
    {
      headers: headers(author),
    },
  );
  const oldPath = await call(
    port,
    `/api/v1/presentation-contract?template=${NAME}`,
    { headers: headers(author) },
  );
  // The old path is gone: it answers exactly like a path that never existed (the managed
  // server refuses every unmatched /api path the same way, without naming its routes).
  assert.notEqual(oldPath.status, 200, oldPath.body);
  assert.equal(oldPath.status, unknownRoute.status, oldPath.body);
  assert.equal(oldPath.json?.code, unknownRoute.json?.code, oldPath.body);
  assert.equal("contract" in (oldPath.json ?? {}), false);
  const again = await contract(author, `template=${NAME}&version=1.0.0`);
  assert.equal(again.status, 200, again.body);
  assert.deepEqual(again.json, served.json);

  // Presentations following the template: one the approver reads, one pinned to 1.0.0, one in a
  // folder the approver cannot see.
  const deck = (title, pin = "") =>
    `---\nkind: customer-pitch\ntemplate: ${NAME}\n${pin}title: ${title}\ncustomer: Example\n---\n\n--- {#s-a layout=section}\n# ${title}\n`;
  const following = await presentation(
    author,
    brand.id,
    "Follows",
    deck("Follows"),
  );
  await presentation(
    author,
    brand.id,
    "Pinned",
    deck("Pinned", "template-version: 1.0.0\n"),
  );
  await presentation(stranger, hidden.id, "Unseen", deck("Unseen"));

  // A removed layout published as minor: refused naming the layout, nothing written.
  await save(author, template.id, manifest("1.1.0", withoutSection));
  const narrowed = await propose(author, template.id);
  const before = await counts();
  const refused = await approve(owner, narrowed);
  assertError(refused, 422, "validation-failed");
  // DG-228 D3 (owner rule): the sentence says what sort of entry went, never its id.
  assert.match(refused.json.error, /removes or narrows a layout\./);
  assert.doesNotMatch(refused.json.error, /section/);
  assert.match(refused.json.error, /major/);
  assert.deepEqual(await counts(), before);

  // A version not greater than the current one: refused.
  await save(author, template.id, manifest("1.0.0", withoutSection));
  const notGreater = await approve(owner, await propose(author, template.id));
  assertError(notGreater, 422, "validation-failed");
  assert.match(notGreater.json.error, /1\.0\.0/);
  assert.deepEqual((await counts()).publications, before.publications);

  // The same removal as major: accepted, with the migration report.
  const major = await publish(template.id, manifest("2.0.0", withoutSection));
  assert.equal(major.status, 201, major.body);
  const report = major.json.migrationReport;
  assert.ok(report, major.body);
  assert.equal(report.template, NAME);
  assert.equal(report.version, "2.0.0");
  assert.equal(report.previousVersion, "1.0.0");
  assert.equal(report.complete, true);
  assert.deepEqual(
    report.stories.map((p) => [p.documentId, p.title]),
    [[following.id, "Follows"]],
  );
  const [listed] = report.stories;
  assert.equal(listed.revisionId, (await record(following.id)).headRevisionId);
  assert.equal(listed.valid, false);
  assert.ok(
    listed.diagnostics.some((d) => d.code === "L-002"),
    JSON.stringify(listed.diagnostics),
  );

  // The contract now serves 2.0.0 by default and 1.0.0 when asked; an unpublished version, an
  // unknown template and a reader without access are the same 404; a bad query is 400.
  const latest = await contract(author, `template=${NAME}`);
  assert.equal(latest.status, 200, latest.body);
  assert.equal(latest.json.version, "2.0.0");
  assert.equal(latest.json.publicationId, major.json.id);
  assert.equal(hasLayout(latest, "section"), false);
  const pinned = await contract(author, `template=${NAME}&version=1.0.0`);
  assert.equal(pinned.status, 200, pinned.body);
  assert.equal(pinned.json.publicationId, first.json.id);
  assert.ok(hasLayout(pinned, "section"));
  assertError(
    await contract(author, `template=${NAME}&version=1.1.0`),
    404,
    "not-found",
  );
  assertError(
    await contract(author, "template=no-such-brand"),
    404,
    "not-found",
  );
  assertError(await contract(stranger, `template=${NAME}`), 404, "not-found");
  assertError(
    await contract(author, "template=House_Brand"),
    400,
    "invalid-request",
  );
  assertError(
    await contract(author, `template=${NAME}&version=two`),
    400,
    "invalid-request",
  );
  assertError(await contract(author, "version=1.0.0"), 400, "invalid-request");
  assertError(
    await contract(author, `template=${NAME}&extra=1`),
    400,
    "invalid-request",
  );

  // An added layout as minor: accepted, no report.
  const minor = await publish(
    template.id,
    manifest("2.1.0", (m) => {
      withoutSection(m);
      m.layouts.divider = structuredClone(base.layouts.section);
    }),
  );
  assert.equal(minor.status, 201, minor.body);
  assert.equal("migrationReport" in minor.json, false);

  // A second document publishing the taken name: refused, nothing published.
  const rival = await createTemplate(author, "Rival", manifest("9.0.0"));
  const settled = await counts();
  const taken = await approve(owner, await propose(author, rival.id));
  assertError(taken, 422, "validation-failed");
  // DG-228 D3 (owner rule): the sentence says the name is taken, never which name.
  assert.match(taken.json.error, /already publishes this template's name\./);
  assert.doesNotMatch(taken.json.error, new RegExp(NAME));
  assert.equal((await counts()).publications, settled.publications);

  // A new version under another template name and a major version: refused, nothing published.
  await save(
    author,
    template.id,
    manifest("3.0.0", (m) => {
      m.template = "renamed-brand";
    }),
  );
  const renameProposal = await propose(author, template.id);
  const beforeRename = await counts();
  const renamed = await approve(owner, renameProposal);
  assertError(renamed, 422, "validation-failed");
  assert.match(renamed.json.error, /cannot rename/);
  // DG-228 D3 (owner rule): the rename refusal names neither template.
  assert.doesNotMatch(renamed.json.error, new RegExp(NAME));
  assert.doesNotMatch(renamed.json.error, /renamed-brand/);
  assert.deepEqual(await counts(), beforeRename);

  // A Presentation save compiles against the latest published version when it follows the
  // template (2.1.0 has no section layout) and against the pinned one when it pins (1.0.0 has
  // it); the revision stores the issue codes of that compilation. Private, so the invalid
  // follower is stored instead of refused.
  const storedCodes = async (documentId) => {
    const { rows } = await db.query(
      "SELECT valid, diagnostics FROM revisions WHERE id=$1",
      [(await record(documentId)).headRevisionId],
    );
    return {
      valid: rows[0].valid,
      codes: rows[0].diagnostics.map((d) => d.code),
    };
  };
  const privately = async (title, pin) => {
    const created = await store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId: brand.id,
        ownerId: author.actor.id,
        title,
        kind: "story",
        visibility: "private",
        revision: {
          sourceBytes: Buffer.from(deck(title, pin)),
          actorId: author.actor.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: "fixture",
        },
        audit: {
          actorId: author.actor.id,
          action: "template-publication.fixture",
          requestId: randomUUID(),
        },
      }),
    );
    return created;
  };
  const savePrivate = async (documentId, yaml) => {
    const d = await record(documentId);
    return content.save({
      actor: author.actor,
      documentId,
      input: {
        expectedRevisionId: d.headRevisionId,
        yaml,
        schemaVersion: "1",
        summary: "Next version",
      },
      ifMatch: docEtag(d),
      requestId: randomUUID(),
    });
  };
  const followingDraft = await privately("Follows draft", "");
  const pinnedDraft = await privately(
    "Pinned draft",
    "template-version: 1.0.0\n",
  );
  await savePrivate(followingDraft.id, deck("Follows draft again"));
  await savePrivate(
    pinnedDraft.id,
    deck("Pinned draft again", "template-version: 1.0.0\n"),
  );
  const followed = await storedCodes(followingDraft.id);
  assert.equal(followed.valid, false);
  assert.ok(followed.codes.includes("L-002"), JSON.stringify(followed));
  const pinnedSave = await storedCodes(pinnedDraft.id);
  assert.equal(pinnedSave.valid, true);
  assert.deepEqual(pinnedSave.codes, []);

  // A template published between the inspection and the commit of a save: the commit rechecks
  // the resolution and refuses with precondition-failed; a fresh save compiles against it.
  const staleDraft = await record(followingDraft.id);
  const stale = await content.preparedCommands.prepareSave({
    actor: author.actor,
    documentId: followingDraft.id,
    input: {
      expectedRevisionId: staleDraft.headRevisionId,
      yaml: deck("Follows draft stale"),
      schemaVersion: "1",
      summary: "Stale",
    },
    ifMatch: docEtag(staleDraft),
    requestId: randomUUID(),
  });
  const next = await publish(
    template.id,
    manifest("2.2.0", (m) => {
      withoutSection(m);
      m.layouts.divider = structuredClone(base.layouts.section);
    }),
  );
  assert.equal(next.status, 201, next.body);
  const headBefore = (await record(followingDraft.id)).headRevisionId;
  await assert.rejects(
    store.transaction((tx) =>
      content.preparedCommands.execute(tx, {
        actor: author.actor,
        prepared: stale,
      }),
    ),
    (error) => error.code === "precondition-failed",
  );
  assert.equal((await record(followingDraft.id)).headRevisionId, headBefore);
  await savePrivate(followingDraft.id, deck("Follows draft stale"));
  assert.ok((await storedCodes(followingDraft.id)).codes.includes("L-002"));
});
