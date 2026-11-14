import test from "node:test";
import assert from "node:assert/strict";
import {
  NAME,
  assertError,
  templateWorld,
} from "./template-versions-fixture.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";

/**
 * DG-228 D3 (item step 5 and its amendment): a template publication tells the owners of the
 * stories that name it, on PostgreSQL through the real managed server.
 *
 * - A minor version: one `template-published` entry per following or pinning story.
 * - A major version: a following story gets one `template-migration` entry whose `migration`
 *   summarizes the diagnostics recorded for its head under the new version; the per-slide list,
 *   grouped under the story's slides, is `GET /api/v1/stories/{id}/template-migrations/{pub}`.
 *   A pinned story gets `template-published` ("newer template available").
 * - A story owner who may not read the template publication sees no entry, and the detail
 *   is the same 404 as for an unknown story.
 */
test("template inbox: published and migration entries, grouped per-slide diagnostics", async (t) => {
  const w = await templateWorld(t);
  const { author, stranger, brand, hidden } = w;

  const template = await w.createTemplate(
    author,
    "House brand",
    w.manifest("1.0.0"),
  );
  const first = await w.publish(template.id);
  assert.equal(first.status, 201, first.body);

  const follows = await w.presentation(
    author,
    brand.id,
    "Follows",
    w.deck("Follows", { slides: ["s-a", "s-b"] }),
  );
  const pinned = await w.presentation(
    author,
    brand.id,
    "Pinned",
    w.deck("Pinned", { pin: "1.0.0" }),
  );
  const unseen = await w.presentation(
    stranger,
    hidden.id,
    "Unseen",
    w.deck("Unseen"),
    { stored: true },
  );

  const templateEntries = async (who) =>
    (await w.inbox(who)).filter((entry) =>
      ["template-published", "template-migration"].includes(entry.event),
    );
  const byStory = (entries) =>
    Object.fromEntries(
      entries.map((entry) => [entry.document.documentId, entry]),
    );

  // A first publication tells nobody.
  assert.deepEqual(await templateEntries(author), []);

  // DG-339: the approval's transaction announces each recipient's inbox
  // once (`inbox.changed`, one generated request ID per transaction): the
  // people it wrote entries for, by request ID.
  const outboxHead = async () =>
    (
      await w.db.query(
        "SELECT coalesce(max(sequence),0)::text AS s FROM event_outbox",
      )
    ).rows[0].s;
  const inboxNotices = async (from) => {
    const { rows } = await w.db.query(
      "SELECT resource_id, request_id FROM event_outbox WHERE type='inbox.changed' AND sequence>$1 ORDER BY sequence",
      [from],
    );
    const groups = new Map();
    for (const r of rows) {
      assert.match(r.request_id, /^inbox-[0-9a-f-]{36}$/);
      groups.set(r.request_id, [
        ...(groups.get(r.request_id) ?? []),
        r.resource_id,
      ]);
    }
    return [...groups.values()].map((ids) => ids.sort());
  };
  const mark = await outboxHead();
  // Minor: one template-published entry per story that follows or pins.
  const minor = await w.publish(template.id, w.manifest("1.1.0"));
  assert.equal(minor.status, 201, minor.body);
  // The author (two stories) once, the Stranger (one, unreadable) once.
  assert.ok(
    (await inboxNotices(mark)).some(
      (ids) =>
        JSON.stringify(ids) ===
        JSON.stringify([author.actor.id, stranger.actor.id].sort()),
    ),
    "the template entries announce each recipient once",
  );
  let entries = byStory(await templateEntries(author));
  assert.deepEqual(Object.keys(entries).sort(), [follows.id, pinned.id].sort());
  for (const [id, title] of [
    [follows.id, "Follows"],
    [pinned.id, "Pinned"],
  ]) {
    const entry = entries[id];
    assert.equal(entry.event, "template-published");
    assert.equal(entry.read, false);
    assert.deepEqual(entry.document, { documentId: id, title });
    assert.deepEqual(entry.template, {
      kind: "story-template",
      documentId: template.id,
      title: "House brand",
      name: NAME,
      version: "1.1.0",
      step: "minor",
      publicationId: minor.json.id,
      publicationNumber: 2,
    });
    assert.equal("migration" in entry, false);
    validateManagedModel("InboxEntry", entry);
  }
  // The Stranger owns a following story but may not read the template: no entry.
  assert.deepEqual(await templateEntries(stranger), []);
  const written = async () =>
    (
      await w.db.query(
        "SELECT count(*)::int AS n FROM notification_entries WHERE event IN ('template-published','template-migration')",
      )
    ).rows[0].n;
  // Written for every story that names the template; readability is checked at read.
  assert.equal(await written(), 3);

  // Major, removing the layout every slide uses.
  const major = await w.publish(
    template.id,
    w.manifest("2.0.0", w.withoutSection),
  );
  assert.equal(major.status, 201, major.body);
  entries = byStory(
    (await templateEntries(author)).filter(
      (entry) => entry.template.publicationId === major.json.id,
    ),
  );
  assert.deepEqual(Object.keys(entries).sort(), [follows.id, pinned.id].sort());
  const migration = entries[follows.id];
  assert.equal(migration.event, "template-migration");
  assert.equal(migration.template.version, "2.0.0");
  assert.equal(migration.template.step, "major");
  assert.equal(migration.template.publicationNumber, 3);
  assert.equal(migration.migration.valid, false);
  assert.ok(migration.migration.diagnosticTotal >= 2, migration);
  validateManagedModel("InboxEntry", migration);
  const newer = entries[pinned.id];
  assert.equal(newer.event, "template-published");
  assert.equal(newer.template.step, "major");
  assert.equal("migration" in newer, false);
  assert.deepEqual(await templateEntries(stranger), []);

  // The recorded diagnostics: one row per following story (none for the pinned one).
  const rows = (
    await w.db.query(
      "SELECT document_id,revision_id,valid,diagnostic_total FROM template_migration_diagnostics WHERE publication_id=$1 ORDER BY document_id",
      [major.json.id],
    )
  ).rows;
  assert.deepEqual(
    rows.map((row) => row.document_id).sort(),
    [follows.id, unseen.id].sort(),
  );
  const followsRecord = await w.record(follows.id);
  assert.equal(
    rows.find((row) => row.document_id === follows.id).revision_id,
    followsRecord.headRevisionId,
  );

  // The per-slide list, grouped under the story's slides in slide order.
  const detailPath = (story) =>
    `/api/v1/stories/${story}/template-migrations/${major.json.id}`;
  const detail = await w.get(author, detailPath(follows.id));
  assert.equal(detail.status, 200, detail.body);
  validateManagedModel("TemplateMigrationDetail", detail.json);
  assert.equal(detail.json.documentId, follows.id);
  assert.equal(detail.json.revisionId, followsRecord.headRevisionId);
  assert.equal(detail.json.publicationId, major.json.id);
  assert.equal(detail.json.template, NAME);
  assert.equal(detail.json.version, "2.0.0");
  assert.equal(detail.json.previousVersion, "1.1.0");
  assert.equal(detail.json.valid, false);
  assert.equal(
    detail.json.diagnosticTotal,
    migration.migration.diagnosticTotal,
  );
  assert.equal(detail.json.slides.length, migration.migration.slides);
  assert.deepEqual(
    detail.json.slides
      .map((group) => group.slide)
      .filter((slide) => slide !== null),
    ["s-a", "s-b"],
  );
  for (const group of detail.json.slides.filter((g) => g.slide !== null))
    assert.ok(
      group.diagnostics.some((d) => d.severity === "error"),
      JSON.stringify(group),
    );
  // A slide's diagnostics carry ranges inside that slide's text.
  const text = (
    await w.db.query(
      "SELECT convert_from(source_bytes,'UTF8') AS text FROM revisions WHERE id=$1",
      [followsRecord.headRevisionId],
    )
  ).rows[0].text;
  const slideB = text.indexOf("{#s-b");
  const groupB = detail.json.slides.find((group) => group.slide === "s-b");
  for (const d of groupB.diagnostics)
    if (d.range) assert.ok(d.range[0] >= text.lastIndexOf("\n---", slideB));

  // The story's panel points at the recorded migration.
  const panel = await w.get(author, `/api/v1/stories/${follows.id}/template`);
  assert.equal(panel.status, 200, panel.body);
  assert.deepEqual(panel.json.migration, {
    publicationId: major.json.id,
    valid: false,
    diagnosticTotal: detail.json.diagnosticTotal,
  });

  // Refusals: the same 404 for a story the caller may not read, a story without a recorded
  // migration for that publication, and a template the caller may not read.
  assertError(await w.get(stranger, detailPath(follows.id)), 404, "not-found");
  assertError(await w.get(author, detailPath(pinned.id)), 404, "not-found");
  assertError(await w.get(stranger, detailPath(unseen.id)), 404, "not-found");
  assertError(
    await w.get(
      author,
      `/api/v1/stories/${follows.id}/template-migrations/${minor.json.id}`,
    ),
    404,
    "not-found",
  );
  assertError(
    await w.get(
      author,
      `/api/v1/stories/${follows.id}/template-migrations/not-a-uuid`,
    ),
    400,
    "invalid-request",
  );

  // Reading an entry marks it read; nothing is written twice.
  const before = await written();
  // markInboxEntryRead takes no request body.
  const read = await w.post(author, `/api/v1/me/inbox/${migration.id}/read`);
  assert.ok([200, 204].includes(read.status), read.body);
  assert.equal(await written(), before);
  assert.equal(
    byStory(
      (await templateEntries(author)).filter(
        (entry) => entry.template.publicationId === major.json.id,
      ),
    )[follows.id].read,
    true,
  );
});

// DG-228 D3: a migration row belongs to the revision it was recorded for. A folder reader (who
// sees publications only) may read the story's published head, but not the older unpublished
// draft the row was recorded for: its detail is 404 and the panel shows no migration.
test("template migration: a publication-only reader sees no migration recorded for an unpublished draft", async (t) => {
  const w = await templateWorld(t);
  const { author, brand } = w;
  const reader = await w.employee("Reader");
  await w.grant(brand, reader, "reader");

  const template = await w.createTemplate(
    author,
    "House brand",
    w.manifest("1.0.0"),
  );
  assert.equal((await w.publish(template.id)).status, 201);
  const story = await w.presentation(
    author,
    brand.id,
    "Follows",
    w.deck("Follows", { slides: ["s-a", "s-b"] }),
  );
  const published = await w.publish(story.id);
  assert.equal(published.status, 201, published.body);
  // An unpublished draft is the head when the major is published: the row is recorded for it.
  await w.save(author, story.id, w.deck("Follows draft", { slides: ["s-a"] }));
  const draft = (await w.record(story.id)).headRevisionId;
  const major = await w.publish(
    template.id,
    w.manifest("2.0.0", w.withoutSection),
  );
  assert.equal(major.status, 201, major.body);
  const {
    rows: [row],
  } = await w.db.query(
    "SELECT revision_id FROM template_migration_diagnostics WHERE document_id=$1 AND publication_id=$2",
    [story.id, major.json.id],
  );
  assert.equal(row.revision_id, draft);
  // The author then publishes a later revision (pinned to the version it compiles under).
  const later = await w.publish(
    story.id,
    w.deck("Follows", { pin: "1.0.0", slides: ["s-a", "s-b"] }),
  );
  assert.equal(later.status, 201, later.body);
  assert.notEqual((await w.record(story.id)).headRevisionId, draft);

  const detailPath = `/api/v1/stories/${story.id}/template-migrations/${major.json.id}`;
  const panelPath = `/api/v1/stories/${story.id}/template`;
  // The author reads the draft: detail and panel show the migration.
  const own = await w.get(author, detailPath);
  assert.equal(own.status, 200, own.body);
  assert.equal(own.json.revisionId, draft);
  const ownPanel = await w.get(author, panelPath);
  assert.equal(ownPanel.status, 200, ownPanel.body);
  assert.equal(ownPanel.json.migration?.publicationId, major.json.id);
  // The reader reads the published story and the template, but not the draft.
  const readerPanel = await w.get(reader, panelPath);
  assert.equal(readerPanel.status, 200, readerPanel.body);
  assert.equal(readerPanel.json.migration, null);
  assertError(await w.get(reader, detailPath), 404, "not-found");
});
