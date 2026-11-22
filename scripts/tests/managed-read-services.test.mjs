import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  assembleRenderSnapshot,
  compareScopedSnapshots,
} from "../../server/managed/snapshot-assembly.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
const docId = randomUUID(),
  revId = randomUUID();
function snapshot(yaml) {
  const r = {
    id: revId,
    documentId: docId,
    yaml,
    contentHash: `sha256:${createHash("sha256").update(yaml).digest("hex")}`,
    closureComplete: true,
    schemaVersion: "1",
    rendererVersion: "fixture",
    valid: false,
    diagnostics: [],
    dependencies: [],
    catalogSnapshots: [],
    assetIds: [],
    lineage: null,
    reviewBasePublicationId: null,
    manifestVersion: 1,
  };
  const facts = { revisions: { [r.id]: r }, assets: {}, publications: {} };
  return assembleRenderSnapshot({
    scope: { type: "revision", documentId: docId, revisionId: revId },
    selectedRoot: r,
    authorizedClosure: facts,
  });
}
function rebuild(diff) {
  const lines = diff.split("\n").slice(3);
  let before = "",
    after = "",
    previous = null;
  for (const line of lines) {
    if (line.startsWith("-")) {
      before += line.slice(1) + "\n";
      previous = "before";
    } else if (line.startsWith("+")) {
      after += line.slice(1) + "\n";
      previous = "after";
    } else if (line.startsWith(" ")) {
      // DG-362: an unchanged line is context, in both texts.
      before += line.slice(1) + "\n";
      after += line.slice(1) + "\n";
      previous = "both";
    } else if (line === "\\ No newline at end of file") {
      if (previous !== "after") before = before.slice(0, -1);
      if (previous !== "before") after = after.slice(0, -1);
    }
  }
  return { before, after };
}
test("whole-file unified diff exactly reconstructs BOM, CRLF, NUL, spaces and final-newline distinctions", () => {
  for (const [before, after] of [
    ["\uFEFF# before\r\nx: 1  \r\n", "\uFEFF# after\r\nx: 2  \r\n"],
    ["x: 1\n", "x: 1"],
    ["", "x: 2\r"],
    ["x: a\0\r\n", "x: b\0\r\n"],
    ["x: 1", "x: 1\n"],
  ]) {
    const dto = compareScopedSnapshots({
      base: snapshot(before),
      submitted: snapshot(after),
    });
    assert.deepEqual(rebuild(dto.exactYamlDiff), { before, after });
    assert.equal(
      dto.exactYamlDiff.startsWith("--- before.yaml\n+++ after.yaml\n"),
      true,
    );
  }
  const one = snapshot("x: 1\n");
  const identical = compareScopedSnapshots({ base: one, submitted: one });
  assert.equal(identical.exactYamlDiff, "");
  assert.deepEqual(identical.changes, []);
});
test("invalid or aliased YAML has explicit root metadata change and exact diff instead of semantic success", () => {
  for (const yaml of ["x: [bad", "x: &a [*a]", "x: &a [1,2]\ny: *a"]) {
    const compared = compareScopedSnapshots({
      base: snapshot("x: 1\n"),
      submitted: snapshot(yaml),
    });
    assert.deepEqual(compared.changes, [
      { kind: "metadata", path: "$", change: "changed" },
    ]);
    assert.ok(compared.exactYamlDiff);
    assert.equal(compared.semanticStatus, "unavailable");
    const identical = compareScopedSnapshots({
      base: snapshot(yaml),
      submitted: snapshot(yaml),
    });
    assert.equal(identical.semanticStatus, "unavailable");
    assert.equal(identical.exactYamlDiff, "");
    assert.deepEqual(identical.changes, []);
    // B3 uses this same safe shape in strict authoring Compare. Its separate
    // current 4096 diff bound is respected for this small compatibility fixture.
    validateManagedModel("Compare", {
      baseRevisionId: revId,
      targetRevisionId: revId,
      exactYamlDiff: compared.exactYamlDiff,
      changes: compared.changes,
      semanticStatus: compared.semanticStatus,
    });
  }
});
test("typed and collection YAML keys never collapse into available semantic results", () => {
  for (const [before, after] of [
    ['true: first\n"true": retained\n', 'true: changed\n"true": retained\n'],
    [
      'nested: {1: first, "1": retained}\n',
      'nested: {1: changed, "1": retained}\n',
    ],
    ["? [a, b]\n: first\n", "? [a, b]\n: changed\n"],
    ["x: first\nx: retained\n", "x: changed\nx: retained\n"],
  ]) {
    const compared = compareScopedSnapshots({
      base: snapshot(before),
      submitted: snapshot(after),
    });
    assert.equal(compared.semanticStatus, "unavailable");
    assert.deepEqual(compared.changes, [
      { kind: "metadata", path: "$", change: "changed" },
    ]);
    assert.deepEqual(rebuild(compared.exactYamlDiff), { before, after });
    validateManagedModel("Compare", {
      baseRevisionId: revId,
      targetRevisionId: revId,
      exactYamlDiff: compared.exactYamlDiff,
      changes: compared.changes,
      semanticStatus: compared.semanticStatus,
    });
    const same = compareScopedSnapshots({
      base: snapshot(before),
      submitted: snapshot(before),
    });
    assert.equal(same.semanticStatus, "unavailable");
    assert.equal(same.exactYamlDiff, "");
    assert.deepEqual(same.changes, []);
  }
  const supported = compareScopedSnapshots({
    base: snapshot('"true": first\n'),
    submitted: snapshot('"true": changed\n'),
  });
  assert.equal(supported.semanticStatus, "available");
  assert.deepEqual(supported.changes, [
    { kind: "property", path: "$.true", change: "changed" },
  ]);
});
test("structured paths contain no arbitrary key/path or value and output/work capacities fail all-or-error", () => {
  const compared = compareScopedSnapshots({
    base: snapshot("nodes: [{id: a}]\n'../private/id': old\n"),
    submitted: snapshot("nodes: [{id: b}]\n'../private/id': secret\n"),
  });
  assert.deepEqual(compared.changes, [
    { kind: "metadata", path: "$", change: "changed" },
  ]);
  assert.ok(!JSON.stringify(compared.changes).includes("private"));
  assert.ok(!JSON.stringify(compared.changes).includes("secret"));
  const nodes = compareScopedSnapshots({
    base: snapshot("nodes: [{id: a}]\n"),
    submitted: snapshot("nodes: [{id: b}]\n"),
  });
  assert.deepEqual(nodes.changes, [
    { kind: "node", path: "$.nodes[0].id", change: "changed" },
  ]);
  const invalid = (e) => e.code === "read-budget-exceeded";
  assert.throws(
    () =>
      compareScopedSnapshots({
        base: snapshot("x".repeat(2000000)),
        submitted: snapshot("y".repeat(2000000)),
      }),
    invalid,
  );
  assert.throws(
    () =>
      compareScopedSnapshots({
        base: snapshot("x: 1\n"),
        submitted: snapshot("x: " + "[".repeat(49) + "1" + "]".repeat(49)),
      }),
    invalid,
  );
  assert.throws(
    () =>
      compareScopedSnapshots({
        base: snapshot("x: [" + Array(1001).fill("-1").join(",") + "]"),
        submitted: snapshot(
          "x: [" +
            Array.from({ length: 1001 }, (_, i) => String(i)).join(",") +
            "]",
        ),
      }),
    invalid,
  );
});
test("opaque keys vary while canonical closure fingerprint stays stable across mutable metadata", () => {
  const one = snapshot("x: 1\n"),
    two = snapshot("x: 1\n");
  assert.notEqual(one.root.snapshotId, two.root.snapshotId);
  assert.equal(one.manifestHash, two.manifestHash);
  assert.ok(!one.root.snapshotId.includes(docId));
});
test("DG-110: component source appears only on the caller's own per-component read decision", () => {
  const text = (yaml) => ({
    yaml,
    contentHash: `sha256:${createHash("sha256").update(yaml).digest("hex")}`,
    closureComplete: true,
    schemaVersion: "1",
    rendererVersion: "fixture",
    valid: true,
    diagnostics: [],
    dependencies: [],
    catalogSnapshots: [],
    assetIds: [],
    lineage: null,
    reviewBasePublicationId: null,
    manifestVersion: 1,
  });
  const ids = Object.fromEntries(
    ["root", "rootDoc", "a", "aDoc", "b", "bDoc", "pub", "target"].map((k) => [
      k,
      randomUUID(),
    ]),
  );
  const a = { ...text("a: 1\n"), id: ids.a, documentId: ids.aDoc },
    b = { ...text("b: 1\n"), id: ids.b, documentId: ids.bDoc },
    root = {
      ...text("root: 1\n"),
      id: ids.root,
      documentId: ids.rootDoc,
      dependencies: [
        {
          kind: "diagram",
          reference: "ws/components/a",
          documentId: ids.aDoc,
          revisionId: ids.a,
          authority: { type: "direct" },
        },
        {
          kind: "diagram",
          reference: "ws/components/b",
          documentId: ids.bDoc,
          revisionId: ids.b,
          authority: {
            type: "publication",
            publicationId: ids.pub,
            targetDocumentId: ids.bDoc,
          },
        },
      ],
    };
  const facts = {
    revisions: { [root.id]: root, [a.id]: a, [b.id]: b },
    assets: {},
    publications: {},
  };
  const assemble = (componentSource) =>
    assembleRenderSnapshot({
      scope: {
        type: "revision",
        documentId: ids.rootDoc,
        revisionId: ids.root,
      },
      selectedRoot: root,
      authorizedClosure: facts,
      componentSource,
    });
  const seen = [];
  // The decision names the document: the revision's own for a revision pin,
  // the publication's target (here a different document) for a publication pin.
  const named = (member) =>
    member.publicationId
      ? { documentId: ids.target }
      : { documentId: member.revision.documentId };
  const both = assemble((member) => {
    seen.push(member.reference);
    return named(member);
  });
  assert.deepEqual(seen, ["ws/components/a", "ws/components/b"]);
  assert.deepEqual(
    both.components.map((c) => c.source),
    [
      { documentId: ids.aDoc, revisionId: ids.a, publicationId: null },
      { documentId: ids.target, revisionId: ids.b, publicationId: ids.pub },
    ],
  );
  // Denied, absent and merely truthy decisions all omit the key entirely.
  for (const [decide, bAllowed] of [
    [undefined, false],
    [() => false, false],
    [() => true, false],
    [() => "yes", false],
    [() => ({}), false],
    [
      (member) =>
        member.reference === "ws/components/b" ? named(member) : null,
      true,
    ],
  ]) {
    const out = assemble(decide);
    assert.equal(Object.hasOwn(out.components[0], "source"), false);
    assert.equal(Object.hasOwn(out.components[1], "source"), bAllowed);
    // The source is per caller; the closure fingerprint is not.
    assert.equal(out.manifestHash, both.manifestHash);
  }
  // A component pinned by the root and again deeper keeps the root's authority.
  a.dependencies = [
    {
      kind: "diagram",
      reference: "ws/components/b",
      documentId: ids.bDoc,
      revisionId: ids.b,
      authority: { type: "direct" },
    },
  ];
  assert.equal(assemble(named).components[1].source.publicationId, ids.pub);
});

test("DG-337: a Public read refuses a withinRead hook that is not a function before opening a transaction", async () => {
  let reads = 0;
  const services = createManagedReadServices({
    store: {
      read: async () => {
        reads++;
        throw new Error("store reached");
      },
    },
    tenantId: randomUUID(),
  });
  for (const withinRead of [5, "x", null, {}])
    await assert.rejects(
      services.public({ actor: {}, position: null, limit: 5 }, { withinRead }),
      (error) => error?.code === "invalid-input",
    );
  assert.equal(reads, 0);
  // Absent (and undefined) hooks open the transaction as before.
  await assert.rejects(
    services.public({ actor: {}, position: null, limit: 5 }, {}),
  );
  assert.equal(reads, 1);
});
