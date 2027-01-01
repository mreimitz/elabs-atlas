import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";
import { findStarterContent, noPackContent } from "./helpers/active-pack.mjs";

/**
 * DG-610 on PostgreSQL, through the real composition and routes: a diagram's custom colours and
 * its brand line over create, save, restore, copy and the publication of a save in Public, and a
 * story's over save, restore and the approval of a stale suggestion. Erin is an administrator and
 * owns the Public area; Bob contributes to her team folder. What is refused writes no revision and no audit
 * row; what is written off brand has exactly one `document.brand-off` row.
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
/** `title` keeps its comment, to see that a text comes back as it was sent. */
const diagram = (brand, fill) =>
  `diagram: "1"\n${brand ? `brand: ${brand}\n` : ""}title: Plan # ours\nkind: architecture\nnodes:\n  - id: a\n${fill ? `    fill: "${fill}" # this one\n` : ""}`;
const ON = diagram(null),
  OFF = diagram("off", "#ff6600"),
  LEFT = diagram(null, "#ff6600");
const CORPORATE_TEMPLATE = findStarterContent(
  "templates/corporate.story-template.yaml",
);
/** A story valid for `corporate`, with a custom colour in its first slide when `colour`. */
const story = (brand, colour, { title = "Main" } = {}) =>
  `---\nkind: customer-pitch\ntemplate: corporate\ncustomer: Fixture\ntitle: Pitch\n${brand ? `brand: ${brand}\n` : ""}story:\n  scenes:\n    - { type: slide, id: s-open }\n    - { type: slide, id: s-close }\n  routes:\n    - { title: "${title}", id: rt-main, default: true, stops: [s-open, s-close] }\n---\n\n--- {#s-open}\n# Opening\n\n${colour ? `Now <span style="color: ${colour}">live</span>.` : "Now live."}\n\n--- {#s-close}\n# Close\n\nThe end.\n`;

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-brand-save-db-"));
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

test("the brand line and the custom colours on PostgreSQL: create, save, restore, copy and Public", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_brand_save_${randomUUID().replaceAll("-", "")}`;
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
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-brand-save-"));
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
  const erin = await employee("Erin", [adminGroup]);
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
  const composed = composeManagedServices({
    services: { store: null, identity: configInput, cursorKeys },
    logger: () => {},
    seams: {
      store,
      oidcConfigurationFactory: async () => {
        throw new Error("no provider in this suite");
      },
      directory,
      administratorEvidence,
      loadEngine,
      createContentServices: (config) =>
        createContentServices({ ...config, ...compatibility }),
      createReviewServices: (config) =>
        createReviewServices({ ...config, ...compatibility, loadEngine }),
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
        "SELECT d.id,d.visibility,d.publication_id,d.head_revision_id,d.version,p.revision_id AS published_revision_id FROM documents d LEFT JOIN publications p ON p.id=d.publication_id WHERE d.id=$1",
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
  const create = (folderId, yaml) =>
    postJson(erin, "/api/v1/documents", {
      folderId,
      title: "Plan",
      kind: "diagram",
      yaml,
      schemaVersion: "1",
      dependencySelections: [],
    });
  const made = async (folderId, yaml) => {
    const response = await create(folderId, yaml);
    assert.equal(response.status, 201, response.body);
    return response.json.id;
  };
  /** A change of the document's head, as the editor sends it. */
  const change = async (id, path, body, who = erin) => {
    const at = await row(id);
    return postJson(
      who,
      `/api/v1/documents/${id}/${path}`,
      { expectedRevisionId: at.head_revision_id, summary: "", ...body },
      { "If-Match": await documentEtag(id) },
    );
  };
  const save = async (id, yaml, who) => {
    const { visibility, publication_id } = await row(id);
    return change(
      id,
      "revisions",
      {
        yaml,
        schemaVersion: "1",
        // A private copy keeps the review base it was made from.
        ...(visibility === "private"
          ? {}
          : { reviewBasePublicationId: publication_id }),
      },
      who,
    );
  };
  const audited = async (id) =>
    (
      await db.query(
        "SELECT action,details FROM audit WHERE resource_id=$1 AND action LIKE 'document.brand-%' ORDER BY created_at,id",
        [id],
      )
    ).rows;
  const counts = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*) FROM documents) AS documents,(SELECT count(*) FROM revisions) AS revisions,(SELECT count(*) FROM audit) AS audits",
      )
    ).rows[0];
  /** Refused 422 as invalid content, with nothing written. */
  const invalid = async (run) => {
    const before = await counts(),
      response = await run();
    assert.equal(response.status, 422, response.body);
    assert.equal(response.json.code, "validation-failed", response.body);
    assert.deepEqual(await counts(), before);
    return response.json;
  };
  /** Refused 400 for `rule`, with nothing written. */
  const refused = async (run, rule) => {
    const before = await counts(),
      response = await run();
    assert.equal(response.status, 400, response.body);
    assert.equal(response.json.code, "invalid-request", response.body);
    assert.equal(response.json.rule, rule, response.body);
    assert.deepEqual(await counts(), before);
    return response.json;
  };

  const publicArea = await folders.ensurePublicArea({
    actor: erin.actor,
    requestId: randomUUID(),
  });
  const pub = Object.fromEntries(
    Object.entries(publicArea.children).map(([slot, f]) => [slot, f.id]),
  );
  const erinPersonal = (
    await folders.ensurePersonalArea({
      actor: erin.actor,
      requestId: randomUUID(),
    })
  ).value.id;
  /**
   * A private draft on brand: Erin's own copy of a published diagram. A document created in the
   * Personal area is shared, not private.
   */
  const privateDraft = async () => {
    const source = await made(pub["public-assets"], ON);
    const { publication_id: sourcePublicationId } = await row(source);
    assert.notEqual(sourcePublicationId, null);
    const copied = await postJson(erin, "/api/v1/copies", {
      sourcePublicationId,
    });
    assert.equal(copied.status, 201, copied.body);
    const id = copied.json.documentId;
    assert.equal((await row(id)).visibility, "private");
    return id;
  };
  /** An on-brand document created in the Personal area. */
  const sharedInPersonal = async () => {
    const id = await made(erinPersonal, ON);
    assert.equal((await row(id)).visibility, "shared");
    return id;
  };

  await t.test(
    "a new document written off brand has one audit row, one on brand none, and its text is kept",
    async () => {
      const off = await made(erinPersonal, OFF);
      const { head_revision_id: revisionId } = await row(off);
      assert.deepEqual(await audited(off), [
        { action: "document.brand-off", details: { revisionId } },
      ]);
      const read = await getHttp(
        erin,
        `/api/v1/documents/${off}/revisions/${revisionId}`,
      );
      assert.equal(read.status, 200, read.body);
      assert.equal(read.json.yaml, OFF);
      assert.deepEqual(await audited(await made(erinPersonal, ON)), []);
    },
  );

  await t.test(
    "back on brand with a colour left is refused for a save and for a restore; without one it goes",
    async () => {
      // A private draft may hold the colour as an error before it goes off brand.
      const id = await privateDraft();
      const draft = await save(id, LEFT);
      assert.equal(draft.status, 201, draft.body);
      const earlier = draft.json.id;
      const off = await save(id, OFF);
      assert.equal(off.status, 201, off.body);
      for (const run of [
        () => save(id, LEFT),
        () => change(id, "restore", { revisionId: earlier }),
      ])
        assert.deepEqual(
          (await refused(run, "brand-colours-left")).brandColours,
          { values: ["#ff6600"], more: false },
        );
      const on = await save(id, ON);
      assert.equal(on.status, 201, on.body);
      assert.deepEqual(
        (await audited(id)).map(({ action }) => action),
        ["document.brand-off", "document.brand-on"],
      );
    },
  );

  await t.test(
    "a document in the Personal area is shared: an invalid text is refused, and so is back on brand with a colour left",
    async () => {
      const id = await sharedInPersonal();
      // Created or saved, the refusal says that it is the colour and how to go on.
      for (const run of [
        () => create(erinPersonal, LEFT),
        () => save(id, LEFT),
      ]) {
        const { error } = await invalid(run);
        assert.match(error, /Use a theme fill name .*"brand: off"/);
        assert.doesNotMatch(error, /ff6600/);
      }
      await refused(() => save(id, diagram("Off")), "brand-line-invalid");
      const off = await save(id, OFF);
      assert.equal(off.status, 201, off.body);
      assert.deepEqual(
        (await refused(() => save(id, LEFT), "brand-colours-left"))
          .brandColours,
        { values: ["#ff6600"], more: false },
      );
      assert.deepEqual(
        (await audited(id)).map(({ action }) => action),
        ["document.brand-off"],
      );
    },
  );

  await t.test(
    "a story goes back on brand as a diagram does: refused for a save, a restore and an approval while a colour is left",
    async (t) => {
      if (!CORPORATE_TEMPLATE)
        return t.skip(noPackContent("story template `corporate`"));
      const bob = await employee("Bob");
      await folders.ensurePersonalArea({
        actor: bob.actor,
        requestId: randomUUID(),
      });
      // Erin's team folder, which Bob contributes to; the template is published there.
      const team = await store.transaction(
        async (tx) => {
          const folder = await tx.folders.create({
            audit: {
              actorId: erin.actor.id,
              action: "brand-save.fixture",
              requestId: randomUUID(),
            },
            name: "Team",
            ownerIds: [erin.actor.id],
            accessMode: "restricted",
          });
          for (const [who, role] of [
            [erin, "folder-owner"],
            [bob, "contributor"],
          ])
            await tx.grants.add({
              folderId: folder.id,
              tenantId,
              principalType: "user",
              objectId: who.actor.objectId,
              role,
            });
          return folder;
        },
        { policyMutation: true },
      );
      const suggest = async (who, target, from, expectedPublicationId) => {
        const sent = await postJson(who, "/api/v1/proposals", {
          targetDocumentId: target,
          submittedDocumentId: from,
          submittedRevisionId: (await row(from)).head_revision_id,
          expectedPublicationId,
          summary: "Suggested",
        });
        assert.equal(sent.status, 201, sent.body);
        return sent.json;
      };
      const approve = async (proposal) => {
        const path = `/api/v1/proposals/${proposal.id}`,
          read = await getHttp(erin, path);
        assert.equal(read.status, 200, read.body);
        return postJson(
          erin,
          `${path}/approve`,
          {
            expectedPublicationId: proposal.expectedPublicationId,
            submittedRevisionId: proposal.submittedRevisionId,
            comment: "Approved",
          },
          { "If-Match": read.headers.etag, "Idempotency-Key": randomUUID() },
        );
      };
      const publish = async (id) => {
        const { publication_id: now } = await row(id);
        const approved = await approve(await suggest(erin, id, id, now));
        assert.equal(approved.status, 201, approved.body);
        return (await row(id)).publication_id;
      };
      const template = await createContentServices({
        store,
        tenantId,
        clock: Date.now,
        administratorEvidence,
        ...compatibility,
      }).createTemplate({
        actor: erin.actor,
        folderId: team.id,
        title: "Corporate",
        manifest: readFileSync(CORPORATE_TEMPLATE, "utf8"),
        requestId: randomUUID(),
      });
      await publish(template.value.id);
      const madeStory = async (folderId, yaml) => {
        const response = await postJson(erin, "/api/v1/stories", {
          folderId,
          title: "Pitch",
          yaml,
        });
        assert.equal(response.status, 201, response.body);
        return response.json.id;
      };

      // Save and restore, in a private draft: Erin's own copy of a published story.
      const source = await madeStory(team.id, story(null));
      const copiedOwn = await postJson(erin, "/api/v1/copies", {
        sourcePublicationId: await publish(source),
      });
      assert.equal(copiedOwn.status, 201, copiedOwn.body);
      const own = copiedOwn.json.documentId;
      assert.equal((await row(own)).visibility, "private");
      const draft = await save(own, story(null, "#1f5f32"));
      assert.equal(draft.status, 201, draft.body);
      assert.equal((await save(own, story("off", "#1f5f32"))).status, 201);
      for (const run of [
        () => save(own, story(null, "#1f5f32")),
        () => change(own, "restore", { revisionId: draft.json.id }),
      ])
        assert.deepEqual(
          (await refused(run, "brand-colours-left")).brandColours,
          { values: ["#1f5f32"], more: false },
        );
      // A number in a nested title is no colour.
      const on = await save(own, story(null, null, { title: "Ticket #1234" }));
      assert.equal(on.status, 201, on.body);
      assert.deepEqual(
        (await audited(own)).map(({ action }) => action),
        ["document.brand-off", "document.brand-on"],
      );

      // A story created in the Personal area is shared: a colour on brand is not stored at all.
      const personal = await madeStory(erinPersonal, story(null));
      assert.equal((await row(personal)).visibility, "shared");
      await invalid(() => save(personal, story(null, "#1f5f32")));
      const personalOff = await save(personal, story("off", "#1f5f32"));
      assert.equal(personalOff.status, 201, personalOff.body);
      assert.deepEqual(
        (
          await refused(
            () => save(personal, story(null, "#1f5f32")),
            "brand-colours-left",
          )
        ).brandColours,
        { values: ["#1f5f32"], more: false },
      );
      assert.deepEqual(
        (await audited(personal)).map(({ action }) => action),
        ["document.brand-off"],
      );

      // The approval: Bob takes his copy back on brand while Erin adds a colour to hers.
      const shared = await madeStory(team.id, story("off"));
      const first = await publish(shared);
      const copied = await postJson(bob, "/api/v1/copies", {
        sourcePublicationId: first,
      });
      assert.equal(copied.status, 201, copied.body);
      const copy = copied.json.documentId;
      assert.equal((await row(copy)).visibility, "private");
      const his = await save(copy, story(null), bob);
      assert.equal(his.status, 201, his.body);
      const proposal = await suggest(bob, shared, copy, first);
      const hers = await save(shared, story("off", "#1f5f32"));
      assert.equal(hers.status, 201, hers.body);
      if ((await row(shared)).publication_id === first) await publish(shared);
      assert.notEqual((await row(shared)).publication_id, first);
      const answer = await refused(
        () => approve(proposal),
        "brand-colours-left",
      );
      assert.equal(Object.hasOwn(answer, "brandColours"), false);
      assert.doesNotMatch(JSON.stringify(answer), /1f5f32/);
      assert.match(answer.error, /author removes the custom colours, or keeps/);
    },
  );

  await t.test(
    "a malformed brand line makes no document; a private draft keeps it",
    async () => {
      const wrong = diagram("Off");
      await refused(() => create(erinPersonal, wrong), "brand-line-invalid");
      const id = await privateDraft();
      const kept = await save(id, wrong);
      assert.equal(kept.status, 201, kept.body);
      const { rows } = await db.query(
        "SELECT valid FROM revisions WHERE id=$1",
        [kept.json.id],
      );
      assert.equal(rows[0].valid, false);
      const open = await getHttp(erin, `/api/v1/documents/${id}`);
      assert.equal(open.status, 200, open.body);
      assert.equal(Object.hasOwn(open.json, "brand"), false);
    },
  );

  await t.test(
    "an off-brand save in Public stays a draft; allowed, it is published, and its copy is audited",
    async () => {
      const id = await made(pub["public-assets"], ON);
      const published = (await row(id)).publication_id;
      assert.notEqual(published, null);
      assert.equal((await save(id, OFF)).status, 201);
      assert.equal((await row(id)).publication_id, published);
      await db.query(
        "INSERT INTO brand_settings(tenant_id,off_brand_public,folder_systems_public,updated_by) VALUES($1,true,false,$2)",
        [tenantId, erin.actor.id],
      );
      assert.equal((await save(id, `${OFF}  - id: c\n`)).status, 201);
      const after = await row(id);
      assert.equal(after.published_revision_id, after.head_revision_id);
      const copied = await postJson(erin, "/api/v1/copies", {
        sourcePublicationId: after.publication_id,
      });
      assert.equal(copied.status, 201, copied.body);
      assert.deepEqual(
        (await audited(copied.json.documentId)).map(({ action }) => action),
        ["document.brand-off"],
      );
    },
  );
});
