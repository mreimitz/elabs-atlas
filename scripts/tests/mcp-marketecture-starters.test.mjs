/**
 * DG-93 D2b2 - MCP diagram_create({ kind: "marketecture", starter }) with the shipped starters
 * (the base's and the active pack's; pack/<id>/checks/ names a pack's own).
 *
 * Same temp-workspace approach as mcp-kind-tools.test.mjs: a copy of `server/` beside a
 * temporary `workspace/` that holds a copy of the real `workspace/starters/marketecture/` files, so
 * the real fs safety code and the real starter files run and the real workspace is untouched.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

import { layeredWorkspace } from "./helpers/layered-workspace.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const layered = layeredWorkspace();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-mcp-mk-"));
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
const startersDir = path.join(layered, "starters/marketecture");
fs.mkdirSync(path.join(ws, "starters"), { recursive: true });
fs.cpSync(startersDir, path.join(ws, "starters/marketecture"), {
  recursive: true,
});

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
/** The base's own starters (workspace/starters/marketecture/): there with every pack. */
const BASE_IDS = [
  "blank",
  "capability-map",
  "hub",
  "journey",
  "pillars",
  "stack",
];
/** Every starter the active pack's layered folder holds: the base's and the pack's own. */
const IDS = fs
  .readdirSync(startersDir)
  .filter((name) => name.endsWith(".yaml"))
  .map((name) => name.slice(0, -".yaml".length))
  .sort();
const META = /^# starter-(label|summary):.*\n/gm;

test("diagram_create writes each marketecture starter without its metadata and returns a view URL", async () => {
  for (const id of IDS) {
    const out = await create({
      path: `new/${id}.yaml`,
      kind: "marketecture",
      starter: id,
    });
    const source = fs.readFileSync(
      path.join(startersDir, `${id}.yaml`),
      "utf8",
    );
    const expected = source.replace(META, "");
    assert.ok(expected.startsWith('diagram: "2"\nkind: marketecture\n'), id);
    assert.equal(read(out.path), expected, id);
    assert.equal(out.size, Buffer.byteLength(expected));
    assert.equal(
      out.view,
      `http://127.0.0.1:6180/#d/new/${id}.yaml&canvas=only`,
    );
    // the only warning a marketecture file may carry is "not drawn yet", until D2b1 switches it on
    assert.deepEqual(
      out.warnings.filter((w) => w.code !== "kind-not-implemented"),
      [],
      id,
    );
  }
});

test("the base's marketecture starters are there whichever pack is active", () => {
  for (const id of BASE_IDS) assert.ok(IDS.includes(id), id);
});

test("an unknown marketecture starter lists every one that exists", async () => {
  await assert.rejects(
    create({ path: "new/nope.yaml", kind: "marketecture", starter: "nope" }),
    (error) => {
      assert.ok(
        error.message.includes(
          `starter "nope" is not a starter for kind "marketecture"; available: ${IDS.join(", ")}.`,
        ),
        error.message,
      );
      return true;
    },
  );
  assert.ok(!fs.existsSync(path.join(ws, "new/nope.yaml")));
});
