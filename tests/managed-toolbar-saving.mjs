/** Browser-only save responses; all server mutations are intercepted, never forwarded. */
/* global fetch, localStorage */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import {
  DARK_THEME,
  LIGHT_THEME,
  THEME_PREFERENCE_KEY,
} from "./pack-values.mjs";
const base = process.env.DIAGRAM_URL;
const id = process.env.REVIEW_DOCUMENT_ID;
const out = process.env.UI_EVIDENCE;
assert.ok(base && id && out);
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const results = [];
try {
  for (const [theme, width] of [
    [LIGHT_THEME, 1440],
    [DARK_THEME, 500],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height: 1000 },
      reducedMotion: "reduce",
    });
    await context.addInitScript(
      ([key, value]) => localStorage.setItem(key, value),
      [THEME_PREFERENCE_KEY, theme],
    );
    const page = await context.newPage();
    const errors = [],
      unexpected = [],
      waiting = [];
    let head,
      document,
      saves = 0;
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/api/**", async (route) => {
      const req = route.request();
      if (req.method() === "GET" && document && head && saves > 0) {
        const pathname = new URL(req.url()).pathname;
        if (pathname === `/api/v1/documents/${id}`)
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            headers: { ETag: '"preview-proof"' },
            body: JSON.stringify({ ...document, headRevisionId: head.id }),
          });
        if (pathname === `/api/v1/documents/${id}/revisions/${head.id}`)
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(head),
          });
      }
      if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method()))
        return route.continue();
      if (
        req.method() !== "POST" ||
        !req.url().endsWith(`/api/v1/documents/${id}/revisions`)
      ) {
        unexpected.push(req.url());
        return route.abort();
      }
      saves++;
      const payload = req.postDataJSON();
      const result = await new Promise((resolve) => waiting.push(resolve));
      if (result === "fail")
        return route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: "Temporary test failure",
            code: "unavailable",
            requestId: "test",
          }),
        });
      head = {
        ...head,
        id: randomUUID(),
        parentRevisionId: head.id,
        yaml: payload.yaml,
        contentHash: `sha256:${createHash("sha256").update(payload.yaml).digest("hex")}`,
        createdAt: new Date().toISOString(),
      };
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        headers: { ETag: '"preview-proof"' },
        body: JSON.stringify(head),
      });
    });
    if (process.env.AUTH_ORIGIN) {
      await page.goto(process.env.AUTH_ORIGIN);
      await expect(
        page.locator('[data-slot="sidebar-header"]:visible'),
      ).toBeVisible({ timeout: 30000 });
    }
    await page.goto(`${base}/#m/doc/${id}`);
    await expect(
      page.getByRole("button", { name: "Edit", exact: true }),
    ).toBeEnabled({ timeout: 60000 });
    const baseline = await page.evaluate(async (id) => {
      const doc = await (await fetch(`/api/v1/documents/${id}`)).json();
      const head = await (
        await fetch(`/api/v1/documents/${id}/revisions/${doc.headRevisionId}`)
      ).json();
      return { doc, head };
    }, id);
    head = baseline.head;
    document = baseline.doc;
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const input = page.locator(".monaco-editor textarea").first();
    await expect(input).toBeVisible({ timeout: 60000 });
    const append = async (suffix) => {
      await input.focus();
      await page.keyboard.press(
        process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End",
      );
      await page.keyboard.press("End");
      await page.keyboard.insertText(`\n# ${suffix}\n`);
    };
    await append("First pending save");
    const saving = page.getByRole("button", { name: "Saving…", exact: true });
    await expect(saving).toBeDisabled();
    await expect.poll(() => waiting.length).toBe(1);
    await input.evaluate((el) => el.blur());
    await page.keyboard.press("e");
    await page.keyboard.press("Escape");
    await expect(saving).toBeDisabled();
    await expect(input).toBeVisible();
    await append("Newer edit while saving");
    waiting.shift()("ok");
    await expect
      .poll(
        async () => ({
          count: waiting.length,
          status: await page
            .locator('[data-slot="managed-save-status"]')
            .allTextContents(),
        }),
        { timeout: 15000 },
      )
      .toMatchObject({ count: 1 })
      .catch(async (error) => {
        console.log(
          await page
            .locator('[data-slot="managed-save-status"]')
            .allTextContents(),
          await page.getByRole("alert").allTextContents(),
        );
        throw error;
      });
    await expect(saving).toBeDisabled();
    await saving.screenshot({ path: `${out}/saving-${theme}.png` });
    waiting.shift()("ok");
    await expect(
      page.getByRole("button", { name: "Done", exact: true }),
    ).toBeEnabled();
    await expect(page.locator('[data-slot="managed-save-status"]')).toHaveCount(
      0,
    );
    await append("Failed save retained");
    await expect.poll(() => waiting.length).toBe(1);
    waiting.shift()("fail");
    await expect(
      page.locator('[data-slot="managed-save-status"]'),
    ).toContainText("Not saved");
    await expect(
      page.getByRole("button", { name: "Done", exact: true }),
    ).toBeEnabled();
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await expect.poll(() => waiting.length).toBe(1);
    await expect(saving).toBeDisabled();
    waiting.shift()("ok");
    await expect(
      page.getByRole("button", { name: "Done", exact: true }),
    ).toBeEnabled();
    // APIRequestContext bypasses browser response mocks: the real server must be unchanged.
    const serverDoc = await (
      await context.request.get(`${base}/api/v1/documents/${id}`)
    ).json();
    const serverHead = await (
      await context.request.get(
        `${base}/api/v1/documents/${id}/revisions/${serverDoc.headRevisionId}`,
      )
    ).json();
    assert.equal(serverHead.id, baseline.head.id);
    assert.equal(serverHead.contentHash, baseline.head.contentHash);
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpected, []);
    results.push({
      theme,
      width,
      saves,
      debounce: true,
      inflight: true,
      newerEdits: true,
      keyboardGuard: true,
      errorRecovery: true,
      serverRevisionUnchanged: true,
      errors,
    });
    await context.close();
  }
  await writeFile(`${out}/results.json`, JSON.stringify(results, null, 2));
  console.log(
    "Two managed autosave UI cases passed with intercepted writes; server revisions unchanged.",
  );
} finally {
  await browser.close();
}
