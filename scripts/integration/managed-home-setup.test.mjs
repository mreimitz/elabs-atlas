import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  assertError,
  call,
  templateWorld,
} from "./template-versions-fixture.mjs";
import {
  createApiKeyServices,
  registerApiKeyRevocation,
} from "../../server/managed/api-keys.mjs";
import { createCredentialRevocations } from "../../server/managed/identity.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-491 step 2 on PostgreSQL through the real managed server:
 * GET /api/v1/me/setup and POST /api/v1/me/setup/hide (draft contract
 * "Setup facts", RS-39).
 *
 * Each fact turns true on the event that makes it true and false again when
 * that is undone: a personal API key (a revoked one does not count), an owned
 * document outside the Trash, a project follow or a document watch on a
 * document outside the Trash. `hidden` is per person and stored once. Both
 * routes ask for the browser session; the hide asks for Origin and CSRF.
 */
const DIAGRAM =
  'diagram: "1"\ntitle: Shop\nkind: architecture\nnodes:\n  - id: a\n  - id: b\nflows:\n  - a -> b\n';

const NOTHING = Object.freeze({
  signedIn: true,
  hasKey: false,
  ownsAsset: false,
  follows: false,
  hidden: false,
});

test("Home setup facts: each turns true on its event; hidden is per person", async (t) => {
  const w = await templateWorld(t);
  const { owner, author, brand } = w;
  const settings = {
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
  };
  const keys = createApiKeyServices({
    ...settings,
    pepper: randomBytes(32),
    credentialRevocations: registerApiKeyRevocation(
      createCredentialRevocations(),
    ),
  });
  const deletion = createDeletionServices(settings);

  const setup = async (who) => {
    const r = await w.get(who, "/api/v1/me/setup");
    assert.equal(r.status, 200, r.body);
    assert.equal(r.headers["cache-control"], "no-store");
    assert.deepEqual(Object.keys(r.json).sort(), Object.keys(NOTHING).sort());
    return r.json;
  };
  const hiddenRows = async (who) =>
    (
      await w.db.query(
        "SELECT hidden_at FROM home_setup_hidden WHERE subject_id = $1",
        [who.actor.id],
      )
    ).rows;
  const diagram = async (who, title) =>
    (
      await w.content.create({
        actor: who.actor,
        input: {
          folderId: brand.id,
          title,
          kind: "diagram",
          yaml: DIAGRAM.replace("title: Shop", `title: ${title}`),
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  const trash = async (who, id) => {
    const { rows } = await w.db.query(
      "SELECT version FROM documents WHERE id = $1",
      [id],
    );
    await deletion.deleteDocument({
      actor: who.actor,
      documentId: id,
      ifMatch: aggregateEtag({
        tenantId,
        kind: "document",
        id,
        version: rows[0].version,
      }),
      requestId: randomUUID(),
    });
  };
  const watch = (who, id, state) =>
    call(w.port, `/api/v1/documents/${id}/watch`, {
      method: "PUT",
      headers: w.headers(who, { "Content-Type": "application/json" }),
      body: JSON.stringify({ state }),
    });

  // A person new to Atlas, a contributor in Brand.
  const fresh = await w.employee("Fresh");
  await w.grant(brand, fresh, "contributor");

  await t.test("a new person is signed in and nothing else", async () => {
    assert.deepEqual(await setup(fresh), NOTHING);
    // The read never writes.
    assert.deepEqual(await hiddenRows(fresh), []);
  });

  await t.test(
    "hasKey: a personal API key ticks it; a revoked one does not",
    async () => {
      const created = await keys.create({
        actor: fresh.actor,
        input: { name: "Assistant", validity: "30d" },
        requestId: randomUUID(),
      });
      assert.deepEqual(await setup(fresh), { ...NOTHING, hasKey: true });
      // Another person's key is not the caller's.
      assert.equal((await setup(author)).hasKey, false);
      await keys.revoke({
        actor: fresh.actor,
        keyId: created.key.id,
        requestId: randomUUID(),
      });
      assert.deepEqual(await setup(fresh), NOTHING);
    },
  );

  await t.test(
    "hasKey: an expired key that is not revoked still ticks it",
    async () => {
      // A 30-day key made 31 days ago: expired, never revoked. The step
      // means "an unrevoked personal API key", so it still counts.
      const id = randomUUID();
      await w.db.query(
        "INSERT INTO api_keys(id,tenant_id,subject_id,name,prefix,secret_hash,created_at,expires_at,eligibility_checked_at,eligibility_identity_version,eligibility_group_ids) VALUES($1,$2,$3,'Expired','atlas_EXPIRD',$4,now() - interval '31 days',now() - interval '1 day',now() - interval '31 days','v','[]')",
        [
          id,
          tenantId,
          fresh.actor.id,
          createHash("sha256").update(randomUUID()).digest("hex"),
        ],
      );
      const { rows } = await w.db.query(
        "SELECT expires_at < now() AS expired FROM api_keys WHERE id = $1",
        [id],
      );
      assert.equal(rows[0].expired, true);
      assert.deepEqual(await setup(fresh), { ...NOTHING, hasKey: true });
      await keys.revoke({
        actor: fresh.actor,
        keyId: id,
        requestId: randomUUID(),
      });
      assert.deepEqual(await setup(fresh), NOTHING);
    },
  );

  let authored;
  await t.test(
    "ownsAsset: an owned document outside the Trash ticks it",
    async () => {
      // A document someone else owns, in a folder the person works in, does
      // not count.
      authored = await diagram(author, "Shop");
      assert.deepEqual(await setup(fresh), NOTHING);
      assert.equal((await setup(author)).ownsAsset, true);
      const own = await diagram(fresh, "First");
      assert.deepEqual(await setup(fresh), { ...NOTHING, ownsAsset: true });
      // In the Trash it no longer counts.
      await trash(fresh, own.id);
      assert.deepEqual(await setup(fresh), NOTHING);
    },
  );

  await t.test(
    "follows: watching a document ticks it; muting or the Trash does not",
    async () => {
      let r = await watch(fresh, authored.id, "watch");
      assert.equal(r.status, 200, r.body);
      assert.deepEqual(await setup(fresh), { ...NOTHING, follows: true });
      r = await watch(fresh, authored.id, "mute");
      assert.equal(r.status, 200, r.body);
      assert.deepEqual(await setup(fresh), NOTHING);
      r = await watch(fresh, authored.id, "watch");
      assert.equal(r.status, 200, r.body);
      assert.equal((await setup(fresh)).follows, true);
      await trash(author, authored.id);
      assert.deepEqual(await setup(fresh), NOTHING);
    },
  );

  await t.test(
    "follows: a project follow through PUT …/follow ticks it; a member's implicit follow does not",
    async () => {
      // The Owner's project and product in a folder of their Personal area
      // that the Fresh person may read.
      // A restricted folder's grants are checked against the directory.
      const folders = createFolderServices({
        ...settings,
        directory: w.directory,
      });
      const area = await folders.ensurePersonalArea({
        actor: owner.actor,
        requestId: randomUUID(),
      });
      const user = (who) => ({
        type: "user",
        tenantId,
        objectId: who.actor.objectId,
      });
      const work = (
        await folders.create({
          actor: owner.actor,
          input: {
            parentId: area.value.id,
            name: "Work",
            accessMode: "restricted",
            owners: [user(owner)],
            grants: [
              { principal: user(owner), role: "folder-owner" },
              { principal: user(fresh), role: "reader" },
            ],
          },
          requestId: randomUUID(),
        })
      ).value;
      const project = await w.post(owner, "/api/v1/projects", {
        parentFolderId: work.id,
        name: "Shop project",
        slug: "shop-project",
        type: "software",
      });
      assert.equal(project.status, 201, project.body);
      const follow = (who, method) =>
        call(w.port, `/api/v1/projects/${project.json.document.id}/follow`, {
          method,
          headers: w.headers(who),
        });
      const stored = async () =>
        Number(
          (
            await w.db.query(
              "SELECT count(*) AS n FROM project_follows WHERE project_document_id = $1",
              [project.json.document.id],
            )
          ).rows[0].n,
        );
      // A member follows implicitly: following stores nothing, ticks nothing.
      let r = await follow(owner, "PUT");
      assert.equal(r.status, 200, r.body);
      assert.equal(await stored(), 0);
      assert.equal((await setup(owner)).follows, false);
      // A reader who is not a member follows through the real route.
      r = await follow(fresh, "PUT");
      assert.equal(r.status, 200, r.body);
      assert.equal(await stored(), 1);
      assert.deepEqual(await setup(fresh), { ...NOTHING, follows: true });
      r = await follow(fresh, "DELETE");
      assert.equal(r.status, 200, r.body);
      assert.equal(await stored(), 0);
      assert.deepEqual(await setup(fresh), NOTHING);

      // Watching a product (a document) ticks it too.
      const product = await w.post(owner, "/api/v1/products", {
        parentFolderId: work.id,
        name: "Shop product",
        slug: "shop-product",
      });
      assert.equal(product.status, 201, product.body);
      r = await watch(fresh, product.json.document.id, "watch");
      assert.equal(r.status, 200, r.body);
      assert.deepEqual(await setup(fresh), { ...NOTHING, follows: true });
      r = await watch(fresh, product.json.document.id, "mute");
      assert.equal(r.status, 200, r.body);
      assert.deepEqual(await setup(fresh), NOTHING);
    },
  );

  await t.test("hidden: per person, stored once, no audit row", async () => {
    const audits = async () =>
      Number((await w.db.query("SELECT count(*) AS n FROM audit")).rows[0].n);
    const before = await audits();
    const hidden = await w.post(fresh, "/api/v1/me/setup/hide");
    assert.equal(hidden.status, 204, hidden.body);
    assert.deepEqual(await setup(fresh), { ...NOTHING, hidden: true });
    const [first] = await hiddenRows(fresh);
    // Another person still sees their list.
    assert.equal((await setup(author)).hidden, false);
    assert.deepEqual(await hiddenRows(author), []);
    // A second hide changes nothing.
    assert.equal((await w.post(fresh, "/api/v1/me/setup/hide")).status, 204);
    assert.deepEqual(await hiddenRows(fresh), [first]);
    assert.deepEqual(await setup(fresh), { ...NOTHING, hidden: true });
    // The hide writes no audit row.
    assert.equal(await audits(), before);
  });

  await t.test("the routes ask for the session", async () => {
    // No session at all.
    assert.equal((await call(w.port, "/api/v1/me/setup")).status, 401);
    assert.equal(
      (await call(w.port, "/api/v1/me/setup/hide", { method: "POST" })).status,
      401,
    );
    // The hide without the CSRF token, or without the Origin, changes nothing.
    const { "X-CSRF-Token": _csrf, ...noCsrf } = w.headers(author);
    assertError(
      await call(w.port, "/api/v1/me/setup/hide", {
        method: "POST",
        headers: noCsrf,
      }),
      403,
      "csrf-invalid",
    );
    const { Origin: _origin, ...noOrigin } = w.headers(author);
    assertError(
      await call(w.port, "/api/v1/me/setup/hide", {
        method: "POST",
        headers: noOrigin,
      }),
      403,
      "csrf-invalid",
    );
    // An Idempotency-Key or a query is refused.
    assert.equal(
      (
        await call(w.port, "/api/v1/me/setup/hide", {
          method: "POST",
          headers: w.headers(author, { "Idempotency-Key": randomUUID() }),
        })
      ).status,
      400,
    );
    assert.equal((await w.get(author, "/api/v1/me/setup?limit=5")).status, 400);
    // An If-Match or a request body is refused.
    assertError(
      await call(w.port, "/api/v1/me/setup/hide", {
        method: "POST",
        headers: w.headers(author, { "If-Match": '"x"' }),
      }),
      400,
      "invalid-request",
    );
    assertError(
      await w.post(author, "/api/v1/me/setup/hide", {}),
      400,
      "body-not-supported",
    );
    // A personal API key as a bearer reaches neither route.
    const created = await keys.create({
      actor: author.actor,
      input: { name: "Bearer", validity: "30d" },
      requestId: randomUUID(),
    });
    const bearer = { Authorization: `Bearer ${created.secret}` };
    assert.equal(
      (await call(w.port, "/api/v1/me/setup", { headers: bearer })).status,
      401,
    );
    assert.equal(
      (
        await call(w.port, "/api/v1/me/setup/hide", {
          method: "POST",
          headers: { ...bearer, Origin: w.headers(author).Origin },
        })
      ).status,
      401,
    );
    assert.deepEqual(await hiddenRows(author), []);
    assert.equal((await setup(author)).hidden, false);
  });

  await t.test(
    "MCP: the inbox adapter's setup answers the route's facts for an API key; it carries no hide",
    async () => {
      const mcpInbox = w.dependencies.mcpInbox;
      assert.equal(typeof mcpInbox.setup, "function");
      assert.equal(mcpInbox.hide, undefined);
      const created = await keys.create({
        actor: fresh.actor,
        input: { name: "Assistant", validity: "30d" },
        requestId: randomUUID(),
      });
      const { rows } = await w.db.query(
        "SELECT version FROM api_keys WHERE id = $1",
        [created.key.id],
      );
      const viaKey = {
        ...fresh.actor,
        credential: "api-key",
        sessionId: created.key.id,
        sessionVersion: String(rows[0].version),
      };
      const answer = await mcpInbox.setup({ actor: viaKey });
      assert.deepEqual(answer, await setup(fresh));
      assert.deepEqual(answer, { ...NOTHING, hasKey: true, hidden: true });
    },
  );
});
