/**
 * DG-119 deliverable 119-B: browser check of `labelMode: short` and `labelMode: numbered`
 * against the hosted mode, nothing mocked.
 *
 *   node tests/label-budget.mjs [--origin <url>] [--evidence <dir>]
 *
 * Without --origin it starts `pnpm dev:managed --ephemeral --port 0 --json` (a throwaway
 * PostgreSQL container, temporary state, removed afterwards; see
 * scripts/tests/helpers/managed-dev-harness.mjs) and signs in as Bea through the development
 * sign-in. For each mode it saves the answers-peers fixture
 * (scripts/fixtures/layout-quality/answers-peers.yaml) with a root `labelMode` through
 * POST /api/v1/documents, opens it in the technical lens and screenshots it, then checks:
 * every drawn label uses the mode; a cut short label and a numbered label show their full
 * text on hover; the legend's Labels section lists every number with its text; and the
 * Interactive HTML export draws the same labels and legend offline. Exits 1 on any failure.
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
  arg("--evidence") ?? ".local/evidence/label-budget",
);
mkdirSync(evidence, { recursive: true });
const FIXTURE = readFileSync(
  testFixturePath("scripts/fixtures/layout-quality/answers-peers.yaml"),
  "utf8",
);
const withMode = (mode) =>
  FIXTURE.replace(/^direction: LR$/m, `direction: LR\nlabelMode: ${mode}`);
const SETTLE = 1500;
const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures.push(message);
};

/** The drawn labels, the legend's numbered list, and one hover per label kind. */
async function readLabels(page, mode, where) {
  const labels = await page
    .locator('[data-slot="edge-label-cluster-text"]')
    .evaluateAll((els) =>
      els.map((el) => ({
        mode: el.getAttribute("data-label-mode"),
        text: el.textContent,
        full: el.getAttribute("data-full-label"),
        aria: el.getAttribute("aria-label"),
        tag: el.tagName,
      })),
    );
  // The legend starts folded: open it.
  const toggle = page.getByRole("button", { name: "Legend", exact: true });
  if (
    (await toggle.count()) > 0 &&
    (await toggle.first().getAttribute("aria-expanded")) !== "true"
  ) {
    await toggle.first().click();
    await page.waitForTimeout(300);
  }
  await page.screenshot({ path: `${evidence}/${where}-${mode}-legend.png` });
  const legend = await page
    .locator('[data-slot="diagram-legend-labels"] li')
    .evaluateAll((els) =>
      els.map((el) => [
        el.getAttribute("data-label-index"),
        el.textContent.trim(),
      ]),
    );
  console.log(`${where} ${mode}: ${labels.length} labels`);
  for (const l of labels)
    console.log(
      `  [${l.mode}] ${JSON.stringify(l.text)}${l.full ? ` (full: ${JSON.stringify(l.full)})` : ""}`,
    );
  if (legend.length) console.log(`  legend: ${JSON.stringify(legend)}`);
  check(labels.length > 0, `${where} ${mode}: labels drawn`);
  check(
    labels.every((l) => l.mode === mode),
    `${where} ${mode}: every label drawn as ${mode}`,
  );
  if (mode === "short")
    check(
      labels.every(
        (l) => l.text.split("…")[0].length <= 2 * 16 && !/\s{2}/.test(l.text),
      ),
      `${where} short: at most two lines of 16 characters`,
    );
  // Hover the first label that hides text: the card shows the full text.
  const hidden = page
    .locator('[data-slot="edge-label-cluster-text"][data-full-label]')
    .first();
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
    await page.mouse.move(2, 2);
    await page.waitForTimeout(300);
  } else check(mode !== "numbered", `${where} ${mode}: a label hides text`);
  if (mode === "numbered") {
    const indices = [...new Set(labels.map((l) => l.text))].sort(
      (a, b) => a - b,
    );
    check(
      legend.length === indices.length &&
        legend.every(([i], k) => i === String(indices[k])),
      `${where} numbered: legend lists ${legend.length} numbers for ${indices.length} drawn`,
    );
    const byIndex = new Map(labels.map((l) => [l.text, l.full]));
    check(
      legend.every(([i, text]) => text.endsWith(byIndex.get(i) ?? "\u0000")),
      `${where} numbered: legend text matches each label's full text`,
    );
  }
  return { labels, legend };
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
    const url = await createDoc(`Label budget ${mode}`, withMode(mode));
    await page.goto("about:blank");
    await page.goto(url);
    await page.waitForSelector('[data-slot="arch-zone"]', { timeout: 60000 });
    await page.waitForTimeout(SETTLE);
    await page.screenshot({ path: `${evidence}/${mode}-technical.png` });
    const app = await readLabels(page, mode, "app");

    // Keyboard: the label button takes focus and names the full text.
    const focusable = page
      .locator('button[data-slot="edge-label-cluster-text"]')
      .first();
    if ((await focusable.count()) > 0) {
      await focusable.focus();
      const name = await focusable.getAttribute("aria-label");
      check(
        await focusable.evaluate((el) => el === document.activeElement),
        `app ${mode}: label takes keyboard focus (${JSON.stringify(name)})`,
      );
      await page.screenshot({ path: `${evidence}/${mode}-focus.png` });
    }

    // The Interactive HTML export, offline.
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
    await view.waitForSelector('[data-slot="edge-label-cluster-text"]', {
      timeout: 60000,
    });
    await view.waitForTimeout(SETTLE);
    await view.screenshot({ path: `${evidence}/${mode}-viewer.png` });
    const viewer = await readLabels(view, mode, "viewer");
    const sig = (r) =>
      JSON.stringify([
        r.labels.map((l) => [l.mode, l.text, l.full]).sort(),
        r.legend,
      ]);
    check(sig(viewer) === sig(app), `viewer ${mode}: same labels and legend`);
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
  failures.length ? `${failures.length} failure(s)` : "label budget: all ok",
);
process.exit(failures.length ? 1 : 0);
