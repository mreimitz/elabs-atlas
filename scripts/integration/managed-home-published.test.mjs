import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import {
  assertError,
  call,
  templateWorld,
} from "./template-versions-fixture.mjs";
import { createViewServices } from "../../server/managed/view-services.mjs";
import {
  addDays,
  createStatsServices,
  dayStart,
  utcDay,
} from "../../server/managed/stats-rollup.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import {
  apiKeyPrefix,
  createApiKeyAuthentication,
  generateApiKeySecret,
  hashApiKeySecret,
  registerApiKeyRevocation,
} from "../../server/managed/api-keys.mjs";
import {
  createCredentialRevocations,
  principalInspection,
} from "../../server/managed/identity.mjs";
import { validateIdentityConfig } from "../../server/managed/identity-config.mjs";
import { eligibilityVersion } from "../../server/managed/directory.mjs";
import {
  configInput,
  groupId,
  tenantId,
} from "../tests/helpers/identity-harness.mjs";

/**
 * DG-495 on PostgreSQL through the real managed server: GET
 * /api/v1/me/published (RS-39 draft contract section 8; lead ruling
 * 2026-12-01 on the shape: `{ items: [{ documentId, title, kind, views30d,
 * mcpReads30d, openComments, usedIn }] }`).
 *
 * - The statistics rules as they are: the owner's own draft views are not
 *   counted; MCP reads are their own figure; a day the rollup marked comes
 *   from the rollup (a view stored after it is not counted), today live; the
 *   window is the 30 UTC days ending today; each figure equals the asset's
 *   activity totals for `30d`.
 * - A trashed (withdrawn) publication, an unpublished document and another
 *   person's publication are absent; a person without a publication gets
 *   `{ items: [] }`.
 * - `limit` defaults to 3 and holds at most 10; anything else is 400.
 * - `openComments` counts open threads only, and only those on a
 *   publication when the owner may no longer author the draft; `usedIn`
 *   counts only sources whose current publication pins the asset and that
 *   the caller may read.
 * - One statement per figure, whatever the number of rows, and as many
 *   statements at limit 10 as at the default.
 * - Browser session only: a personal API key as a bearer is 401.
 */
const DIAGRAM = (title) =>
  `diagram: "1"\ntitle: ${title}\nkind: architecture\nnodes:\n  - id: a\n  - id: b\nflows:\n  - a -> b\n`;
const ROW_KEYS = [
  "documentId",
  "kind",
  "mcpReads30d",
  "openComments",
  "title",
  "usedIn",
  "views30d",
];
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const HOUR = 3600000;

test("Home: your published work", async (t) => {
  const w = await templateWorld(t);
  const { owner, author, stranger, brand } = w;
  const reader = await w.employee("Reader");
  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const settings = {
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
    directory: w.directory,
    ...compatibility,
  };
  const views = createViewServices(settings);
  const stats = createStatsServices({ ...settings, views });
  const record = (input) =>
    w.store.transaction((tx) => views.record(tx, input));

  const create = async (who, title, folderId = brand.id, kind = "diagram") =>
    (
      await w.content.create({
        actor: who.actor,
        input: {
          folderId,
          title,
          kind,
          yaml:
            kind === "diagram"
              ? DIAGRAM(title)
              : `# ${title}\n\n::diagram{ref=ws/${title.split(" ").at(-1)}}\n`,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  /** Publishes `documentId`: `who` proposes, `approver` approves; its publication id. */
  const publish = async (who, documentId, approver = owner) => {
    const approved = await w.approve(
      approver,
      await w.propose(who, documentId),
    );
    assert.equal(approved.status, 201, approved.body);
    return (await w.record(documentId)).publicationId;
  };
  const published = async (who, query = "") => {
    const r = await w.get(who, `/api/v1/me/published${query}`);
    assert.equal(r.status, 200, r.body);
    assert.equal(r.headers["cache-control"], "no-store");
    assert.deepEqual(Object.keys(r.json), ["items"]);
    validateManagedModel("PublishedWork", r.json);
    for (const row of r.json.items) {
      assert.deepEqual(Object.keys(row).sort(), ROW_KEYS);
      for (const k of ["views30d", "mcpReads30d", "openComments", "usedIn"])
        assert.ok(Number.isSafeInteger(row[k]) && row[k] >= 0, k);
    }
    for (let i = 1; i < r.json.items.length; i += 1)
      assert.ok(r.json.items[i - 1].views30d >= r.json.items[i].views30d);
    return r.json.items;
  };
  const byId = (rows) => new Map(rows.map((r) => [r.documentId, r]));

  // Nothing published yet: an empty list.
  assert.deepEqual(await published(author), []);

  // The Author's publications in Brand (the Owner approves each).
  const a = await create(author, "Alpha");
  const pubA = await publish(author, a.id);
  const b = await create(author, "Bravo");
  const pubB = await publish(author, b.id);
  const c = await create(author, "Charlie");
  const pubC = await publish(author, c.id);
  const gone = await create(author, "Withdrawn");
  const pubGone = await publish(author, gone.id);
  const unpublished = await create(author, "Unpublished");
  const quiet = [];
  for (let i = 0; i < 8; i += 1) {
    const q = await create(author, `Quiet ${i}`);
    await publish(author, q.id);
    quiet.push(q.id);
  }
  assert.equal(
    (await w.db.query("SELECT owner_id FROM documents WHERE id = $1", [a.id]))
      .rows[0].owner_id,
    author.actor.id,
  );
  // The Owner's own publication.
  const theirs = await create(owner, "Owner piece");
  const pubTheirs = await publish(owner, theirs.id);

  // An MCP key of the Reader's, for an MCP read.
  const key = await w.store.transaction((tx) =>
    tx.apiKeys.create({
      id: randomUUID(),
      tenantId,
      subjectId: reader.actor.id,
      name: "published work test",
      prefix: "atlas_pub123",
      secretHash: sha(opaque()),
      createdAt: new Date(),
      expiresAt: null,
      evidence: {
        checkedAt: new Date(),
        identityVersion: "1",
        groupIds: [],
      },
    }),
  );

  const now = Date.now(),
    today = utcDay(now),
    d3 = addDays(today, -3),
    at = (day, hour) => new Date(dayStart(day) + hour * HOUR),
    ago = (hours) => new Date(now - hours * HOUR),
    user = (who, documentId, publicationId, when) =>
      record({
        viewerId: who.actor.id,
        documentId,
        publicationId,
        channel: "user",
        source: "viewer",
        at: when,
      });

  // Alpha: three people (user channel), one MCP read. "Own views" follow
  // the statistics rules (lead ruling 2026-12-01): `asset_views.own` is the
  // document owner (here the Author, `owner_id`) viewing their draft
  // (publicationId null); that view is stored own = true and never counted.
  // The owner opening their own publication would count, as on Settings >
  // Activity. (`owner` below is the Brand folder owner, another person.)
  await user(owner, a.id, pubA, ago(1));
  await user(stranger, a.id, pubA, ago(2));
  await user(reader, a.id, pubA, ago(3));
  await record({
    viewerId: reader.actor.id,
    documentId: a.id,
    publicationId: pubA,
    channel: "mcp",
    apiKeyId: key.id,
    tool: "document_read",
    at: ago(1),
  });
  await user(author, a.id, null, ago(1));
  assert.deepEqual(
    (
      await w.db.query(
        "SELECT own FROM asset_views WHERE viewer_id = $1 AND document_id = $2",
        [author.actor.id, a.id],
      )
    ).rows.map((r) => r.own),
    [true],
  );
  // Bravo: one view on a past day the rollup marks, one today; a view
  // stored on the marked day after the rollup is not counted.
  await user(owner, b.id, pubB, at(d3, 12));
  await stats.rollupDay(d3);
  await user(stranger, b.id, pubB, at(d3, 13));
  await user(owner, b.id, pubB, ago(1));
  // Charlie: the window's first day counts, the day before it does not.
  await user(reader, c.id, pubC, at(addDays(today, -29), 12));
  await user(stranger, c.id, pubC, at(addDays(today, -30), 12));
  // The withdrawn one is the most viewed, then trashed.
  for (const who of [owner, stranger, reader])
    await user(who, gone.id, pubGone, ago(4));
  // The Owner's piece is viewed by everyone.
  for (const who of [author, stranger, reader])
    await user(who, theirs.id, pubTheirs, ago(4));
  const trashed = await call(w.port, `/api/v1/documents/${gone.id}`, {
    method: "DELETE",
    headers: w.headers(owner, {
      "If-Match": aggregateEtag({
        tenantId,
        kind: "document",
        id: gone.id,
        version: (await w.record(gone.id)).version,
      }),
    }),
  });
  assert.equal(trashed.status, 204, trashed.body);

  // Comments on Alpha: an open draft thread, an open thread on the
  // publication and a resolved one.
  const thread = (documentId, revisionId, publicationId, resolved) =>
    w.db.query(
      // A thread on a publication carries its published anchor and label
      // (040-comments.sql: publication_id, published_anchor and
      // published_anchor_label are set together): here the thread's own
      // anchor and the empty reader label.
      `INSERT INTO comment_threads (id, document_id, anchor, revision_id,
         publication_id, published_anchor, published_anchor_label, mode,
         status, created_by, resolved_by, resolved_at, resolved_revision_id)
       VALUES ($1, $2, '{"kind":"text"}', $3, $4,
               CASE WHEN $4::uuid IS NULL THEN NULL ELSE '{"kind":"text"}'::jsonb END,
               CASE WHEN $4::uuid IS NULL THEN NULL ELSE '' END,
               'comment', $5, $6, $7, $8, $9)`,
      [
        randomUUID(),
        documentId,
        revisionId,
        publicationId,
        resolved ? "resolved" : "open",
        reader.actor.id,
        resolved ? owner.actor.id : null,
        resolved ? new Date() : null,
        resolved ? revisionId : null,
      ],
    );
  const headA = (await w.record(a.id)).headRevisionId;
  await thread(a.id, headA, null, false);
  await thread(a.id, headA, pubA, false);
  await thread(a.id, headA, pubA, true);

  // Used in: a published document in Brand pins Alpha (counted); one in a
  // folder the Author cannot read (not counted); an unpublished one (only
  // its head pins it, not counted).
  const secret = await w.restricted("Secret", owner, []);
  const usesA = await create(owner, `Uses ${a.id}`, brand.id, "doc");
  await publish(owner, usesA.id);
  const hiddenUse = await create(owner, `Hidden ${a.id}`, secret.id, "doc");
  await publish(owner, hiddenUse.id);
  await create(owner, `Draft ${a.id}`, brand.id, "doc");
  assert.equal(
    (
      await w.db.query(
        "SELECT count(*)::int AS n FROM reference_edges WHERE target_document_id = $1 AND role = 'publication'",
        [a.id],
      )
    ).rows[0].n,
    2,
  );

  await t.test("the three rows and their figures", async () => {
    const rows = await published(author);
    assert.equal(rows.length, 3);
    assert.deepEqual(
      rows.map((r) => r.documentId),
      [a.id, b.id, c.id],
    );
    assert.deepEqual(rows[0], {
      documentId: a.id,
      title: "Alpha",
      kind: "diagram",
      views30d: 3,
      mcpReads30d: 1,
      openComments: 2,
      usedIn: 1,
    });
    assert.deepEqual(
      [rows[1].views30d, rows[1].mcpReads30d, rows[1].openComments],
      [2, 0, 0],
    );
    assert.deepEqual([rows[2].views30d, rows[2].usedIn], [1, 0]);
  });

  await t.test(
    "withdrawn, unpublished and other people's work is absent",
    async () => {
      const ids = (await published(author, "?limit=10")).map(
        (r) => r.documentId,
      );
      for (const absent of [gone.id, unpublished.id, theirs.id])
        assert.ok(!ids.includes(absent), absent);
      const mine = await published(owner, "?limit=10");
      assert.ok(mine.some((r) => r.documentId === theirs.id));
      for (const r of mine)
        assert.ok(![a.id, b.id, c.id, ...quiet].includes(r.documentId));
      assert.deepEqual(await published(stranger), []);
    },
  );

  await t.test("limit: default 3, at most 10, else 400", async () => {
    assert.equal((await published(author)).length, 3);
    assert.equal((await published(author, "?limit=1")).length, 1);
    const ten = await published(author, "?limit=10");
    assert.equal(ten.length, 10);
    assert.deepEqual(
      ten.slice(0, 3).map((r) => r.documentId),
      [a.id, b.id, c.id],
    );
    for (const bad of ["0", "11", "abc", "-1", "3.5", ""])
      assertError(
        await w.get(author, `/api/v1/me/published?limit=${bad}`),
        400,
        "invalid-request",
      );
    assertError(
      await w.get(author, "/api/v1/me/published?cursor=x"),
      400,
      "invalid-request",
    );
    const anonymous = await call(w.port, "/api/v1/me/published");
    assert.equal(anonymous.status, 401, anonymous.body);
  });

  await t.test("a personal API key is not a session: 401", async () => {
    // A working key of the Reader's: its stored hash is this secret's under
    // a test pepper, and its stored evidence is a fresh eligible check under
    // the suite's identity configuration. Key authentication (what /mcp
    // runs) accepts it as the Reader; the cookie API never reads a bearer,
    // so the same secret without a cookie is 401 there (contract 1.61.0,
    // "Published work (DG-495)").
    const config = validateIdentityConfig(configInput);
    const pepper = Buffer.alloc(32, 11);
    const id = randomUUID();
    const secret = generateApiKeySecret(id);
    await w.store.transaction((tx) =>
      tx.apiKeys.create({
        id,
        tenantId,
        subjectId: reader.actor.id,
        name: "published work bearer",
        prefix: apiKeyPrefix(secret),
        secretHash: hashApiKeySecret(pepper, secret),
        createdAt: new Date(),
        expiresAt: null,
        evidence: {
          checkedAt: new Date(),
          identityVersion: eligibilityVersion(config, reader.actor.objectId, [
            groupId,
          ]),
          groupIds: [groupId],
        },
      }),
    );
    const accepted = await createApiKeyAuthentication({
      store: w.store,
      config,
      principals: principalInspection(w.directory),
      pepper,
      credentialRevocations: registerApiKeyRevocation(
        createCredentialRevocations(),
      ),
    }).authenticateApiKey(secret, { requestId: randomUUID() });
    assert.equal(accepted.id, reader.actor.id);
    assert.equal(accepted.credential, "api-key");
    for (const headers of [
      { Authorization: `Bearer ${secret}` },
      { Authorization: `Bearer ${secret}`, Origin: w.headers(reader).Origin },
    ])
      assertError(
        await call(w.port, "/api/v1/me/published", { headers }),
        401,
        "authentication-required",
      );
  });

  await t.test("one statement per figure, whatever the rows", async () => {
    const original = pg.Client.prototype.query;
    const figures = {
      views: /FROM public\.(?:asset_views|stats_asset_daily)\b/,
      comments: /FROM public\.comment_threads\b/,
      usedIn: /FROM public\.reference_edges\b/,
    };
    const totals = {};
    for (const query of ["", "?limit=10"]) {
      const sent = [];
      pg.Client.prototype.query = function (config, ...rest) {
        sent.push(typeof config === "string" ? config : (config?.text ?? ""));
        return original.call(this, config, ...rest);
      };
      try {
        await published(author, query);
      } finally {
        pg.Client.prototype.query = original;
      }
      for (const [name, pattern] of Object.entries(figures))
        assert.equal(
          sent.filter((sql) => pattern.test(sql)).length,
          1,
          `${name} ${query}`,
        );
      console.log(
        `published work${query || " (default)"}: ${sent.length} statements`,
      );
      totals[query] = sent.length;
    }
    // Ten rows cost no more statements than three.
    assert.equal(totals["?limit=10"], totals[""]);
  });

  await t.test(
    "each row's views equal the asset's statistics for 30d",
    async () => {
      const before = byId(await published(author, "?limit=10"));
      for (const id of [a.id, b.id, c.id]) {
        const activity = await stats.assetActivity({
          actor: author.actor,
          documentId: id,
          window: "30d",
        });
        assert.equal(before.get(id).views30d, activity.totals.viewsUser, id);
        assert.equal(before.get(id).mcpReads30d, activity.totals.viewsMcp, id);
      }
      // The statistics read rolled the window's other days up; the figures
      // stay the same.
      const after = byId(await published(author, "?limit=10"));
      for (const id of [a.id, b.id, c.id])
        assert.deepEqual(after.get(id), before.get(id), id);
    },
  );

  await t.test(
    "an owner who lost the draft sees only the publication's open threads",
    async () => {
      // Gallery: the Owner owns the folder, the Author contributes; the
      // Author's Delta has an open draft thread and an open thread on its
      // publication, and one view so it is among the ten.
      const gallery = await w.restricted("Gallery", owner, [
        [author, "contributor"],
      ]);
      const delta = await create(author, "Delta", gallery.id);
      const pubDelta = await publish(author, delta.id);
      const headDelta = (await w.record(delta.id)).headRevisionId;
      await thread(delta.id, headDelta, null, false);
      await thread(delta.id, headDelta, pubDelta, false);
      await user(owner, delta.id, pubDelta, ago(1));
      const row = async () =>
        (await published(author, "?limit=10")).find(
          (r) => r.documentId === delta.id,
        );
      assert.equal((await row())?.openComments, 2);
      // The Author becomes a Reader of Gallery: still the document's owner,
      // no longer its author.
      await w.store.transaction(
        async (tx) => {
          tx.policyWrite();
          const { rowCount } = await tx.query(
            "UPDATE folder_grants SET role = 'reader' WHERE folder_id = $1 AND object_id = $2",
            [gallery.id, author.actor.objectId],
          );
          assert.equal(rowCount, 1);
        },
        { policyMutation: true },
      );
      const after = await row();
      assert.ok(after, "the publication is still listed");
      assert.equal(after.openComments, 1);
      assert.equal(after.views30d, 1);
      assert.equal(after.title, "Delta");
    },
  );

  await t.test(
    "a source with a legacy title over 512 characters is counted (DG-525)",
    async () => {
      // Written directly, as Atlas wrote titles before it capped them: the
      // version advances and the audit row is in the same transaction.
      const legacyTitle = (id, title, actorId) =>
        w.store.transaction(async (tx) => {
          const { rows } = await tx.query(
            "UPDATE documents SET title=$2,version=version+1 WHERE id=$1 RETURNING version",
            [id, title],
          );
          await tx.audit.append({
            actorId,
            action: "legacy-title.fixture",
            requestId: randomUUID(),
            resourceId: id,
            resourceVersion: String(rows[0].version),
          });
        });
      await legacyTitle(usesA.id, `Uses ${"u".repeat(600)}`, owner.actor.id);
      const row = (await published(author)).find((r) => r.documentId === a.id);
      assert.equal(row?.usedIn, 1);
    },
  );
});
