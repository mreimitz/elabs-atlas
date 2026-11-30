/**
 * DG-119 deliverable 119-B2: browser check of `labelMode: short` and `labelMode: numbered` in
 * the visual lens against the hosted mode, nothing mocked.
 *
 *   node tests/visual-label-mode.mjs [--origin <url>] [--evidence <dir>]
 *
 * Without --origin it starts `pnpm dev:managed --ephemeral --port 0 --json` (a throwaway
 * PostgreSQL container, temporary state; see scripts/tests/helpers/managed-dev-harness.mjs)
 * and signs in as Bea. For each mode it saves the answers-peers fixture with a root
 * `labelMode`, reads the technical lens's labels, switches to the visual lens (L) and
 * screenshots it, then checks: every visual label uses the mode; a cut short label and a
 * numbered label show their full text on hover and take keyboard focus; the visual numbers
 * are the technical lens's numbers for the same text; and the Interactive HTML export draws
 * the same visual labels offline. Exits 1 on any failure.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import {
  startDevManagedHarness,
  stopDevManagedHarness,
  waitForHarnessEvent,
} from "../scripts/tests/helpers/managed-dev-harness.mjs";
import { testFixturePath } from "../scripts/tests/helpers/dialect-fixtures.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const evidence = resolve(
  root,
  arg("--evidence") ?? ".local/evidence/visual-label-mode",
);
mkdirSync(evidence, { recursive: true });
const FIXTURE = readFileSync(
  testFixturePath("scripts/fixtures/layout-quality/answers-peers.yaml"),
  "utf8",
);
// One label long enough that `short` cuts it, so the hover card has text to show.
const LONG_LABEL = "Retrieved chunks from the knowledge base index";
const withMode = (mode) =>
  FIXTURE.replace(
    "kb-agent -> results: Retrieved chunks",
    `kb-agent -> results: ${LONG_LABEL}`,
  ).replace(/^direction: LR$/m, `direction: LR\nlabelMode: ${mode}`);
const SETTLE = 1500;
const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures.push(message);
};

const LABEL = '[data-slot="visual-flow-label-text"]';
const readVisual = (page) =>
  page.locator(LABEL).evaluateAll((els) =>
    els.map((el) => ({
      mode: el.getAttribute("data-label-mode"),
      text: el.textContent,
      full: el.getAttribute("data-full-label"),
      tag: el.tagName,
    })),
  );

async function checkVisual(page, mode, where) {
  await page.waitForSelector(LABEL, { timeout: 60000 });
  await page.waitForTimeout(SETTLE);
  await page.screenshot({ path: `${evidence}/${where}-${mode}-visual.png` });
  const labels = await readVisual(page);
  console.log(`${where} ${mode}: ${labels.length} visual labels`);
  for (const l of labels)
    console.log(
      `  [${l.mode}] ${JSON.stringify(l.text)} (full: ${JSON.stringify(l.full)})`,
    );
  check(labels.length > 0, `${where} ${mode}: visual labels drawn`);
  check(
    labels.every((l) => l.mode === mode),
    `${where} ${mode}: every visual label drawn as ${mode}`,
  );
  if (mode === "short")
    check(
      labels.every((l) => l.text.split("…")[0].length <= 2 * 16),
      `${where} short: at most two lines of 16 characters`,
    );
  const hidden = page.locator(`${LABEL}[data-full-label]`).first();
  if ((await hidden.count()) > 0) {
    const full = await hidden.getAttribute("data-full-label");
    await hidden.hover();
    const card = page.locator('[data-slot="edge-label-full"]').first();
    await card.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
    const shown = (await card.isVisible())
      ? (await card.textContent()).trim()
      : null;
    check(
      shown !== null && shown.endsWith(full),
      `${where} ${mode}: hover shows the full text (${JSON.stringify(shown)})`,
    );
    await page.screenshot({ path: `${evidence}/${where}-${mode}-hover.png` });
    await page.mouse.move(2, 2);
    await page.waitForTimeout(300);
    await hidden.focus();
    check(
      await hidden.evaluate((el) => el === document.activeElement),
      `${where} ${mode}: label takes keyboard focus`,
    );
  } else check(mode !== "numbered", `${where} ${mode}: a label hides text`);
  return labels;
}

let harness = null;
let browser = null;
try {
  let origin = arg("--origin");
  if (!origin) {
    harness = startDevManagedHarness();
    origin = (
      await waitForHarnessEvent(
        harness,
        (e) => e.event === "dev-managed-ready",
        "readiness",
      )
    ).origin;
  }
  browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
    acceptDownloads: true,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
  await page
    .getByRole("button", { name: /sign in/i })
    .click({ timeout: 120000 });
  await page.waitForURL(/\/api\/auth\/dev\/sign-in/);
  await page.getByRole("button", { name: /Bea Author/ }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/api/"));
  await page.getByText("Welcome, Bea Author").waitFor({ timeout: 120000 });

  const createDoc = async (title, yaml) => {
    const saved = await page.evaluate(
      async ({ yaml, title }) => {
        const j = async (path, init = {}) => {
          const r = await fetch(path, { credentials: "same-origin", ...init });
          return { status: r.status, body: await r.json().catch(() => null) };
        };
        const csrf = (await j("/api/auth/csrf")).body.token;
        const { items } = (await j("/api/v1/folders")).body;
        const folder = items.find((f) => f.name === "Deployment designs");
        return j("/api/v1/documents", {
          method: "POST",
          headers: { "X-CSRF-Token": csrf, "Content-Type": "application/json" },
          body: JSON.stringify({
            folderId: folder.id,
            title,
            kind: "diagram",
            yaml,
            schemaVersion: "1",
            dependencySelections: [],
          }),
        });
      },
      { yaml, title },
    );
    if (saved.status !== 201)
      throw new Error(`diagram not saved: ${JSON.stringify(saved)}`);
    return `${origin}/#m/doc/${saved.body.id}`;
  };

  for (const mode of ["short", "numbered"]) {
    const url = await createDoc(`Visual label ${mode}`, withMode(mode));
    await page.goto("about:blank");
    await page.goto(url);
    await page.waitForSelector('[data-slot="arch-zone"]', { timeout: 60000 });
    await page.waitForTimeout(SETTLE);
    const technical = await page
      .locator('[data-slot="edge-label-cluster-text"]')
      .evaluateAll((els) =>
        els.map((el) => [el.textContent, el.getAttribute("data-full-label")]),
      );
    await page.locator("body").click({ position: { x: 800, y: 500 } });
    await page.keyboard.press("l");
    const app = await checkVisual(page, mode, "app");
    if (mode === "numbered") {
      const numberOf = new Map(technical.map(([n, full]) => [full, n]));
      check(
        app.every((l) => numberOf.get(l.full) === l.text),
        `app numbered: visual numbers equal the technical lens's (${JSON.stringify([...numberOf])})`,
      );
    }
    // The Interactive HTML export, offline: opens on the technical lens; the Visual switch opens the visual lens.
    await page.getByRole("button", { name: "Export", exact: true }).click();
    const download = page.waitForEvent("download", { timeout: 120000 });
    await page
      .getByRole("menuitem", { name: "Interactive HTML", exact: true })
      .click();
    const output = `${evidence}/${mode}.atlas.html`;
    await (await download).saveAs(output);
    const offline = await browser.newContext({
      viewport: { width: 1600, height: 1000 },
    });
    const view = await offline.newPage();
    const network = [];
    view.on("pageerror", (e) => errors.push(`viewer: ${e}`));
    view.on("request", (r) => {
      if (/^https?:/.test(r.url())) network.push(r.url());
    });
    await view.goto(pathToFileURL(output).href);
    await view.waitForSelector('[data-slot="arch-zone"]', { timeout: 60000 });
    await view.waitForTimeout(SETTLE);
    await view.getByRole("radio", { name: "Visual" }).click();
    const viewer = await checkVisual(view, mode, "viewer");
    const sig = (labels) =>
      JSON.stringify(labels.map((l) => [l.mode, l.text, l.full]).sort());
    check(
      sig(viewer) === sig(app),
      `viewer ${mode}: same visual labels as the app`,
    );
    check(network.length === 0, `viewer ${mode}: no network (${network})`);
    await offline.close();
  }
  check(errors.length === 0, `no page errors ${JSON.stringify(errors)}`);
} catch (error) {
  failures.push(String(error?.stack ?? error));
  console.error(error);
} finally {
  await browser?.close();
  if (harness) await stopDevManagedHarness(harness);
}
console.log(
  failures.length
    ? `${failures.length} failure(s)`
    : "visual label mode: all ok",
);
process.exit(failures.length ? 1 : 0);
