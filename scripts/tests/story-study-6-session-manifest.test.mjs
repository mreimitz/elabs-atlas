import assert from "node:assert/strict";
import test from "node:test";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

// RS-26 study 6 (spike, not product code): what a reader's story session may
// show when the reader lacks, or loses, read access to the story or to one
// scene's source. The prototype manifest below is alternative (a): resolved
// once at session start, each scene fetch re-authorized at the resource
// boundary through the shipped evaluatePolicy (policy.mjs). The policy facts
// are the shared unit fixture (managed-policy-fixtures.mjs) plus one story and
// two scene sources. The evidence and the decision are in
// planning/Research/RS-26-story-platform-investigations/notes/2026-11-06-study-6-session-manifest.md.

/** The shared fixture with a story in `team`, one scene source in `team` and one in `sibling`. */
function storyFacts() {
  const f = fixture();
  const { facts } = f;
  const doc = (id, folderId, kind, publicationId) => ({
    ...structuredClone(facts.documents.shared),
    id,
    folderId,
    kind,
    headRevisionId: `${id}-r1`,
    publicationId,
  });
  const rev = (id, documentId) => ({
    ...structuredClone(facts.revisions.r7),
    id,
    documentId,
    dependencies: [],
    assetIds: [],
    reviewBasePublicationId: null,
  });
  const pub = (id, documentId, revisionId) => ({
    ...structuredClone(facts.publications.p7),
    id,
    documentId,
    revisionDocumentId: documentId,
    revisionId,
    proposalId: `${id}-q`,
  });
  for (const [id, folderId, kind] of [
    ["story", "team", "presentation"],
    ["scene-team", "team", "diagram"],
    ["scene-sibling", "sibling", "diagram"],
  ]) {
    facts.documents[id] = doc(id, folderId, kind, `${id}-p1`);
    facts.revisions[`${id}-r1`] = rev(`${id}-r1`, id);
    facts.publications[`${id}-p1`] = pub(`${id}-p1`, id, `${id}-r1`);
    facts.proposals[`${id}-p1-q`] = {
      ...structuredClone(facts.proposals.q7),
      id: `${id}-p1-q`,
      targetDocumentId: id,
      submittedDocumentId: id,
      submittedRevisionId: `${id}-r1`,
    };
  }
  return f;
}

/** The story's compiled scenes: two asset scenes, one text scene, author notes on each. */
const STORY = {
  publicationId: "story-p1",
  scenes: [
    {
      id: "s-why",
      source: { documentId: "scene-team", publicationId: "scene-team-p1" },
      fallback: "The governance overview.",
      notes: "Start with the outcome.",
    },
    {
      id: "s-how",
      source: {
        documentId: "scene-sibling",
        publicationId: "scene-sibling-p1",
      },
      fallback: "How a review moves.",
      notes: "Pause on the approval step.",
    },
    {
      id: "s-close",
      source: null,
      fallback: "Questions.",
      notes: "Thank them.",
    },
  ],
};

const allowed = (facts, actor, now, publicationId) =>
  evaluatePolicy({
    actor,
    facts,
    now,
    action: "publication.read",
    resource: { kind: "publication", id: publicationId },
  });

/** Alternative (a): the revision set is fixed once, at session start (S14). */
function openManifest({ facts, actor, now }) {
  const story = allowed(facts, actor, now, STORY.publicationId);
  if (!story.allowed) return { open: false, code: story.code };
  const checks = [story];
  const scenes = STORY.scenes.map((scene) => {
    if (!scene.source)
      return { id: scene.id, status: "text", notes: scene.notes };
    const decision = allowed(facts, actor, now, scene.source.publicationId);
    checks.push(decision);
    if (!decision.allowed)
      return { id: scene.id, status: "restricted", fallback: scene.fallback };
    const publication = facts.publications[scene.source.publicationId];
    return {
      id: scene.id,
      status: "published",
      publicationId: publication.id,
      revisionId: publication.revisionId,
      notes: scene.notes,
    };
  });
  return { open: true, scenes, policyDecisions: checks.length };
}

/**
 * Each navigation re-authorizes at the resource boundary. Nothing is cached between
 * transactions (facts.mjs), so a recorded loss applies at the very next fetch.
 */
function fetchScene(manifest, sceneId, { facts, actor, now }) {
  const story = allowed(facts, actor, now, STORY.publicationId);
  if (!story.allowed) return { open: false, code: story.code };
  const entry = manifest.scenes.find((scene) => scene.id === sceneId);
  const scene = STORY.scenes.find((s) => s.id === sceneId);
  if (entry.status !== "published") return { open: true, scene: entry };
  const decision = allowed(facts, actor, now, entry.publicationId);
  if (!decision.allowed)
    return {
      open: true,
      scene: { id: sceneId, status: "restricted", fallback: scene.fallback },
    };
  return { open: true, scene: entry };
}

const withoutGrant = (facts, folderId, subjectId) => {
  const objectId = facts.subjects[subjectId].objectId;
  facts.grants[folderId] = facts.grants[folderId].filter(
    (grant) => grant.principal.objectId !== objectId,
  );
};
const PLACEHOLDER_KEYS = ["fallback", "id", "status"];

test("study 6: a reader who lacks one scene's folder gets a placeholder that leaks nothing", () => {
  const { facts, actors } = storyFacts();
  withoutGrant(facts, "sibling", "alice");
  const manifest = openManifest({ facts, actor: actors.alice, now: NOW });
  assert.equal(manifest.open, true);
  const restricted = manifest.scenes.find((scene) => scene.id === "s-how");
  assert.deepEqual(Object.keys(restricted).sort(), PLACEHOLDER_KEYS);
  assert.deepEqual(restricted, {
    id: "s-how",
    status: "restricted",
    fallback: "How a review moves.",
  });
  // No title, revision, publication, folder or notes of the unreadable source reaches the reader.
  const serialized = JSON.stringify(restricted);
  for (const secret of [
    "scene-sibling",
    "sibling",
    "Pause on the approval step.",
  ])
    assert.equal(serialized.includes(secret), false, secret);
  assert.deepEqual(
    manifest.scenes.map((scene) => scene.status),
    ["published", "restricted", "text"],
  );
  // One decision for the story and one per asset scene.
  assert.equal(manifest.policyDecisions, 3);
});

test("study 6: losing the story's own folder closes the session at the next fetch", () => {
  const { facts, actors } = storyFacts();
  const manifest = openManifest({ facts, actor: actors.alice, now: NOW });
  assert.equal(
    fetchScene(manifest, "s-why", { facts, actor: actors.alice, now: NOW })
      .open,
    true,
  );
  withoutGrant(facts, "team", "alice");
  const next = fetchScene(manifest, "s-close", {
    facts,
    actor: actors.alice,
    now: NOW,
  });
  assert.deepEqual(next, { open: false, code: "forbidden" });
});

test("study 6: losing one scene's folder turns that scene into a placeholder and the rest continue", () => {
  const { facts, actors } = storyFacts();
  const manifest = openManifest({ facts, actor: actors.alice, now: NOW });
  withoutGrant(facts, "sibling", "alice");
  const ctx = { facts, actor: actors.alice, now: NOW };
  const how = fetchScene(manifest, "s-how", ctx);
  assert.deepEqual(how, {
    open: true,
    scene: {
      id: "s-how",
      status: "restricted",
      fallback: "How a review moves.",
    },
  });
  assert.deepEqual(Object.keys(how.scene).sort(), PLACEHOLDER_KEYS);
  const why = fetchScene(manifest, "s-why", ctx);
  assert.equal(why.scene.status, "published");
  assert.equal(why.scene.notes, "Start with the outcome.");
  assert.equal(fetchScene(manifest, "s-close", ctx).scene.status, "text");
});

test("study 6: a republish during the session does not change the revisions it shows", () => {
  const { facts, actors } = storyFacts();
  const manifest = openManifest({ facts, actor: actors.alice, now: NOW });
  facts.revisions["scene-team-r2"] = {
    ...structuredClone(facts.revisions["scene-team-r1"]),
    id: "scene-team-r2",
  };
  facts.publications["scene-team-p2"] = {
    ...structuredClone(facts.publications["scene-team-p1"]),
    id: "scene-team-p2",
    revisionId: "scene-team-r2",
  };
  facts.documents["scene-team"].publicationId = "scene-team-p2";
  const why = fetchScene(manifest, "s-why", {
    facts,
    actor: actors.alice,
    now: NOW,
  });
  assert.equal(why.scene.revisionId, "scene-team-r1");
  // The earlier publication stays readable while folder access holds (policy publication.read).
  assert.equal(
    allowed(facts, actors.alice, NOW, "scene-team-p1").allowed,
    true,
  );
});

test("study 6: notes follow the story's read permission, not the scene source's", () => {
  const { facts, actors } = storyFacts();
  const manifest = openManifest({ facts, actor: actors.alice, now: NOW });
  assert.deepEqual(
    manifest.scenes.map((scene) => scene.notes),
    ["Start with the outcome.", "Pause on the approval step.", "Thank them."],
  );
  // A reader of the story but not of a scene source keeps the text scene's notes and loses
  // the restricted scene's notes along with its content.
  withoutGrant(facts, "sibling", "carol");
  const carol = openManifest({ facts, actor: actors.carol, now: NOW });
  assert.deepEqual(
    carol.scenes.map((scene) => scene.notes),
    ["Start with the outcome.", undefined, "Thank them."],
  );
});

test("study 6: identity loss closes the session at the next fetch; outage grace keeps reading", () => {
  for (const [change, expected] of [
    [{ eligible: false }, { open: false, code: "authentication-required" }],
    [{ expiresAt: NOW - 1 }, { open: false, code: "authentication-required" }],
  ]) {
    const { facts, actors } = storyFacts();
    const manifest = openManifest({ facts, actor: actors.alice, now: NOW });
    const actor = { ...actors.alice, ...change };
    facts.subjects.alice = actor;
    assert.deepEqual(
      fetchScene(manifest, "s-why", { facts, actor, now: NOW }),
      expected,
    );
  }
  // Directory outage: the read-only grace (writableUntil passed, expiresAt not) keeps reading.
  const { facts, actors } = storyFacts();
  const manifest = openManifest({ facts, actor: actors.alice, now: NOW });
  const actor = { ...actors.alice, writableUntil: NOW - 1 };
  facts.subjects.alice = actor;
  assert.equal(
    fetchScene(manifest, "s-why", { facts, actor, now: NOW }).scene.status,
    "published",
  );
});
