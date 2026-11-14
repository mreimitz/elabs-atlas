import test from "node:test";
import assert from "node:assert/strict";
import {
  NAME,
  assertError,
  templateWorld,
} from "./template-versions-fixture.mjs";

/**
 * DG-228 D3 (item step 3): pin and follow, and the template version an approval records, on
 * PostgreSQL through the real managed server.
 *
 * - Approving a story records the template publication it resolved for the approver
 *   (story_publication_templates, schema 79): the highest readable version for a story that
 *   follows, the pinned one for a story that pins.
 * - `GET /api/v1/stories/{id}/manifest` names that template (`StoryManifest.template`): the live
 *   view follows a minor republish, the as-approved view (`view=publication-approved`) keeps the
 *   recorded version.
 * - `GET /api/v1/stories/{id}/template` (the story's template panel) and
 *   `GET /api/v1/template-publications/{id}/contract`, with their refusals.
 */
test("template versions: approval record, follow and pin, panel and publication contract", async (t) => {
  const w = await templateWorld(t);
  const { author, owner, stranger, brand } = w;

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
    w.deck("Follows"),
  );
  const pinned = await w.presentation(
    author,
    brand.id,
    "Pinned",
    w.deck("Pinned", { pin: "1.0.0" }),
  );
  for (const story of [follows, pinned]) {
    const approved = await w.approve(owner, await w.propose(author, story.id));
    assert.equal(approved.status, 201, approved.body);
  }

  // The approval records the template publication it resolved, once per story publication.
  const recorded = (
    await w.db.query(
      "SELECT d.title,s.template_name,s.template_version,s.template_publication_id,s.template_document_id,s.pinned FROM story_publication_templates s JOIN documents d ON d.id=s.document_id ORDER BY d.title",
    )
  ).rows;
  assert.deepEqual(recorded, [
    {
      title: "Follows",
      template_name: NAME,
      template_version: "1.0.0",
      template_publication_id: first.json.id,
      template_document_id: template.id,
      pinned: false,
    },
    {
      title: "Pinned",
      template_name: NAME,
      template_version: "1.0.0",
      template_publication_id: first.json.id,
      template_document_id: template.id,
      pinned: true,
    },
  ]);
  // Sealed: a later write to a recorded row is refused by the database.
  await assert.rejects(
    w.db.query(
      "UPDATE story_publication_templates SET template_version='9.9.9' WHERE pinned",
    ),
  );

  const manifest = async (who, id, view) => {
    const response = await w.get(
      who,
      `/api/v1/stories/${id}/manifest?view=${view}`,
    );
    assert.equal(response.status, 200, response.body);
    return response.json;
  };
  const one = {
    name: NAME,
    version: "1.0.0",
    publicationId: first.json.id,
  };
  assert.deepEqual(
    (await manifest(author, follows.id, "publication-live")).template,
    {
      ...one,
      pinned: false,
    },
  );

  // A minor republish: the live page follows it, the as-approved view keeps 1.0.0.
  const second = await w.publish(template.id, w.manifest("1.1.0"));
  assert.equal(second.status, 201, second.body);
  const two = {
    name: NAME,
    version: "1.1.0",
    publicationId: second.json.id,
  };
  assert.deepEqual(
    (await manifest(author, follows.id, "publication-live")).template,
    {
      ...two,
      pinned: false,
    },
  );
  assert.deepEqual(
    (await manifest(author, follows.id, "publication-approved")).template,
    { ...one, pinned: false },
  );
  assert.deepEqual(
    (await manifest(owner, follows.id, "publication-approved")).template,
    { ...one, pinned: false },
  );
  // A pinned story stays on its version in every view.
  for (const view of ["publication-live", "publication-approved"])
    assert.deepEqual((await manifest(author, pinned.id, view)).template, {
      ...one,
      pinned: true,
    });
  // The minor publication did not touch the recorded rows.
  assert.equal(
    (
      await w.db.query(
        "SELECT count(*)::int AS n FROM story_publication_templates WHERE template_version='1.0.0'",
      )
    ).rows[0].n,
    2,
  );

  // The template panel.
  const panel = async (who, id) => w.get(who, `/api/v1/stories/${id}/template`);
  const followed = await panel(author, follows.id);
  assert.equal(followed.status, 200, followed.body);
  assert.equal(followed.json.mode, "latest");
  assert.equal(followed.json.template, NAME);
  assert.deepEqual(followed.json.templateDocument, {
    documentId: template.id,
    title: "House brand",
  });
  assert.equal(followed.json.resolved.version, "1.1.0");
  assert.equal(followed.json.latest.publicationId, second.json.id);
  assert.equal(followed.json.step, null);
  assert.deepEqual(followed.json.changes, []);
  assert.equal(followed.json.migration, null);
  const held = await panel(author, pinned.id);
  assert.equal(held.status, 200, held.body);
  assert.equal(held.json.mode, "pinned");
  assert.equal(held.json.resolved.version, "1.0.0");
  assert.equal(held.json.resolved.publicationId, first.json.id);
  assert.equal(held.json.latest.version, "1.1.0");
  assert.equal(held.json.step, "minor");
  assert.deepEqual(
    held.json.changes.map(({ version, step, publicationId }) => ({
      version,
      step,
      publicationId,
    })),
    [{ version: "1.1.0", step: "minor", publicationId: second.json.id }],
  );
  assert.equal(held.headers["cache-control"], "no-store");
  // A story the caller may not read, and a document that is no story: the same 404.
  assertError(await panel(stranger, follows.id), 404, "not-found");
  assertError(await panel(author, template.id), 404, "not-found");

  // The compiler contract of exactly one publication.
  const contract = await w.get(
    author,
    `/api/v1/template-publications/${first.json.id}/contract`,
  );
  assert.equal(contract.status, 200, contract.body);
  assert.equal(contract.json.template, NAME);
  assert.equal(contract.json.version, "1.0.0");
  assert.equal(contract.json.publicationId, first.json.id);
  assert.deepEqual(contract.json.contract.template, {
    name: NAME,
    version: "1.0.0",
  });
  assertError(
    await w.get(
      stranger,
      `/api/v1/template-publications/${first.json.id}/contract`,
    ),
    404,
    "not-found",
  );
  // A story publication is no template publication.
  const story = await w.record(follows.id);
  assertError(
    await w.get(
      author,
      `/api/v1/template-publications/${story.publicationId}/contract`,
    ),
    404,
    "not-found",
  );
  assertError(
    await w.get(author, "/api/v1/template-publications/not-a-uuid/contract"),
    400,
    "invalid-request",
  );
});
