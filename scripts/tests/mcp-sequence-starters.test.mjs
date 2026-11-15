/**
 * DG-92 S4b - MCP diagram_create({ kind: "sequence", starter }) with the shipped starters.
 *
 * Same temp-workspace approach as mcp-kind-tools.test.mjs: a copy of `server/` beside a
 * temporary `workspace/` that holds a copy of the real `workspace/starters/sequence/` files, so
 * the real fs safety code and the real starter files run and the real workspace is untouched.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-mcp-seq-"));
fs.cpSync(path.join(root, "server"), path.join(tmp, "server"), {
  recursive: true,
  filter: (src) => !src.includes(`${path.sep}server${path.sep}managed`),
});
for (const link of ["catalog", "public", "node_modules"])
  fs.symlinkSync(path.join(root, link), path.join(tmp, link));
fs.copyFileSync(
  path.join(root, "package.json"),
  path.join(tmp, "package.json"),
);
const ws = path.join(tmp, "workspace");
const startersDir = path.join(root, "workspace/starters/sequence");
fs.mkdirSync(path.join(ws, "starters"), { recursive: true });
fs.cpSync(startersDir, path.join(ws, "starters/sequence"), { recursive: true });

const server = await ssrTestServer(root);
after(async () => {
  await server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const { workspaceTools } = await import(
  pathToFileURL(path.join(tmp, "server/mcp/tools/workspace.mjs")).href
);
const { createSpecBridge } = await import(
  pathToFileURL(path.join(root, "server/spec-bridge.mjs")).href
);
const ctx = {
  bridge: createSpecBridge(server),
  origin: "http://127.0.0.1:6180",
};
const create = (args) =>
  workspaceTools.find((t) => t.name === "diagram_create").handler(args, ctx);
const read = (rel) => fs.readFileSync(path.join(ws, rel), "utf8");
const META = /^# starter-(label|summary):.*\n/gm;

test("diagram_create writes each sequence starter without its metadata and returns a view URL", async () => {
  for (const id of [
    "blank",
    "request-response",
    "https-handshake",
    "oauth-code",
  ]) {
    const out = await create({
      path: `new/${id}.yaml`,
      kind: "sequence",
      starter: id,
    });
    const source = fs.readFileSync(
      path.join(startersDir, `${id}.yaml`),
      "utf8",
    );
    const expected = source.replace(META, "");
    assert.ok(expected.startsWith('diagram: "2"\nkind: sequence\n'), id);
    assert.equal(read(out.path), expected, id);
    assert.equal(out.size, Buffer.byteLength(expected));
    assert.equal(
      out.view,
      `http://127.0.0.1:6180/#d/new/${id}.yaml&canvas=only`,
    );
    // the only warning a sequence file may carry is "not drawn yet", until S4a1 switches it on
    assert.deepEqual(
      out.warnings.filter((w) => w.code !== "kind-not-implemented"),
      [],
      id,
    );
  }
});

test("an unknown sequence starter lists the four that exist", async () => {
  await assert.rejects(
    create({ path: "new/nope.yaml", kind: "sequence", starter: "nope" }),
    (error) => {
      assert.ok(
        error.message.includes(
          'starter "nope" is not a starter for kind "sequence"; available: blank, https-handshake, oauth-code, request-response.',
        ),
        error.message,
      );
      return true;
    },
  );
  assert.ok(!fs.existsSync(path.join(ws, "new/nope.yaml")));
});
