import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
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
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { createDesignDefaultServices } from "../../server/managed/design-default-services.mjs";
import {
  readStarterDesigns,
  seedStarterDesigns,
} from "../../server/managed/starter-seed.mjs";
import { stageStarterContent } from "../build-managed.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * DG-315 (owner decision 2026-11-05) on PostgreSQL, through the real
 * composition and routes: a suggestion to a Public document merges with
 * what its owner saved since. Erin (an administrator, who owns the Public
 * area) creates a diagram and a Markdown document in Public › Assets; each
 * save there is published at once. Bob, an ordinary signed-in person,
 * copies a publication into his Personal area, edits the copy and suggests
 * it, while Erin keeps saving. Erin's approval merges Bob's change into the
 * current Public version: both changes land in the Public head and its
 * publication, and Carol, another reader, reads them. A clash is refused
 * as `merge-conflict` and writes nothing; Bob then resolves it in his copy
 * and suggests again. A reconcile also works from a Personal original
 * published into Public.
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
const cursorKeys = `it:${Buffer.alloc(32, 5).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const DIAGRAM =
  'diagram: "1"\ntitle: Flow\nkind: architecture\nnodes:\n  - id: a\n';
// DG-317: every stored heading carries its comment id, so the fixture is the
// text as Atlas stores it and each merge compares exact bytes.
const DOC = [
  "# Payments {#payments}",
  "",
  "Intro paragraph.",
  "",
  "## Flow {#flow}",
  "",
  "Card is charged.",
  "",
  "## Risks {#risks}",
  "",
  "Fraud.",
  "",
].join("\n");
const edit = (text, from, to) => {
  assert.ok(text.includes(from), from);
  return text.replace(from, to);
};

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-public-merge-db-"));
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
          const json = /^application\/(problem\+)?json/.test(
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

test("Public suggestions merge on PostgreSQL: an approval keeps the owner's later saves and the suggested change", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_public_merge_${randomUUID().replaceAll("-", "")}`;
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
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-public-merge-"));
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
  // Bob and Carol are ordinary signed-in people; Erin is an administrator.
  const bob = await employee("Bob"),
    carol = await employee("Carol"),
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
  const folders = createFolderServices({
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence,
    ...compatibility,
    directory,
  });
  const logged = [];
  // DG-408: the composed content services, for a save as stored before DG-317.
  // DG-437: the composed review services' configuration, for an approval
  // whose appended bytes are changed past the service's check.
  let content, reviewConfig;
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
      createContentServices: (config) =>
        (content = createContentServices({ ...config, ...compatibility })),
      createReviewServices: (config) =>
        createReviewServices(
          (reviewConfig = { ...config, ...compatibility, loadEngine }),
        ),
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
  const postJson = (who, path, body, extra = {}) => {
    const text = JSON.stringify(body);
    return call(port, path, {
      method: "POST",
      headers: {
        ...cookie(who),
        Origin: ORIGIN,
        "X-CSRF-Token": who.csrf,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
        ...extra,
      },
      body: text,
    });
  };
  const row = async (id) =>
    (
      await db.query(
        "SELECT d.id,d.publication_id,d.head_revision_id,d.version,p.revision_id AS published_revision_id,r.document_id AS published_revision_document_id FROM documents d LEFT JOIN publications p ON p.id=d.publication_id LEFT JOIN revisions r ON r.id=p.revision_id WHERE d.id=$1",
        [id],
      )
    ).rows[0];
  const textOf = async (revisionId) =>
    (
      await db.query("SELECT source_bytes FROM revisions WHERE id=$1", [
        revisionId,
      ])
    ).rows[0].source_bytes.toString();
  const counts = async (id) =>
    (
      await db.query(
        "SELECT (SELECT count(*) FROM revisions WHERE document_id=$1)::int AS revisions,(SELECT count(*) FROM publications WHERE document_id=$1)::int AS publications",
        [id],
      )
    ).rows[0];
  const documentEtag = async (id) =>
    aggregateEtag({
      tenantId,
      kind: "document",
      id,
      version: (await row(id)).version,
    });
  const assertError = (response, status, code) => {
    assert.equal(response.status, status, response.body);
    assert.equal(response.json?.code, code, response.body);
  };
  const createHttp = async (who, folderId, title, kind, yaml) => {
    const response = await postJson(who, "/api/v1/documents", {
      folderId,
      title,
      kind,
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
    assert.equal(response.status, 201, response.body);
    return response.json;
  };
  /** A save of `text` on the document's current head. */
  const save = async (who, id, text, extra = {}) => {
    const response = await postJson(
      who,
      `/api/v1/documents/${id}/revisions`,
      {
        expectedRevisionId: (await row(id)).head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary: "Save",
        ...extra,
      },
      { "If-Match": await documentEtag(id) },
    );
    assert.equal(response.status, 201, response.body);
    return response.json;
  };
  /** Erin's save in Public, published at once. */
  const ownerSave = async (id, text) => {
    await save(erin, id, text, {
      reviewBasePublicationId: (await row(id)).publication_id,
    });
    const after = await row(id);
    assert.equal(after.published_revision_id, after.head_revision_id);
    return after;
  };
  const copyOf = async (who, sourcePublicationId) => {
    const copied = await postJson(who, "/api/v1/copies", {
      sourcePublicationId,
    });
    assert.equal(copied.status, 201, copied.body);
    return copied.json.documentId;
  };
  const suggest = async (
    who,
    targetDocumentId,
    from,
    expectedPublicationId,
  ) => {
    const response = await postJson(who, "/api/v1/proposals", {
      targetDocumentId,
      submittedDocumentId: from,
      submittedRevisionId: (await row(from)).head_revision_id,
      expectedPublicationId,
      summary: "Suggested change",
    });
    assert.equal(response.status, 201, response.body);
    return response.json;
  };
  const proposalEtag = async (who, proposalId) => {
    const response = await getHttp(who, `/api/v1/proposals/${proposalId}`);
    assert.equal(response.status, 200, response.body);
    return response.headers.etag;
  };
  const redrawOf = async (proposalId) =>
    (
      await db.query("SELECT redraw_design FROM proposals WHERE id=$1", [
        proposalId,
      ])
    ).rows[0].redraw_design;
  /**
   * DG-610: what an approver of `proposal` sends of the text they were shown: with a redraw the
   * digest its merge read answers now; otherwise nothing, as the browser does.
   */
  const shownNow = async (who, proposal) =>
    (await redrawOf(proposal.id)) === null
      ? {}
      : {
          publishedTextDigest:
            (await mergeOf(who, proposal.id)).publishedTextDigest ?? undefined,
        };
  const approve = async (who, proposal, shown = null) =>
    postJson(
      who,
      `/api/v1/proposals/${proposal.id}/approve`,
      {
        expectedPublicationId: proposal.expectedPublicationId,
        submittedRevisionId: proposal.submittedRevisionId,
        comment: "Approved.",
        ...(shown ?? (await shownNow(who, proposal))),
      },
      {
        "If-Match": await proposalEtag(who, proposal.id),
        "Idempotency-Key": randomUUID(),
      },
    );
  const mergeOf = async (who, proposalId) => {
    const response = await getHttp(
      who,
      `/api/v1/proposals/${proposalId}/merge`,
    );
    assert.equal(response.status, 200, response.body);
    return response.json;
  };
  const reconcile = async (who, proposalId, documentId) =>
    postJson(
      who,
      `/api/v1/proposals/${proposalId}/reconcile`,
      { expectedRevisionId: (await row(documentId)).head_revision_id },
      { "If-Match": await proposalEtag(who, proposalId) },
    );
  /** The published text `who` reads of the document. */
  const published = async (who, id) => {
    const response = await getHttp(who, `/api/v1/documents/${id}/published`);
    assert.equal(response.status, 200, response.body);
    return JSON.parse(response.body).snapshot.root.yaml;
  };
  /** The Public head is the published revision, of the document itself. */
  const assertHeadPublished = async (id) => {
    const now = await row(id);
    assert.equal(now.published_revision_id, now.head_revision_id);
    assert.equal(now.published_revision_document_id, id);
    return now;
  };

  const publicArea = await folders.ensurePublicArea({
    actor: erin.actor,
    requestId: randomUUID(),
  });
  const pub = Object.fromEntries(
    Object.entries(publicArea.children).map(([slot, f]) => [slot, f.id]),
  );
  const bobPersonal = (
    await folders.ensurePersonalArea({
      actor: bob.actor,
      requestId: randomUUID(),
    })
  ).value.id;

  let flow;
  await t.test(
    "a diagram suggestion based on an earlier publication merges with the owner's later save",
    async () => {
      flow = await createHttp(
        erin,
        pub["public-assets"],
        "Flow",
        "diagram",
        DIAGRAM,
      );
      const first = (await row(flow.id)).publication_id;
      const copy = await copyOf(bob, first);
      await save(bob, copy, `${DIAGRAM}  - id: b\n`);
      await ownerSave(flow.id, edit(DIAGRAM, "title: Flow", "title: Payments"));
      const proposal = await suggest(bob, flow.id, copy, first);
      const preview = await mergeOf(erin, proposal.id);
      assert.equal(preview.status, "merged", JSON.stringify(preview));
      assert.equal(preview.basePublicationId, first);
      assert.equal(
        preview.currentPublicationId,
        (await row(flow.id)).publication_id,
      );
      assert.match(preview.yaml, /title: Payments/);
      assert.match(preview.yaml, /- id: b/);
      assert.deepEqual(preview.conflicts, []);

      const approved = await approve(erin, proposal);
      assert.equal(approved.status, 201, approved.body);
      const after = await assertHeadPublished(flow.id);
      assert.equal(approved.json.revisionId, after.head_revision_id);
      const text = await textOf(after.head_revision_id);
      assert.match(text, /title: Payments/);
      assert.match(text, /- id: a\n {2}- id: b/);
      assert.equal(text, preview.yaml);
      // The approver's save of the merge, then the same text as Bob's
      // revision against the proposal's base, which is what is published
      // (a publication is of its proposal author's revision).
      const made = (
        await db.query(
          "SELECT r.actor_id,r.review_base_publication_id,p.actor_id AS parent_actor_id,p.source_bytes AS parent_bytes FROM revisions r JOIN revisions p ON p.id=r.parent_revision_id WHERE r.id=$1",
          [after.head_revision_id],
        )
      ).rows[0];
      assert.equal(made.actor_id, bob.actor.id);
      assert.equal(made.review_base_publication_id, first);
      assert.equal(made.parent_actor_id, erin.actor.id);
      assert.equal(made.parent_bytes.toString(), text);
      const read = await published(carol, flow.id);
      assert.match(read, /Payments/);
      assert.match(read, /- id: b\n/);
    },
  );

  await t.test(
    "the approved change survives the owner's next save",
    async () => {
      const head = await row(flow.id);
      const text = await textOf(head.head_revision_id);
      await ownerSave(flow.id, `${text}  - id: c\n`);
      const after = await assertHeadPublished(flow.id);
      const now = await textOf(after.head_revision_id);
      assert.match(now, /title: Payments/);
      assert.match(now, /- id: b\n {2}- id: c/);
      const read = await published(carol, flow.id);
      assert.match(read, /- id: b\n/);
      assert.match(read, /- id: c\n/);
    },
  );

  await t.test(
    "a Markdown suggestion merges line by line with the owner's later save",
    async () => {
      const doc = await createHttp(
        erin,
        pub["public-assets"],
        "Payments notes",
        "doc",
        DOC,
      );
      const first = (await row(doc.id)).publication_id;
      const copy = await copyOf(bob, first);
      await save(bob, copy, edit(DOC, "Fraud.", "Fraud and chargebacks."));
      await ownerSave(
        doc.id,
        edit(DOC, "Intro paragraph.", "Intro paragraph, owner edit."),
      );
      const proposal = await suggest(bob, doc.id, copy, first);
      const expected = edit(
        edit(DOC, "Intro paragraph.", "Intro paragraph, owner edit."),
        "Fraud.",
        "Fraud and chargebacks.",
      );
      const preview = await mergeOf(erin, proposal.id);
      assert.equal(preview.status, "merged", JSON.stringify(preview));
      assert.equal(preview.yaml, expected);
      const approved = await approve(erin, proposal);
      assert.equal(approved.status, 201, approved.body);
      const after = await assertHeadPublished(doc.id);
      assert.equal(await textOf(after.head_revision_id), expected);
      const read = await published(carol, doc.id);
      assert.match(read, /owner edit/);
      assert.match(read, /chargebacks/);
    },
  );

  await t.test(
    "a clash is refused as merge-conflict and writes nothing; the suggester resolves it in the copy and suggests again",
    async () => {
      const doc = await createHttp(
        erin,
        pub["public-assets"],
        "Card notes",
        "doc",
        DOC,
      );
      const first = (await row(doc.id)).publication_id;
      const copy = await copyOf(bob, first);
      await save(
        bob,
        copy,
        edit(DOC, "Card is charged.", "Card is charged once."),
      );
      const current = await ownerSave(
        doc.id,
        edit(DOC, "Card is charged.", "Card is charged later."),
      );
      const proposal = await suggest(bob, doc.id, copy, first);
      const preview = await mergeOf(erin, proposal.id);
      assert.equal(preview.status, "conflicts", JSON.stringify(preview));
      assert.equal(preview.yaml, null);
      assert.deepEqual(preview.conflicts, [
        {
          path: [7],
          base: "Card is charged.\n",
          ours: "Card is charged once.\n",
          theirs: "Card is charged later.\n",
        },
      ]);
      const before = { row: await row(doc.id), counts: await counts(doc.id) };
      assertError(await approve(erin, proposal), 409, "merge-conflict");
      assert.deepEqual(
        { row: await row(doc.id), counts: await counts(doc.id) },
        before,
      );
      // A reconcile reports the same clash and writes nothing either.
      const copyBefore = await row(copy);
      const reconciled = await reconcile(bob, proposal.id, copy);
      assert.equal(reconciled.status, 200, reconciled.body);
      assert.equal(reconciled.json.outcome, "conflicts");
      assert.equal(reconciled.json.revisionId, null);
      assert.deepEqual(reconciled.json.conflicts, preview.conflicts);
      assert.deepEqual(await row(copy), copyBefore);
      // Bob resolves the clash in his copy, on the current publication.
      const resolved = edit(
        DOC,
        "Card is charged.",
        "Card is charged later, once.",
      );
      await save(bob, copy, resolved, {
        reviewBasePublicationId: current.publication_id,
      });
      const again = await suggest(bob, doc.id, copy, current.publication_id);
      assert.equal((await mergeOf(erin, again.id)).status, "current");
      const approved = await approve(erin, again);
      assert.equal(approved.status, 201, approved.body);
      const after = await assertHeadPublished(doc.id);
      assert.equal(await textOf(after.head_revision_id), resolved);
      assert.match(await published(carol, doc.id), /later, once/);
    },
  );

  await t.test(
    "a suggestion from a copy based on the current publication publishes the Public head",
    async () => {
      const doc = await createHttp(
        erin,
        pub["public-assets"],
        "Current notes",
        "doc",
        DOC,
      );
      const first = (await row(doc.id)).publication_id;
      const copy = await copyOf(bob, first);
      const changed = edit(DOC, "Fraud.", "Fraud, current.");
      await save(bob, copy, changed);
      const proposal = await suggest(bob, doc.id, copy, first);
      const approved = await approve(erin, proposal);
      assert.equal(approved.status, 201, approved.body);
      const after = await assertHeadPublished(doc.id);
      assert.notEqual(after.publication_id, first);
      assert.equal(await textOf(after.head_revision_id), changed);
      // The owner's next save starts from the approved text.
      await ownerSave(doc.id, edit(changed, "# Payments", "# Payments (v2)"));
      const now = await textOf((await row(doc.id)).head_revision_id);
      assert.match(now, /Fraud, current\./);
    },
  );

  await t.test(
    "a Personal original published into Public reconciles with the owner's later save",
    async () => {
      const original = await createHttp(
        bob,
        bobPersonal,
        "Bob notes",
        "doc",
        DOC,
      );
      const folderProposal = await postJson(bob, "/api/v1/proposals", {
        targetFolderId: pub["public-assets"],
        submittedDocumentId: original.id,
        submittedRevisionId: (await row(original.id)).head_revision_id,
        expectedPublicationId: null,
        summary: "Publish",
      });
      assert.equal(folderProposal.status, 201, folderProposal.body);
      const placed = await approve(erin, folderProposal.json);
      assert.equal(placed.status, 201, placed.body);
      const target = placed.json.documentId;
      assert.notEqual(target, original.id);
      const first = placed.json.id;
      // Bob edits his original, Erin the Public document.
      await save(bob, original.id, edit(DOC, "Fraud.", "Fraud, by Bob."));
      const current = await ownerSave(
        target,
        edit(DOC, "Intro paragraph.", "Intro, by Erin."),
      );
      const proposal = await suggest(bob, target, original.id, first);
      const reconciled = await reconcile(bob, proposal.id, original.id);
      assert.equal(reconciled.status, 200, reconciled.body);
      assert.equal(reconciled.json.outcome, "reconciled", reconciled.body);
      assert.equal(reconciled.json.documentId, original.id);
      assert.equal(
        reconciled.json.currentPublicationId,
        current.publication_id,
      );
      const both = edit(
        edit(DOC, "Intro paragraph.", "Intro, by Erin."),
        "Fraud.",
        "Fraud, by Bob.",
      );
      assert.equal(await textOf(reconciled.json.revisionId), both);
      const again = await suggest(
        bob,
        target,
        original.id,
        current.publication_id,
      );
      const approved = await approve(erin, again);
      assert.equal(approved.status, 201, approved.body);
      const after = await assertHeadPublished(target);
      assert.equal(await textOf(after.head_revision_id), both);
    },
  );

  await t.test(
    "DG-408: a merged suggestion stores every heading with its id",
    async () => {
      const doc = await createHttp(
        erin,
        pub["public-assets"],
        "Merge ids",
        "doc",
        DOC,
      );
      const first = (await row(doc.id)).publication_id;
      const copy = await copyOf(bob, first);
      // Bob's copy gains a heading as a save before DG-317 stored it, without an id: an
      // internal save that adds none.
      const withNotes = edit(
        DOC,
        "Fraud.\n",
        "Fraud.\n\n## Notes\n\nKeep receipts.\n",
      );
      const handle = await content.preparedCommands.prepareSave({
        actor: bob.actor,
        documentId: copy,
        input: {
          expectedRevisionId: (await row(copy)).head_revision_id,
          yaml: withNotes,
          schemaVersion: "1",
          summary: "Before ids",
        },
        ifMatch: await documentEtag(copy),
        requestId: randomUUID(),
      });
      await store.transaction(
        (tx) =>
          content.preparedCommands.execute(tx, {
            actor: bob.actor,
            prepared: handle,
          }),
        {
          policyMutation:
            content.preparedCommands.requiresPolicyMutation(handle),
        },
      );
      assert.equal(await textOf((await row(copy)).head_revision_id), withNotes);
      await ownerSave(
        doc.id,
        edit(DOC, "Intro paragraph.", "Intro paragraph, owner edit."),
      );
      const proposal = await suggest(bob, doc.id, copy, first);
      const expected = edit(
        withNotes,
        "Intro paragraph.",
        "Intro paragraph, owner edit.",
      );
      const preview = await mergeOf(erin, proposal.id);
      assert.equal(preview.status, "merged", JSON.stringify(preview));
      assert.equal(preview.yaml, expected);
      const approved = await approve(erin, proposal);
      assert.equal(approved.status, 201, approved.body);
      const after = await assertHeadPublished(doc.id);
      const stored = await textOf(after.head_revision_id);
      const ids = [...stored.matchAll(/^## Notes \{#(s-[a-z0-9]{3,8})\}$/gm)];
      assert.equal(ids.length, 1, stored);
      assert.equal(stored.replace(` {#${ids[0][1]}}`, ""), expected);
    },
  );

  const bindTo = (target, key) => {
    const value = target[key];
    return typeof value === "function" ? value.bind(target) : value;
  };
  const changedBytes = (revision, change) => ({
    ...revision,
    sourceBytes: new Uint8Array(
      Buffer.from(
        change(Buffer.from(revision.sourceBytes).toString("utf8")),
        "utf8",
      ),
    ),
  });
  /**
   * The composed review services, but the bytes of the revision they write as Bob's are
   * `change`d on the way to the database: the one appended to `documentId`, or, with null, the
   * first one of a document an approval creates.
   */
  const appendingAsBob = (documentId, change) => {
    const altered = (documents, m) => {
      if (m === "append" && documentId !== null)
        return (input, ...rest) =>
          documents.append(
            input.documentId !== documentId ||
              input.revision.actorId !== bob.actor.id
              ? input
              : { ...input, revision: changedBytes(input.revision, change) },
            ...rest,
          );
      if (m === "createWithRevision" && documentId === null)
        return (input, ...rest) =>
          documents.createWithRevision(
            { ...input, revision: changedBytes(input.revision, change) },
            ...rest,
          );
      return bindTo(documents, m);
    };
    return createReviewServices({
      ...reviewConfig,
      store: new Proxy(reviewConfig.store, {
        get(target, key) {
          if (key !== "transaction") return bindTo(target, key);
          return (fn, options) =>
            target.transaction(
              (tx) =>
                fn(
                  new Proxy(tx, {
                    get: (tt, k) =>
                      k === "documents"
                        ? new Proxy(tt.documents, { get: altered })
                        : bindTo(tt, k),
                  }),
                ),
              options,
            );
        },
      }),
    });
  };
  const approveAs = async (services, proposal) =>
    services.approve({
      actor: erin.actor,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: proposal.expectedPublicationId,
        submittedRevisionId: proposal.submittedRevisionId,
        comment: "Approved.",
        ...(await shownNow(erin, proposal)),
      },
      ifMatch: (
        await services.proposal({
          actor: erin.actor,
          proposalId: proposal.id,
        })
      ).etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
  /** The code, rule and message of an error and of every cause below it. */
  const causesOf = (error) => {
    const chain = [];
    for (let e = error; e && chain.length < 8; e = e.cause)
      chain.push(
        [e.code ?? e.name, e.rule, e.message].filter(Boolean).join(": "),
      );
    return chain.join(" <- ");
  };
  /**
   * The database's approval check (`check_review_publication`) refused `what`, nothing before
   * it. A failure names what was refused, and by what.
   */
  const refusedByDatabase = (error, what = "the approval") => {
    const refusal = `${what}: refused with ${causesOf(error)}`;
    assert.equal(error.code, "invalid-input", refusal);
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
    assert.ok(cause, `${refusal}; expected the database's approval check`);
    return true;
  };

  await t.test(
    "DG-437: the database takes a merged approval only as the approver's merged save",
    async () => {
      // A stale suggestion's approval saves the merge as the approver's
      // revision, then appends those bytes once more as the suggester's
      // revision and publishes that one (`merged`). Migration 098 holds
      // the published bytes to the merged save alone, never to the
      // submission it was merged from; the service's own check runs before
      // the write, so the bytes are changed as the repository appends Bob's
      // revision, past it (`appendingAsBob` above).
      const doc = await createHttp(
        erin,
        pub["public-assets"],
        "Refund notes",
        "doc",
        DOC,
      );
      const first = (await row(doc.id)).publication_id;
      const copy = await copyOf(bob, first);
      await save(bob, copy, edit(DOC, "Fraud.", "Fraud and refunds."));
      await ownerSave(
        doc.id,
        edit(DOC, "Intro paragraph.", "Intro paragraph, owner edit."),
      );
      const proposal = await suggest(bob, doc.id, copy, first);
      const expected = edit(
        edit(DOC, "Intro paragraph.", "Intro paragraph, owner edit."),
        "Fraud.",
        "Fraud and refunds.",
      );
      assert.equal((await mergeOf(erin, proposal.id)).status, "merged");
      const before = { row: await row(doc.id), counts: await counts(doc.id) };
      // The merged text with one more byte changed, with the owner's edit
      // changed, with a line added, and with the owner's edit undone (the
      // bytes of Bob's submission, which publishing would silently revert
      // the owner's edit with): none is the merged save, so the database
      // refuses each and nothing is written.
      const changes = [
        (text) => edit(text, "Card is charged.", "Card is charged twice."),
        (text) =>
          edit(text, "Intro paragraph, owner edit.", "Intro paragraph!"),
        (text) => `${text}\n`,
        (text) => {
          const submitted = edit(
            text,
            "Intro paragraph, owner edit.",
            "Intro paragraph.",
          );
          assert.equal(submitted, edit(DOC, "Fraud.", "Fraud and refunds."));
          return submitted;
        },
      ];
      for (const change of changes) {
        await assert.rejects(
          approveAs(appendingAsBob(doc.id, change), proposal),
          refusedByDatabase,
        );
        assert.deepEqual(
          { row: await row(doc.id), counts: await counts(doc.id) },
          before,
        );
      }
      // The control: through the same wrapper, untampered, the merge is
      // published as Bob's revision on top of the approver's save.
      await approveAs(
        appendingAsBob(doc.id, (text) => text),
        proposal,
      );
      const after = await assertHeadPublished(doc.id);
      assert.notEqual(after.publication_id, before.row.publication_id);
      assert.equal(await textOf(after.head_revision_id), expected);
      assert.equal(
        (
          await db.query("SELECT actor_id FROM revisions WHERE id=$1", [
            after.head_revision_id,
          ])
        ).rows[0].actor_id,
        bob.actor.id,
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

  await t.test(
    "DG-610: a stale suggestion whose merge brings in brand: off is refused at the approval",
    async () => {
      const text = `---\ntitle: Look notes\n---\n\n${DOC}`;
      const doc = await createHttp(
        erin,
        pub["public-assets"],
        "Look notes",
        "doc",
        text,
      );
      const first = (await row(doc.id)).publication_id;
      const copy = await copyOf(bob, first);
      const copied = await textOf((await row(copy)).head_revision_id);
      await save(
        bob,
        copy,
        edit(copied, "title: Look notes\n", "title: Look notes\nbrand: off\n"),
      );
      await allowInPublic(true);
      const proposal = await suggest(bob, doc.id, copy, first);
      await allowInPublic(false);
      await ownerSave(doc.id, edit(text, "Fraud.", "Fraud and refunds."));
      const before = { row: await row(doc.id), counts: await counts(doc.id) };
      assert.notEqual(before.row.publication_id, first);
      const refused = await approve(erin, proposal);
      assertError(refused, 400, "invalid-request");
      assert.equal(refused.json.rule, "off-brand-public", refused.body);
      assert.deepEqual(
        { row: await row(doc.id), counts: await counts(doc.id) },
        before,
      );
      // Allowed again, the same proposal publishes the merge.
      await allowInPublic(true);
      const approved = await approve(erin, proposal);
      await allowInPublic(false);
      assert.equal(approved.status, 201, approved.body);
      const merged = await textOf(
        (await assertHeadPublished(doc.id)).head_revision_id,
      );
      assert.match(merged, /brand: off/);
      assert.match(merged, /Fraud and refunds\./);
    },
  );

  // DG-610: the shipped designs, as the starter run seeds them; `plain` is the workspace's
  // default document design and `corporate` its default theme.
  const starter = join(engineDir, "starter-content");
  await stageStarterContent({
    from: fileURLToPath(new URL("../../", import.meta.url)),
    outDir: starter,
  });
  await seedStarterDesigns({
    store,
    tenantId,
    directory,
    administratorEvidence,
    actor: erin.actor,
    designs: await readStarterDesigns(starter),
  });
  const defaults = createDesignDefaultServices({
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence,
  });
  const defaultDocumentDesign = (design) =>
    defaults.setDefault({
      actor: erin.actor,
      input: { kind: "document-design", name: design },
      requestId: randomUUID(),
    });
  const LOOK = `---\ntitle: Look notes\n---\n\n${DOC}`;
  const OFF = edit(
    LOOK,
    "title: Look notes\n",
    "title: Look notes\nbrand: off # draft look\n",
  );
  const REDRAWN = edit(
    LOOK,
    "title: Look notes\n",
    "title: Look notes\ndesign: plain\n# draft look\n",
  );
  const submit = async (who, from, target, extra = {}) =>
    postJson(who, "/api/v1/proposals", {
      submittedDocumentId: from,
      submittedRevisionId: (await row(from)).head_revision_id,
      summary: "Suggested change",
      ...target,
      ...extra,
    });
  /** A Public document of Erin's and Bob's off-brand copy of it. */
  const offBrandCopy = async (title) => {
    const doc = await createHttp(
      erin,
      pub["public-assets"],
      title,
      "doc",
      LOOK,
    );
    const first = (await row(doc.id)).publication_id;
    const copy = await copyOf(bob, first);
    await save(bob, copy, OFF);
    return {
      doc,
      copy,
      target: { targetDocumentId: doc.id, expectedPublicationId: first },
    };
  };
  /** That copy, suggested with the redraw. */
  const offBrandSuggestion = async (title) => {
    const { doc, copy, target } = await offBrandCopy(title);
    const refused = await submit(bob, copy, target);
    assertError(refused, 400, "invalid-request");
    assert.equal(refused.json.rule, "off-brand-public", refused.body);
    assert.equal(refused.json.brandRefusal.redraw, true, refused.body);
    const sent = await submit(bob, copy, target, { redraw: true });
    assert.equal(sent.status, 201, sent.body);
    assert.equal(await redrawOf(sent.json.id), "plain");
    return { doc, copy, proposal: sent.json };
  };
  const plainServices = createReviewServices(reviewConfig);

  await t.test(
    "DG-610: a submit repeated with its key answers the same redraw; without the redraw it is another request",
    async () => {
      // Only MCP sends a key (`proposal_submit`); the HTTP route takes none.
      const { copy, target } = await offBrandCopy("Keyed redraw");
      const idempotencyKey = randomUUID();
      const input = {
        submittedDocumentId: copy,
        submittedRevisionId: (await row(copy)).head_revision_id,
        summary: "Suggested change",
        ...target,
      };
      const keyed = (extra) =>
        plainServices.submit({
          actor: bob.actor,
          input: { ...input, ...extra },
          idempotencyKey,
          requestId: randomUUID(),
        });
      const first = await keyed({ redraw: true });
      assert.equal(await redrawOf(first.id), "plain");
      assert.equal((await keyed({ redraw: true })).id, first.id);
      await assert.rejects(keyed({}), { name: "StoreError", code: "conflict" });
    },
  );

  await t.test(
    "DG-610: an approval publishes the redrawn text, and the database takes no other change",
    async () => {
      const { doc, copy, proposal } = await offBrandSuggestion("Redraw notes");
      const copyBefore = await row(copy);
      const before = { row: await row(doc.id), counts: await counts(doc.id) };
      const changes = {
        "another byte of the body": (text) => edit(text, "Fraud.", "Fraud!"),
        "another front-matter line": (text) =>
          edit(text, "title: Look notes", "title: Look note"),
        "a line more": (text) => `${text}\n`,
        "the comment dropped": (text) => edit(text, "# draft look\n", ""),
        "another design": (text) =>
          edit(text, "design: plain", "design: whitepaper"),
        "no design": (text) => edit(text, "design: plain\n", ""),
        "a version pin added": (text) =>
          edit(
            text,
            "design: plain\n",
            'design: plain\ndesign-version: "1.0.0"\n',
          ),
      };
      // These two are off brand. While the workspace keeps that out of Public, the service's own
      // rule refuses them over the text it is about to publish, before the database is asked.
      const offBrand = {
        "brand: off left in": (text) =>
          edit(text, "# draft look\n", "brand: off # draft look\n"),
        "the submitted text itself": () => OFF,
      };
      // Front matter that names a key twice cannot be read, so nobody knows its brand line: the
      // service's rule refuses it whatever the settings say, and the database is never asked.
      const designTwice = (text) =>
        edit(text, "design: plain\n", "design: plain\ndesign: plain\n");
      const refusedByRule = (error, what) => {
        const refusal = `${what}: refused with ${causesOf(error)}`;
        assert.equal(error.code, "invalid-input", refusal);
        assert.equal(error.rule, "off-brand-public", refusal);
        return true;
      };
      const refuses = async (what, change, refused) => {
        await assert.rejects(
          approveAs(appendingAsBob(doc.id, change), proposal),
          (error) => refused(error, what),
        );
        assert.deepEqual(
          { row: await row(doc.id), counts: await counts(doc.id) },
          before,
          what,
        );
      };
      for (const [what, change] of Object.entries(changes))
        await refuses(what, change, refusedByDatabase);
      for (const [what, change] of Object.entries(offBrand))
        await refuses(what, change, refusedByRule);
      await refuses("the design twice", designTwice, refusedByRule);
      // Where off brand is allowed in Public that rule is silent, and the database refuses them
      // too: the proposal asked for the redraw.
      await allowInPublic(true);
      try {
        for (const [what, change] of Object.entries(offBrand))
          await refuses(what, change, refusedByDatabase);
        await refuses(
          "the design twice, off brand allowed",
          designTwice,
          refusedByRule,
        );
      } finally {
        await allowInPublic(false);
      }
      // The control, untampered: the redrawn text is Public, and Bob's own copy is as it was.
      const approved = await approve(erin, proposal);
      assert.equal(approved.status, 201, approved.body);
      const after = await assertHeadPublished(doc.id);
      assert.equal(await textOf(after.head_revision_id), REDRAWN);
      assert.equal(await published(carol, doc.id), REDRAWN);
      assert.deepEqual(await row(copy), copyBefore);
      assert.equal(await textOf(copyBefore.head_revision_id), OFF);
    },
  );

  await t.test(
    "DG-610: a stale suggestion with a redraw publishes the merge, redrawn",
    async () => {
      const { doc, proposal } = await offBrandSuggestion("Redraw merge");
      await ownerSave(doc.id, edit(LOOK, "Fraud.", "Fraud and refunds."));
      const expected = edit(REDRAWN, "Fraud.", "Fraud and refunds.");
      const preview = await mergeOf(erin, proposal.id);
      assert.equal(preview.status, "merged", JSON.stringify(preview));
      assert.equal(preview.yaml, expected);
      const before = { row: await row(doc.id), counts: await counts(doc.id) };
      // Bob's submission redrawn, without the owner's later edit, is not the merge.
      await assert.rejects(
        approveAs(
          appendingAsBob(doc.id, () => REDRAWN),
          proposal,
        ),
        refusedByDatabase,
      );
      assert.deepEqual(
        { row: await row(doc.id), counts: await counts(doc.id) },
        before,
      );
      const approved = await approve(erin, proposal);
      assert.equal(approved.status, 201, approved.body);
      assert.equal(
        await textOf((await assertHeadPublished(doc.id)).head_revision_id),
        expected,
      );
    },
  );

  await t.test(
    "DG-610: a first publication with a redraw creates the Public copy redrawn, byte for byte",
    async () => {
      for (const { title, kind, off, redrawn, other } of [
        {
          title: "Redraw first",
          kind: "doc",
          off: OFF,
          redrawn: REDRAWN,
          other: (text) => edit(text, "Fraud.", "Fraud!"),
        },
        {
          title: "Redraw flow",
          kind: "diagram",
          off: `${DIAGRAM}brand: off\n`,
          other: (text) => edit(text, "title: Flow", "title: Flows"),
        },
      ]) {
        const own = await createHttp(bob, bobPersonal, title, kind, off);
        const sent = await submit(
          bob,
          own.id,
          { targetFolderId: pub["public-assets"], expectedPublicationId: null },
          { redraw: true },
        );
        assert.equal(sent.status, 201, sent.body);
        await assert.rejects(
          approveAs(appendingAsBob(null, other), sent.json),
          refusedByDatabase,
          title,
        );
        const approved = await approve(erin, sent.json);
        assert.equal(approved.status, 201, approved.body);
        const created = approved.json.documentId;
        assert.notEqual(created, own.id);
        const text = await textOf(
          (await assertHeadPublished(created)).head_revision_id,
        );
        if (kind === "doc") assert.equal(text, redrawn);
        else {
          assert.doesNotMatch(text, /^brand:/m);
          assert.equal(text.match(/^theme: corporate$/gm)?.length, 1, text);
          assert.equal(text.replace("theme: corporate\n", ""), DIAGRAM);
        }
        assert.equal(await textOf((await row(own.id)).head_revision_id), off);
      }
    },
  );

  await t.test(
    "DG-610: another default design since the submission is a conflict and writes nothing",
    async () => {
      const { doc, proposal } = await offBrandSuggestion("Redraw default");
      const before = { row: await row(doc.id), counts: await counts(doc.id) };
      // The text shown before the change; since then there is none to show.
      const shown = await shownNow(erin, proposal);
      assert.equal(shown.publishedTextDigest, sha(REDRAWN));
      await defaultDocumentDesign("whitepaper");
      const now = await mergeOf(erin, proposal.id);
      assert.equal(now.redraw.status, "unavailable");
      assert.equal(now.publishedTextDigest, null);
      const refused = await approve(erin, proposal, shown);
      assertError(refused, 409, "conflict");
      assert.deepEqual(
        { row: await row(doc.id), counts: await counts(doc.id) },
        before,
      );
      // The database holds the text to the stored name too: neither can be changed afterwards.
      await assert.rejects(
        db.query(
          "UPDATE proposals SET redraw_design='whitepaper' WHERE id=$1",
          [proposal.id],
        ),
        { code: "23514" },
      );
      await defaultDocumentDesign("plain");
      const approved = await approve(erin, proposal);
      assert.equal(approved.status, 201, approved.body);
      assert.equal(
        await textOf((await assertHeadPublished(doc.id)).head_revision_id),
        REDRAWN,
      );
    },
  );

  // DG-610: what an approver was shown and what the approval stores, and what the database takes.
  const proposalStatus = async (proposalId) =>
    (await db.query("SELECT status FROM proposals WHERE id=$1", [proposalId]))
      .rows[0].status;
  const stateOf = async (documentId, proposalId) => ({
    row: await row(documentId),
    counts: await counts(documentId),
    status: await proposalStatus(proposalId),
  });
  const documentCount = async () =>
    (await db.query("SELECT count(*)::int AS n FROM documents")).rows[0].n;
  /** A person's first publication of `own` into Public › Assets, with the redraw. */
  const sendFirst = async (own) => {
    const sent = await submit(
      bob,
      own.id,
      { targetFolderId: pub["public-assets"], expectedPublicationId: null },
      { redraw: true },
    );
    assert.equal(sent.status, 201, sent.body);
    assert.equal(await redrawOf(sent.json.id), "plain");
    return sent.json;
  };
  const createdText = async (approved) => {
    assert.equal(approved.status, 201, approved.body);
    return textOf(
      (await assertHeadPublished(approved.json.documentId)).head_revision_id,
    );
  };

  await t.test(
    "DG-610: a redraw is approved only as the text the approver was shown",
    async () => {
      const { doc, proposal } = await offBrandSuggestion("Shown redraw");
      const before = await stateOf(doc.id, proposal.id);
      assert.equal(before.status, "submitted");
      // No digest: the approver was not shown the redrawn text.
      assertError(await approve(erin, proposal, {}), 409, "conflict");
      assert.deepEqual(await stateOf(doc.id, proposal.id), before);
      const read = await mergeOf(erin, proposal.id);
      assert.equal(read.redraw.yaml, REDRAWN);
      assert.equal(read.publishedTextDigest, sha(REDRAWN));

      // Another version is published between the read and the approval.
      await ownerSave(doc.id, edit(LOOK, "Fraud.", "Fraud and refunds."));
      const since = await stateOf(doc.id, proposal.id);
      assert.notEqual(since.row.publication_id, before.row.publication_id);
      assertError(
        await approve(erin, proposal, {
          publishedTextDigest: read.publishedTextDigest,
        }),
        409,
        "conflict",
      );
      assert.deepEqual(await stateOf(doc.id, proposal.id), since);

      // Read again, the merge is what is approved and stored.
      const expected = edit(REDRAWN, "Fraud.", "Fraud and refunds.");
      const fresh = await mergeOf(erin, proposal.id);
      assert.equal(fresh.status, "merged", JSON.stringify(fresh));
      assert.equal(fresh.yaml, expected);
      assert.equal(fresh.publishedTextDigest, sha(expected));
      const approved = await approve(erin, proposal, {
        publishedTextDigest: fresh.publishedTextDigest,
      });
      assert.equal(approved.status, 201, approved.body);
      assert.equal(
        await textOf((await assertHeadPublished(doc.id)).head_revision_id),
        expected,
      );
    },
  );

  await t.test(
    "DG-610: a stale suggestion without a redraw: a digest that was sent is compared, one that was not is not asked for",
    async () => {
      const stale = async (title) => {
        const doc = await createHttp(
          erin,
          pub["public-assets"],
          title,
          "doc",
          DOC,
        );
        const first = (await row(doc.id)).publication_id;
        const copy = await copyOf(bob, first);
        await save(bob, copy, edit(DOC, "Fraud.", "Fraud and refunds."));
        await ownerSave(doc.id, edit(DOC, "Intro paragraph.", "Intro, one."));
        const proposal = await suggest(bob, doc.id, copy, first);
        assert.equal(await redrawOf(proposal.id), null);
        return { doc, proposal };
      };
      const merged = (intro) =>
        edit(
          edit(DOC, "Intro paragraph.", intro),
          "Fraud.",
          "Fraud and refunds.",
        );

      const { doc, proposal } = await stale("Shown merge");
      const read = await mergeOf(erin, proposal.id);
      assert.equal(read.status, "merged", JSON.stringify(read));
      assert.equal(read.publishedTextDigest, sha(merged("Intro, one.")));
      await ownerSave(doc.id, edit(DOC, "Intro paragraph.", "Intro, two."));
      const since = await stateOf(doc.id, proposal.id);
      assertError(
        await approve(erin, proposal, {
          publishedTextDigest: read.publishedTextDigest,
        }),
        409,
        "conflict",
      );
      assert.deepEqual(await stateOf(doc.id, proposal.id), since);
      const fresh = await mergeOf(erin, proposal.id);
      assert.equal(fresh.publishedTextDigest, sha(merged("Intro, two.")));
      const approved = await approve(erin, proposal, {
        publishedTextDigest: fresh.publishedTextDigest,
      });
      assert.equal(approved.status, 201, approved.body);
      assert.equal(
        await textOf((await assertHeadPublished(doc.id)).head_revision_id),
        merged("Intro, two."),
      );

      // As the browser approves today: nothing is sent.
      const other = await stale("Merge not shown");
      const silent = await approve(erin, other.proposal, {});
      assert.equal(silent.status, 201, silent.body);
      assert.equal(
        await textOf(
          (await assertHeadPublished(other.doc.id)).head_revision_id,
        ),
        merged("Intro, one."),
      );
    },
  );

  await t.test(
    "DG-610: the digest is of the stored text but for the ids Atlas adds: a new document's headings and its parts'",
    async () => {
      const part = await createHttp(
        bob,
        bobPersonal,
        "Redraw part",
        "diagram",
        DIAGRAM,
      );
      const own = await createHttp(
        bob,
        bobPersonal,
        "Redraw ids",
        "doc",
        `---\ntitle: Ids\nbrand: off\n---\n\n# Ids {#ids}\n\n::diagram{ref=ws/${part.id}}\n`,
      );
      // Stored as before DG-317: a heading without an id.
      const submitted = `---\ntitle: Ids\nbrand: off\n---\n\n# Ids {#ids}\n\n::diagram{ref=ws/${part.id}}\n\n## Notes\n\nKeep receipts.\n`;
      const handle = await content.preparedCommands.prepareSave({
        actor: bob.actor,
        documentId: own.id,
        input: {
          expectedRevisionId: (await row(own.id)).head_revision_id,
          yaml: submitted,
          schemaVersion: "1",
          summary: "Before ids",
        },
        ifMatch: await documentEtag(own.id),
        requestId: randomUUID(),
      });
      await store.transaction(
        (tx) =>
          content.preparedCommands.execute(tx, {
            actor: bob.actor,
            prepared: handle,
          }),
        {
          policyMutation:
            content.preparedCommands.requiresPolicyMutation(handle),
        },
      );
      assert.equal(
        await textOf((await row(own.id)).head_revision_id),
        submitted,
      );
      const redrawn = edit(submitted, "brand: off\n", "design: plain\n");
      const proposal = await sendFirst(own);
      const read = await mergeOf(erin, proposal.id);
      assert.equal(read.redraw.yaml, redrawn);
      assert.equal(read.publishedTextDigest, sha(redrawn));
      const text = await createdText(
        await approve(erin, proposal, {
          publishedTextDigest: read.publishedTextDigest,
        }),
      );
      const ids = [...text.matchAll(/^## Notes \{#(s-[a-z0-9]{3,8})\}$/gm)];
      assert.equal(ids.length, 1, text);
      const partCopy = (
        await db.query("SELECT published_as FROM documents WHERE id=$1", [
          part.id,
        ])
      ).rows[0].published_as;
      assert.ok(partCopy, "the part is published along");
      assert.ok(text.includes(`ref=ws/${partCopy}`), text);
      const without = text
        .replace(` {#${ids[0][1]}}`, "")
        .replace(`ws/${partCopy}`, `ws/${part.id}`);
      assert.equal(without, redrawn);
      assert.equal(sha(without), read.publishedTextDigest);
    },
  );

  await t.test(
    "DG-610: a redraw of CRLF front matter whose design was the default already keeps its version pins",
    async () => {
      const designVersion = (
        await db.query(
          "SELECT convert_from(r.source_bytes,'UTF8') AS text FROM documents d JOIN publications p ON p.id=d.publication_id JOIN revisions r ON r.id=p.revision_id WHERE d.kind='document-design'",
        )
      ).rows
        .map((r) => r.text)
        .find((text) => /^design: plain$/m.test(text))
        ?.match(/^version: "?([0-9.]+)"?$/m)?.[1];
      assert.ok(designVersion, "the version of the default document design");
      const crlf = (text) => text.replaceAll("\n", "\r\n");
      const pins = `design: plain # ours\ndesign-version: "${designVersion}" # reviewed\npackage-version: "1.0.0" # with its theme\n`;
      const off = crlf(
        `---\ntitle: Pins\n${pins}brand: off # draft look\n---\n\n${DOC}`,
      );
      const redrawn = crlf(
        `---\ntitle: Pins\n${pins}# draft look\n---\n\n${DOC}`,
      );
      const own = await createHttp(bob, bobPersonal, "Redraw pins", "doc", off);
      assert.equal(await textOf((await row(own.id)).head_revision_id), off);
      const proposal = await sendFirst(own);
      const before = await documentCount();
      const changes = {
        "a pin removed": (text) =>
          edit(text, `design-version: "${designVersion}" # reviewed\r\n`, ""),
        "a pin removed, its comment kept": (text) =>
          edit(
            text,
            `design-version: "${designVersion}" # reviewed`,
            "# reviewed",
          ),
        "the package pin removed, its comment kept": (text) =>
          edit(
            text,
            'package-version: "1.0.0" # with its theme',
            "# with its theme",
          ),
      };
      for (const [what, change] of Object.entries(changes)) {
        await assert.rejects(
          approveAs(appendingAsBob(null, change), proposal),
          refusedByDatabase,
          what,
        );
        assert.equal(await documentCount(), before, what);
      }
      assert.equal(await createdText(await approve(erin, proposal)), redrawn);
    },
  );

  await t.test(
    "DG-610: a redrawn first publication keeps its byte order mark and line ends",
    async () => {
      const off = `\uFEFF${OFF.replaceAll("\n", "\r\n")}`;
      const redrawn = `\uFEFF${REDRAWN.replaceAll("\n", "\r\n")}`;
      const own = await createHttp(
        bob,
        bobPersonal,
        "Redraw line ends",
        "doc",
        off,
      );
      assert.equal(await textOf((await row(own.id)).head_revision_id), off);
      const proposal = await sendFirst(own);
      const before = await documentCount();
      const changes = {
        "the byte order mark dropped": (text) => {
          assert.equal(text, redrawn);
          return text.slice(1);
        },
        "every line end changed": (text) => text.replaceAll("\r\n", "\n"),
        "the first line's end changed": (text) =>
          edit(text, "---\r\n", "---\n"),
        // The design line itself may differ as a whole, its line end included; its neighbours not.
        "the closing line's end changed": (text) =>
          edit(text, "---\r\n\r\n", "---\n\r\n"),
        "a body line's end changed": (text) =>
          edit(text, "\r\n\r\n# Payments", "\r\n\n# Payments"),
      };
      for (const [what, change] of Object.entries(changes)) {
        await assert.rejects(
          approveAs(appendingAsBob(null, change), proposal),
          refusedByDatabase,
          what,
        );
        assert.equal(await documentCount(), before, what);
      }
      assert.equal(await createdText(await approve(erin, proposal)), redrawn);
    },
  );

  await t.test(
    "DG-610: a # without a blank before it belongs to a design's name, not to a comment",
    async () => {
      // The service redraws no text with such a name (scripts/tests/brand-redraw.test.mjs), and
      // a document naming one is not valid, so the database's reading is shown past the service.
      // The comment `#x` of `brand:` must stay; `design: plain#x` names the design `plain#x` and
      // holds no comment.
      const own = await createHttp(
        bob,
        bobPersonal,
        "Hash comment",
        "doc",
        edit(OFF, "brand: off # draft look\n", "brand: off #x\n"),
      );
      const proposal = await sendFirst(own);
      const before = await documentCount();
      await assert.rejects(
        approveAs(
          appendingAsBob(null, (text) =>
            edit(text, "design: plain\n#x\n", "design: plain#x\n"),
          ),
          proposal,
        ),
        refusedByDatabase,
      );
      assert.equal(await documentCount(), before);
      assert.equal(
        await createdText(await approve(erin, proposal)),
        edit(REDRAWN, "# draft look\n", "#x\n"),
      );
    },
  );

  await t.test(
    "DG-610: an update from the author's own Personal original is redrawn, and the original stays",
    async () => {
      const own = await createHttp(
        bob,
        bobPersonal,
        "Redraw original",
        "doc",
        LOOK,
      );
      const placed = await submit(bob, own.id, {
        targetFolderId: pub["public-assets"],
        expectedPublicationId: null,
      });
      assert.equal(placed.status, 201, placed.body);
      const first = await approve(erin, placed.json);
      assert.equal(await createdText(first), LOOK);
      const target = first.json.documentId;
      assert.notEqual(target, own.id);

      const off = edit(OFF, "Fraud.", "Fraud and refunds.");
      await save(bob, own.id, off);
      const mine = await row(own.id);
      const sent = await submit(
        bob,
        own.id,
        { targetDocumentId: target, expectedPublicationId: first.json.id },
        { redraw: true },
      );
      assert.equal(sent.status, 201, sent.body);
      assert.equal(await redrawOf(sent.json.id), "plain");
      const approved = await approve(erin, sent.json);
      assert.equal(approved.status, 201, approved.body);
      assert.equal(approved.json.documentId, target);
      assert.equal(
        await textOf((await assertHeadPublished(target)).head_revision_id),
        edit(REDRAWN, "Fraud.", "Fraud and refunds."),
      );
      assert.equal((await row(own.id)).head_revision_id, mine.head_revision_id);
      assert.equal(await textOf(mine.head_revision_id), off);
    },
  );

  // DG-610: what no service writes. `redraw_design` cannot change once a proposal is stored
  // (`proposal_reseal_snapshot`), so for these cases a trigger of this suite's own, which runs
  // after that one, sets it on the approval's own update of one proposal. Everything else about
  // the approval is the service's, and the control approves the same proposal without the trigger.
  const redrawnInSql = async (proposalId, design, work) => {
    try {
      await db.query(
        `CREATE FUNCTION public.zz_fixture_redraw() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN
           IF NEW.id='${proposalId}'::uuid AND NEW.status='approved' THEN NEW.redraw_design:='${design}'; END IF;
           RETURN NEW;
         END $f$`,
      );
      await db.query(
        "CREATE TRIGGER zz_fixture_redraw BEFORE UPDATE ON public.proposals FOR EACH ROW EXECUTE FUNCTION public.zz_fixture_redraw()",
      );
      await work();
    } finally {
      await db.query(
        "DROP FUNCTION IF EXISTS public.zz_fixture_redraw() CASCADE",
      );
    }
  };
  // A team folder outside Public, whose drafts Bob writes and Erin publishes.
  const lab = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        name: "Lab",
        ownerIds: [bob.actor.id, erin.actor.id],
        accessMode: "restricted",
        audit: {
          actorId: bob.actor.id,
          action: "public-merge.fixture",
          requestId: randomUUID(),
        },
      });
      for (const who of [bob, erin])
        await tx.grants.add({
          folderId: f.id,
          tenantId,
          principalType: "user",
          objectId: who.actor.objectId,
          role: "folder-owner",
        });
      return f;
    },
    { policyMutation: true },
  );
  const ON_BRAND = edit(REDRAWN, "# draft look\n", "");

  await t.test(
    "DG-610: the database takes no redraw of a document published onto itself",
    async () => {
      // The document pins a draft part that is published before it, so its approval pins that
      // publication and stores a revision of its own (`approved_revision_id`), which names the
      // design: only that it is its own target is wrong. A team folder's draft is not taken
      // along: the approval refuses it (`dependency-unpublished`) before the database is asked.
      const part = await createHttp(
        bob,
        lab.id,
        "Self part",
        "diagram",
        DIAGRAM,
      );
      const text = `${ON_BRAND}\n::diagram{ref=ws/${part.id}}\n`;
      const doc = await createHttp(bob, lab.id, "Self redraw", "doc", text);
      const ontoItself = async (id) => {
        const sent = await submit(bob, id, {
          targetDocumentId: id,
          expectedPublicationId: null,
        });
        assert.equal(sent.status, 201, sent.body);
        return sent;
      };
      const partApproved = await approve(
        erin,
        (await ontoItself(part.id)).json,
      );
      assert.equal(partApproved.status, 201, partApproved.body);
      const sent = await ontoItself(doc.id);
      assert.equal(await redrawOf(sent.json.id), null);
      const before = await stateOf(doc.id, sent.json.id);
      await redrawnInSql(sent.json.id, "plain", () =>
        assert.rejects(approveAs(plainServices, sent.json), refusedByDatabase),
      );
      assert.deepEqual(await stateOf(doc.id, sent.json.id), before);
      const approved = await approve(erin, sent.json);
      assert.equal(approved.status, 201, approved.body);
      const { approved_revision_id: stored } = (
        await db.query(
          "SELECT approved_revision_id FROM proposals WHERE id=$1",
          [sent.json.id],
        )
      ).rows[0];
      assert.ok(stored, "the approval stored a revision of its own");
      assert.equal(await textOf(stored), text);
    },
  );

  await t.test(
    "DG-610: the database takes no redraw of a kind without a brand mode",
    async () => {
      // Between its document marks the component reads as front matter that names the theme once,
      // so nothing but its kind is wrong.
      const own = await createHttp(
        bob,
        bobPersonal,
        "Redraw gear",
        "component",
        '---\ntheme: corporate\ndiagram: "1"\ntitle: Redraw gear\nnodes:\n  - id: gear\n...\n',
      );
      const sent = await submit(bob, own.id, {
        targetFolderId: pub["public-assets"],
        expectedPublicationId: null,
      });
      assert.equal(sent.status, 201, sent.body);
      assert.equal(await redrawOf(sent.json.id), null);
      const before = await documentCount();
      await redrawnInSql(sent.json.id, "corporate", () =>
        assert.rejects(approveAs(plainServices, sent.json), refusedByDatabase),
      );
      assert.equal(await documentCount(), before);
      assert.equal(await proposalStatus(sent.json.id), "submitted");
      await createdText(await approve(erin, sent.json));
    },
  );

  await t.test(
    "DG-610: the database takes no redraw when the submitted revision itself is published",
    async () => {
      const doc = await createHttp(bob, lab.id, "Lab look", "doc", ON_BRAND);
      const own = await submit(bob, doc.id, {
        targetDocumentId: doc.id,
        expectedPublicationId: null,
      });
      assert.equal(own.status, 201, own.body);
      const first = await approve(erin, own.json);
      assert.equal(first.status, 201, first.body);
      const copy = await copyOf(bob, first.json.id);
      await save(bob, copy, edit(ON_BRAND, "Fraud.", "Fraud and refunds."));
      const proposal = await suggest(bob, doc.id, copy, first.json.id);
      const before = await stateOf(doc.id, proposal.id);
      await redrawnInSql(proposal.id, "plain", () =>
        assert.rejects(approveAs(plainServices, proposal), refusedByDatabase),
      );
      assert.deepEqual(await stateOf(doc.id, proposal.id), before);
      const approved = await approve(erin, proposal);
      assert.equal(approved.status, 201, approved.body);
      assert.equal(
        (await row(doc.id)).published_revision_id,
        proposal.submittedRevisionId,
      );
    },
  );

  assert.deepEqual(
    logged.filter((e) => e.event === "public-auto-publish-failed"),
    [],
  );
});
