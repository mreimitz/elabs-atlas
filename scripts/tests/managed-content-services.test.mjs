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
