import test from "node:test";
import assert from "node:assert/strict";
import { attachmentDisposition } from "../../server/managed/routes/file-imports.mjs";
import { importSourceRepositories } from "../../server/managed/repositories/import-sources.mjs";
import {
  MAX_IMPORT_SOURCE_BYTES,
  createFileImportServices,
} from "../../server/managed/file-import-services.mjs";

/**
 * DG-388 milestone 3 (RS-34 decision D2): the kept source file of an imported draft. The
 * download names the file as an attachment whose ASCII name cannot break out of its quotes and
 * whose exact name travels as RFC 8187 `filename*`; the repository refuses a row the migration's
 * checks would refuse before it sends anything. The stored path, the download and its refusals
 * run on PostgreSQL in scripts/integration/managed-file-import.test.mjs.
 */

test("the download is an attachment named as uploaded, its ASCII name safe inside quotes", () => {
  assert.equal(
    attachmentDisposition("Q3 review.pdf"),
    "attachment; filename=\"Q3 review.pdf\"; filename*=UTF-8''Q3%20review.pdf",
  );
  assert.equal(
    attachmentDisposition('Über "x" 50%.docx'),
    "attachment; filename=\"_ber _x_ 50_.docx\"; filename*=UTF-8''%C3%9Cber%20%22x%22%2050%25.docx",
  );
  assert.equal(
    attachmentDisposition("plan(1)*'v2'.pptx"),
    "attachment; filename=\"plan(1)*'v2'.pptx\"; filename*=UTF-8''plan%281%29%2A%27v2%27.pptx",
  );
  assert.equal(
    attachmentDisposition("报告.xlsx"),
    "attachment; filename=\"__.xlsx\"; filename*=UTF-8''%E6%8A%A5%E5%91%8A.xlsx",
  );
  // A header value never carries a line break or a quote outside the quoted name.
  for (const name of ["a\\b.pdf", 'a"; x=y.pdf', "tab\there.pdf"]) {
    const value = attachmentDisposition(name);
    assert.doesNotMatch(value, /[\r\n\t]/);
    const quoted =
      /^attachment; filename="([^"]*)"; filename\*=UTF-8''([A-Za-z0-9%._~!-]+)$/.exec(
        value,
      );
    assert.ok(quoted, value);
    assert.doesNotMatch(quoted[1], /[\\"%]/);
  }
});

test("the source row is refused before any statement when the migration would refuse it", async () => {
  const sent = [];
  const tx = {
    canWrite() {
      return true;
    },
    write() {},
    async query(sql, values) {
      sent.push([sql, values]);
      return { rows: [] };
    },
  };
  const { importSources } = importSourceRepositories(tx);
  const row = {
    documentId: "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30",
    assetId: "1b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30",
    fileName: "Q3 review.pdf",
    mediaType: "application/pdf",
    createdBy: "2b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30",
  };
  for (const change of [
    { fileName: "" },
    { fileName: " lead.pdf" },
    { fileName: "a/b.pdf" },
    { fileName: "a\\b.pdf" },
    { fileName: "a\nb.pdf" },
    { fileName: "a\u007fb.pdf" },
    { fileName: `${"x".repeat(252)}.pdf` },
    { mediaType: "image/png" },
    { documentId: "not-a-uuid" },
    { assetId: undefined },
  ])
    await assert.rejects(importSources.put({ ...row, ...change }), {
      code: "invalid-input",
    });
  assert.equal(sent.length, 0);
  await importSources.put({ ...row, fileName: `${"x".repeat(251)}.pdf` });
  assert.equal(sent.length, 1);
  assert.equal(await importSources.get(row.documentId), null);
});

test("a file over 16 MiB is 413 before any read, policy or conversion", async () => {
  const touched = [];
  const services = createFileImportServices({
    store: {
      read: async () => touched.push("store.read"),
      write: async () => touched.push("store.write"),
    },
    tenantId: "3b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30",
    clock: () => Date.parse("2026-11-24T12:00:00Z"),
    convertService: { convert: async () => touched.push("convert") },
    byteStore: {
      put: async () => touched.push("put"),
      chunks: async function* () {},
    },
  });
  assert.equal(MAX_IMPORT_SOURCE_BYTES, 16 * 1024 * 1024);
  const input = (length) => ({
    actor: { subjectId: "4b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30" },
    folderId: "5b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30",
    fileName: "big.pdf",
    bytes: new Uint8Array(length),
    requestId: "6b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30",
  });
  await assert.rejects(
    services.importFile(input(MAX_IMPORT_SOURCE_BYTES + 1)),
    (error) => {
      assert.equal(error.name, "StoreError");
      assert.equal(error.code, "invalid-upload");
      assert.deepEqual(error.upload, {
        status: 413,
        code: "request-too-large",
        message: "Atlas imports files of at most 16 MiB.",
      });
      return true;
    },
  );
  assert.deepEqual(touched, []);
  // At the limit the import goes on: the folder check (this fake store allows it), then the
  // conversion.
  await services.importFile(input(MAX_IMPORT_SOURCE_BYTES)).catch(() => {});
  assert.deepEqual(touched, ["store.read", "convert"]);
});
