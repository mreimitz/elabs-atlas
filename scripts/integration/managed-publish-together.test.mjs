import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import pg from "pg";
import "../register-css-test-loader.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createFolderPublicationServices } from "../../server/managed/folder-publication-services.mjs";
import { createMoveServices } from "../../server/managed/move-services.mjs";
import { createBlockServices } from "../../server/managed/block-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import {
  chartCopies,
  figuresChart,
} from "./helpers/published-chart-tables.mjs";
import { personalFolders } from "./personal-folders.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

// DG-317: the server gives every stored heading a generated comment id, so a
// published or copied text carries `{#s-…}` on its heading. Compare the rest
// exactly and require the id to be there.
function assertStampedText(actual, expected) {
  const id = /^#[^\n]* \{#(s-[a-z0-9]{3,8})\}\n/.exec(actual)?.[1];
  assert.ok(id, `expected a generated heading id in ${JSON.stringify(actual)}`);
  assert.equal(actual, expected.replace(/^(#[^\n]*)\n/, `$1 {#${id}}\n`));
}

/**
 * DG-315 (owner decision 2026-11-05): whoever publishes a project, a
 * product or any document that names parts publishes those parts with it,
 * in the same transaction, when they may publish them; nobody saves again
 * and proposes again. On PostgreSQL, through the real composition:
 *
 * a. Erin (an administrator, who owns the Public area) saves her project
 *    in Public › Projects naming as its About a document that is a draft in
 *    Public (as a move into Public leaves one): the project and its About
 *    are published together, the project pinning the About's publication,
 *    and Bob (an ordinary signed-in person) reads both.
 * b. A product in Public › Products naming a draft document as its
 *    documentation default: both published on the owner's save.
 * c. A part published after the document was saved: the approval
 *    succeeds with no new save and the publication pins the part's
 *    publication.
 * d. A folder publication whose document names a Public draft outside the
 *    folder publishes that draft too (no blocker any more).
 * e. Bob's proposal to his document in Public, now naming his own
 *    Personal diagram: the approval copies the diagram into Public (a
 *    folder proposal of Bob's, approved), publishes it and the document
 *    names the copy. A first proposal into a folder publishes the
 *    submitted bytes unchanged (migration 037 checks it), so it cannot
 *    name a copy: there the reference still refuses.
 * f. A part the approver may not publish (a draft in Bob's folder Erin may
 *    only read) still refuses the approval (409), naming it and who can
 *    publish it.
 * g. The one-time catch-up publishes a project whose About is such a draft.
 * h. A catch-up whose administrator's evidence runs out mid-run stops
 *    before it, logs nothing stuck, and a later run publishes the rest.
 * i. The catch-up publishes a draft before the earlier document naming it,
 *    each in its own transaction.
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
const diagramText = (title) =>
  `diagram: "1"\ntitle: ${title}\nkind: architecture\nnodes:\n  - id: a\n  - id: b\n`;
const part = (id) => `::diagram{ref=ws/${id}}`;
const ws = (id) => `ws/${id}`;
const CHART = "type: bar\ndata: |\n  Quarter,Revenue\n  Q1,10\n  Q2,12\n";
const CHART_2 = "type: line\ndata: |\n  Quarter,Revenue\n  Q1,11\n  Q2,15\n";
/** A project's releases document (the release-notes front matter). */
const RELEASES = [
  "---",
  "kind: release-notes",
  "title: Releases",
  "---",
  "",
  "## 1.0.0 — 2026-10-01",
  "",
  "- **New** First release",
  "",
].join("\n");
const rejectsWith = async (promise, codes) => {
  let caught;
  await assert.rejects(promise, (error) => {
    assert.ok(codes.includes(error.code), `${error.name}:${error.code}`);
    caught = error;
    return true;
  });
  return caught;
};

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-publish-together-db-"));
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
    req.on("error", reject);
    req.end(body);
  });
}

test("DG-315 on PostgreSQL: a publication publishes the parts it names, together", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_publish_together_${randomUUID().replaceAll("-", "")}`;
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
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-publish-together-"));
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
  const loadEngine = () => engine;

  const now = Date.now();
  const adminGroup = randomUUID();
  const sessions = new Map();
  const evidence = new Map();
  async function employee(displayName, groupIds = []) {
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
      groupIds,
      verifiedAt: now - 1,
      expiresAt: now + 600000,
      writableUntil: now + 600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
    sessions.set(token, actor);
    evidence.set(subject.objectId, {
      ...actor,
      sessionId: undefined,
      sessionVersion: undefined,
    });
    return { actor, token, csrf };
  }
  // Bob is an ordinary signed-in person; Erin is an administrator.
  const bob = await employee("Bob"),
    erin = await employee("Erin", [adminGroup]);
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
    contentCompatibility: createContentCompatibility({ loadEngine }),
    catalogCompatibility: createCatalogCompatibility({ loadEngine }),
  };
  const settings = {
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence,
    ...compatibility,
  };
  const folders = createFolderServices({ ...settings, directory });
  const logged = [];
  let content = null,
    review = null;
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    logger: (entry) => logged.push(entry),
    seams: {
      store,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory,
      administratorEvidence,
      loadEngine,
      createContentServices: (config) => {
        const made = createContentServices({ ...config, ...compatibility });
        // The composition's own: an owner's save in Public is published.
        if (typeof config.publishPublic === "function") content = made;
        return made;
      },
      createReviewServices: (config) =>
        (review = createReviewServices({
          ...config,
          ...compatibility,
          loadEngine,
        })),
    },
  });
  t.after(() => composed.close());
  assert.ok(content, "the composition's content services");
  assert.ok(review, "the composition's review services");
  const publications = createFolderPublicationServices({
    ...settings,
    loadEngine,
    reviewServices: review,
  });
  // Writes as owners wrote before the automatic publish (and as a move
  // into Public leaves a document): a draft in Public.
  const before = createContentServices(settings);
  const port = await serve(t, {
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
  });
  const cookie = (who) => ({ Cookie: `__Host-atlas_session=${who.token}` });
  const getHttp = (who, path) => call(port, path, { headers: cookie(who) });
  const postJson = (who, path, body) => {
    const text = JSON.stringify(body);
    return call(port, path, {
      method: "POST",
      headers: {
        ...cookie(who),
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
  };
  const row = async (id) =>
    (
      await db.query(
        "SELECT d.id,d.folder_id,d.owner_id,d.publication_id,d.head_revision_id,d.published_as,d.version,p.revision_id AS published_revision_id FROM documents d LEFT JOIN publications p ON p.id=d.publication_id WHERE d.id=$1",
        [id],
      )
    ).rows[0];
  const textOf = async (revisionId) =>
    (
      await db.query(
        "SELECT convert_from(source_bytes,'UTF8') AS text FROM revisions WHERE id=$1",
        [revisionId],
      )
    ).rows[0].text;
  const pinsOf = async (revisionId) =>
    (
      await db.query(
        "SELECT reference,document_id,dependency_revision_id,source_publication_id,source_target_document_id FROM revision_dependencies WHERE revision_id=$1 ORDER BY reference",
        [revisionId],
      )
    ).rows;
  const publicationOf = async (proposalId) =>
    (
      await db.query(
        "SELECT id,document_id,revision_document_id,revision_id FROM publications WHERE proposal_id=$1",
        [proposalId],
      )
    ).rows[0];
  const etagOf = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: (await row(id)).version,
    });
  const create = async (services, who, folderId, title, kind, yaml) =>
    (
      await services.create({
        actor: who.actor,
        input: {
          folderId,
          title,
          kind,
          yaml,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  const save = async (services, who, id, yaml) => {
    const current = await row(id);
    return services.save({
      actor: who.actor,
      documentId: id,
      input: {
        expectedRevisionId: current.head_revision_id,
        yaml,
        schemaVersion: "1",
        summary: "Save",
        ...(current.publication_id
          ? { reviewBasePublicationId: current.publication_id }
          : {}),
      },
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
  };
  const headText = async (id) => textOf((await row(id)).head_revision_id);
  /** A folder proposal of `documentId`'s head into folder `target`. */
  async function submit(who, documentId, target, toDocument = null) {
    const head = (await row(documentId)).head_revision_id;
    const expected = toDocument?.expectedPublicationId ?? null;
    const proposal = await review.submit({
      actor: who.actor,
      input: {
        ...(toDocument
          ? { targetDocumentId: toDocument.targetDocumentId }
          : { targetFolderId: target }),
        submittedDocumentId: documentId,
        submittedRevisionId: head,
        expectedPublicationId: expected,
        summary: "Share it.",
      },
      requestId: randomUUID(),
    });
    return { id: proposal.id, head, expected };
  }
  const approve = async (who, proposal) =>
    review.approve({
      actor: who.actor,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: proposal.expected,
        submittedRevisionId: proposal.head,
        comment: "Approved.",
      },
      ifMatch: (
        await review.proposal({ actor: who.actor, proposalId: proposal.id })
      ).etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
  /** `id` is published at its head and Bob, a plain reader, opens it. */
  async function publishedForReaders(id) {
    const now = await row(id);
    assert.notEqual(now.publication_id, null, `${id} is published`);
    assert.equal(now.published_revision_id, now.head_revision_id);
    const opened = await getHttp(bob, `/api/v1/documents/${id}/published`);
    assert.equal(opened.status, 200, opened.body);
    return now;
  }
  /** The pin of `reference` in revision `revisionId`. */
  const pinOf = async (revisionId, reference) =>
    (await pinsOf(revisionId)).find((pin) => pin.reference === reference);
  const autoPublishFailures = () =>
    logged.filter((e) => e.event === "public-auto-publish-failed");

  const publicArea = await folders.ensurePublicArea({
    actor: erin.actor,
    requestId: randomUUID(),
  });
  const pub = Object.fromEntries(
    Object.entries(publicArea.children).map(([slot, f]) => [slot, f.id]),
  );
  const personal = async (who) =>
    Object.fromEntries(
      Object.entries(
        (
          await personalFolders(folders, {
            actor: who.actor,
            requestId: randomUUID(),
          })
        ).children,
      ).map(([slot, f]) => [slot, f.id]),
    );
  const erinPersonal = await personal(erin),
    bobPersonal = await personal(bob);

  await t.test(
    "a project saved naming a Public draft as its About publishes both, and a reader reads both",
    async () => {
      const created = await postJson(erin, "/api/v1/projects", {
        parentFolderId: pub["public-projects"],
        name: "Alpha",
        slug: "alpha-together",
        type: "software",
        summary: "Maps from YAML",
      });
      assert.equal(created.status, 201, created.body);
      const project = created.json.document;
      await publishedForReaders(project.id);
      const projectFolder = (await row(project.id)).folder_id;
      const about = await create(
        before,
        erin,
        projectFolder,
        "About Alpha",
        "doc",
        "# About Alpha\n\nWhat Alpha is.\n",
      );
      assert.equal((await row(about.id)).publication_id, null);

      // The project page's "New…" for About: the project names it.
      const text = `${await headText(project.id)}about: ${ws(about.id)}\n`;
      await save(content, erin, project.id, text);
      assert.deepEqual(autoPublishFailures(), []);
      const aboutNow = await publishedForReaders(about.id);
      const projectNow = await publishedForReaders(project.id);
      // The project's published revision pins the About's publication.
      const pin = await pinOf(projectNow.published_revision_id, ws(about.id));
      assert.equal(pin.source_publication_id, aboutNow.publication_id);
      assert.equal(pin.dependency_revision_id, aboutNow.published_revision_id);
      const read = await getHttp(bob, `/api/v1/projects/${project.id}`);
      assert.equal(read.status, 200, read.body);
      assert.equal(read.json.project.about.documentId, about.id);
    },
  );

  await t.test(
    "a product saved naming a draft document as its documentation publishes both",
    async () => {
      const created = await postJson(erin, "/api/v1/products", {
        parentFolderId: pub["public-products"],
        name: "Together",
        slug: "together",
      });
      assert.equal(created.status, 201, created.body);
      const product = created.json.document;
      const productFolder = (await row(product.id)).folder_id;
      const guide = await create(
        before,
        erin,
        productFolder,
        "Together guide",
        "doc",
        "# Together guide\n\nHow to use it.\n",
      );
      const current = await headText(product.id);
      assert.doesNotMatch(current, /^defaults:/m);
      await save(
        content,
        erin,
        product.id,
        `${current}defaults:\n  documentation: ${ws(guide.id)}\n`,
      );
      assert.deepEqual(autoPublishFailures(), []);
      const guideNow = await publishedForReaders(guide.id);
      const productNow = await publishedForReaders(product.id);
      const pin = await pinOf(productNow.published_revision_id, ws(guide.id));
      assert.equal(pin.source_publication_id, guideNow.publication_id);
      const read = await getHttp(bob, `/api/v1/products/${product.id}`);
      assert.equal(read.status, 200, read.body);
    },
  );

  await t.test(
    "a part published after the document was saved: the approval needs no new save and pins the part's publication",
    async () => {
      const diagram = await create(
        before,
        erin,
        pub["public-assets"],
        "Later part",
        "diagram",
        diagramText("Later part"),
      );
      const guide = await create(
        content,
        erin,
        erinPersonal["personal-documents"],
        "Later guide",
        "doc",
        `# Later guide\n\n${part(diagram.id)}\n`,
      );
      const saved = await pinOf(
        (await row(guide.id)).head_revision_id,
        ws(diagram.id),
      );
      assert.equal(saved.source_publication_id, null);
      // The part is published (as an owner's save in Public publishes it).
      await review.publishPublicHead({
        actor: erin.actor,
        documentId: diagram.id,
        requestId: randomUUID(),
      });
      const diagramNow = await publishedForReaders(diagram.id);
      const proposal = await submit(erin, guide.id, pub["public-assets"]);
      await approve(erin, proposal);
      const published = await publicationOf(proposal.id);
      assert.ok(published);
      const pin = await pinOf(published.revision_id, ws(diagram.id));
      assert.equal(pin.source_publication_id, diagramNow.publication_id);
      await publishedForReaders(published.document_id);
      // The author's document keeps the pin it saved.
      assert.deepEqual(
        await pinOf((await row(guide.id)).head_revision_id, ws(diagram.id)),
        saved,
      );
    },
  );

  await t.test(
    "a folder publication naming a Public draft outside the folder publishes that draft too",
    async () => {
      const outside = await create(
        before,
        erin,
        pub["public-assets"],
        "Outside draft",
        "diagram",
        diagramText("Outside draft"),
      );
      const pack = (
        await folders.create({
          actor: erin.actor,
          input: {
            parentId: erinPersonal["personal-documents"],
            name: "Pack",
            accessMode: "inherited",
            grants: [],
          },
          requestId: randomUUID(),
        })
      ).value;
      const inside = await create(
        content,
        erin,
        pack.id,
        "Pack guide",
        "doc",
        `# Pack guide\n\n${part(outside.id)}\n`,
      );
      const preview = await publications.preview({
        actor: erin.actor,
        folderId: pack.id,
        input: { destinationFolderId: pub["public-assets"] },
        requestId: randomUUID(),
      });
      assert.deepEqual(preview.blockers, []);
      // An administrator publishes directly.
      const created = await publications.create({
        actor: erin.actor,
        input: {
          sourceFolderId: pack.id,
          destinationFolderId: pub["public-assets"],
        },
        requestId: randomUUID(),
      });
      assert.equal(created.value.status, "approved");
      const outsideNow = await publishedForReaders(outside.id);
      const copyId = created.value.items.find(
        (item) => item.sourceDocumentId === inside.id,
      ).publicDocumentId;
      const copyNow = await publishedForReaders(copyId);
      const pin = await pinOf(copyNow.published_revision_id, ws(outside.id));
      assert.equal(pin.source_publication_id, outsideNow.publication_id);
    },
  );

  await t.test(
    "a proposal to a Public document naming the author's own Personal diagram copies the diagram along",
    async () => {
      const notes = await create(
        content,
        bob,
        bobPersonal["personal-documents"],
        "Bob's notes",
        "doc",
        "# Bob's notes\n\nFirst words.\n",
      );
      const first = await submit(bob, notes.id, pub["public-assets"]);
      await approve(erin, first);
      const target = (await publicationOf(first.id)).document_id;
      assert.equal((await row(notes.id)).published_as, target);
      const sketch = await create(
        content,
        bob,
        bobPersonal["personal-diagrams"],
        "Bob's sketch",
        "diagram",
        diagramText("Bob's sketch"),
      );
      await save(
        content,
        bob,
        notes.id,
        `# Bob's notes\n\nFirst words.\n\n${part(sketch.id)}\n`,
      );
      const proposal = await submit(bob, notes.id, null, {
        targetDocumentId: target,
        expectedPublicationId: (await row(target)).publication_id,
      });
      await approve(erin, proposal);
      const sketchNow = await row(sketch.id);
      assert.notEqual(sketchNow.published_as, null);
      const copy = await publishedForReaders(sketchNow.published_as);
      assert.equal(copy.folder_id, pub["public-assets"]);
      // The published document names the copy, pinned at its publication.
      const targetNow = await publishedForReaders(target);
      const text = await textOf(targetNow.published_revision_id);
      assert.match(text, new RegExp(ws(copy.id)));
      assert.doesNotMatch(text, new RegExp(ws(sketch.id)));
      const pin = await pinOf(targetNow.published_revision_id, ws(copy.id));
      assert.equal(pin.source_publication_id, copy.publication_id);
      // The original stays Bob's draft in his Personal area.
      assert.equal(sketchNow.publication_id, null);
      assert.equal(sketchNow.owner_id, bob.actor.id);
    },
  );

  await t.test(
    "a first proposal into a Public folder copies the author's Personal draft along, and its text names only the copy (migration 072)",
    async () => {
      const sketch = await create(
        content,
        bob,
        bobPersonal["personal-diagrams"],
        "Bob's other sketch",
        "diagram",
        diagramText("Bob's other sketch"),
      );
      const notes = await create(
        content,
        bob,
        bobPersonal["personal-documents"],
        "Bob's other notes",
        "doc",
        `# Bob's other notes\n\n${part(sketch.id)}\n`,
      );
      const proposal = await submit(bob, notes.id, pub["public-assets"]);
      await approve(erin, proposal);
      const published = await publicationOf(proposal.id);
      assert.ok(published, "the notes are published");
      const sketchNow = await row(sketch.id);
      assert.notEqual(sketchNow.published_as, null);
      const copy = await publishedForReaders(sketchNow.published_as);
      assert.equal(copy.folder_id, pub["public-assets"]);
      const notesNow = await publishedForReaders(published.document_id);
      assert.equal(notesNow.folder_id, pub["public-assets"]);
      assert.equal((await row(notes.id)).published_as, notesNow.id);
      // The created document names the copy only, pinned at its
      // publication; the rest of its text is what Bob submitted.
      const text = await textOf(notesNow.published_revision_id);
      assertStampedText(text, `# Bob's other notes\n\n${part(copy.id)}\n`);
      assert.deepEqual(
        (await pinsOf(notesNow.published_revision_id)).map((pin) => [
          pin.reference,
          pin.document_id,
          pin.source_publication_id,
        ]),
        [[ws(copy.id), copy.id, copy.publication_id]],
      );
      // Bob's notes and sketch stay his drafts as he wrote them.
      assertStampedText(
        await headText(notes.id),
        `# Bob's other notes\n\n${part(sketch.id)}\n`,
      );
      assert.equal(sketchNow.publication_id, null);
    },
  );

  await t.test(
    "a stale proposal whose change newly names the author's Public draft: the merged approval publishes it together",
    async () => {
      const base = "# Merge notes\n\nIntro.\n\nMiddle.\n\nEnd.\n";
      const notes = await create(
        content,
        bob,
        bobPersonal["personal-documents"],
        "Merge notes",
        "doc",
        base,
      );
      const first = await submit(bob, notes.id, pub["public-assets"]);
      await approve(erin, first);
      const target = (await publicationOf(first.id)).document_id;
      const firstPublication = (await row(target)).publication_id;
      // Erin, the owner, edits the Public document (published at once).
      await save(
        content,
        erin,
        target,
        base.replace("Intro.", "Intro, by Erin."),
      );
      assert.notEqual((await row(target)).publication_id, firstPublication);
      // Bob's change, based on the first publication, names his own draft
      // in a Public folder he co-owns (DG-134; written as before the
      // automatic publish, so it stays a draft).
      const shelf = (
        await folders.create({
          actor: erin.actor,
          input: {
            parentId: pub["public-examples"],
            name: "Bob's shelf",
            accessMode: "inherited",
            owners: [{ type: "user", tenantId, objectId: bob.actor.objectId }],
            grants: [
              {
                principal: {
                  type: "user",
                  tenantId,
                  objectId: bob.actor.objectId,
                },
                role: "folder-owner",
              },
            ],
          },
          requestId: randomUUID(),
        })
      ).value;
      const sketch = await create(
        before,
        bob,
        shelf.id,
        "Merge sketch",
        "diagram",
        diagramText("Merge sketch"),
      );
      assert.equal((await row(sketch.id)).publication_id, null);
      await save(content, bob, notes.id, `${base}\n${part(sketch.id)}\n`);
      const proposal = await submit(bob, notes.id, null, {
        targetDocumentId: target,
        expectedPublicationId: firstPublication,
      });
      const merged = await call(
        port,
        `/api/v1/proposals/${proposal.id}/merge`,
        {
          headers: cookie(erin),
        },
      );
      assert.equal(merged.status, 200, merged.body);
      assert.equal(merged.json.status, "merged", merged.body);
      const decision = JSON.stringify({
        expectedPublicationId: firstPublication,
        submittedRevisionId: proposal.head,
        comment: "Merged.",
      });
      const approved = await call(
        port,
        `/api/v1/proposals/${proposal.id}/approve`,
        {
          method: "POST",
          headers: {
            ...cookie(erin),
            Origin: ORIGIN,
            "X-CSRF-Token": erin.csrf,
            "Content-Type": "application/json",
            "If-Match": (
              await review.proposal({
                actor: erin.actor,
                proposalId: proposal.id,
              })
            ).etag,
            "Idempotency-Key": randomUUID(),
            "Content-Length": Buffer.byteLength(decision),
          },
          body: decision,
        },
      );
      assert.equal(approved.status, 201, approved.body);
      // The draft is published in place, with the merge that names it.
      const sketchNow = await publishedForReaders(sketch.id);
      assert.equal(sketchNow.folder_id, shelf.id);
      const targetNow = await publishedForReaders(target);
      const text = await textOf(targetNow.published_revision_id);
      assert.match(text, /Intro, by Erin\./);
      assert.ok(text.includes(part(sketch.id)), text);
      assert.equal(
        (await pinOf(targetNow.published_revision_id, ws(sketch.id)))
          ?.source_publication_id,
        sketchNow.publication_id,
      );
    },
  );

  await t.test(
    "a part the approver may not publish still refuses the approval, naming it",
    async () => {
      // Bob's folder outside Public: Erin may read its drafts, not publish them.
      const lab = await store.transaction(
        async (tx) => {
          const f = await tx.folders.create({
            name: "Lab",
            ownerIds: [bob.actor.id],
            accessMode: "restricted",
            audit: { actorId: bob.actor.id, action: "fixture", requestId: "r" },
          });
          for (const [who, role] of [
            [bob, "folder-owner"],
            [erin, "contributor"],
          ])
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
      const draft = await create(
        content,
        bob,
        lab.id,
        "Lab draft",
        "diagram",
        diagramText("Lab draft"),
      );
      const notes = await create(
        content,
        bob,
        bobPersonal["personal-documents"],
        "Lab notes",
        "doc",
        `# Lab notes\n\n${part(draft.id)}\n`,
      );
      const proposal = await submit(bob, notes.id, pub["public-assets"]);
      const refused = await rejectsWith(approve(erin, proposal), [
        "dependency-unpublished",
      ]);
      const answer = publicError(writeError(refused));
      assert.equal(answer.status, 409);
      assert.equal(answer.code, "conflict");
      assert.equal(
        answer.message,
        `The document references ${ws(draft.id)}, which is not published, and you may not publish it. Ask the owner of ${ws(draft.id)} to publish it, or remove the reference, then try again.`,
      );
      // All or nothing: nothing was published or copied.
      assert.equal(await publicationOf(proposal.id), undefined);
      const draftNow = await row(draft.id);
      assert.equal(draftNow.publication_id, null);
      assert.equal(draftNow.published_as, null);
    },
  );

  await t.test(
    "the one-time catch-up publishes a project whose About is a Public draft",
    async () => {
      const created = await postJson(erin, "/api/v1/projects", {
        parentFolderId: pub["public-projects"],
        name: "Beta",
        slug: "beta-together",
        type: "software",
        summary: "Saved before the automatic publish",
      });
      assert.equal(created.status, 201, created.body);
      const project = created.json.document;
      const projectFolder = (await row(project.id)).folder_id;
      const about = await create(
        before,
        erin,
        projectFolder,
        "About Beta",
        "doc",
        "# About Beta\n\nWhat Beta is.\n",
      );
      await save(
        before,
        erin,
        project.id,
        `${await headText(project.id)}about: ${ws(about.id)}\n`,
      );
      const saved = await row(project.id);
      assert.notEqual(saved.published_revision_id, saved.head_revision_id);
      assert.equal(
        (await pinOf(saved.head_revision_id, ws(about.id)))
          .source_publication_id,
        null,
      );

      assert.equal((await getHttp(erin, "/api/v1/public")).status, 200);
      // Production incident 2026-11-07: published in the background.
      await composed.publicCatchUpIdle();
      const caughtUp = logged.filter((e) => e.event === "public-catch-up");
      assert.equal(caughtUp.length, 1);
      assert.equal(caughtUp[0].failed, 0);
      const aboutNow = await publishedForReaders(about.id);
      const projectNow = await publishedForReaders(project.id);
      const pin = await pinOf(projectNow.published_revision_id, ws(about.id));
      assert.equal(pin.source_publication_id, aboutNow.publication_id);
    },
  );

  /**
   * A catch-up of its own (the composition's ran once, in g), on a clock
   * `skew` ms ahead and a store that calls `beforeHead(n)` before head n.
   */
  function catchUp({ beforeHead = () => {} } = {}) {
    let skew = 0,
      heads = 0;
    const counted = Object.create(store, {
      exclusiveIdle: {
        value: async () => {
          await store.exclusiveIdle?.();
          const ahead = beforeHead(++heads);
          if (ahead !== undefined) skew = ahead;
        },
      },
    });
    const services = createReviewServices({
      ...settings,
      store: counted,
      clock: () => Date.now() + skew,
      loadEngine,
    });
    return services.publishUnpublishedPublic({
      actor: erin.actor,
      requestId: randomUUID(),
    });
  }

  await t.test(
    "a catch-up whose administrator's evidence runs out mid-run stops before it, and a later run publishes the rest",
    async () => {
      // Production 2026-11-07: one run outlived its administrator's
      // evidence, and every head after that point was refused
      // authentication-required and logged stuck (44 of 54).
      await catchUp(); // only these drafts are left to publish
      const drafts = [];
      for (const title of ["Late one", "Late two", "Late three"])
        drafts.push(
          await create(
            before,
            erin,
            pub["public-assets"],
            title,
            "doc",
            `# ${title}\n\nSaved before the automatic publish.\n`,
          ),
        );
      // The evidence ends after the first head.
      const run = await catchUp({
        beforeHead: (n) => (n === 2 ? 600000 : undefined),
      });
      assert.deepEqual(run.stuck, []);
      assert.equal(run.failed, 0);
      assert.deepEqual(run.paused, { left: 2 });
      assert.equal(run.published, 1);
      const unpublished = async () =>
        (
          await Promise.all(
            drafts.map(async (d) => ((await row(d.id)).publication_id ? 0 : 1)),
          )
        ).reduce((a, b) => a + b, 0);
      assert.equal(await unpublished(), 2);

      const later = await catchUp();
      assert.equal(later.paused, undefined);
      assert.deepEqual([later.published, later.failed], [2, 0]);
      for (const d of drafts) await publishedForReaders(d.id);
    },
  );

  await t.test(
    "the catch-up publishes a draft before the earlier document naming it, each in its own transaction",
    async () => {
      // Production 2026-11-07: 10 heads were refused read-budget-exceeded.
      // A head taken before the drafts it names publishes all of them in
      // its own transaction, on one read budget.
      await catchUp();
      const guide = await create(
        before,
        erin,
        pub["public-assets"],
        "Ordered guide",
        "doc",
        "# Ordered guide\n\nFirst words.\n",
      );
      const figure = await create(
        before,
        erin,
        pub["public-assets"],
        "Ordered figure",
        "diagram",
        diagramText("Ordered figure"),
      );
      await save(
        before,
        erin,
        guide.id,
        `# Ordered guide\n\n${part(figure.id)}\n`,
      );
      const run = await catchUp();
      assert.deepEqual([run.published, run.failed, run.stuck], [2, 0, []]);
      const guideNow = await publishedForReaders(guide.id);
      const figureNow = await publishedForReaders(figure.id);
      const written = async (publicationId) =>
        (
          await db.query(
            "SELECT xmin::text AS tx FROM publications WHERE id=$1",
            [publicationId],
          )
        ).rows[0].tx;
      assert.notEqual(
        await written(guideNow.publication_id),
        await written(figureNow.publication_id),
        "the draft is published in its own transaction",
      );
      const pin = await pinOf(guideNow.published_revision_id, ws(figure.id));
      assert.equal(pin.source_publication_id, figureNow.publication_id);
    },
  );

  await t.test(
    "the catch-up publishes a document naming many Personal parts it copies along",
    async () => {
      // Production 2026-11-07: Public heads were refused read-budget-exceeded
      // for folder members after about 165 facts loads in their one
      // transaction. Each part copied along from the author's Personal area
      // costs three loads (two for its proposal, one for its publication),
      // all charged to the head's one allowance until each publication made
      // together got its own.
      await catchUp();
      const figures = [];
      for (let i = 0; i < 48; i++)
        figures.push(
          await create(
            before,
            erin,
            erinPersonal["personal-documents"],
            `Many figure ${i}`,
            "diagram",
            diagramText(`Many figure ${i}`),
          ),
        );
      const guide = await create(
        before,
        erin,
        pub["public-assets"],
        "Many-part guide",
        "doc",
        `# Many-part guide\n\n${figures.map((f) => part(f.id)).join("\n\n")}\n`,
      );
      const run = await catchUp();
      assert.deepEqual(run.stuck, []);
      assert.deepEqual([run.published, run.failed], [1, 0]);
      await publishedForReaders(guide.id);
    },
  );

  // Case 33. An approval merges documents, never a chart (`proposalMergeMode`), and never a change
  // that shows a chart of its own (`staleMerge`). A chart in Public that the change newly names
  // is published along with the merge (`publishHeadIn`), after the merge is saved. Red when
  // `requireSentCopy` (review-services.mjs) does not compare the columns of the copy with those
  // the chart uses.
  // After the last catch-up: the refused chart stays a draft in Public, which a catch-up would try.
  await t.test(
    "DG-593: a merged approval that takes along a chart whose copy lacks a column publishes nothing and takes no second copy",
    async () => {
      const copies = chartCopies({
        store,
        db,
        administratorEvidence,
        directory,
      });
      const personal = bobPersonal["personal-documents"];
      const base = "# Chart notes\n\nIntro.\n\nMiddle.\n\nEnd.\n";
      const notes = await create(
        content,
        bob,
        personal,
        "Chart notes",
        "doc",
        base,
      );
      const first = await submit(bob, notes.id, pub["public-assets"]);
      await approve(erin, first);
      const target = (await publicationOf(first.id)).document_id;
      const firstPublication = (await row(target)).publication_id;
      await save(
        content,
        erin,
        target,
        base.replace("Intro.", "Intro, by Erin."),
      );
      const erins = await row(target);
      assert.notEqual(erins.publication_id, firstPublication);

      const figures = await copies.createFigures(
        bob,
        personal,
        "Chart figures",
        [["Alpha", 1]],
      );
      // A folder in Public that Bob co-owns, as in the stale proposal above: the chart is his draft there.
      const shelf = (
        await folders.create({
          actor: erin.actor,
          input: {
            parentId: pub["public-examples"],
            name: "Bob's chart shelf",
            accessMode: "inherited",
            owners: [{ type: "user", tenantId, objectId: bob.actor.objectId }],
            grants: [
              {
                principal: {
                  type: "user",
                  tenantId,
                  objectId: bob.actor.objectId,
                },
                role: "folder-owner",
              },
            ],
          },
          requestId: randomUUID(),
        })
      ).value;
      const chart = await copies.createChart(
        bob,
        shelf.id,
        "Notes chart",
        figuresChart(figures, "Notes chart"),
      );
      await save(
        content,
        bob,
        notes.id,
        `${base}\n::chart-asset{ref=ws/${chart}}\n`,
      );
      const proposal = await submit(bob, notes.id, null, {
        targetDocumentId: target,
        expectedPublicationId: firstPublication,
      });
      // The copy holds the names, not the numbers the chart draws.
      await copies.take(
        bob,
        {
          shownIn: chart,
          proposalId: proposal.id,
          chartRevisionId: await copies.headOf(chart),
        },
        [
          {
            sourceDocumentId: figures,
            view: "all",
            columns: [{ key: "name", type: "text" }],
          },
        ],
      );
      const merged = await call(
        port,
        `/api/v1/proposals/${proposal.id}/merge`,
        {
          headers: cookie(erin),
        },
      );
      assert.equal(merged.status, 200, merged.body);
      assert.equal(merged.json.status, "merged", merged.body);
      const state = async () => [
        await row(target),
        await row(chart),
        await copies.copiesOf(proposal.id),
        (
          await db.query(
            "SELECT (SELECT count(*)::int FROM publications) AS publications,(SELECT count(*)::int FROM revisions) AS revisions,(SELECT count(*)::int FROM documents) AS documents,(SELECT count(*)::int FROM table_stores) AS stores",
          )
        ).rows[0],
      ];
      const before = await state();
      assert.equal(before[1].publication_id, null);
      assert.equal(before[2].length, 1);
      const decision = JSON.stringify({
        expectedPublicationId: firstPublication,
        submittedRevisionId: proposal.head,
        comment: "Merged.",
      });
      const refused = await call(
        port,
        `/api/v1/proposals/${proposal.id}/approve`,
        {
          method: "POST",
          headers: {
            ...cookie(erin),
            Origin: ORIGIN,
            "X-CSRF-Token": erin.csrf,
            "Content-Type": "application/json",
            "If-Match": (
              await review.proposal({
                actor: erin.actor,
                proposalId: proposal.id,
              })
            ).etag,
            "Idempotency-Key": randomUUID(),
            "Content-Length": Buffer.byteLength(decision),
          },
          body: decision,
        },
      );
      assert.equal(refused.status, 409, refused.body);
      assert.equal(refused.json.code, "conflict");
      assert.equal(
        refused.json.error,
        "The chart has changed since this was sent. Send it again.",
      );
      assert.deepEqual(await state(), before);
      assert.equal(
        (await review.proposal({ actor: erin.actor, proposalId: proposal.id }))
          .value.status,
        "submitted",
      );
    },
  );

  // DG-315 (owner decision 2026-11-05): someone who is not an administrator
  // makes projects and products in their Personal root. Publish to Public…
  // on the project or product (its page's File menu, the item menus) and
  // Publish folder to Public… on its folder (the sidebar and Explorer folder
  // menus) are one path: a folder publication of the project or product
  // folder (src/managed/action-host.tsx `publishesFolder`).
  const bobRoot = (
    await folders.ensurePersonalArea({
      actor: bob.actor,
      requestId: randomUUID(),
    })
  ).value.id;
  /**
   * Bob's request to publish `folderId`, approved by Erin. Owner report
   * 2026-11-06 (production defect): whoever publishes owns what they
   * published, so a republication into Bob's own Public folder is `direct`:
   * it is published at once and nobody approves it.
   */
  async function publishFolder(
    folderId,
    destinationFolderId,
    mode = "request",
  ) {
    const plan = await publications.preview({
      actor: bob.actor,
      folderId,
      input: destinationFolderId ? { destinationFolderId } : {},
      requestId: randomUUID(),
    });
    assert.deepEqual(plan.blockers, []);
    assert.equal(plan.mode, mode);
    const requested = await publications.create({
      actor: bob.actor,
      input: {
        sourceFolderId: folderId,
        ...(destinationFolderId ? { destinationFolderId } : {}),
      },
      requestId: randomUUID(),
    });
    const approved =
      mode === "direct"
        ? requested
        : await publications.approve({
            actor: erin.actor,
            folderPublicationId: requested.value.id,
            input: { comment: "Welcome." },
            ifMatch: requested.etag,
            idempotencyKey: randomUUID(),
            requestId: randomUUID(),
          });
    assert.equal(approved.value.status, "approved");
    const copyOf = (id) => {
      const item = approved.value.items.find((i) => i.sourceDocumentId === id);
      assert.ok(item, `${id} is published with the folder`);
      return item.publicDocumentId;
    };
    return { plan, approved: approved.value, copyOf };
  }
  /** A plan's items as [title, action], by title. */
  const listed = (plan) =>
    plan.items
      .map((i) => [i.title, i.action])
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const publishedText = async (id) =>
    textOf((await publishedForReaders(id)).published_revision_id);

  await t.test(
    "a Personal project goes to Public with its About, its releases and its author's parts outside its folder (DG-315)",
    async () => {
      const created = await postJson(bob, "/api/v1/projects", {
        parentFolderId: bobRoot,
        name: "Gamma",
        slug: "gamma-together",
        type: "software",
        summary: "Bob's own project",
      });
      assert.equal(created.status, 201, created.body);
      const project = created.json.document;
      const projectFolder = (await row(project.id)).folder_id;
      const flow = await create(
        content,
        bob,
        bobPersonal["personal-diagrams"],
        "Gamma flow",
        "diagram",
        diagramText("Gamma flow"),
      );
      const talk = await create(
        content,
        bob,
        bobPersonal["personal-documents"],
        "Gamma talk",
        "doc",
        "# Gamma talk\n",
      );
      const about = await create(
        content,
        bob,
        projectFolder,
        "About Gamma",
        "doc",
        `# About Gamma\n\n${part(flow.id)}\n`,
      );
      const releases = await create(
        content,
        bob,
        projectFolder,
        "Gamma releases",
        "doc",
        RELEASES,
      );
      await save(
        content,
        bob,
        project.id,
        `${await headText(project.id)}about: ${ws(about.id)}\nreleases: ${ws(releases.id)}\nrelated:\n  - ${ws(talk.id)}\n`,
      );
      // The file alone cannot go: a project lands only as its folder.
      await rejectsWith(submit(bob, project.id, pub["public-projects"]), [
        "project-placement",
      ]);

      const { plan, copyOf } = await publishFolder(
        projectFolder,
        pub["public-projects"],
      );
      assert.deepEqual(listed(plan), [
        ["About Gamma", "create"],
        ["Gamma", "create"],
        ["Gamma flow", "create"],
        ["Gamma releases", "create"],
        ["Gamma talk", "create"],
      ]);
      const projectCopy = await row(copyOf(project.id));
      const text = await publishedText(projectCopy.id);
      assert.match(text, new RegExp(`^about: ${ws(copyOf(about.id))}$`, "m"));
      assert.match(
        text,
        new RegExp(`^releases: ${ws(copyOf(releases.id))}$`, "m"),
      );
      assert.match(text, new RegExp(`^  - ${ws(copyOf(talk.id))}$`, "m"));
      const aboutText = await publishedText(copyOf(about.id));
      assert.ok(aboutText.includes(part(copyOf(flow.id))), aboutText);
      for (const source of [project, about, releases, flow, talk]) {
        assert.ok(!text.includes(source.id), source.id);
        assert.ok(!aboutText.includes(source.id), source.id);
        // Each original now proposes to its Public copy, which sits in the
        // project's Public folder.
        const copy = copyOf(source.id);
        assert.equal((await row(source.id)).published_as, copy);
        assert.equal((await row(copy)).folder_id, projectCopy.folder_id);
        await publishedForReaders(copy);
      }
      const read = await getHttp(bob, `/api/v1/projects/${projectCopy.id}`);
      assert.equal(read.status, 200, read.body);
      assert.equal(read.json.project.about.documentId, copyOf(about.id));
    },
  );

  await t.test(
    "a Personal product goes to Public with its documentation and the author's parts it shows from elsewhere in Personal, and again with a new one (DG-315)",
    async () => {
      const created = await postJson(bob, "/api/v1/products", {
        parentFolderId: bobRoot,
        name: "Delta",
        slug: "delta-together",
      });
      assert.equal(created.status, 201, created.body);
      const product = created.json.document;
      const productFolder = (await row(product.id)).folder_id;
      // A product's defaults sit below its folder (RS-22 §3); its
      // documentation shows Bob's diagram from Personal › Diagrams.
      const sketch = await create(
        content,
        bob,
        bobPersonal["personal-diagrams"],
        "Delta sketch",
        "diagram",
        diagramText("Delta sketch"),
      );
      const guide = await create(
        content,
        bob,
        productFolder,
        "Delta guide",
        "doc",
        `# Delta guide\n\n${part(sketch.id)}\n`,
      );
      await save(
        content,
        bob,
        product.id,
        `${await headText(product.id)}defaults:\n  documentation: ${ws(guide.id)}\n`,
      );
      const first = await publishFolder(productFolder, pub["public-products"]);
      assert.deepEqual(listed(first.plan), [
        ["Delta", "create"],
        ["Delta guide", "create"],
        ["Delta sketch", "create"],
      ]);
      const productCopy = await row(first.copyOf(product.id));
      const text = await publishedText(productCopy.id);
      assert.match(
        text,
        new RegExp(`documentation: ${ws(first.copyOf(guide.id))}$`, "m"),
      );
      const guideText = await publishedText(first.copyOf(guide.id));
      assert.ok(guideText.includes(part(first.copyOf(sketch.id))), guideText);
      assert.ok(!guideText.includes(sketch.id), guideText);
      for (const source of [guide, sketch])
        assert.equal(
          (await row(first.copyOf(source.id))).folder_id,
          productCopy.folder_id,
        );
      const read = await getHttp(bob, `/api/v1/products/${productCopy.id}`);
      assert.equal(read.status, 200, read.body);

      // Bob adds a second Personal diagram to the guide; publishing the
      // product again updates the guide's copy and copies the new one along.
      const flow = await create(
        content,
        bob,
        bobPersonal["personal-diagrams"],
        "Delta flow",
        "diagram",
        diagramText("Delta flow"),
      );
      await save(
        content,
        bob,
        guide.id,
        `# Delta guide\n\nNow with more.\n\n${part(sketch.id)}\n\n${part(flow.id)}\n`,
      );
      const again = await publishFolder(productFolder, null, "direct");
      assert.deepEqual(listed(again.plan), [
        ["Delta", "unchanged"],
        ["Delta flow", "create"],
        ["Delta guide", "update"],
        ["Delta sketch", "unchanged"],
      ]);
      assert.equal(again.copyOf(guide.id), first.copyOf(guide.id));
      const changed = await publishedText(first.copyOf(guide.id));
      assert.match(changed, /Now with more\./);
      assert.ok(changed.includes(part(again.copyOf(flow.id))), changed);
      assert.ok(changed.includes(part(first.copyOf(sketch.id))), changed);
    },
  );

  await t.test(
    "a Personal part already published into Public is named as its Public document, and updated there along when it changed",
    async () => {
      const sketch = await create(
        content,
        bob,
        bobPersonal["personal-diagrams"],
        "Known sketch",
        "diagram",
        diagramText("Known sketch"),
      );
      const shared = await submit(bob, sketch.id, pub["public-assets"]);
      await approve(erin, shared);
      const twin = (await publicationOf(shared.id)).document_id;
      assert.equal((await row(sketch.id)).published_as, twin);
      const twinFirst = await publishedForReaders(twin);

      // 1. Unchanged: the notes name the Public sketch; nothing is
      // published into it again.
      const notes = await create(
        content,
        bob,
        bobPersonal["personal-documents"],
        "Known notes",
        "doc",
        `# Known notes\n\n${part(sketch.id)}\n`,
      );
      const proposal = await submit(bob, notes.id, pub["public-assets"]);
      await approve(erin, proposal);
      const created = await publishedForReaders(
        (await publicationOf(proposal.id)).document_id,
      );
      assertStampedText(
        await textOf(created.published_revision_id),
        `# Known notes\n\n${part(twin)}\n`,
      );
      assert.equal(
        (await pinOf(created.published_revision_id, ws(twin)))
          .source_publication_id,
        twinFirst.publication_id,
      );
      assert.equal((await row(twin)).publication_id, twinFirst.publication_id);

      // 2. Changed: Bob's newer sketch is published into the Public sketch
      // with the notes that name it.
      await save(content, bob, sketch.id, diagramText("Known sketch, redrawn"));
      const later = await create(
        content,
        bob,
        bobPersonal["personal-documents"],
        "Later known notes",
        "doc",
        `# Later known notes\n\n${part(sketch.id)}\n`,
      );
      const again = await submit(bob, later.id, pub["public-assets"]);
      await approve(erin, again);
      const twinNow = await publishedForReaders(twin);
      assert.notEqual(twinNow.publication_id, twinFirst.publication_id);
      assert.match(
        await textOf(twinNow.published_revision_id),
        /Known sketch, redrawn/,
      );
      assert.equal((await row(sketch.id)).published_as, twin);
      const laterNow = await publishedForReaders(
        (await publicationOf(again.id)).document_id,
      );
      assert.equal(
        (await pinOf(laterNow.published_revision_id, ws(twin)))
          .source_publication_id,
        twinNow.publication_id,
      );

      // 3. A folder publication naming it goes through as well: the folder
      // copy names the Public sketch, updated along when Bob changed it.
      await save(content, bob, sketch.id, diagramText("Known sketch, third"));
      const kit = (
        await folders.create({
          actor: bob.actor,
          input: {
            parentId: bobPersonal["personal-documents"],
            name: "Known kit",
            accessMode: "inherited",
            grants: [],
          },
          requestId: randomUUID(),
        })
      ).value;
      const guide = await create(
        content,
        bob,
        kit.id,
        "Known kit guide",
        "doc",
        `# Known kit guide\n\n${part(sketch.id)}\n`,
      );
      const folder = await publishFolder(kit.id, pub["public-assets"]);
      assert.deepEqual(listed(folder.plan), [["Known kit guide", "create"]]);
      const twinThird = await publishedForReaders(twin);
      assert.notEqual(twinThird.publication_id, twinNow.publication_id);
      assert.match(
        await textOf(twinThird.published_revision_id),
        /Known sketch, third/,
      );
      const guideText = await publishedText(folder.copyOf(guide.id));
      assertStampedText(guideText, `# Known kit guide\n\n${part(twin)}\n`);
    },
  );

  await t.test(
    "a product and its documentation that name each other as drafts publish together, whichever the owner saves (GitHub #25)",
    async (st) => {
      // As production holds them: written as drafts and then moved into
      // Public (as before Public published itself), the product names its
      // guide and the guide shows the product's draft.
      const moves = createMoveServices(settings);
      const erinRoot = (
        await folders.ensurePersonalArea({
          actor: erin.actor,
          requestId: randomUUID(),
        })
      ).value.id;
      const intoPublic = async (folderId) => {
        const preview = await moves.preview({
          actor: erin.actor,
          kind: "folder",
          resourceId: folderId,
          destinationFolderId: pub["public-products"],
          requestId: randomUUID(),
        });
        await moves.commit({
          actor: erin.actor,
          kind: "folder",
          resourceId: folderId,
          input: {
            previewId: preview.id,
            destinationFolderId: pub["public-products"],
            expectedDestinationEtag: preview.destinationEtag,
            acknowledgeExposure: preview.broadensAccess,
          },
          ifMatch: preview.sourceEtag,
          requestId: randomUUID(),
        });
      };
      const blocks = createBlockServices(settings);
      // DG-414: `chart` gives the guide a chart block its text shows, edited
      // after the save, so the resealed publication is seen to show what the
      // saved head pinned.
      const loop = async (name, slug, { chart = false } = {}) => {
        const created = await postJson(erin, "/api/v1/products", {
          parentFolderId: erinRoot,
          name,
          slug,
        });
        assert.equal(created.status, 201, created.body);
        const product = created.json.document;
        const folder = (await row(product.id)).folder_id;
        const guide = await create(
          before,
          erin,
          folder,
          `${name} guide`,
          "doc",
          `# ${name} guide\n\nHow to use it.\n`,
        );
        await save(
          before,
          erin,
          product.id,
          `${await headText(product.id)}defaults:\n  documentation: ${ws(guide.id)}\n`,
        );
        const shown = chart
          ? (
              await blocks.create({
                actor: erin.actor,
                documentId: guide.id,
                input: {
                  kind: "chart",
                  title: `${name} chart`,
                  definition: CHART,
                },
                requestId: randomUUID(),
              })
            ).value
          : null;
        await save(
          before,
          erin,
          guide.id,
          `# ${name} guide\n\n::product{ref="${ws(product.id)}" show=name}\n${shown ? `\n::block{ref="blk/${shown.id}"}\n` : ""}`,
        );
        const savedHead = (await row(guide.id)).head_revision_id;
        if (shown)
          await blocks.update({
            actor: erin.actor,
            documentId: guide.id,
            blockId: shown.id,
            input: { definition: CHART_2 },
            ifMatch: (
              await blocks.get({
                actor: erin.actor,
                documentId: guide.id,
                blockId: shown.id,
              })
            ).etag,
            requestId: randomUUID(),
          });
        await intoPublic(folder);
        assert.equal((await row(product.id)).folder_id, folder);
        const productDraft = await row(product.id);
        assert.equal(productDraft.publication_id, null);
        const guideDraft = await row(guide.id);
        assert.equal(guideDraft.publication_id, null);
        const back = await pinOf(guideDraft.head_revision_id, ws(product.id));
        assert.equal(
          back.dependency_revision_id,
          productDraft.head_revision_id,
        );
        assert.equal(back.source_publication_id, null);
        return { product, guide, chart: shown, savedHead };
      };
      const publicationDocument = async (publicationId) =>
        (
          await db.query("SELECT document_id FROM publications WHERE id=$1", [
            publicationId,
          ])
        ).rows[0]?.document_id;
      // Both are published, each current publication pins a publication of
      // the other, and a reader opens the product.
      const together = async ({ product, guide }) => {
        assert.deepEqual(autoPublishFailures(), []);
        const productNow = await publishedForReaders(product.id);
        const guideNow = await publishedForReaders(guide.id);
        const toGuide = await pinOf(
          productNow.published_revision_id,
          ws(guide.id),
        );
        assert.equal(
          await publicationDocument(toGuide.source_publication_id),
          guide.id,
        );
        const toProduct = await pinOf(
          guideNow.published_revision_id,
          ws(product.id),
        );
        assert.equal(
          await publicationDocument(toProduct.source_publication_id),
          product.id,
        );
        const read = await getHttp(bob, `/api/v1/products/${product.id}`);
        assert.equal(read.status, 200, read.body);
      };

      const ring = await loop("Ring", "ring-together", { chart: true });
      await save(
        content,
        erin,
        ring.product.id,
        `${await headText(ring.product.id)}# saved\n`,
      );
      await together(ring);
      // The guide, published along before the product it names was, is
      // published again once it is (resealed): a new revision of the guide
      // that shows the block revision the saved head pinned, not the edit.
      const blockPins = async (revisionId) =>
        (
          await db.query(
            "SELECT p.block_id,p.document_id,r.number,r.definition_yaml FROM revision_block_pins p JOIN document_block_revisions r ON r.id=p.block_revision_id WHERE p.revision_id=$1 ORDER BY p.block_id",
            [revisionId],
          )
        ).rows.map((r) => [
          r.block_id,
          r.document_id,
          r.number,
          r.definition_yaml,
        ]);
      const pinnedFirst = [[ring.chart.id, ring.guide.id, 1, CHART]];
      assert.deepEqual(await blockPins(ring.savedHead), pinnedFirst);
      const resealed = (await row(ring.guide.id)).published_revision_id;
      assert.notEqual(resealed, ring.savedHead);
      const resealedRow = (
        await db.query(
          "SELECT document_id,parent_revision_id FROM revisions WHERE id=$1",
          [resealed],
        )
      ).rows[0];
      assert.equal(resealedRow.document_id, ring.guide.id);
      assert.notEqual(resealedRow.parent_revision_id, null);
      assert.deepEqual(await blockPins(resealed), pinnedFirst);
      const edited = await blocks.get({
        actor: erin.actor,
        documentId: ring.guide.id,
        blockId: ring.chart.id,
      });
      assert.equal(edited.value.definition, CHART_2);
      assert.equal(edited.value.revision.number, 2);

      const loop2 = await loop("Hoop", "hoop-together");
      await save(
        content,
        erin,
        loop2.guide.id,
        `# Hoop guide\n\n::product{ref="${ws(loop2.product.id)}" show=name}\n\nSaved.\n`,
      );
      await together(loop2);

      await st.test(
        "DG-437: the database takes a reseal only with the bytes of the revision it publishes again",
        async () => {
          const bindTo = (target, key) => {
            const value = target[key];
            return typeof value === "function" ? value.bind(target) : value;
          };
          // Review services whose appends to `documentId`, once it is
          // published (the reseal's: its first publication in the run
          // appends nothing new to it), have their text passed through
          // `change`; `calls` counts them.
          const resealing = (documentId, change) => {
            const calls = { count: 0 };
            const services = createReviewServices({
              ...settings,
              loadEngine,
              store: new Proxy(store, {
                get(target, key) {
                  if (key !== "transaction") return bindTo(target, key);
                  return (fn, options) =>
                    target.transaction(
                      (tx) =>
                        fn(
                          new Proxy(tx, {
                            get(tt, k) {
                              if (k !== "documents") return bindTo(tt, k);
                              return new Proxy(tt.documents, {
                                get(d, m) {
                                  if (m !== "append") return bindTo(d, m);
                                  return async (input, ...rest) => {
                                    if (
                                      input.documentId !== documentId ||
                                      !(await d.get(documentId))?.publicationId
                                    )
                                      return d.append(input, ...rest);
                                    calls.count++;
                                    const text = Buffer.from(
                                      input.revision.sourceBytes,
                                    ).toString("utf8");
                                    return d.append(
                                      {
                                        ...input,
                                        revision: {
                                          ...input.revision,
                                          sourceBytes: new Uint8Array(
                                            Buffer.from(change(text), "utf8"),
                                          ),
                                        },
                                      },
                                      ...rest,
                                    );
                                  };
                                },
                              });
                            },
                          }),
                        ),
                      options,
                    );
                },
              }),
            });
            return { services, calls };
          };
          const publishHead = (services, id) =>
            services.publishPublicHead({
              actor: erin.actor,
              documentId: id,
              requestId: randomUUID(),
            });
          const revisionsOf = async (id) =>
            (
              await db.query(
                "SELECT id FROM revisions WHERE document_id=$1 ORDER BY id",
                [id],
              )
            ).rows.map((r) => r.id);

          const held = await loop("Tamper", "tamper-together");
          const guideBefore = await row(held.guide.id),
            productBefore = await row(held.product.id),
            guideRevisions = await revisionsOf(held.guide.id),
            productRevisions = await revisionsOf(held.product.id);
          // One word of the guide's heading changed in the reseal's append,
          // after the service's own check: the database refuses it, and
          // the whole run (both publications) is rolled back.
          const tampered = resealing(held.guide.id, (text) => {
            assert.match(text, /Tamper guide/);
            return text.replace("Tamper guide", "Tamper gwide");
          });
          await assert.rejects(
            publishHead(tampered.services, held.product.id),
            (error) => {
              assert.equal(error.code, "invalid-input");
              let cause = error.cause;
              while (
                cause &&
                !(
                  cause.code === "23514" &&
                  /exact approved publication required in transaction/.test(
                    cause.message ?? "",
                  )
                )
              )
                cause = cause.cause;
              assert.ok(cause, "the database's approval check refused it");
              return true;
            },
          );
          assert.equal(tampered.calls.count, 1, "the reseal was tampered");
          assert.deepEqual(await row(held.guide.id), guideBefore);
          assert.deepEqual(await row(held.product.id), productBefore);
          assert.deepEqual(await revisionsOf(held.guide.id), guideRevisions);
          assert.deepEqual(
            await revisionsOf(held.product.id),
            productRevisions,
          );

          // The control: the same services, the reseal's bytes unchanged.
          const honest = resealing(held.guide.id, (text) => text);
          const published = await publishHead(honest.services, held.product.id);
          assert.ok(published?.publicationId, "the product is published");
          assert.equal(honest.calls.count, 1, "the guide was resealed");
          await together(held);
          const guideNow = await row(held.guide.id);
          const resealed = (
            await db.query(
              "SELECT r.parent_revision_id,p.resealed_revision_id,convert_from(r.source_bytes,'UTF8') AS text,convert_from(parent.source_bytes,'UTF8') AS parent_text FROM revisions r JOIN revisions parent ON parent.id=r.parent_revision_id JOIN publications pub ON pub.revision_id=r.id JOIN proposals p ON p.id=pub.proposal_id WHERE r.id=$1",
              [guideNow.published_revision_id],
            )
          ).rows[0];
          // The proposal names the revision it published again: the
          // resealed revision's parent, whose bytes it keeps.
          assert.equal(
            resealed.resealed_revision_id,
            resealed.parent_revision_id,
          );
          assert.equal(resealed.text, resealed.parent_text);
          assert.match(resealed.text, /# Tamper guide/);
        },
      );
    },
  );

  // DG-610: the workspace's brand settings, as an administrator saved them (both off is the
  // default); every case below leaves them off.
  const allowInPublic = (offBrandPublic, folderSystemsPublic = false) =>
    db.query(
      "INSERT INTO brand_settings(tenant_id,off_brand_public,folder_systems_public,updated_by) VALUES($1,$2,$3,$4) ON CONFLICT (tenant_id) DO UPDATE SET off_brand_public=$2,folder_systems_public=$3,updated_by=$4,version=brand_settings.version+1,updated_at=clock_timestamp()",
      [tenantId, offBrandPublic, folderSystemsPublic, erin.actor.id],
    );
  const brandRefused = (promise, rule = "off-brand-public") =>
    rejectsWith(promise, ["invalid-input"]).then((error) => {
      assert.equal(error.rule, rule);
      return error.brandRefusal;
    });
  /** An off-brand diagram whose text holds one colour value. */
  const offText = (title) => `brand: off\n${diagramText(`"${title} #ff0000"`)}`;

  await t.test(
    "DG-610: the setting switched off between submission and approval refuses the approval",
    async () => {
      const sketch = await create(
        content,
        bob,
        bobPersonal["personal-diagrams"],
        "Off sketch",
        "diagram",
        offText("Off sketch"),
      );
      await brandRefused(submit(bob, sketch.id, pub["public-assets"]));
      await allowInPublic(true);
      const proposal = await submit(bob, sketch.id, pub["public-assets"]);
      await allowInPublic(false);
      const refusal = await brandRefused(approve(erin, proposal));
      assert.equal(refusal.documentId, sketch.id);
      assert.equal(refusal.setting, "offBrandPublic");
      assert.equal(await publicationOf(proposal.id), undefined);
      assert.equal((await row(sketch.id)).published_as, null);
    },
  );

  await t.test(
    "DG-610: an off-brand part copied along refuses the approval and tells the approver nothing of its text",
    async () => {
      const sketch = await create(
        content,
        bob,
        bobPersonal["personal-diagrams"],
        "Off part",
        "diagram",
        offText("Off part"),
      );
      const notes = await create(
        content,
        bob,
        bobPersonal["personal-documents"],
        "On-brand notes",
        "doc",
        `# On-brand notes\n\n${part(sketch.id)}\n`,
      );
      const proposal = await submit(bob, notes.id, pub["public-assets"]);
      const refusal = await brandRefused(approve(erin, proposal));
      assert.deepEqual(refusal, {
        documentId: notes.id,
        designSystem: null,
        setting: "offBrandPublic",
        redraw: false,
        colourValues: [],
      });
      assert.equal(await publicationOf(proposal.id), undefined);
      assert.equal((await row(sketch.id)).published_as, null);
    },
  );

  await t.test(
    "DG-610: a folder approved by someone else with an off-brand part updated along names the Public document only",
    async () => {
      const sketch = await create(
        content,
        bob,
        bobPersonal["personal-diagrams"],
        "Twin sketch",
        "diagram",
        diagramText("Twin sketch"),
      );
      const shared = await submit(bob, sketch.id, pub["public-assets"]);
      await approve(erin, shared);
      const twin = (await publicationOf(shared.id)).document_id;
      const twinBefore = await row(twin);
      await save(content, bob, sketch.id, offText("Twin sketch"));
      const kit = (
        await folders.create({
          actor: bob.actor,
          input: {
            parentId: bobPersonal["personal-documents"],
            name: "Twin kit",
            accessMode: "inherited",
            grants: [],
          },
          requestId: randomUUID(),
        })
      ).value;
      await create(
        content,
        bob,
        kit.id,
        "Twin guide",
        "doc",
        `# Twin guide\n\n${part(sketch.id)}\n`,
      );
      const input = { destinationFolderId: pub["public-assets"] };
      // Bob, whose text it is, is told what refuses it.
      const plan = await publications.preview({
        actor: bob.actor,
        folderId: kit.id,
        input,
        requestId: randomUUID(),
      });
      const blocker = plan.blockers.find((b) => b.code === "off-brand-public");
      assert.ok(blocker, JSON.stringify(plan.blockers));
      await allowInPublic(true);
      const requested = await publications.create({
        actor: bob.actor,
        input: { sourceFolderId: kit.id, ...input },
        requestId: randomUUID(),
      });
      await allowInPublic(false);
      const refusal = await brandRefused(
        publications.approve({
          actor: erin.actor,
          folderPublicationId: requested.value.id,
          input: { comment: "Welcome." },
          ifMatch: requested.etag,
          idempotencyKey: randomUUID(),
          requestId: randomUUID(),
        }),
      );
      assert.deepEqual(refusal, {
        documentId: twin,
        designSystem: null,
        setting: "offBrandPublic",
        redraw: false,
        colourValues: [],
      });
      assert.deepEqual(await row(twin), twinBefore);
      const still = await publications.get({
        actor: bob.actor,
        folderPublicationId: requested.value.id,
      });
      assert.equal(still.value.status, "submitted");
    },
  );
});
