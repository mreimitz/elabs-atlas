import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { exactSource } from "../../server/managed/source-selection.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
test("source cap inclusive UTF8 bytes preserves BOM/NUL/newlines and rejects multibyte overflow/surrogates", () => {
  const bytes = exactSource("\ufeffx\0\r\n  ");
  assert.deepEqual(bytes, Buffer.from("\ufeffx\0\r\n  "));
  assert.equal(exactSource("x".repeat(2000000)).length, 2000000);
  for (const text of ["x".repeat(2000001), "é".repeat(1000001), "\ud800"])
    assert.throws(
      () => exactSource(text),
      (e) => e.code === "invalid-input",
    );
});
test("public content input is closed; no client validity/prepared/owner/visibility authority and forged internal handles reject", async () => {
  const tenantId = randomUUID(),
    services = createContentServices({
      store: {
        read() {
          throw Error("unexpected I/O");
        },
      },
      tenantId,
    });
  for (const extra of [
    { valid: true },
    { ownerId: randomUUID() },
    { visibility: "private" },
    { prepared: {} },
    { rendererVersion: "caller" },
  ])
    await assert.rejects(
      services.create({
        actor: { id: randomUUID() },
        input: {
          folderId: randomUUID(),
          title: "Title",
          kind: "diagram",
          yaml: 'diagram: "1"',
          schemaVersion: "1",
          dependencySelections: [],
          ...extra,
        },
        requestId: "req",
      }),
      (e) => e.code === "invalid-input",
    );
  await assert.rejects(
    services.preparedCommands.execute({}, { actor: {}, prepared: {} }),
    (e) => e.code === "invalid-input",
  );
});
test("optional copy title and exact authoring source/diff contract enforce independent runtime caps", () => {
  validateManagedModel("CreateCopy", { sourcePublicationId: randomUUID() });
  assert.throws(() =>
    validateManagedModel("CreateCopy", {
      sourcePublicationId: randomUUID(),
      title: "",
    }),
  );
  validateManagedModel("Compare", {
    baseRevisionId: randomUUID(),
    targetRevisionId: randomUUID(),
    exactYamlDiff: "x".repeat(5000),
    changes: [],
    semanticStatus: "available",
  });
});
test("DG-343: a content create or save key is a UUID, never with a dry run, refused before any I/O", async () => {
  const services = createContentServices({
    store: {
      read() {
        throw Error("unexpected I/O");
      },
      transaction() {
        throw Error("unexpected I/O");
      },
    },
    tenantId: randomUUID(),
  });
  const actor = { id: randomUUID() },
    input = {
      folderId: randomUUID(),
      title: "Title",
      kind: "diagram",
      yaml: 'diagram: "1"',
      schemaVersion: "1",
      dependencySelections: [],
    };
  const calls = (idempotencyKey, dryRun) => [
    services.create({
      actor,
      input,
      requestId: "req",
      idempotencyKey,
      ...(dryRun === undefined ? {} : { dryRun }),
    }),
    services.createStory({
      actor,
      input: { folderId: input.folderId, title: "Story", yaml: "---\n" },
      requestId: "req",
      idempotencyKey,
      ...(dryRun === undefined ? {} : { dryRun }),
    }),
    services.save({
      actor,
      documentId: randomUUID(),
      input: {
        expectedRevisionId: randomUUID(),
        yaml: 'diagram: "1"',
        schemaVersion: "1",
        summary: "",
      },
      ifMatch: '"x"',
      requestId: "req",
      idempotencyKey,
      ...(dryRun === undefined ? {} : { dryRun }),
    }),
  ];
  for (const key of ["", "not-a-uuid", 7, null, randomUUID().toUpperCase()])
    for (const call of calls(key))
      await assert.rejects(call, (e) => e.code === "invalid-input");
  for (const call of calls(randomUUID(), true))
    await assert.rejects(call, (e) => e.code === "invalid-input");
  // Control: the same calls with a well-formed key and no dry run pass these checks and reach
  // the store (the earlier-result lookup), so the refusals above are the key's.
  for (const call of calls(randomUUID()))
    await assert.rejects(call, { message: "unexpected I/O" });
});
test("DG-343: a stored content result is exactly its binding; anything else is unavailable", async () => {
  const { contentBinding, CONTENT_CREATE_OPERATION, CONTENT_SAVE_OPERATION } =
    await import("../../server/managed/content-services.mjs");
  assert.equal(CONTENT_CREATE_OPERATION, "content.create");
  assert.equal(CONTENT_SAVE_OPERATION, "content.save");
  const documentId = randomUUID(),
    revisionId = randomUUID();
  assert.deepEqual(
    contentBinding(CONTENT_CREATE_OPERATION, { version: 1, documentId }),
    { version: 1, documentId },
  );
  assert.deepEqual(
    contentBinding(CONTENT_SAVE_OPERATION, {
      version: 1,
      documentId,
      revisionId,
    }),
    { version: 1, documentId, revisionId },
  );
  for (const [operation, value] of [
    [CONTENT_CREATE_OPERATION, null],
    [CONTENT_CREATE_OPERATION, []],
    [CONTENT_CREATE_OPERATION, { version: 2, documentId }],
    [CONTENT_CREATE_OPERATION, { version: 1, documentId: "x" }],
    [CONTENT_CREATE_OPERATION, { version: 1, documentId, revisionId }],
    [CONTENT_SAVE_OPERATION, { version: 1, documentId }],
    [CONTENT_SAVE_OPERATION, { version: 1, documentId, revisionId: 1 }],
    ["image.add", { version: 1, documentId }],
  ])
    assert.throws(
      () => contentBinding(operation, value),
      (e) => e.code === "unavailable",
    );
});
