/**
 * DG-96 T2 - MCP diagram_create({ kind: "tree", starter }) with the shipped starters (the base's
 * and the active pack's; pack/<id>/checks/ names a pack's own).
 *
 * Same temp-workspace approach as mcp-kind-tools.test.mjs: a copy of `server/` beside a
 * temporary `workspace/` that holds a copy of the real `workspace/starters/tree/` files, so
 * the real fs safety code and the real starter files run and the real workspace is untouched.
 *
 * The temp folder is registered for cleanup the moment it exists, and removed by the setup's own
 * catch as well, because after() does not run when the file throws. `node_modules` is linked by
 * its real path (a worktree's may itself be a symlink). A setup error fails the file loudly.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { layeredWorkspace } from "./helpers/layered-workspace.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const layered = layeredWorkspace();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-mcp-tree-"));
let server = null;
after(async () => {
  await server?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

let workspaceTools;
let ctx;
let IMPLEMENTED_KINDS;
const ws = path.join(tmp, "workspace");
const startersDir = path.join(layered, "starters/tree");
try {
  // The nearest node_modules (this checkout's, else an ancestor's: a worktree borrows the main
  // checkout's) that holds the packages, by its real path.
  let modules = null;
  for (let at = root; at !== path.dirname(at); at = path.dirname(at)) {
    const candidate = path.join(at, "node_modules");
    if (fs.existsSync(path.join(candidate, "yaml/package.json"))) {
      modules = fs.realpathSync(candidate);
      break;
    }
  }
  if (!modules) throw new Error("no node_modules with yaml found");
  const { ssrTestServer } = await import("./helpers/vite-server.mjs");
  fs.cpSync(path.join(root, "server"), path.join(tmp, "server"), {
    recursive: true,
    filter: (src) => !src.includes(`${path.sep}server${path.sep}managed`),
  });
  for (const link of ["catalog", "public"])
    fs.symlinkSync(path.join(root, link), path.join(tmp, link));
  fs.symlinkSync(modules, path.join(tmp, "node_modules"));
  fs.copyFileSync(
    path.join(root, "package.json"),
    path.join(tmp, "package.json"),
  );
  fs.mkdirSync(path.join(ws, "starters"), { recursive: true });
  fs.cpSync(startersDir, path.join(ws, "starters/tree"), {
    recursive: true,
  });
  server = await ssrTestServer(root);
  ({ workspaceTools } = await import(
    pathToFileURL(path.join(tmp, "server/mcp/tools/workspace.mjs")).href
  ));
  const { createSpecBridge } = await import(
    pathToFileURL(path.join(root, "server/spec-bridge.mjs")).href
  );
  ctx = {
    bridge: createSpecBridge(server),
    origin: "http://127.0.0.1:6180",
  };
  ({ IMPLEMENTED_KINDS } = await server.ssrLoadModule(
    "/src/spec/dialect/types.ts",
  ));
} catch (error) {
  // after() never runs when the file throws: remove the temp folder here, then fail loudly.
  await server?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  throw error;
}

const create = (args) =>
  workspaceTools.find((t) => t.name === "diagram_create").handler(args, ctx);
const read = (rel) => fs.readFileSync(path.join(ws, rel), "utf8");
/** The base's own starters (workspace/starters/tree/): there with every pack. */
const BASE_IDS = ["blank", "decomposition"];
/** Every starter the active pack's layered folder holds: the base's and the pack's own. */
const IDS = fs
  .readdirSync(startersDir)
  .filter((name) => name.endsWith(".yaml"))
  .map((name) => name.slice(0, -".yaml".length))
  .sort();
const META = /^# starter-(label|summary):.*\n/gm;

/** Runs with the tree switch on; pushes only when absent and removes only what it pushed. */
async function withTreeDrawn(run) {
  const pushed = !IMPLEMENTED_KINDS.includes("tree");
  if (pushed) IMPLEMENTED_KINDS.push("tree");
  try {
    await run();
  } finally {
    const at = IMPLEMENTED_KINDS.indexOf("tree");
    if (pushed && at !== -1) IMPLEMENTED_KINDS.splice(at, 1);
  }
}

test("with tree drawing switched on, every starter is written with no warning at all", async () => {
  await withTreeDrawn(async () => {
    for (const id of IDS) {
      const out = await create({
        path: `on/${id}.yaml`,
        kind: "tree",
        starter: id,
      });
      assert.deepEqual(out.warnings, [], id);
      assert.equal(
        read(out.path),
        fs
          .readFileSync(path.join(startersDir, `${id}.yaml`), "utf8")
          .replace(META, ""),
      );
    }
  });
});

test("diagram_create writes each tree starter without its metadata and returns a view URL", async () => {
  for (const id of IDS) {
    const out = await create({
      path: `new/${id}.yaml`,
      kind: "tree",
      starter: id,
    });
    const source = fs.readFileSync(
      path.join(startersDir, `${id}.yaml`),
      "utf8",
    );
    const expected = source.replace(META, "");
    assert.ok(expected.startsWith('diagram: "2"\nkind: tree\n'), id);
    assert.equal(read(out.path), expected, id);
    assert.equal(out.size, Buffer.byteLength(expected));
    assert.equal(
      out.view,
      `http://127.0.0.1:6180/#d/new/${id}.yaml&canvas=only`,
    );
    // Whatever the switch says, the only warning a starter may carry is "not drawn yet".
    assert.deepEqual(
      out.warnings.filter((w) => w.code !== "kind-not-implemented"),
      [],
      id,
    );
  }
});

test("the base's tree starters are there whichever pack is active", () => {
  for (const id of BASE_IDS) assert.ok(IDS.includes(id), id);
});

test("an unknown tree starter is refused, names the kind, and lists every shipped one", async () => {
  await assert.rejects(
    create({ path: "new/nope.yaml", kind: "tree", starter: "nope" }),
    (error) => {
      assert.ok(
        error.message.includes(
          'starter "nope" is not a starter for kind "tree"; available: ',
        ),
        error.message,
      );
      for (const id of IDS) assert.ok(error.message.includes(id), id);
      return true;
    },
  );
  assert.ok(!fs.existsSync(path.join(ws, "new/nope.yaml")));
});
