import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  NAME,
  assertError,
  templateWorld,
} from "./template-versions-fixture.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";
import { mcpFacade } from "./mcp-facade-fixture.mjs";

/**
 * DG-228 D3 (item step 6): the review of a brand template proposal, on PostgreSQL through the
 * real managed server.
 *
 * - `GET /api/v1/proposals/{id}/story-contract`: the compiler contract of the proposed manifest.
 * - `GET /api/v1/proposals/{id}/template-review`: chosen (or default) stories compiled under the
 *   current version (the one the proposal was submitted against) and the proposed one.
 * - `POST /api/v1/proposals/{id}/template-review-stories`: the author's choice, set once, with
 *   every refusal, and audited.
 */
test("template proposal review: contract, both versions per story, review story choice", async (t) => {
  const w = await templateWorld(t);
  const { author, owner, stranger, brand, hidden } = w;

  const template = await w.createTemplate(
    author,
    "House brand",
    w.manifest("1.0.0"),
  );
  assert.equal((await w.publish(template.id)).status, 201);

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
  const choose = (who, proposalId, body) =>
    w.post(
      who,
      `/api/v1/proposals/${proposalId}/template-review-stories`,
      body,
    );

  // A decided proposal: approved as 1.0.1, its choice is refused.
  await w.save(author, template.id, w.manifest("1.0.1"));
  const decided = await w.propose(author, template.id);
  const patch = await w.approve(owner, decided);
  assert.equal(patch.status, 201, patch.body);
  assertError(
    await choose(author, decided.id, { documentIds: [follows.id] }),
    409,
    "conflict",
  );

  // The open proposal: a major version without the section layout.
  await w.save(author, template.id, w.manifest("2.0.0", w.withoutSection));
  const proposal = await w.propose(author, template.id);
  assert.equal(proposal.expectedPublicationId, patch.json.id);

  // Its compiler contract.
  const contract = await w.get(
    author,
    `/api/v1/proposals/${proposal.id}/story-contract`,
  );
  assert.equal(contract.status, 200, contract.body);
  validateManagedModel("ProposalStoryContract", contract.json);
  assert.equal(contract.json.template, NAME);
  assert.equal(contract.json.version, "2.0.0");
  assert.equal(contract.json.proposalId, proposal.id);
  assert.equal(contract.json.documentId, template.id);
  assert.equal(contract.json.revisionId, proposal.submittedRevisionId);
  assert.equal(
    contract.json.contract.layouts.some((layout) => layout.id === "section"),
    false,
  );
  assertError(
    await w.get(stranger, `/api/v1/proposals/${proposal.id}/story-contract`),
    404,
    "not-found",
  );

  const review = async (who) => {
    const response = await w.get(
      who,
      `/api/v1/proposals/${proposal.id}/template-review`,
    );
    assert.equal(response.status, 200, response.body);
    validateManagedModel("TemplateProposalReview", response.json);
    return response.json;
  };
  // Before a choice: the stories that follow, each under both versions.
  const defaults = await review(author);
  assert.equal(defaults.proposalId, proposal.id);
  assert.equal(defaults.template, NAME);
  assert.equal(defaults.currentVersion, "1.0.1");
  assert.equal(defaults.proposedVersion, "2.0.0");
  assert.equal(defaults.step, "major");
  assert.equal(defaults.chosen, false);
  assert.deepEqual(
    defaults.stories.map((story) => story.documentId),
    [follows.id],
  );
  const [story] = defaults.stories;
  assert.equal(story.title, "Follows");
  assert.equal(story.pinned, false);
  assert.equal(story.revisionId, (await w.record(follows.id)).headRevisionId);
  assert.equal(story.current.valid, true);
  assert.equal(story.current.diagnosticTotal, 0);
  assert.equal(story.proposed.valid, false);
  assert.deepEqual(
    story.proposed.slides
      .map((group) => group.slide)
      .filter((slide) => slide !== null),
    ["s-a", "s-b"],
  );
  assertError(
    await w.get(stranger, `/api/v1/proposals/${proposal.id}/template-review`),
    404,
    "not-found",
  );

  // Refusals of the choice; none writes anything.
  const audits = async () =>
    (
      await w.db.query(
        "SELECT count(*)::int AS n FROM audit WHERE action='proposal.template-review-stories'",
      )
    ).rows[0].n;
  const chosenRows = async () =>
    (
      await w.db.query(
        "SELECT count(*)::int AS n FROM template_review_stories WHERE proposal_id=$1",
        [proposal.id],
      )
    ).rows[0].n;
  for (const body of [
    {},
    { documentIds: [] },
    { documentIds: [follows.id, follows.id] },
    { documentIds: Array.from({ length: 6 }, () => randomUUID()) },
    { documentIds: ["not-a-uuid"] },
    { documentIds: [follows.id], extra: true },
  ])
    assertError(
      await choose(author, proposal.id, body),
      400,
      "invalid-request",
    );
  // A proposal the caller may not read, and an unknown one: the same 404.
  assertError(
    await choose(stranger, proposal.id, { documentIds: [follows.id] }),
    404,
    "not-found",
  );
  assertError(
    await choose(author, randomUUID(), { documentIds: [follows.id] }),
    404,
    "not-found",
  );
  // A reader of the proposal who is not its author.
  assertError(
    await choose(owner, proposal.id, { documentIds: [follows.id] }),
    403,
    "forbidden",
  );
  // DG-227: the same choice over MCP (story, verb review-stories) keeps the route's check: the
  // reader who is not the author is refused as forbidden and nothing is written, while the
  // author reads the proposal's review over MCP as the route answers it.
  const mcp = mcpFacade(w, {
    store: w.store,
    tenantId,
    clock: Date.now,
    administratorEvidence: w.administratorEvidence,
  });
  const refusedOverMcp = await mcp.story(owner, {
    verb: "review-stories",
    proposalId: proposal.id,
    documentIds: [follows.id],
  });
  assert.equal(refusedOverMcp.ok, false, JSON.stringify(refusedOverMcp.value));
  assert.equal(refusedOverMcp.value.code, "forbidden");
  const readOverMcp = await mcp.story(author, {
    verb: "template-review",
    proposalId: proposal.id,
  });
  assert.equal(readOverMcp.ok, true, JSON.stringify(readOverMcp.value));
  assert.equal(readOverMcp.value.verb, "template-review");
  assert.equal(readOverMcp.value.proposalId, proposal.id);
  // A story the author may not read, a document that is no story, an unknown id.
  for (const id of [unseen.id, template.id, randomUUID()])
    assertError(
      await choose(author, proposal.id, { documentIds: [follows.id, id] }),
      422,
      "validation-failed",
    );
  // A story that names another template. No template other-brand is published, so the story
  // create refuses the text; it is stored directly, as a story left behind by a template that
  // is gone.
  const other = await w.presentation(
    author,
    brand.id,
    "Other brand",
    w.deck("Other brand").replace(`template: ${NAME}`, "template: other-brand"),
    { stored: true },
  );
  assertError(
    await choose(author, proposal.id, { documentIds: [other.id] }),
    422,
    "validation-failed",
  );
  assert.equal(await audits(), 0);
  assert.equal(await chosenRows(), 0);

  // The choice, in the author's order, audited once.
  const chosen = await choose(author, proposal.id, {
    documentIds: [pinned.id, follows.id],
  });
  assert.equal(chosen.status, 201, chosen.body);
  assert.deepEqual(chosen.json, {
    proposalId: proposal.id,
    documentIds: [pinned.id, follows.id],
  });
  assert.equal(await audits(), 1);
  const audit = (
    await w.db.query(
      "SELECT actor_id,resource_id FROM audit WHERE action='proposal.template-review-stories'",
    )
  ).rows[0];
  assert.equal(audit.actor_id, author.actor.id);
  assert.equal(audit.resource_id, proposal.id);
  // Set once.
  assertError(
    await choose(author, proposal.id, { documentIds: [follows.id] }),
    409,
    "conflict",
  );
  assert.equal(await audits(), 1);

  // The review now shows the chosen stories, in order, to the author and to the reviewer.
  for (const who of [author, owner]) {
    const after = await review(who);
    assert.equal(after.chosen, true);
    assert.deepEqual(
      after.stories.map((s) => [s.documentId, s.pinned]),
      [
        [pinned.id, true],
        [follows.id, false],
      ],
    );
    assert.equal(after.stories[0].current.valid, true);
    assert.equal(after.stories[0].proposed.valid, false);
  }
});

// DG-228 D3: the review compiles each chosen story only for someone who may read it. The author
// chooses a story in their own folder, which the reviewer cannot read: the author's review keeps
// it, the reviewer's leaves it out.
test("template proposal review: a chosen story the reviewer cannot read is left out of the reviewer's review only", async (t) => {
  const w = await templateWorld(t);
  const { author, owner, brand } = w;
  const mine = await w.restricted("Author's own", author, []);

  const template = await w.createTemplate(
    author,
    "House brand",
    w.manifest("1.0.0"),
  );
  assert.equal((await w.publish(template.id)).status, 201);
  const follows = await w.presentation(
    author,
    brand.id,
    "Follows",
    w.deck("Follows"),
  );
  const own = await w.presentation(author, mine.id, "Own", w.deck("Own"));
  await w.save(author, template.id, w.manifest("2.0.0", w.withoutSection));
  const proposal = await w.propose(author, template.id);

  const chosen = await w.post(
    author,
    `/api/v1/proposals/${proposal.id}/template-review-stories`,
    { documentIds: [own.id, follows.id] },
  );
  assert.equal(chosen.status, 201, chosen.body);
  const review = async (who) => {
    const response = await w.get(
      who,
      `/api/v1/proposals/${proposal.id}/template-review`,
    );
    assert.equal(response.status, 200, response.body);
    validateManagedModel("TemplateProposalReview", response.json);
    return response.json;
  };
  const authors = await review(author);
  assert.equal(authors.chosen, true);
  assert.deepEqual(
    authors.stories.map((s) => s.documentId),
    [own.id, follows.id],
  );
  // The reviewer may not read the author's own folder.
  assertError(
    await w.get(owner, `/api/v1/documents/${own.id}`),
    404,
    "not-found",
  );
  const reviewers = await review(owner);
  assert.equal(reviewers.chosen, true);
  assert.deepEqual(
    reviewers.stories.map((s) => s.documentId),
    [follows.id],
  );
});
