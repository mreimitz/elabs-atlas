/**
 * DG-147 check 3, in a real browser: the hosted section action reads nothing before its dialog
 * opens, opens from the keyboard, shows the section, closes on Esc with focus back on the
 * action, and shows byte-identical dialogs for an unknown (404) and an unreadable (403)
 * document. It starts its own Vite server on port 5196 + the local testPortOffset (ATLAS_TEST_PORT) over a harness page,
 * answers the document reads with page routes, and writes no workspace or catalog file.
 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";
import {
  documentBody,
  errorBody,
  revision,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import { publishedBody } from "./helpers/managed-ui-collab-fixtures.mjs";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// The active pack's app theme names.
const APP_THEMES = loadOrganizationPack({ root }).manifest.theme.schemes;
const port = Number(process.env.ATLAS_TEST_PORT ?? testPort(5196));
const out =
  process.env.ATLAS_EVIDENCE ??
  ".local/evidence/playwright/document-section-link";
await mkdir(out, { recursive: true });
const server = await createServer({
  root,
  configFile: false,
  logLevel: "error",
  plugins: [react(), atlasPack(), tailwindcss()],
  server: { host: "127.0.0.1", port, strictPort: true },
});
await server.listen();
const harness = `http://127.0.0.1:${port}/scripts/tests/helpers/document-section-link-harness.html`;

const text = (marker) =>
  [
    "---",
    "kind: note",
    "---",
    "# Guide {#guide}",
    "",
    "Guide intro words.",
    "",
    "## Setup {#setup}",
    "",
    `Setup ${marker} words.`,
    "",
    "## Later {#later}",
    "",
    "Later words.",
    "",
  ].join("\n");

const PUBLISHED = uuid(1801);
const AUTHORED = uuid(1802);
const UNKNOWN = uuid(1803);
const UNREADABLE = uuid(1804);
const head = uuid(1805);
const V1 = "/api/v1/documents";
const json = (status, body, headers = {}) => ({
  status,
  contentType: "application/json",
  headers,
  body: JSON.stringify(body),
});
const routes = {
  [`${V1}/${PUBLISHED}`]: () => json(404, errorBody("not-found")),
  [`${V1}/${PUBLISHED}/published`]: () =>
    json(
      200,
      publishedBody({
        id: PUBLISHED,
        kind: "doc",
        title: "Platform guide",
        yaml: text("PUBLISHED"),
      }),
    ),
  [`${V1}/${AUTHORED}`]: () =>
    json(
      200,
      documentBody({
        id: AUTHORED,
        kind: "doc",
        title: "Draft guide",
        headRevisionId: head,
      }),
      { ETag: '"4"' },
    ),
  [`${V1}/${AUTHORED}/revisions/${head}`]: () =>
    json(
      200,
      revision({ id: head, documentId: AUTHORED, yaml: text("DRAFT") }),
    ),
  [`${V1}/${UNKNOWN}`]: () => json(404, errorBody("not-found")),
  [`${V1}/${UNKNOWN}/published`]: () => json(404, errorBody("not-found")),
  [`${V1}/${UNREADABLE}`]: () => json(403, errorBody("forbidden")),
  [`${V1}/${UNREADABLE}/published`]: () => json(403, errorBody("forbidden")),
};

const browser = await chromium.launch();
const report = [];
let failed = false;
const errors = [];

/** A fresh page on the harness for one link, with its document reads recorded. */
async function openHarness(query, { width = 1200, scheme = "light" } = {}) {
  const page = await browser.newPage({
    viewport: { width, height: 900 },
    colorScheme: scheme,
    reducedMotion: "reduce",
  });
  page.on("pageerror", (error) => errors.push(error.message));
  const reads = [];
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    reads.push(`${route.request().method()} ${path}`);
    const answer = routes[path];
    return answer ? route.fulfill(answer()) : route.fulfill(json(404, {}));
  });
  await page.goto(
    `${harness}?${new URLSearchParams({ theme: APP_THEMES[scheme], ...query })}`,
  );
  const action = page.locator('[data-slot="document-section-action"]');
  await expect(action).toBeVisible({ timeout: 30000 });
  return { page, reads, action };
}

const dialogOf = (page) =>
  page.locator('[data-slot="document-section-dialog"]');

try {
  // A reader of the publication: nothing read before open; the keyboard opens it; Esc closes it.
  {
    const { page, reads, action } = await openHarness({
      doc: PUBLISHED,
      section: "setup",
    });
    await page.waitForTimeout(500);
    assert.deepEqual(reads, [], "no request before the dialog opens");
    await action.focus();
    await page.keyboard.press("Enter");
    const dialog = dialogOf(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Setup" })).toBeVisible();
    await expect(dialog).toContainText("Setup PUBLISHED words.");
    await expect(dialog).not.toContainText("Guide intro words.");
    await expect(dialog).not.toContainText("Later words.");
    await expect(dialog.getByRole("heading", { level: 2 })).toHaveText(
      "Platform guide",
    );
    const open = dialog.getByRole("link", { name: "Open document" });
    assert.equal(
      await open.getAttribute("href"),
      `#m/doc/${PUBLISHED}&section=setup`,
    );
    assert.ok(reads.includes(`GET ${V1}/${PUBLISHED}/published`));
    assert.ok(!reads.some((read) => read.includes("/revisions/")));
    await page.screenshot({ path: `${out}/published-light.png` });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    // Radix returns focus just after the dialog unmounts: wait for it, do not sample it.
    await expect(action).toBeFocused();
    report.push(
      "publication: no read before open; Enter opens; Esc closes; focus back",
    );
    await page.close();
  }
  // An author: the head is read, not the publication; Close also hands focus back.
  {
    const { page, reads, action } = await openHarness(
      { doc: AUTHORED, section: "setup" },
      { width: 390, scheme: "dark" },
    );
    await action.click();
    const dialog = dialogOf(page);
    await expect(dialog).toContainText("Setup DRAFT words.");
    assert.ok(!reads.some((read) => read.endsWith("/published")));
    await page.screenshot({ path: `${out}/draft-dark-390.png` });
    await dialog.getByRole("button", { name: "Close" }).first().click();
    await expect(dialog).toHaveCount(0);
    await expect(action).toBeFocused();
    report.push("author: head read; Close hands focus back (390 px, dark)");
    await page.close();
  }
  // Unknown (404) and unreadable (403): one dialog, byte for byte.
  const failures = [];
  for (const doc of [UNKNOWN, UNREADABLE]) {
    const { page, action } = await openHarness({ doc, section: "setup" });
    await action.click();
    const dialog = dialogOf(page);
    await expect(dialog).toContainText(
      "The linked section could not be opened.",
    );
    failures.push(await dialog.evaluate((element) => element.outerHTML));
    await page.close();
  }
  assert.equal(failures[0], failures[1], "404 and 403 dialogs are identical");
  for (const id of [UNKNOWN, UNREADABLE]) assert.ok(!failures[0].includes(id));
  report.push("404 and 403: identical dialog markup");
  // A section the document does not hold.
  {
    const { page, action } = await openHarness({
      doc: PUBLISHED,
      section: "absent",
    });
    await action.click();
    const dialog = dialogOf(page);
    await expect(dialog).toContainText(
      "The linked section is not in its document.",
    );
    await expect(dialog).not.toContainText("Platform guide");
    await expect(
      dialog.getByRole("link", { name: "Open document" }),
    ).toHaveCount(0);
    report.push("missing section: fixed line, no title, no Open document");
    await page.close();
  }
  assert.deepEqual(errors, [], "no page errors");
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await browser.close();
  await server.close();
}
for (const line of report) console.log(`ok - ${line}`);
if (failed) process.exit(1);
console.log("document-section-link browser check passed");
