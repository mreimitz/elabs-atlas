/** Real MCP writes + browser refresh. Run in an isolated checkout; creates a throwaway DB. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";

/**
 * The active organization pack (`ATLAS_PACK`; the default pack when unset): its stored theme
 * names and the theme preference's storage key (`<theme.storagePrefix>-theme-preference`, as
 * src/themes/app-theme.ts builds it).
 */
const PACK = loadOrganizationPack({ log: null });
const SCHEMES = PACK.manifest.theme.schemes;
const THEME_PREFERENCE_KEY = `${PACK.manifest.theme.storagePrefix}-theme-preference`;
import {
  startDevManagedHarness,
  waitForHarnessEvent,
  stopDevManagedHarness,
} from "./helpers/managed-dev-harness.mjs";

const canvasOnly = process.env.ATLAS_TEST_CANVAS_ONLY === "1";
const out =
  process.env.ATLAS_EVIDENCE ?? ".local/evidence/playwright/managed-refresh";
mkdirSync(out, { recursive: true });
// The started server's output goes to server.log in the evidence directory.
const harness = process.env.ATLAS_TEST_ORIGIN
  ? null
  : startDevManagedHarness([], { logFile: join(out, "server.log") });
let browser;
const report = { checks: [], timings: [] };
try {
  const origin =
    process.env.ATLAS_TEST_ORIGIN ??
    (
      await waitForHarnessEvent(
        harness,
        (e) => e.event === "dev-managed-ready",
        "ready",
      )
    ).origin;
  browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}/#home`);
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.getByRole("button", { name: /Bea Author/ }).click();
  await expect(page.getByText("Welcome, Bea Author")).toBeVisible({
    timeout: 120000,
  });
  // Test credential stays in memory and belongs only to this disposable database.
  const secret = await page.evaluate(async () => {
    const { token } = await (await fetch("/api/auth/csrf")).json();
    const response = await fetch("/api/v1/me/api-keys", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
      body: JSON.stringify({ name: "Refresh regression", validity: "7d" }),
    });
    if (response.status !== 201) throw new Error(`key ${response.status}`);
    return (await response.json()).secret;
  });
  let rpc = 0;
  const call = async (name, args = {}) => {
    const response = await fetch(`${origin}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${secret}`,
        "MCP-Protocol-Version": "2025-11-25",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: ++rpc,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.ok(body.result && !body.result.isError, JSON.stringify(body));
    return JSON.parse(body.result.content[0].text);
  };
  const tree = await call("workspace_tree");
  const folder = tree.folders.find((f) => f.name === "Deployment designs");
  const yaml = (label) =>
    `diagram: "1"\ntitle: Refresh proof\nnodes:\n  - id: api\n    title: ${label}\n    type: service\n`;
  const created = await call("diagram_create", {
    folderId: folder.id,
    title: "Refresh proof",
    yaml: yaml("Initial label"),
    schemaVersion: "1",
  });
  const id = created.document.id;
  await page.goto(`${origin}/#m/doc/${id}${canvasOnly ? "&canvas=only" : ""}`);
  await expect(
    page.locator(".react-flow__node[data-id=api]", {
      hasText: "Initial label",
    }),
  ).toBeVisible({ timeout: 60000 });
  await page.evaluate(() => {
    window.__refreshProof = "same page";
  });
  const write = async (label) => {
    const read = await call("diagram_read", { documentId: id });
    return call("diagram_write", {
      documentId: id,
      etag: read.etag,
      expectedRevisionId: read.revision.id,
      yaml: yaml(label),
      schemaVersion: "1",
    });
  };
  for (const [theme, width, label] of [
    ["light", 1440, "Light MCP update"],
    ["dark", 1440, "Dark MCP update"],
    ["dark", 390, "Phone MCP update"],
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(
      ([key, value]) => {
        localStorage.setItem(key, value);
        window.dispatchEvent(
          new StorageEvent("storage", { key, newValue: value }),
        );
      },
      [THEME_PREFERENCE_KEY, SCHEMES[theme]],
    );
    if (theme === "dark") {
      // Theme preference is read at bootstrap; a reload here precedes the MCP write under test.
      await page.reload();
      await expect(page.locator(".react-flow__node[data-id=api]")).toBeVisible({
        timeout: 30000,
      });
      await page.evaluate(() => {
        window.__refreshProof = "same page";
      });
    }
    const before = Date.now();
    await write(label);
    await expect(
      page.locator(".react-flow__node[data-id=api]", { hasText: label }),
    ).toBeVisible({ timeout: 5000 });
    const elapsed = Date.now() - before;
    assert.equal(await page.evaluate(() => window.__refreshProof), "same page");
    assert.equal(
      await page.locator("html").getAttribute("data-theme"),
      SCHEMES[theme],
    );
    if (canvasOnly) {
      await expect(
        page.locator(
          '[data-slot="diagram-toolbar"], [data-slot="diagram-title"], [data-slot="canvas-navigation"], [data-slot="diagram-legend"], [role="tablist"], .react-flow__minimap',
        ),
      ).toHaveCount(0);
      assert.deepEqual(
        await page.locator('[data-slot="canvas-only-workspace"]').boundingBox(),
        { x: 0, y: 0, width, height: 900 },
      );
      await page.keyboard.press("e");
      await page.keyboard.press("p");
      await page.keyboard.press("Escape");
      assert.ok(page.url().endsWith("&canvas=only"));
    }
    report.timings.push({ theme, width, ms: elapsed });
    await expect(
      page.locator(
        '[data-lens-pane="technical"] [inert], [data-lens-pane="technical"] [data-entering]',
      ),
    ).toHaveCount(0, { timeout: 30000 });
    await page.screenshot({ path: `${out}/${theme}-${width}.png` });
  }
  report.checks.push(
    "MCP saves update the canvas within five seconds in Light, Dark and phone widths without a reload",
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  if (canvasOnly) {
    await page.goto(`${origin}/#m/doc/${id}`);
    report.checks.push(
      "Managed canvas-only previews fill the viewport with no chrome; normal URL restores editing",
    );
  }
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.locator(".monaco-editor textarea").first()).toBeVisible();
  await write("Clean editor update");
  await expect(
    page.locator(".react-flow__node[data-id=api]", {
      hasText: "Clean editor update",
    }),
  ).toBeVisible({ timeout: 5000 });
  await expect(page.locator(".monaco-editor").first()).toContainText(
    "Clean editor update",
  );
  report.checks.push("Clean edit mode updates both YAML and canvas");
  // Block saves to leave genuine unsaved browser text while a remote writer changes the head.
  await page.route(`**/api/v1/documents/${id}/revisions`, (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue(),
  );
  await page.locator(".monaco-editor textarea").first().focus();
  await page.keyboard.press(
    process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End",
  );
  await page.keyboard.insertText("\n# My unsaved note\n");
  await write("Conflicting MCP update");
  await expect(
    page.getByText("Someone else saved this diagram while you were editing", {
      exact: true,
    }),
  ).toBeVisible({ timeout: 5000 });
  await expect(page.locator(".monaco-editor").first()).toContainText(
    "My unsaved note",
  );
  await page.screenshot({ path: `${out}/conflict.png` });
  await page.getByRole("button", { name: "Use theirs", exact: true }).click();
  await expect(
    page.locator(".react-flow__node[data-id=api]", {
      hasText: "Conflicting MCP update",
    }),
  ).toBeVisible();
  report.checks.push(
    "Unsaved text survives; Use theirs applies the external revision",
  );
  await page.unrouteAll();
  await page.context().setOffline(true);
  await write("Recovered MCP update");
  await new Promise((resolve) => setTimeout(resolve, 1300));
  await page.context().setOffline(false);
  await expect(
    page.locator(".react-flow__node[data-id=api]", {
      hasText: "Recovered MCP update",
    }),
  ).toBeVisible({ timeout: 8000 });
  report.checks.push("A temporary connection loss recovers without reloading");
  assert.deepEqual(errors, []);
  report.checks.push("No uncaught browser errors");
  console.log(JSON.stringify(report));
} catch (error) {
  report.error = String(error.stack ?? error);
  const failedPage = browser?.contexts()[0]?.pages()[0];
  if (failedPage) {
    await failedPage.screenshot({ path: `${out}/failure.png` });
    writeFileSync(
      `${out}/failure.txt`,
      await failedPage.locator("body").innerText(),
    );
  }
  throw error;
} finally {
  writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
  await browser?.close();
  if (harness) await stopDevManagedHarness(harness);
}
