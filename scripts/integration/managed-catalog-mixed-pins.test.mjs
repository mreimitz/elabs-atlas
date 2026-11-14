// DG-280: an administrator's catalog edit publishes the catalog's folder file (its `hierarchy`
// source) again, for example "Upload icon…" filing a new item in a folder. A diagram that links a
// component saved before that edit, and uses a catalog part resolved after it, compiles the
// component's catalog snapshots (pinned to the earlier folder-file publication) beside its own
// (pinned to the later one). Found by DG-277: Create from a template failed with HTTP 400
// "Invalid request." after the walk's icon upload. Each part keeps the pin it was resolved with;
// nothing is re-resolved, so neither diagram's drawing changes.
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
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
import { buildManagedEngine } from "../build-managed-engine.mjs";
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
          const text = Buffer.concat(chunks).toString();
          resolve({
            status: res.statusCode,
            headers: res.headers,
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

test("a create mixing catalog parts resolved before and after a catalog edit", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_catalog_pins_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const pgStore = createPostgresStore({
    connectionString: url.href,
    ssl: false,
  });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const dir = await mkdtemp(join(tmpdir(), "atlas-catalog-pins-"));
  t.after(async () => {
    await db.end();
    await pgStore.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(dir, { recursive: true, force: true });
  });
  const state = { commits: 0 };
  const store = {
    state,
    read: (fn, options) => pgStore.read(fn, options),
    ready: () => pgStore.ready(),
    transaction: async (fn, options) => {
      const result = await pgStore.transaction(fn, options);
      state.commits++;
      return result;
    },
  };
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
  const events = [];
  const composed = composeManagedServices({
    services: {
      store: null,
      identity: { ...configInput, ...long },
      cursorKeys,
    },
    logger: (event) => events.push(event),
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
    return {
      token: result.cookies[0].value,
      csrf: result.cookies[1].value,
      id: result.actor.id,
      objectId: person.objectId,
    };
  }
  const get = (who, path) =>
    call(port, path, {
      headers: { Cookie: `__Host-atlas_session=${who.token}` },
    });
  const send = (who, method, path, body, extra = {}) => {
    const text = JSON.stringify(body);
    return call(port, path, {
      method,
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

  // The folder-file (hierarchy) publications `revisionId`'s catalog parts were resolved with.
  const pins = async (revisionId) =>
    (
      await db.query(
        `SELECT DISTINCT document_id::text AS document,
                source_revision_id::text AS revision
           FROM revision_catalog_sources
          WHERE revision_id = $1 AND role = 'hierarchy'
          ORDER BY 1, 2`,
        [revisionId],
      )
    ).rows;

  // Seed the release catalog, then let the administrator's Public reads convert every file.
  assert.deepEqual(await composed.seedCatalog(), {
    seeded: true,
    version: "1",
  });
  const gail = await employee("Gail Admin", [groupId, adminGroup]);
  const bob = await employee("Bob");
  const unconverted = async () =>
    (
      await pgStore.read((tx) =>
        tx.hostedCatalog.unconvertedSources({ tenantId }),
      )
    ).map((source) => `${source.role}:${source.vendor ?? ""}`);
  for (let visit = 0; visit < 20 && (await unconverted()).length; visit++)
    assert.equal((await get(gail, "/api/v1/public")).status, 200);
  assert.deepEqual(await unconverted(), [], JSON.stringify(events));

  const personal = await get(bob, "/api/v1/personal");
  assert.equal(personal.status, 200, personal.body);
  const root = personal.json.root.id;
  const create = (title, yaml, dependencySelections = []) =>
    send(bob, "POST", "/api/v1/documents", {
      folderId: root,
      title,
      kind: "diagram",
      yaml,
      schemaVersion: "1",
      dependencySelections,
    });
  const head = async (id) => {
    const read = await get(bob, `/api/v1/documents/${id}`);
    assert.equal(read.status, 200, read.body);
    return read.json.headRevisionId;
  };

  const AD = "catalog/azure/identity/active-directory";
  const node = (id, ref) => `  - id: ${id}\n    ref: ${ref}\n`;
  const diagram = (...nodes) => `diagram: "1"\nnodes:\n${nodes.join("")}`;
  const link = (reference, { publicationId }) => ({
    kind: "diagram",
    reference,
    source: { type: "publication", publicationId },
  });
  /** Bob publishes his own document's head (he owns his Personal area). */
  const publish = async (id, revision, expectedPublicationId = null) => {
    const submitted = await send(bob, "POST", "/api/v1/proposals", {
      targetDocumentId: id,
      submittedDocumentId: id,
      submittedRevisionId: revision,
      expectedPublicationId,
      summary: "Share it.",
    });
    assert.equal(submitted.status, 201, submitted.body);
    const proposal = await get(bob, `/api/v1/proposals/${submitted.json.id}`);
    assert.equal(proposal.status, 200, proposal.body);
    const approved = await send(
      bob,
      "POST",
      `/api/v1/proposals/${submitted.json.id}/approve`,
      { expectedPublicationId, submittedRevisionId: revision, comment: "" },
      { "If-Match": proposal.headers.etag, "Idempotency-Key": randomUUID() },
    );
    assert.equal(approved.status, 201, approved.body);
    const read = await get(bob, `/api/v1/documents/${id}`);
    assert.equal(typeof read.json.publicationId, "string", read.body);
    return read.json.publicationId;
  };
  const component = async (title, ref) => {
    const made = await create(title, diagram(node("n", ref)));
    assert.equal(made.status, 201, made.body);
    const revision = await head(made.json.id);
    // Linked as a Public template links its components: at their publication.
    return {
      id: made.json.id,
      revision,
      publicationId: await publish(made.json.id, revision),
    };
  };

  // Components whose parts are resolved against the folder file as it is now.
  const gateway = await component(
    "Gateway component",
    "catalog/snowflake/database",
  );
  const identityBefore = await component("Identity before", AD);
  const before = await pins(gateway.revision);
  assert.equal(before.length, 1, "the component's part pins the folder file");
  assert.deepEqual(await pins(identityBefore.revision), before);

  // A shared folder Bob owns and Rita reads, with a diagram saved there before the catalog edit.
  const rita = await employee("Rita");
  const team = await store.transaction(
    async (tx) => {
      const folder = await tx.folders.create({
        audit: {
          actorId: bob.id,
          action: "pins.fixture",
          requestId: randomUUID(),
        },
        name: "Team",
        ownerIds: [bob.id],
        accessMode: "restricted",
      });
      for (const [who, role] of [
        [bob, "folder-owner"],
        [rita, "reader"],
      ])
        await tx.grants.add({
          folderId: folder.id,
          tenantId,
          principalType: "user",
          objectId: who.objectId,
          role,
        });
      return folder;
    },
    { policyMutation: true },
  );
  const edited = await send(bob, "POST", "/api/v1/documents", {
    folderId: team.id,
    title: "Edited across the catalog edit",
    kind: "diagram",
    yaml: diagram(node("gw", "catalog/snowflake/database")),
    schemaVersion: "1",
    dependencySelections: [],
  });
  assert.equal(edited.status, 201, edited.body);
  const editedBefore = await head(edited.json.id);
  assert.deepEqual(await pins(editedBefore), before);

  // The administrator files a new icon in AWS / Analytics: the folder file is published again.
  const uploaded = await send(gail, "POST", "/api/catalog/entry", {
    vendor: "aws",
    folder: "aws/analytics",
    name: "Pin Icon",
    data: `data:image/svg+xml;base64,${Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="#009845"/></svg>',
    ).toString("base64")}`,
  });
  assert.equal(uploaded.status, 201, uploaded.body);

  await t.test(
    "a diagram links a component saved before the edit and uses a part resolved after it",
    async () => {
      const mixed = await create(
        "Mixed pins",
        diagram(node("c", "ws/components/gateway"), node("ad", AD)),
        [link("ws/components/gateway", gateway)],
      );
      assert.equal(mixed.status, 201, mixed.body);
      const revision = await head(mixed.json.id);
      const after = await pins(revision);
      assert.equal(after.length, 1, "the new part pins the folder file");
      // Each part keeps the folder-file publication it was resolved with: the new diagram's
      // part the later one, the component's the earlier one, unchanged.
      assert.notDeepEqual(after, before);
      assert.equal(after[0].document, before[0].document);
      assert.deepEqual(await pins(gateway.revision), before);
      // It is drawn with the component at the revision it links.
      const drawn = await get(
        bob,
        `/api/v1/documents/${mixed.json.id}/revisions/${revision}/snapshot`,
      );
      assert.equal(drawn.status, 200, drawn.body);
      assert.deepEqual(
        drawn.json.components.map((part) => part.source?.revisionId),
        [gateway.revision],
      );
      // It saves again, keeping its pins, and publishes.
      const current = await get(bob, `/api/v1/documents/${mixed.json.id}`);
      const saved = await send(
        bob,
        "POST",
        `/api/v1/documents/${mixed.json.id}/revisions`,
        {
          expectedRevisionId: revision,
          yaml: diagram(node("c", "ws/components/gateway"), node("ad2", AD)),
          schemaVersion: "1",
          summary: "Renamed a node.",
        },
        { "If-Match": current.headers.etag },
      );
      assert.equal(saved.status, 201, saved.body);
      const savedRevision = await head(mixed.json.id);
      assert.deepEqual(await pins(savedRevision), after);
      await publish(mixed.json.id, savedRevision);
      const published = await get(
        bob,
        `/api/v1/documents/${mixed.json.id}/published`,
      );
      assert.equal(published.status, 200, published.body);
    },
  );

  await t.test(
    "two linked components that pin one catalog entry differently are refused by name",
    async () => {
      const identityAfter = await component("Identity after", AD);
      assert.notDeepEqual(await pins(identityAfter.revision), before);
      // One drawing has one entry per name: a real disagreement, answered as invalid content
      // that names the entry, never as a bare "Invalid request.".
      const refused = await create(
        "Two identities",
        diagram(node("a", "ws/components/one"), node("b", "ws/components/two")),
        [
          link("ws/components/one", identityBefore),
          link("ws/components/two", identityAfter),
        ],
      );
      assert.equal(refused.status, 422, refused.body);
      assert.equal(refused.json.code, "validation-failed");
      // The diagnostics (as validation and the MCP tools return them) name the entry.
      const refusal = await composed.dependencies.writes
        .createDocument({
          actor: await identity.authenticate({ sessionToken: bob.token }),
          input: {
            folderId: root,
            title: "Two identities",
            kind: "diagram",
            yaml: diagram(
              node("a", "ws/components/one"),
              node("b", "ws/components/two"),
            ),
            schemaVersion: "1",
            dependencySelections: [
              link("ws/components/one", identityBefore),
              link("ws/components/two", identityAfter),
            ],
          },
          requestId: randomUUID(),
        })
        .then(
          () => null,
          (error) => error,
        );
      assert.equal(refusal?.code, "invalid-content", String(refusal));
      assert.ok(
        refusal.diagnostics.some(
          (d) => d.message.startsWith(`${AD}: `) && d.stage === "catalog",
        ),
        JSON.stringify(refusal.diagnostics),
      );
    },
  );

  await t.test(
    "a diagram saved before the edit adds a part after it, saves, publishes and is read",
    async () => {
      // The save keeps the old part's pin and resolves only the new part, against the folder
      // file as it is now: one revision, two publications of the folder file.
      const current = await get(bob, `/api/v1/documents/${edited.json.id}`);
      const saved = await send(
        bob,
        "POST",
        `/api/v1/documents/${edited.json.id}/revisions`,
        {
          expectedRevisionId: editedBefore,
          yaml: diagram(
            node("gw", "catalog/snowflake/database"),
            node("ad", AD),
          ),
          schemaVersion: "1",
          summary: "Added the identity provider.",
        },
        { "If-Match": current.headers.etag },
      );
      assert.equal(saved.status, 201, saved.body);
      const revision = await head(edited.json.id);
      const both = await pins(revision);
      assert.equal(both.length, 2, JSON.stringify(both));
      assert.equal(new Set(both.map((pin) => pin.document)).size, 1);
      assert.ok(
        both.some((pin) => pin.revision === before[0].revision),
        "the old part keeps its pin",
      );
      // Proposed and approved, then read by a reader of the folder.
      await publish(edited.json.id, revision);
      const read = await get(
        rita,
        `/api/v1/documents/${edited.json.id}/published`,
      );
      assert.equal(read.status, 200, read.body);
      assert.match(read.json.snapshot?.root?.yaml ?? "", /ref: catalog\/azure/);
      const drawn = await get(
        rita,
        `/api/v1/documents/${edited.json.id}/revisions/${revision}/snapshot`,
      );
      assert.equal(drawn.status, 200, drawn.body);
    },
  );
});
