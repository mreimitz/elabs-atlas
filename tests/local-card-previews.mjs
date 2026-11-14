/** Actual local card drawings in an isolated application; shared user files are never written. */
/* global localStorage, document */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { PACK_INIT_SCRIPT, themeValue } from "./pack-values.mjs";
const root = process.cwd();
const sandbox = await mkdtemp(path.join(tmpdir(), "atlas-card-previews-"));
const evidence = process.env.UI_EVIDENCE ?? "/tmp/atlas-local-card-previews";
const port = Number(process.env.REVIEW_PORT ?? 5199);
const base = `http://localhost:${port}`;
const fixtures = {
  architecture: "examples/lakehouse-aws.yaml",
  marketecture: "starters/marketecture/stack.yaml",
  tree: "starters/tree/capability-tree.yaml",
  erd: "starters/erd/data-model.yaml",
  process: "starters/process/approval.yaml",
  sequence: "starters/sequence/request-response.yaml",
};
const results = [],
  errors = [],
  writes = [];
let browser,
  server,
  log = "";
try {
  await mkdir(evidence, { recursive: true });
  for (const name of [
    "src",
    "server",
    "scripts",
    "schema",
    "public",
    "workspace",
    "catalog",
    "patches",
    "index.html",
    "package.json",
    "vite.config.ts",
    "tsconfig.json",
  ]) {
    await cp(path.join(root, name), path.join(sandbox, name), {
      recursive: true,
    });
  }
  await symlink(
    path.join(root, "node_modules"),
    path.join(sandbox, "node_modules"),
    "dir",
  );
  const config = path.join(sandbox, "vite.config.ts");
  await writeFile(
    config,
    (await readFile(config, "utf8"))
      .replace(
        'cacheDir: "node_modules/.vite-atlas"',
        'cacheDir: ".evidence/node_modules/.vite-atlas"',
      )
      .replace(
        "plugins:",
        `server: { fs: { allow: ${JSON.stringify([sandbox, await realpath(sandbox), root])} } }, plugins:`,
      ),
  );
  await mkdir(path.join(sandbox, "workspace", "card-proof"));
  for (const [kind, file] of Object.entries(fixtures)) {
    const source = await readFile(path.join(root, "workspace", file), "utf8");
    await writeFile(
      path.join(sandbox, "workspace", "card-proof", `${kind}.yaml`),
      source.replace(/^title:.*$/m, `title: Card preview ${kind}`),
    );
  }
  server = spawn(
    process.execPath,
    [
      path.join(root, "node_modules/vite/bin/vite.js"),
      "--host",
      "localhost",
      "--port",
      String(port),
      "--strictPort",
    ],
    { cwd: sandbox },
  );
  server.stdout.on("data", (chunk) => {
    log += chunk;
  });
  server.stderr.on("data", (chunk) => {
    log += chunk;
  });
  for (let i = 0; i < 150; i++) {
    if (server.exitCode !== null) throw Error(log);
    try {
      if ((await fetch(`${base}/api/session`)).ok) break;
    } catch {
      /* Starting. */
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  browser = await chromium.launch();
  for (const theme of ["light", "dark"])
    for (const width of [500, 1440]) {
      const context = await browser.newContext({
        viewport: { width, height: 1075 },
      });
      await context.addInitScript(PACK_INIT_SCRIPT);
      await context.addInitScript(
        (theme) =>
          localStorage.setItem(
            globalThis.__atlasPack.preferenceKey,
            theme === "dark"
              ? globalThis.__atlasPack.dark
              : globalThis.__atlasPack.light,
          ),
        theme,
      );
      const page = await context.newPage();
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("request", (request) => {
        if (
          request.url().includes("/api/workspace/") &&
          !["GET", "HEAD"].includes(request.method())
        )
          writes.push({ url: request.url(), method: request.method() });
      });
      await page.goto(`${base}/#home&collection=diagrams&folder=card-proof`);
      await expect
        .poll(() => page.evaluate(() => document.documentElement.dataset.theme))
        .toBe(themeValue(theme));
      for (const kind of Object.keys(fixtures)) {
        const card = page
          .locator('[data-slot="browser-result"]')
          .filter({ hasText: `Card preview ${kind}` });
        await card.scrollIntoViewIfNeeded();
        const canvas = card.locator('[data-slot="component-preview-canvas"]');
        await expect(canvas).toHaveAttribute("data-ready", "true", {
          timeout: 60000,
        });
        await page.waitForTimeout(300);
        const count = await canvas.locator(".react-flow__node").count();
        assert.ok(count > 0, `${kind} contains actual nodes`);
        const edgeCount = await canvas.locator(".react-flow__edge").count();
        if (kind !== "marketecture")
          assert.ok(edgeCount > 0, `${kind} contains connections`);
        const bounds = await canvas.boundingBox();
        const nodeBounds = await canvas
          .locator(".react-flow__node")
          .evaluateAll((nodes) =>
            nodes.map((node) => {
              const { x, y, width, height } = node.getBoundingClientRect();
              return { x, y, width, height };
            }),
          );
        for (const node of nodeBounds) {
          assert.ok(
            node.x >= bounds.x - 2 &&
              node.y >= bounds.y - 2 &&
              node.x + node.width <= bounds.x + bounds.width + 2 &&
              node.y + node.height <= bounds.y + bounds.height + 2,
            `${kind} fits card`,
          );
        }
        await card.screenshot({
          path: path.join(evidence, `${theme}-${width}-${kind}.png`),
        });
        results.push({ theme, width, kind, nodes: count, edges: edgeCount });
      }
      await context.close();
    }
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  await writeFile(
    path.join(evidence, "results.json"),
    JSON.stringify({ results, errors, writes }, null, 2),
  );
  console.log(
    JSON.stringify({ cases: results.length, errors, writes, evidence }),
  );
} finally {
  await browser?.close();
  server?.kill();
  await rm(sandbox, { recursive: true, force: true });
}
