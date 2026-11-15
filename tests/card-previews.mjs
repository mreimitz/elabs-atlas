/** Read-only card proof against saved managed documents. */
/* global localStorage, fetch, getComputedStyle */
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { THEMES, THEME_PREFERENCE_KEY } from "./pack-values.mjs";
import { localSettings } from "../server/local-settings.mjs";
const manifest = JSON.parse(
  await readFile(process.env.REVIEW_MANIFEST, "utf8"),
);
const out = process.env.UI_EVIDENCE;
const base =
  process.env.DIAGRAM_URL ?? `http://localhost:${localSettings().dockerPort}`;
const featuredId = process.env.FEATURED_DOCUMENT_ID;
assert.ok(
  featuredId,
  "Provide another saved document for the featured Home card.",
);
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const results = [],
  errors = [],
  writes = [],
  localReads = [];
try {
  for (const theme of THEMES) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
      reducedMotion: "reduce",
    });
    await context.addInitScript(
      ([key, value]) => localStorage.setItem(key, value),
      [THEME_PREFERENCE_KEY, theme],
    );
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      if (
        ["POST", "PUT", "PATCH", "DELETE"].includes(r.method()) &&
        /\/api\/v1\/documents(?:\/|\?)/.test(r.url())
      )
        writes.push(r.url());
      if (/\/api\/(workspace|components)(?:\/|\?)/.test(r.url()))
        localReads.push(r.url());
    });
    // Opening existing documents establishes genuine account-scoped recents, without edits.
    for (const entry of manifest) {
      await page.goto(`${base}/#m/doc/${entry.documentId}`);
      await expect(
        page.locator('[data-slot="diagram-title"]:visible'),
      ).toContainText(entry.title.split("—").at(-1).trim(), { timeout: 30000 });
    }
    // Home excludes its featured document from the recent cards. Feature another saved
    // diagram so every reviewed kind remains in the card collection.
    const featuredTitle = await page.evaluate(async (id) => {
      const document = await (await fetch(`/api/v1/documents/${id}`)).json();
      return document.title;
    }, featuredId);
    await page.goto(`${base}/#m/doc/${featuredId}`);
    await expect(
      page.locator('[data-slot="document-tab"][data-active="true"]'),
    ).toContainText(featuredTitle, { timeout: 30000 });
    await expect(
      page.locator('[data-slot="diagram-title"]:visible'),
    ).toContainText(featuredTitle.split("—").at(-1).trim(), { timeout: 30000 });
    await page.goto(`${base}/#home`);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    for (const width of [500, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const entry of manifest) {
        const card = page.locator(
          `[data-slot="browser-result"][data-resource-id="${entry.documentId}"]`,
        );
        await card.scrollIntoViewIfNeeded();
        const preview = card.locator('[data-slot="component-preview-canvas"]');
        await expect(preview).toHaveAttribute("data-ready", "true", {
          timeout: 30000,
        });
        await expect(
          card.locator('[data-slot="fingerprint-cover"]'),
        ).toHaveCount(0);
        await expect(
          preview.locator(".react-flow__node:visible").first(),
        ).toBeVisible();
        const drawing = await preview.evaluate((el) => {
          const frame = el.getBoundingClientRect();
          const rect = (r) => ({
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
          });
          const nodes = [...el.querySelectorAll(".react-flow__node")]
            .filter(
              (n) =>
                getComputedStyle(n).display !== "none" &&
                getComputedStyle(n).visibility !== "hidden",
            )
            .map((n) => ({
              id: n.dataset.id,
              ...rect(n.getBoundingClientRect()),
            }));
          const edges = [...el.querySelectorAll(".react-flow__edge-path")].map(
            (n) => rect(n.getBoundingClientRect()),
          );
          return {
            frame: rect(frame),
            nodes,
            edges,
            inert: !!el.querySelector("[inert]"),
          };
        });
        assert.ok(drawing.nodes.length > 0, `${entry.kind}: real nodes`);
        assert.ok(drawing.inert, "preview must remain noninteractive");
        if (entry.kind !== "marketecture")
          assert.ok(
            drawing.edges.length > 0,
            `${entry.kind}: real connections`,
          );
        for (const box of [...drawing.nodes, ...drawing.edges]) {
          assert.ok(
            box.x >= drawing.frame.x - 2 &&
              box.y >= drawing.frame.y - 2 &&
              box.x + box.width <= drawing.frame.x + drawing.frame.width + 2 &&
              box.y + box.height <= drawing.frame.y + drawing.frame.height + 2,
            `${entry.kind} ${width}: complete drawing inside card ${JSON.stringify(box)}`,
          );
        }
        await card.screenshot({
          path: `${out}/${entry.kind}-${theme}-${width}.png`,
        });
        results.push({
          kind: entry.kind,
          theme,
          width,
          nodes: drawing.nodes.length,
          edges: drawing.edges.length,
          contained: true,
        });
      }
    }
    for (const entry of manifest) {
      const saved = await page.evaluate(async (id) => {
        const doc = await (await fetch(`/api/v1/documents/${id}`)).json();
        const rev = await (
          await fetch(`/api/v1/documents/${id}/revisions/${doc.headRevisionId}`)
        ).json();
        return { head: doc.headRevisionId, hash: rev.contentHash };
      }, entry.documentId);
      assert.equal(saved.head, entry.headRevisionId);
      assert.equal(saved.hash, entry.contentHash);
    }
    await context.close();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  assert.deepEqual(localReads, []);
  await writeFile(
    `${out}/results.json`,
    JSON.stringify({ results, errors, writes, localReads }, null, 2),
  );
  console.log(
    `${results.length} card previews passed; no errors, writes or local API reads.`,
  );
} finally {
  await browser.close();
}
