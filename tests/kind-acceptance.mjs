/* DG-91 acceptance (orchestrator), run from the root of an isolated checkout of integrated main.
 *   URL=http://localhost:5470 OUT=<dir> node tests/kind-acceptance.mjs
 * Expects workspace/_accept/a.yaml (an example, v1) and workspace/_accept/b.yaml (the same file
 * after `node scripts/upgrade-workspace.mjs --kind workspace/_accept/b.yaml`).
 */
/* global localStorage, document, process, console, fetch */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { THEME_PREFERENCE_KEY, themeValue } from "./pack-values.mjs";

const base = process.env.URL;
const out = process.env.OUT;
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const failures = [];
let passed = 0;

async function check(label, run) {
  try {
    await run();
    passed += 1;
    console.log(`ok   ${label}`);
  } catch (error) {
    failures.push(`${label}: ${error.message}`);
    console.log(`FAIL ${label} - ${String(error.message).split("\n")[0]}`);
  }
}

async function open(path, theme, lens, { nodes = true } = {}) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  await context.addInitScript(
    ([key, value]) => localStorage.setItem(key, value),
    [THEME_PREFERENCE_KEY, themeValue(theme)],
  );
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(
    `${base}/#d/${path}${lens === "visual" ? "&lens=visual" : ""}`,
  );
  await page.locator('[data-slot="diagram-title"]:visible').first().waitFor();
  if (nodes) await page.locator(".react-flow__node:visible").first().waitFor();
  await page.waitForTimeout(2500);
  const applied = await page.evaluate(() =>
    document.documentElement.getAttribute("data-theme"),
  );
  assert.equal(applied, themeValue(theme));
  return { context, page, errors };
}

const sha = (buffer) => createHash("sha256").update(buffer).digest("hex");

// 1. `dialect:upgrade --kind` leaves the picture pixel-identical (acceptance bullet 1).
const a = await readFile("workspace/_accept/a.yaml", "utf8");
const b = await readFile("workspace/_accept/b.yaml", "utf8");
await check("upgrade wrote diagram 2 + kind architecture", async () => {
  assert.match(b, /^diagram: "2"$/m);
  assert.match(b, /^kind: architecture$/m);
  assert.doesNotMatch(a, /^kind:/m);
});
for (const theme of ["light", "dark"]) {
  for (const lens of ["technical", "visual"]) {
    await check(`pixel-identical ${lens} ${theme}`, async () => {
      const shots = [];
      for (const path of ["_accept/a.yaml", "_accept/b.yaml"]) {
        const { context, page, errors } = await open(path, theme, lens);
        assert.equal(
          await page.locator('[data-slot="diagram-kind-badge"]').count(),
          0,
          "architecture shows no kind badge",
        );
        assert.equal(
          await page.locator('[data-slot="diagram-kind-notice"]').count(),
          0,
          "architecture shows no not-drawn notice",
        );
        const shot = await page
          .locator('[data-slot="canvas-shell"]:visible')
          .first()
          .screenshot();
        await writeFile(
          `${out}/upgrade-${lens}-${theme}-${path.includes("b.") ? "kind" : "v1"}.png`,
          shot,
        );
        shots.push(sha(shot));
        assert.deepEqual(errors, [], "no page errors");
        await context.close();
      }
      assert.equal(shots[0], shots[1], "canvas PNG bytes differ");
    });
  }
}

// 2. MCP diagram_create (acceptance bullet 3), through the running server's /mcp endpoint.
let rpcId = 0;
async function rpc(method, params) {
  const response = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  const text = await response.text();
  const json = text.startsWith("{")
    ? JSON.parse(text)
    : JSON.parse(
        text
          .split("\n")
          .find((l) => l.startsWith("data:"))
          .slice(5),
      );
  return json;
}
const call = (name, args) => rpc("tools/call", { name, arguments: args });
const errorText = (json) =>
  json.error?.message ??
  (json.result?.isError ? json.result.content?.[0]?.text : null);
const exists = (path) =>
  access(`workspace/${path}`).then(
    () => true,
    () => false,
  );

await rpc("initialize", {
  protocolVersion: "2025-03-26",
  capabilities: {},
  clientInfo: { name: "dg91-accept", version: "1" },
});
await check(
  "mcp refuses an unknown kind, positioned, writes nothing",
  async () => {
    const json = await call("diagram_create", {
      path: "_accept/bad-kind.yaml",
      kind: "gantt",
      starter: "blank",
    });
    const message = errorText(json);
    assert.ok(message, `expected an error, got ${JSON.stringify(json)}`);
    // The JSON-RPC argument check refuses an off-enum value before the handler runs: it names the
    // argument and lists the valid kinds rather than echoing the value.
    assert.match(message, /kind/);
    assert.match(message, /architecture/);
    assert.equal(await exists("_accept/bad-kind.yaml"), false);
    console.log(`     message: ${message}`);
  },
);
await check(
  "mcp refuses an unknown starter, positioned, writes nothing",
  async () => {
    const json = await call("diagram_create", {
      path: "_accept/bad-starter.yaml",
      starter: "nope",
    });
    const message = errorText(json);
    assert.ok(message, `expected an error, got ${JSON.stringify(json)}`);
    assert.match(message, /starter "nope"/);
    assert.match(message, /available: .*blank/);
    assert.equal(await exists("_accept/bad-starter.yaml"), false);
    console.log(`     message: ${message}`);
  },
);
await check("mcp writes the blank starter and the file opens", async () => {
  const json = await call("diagram_create", {
    path: "_accept/from-starter.yaml",
    kind: "architecture",
    starter: "blank",
  });
  assert.equal(errorText(json), null, JSON.stringify(json));
  const written = await readFile("workspace/_accept/from-starter.yaml", "utf8");
  assert.doesNotMatch(written, /starter-label|starter-summary/);
  assert.match(written, /^diagram: "1"$/m);
  assert.doesNotMatch(written, /^kind:/m);
  const payload = JSON.parse(json.result.content[0].text);
  assert.match(payload.view, /#v\/_accept\/from-starter\.yaml$/);
  console.log(`     written: ${JSON.stringify(written)}`);
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${base}/${payload.view.slice(payload.view.indexOf("#"))}`);
  await page
    .locator('[data-slot="canvas-shell"]:visible')
    .first()
    .waitFor({ timeout: 30000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/mcp-from-starter-open.png` });
  assert.deepEqual(errors, []);
  await context.close();
});

await browser.close();
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exitCode = 1;
}
