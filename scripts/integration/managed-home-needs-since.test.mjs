import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  assertError,
  call,
  templateWorld,
} from "./template-versions-fixture.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createCommentServices } from "../../server/managed/comment-services.mjs";
import { createLockServices } from "../../server/managed/lock-services.mjs";
import { createNotifier } from "../../server/managed/notification-services.mjs";
import { createHomeSince } from "../../server/managed/home-since-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-488 steps 3 and 4 on PostgreSQL through the real managed server:
 * GET /api/v1/me/needs, GET /api/v1/me/since and POST /api/v1/me/home/seen
 * (docs/managed-platform-contract.md, "What needs you (DG-488)" and
 * "Changed since your last visit (DG-488)").
 *
 * Needs: each kind appears when its cause opens and leaves when it closes;
 * reading the inbox does not remove a row; six template-published entries of
 * one release are one row with count 6; administrator kinds are absent for
 * everyone else; no row names a document the caller may not read.
 *
 * Since: changes older than the mark are absent; seen moves the mark to the
 * request time; an empty answer carries `since`; the read the MCP adapter
 * will use (`since` with `apiKey: true`) never writes the mark.
 *
 * DG-502 row details: a template update names its version step; a folder
 * shared with the caller shows with its sharer and grant time (never a grant
 * from before migration 122, one the caller gave themselves, one with no
 * recorded sharer, or one on a trashed folder; a role change keeps the
 * time); a project stage move names the stage; a product update carries its
 * release note title.
 */
const DIAGRAM =
  'diagram: "1"\ntitle: Shop\nkind: architecture\nnodes:\n  - id: a\n  - id: b\nflows:\n  - a -> b\n';

test("Home reads: what needs you and what changed since your last visit", async (t) => {
  const w = await templateWorld(t);
  const { owner, author, stranger, brand } = w;
  const settings = {
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const notifier = createNotifier({
    store: w.store,
    tenantId,
    administratorEvidence: w.administratorEvidence,
    logger: () => {},
  });
  const comments = createCommentServices({ ...settings, notifier });
  const locks = createLockServices({ ...settings, notifier });

  const needs = async (who) => {
    const r = await w.get(who, "/api/v1/me/needs");
    assert.equal(r.status, 200, r.body);
    assert.equal(r.headers["cache-control"], "no-store");
    assert.ok(r.json.items.length <= 20);
    assert.ok(r.json.total >= r.json.items.length);
    return r.json.items;
  };
  const ofKind = async (who, kind) =>
    (await needs(who)).filter((row) => row.kind === kind);
  const since = async (who, query = "") => {
    const r = await w.get(who, `/api/v1/me/since${query}`);
    assert.equal(r.status, 200, r.body);
    assert.equal(r.headers["cache-control"], "no-store");
    return r.json;
  };
  const seen = (who) => w.post(who, "/api/v1/me/home/seen");
  const markOf = async (who) =>
    (
      await w.db.query(
        "SELECT seen_at FROM home_visits WHERE subject_id = $1",
        [who.actor.id],
      )
    ).rows[0]?.seen_at ?? null;
  const dbNow = async () =>
    (await w.db.query("SELECT clock_timestamp() AS now")).rows[0].now;
  const diagram = async (who, title, folderId = brand.id) =>
    (
      await w.content.create({
        actor: who.actor,
        input: {
          folderId,
          title,
          kind: "diagram",
          yaml: DIAGRAM.replace("title: Shop", `title: ${title}`),
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;

  await t.test(
    "template-update: one row per release, count of stories",
    async () => {
      const template = await w.createTemplate(
        author,
        "House brand",
        w.manifest("1.0.0"),
      );
      assert.equal((await w.publish(template.id)).status, 201);
      const pinned = [];
      for (let i = 0; i < 6; i += 1)
        pinned.push(
          await w.presentation(
            author,
            brand.id,
            `Pinned ${i}`,
            w.deck(`Pinned ${i}`, { pin: "1.0.0" }),
          ),
        );
      await w.presentation(author, brand.id, "Follows", w.deck("Follows"));
      // The Stranger's pinned story; the Stranger may not read the template.
      await w.presentation(
        stranger,
        w.hidden.id,
        "Unseen",
        w.deck("Unseen", { pin: "1.0.0" }),
        { stored: true },
      );
      assert.deepEqual(await ofKind(author, "template-update"), []);
      const minor = await w.publish(template.id, w.manifest("1.1.0"));
      assert.equal(minor.status, 201, minor.body);
      // Six pinned and one following story got entries; one row, count 6.
      const entries = (await w.inbox(author)).filter(
        (e) => e.event === "template-published",
      );
      assert.equal(entries.length, 7);
      let rows = await ofKind(author, "template-update");
      assert.equal(rows.length, 1);
      assert.equal(rows[0].id, `template-update:${minor.json.id}`);
      assert.equal(rows[0].count, 6);
      // DG-502: 1.0.0 to 1.1.0 of the same template is a minor step.
      assert.equal(rows[0].template.step, "minor");
      // Reading the inbox removes nothing.
      assert.equal(
        (await w.post(author, "/api/v1/me/inbox/read-all")).status,
        204,
      );
      assert.ok((await w.inbox(author)).every((e) => e.read));
      rows = await ofKind(author, "template-update");
      assert.equal(rows.length, 1);
      assert.equal(rows[0].count, 6);
      // A story moved to the new version leaves the count.
      const saved = await w.save(
        author,
        pinned[0].id,
        w.deck("Pinned 0", { pin: "1.1.0" }),
      );
      assert.ok(saved, "saved");
      rows = await ofKind(author, "template-update");
      assert.equal(rows[0].count, 5);
      // The stranger's entry names a template they may not read: no row.
      // The entry is really there, so the empty answer is the read check.
      const strangerEntries = await w.db.query(
        "SELECT count(*)::int AS n FROM notification_entries WHERE recipient_id = $1 AND event = 'template-published' AND publication_id = $2",
        [stranger.actor.id, minor.json.id],
      );
      assert.equal(strangerEntries.rows[0].n, 1);
      assert.deepEqual(await ofKind(stranger, "template-update"), []);
      assert.deepEqual(await ofKind(owner, "template-update"), []);
    },
  );

  const doc = await diagram(author, "Shop");

  await t.test("mention and reply follow the thread", async () => {
    const created = await comments.createThread({
      actor: owner.actor,
      documentId: doc.id,
      requestId: randomUUID(),
      anchor: { kind: "element", elementId: "a" },
      body: "Please look\u0007 at this.",
      mentions: [author.actor.id],
    });
    const thread = created.thread;
    let rows = await ofKind(author, "mention");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, `mention:${thread.id}`);
    assert.equal(rows[0].actor.displayName, "Owner");
    assert.equal(rows[0].document.id ?? rows[0].document.documentId, doc.id);
    assert.equal(rows[0].excerpt, "Please look at this.");
    // The inbox entry read: the row stays.
    assert.equal(
      (await w.post(author, "/api/v1/me/inbox/read-all")).status,
      204,
    );
    assert.equal((await ofKind(author, "mention")).length, 1);
    // The author answers: the mention leaves, the owner now has a reply.
    await comments.reply({
      actor: author.actor,
      threadId: thread.id,
      requestId: randomUUID(),
      body: "Looking.",
    });
    assert.deepEqual(await ofKind(author, "mention"), []);
    assert.deepEqual(await ofKind(author, "reply"), []);
    rows = await ofKind(owner, "reply");
    assert.deepEqual(
      rows.map((r) => [r.id, r.actor.displayName]),
      [[`reply:${thread.id}`, "Author"]],
    );
    // The owner answers: the owner's row leaves, the author's reply opens.
    await comments.reply({
      actor: owner.actor,
      threadId: thread.id,
      requestId: randomUUID(),
      body: "Thanks.",
    });
    assert.deepEqual(await ofKind(owner, "reply"), []);
    assert.equal((await ofKind(author, "reply")).length, 1);
    // Resolved: no row for anyone.
    await comments.updateThread({
      actor: owner.actor,
      threadId: thread.id,
      requestId: randomUUID(),
      status: "resolved",
    });
    assert.deepEqual(await ofKind(author, "reply"), []);
    assert.deepEqual(await ofKind(author, "mention"), []);

    // A participation and a mention of someone who may not read Brand.
    const other = (
      await comments.createThread({
        actor: owner.actor,
        documentId: doc.id,
        requestId: randomUUID(),
        anchor: { kind: "element", elementId: "b" },
        body: "Second.",
      })
    ).thread;
    await w.db.query(
      "INSERT INTO comment_participants (thread_id, subject_id) VALUES ($1, $2)",
      [other.id, stranger.actor.id],
    );
    await w.db.query(
      "INSERT INTO comment_entries (id, thread_id, author_id, body, mentions) VALUES ($1, $2, $3, 'Hi', $4)",
      [randomUUID(), other.id, owner.actor.id, [stranger.actor.id]],
    );
    const strangerRows = await needs(stranger);
    assert.deepEqual(
      strangerRows.filter((r) => ["mention", "reply"].includes(r.kind)),
      [],
    );
    assert.ok(!JSON.stringify(strangerRows).includes(doc.id));
  });

  await t.test("takeover-request: open until answered", async () => {
    await locks.acquire({
      actor: author.actor,
      documentId: doc.id,
      requestId: randomUUID(),
    });
    assert.deepEqual(await ofKind(author, "takeover-request"), []);
    await locks.requestTakeover({ actor: owner.actor, documentId: doc.id });
    const rows = await ofKind(author, "takeover-request");
    assert.deepEqual(
      rows.map((r) => [r.id, r.actor.displayName]),
      [[`takeover-request:${doc.id}`, "Owner"]],
    );
    assert.deepEqual(await ofKind(owner, "takeover-request"), []);
    await locks.answer({
      actor: author.actor,
      documentId: doc.id,
      requestedBy: owner.actor.id,
      handOver: false,
      requestId: randomUUID(),
    });
    assert.deepEqual(await ofKind(author, "takeover-request"), []);
    await locks.release({ actor: author.actor, documentId: doc.id });
  });

  let reviewed;
  await t.test("review-request: open while submitted", async () => {
    reviewed = await diagram(author, "Reviewed");
    const proposal = await w.propose(author, reviewed.id);
    const rows = await ofKind(owner, "review-request");
    assert.deepEqual(
      rows.map((r) => [r.id, r.actor?.displayName]),
      [[`review-request:proposal:${proposal.id}`, "Author"]],
    );
    // The author may review their own document, but their own submission
    // is not waiting on them.
    assert.deepEqual(await ofKind(author, "review-request"), []);
    assert.deepEqual(await ofKind(stranger, "review-request"), []);
    const approved = await w.approve(owner, proposal);
    assert.equal(approved.status, 201, approved.body);
    assert.deepEqual(await ofKind(owner, "review-request"), []);
  });

  await t.test(
    "review-request: a folder publication waits on the destination's managers",
    async () => {
      // The Author asks to publish a folder into Brand, which the Owner
      // manages (folder-owner); the Author only contributes there.
      const id = randomUUID(),
        source = randomUUID(),
        copy = randomUUID();
      await w.store.transaction((tx) =>
        tx.folderPublications.insert({
          id,
          tenantId,
          mode: "request",
          requesterId: author.actor.id,
          sourceFolderId: source,
          destinationFolderId: brand.id,
          publicFolderId: copy,
          summary: "Our notes",
          folders: [
            {
              sourceFolderId: source,
              publicFolderId: copy,
              publicParentId: brand.id,
              action: "create",
              name: "Team notes",
              depth: 0,
            },
          ],
          items: [],
          audit: {
            actorId: author.actor.id,
            action: "folder-publication.request",
            requestId: randomUUID(),
          },
        }),
      );
      assert.deepEqual(
        (await ofKind(owner, "review-request")).map((r) => [
          r.id,
          r.actor?.displayName,
          r.folderPublication,
        ]),
        [
          [
            `review-request:folder-publication:${id}`,
            "Author",
            { id, name: "Team notes" },
          ],
        ],
      );
      // Neither the requester (no manager of Brand) nor a stranger.
      assert.deepEqual(await ofKind(author, "review-request"), []);
      assert.deepEqual(await ofKind(stranger, "review-request"), []);
      // Withdrawn: the row leaves.
      await w.store.transaction((tx) =>
        tx.folderPublications.decide({
          id,
          expectedVersion: 1,
          status: "withdrawn",
          actorId: author.actor.id,
          decisionAt: Date.now(),
          comment: "",
          audit: {
            actorId: author.actor.id,
            action: "folder-publication.withdraw",
            requestId: randomUUID(),
          },
        }),
      );
      assert.deepEqual(await ofKind(owner, "review-request"), []);
    },
  );

  await t.test(
    "review-request: a manager's own folder publication request waits on them too",
    async () => {
      // The Owner asks to publish a folder into Brand, which they manage
      // themselves: the request still waits on a manager of Brand, the
      // Owner included, so the Owner sees their own request.
      const id = randomUUID(),
        source = randomUUID(),
        copy = randomUUID();
      await w.store.transaction((tx) =>
        tx.folderPublications.insert({
          id,
          tenantId,
          mode: "request",
          requesterId: owner.actor.id,
          sourceFolderId: source,
          destinationFolderId: brand.id,
          publicFolderId: copy,
          summary: "My notes",
          folders: [
            {
              sourceFolderId: source,
              publicFolderId: copy,
              publicParentId: brand.id,
              action: "create",
              name: "Owner notes",
              depth: 0,
            },
          ],
          items: [],
          audit: {
            actorId: owner.actor.id,
            action: "folder-publication.request",
            requestId: randomUUID(),
          },
        }),
      );
      assert.deepEqual(
        (await ofKind(owner, "review-request")).map((r) => [
          r.id,
          r.actor?.displayName,
          r.folderPublication,
        ]),
        [
          [
            `review-request:folder-publication:${id}`,
            "Owner",
            { id, name: "Owner notes" },
          ],
        ],
      );
      assert.deepEqual(await ofKind(author, "review-request"), []);
      assert.deepEqual(await ofKind(stranger, "review-request"), []);
      await w.store.transaction((tx) =>
        tx.folderPublications.decide({
          id,
          expectedVersion: 1,
          status: "withdrawn",
          actorId: owner.actor.id,
          decisionAt: Date.now(),
          comment: "",
          audit: {
            actorId: owner.actor.id,
            action: "folder-publication.withdraw",
            requestId: randomUUID(),
          },
        }),
      );
      assert.deepEqual(await ofKind(owner, "review-request"), []);
    },
  );

  let projectDocument;
  await t.test("project-application: for the project's managers", async () => {
    // A project lives below Public › Projects or in a Personal folder.
    const folders = createFolderServices(settings);
    const area = await folders.ensurePersonalArea({
      actor: owner.actor,
      requestId: randomUUID(),
    });
    const work = (
      await folders.create({
        actor: owner.actor,
        input: {
          parentId: area.value.id,
          name: "Work",
          accessMode: "inherited",
          grants: [],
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
    const projectId = project.json.document.id;
    projectDocument = projectId;
    const application = randomUUID();
    await w.db.query(
      "INSERT INTO project_applications (id, project_document_id, applicant_subject_id, note) VALUES ($1, $2, $3, 'Let me in')",
      [application, projectId, stranger.actor.id],
    );
    const rows = await ofKind(owner, "project-application");
    assert.deepEqual(
      rows.map((r) => [r.id, r.actor.displayName]),
      [[`project-application:${application}`, "Stranger"]],
    );
    assert.deepEqual(await ofKind(author, "project-application"), []);
    assert.deepEqual(await ofKind(stranger, "project-application"), []);
    await w.db.query(
      "UPDATE project_applications SET status = 'withdrawn', decided_by = applicant_subject_id, decided_at = clock_timestamp() WHERE id = $1",
      [application],
    );
    assert.deepEqual(await ofKind(owner, "project-application"), []);
  });

  await t.test("administrator kinds reach administrators only", async () => {
    const admin = await w.employee("Admin", [w.adminGroup]);
    const starter = await w.get(admin, "/api/v1/admin/starter-content");
    assert.equal(starter.status, 200, starter.body);
    // No starter content yet: the administrator may add it, one row.
    assert.equal(starter.json.canAdd, true, starter.body);
    assert.deepEqual(
      (await ofKind(admin, "starter-content")).map((r) => [r.id, r.actor]),
      [["starter-content", null]],
    );
    assert.deepEqual(await ofKind(admin, "orphaned-folders"), []);
    // The Stranger, sole owner of Hidden, becomes ineligible.
    await w.db.query(
      "UPDATE subjects SET eligibility_revoked_at = clock_timestamp() WHERE id = $1",
      [stranger.actor.id],
    );
    const rows = await ofKind(admin, "orphaned-folders");
    assert.deepEqual(
      rows.map((r) => [r.id, r.count]),
      [["orphaned-folders", 1]],
    );
    for (const who of [owner, author])
      assert.deepEqual(
        (await needs(who)).filter((r) =>
          ["starter-content", "orphaned-folders"].includes(r.kind),
        ),
        [],
      );
    await w.db.query(
      "UPDATE subjects SET eligibility_revoked_at = NULL WHERE id = $1",
      [stranger.actor.id],
    );
    assert.deepEqual(await ofKind(admin, "orphaned-folders"), []);
    // The starter content completes (a run, then its permanent marker):
    // nothing is left to add, the row leaves.
    await w.db.query(
      "INSERT INTO starter_content (tenant_id, owner_id, state, lease_expires_at, run_token) VALUES ($1, $2, 'running', clock_timestamp() + interval '10 minutes', $3)",
      [tenantId, admin.actor.id, randomUUID()],
    );
    await w.db.query(
      "UPDATE starter_content SET state = 'complete', completed_at = clock_timestamp(), run_token = NULL WHERE tenant_id = $1",
      [tenantId],
    );
    const done = await w.get(admin, "/api/v1/admin/starter-content");
    assert.equal(done.json.state, "complete", done.body);
    assert.equal(done.json.canAdd, false, done.body);
    assert.deepEqual(await ofKind(admin, "starter-content"), []);
  });

  await t.test("since: the mark, folder changes and shares", async () => {
    // No mark yet: seven days back, and earlier changes in Brand show.
    assert.equal(await markOf(owner), null);
    const first = await since(owner, "?limit=20");
    assert.ok(
      first.items.some(
        (r) => r.kind === "folder-changes" && r.target.id === brand.id,
      ),
      JSON.stringify(first),
    );
    const before = await dbNow();
    assert.equal((await seen(owner)).status, 204);
    const after = await dbNow();
    const mark = await markOf(owner);
    assert.ok(mark >= before && mark <= after, "mark is the request time");
    // Everything older than the mark is gone; the empty answer has `since`.
    const empty = await since(owner);
    assert.deepEqual(empty.items, []);
    assert.equal(empty.total, 0);
    assert.equal(empty.since, mark.toISOString());

    // The author changes the diagram twice.
    assert.ok(
      await w.save(
        author,
        doc.id,
        DIAGRAM.replace("- id: b", "- id: c").replace("a -> b", "a -> c"),
      ),
    );
    assert.ok(await w.save(author, doc.id, DIAGRAM));
    const changed = await since(owner);
    assert.deepEqual(
      changed.items.map((r) => [
        r.kind,
        r.target,
        r.actor?.displayName,
        r.count,
      ]),
      [
        [
          "folder-changes",
          { type: "folder", id: brand.id, title: "Brand" },
          "Author",
          2,
        ],
      ],
    );
    assert.equal(changed.since, mark.toISOString());
    // The author's own saves never show for the author.
    assert.ok(
      (await since(author, "?limit=20")).items.every(
        (r) => r.actor?.id !== author.actor.id,
      ),
    );

    // Seen again: empty, and `since` moved forward.
    assert.equal((await seen(owner)).status, 204);
    const again = await since(owner);
    assert.deepEqual(again.items, []);
    assert.ok(new Date(again.since) > mark);

    // Shared with the Stranger: the published diagram shows.
    await w.store.transaction(
      (tx) =>
        tx.query(
          "INSERT INTO public.asset_grants (id, document_id, tenant_id, principal_type, object_id, role) VALUES ($1, $2, $3, 'user', $4, 'reader')",
          [randomUUID(), reviewed.id, tenantId, stranger.actor.objectId],
        ),
      { policyMutation: true },
    );
    const shared = await since(stranger, "?limit=20");
    assert.deepEqual(
      shared.items
        .filter((r) => r.kind === "document-shared")
        .map((r) => [r.target.type, r.target.id]),
      [["document", reviewed.id]],
    );
    // DG-301: sharing a document shares its current version, published or
    // not, so a shared draft shows with its head title.
    await w.store.transaction(
      (tx) =>
        tx.query(
          "INSERT INTO public.asset_grants (id, document_id, tenant_id, principal_type, object_id, role) VALUES ($1, $2, $3, 'user', $4, 'reader')",
          [randomUUID(), doc.id, tenantId, stranger.actor.objectId],
        ),
      { policyMutation: true },
    );
    assert.deepEqual(
      (await since(stranger, "?limit=20")).items
        .filter((r) => r.kind === "document-shared")
        .map((r) => [r.target.id, r.target.title]),
      [
        [doc.id, "Shop"],
        [reviewed.id, "Reviewed"],
      ],
    );
    // A change the Owner may not read (the Stranger's Hidden folder) names
    // nothing to the Owner.
    const secret = await diagram(stranger, "Secret", w.hidden.id);
    assert.ok(await w.save(stranger, secret.id, DIAGRAM));
    const owners = JSON.stringify(await since(owner, "?limit=20"));
    for (const id of [secret.id, w.hidden.id])
      assert.ok(!owners.includes(id), owners);
  });

  await t.test("since: the read never writes the mark", async () => {
    const home = createHomeSince(settings);
    assert.equal(await markOf(stranger), null);
    for (const apiKey of [false, true])
      await home.since({ actor: stranger.actor, limit: 5, apiKey });
    assert.equal(await markOf(stranger), null);
    const held = await markOf(owner);
    for (const apiKey of [false, true])
      await home.since({ actor: owner.actor, limit: 20, apiKey });
    assert.deepEqual(await markOf(owner), held);
    // A personal API key never reaches the browser-only mark.
    await assert.rejects(
      async () =>
        home.markSeen({ actor: { ...owner.actor, credential: "api-key" } }),
      { code: "not-found" },
    );
    assert.deepEqual(await markOf(owner), held);
  });

  await t.test("since: product updates and refusals", async () => {
    await w.db.query(
      "INSERT INTO release_announcements (version) VALUES ('9.9.9-dg488')",
    );
    const r = await since(owner);
    assert.deepEqual(
      r.items.map((row) => [row.kind, row.target.id, row.actor]),
      [["product-update", "9.9.9-dg488", null]],
    );
    assertError(
      await w.get(owner, "/api/v1/me/since?limit=21"),
      400,
      "invalid-request",
    );
    assertError(
      await w.get(owner, "/api/v1/me/since?limit=0"),
      400,
      "invalid-request",
    );
    assertError(
      await w.get(owner, "/api/v1/me/needs?limit=5"),
      400,
      "invalid-request",
    );
    const held = await markOf(owner);
    // No CSRF token: refused, nothing moves.
    const { "X-CSRF-Token": _csrf, ...noCsrf } = w.headers(owner);
    const forged = await call(w.port, "/api/v1/me/home/seen", {
      method: "POST",
      headers: noCsrf,
    });
    assert.equal(forged.status, 403, forged.body);
    const keyed = await call(w.port, "/api/v1/me/home/seen", {
      method: "POST",
      headers: w.headers(owner, { "Idempotency-Key": randomUUID() }),
    });
    assertError(keyed, 400, "invalid-request");
    const bodied = await w.post(owner, "/api/v1/me/home/seen", {});
    assert.equal(bodied.status, 400, bodied.body);
    assert.deepEqual(await markOf(owner), held);
    // No session at all.
    const anonymous = await call(w.port, "/api/v1/me/needs");
    assert.equal(anonymous.status, 401);
  });

  await t.test(
    "How to build: one first visit per browser account",
    async () => {
      const newcomer = await w.employee("Guide newcomer");
      const other = await w.employee("Another guide newcomer");
      const path = "/api/v1/me/how-to-build/visit";
      const { "X-CSRF-Token": _csrf, ...noCsrf } = w.headers(newcomer);
      const forged = await call(w.port, path, {
        method: "POST",
        headers: noCsrf,
      });
      assert.equal(forged.status, 403, forged.body);
      const anonymous = await call(w.port, path, { method: "POST" });
      assert.equal(anonymous.status, 401, anonymous.body);
      const badBody = await w.post(newcomer, path, {
        subjectId: other.actor.id,
      });
      assert.equal(badBody.status, 400, badBody.body);

      const race = await Promise.all([
        w.post(newcomer, path),
        w.post(newcomer, path),
      ]);
      for (const result of race) {
        assert.equal(result.status, 200, result.body);
        assert.equal(result.headers["cache-control"], "no-store");
      }
      assert.deepEqual(race.map((result) => result.json.firstVisit).sort(), [
        false,
        true,
      ]);
      assert.equal((await w.post(other, path)).json.firstVisit, true);
      assert.equal((await w.post(newcomer, path)).json.firstVisit, false);
      assert.equal(await markOf(newcomer), null);
    },
  );

  // A reader of Brand: sees its publications, never its drafts.
  const watcher = await w.employee("Watcher");
  await w.grant(brand, watcher, "reader");
  const variant = (title, node) =>
    DIAGRAM.replace("title: Shop", `title: ${title}`)
      .replace("- id: b", `- id: ${node}`)
      .replace("a -> b", `a -> ${node}`);
  const reviewedText = (node) => variant("Reviewed", node);

  await t.test("since: a reader never sees a draft", async () => {
    assert.equal((await seen(watcher)).status, 204);
    // The Author creates and saves a draft in Brand and never publishes it.
    const draft = await diagram(author, "Draft");
    assert.ok(await w.save(author, draft.id, variant("Draft", "c")));
    const r = await since(watcher, "?limit=20");
    assert.deepEqual(r.items, [], JSON.stringify(r));
    assert.equal(r.total, 0);
    assert.ok(!JSON.stringify(r).includes(draft.id));
  });

  await t.test(
    "since: a watched document published by someone else",
    async () => {
      const watch = await call(
        w.port,
        `/api/v1/documents/${reviewed.id}/watch`,
        {
          method: "PUT",
          headers: w.headers(watcher, { "Content-Type": "application/json" }),
          body: JSON.stringify({ state: "watch" }),
        },
      );
      assert.equal(watch.status, 200, watch.body);
      // Two saves and one publication by the Author, approved by the Owner.
      assert.ok(await w.save(author, reviewed.id, reviewedText("c")));
      const published = await w.publish(reviewed.id, reviewedText("d"));
      assert.equal(published.status, 201, published.body);
      const r = await since(watcher, "?limit=20");
      // The reader counts the one publication, never the three revisions.
      assert.deepEqual(
        r.items
          .map((row) => [
            row.kind,
            row.target,
            row.actor?.displayName,
            row.count,
          ])
          .sort((a, b) => a[0].localeCompare(b[0])),
        [
          [
            "folder-changes",
            { type: "folder", id: brand.id, title: "Brand" },
            "Author",
            1,
          ],
          [
            "watched-publication",
            { type: "document", id: reviewed.id, title: "Reviewed" },
            "Author",
            1,
          ],
        ],
      );
    },
  );

  await t.test(
    "since: a watcher who lost read access sees nothing of it",
    async () => {
      // The Watcher loses Brand; the watch and the publication stay.
      await w.store.transaction(
        (tx) =>
          tx.query(
            "DELETE FROM public.folder_grants WHERE folder_id = $1 AND object_id = $2",
            [brand.id, watcher.actor.objectId],
          ),
        { policyMutation: true },
      );
      const lost = await since(watcher, "?limit=20");
      assert.deepEqual(lost.items, [], JSON.stringify(lost));
      assert.ok(!JSON.stringify(lost).includes(reviewed.id));
    },
  );

  await t.test("since: project updates the caller may read", async () => {
    // A release of the Owner's project, published as the Reviewed diagram;
    // the same entry for the Stranger, who may read neither.
    const publicationId = (await w.record(reviewed.id)).publicationId;
    assert.ok(publicationId);
    for (const who of [owner, stranger])
      await w.db.query(
        "INSERT INTO notification_entries (id, recipient_id, document_id, part_document_id, event, publication_id, actor_id) VALUES ($1, $2, $3, $4, 'project-release', $5, $6)",
        [
          randomUUID(),
          who.actor.id,
          projectDocument,
          reviewed.id,
          publicationId,
          author.actor.id,
        ],
      );
    const updates = async (who) =>
      (await since(who, "?limit=20")).items
        .filter((row) => row.kind === "project-update")
        .map((row) => [row.target, row.actor?.displayName, row.count]);
    assert.deepEqual(await updates(owner), [
      [
        { type: "project", id: projectDocument, title: "Shop project" },
        "Author",
        1,
      ],
    ]);
    assert.deepEqual(await updates(stranger), []);
  });

  // ── DG-502 ─────────────────────────────────────────────────────────────────

  await t.test(
    "since: a folder shared with the caller names its sharer and the grant time",
    async () => {
      const folders = createFolderServices({
        ...settings,
        directory: w.directory,
      });
      const sharer = await w.employee("Sharer"),
        receiver = await w.employee("Receiver");
      const selection = (who) => ({
        type: "user",
        tenantId,
        objectId: who.actor.objectId,
      });
      const ownedBy = (who, extra = []) => ({
        accessMode: "inherited",
        owners: [selection(who)],
        grants: [{ principal: selection(who), role: "folder-owner" }, ...extra],
      });
      const folderIn = async (who, name) => {
        const area = await folders.ensurePersonalArea({
          actor: who.actor,
          requestId: randomUUID(),
        });
        return folders.create({
          actor: who.actor,
          input: { parentId: area.value.id, name, ...ownedBy(who) },
          requestId: randomUUID(),
        });
      };
      const share = (folder, role) =>
        folders.setGrants({
          actor: sharer.actor,
          folderId: folder.value.id,
          input: ownedBy(sharer, [{ principal: selection(receiver), role }]),
          ifMatch: folder.etag,
          requestId: randomUUID(),
        });
      const stored = async (folderId) =>
        (
          await w.db.query(
            "SELECT created_at, granted_by FROM folder_grants WHERE folder_id = $1 AND object_id = $2",
            [folderId, receiver.actor.objectId],
          )
        ).rows[0];
      const shares = async (who) =>
        (await since(who, "?limit=20")).items.filter(
          (r) => r.kind === "folder-shared",
        );

      const plans = await folderIn(sharer, "Shared plans");
      const older = await folderIn(sharer, "Older share");
      const binned = await folderIn(sharer, "Binned share");
      assert.equal((await seen(receiver)).status, 204);
      const before = await dbNow();
      const given = await share(plans, "reader");
      const after = await dbNow();
      const grant = await stored(plans.value.id);
      assert.equal(grant.granted_by, sharer.actor.id);
      assert.ok(grant.created_at >= before && grant.created_at <= after);
      const row = {
        kind: "folder-shared",
        actor: { id: sharer.actor.id, displayName: "Sharer" },
        target: {
          type: "folder",
          id: plans.value.id,
          title: "Shared plans",
        },
        count: 1,
        at: grant.created_at.toISOString(),
      };
      assert.deepEqual(await shares(receiver), [row]);
      // The MCP read (apiKey: true) answers the same row.
      const mcp = await createHomeSince(settings).since({
        actor: receiver.actor,
        limit: 20,
        apiKey: true,
      });
      assert.deepEqual(
        JSON.parse(JSON.stringify(mcp.items)).filter(
          (r) => r.kind === "folder-shared",
        ),
        [row],
      );

      // A role change keeps the grant's time and sharer: still one row, at
      // the first share's time.
      const raised = await folders.setGrants({
        actor: sharer.actor,
        folderId: plans.value.id,
        input: ownedBy(sharer, [
          { principal: selection(receiver), role: "contributor" },
        ]),
        ifMatch: given.etag,
        requestId: randomUUID(),
      });
      assert.ok(raised.etag);
      const kept = await stored(plans.value.id);
      assert.deepEqual(kept, grant);
      assert.deepEqual(await shares(receiver), [row]);

      // A grant from before migration 122 has no time: never a row.
      await share(older, "reader");
      await w.db.query(
        "UPDATE folder_grants SET created_at = NULL WHERE folder_id = $1",
        [older.value.id],
      );
      // A grant with no recorded sharer (the fixture's direct grant) and the
      // caller's own grants on a folder they create make no row either.
      await w.grant(brand, receiver, "reader");
      const own = await folderIn(receiver, "Mine");
      // The receiver's own grant is recorded as theirs, with a time.
      const ownGrant = await stored(own.value.id);
      assert.equal(ownGrant.granted_by, receiver.actor.id);
      assert.ok(ownGrant.created_at instanceof Date);
      // The sharer's own folder-owner grants are the sharer's own doing.
      assert.deepEqual(await shares(sharer), []);
      assert.deepEqual(
        (await shares(receiver)).map((r) => r.target.id),
        [plans.value.id],
      );

      // A share of a folder that then goes to the trash names nothing.
      const shared = await share(binned, "reader");
      assert.deepEqual(
        (await shares(receiver)).map((r) => r.target.id).sort(),
        [plans.value.id, binned.value.id].sort(),
      );
      await folders.deleteFolder({
        actor: sharer.actor,
        folderId: binned.value.id,
        ifMatch: shared.etag,
        requestId: randomUUID(),
      });
      const after2 = await since(receiver, "?limit=20");
      assert.deepEqual(
        after2.items
          .filter((r) => r.kind === "folder-shared")
          .map((r) => r.target.id),
        [plans.value.id],
      );
      assert.ok(!JSON.stringify(after2).includes(binned.value.id));
      assert.ok(!JSON.stringify(after2).includes(older.value.id));
    },
  );

  await t.test(
    "since: a project moved to Released says so, and a product update carries its note title",
    async () => {
      const stager = await w.employee("Stager", [w.adminGroup]);
      const area = await createFolderServices(settings).ensurePublicArea({
        actor: stager.actor,
        requestId: randomUUID(),
      });
      const created = await w.post(stager, "/api/v1/projects", {
        parentFolderId: area.children["public-projects"].id,
        name: "Ledger",
        slug: "ledger-dg502",
        type: "software",
      });
      assert.equal(created.status, 201, created.body);
      const id = created.json.document.id;
      const { version } = (
        await w.db.query("SELECT version FROM documents WHERE id = $1", [id])
      ).rows[0];
      const moved = await call(w.port, `/api/v1/projects/${id}/stage`, {
        method: "PUT",
        headers: w.headers(stager, {
          "Content-Type": "application/json",
          "If-Match": aggregateEtag({
            tenantId,
            kind: "document",
            id,
            version,
          }),
        }),
        body: JSON.stringify({ stage: "released" }),
      });
      assert.equal(moved.status, 200, moved.body);
      const publicationId = moved.json.publicationId;
      assert.ok(publicationId, moved.body);
      // The Owner follows through an entry of that move (the members'
      // delivery is the projects suite's); a second entry names a
      // publication of another document, which is refused: no row.
      for (const pub of [
        publicationId,
        (await w.record(reviewed.id)).publicationId,
      ])
        await w.db.query(
          "INSERT INTO notification_entries (id, recipient_id, document_id, event, publication_id, actor_id) VALUES ($1, $2, $3, 'project-stage', $4, $5)",
          [randomUUID(), owner.actor.id, id, pub, stager.actor.id],
        );
      const rows = (await since(owner, "?limit=20")).items.filter(
        (r) => r.kind === "project-update" && r.target.id === id,
      );
      assert.deepEqual(
        rows.map((r) => [r.target.title, r.actor?.displayName, r.stage]),
        [["Ledger", "Stager", "released"]],
      );

      // A product update carries the title of its release note, cut to 120
      // characters, and none when the notes cannot be read.
      await w.db.query(
        "INSERT INTO release_announcements (version) VALUES ('9.9.9-dg502')",
      );
      const long = `Folder shares on Home ${"x".repeat(200)}`;
      const noted = await createHomeSince({
        ...settings,
        // 9.9.9-dg488 (announced above) has no note: no headline.
        releases: async () => [
          { version: "9.9.9-dg502", title: `  ${long}\n` },
        ],
      }).since({ actor: owner.actor, limit: 20 });
      const products = noted.items.filter((r) => r.kind === "product-update");
      assert.deepEqual(
        products.map((r) => [r.target.id, r.headline ?? null]),
        [
          ["9.9.9-dg502", long.slice(0, 120)],
          ["9.9.9-dg488", null],
        ],
      );
      const broken = await createHomeSince({
        ...settings,
        releases: async () => {
          throw new Error("notes unreadable");
        },
      }).since({ actor: owner.actor, limit: 20 });
      const plain = broken.items.find((r) => r.kind === "product-update");
      assert.equal(plain.target.id, "9.9.9-dg502");
      assert.equal("headline" in plain, false);
    },
  );
});
