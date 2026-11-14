/** Autosave toolbar state in an isolated application; shared user files are never written. */
/* global localStorage */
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
import { PACK_INIT_SCRIPT } from "./pack-values.mjs";
const root = process.cwd();
const sandbox = await mkdtemp(path.join(tmpdir(), "atlas-toolbar-saving-"));
const evidence = process.env.UI_EVIDENCE ?? "/tmp/atlas-toolbar-saving";
const port = Number(process.env.REVIEW_PORT ?? 5201);
const base = `http://localhost:${port}`;
const fixture = "toolbar-saving.yaml";
const original =
  'diagram: "1"\ntitle: Saving proof\nnodes:\n  - { id: api, title: API }\n';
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
  await writeFile(path.join(sandbox, "workspace", fixture), original);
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
  for (const [theme, width] of [
    ["light", 1440],
    ["dark", 500],
  ]) {
    await writeFile(path.join(sandbox, "workspace", fixture), original);
    const context = await browser.newContext({
      viewport: { width, height: 1000 },
    });
    await context.addInitScript(PACK_INIT_SCRIPT);
    await context.addInitScript((theme) => {
      localStorage.setItem(
        globalThis.__atlasPack.preferenceKey,
        theme === "dark"
          ? globalThis.__atlasPack.dark
          : globalThis.__atlasPack.light,
      );
    }, theme);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    let number = 0;
    const waiting = new Map();
    await page.route("**/api/workspace/file?**", async (route) => {
      if (route.request().method() !== "PUT") return route.continue();
      const call = ++number;
      writes.push({ theme, call, text: route.request().postData() });
      if (call <= 2) await new Promise((resolve) => waiting.set(call, resolve));
      if (call === 3)
        return route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: "Simulated temporary save failure",
            code: "unavailable",
          }),
        });
      return route.continue();
    });
    await page.goto(`${base}/#d/${fixture}`);
    await expect(
      page.getByRole("button", { name: "Edit", exact: true }),
    ).toBeVisible({ timeout: 60000 });
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Done", exact: true }),
    ).toBeEnabled();
    const change = async (text) =>
      page.evaluate(async (text) => {
        const { diagramActions } = await import("/src/state/diagram-store.ts");
        diagramActions.setText(text);
      }, text);
    const mode = () =>
      page.evaluate(async () => {
        const { currentMode } = await import("/src/shell/mode-store.ts");
        return currentMode();
      });
    const saving = page.getByRole("button", { name: "Saving…", exact: true });
    const first = original.replace("Saving proof", `Saving first ${theme}`);
    await change(first);
    await expect(saving).toBeDisabled();
    assert.equal(
      number,
      0,
      "Done disabled during debounce before a PUT starts",
    );
    await expect(saving).toHaveAttribute("aria-busy", "true");
    await expect(saving.locator("svg.animate-spin")).toHaveCount(1);
    await expect.poll(() => waiting.has(1)).toBe(true);
    await page.locator("body").click({ position: { x: width - 10, y: 300 } });
    await page.keyboard.press("e");
    await page.keyboard.press("Escape");
    assert.equal(await mode(), "edit", "keyboard cannot bypass disabled Done");
    const second = first.replace("first", "second");
    await change(second);
    waiting.get(1)();
    await expect
      .poll(
        async () =>
          (await readFile(path.join(sandbox, "workspace", fixture), "utf8")) ===
          first,
      )
      .toBe(true);
    await expect(saving).toBeDisabled();
    await expect.poll(() => waiting.has(2)).toBe(true);
    await expect(saving).toBeDisabled();
    await page.screenshot({
      path: path.join(evidence, `${theme}-${width}-saving.png`),
    });
    waiting.get(2)();
    const done = page.getByRole("button", { name: "Done", exact: true });
    await expect(done).toBeEnabled();
    assert.equal(
      await readFile(path.join(sandbox, "workspace", fixture), "utf8"),
      second,
    );
    await expect(
      page.getByText(/^Saved(?: ·.*)?$/, { exact: true }),
    ).toHaveCount(0);
    const failing = second.replace("second", "failed");
    await change(failing);
    await expect(saving).toBeDisabled();
    await expect(page.getByText("Not saved", { exact: true })).toBeVisible();
    await expect(done).toBeEnabled();
    assert.equal(await mode(), "edit", "failed save preserves editor");
    assert.equal(
      await readFile(path.join(sandbox, "workspace", fixture), "utf8"),
      second,
      "failed save preserves prior persisted revision",
    );
    const recovered = failing.replace("failed", "recovered");
    await change(recovered);
    await expect.poll(() => number).toBe(4);
    await expect(done).toBeEnabled();
    await expect(page.getByText("Not saved", { exact: true })).toHaveCount(0);
    assert.equal(
      await readFile(path.join(sandbox, "workspace", fixture), "utf8"),
      recovered,
    );
    await page.screenshot({
      path: path.join(evidence, `${theme}-${width}-saved.png`),
    });
    await done.click();
    assert.equal(await mode(), "view");
    results.push({
      theme,
      width,
      debounce: true,
      inFlight: true,
      newerEdits: true,
      keyboardGuard: true,
      failureRecovery: true,
      savedTextVerified: true,
    });
    await context.close();
  }
  assert.deepEqual(errors, []);
  await writeFile(
    path.join(evidence, "results.json"),
    JSON.stringify(
      { results, errors, writes, writesConfinedToTemporaryWorkspace: true },
      null,
      2,
    ),
  );
  console.log(
    JSON.stringify({
      cases: results.length,
      errors,
      writes: writes.length,
      evidence,
    }),
  );
} finally {
  await browser?.close();
  server?.kill();
  await rm(sandbox, { recursive: true, force: true });
}
