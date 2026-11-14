/**
 * DG-260: "Image assets into this folder" (`src/managed/profile/profile-upload.ts`): each picture
 * staged on the profile document under its current head, then promoted into the profile's folder,
 * titled by its file name; a refused or unsupported file is reported and the rest still go. A fake
 * client: no browser, no request.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const upload = await load("src/managed/profile/profile-upload.ts");
const { createPromoteKeys } = await load(
  "src/managed/authoring/image-promote.ts",
);
const { ManagedApiError } = await load("src/managed/client.ts");

const PROJECT = "0b8e2c1a-4f5d-4b6e-8a7c-1d2e3f4a5b6c";
const FOLDER = "1c9f3d2b-5a6e-4c7f-9b8d-2e3f4a5b6c7d";

function file(name, type = "image/png") {
  return Object.assign(new Blob(["x"], { type }), { name });
}

function fakeClient({ refuseUpload = new Set() } = {}) {
  const calls = [];
  let head = 1;
  let made = 0;
  return {
    calls,
    async getDocument(id) {
      calls.push(["get", id]);
      return { value: { headRevisionId: `rev-${head}` }, etag: `"e${head}"` };
    },
    async uploadAsset(documentId, input, etag) {
      calls.push(["upload", documentId, input.expectedRevisionId, etag]);
      if (refuseUpload.has(input.file.name))
        throw new ManagedApiError(413, "request-too-large", "too big");
      head += 1;
      return { id: `asset-${input.file.name}` };
    },
    async promoteImage(documentId, input, key) {
      calls.push(["promote", documentId, input, typeof key]);
      made += 1;
      return { value: { id: `image-${made}` }, etag: '"i"' };
    },
  };
}

test("each picture is staged on the profile and promoted into its folder", async () => {
  const client = fakeClient();
  const keys = createPromoteKeys(() => crypto.randomUUID());
  const outcome = await upload.uploadIntoFolder(client, keys, {
    documentId: PROJECT,
    folderId: FOLDER,
    files: [file("Editor view.png"), file("logo.svg", "image/svg+xml")],
  });
  assert.deepEqual(outcome, {
    documentIds: ["image-1", "image-2"],
    problems: [],
  });
  // Every upload reads the current head first.
  assert.deepEqual(
    client.calls.filter((c) => c[0] === "upload").map((c) => c.slice(2)),
    [
      ["rev-1", '"e1"'],
      ["rev-2", '"e2"'],
    ],
  );
  const promoted = client.calls.filter((c) => c[0] === "promote");
  assert.deepEqual(promoted[0].slice(0, 3), [
    "promote",
    PROJECT,
    {
      assetId: "asset-Editor view.png",
      folderId: FOLDER,
      title: "Editor view",
      alt: "Editor view",
    },
  ]);
  assert.equal(promoted[0][3], "string");
});

test("an unsupported or refused file is reported and the rest still go", async () => {
  const client = fakeClient({ refuseUpload: new Set(["huge.png"]) });
  const keys = createPromoteKeys(() => crypto.randomUUID());
  const outcome = await upload.uploadIntoFolder(client, keys, {
    documentId: PROJECT,
    folderId: FOLDER,
    files: [
      file("notes.pdf", "application/pdf"),
      file("huge.png"),
      file("ok.webp", "image/webp"),
    ],
  });
  assert.deepEqual(outcome.documentIds, ["image-1"]);
  assert.equal(outcome.problems.length, 2);
  assert.match(outcome.problems[0], /^notes\.pdf was not added: Choose PNG/);
  assert.match(outcome.problems[1], /^huge\.png was not added: /);
  // The unsupported file never reached the server.
  assert.equal(
    client.calls.some((c) => c[0] === "upload" && c[2] === undefined),
    false,
  );
  assert.equal(client.calls.filter((c) => c[0] === "upload").length, 2);
});
