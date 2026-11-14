import assert from "node:assert/strict";
import test from "node:test";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { scopedRenderMembers } from "../../server/managed/snapshot-assembly.mjs";
import { closurePins } from "../../server/managed/facts.mjs";
import { firstReadablePin } from "../../server/managed/review-services.mjs";
import { INFRASTRUCTURE } from "../../server/managed/source-selection.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { writeError } from "../../server/managed/routes/domain.mjs";
import { publicError } from "../../server/managed/routes/transport.mjs";
import {
  fixture,
  NOW,
  HASH,
  documentResource as d,
} from "./managed-policy-fixtures.mjs";

// DG-137 (D9, D11): a Markdown document's pins are followed references, not
// closure. Reading the document never needs its parts; approval refuses a pin
// that has no publication authority.

const pin = (documentId, revisionId, options = {}) => ({
  reference: `ws/${documentId}`,
  kind: "diagram",
  documentId,
  revisionId,
  contentHash: HASH,
  hashMeaning: "yaml-bytes",
  authority: { type: "direct" },
  ...options,
});
const parts = () => [
  // A part the facts never loaded (unreadable, trashed or absent for the
  // reader): closure would deny; a followed reference does not care.
  pin("secret-diagram", "secret-revision"),
  pin("other-doc", "other-revision", {
    kind: "doc",
    authority: {
      type: "publication",
      publicationId: "secret-publication",
      targetDocumentId: "other-doc",
    },
  }),
];
const read = (f, actor = "alice") =>
  evaluatePolicy({
    actor: f.actors[actor],
    facts: f.facts,
    now: NOW,
    action: "document.read",
    resource: d(),
    operation: {},
  });
const asDocument = (f, dependencies = parts()) => {
  f.facts.documents.shared.kind = "doc";
  f.facts.revisions.r7.dependencies = dependencies;
  return f;
};

test("a document revision is readable although none of its parts were loaded", () => {
  const decision = read(asDocument(fixture()));
  assert.equal(decision.allowed, true, JSON.stringify(decision));
});

test("the same unloaded pins on a diagram are closure and deny", () => {
  const f = fixture();
  f.facts.revisions.r7.dependencies = [
    pin("secret-diagram", "secret-revision"),
  ];
  assert.equal(read(f).allowed, false);
});

test("a malformed followed pin still denies (fail closed)", () => {
  for (const bad of [
    pin("a", "b", { contentHash: "sha256:nope" }),
    pin("a", "b", { kind: "component" }),
    pin("a", "b", { hashMeaning: "text" }),
    pin("a", "b", { reference: "" }),
    pin("a", "b", { authority: { type: "publication", publicationId: "p" } }),
    pin("a", "b", { authority: { type: "direct", extra: true } }),
  ]) {
    const decision = read(asDocument(fixture(), [bad]));
    assert.equal(decision.allowed, false, JSON.stringify(bad));
  }
});

test("a doc pin that reaches closure (a diagram's pin) fails closed", () => {
  /** The fixture with its published, readable component `c1` a Markdown document. */
  const withDoc = () => {
    const f = fixture();
    f.facts.documents.component.kind = "doc";
    return f;
  };
  const docPin = pin("component", "c1", { kind: "doc" });
  // Control: the diagram reads with its own diagram pin, and a document
  // reads with the same doc pin as a followed reference.
  assert.equal(read(fixture()).allowed, true);
  assert.equal(read(asDocument(withDoc(), [docPin])).allowed, true);
  // The same doc pin as a diagram's closure pin denies.
  const f = withDoc();
  f.facts.revisions.r7.dependencies = [docPin];
  const decision = read(f);
  assert.equal(decision.allowed, false, JSON.stringify(decision));
});

test("the facts loader walks a document's catalog sources but none of its pins", () => {
  const dependency = pin("part", "part-revision");
  const source = {
    kind: "catalog",
    documentId: "catalog",
    revisionId: "k1",
    contentHash: HASH,
  };
  const r = {
    dependencies: [dependency],
    catalogSnapshots: [{ reference: "catalog/aws-s3", sources: [source] }],
  };
  assert.deepEqual(closurePins(r, true), [source]);
  assert.equal(closurePins(r, true)[0], source);
  assert.deepEqual(closurePins(r, false), [dependency, source]);
  // Every document today: pins and no catalog snapshots walk nothing.
  assert.deepEqual(
    closurePins({ dependencies: parts(), catalogSnapshots: [] }, true),
    [],
  );
  assert.deepEqual(
    closurePins({ dependencies: parts(), catalogSnapshots: [] }, false),
    parts(),
  );
});

test("approval's reference check names the first readable pin and propagates infrastructure errors", async () => {
  assert.deepEqual([...INFRASTRUCTURE].sort(), [
    "authentication-required",
    "capacity-exceeded",
    "read-budget-exceeded",
    "store-unavailable",
    "transaction-closed",
    "transaction-retry-required",
    "unavailable",
  ]);
  const pins = [{ reference: "ws/a" }, { reference: "ws/b" }];
  const failing = (codes) => {
    const seen = [];
    return {
      seen,
      readable: async (p) => {
        seen.push(p.reference);
        const code = codes[seen.length - 1];
        if (code) throw new StoreError(code);
      },
    };
  };
  // Not readable or not found: the next pin, else no name.
  for (const code of ["not-found", "forbidden"]) {
    assert.equal(
      await firstReadablePin(pins, failing([code, code]).readable),
      null,
    );
    const second = failing([code]);
    assert.equal(await firstReadablePin(pins, second.readable), pins[1]);
    assert.deepEqual(second.seen, ["ws/a", "ws/b"]);
  }
  assert.equal(await firstReadablePin(pins, failing([]).readable), pins[0]);
  assert.equal(await firstReadablePin([], failing([]).readable), null);
  // Infrastructure, budget and session errors propagate (fail closed), on
  // the first pin or after a pin that was not found.
  for (const code of INFRASTRUCTURE)
    for (const codes of [[code], ["not-found", code]]) {
      const run = failing(codes);
      await assert.rejects(
        firstReadablePin(pins, run.readable),
        (e) => e instanceof StoreError && e.code === code,
        `${codes.join(",")} must propagate`,
      );
      assert.equal(run.seen.length, codes.length);
    }
  await assert.rejects(
    firstReadablePin(pins, async () => {
      throw new TypeError("broken");
    }),
    TypeError,
  );
});

const revision = (dependencies) => ({
  id: "root-revision",
  documentId: "root",
  dependencies,
  catalogSnapshots: [],
  assetIds: [],
  closureComplete: true,
});

test("scopedRenderMembers renders no member for a document root with pins", () => {
  const root = revision(parts());
  const members = scopedRenderMembers(
    { documents: { root: { kind: "doc" } }, revisions: {}, assets: {} },
    root,
  );
  assert.deepEqual(members.revisions, [root]);
  assert.deepEqual(members.components, []);
  assert.deepEqual(members.catalog, []);
  assert.deepEqual(members.assets, []);
});

test("scopedRenderMembers still treats a diagram root's pins as closure", () => {
  const facts = (kind) => ({
    documents: { root: { kind } },
    revisions: {},
    assets: {},
  });
  // A diagram pin whose revision is missing, and a doc pin on a diagram root,
  // both fail; so does a root whose document facts are absent.
  assert.throws(() =>
    scopedRenderMembers(facts("diagram"), revision([parts()[0]])),
  );
  assert.throws(() =>
    scopedRenderMembers(facts("diagram"), revision([parts()[1]])),
  );
  assert.throws(() =>
    scopedRenderMembers({ revisions: {}, assets: {} }, revision([parts()[0]])),
  );
});

const refusal = (reference) =>
  publicError(
    writeError(
      Object.assign(new Error("dependency-unpublished"), {
        name: "StoreError",
        code: "dependency-unpublished",
        followed: true,
        ...(reference === undefined ? {} : { reference }),
      }),
    ),
  );

test("a document approval refused for a readable draft part names it and who can publish it", () => {
  const answer = refusal("ws/diagrams/api");
  assert.equal(answer.status, 409);
  assert.equal(answer.code, "conflict");
  assert.equal(
    answer.message,
    "The document references ws/diagrams/api, which is not published, and you may not publish it. Ask the owner of ws/diagrams/api to publish it, or remove the reference, then try again.",
  );
});

test("a document approval refused for an unreadable or unquotable part is the plain conflict", () => {
  for (const reference of [
    undefined,
    "",
    "ws/",
    "ws/line\nbreak",
    `ws/${"x".repeat(257)}`,
    "catalog/aws/s3",
  ]) {
    const answer = refusal(reference);
    assert.equal(answer.status, 409);
    assert.equal(answer.code, "conflict");
    assert.equal(answer.message, "Request conflicts with current state.");
  }
});
