/**
 * DG-121 deliverable 121-C: browser check that a marketecture written with region roles only
 * fills the default 16:9 sheet in the Slide lens, with equal pillars and aligned arrow chips,
 * against the hosted mode, nothing mocked.
 *
 *   node tests/marketecture-sheet.mjs [--origin <url>] [--evidence <dir>]
 *
 * Without --origin it starts `pnpm dev:managed --ephemeral --port 0 --json` (a throwaway
 * PostgreSQL container, temporary state, removed afterwards; see
 * scripts/tests/helpers/managed-dev-harness.mjs) and signs in as Bea through the development
 * sign-in. It saves the commerce-capabilities fixture
 * (scripts/fixtures/layout-quality/commerce-capabilities.yaml) through POST /api/v1/documents,
 * as written (no `sheet`, so the 16:9 default) and with `sheet: free` for comparison, opens each
 * in the Slide lens (the default) in the light and the dark theme, and screenshots it. Then it
 * reads the laid-out boxes from the DOM (React Flow node boxes and arrow label chips, in
 * unscaled diagram px) and checks, for the default sheet: the slide sheet is 16:9 (within 1%);
 * the root region plus the canvas margin is 16:9 (within 1%), so the regions fill the sheet
 * rather than leaving an empty band; the three pillars are one width (within 2 px); the three
 * arrow chips sit on one line (within 2 px); the platform band is drawn with its muted role
 * fill and the hero tile with its tinted frame; and no page error. Exits 1 on any failure.
 * Writes nothing to workspace/ or catalog/. Evidence: `<sheet>-<theme>.png` and
 * `<sheet>-<theme>-boxes.json`.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import {
  startDevManagedHarness,
  stopDevManagedHarness,
  waitForHarnessEvent,
} from "../scripts/tests/helpers/managed-dev-harness.mjs";
import { THEMES, THEME_PREFERENCE_KEY } from "./pack-values.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const evidence = resolve(
  root,
  arg("--evidence") ?? ".local/evidence/marketecture-sheet",
);
mkdirSync(evidence, { recursive: true });
const FIXTURE = readFileSync(
  resolve(root, "scripts/fixtures/layout-quality/commerce-capabilities.yaml"),
  "utf8",
);
if (/^sheet:/m.test(FIXTURE))
  throw new Error("fixture shape changed: it writes a sheet");
const VARIANTS = {
  default: FIXTURE,
  free: `${FIXTURE.trimEnd()}\nsheet: free\n`,
};
const PILLARS = ["orders", "fulfilment", "service"];
const ROOT_ID = "@marketecture";
const SHEET_ID = "@marketecture-sheet";
// The lane-grid sheet margin (K.SHEET_MARGIN): the fill lays the root out at the sheet's
// aspect less this margin on every side.
const MARGIN = 32;
const TOLERANCE = 2;
const SETTLE = 1500;
const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures.push(message);
};

/** Node boxes and arrow chips in unscaled diagram px (screen box minus pan, over zoom). */
async function boxes(page) {
  return page.evaluate(() => {
    // The canvas that draws the tiles (not a thumbnail or another pane).
    const viewport = document
      .querySelector('[data-lens-pane="technical"] [data-slot="mk-tile"]')
      .closest(".react-flow__viewport");
    const pane = viewport.closest(".react-flow");
    const zoom = new DOMMatrixReadOnly(getComputedStyle(viewport).transform).a;
    const origin = viewport.getBoundingClientRect();
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return {
        x: (r.left - origin.left) / zoom,
        y: (r.top - origin.top) / zoom,
        width: r.width / zoom,
        height: r.height / zoom,
      };
    };
    const nodes = {};
    for (const el of pane.querySelectorAll(".react-flow__node[data-id]"))
      nodes[el.getAttribute("data-id")] = box(el);
    const chips = [
      ...pane.querySelectorAll('[data-slot="mk-arrow-label"] span'),
    ].map((el) => ({ text: el.textContent, ...box(el) }));
    const style = (selector, prop) => {
      const el = pane.querySelector(selector);
      return el ? getComputedStyle(el)[prop] : null;
    };
    return {
      zoom,
      nodes,
      chips,
      platformFill: style(
        '[data-role="platform"] [data-slot="mk-region-frame"]',
        "backgroundColor",
      ),
      layerFill: style(
        '[data-role="layer"] [data-slot="mk-region-frame"]',
        "backgroundColor",
      ),
      heroBorder: style(
        '[data-emphasis="hero"] [data-slot="mk-tile-frame"]',
        "borderTopColor",
      ),
      plainBorder: style(
        '[data-slot="mk-tile"]:not([data-emphasis="hero"]) [data-slot="mk-tile-frame"]',
        "borderTopColor",
      ),
    };
  });
}

function measure(name, m) {
  const sheet = m.nodes[SHEET_ID];
  const region = m.nodes[ROOT_ID];
  check(Boolean(sheet), `${name}: the Slide lens draws its sheet`);
  check(Boolean(region), `${name}: the root region is drawn`);
  if (!sheet || !region) return null;
  const aspect = sheet.width / sheet.height;
  const filled = (region.width + 2 * MARGIN) / (region.height + 2 * MARGIN);
  const used = (region.width * region.height) / (sheet.width * sheet.height);
  const widths = PILLARS.map((id) => m.nodes[id]?.width ?? NaN);
  const chips = m.chips.map((c) => c.y + c.height / 2);
  const row = {
    sheet: `${sheet.width.toFixed(0)}x${sheet.height.toFixed(0)}`,
    aspect: Number(aspect.toFixed(4)),
    root: `${region.width.toFixed(0)}x${region.height.toFixed(0)}`,
    rootAspectWithMargin: Number(filled.toFixed(4)),
    sheetCovered: `${(100 * used).toFixed(1)}%`,
    pillars: widths.map((w) => w.toFixed(1)).join("/"),
    chips: chips.map((y) => y.toFixed(1)).join("/"),
  };
  console.log(`${name}: ${JSON.stringify(row)}`);
  check(
    Math.abs(aspect / (16 / 9) - 1) < 0.01,
    `${name}: the sheet is 16:9 within 1% (${aspect.toFixed(4)})`,
  );
  check(
    Math.max(...widths) - Math.min(...widths) <= TOLERANCE,
    `${name}: the three pillars share one width (${row.pillars})`,
  );
  check(
    chips.length === 3 && Math.max(...chips) - Math.min(...chips) <= TOLERANCE,
    `${name}: the three arrow chips sit on one line (${row.chips})`,
  );
  return { row, filled };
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
            schemaVersion: "2",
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

  const results = {};
  for (const [sheet, yaml] of Object.entries(VARIANTS)) {
    const url = await createDoc(`Marketecture sheet ${sheet}`, yaml);
    for (const theme of THEMES) {
      await page.goto("about:blank");
      await page.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
      await page.evaluate(
        ([key, value]) => localStorage.setItem(key, value),
        [THEME_PREFERENCE_KEY, theme],
      );
      await page.goto(url);
      // The hash route alone does not reload the page; the theme is read on load.
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector(
        '[data-lens-pane="technical"] [data-slot="mk-tile"]',
        { timeout: 60000 },
      );
      await page.waitForTimeout(SETTLE);
      const applied = await page.evaluate(() =>
        document.documentElement.getAttribute("data-theme"),
      );
      check(
        applied === theme,
        `${sheet}/${theme}: the theme is applied (${applied})`,
      );
      const name = `${sheet}-${theme}`;
      await page.screenshot({ path: `${evidence}/${name}.png` });
      const m = await boxes(page);
      writeFileSync(
        `${evidence}/${name}-boxes.json`,
        `${JSON.stringify(m, null, 1)}\n`,
      );
      const r = measure(name, m);
      results[name] = r;
      if (!r) continue;
      if (sheet === "default") {
        check(
          Math.abs(r.filled / (16 / 9) - 1) < 0.01,
          `${name}: the regions fill the 16:9 sheet (root plus margin ${r.filled.toFixed(4)})`,
        );
        check(
          Boolean(m.platformFill) && m.platformFill !== m.layerFill,
          `${name}: the platform band has its muted role fill (${m.platformFill} vs layer ${m.layerFill})`,
        );
        check(
          Boolean(m.heroBorder) && m.heroBorder !== m.plainBorder,
          `${name}: the hero tile has its tinted frame (${m.heroBorder} vs ${m.plainBorder})`,
        );
      }
    }
  }
  check(errors.length === 0, `no page errors ${JSON.stringify(errors)}`);
  writeFileSync(
    `${evidence}/summary.json`,
    `${JSON.stringify(results, null, 1)}\n`,
  );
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
    : "marketecture sheet: all ok",
);
process.exit(failures.length ? 1 : 0);
