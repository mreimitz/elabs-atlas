/**
 * DG-94 P4b - MCP diagram_create({ kind: "process", starter }) with the shipped starters.
 *
 * Same temp-workspace approach as mcp-kind-tools.test.mjs: a copy of `server/` beside a
 * temporary `workspace/` that holds a copy of the real `workspace/starters/process/` files, so
 * the real fs safety code and the real starter files run and the real workspace is untouched.
 *
 * The temp folder is registered for cleanup the moment it exists. `node_modules` is linked by
 * its real path (a worktree's may itself be a symlink); when packages cannot be resolved the
 * tests skip with a message instead of crashing and leaving the folder behind.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-mcp-proc-"));
let server = null;
after(async () => {
  await server?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

let skip = false;
let workspaceTools;
let ctx;
let IMPLEMENTED_KINDS;
const ws = path.join(tmp, "workspace");
const startersDir = path.join(root, "workspace/starters/process");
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
  fs.cpSync(startersDir, path.join(ws, "starters/process"), {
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
    origin: "http://127.0.0.1:5180",
  };
  ({ IMPLEMENTED_KINDS } = await server.ssrLoadModule(
    "/src/spec/dialect/types.ts",
  ));
} catch (error) {
  skip = `packages cannot be resolved from this checkout (${error.message}); run pnpm install`;
}
const opts = { skip };

const create = (args) =>
  workspaceTools.find((t) => t.name === "diagram_create").handler(args, ctx);
const read = (rel) => fs.readFileSync(path.join(ws, rel), "utf8");
const IDS = ["approval", "blank", "sales-handoff", "swimlanes"];
const META = /^# starter-(label|summary):.*\n/gm;

/** Runs with the process switch on; pushes only when absent and removes only what it pushed. */
async function withProcessDrawn(run) {
  const pushed = !IMPLEMENTED_KINDS.includes("process");
  if (pushed) IMPLEMENTED_KINDS.push("process");
  try {
    await run();
  } finally {
    if (pushed)
      IMPLEMENTED_KINDS.splice(IMPLEMENTED_KINDS.indexOf("process"), 1);
  }
}

test(
  "with process drawing switched on, every starter is written with no warning at all",
  opts,
  async () => {
    await withProcessDrawn(async () => {
      for (const id of IDS) {
        const out = await create({
          path: `on/${id}.yaml`,
          kind: "process",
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
  },
);

test(
  "diagram_create writes each process starter without its metadata and returns a view URL",
  opts,
  async () => {
    for (const id of IDS) {
      const out = await create({
        path: `new/${id}.yaml`,
        kind: "process",
        starter: id,
      });
      const source = fs.readFileSync(
        path.join(startersDir, `${id}.yaml`),
        "utf8",
      );
      const expected = source.replace(META, "");
      assert.ok(expected.startsWith('diagram: "2"\nkind: process\n'), id);
      assert.equal(read(out.path), expected, id);
      assert.equal(out.size, Buffer.byteLength(expected));
      assert.equal(
        out.view,
        `http://127.0.0.1:5180/#d/new/${id}.yaml&canvas=only`,
      );
      // Whatever the switch says, the only warning a starter may carry is "not drawn yet".
      assert.deepEqual(
        out.warnings.filter((w) => w.code !== "kind-not-implemented"),
        [],
        id,
      );
    }
  },
);

test(
  "an unknown process starter is refused, names the kind, and lists the four shipped ones",
  opts,
  async () => {
    await assert.rejects(
      create({ path: "new/nope.yaml", kind: "process", starter: "nope" }),
      (error) => {
        assert.ok(
          error.message.includes(
            'starter "nope" is not a starter for kind "process"; available: ',
          ),
          error.message,
        );
        for (const id of IDS) assert.ok(error.message.includes(id), id);
        return true;
      },
    );
    assert.ok(!fs.existsSync(path.join(ws, "new/nope.yaml")));
  },
);
