/**
 * DG-119 deliverable 119-D: browser check that the dialect key `labelPlacement` reaches the real
 * canvas, against the hosted mode, nothing mocked.
 *
 *   node tests/label-placement.mjs [--origin <url>] [--evidence <dir>]
 *
 * Without --origin it starts `pnpm dev:managed --ephemeral --port 0 --json` (a throwaway
 * PostgreSQL container, temporary state, removed afterwards; see
 * scripts/tests/helpers/managed-dev-harness.mjs) and signs in as Bea through the development
 * sign-in. It saves the answers-peers fixture (scripts/fixtures/layout-quality/answers-peers.yaml)
 * through POST /api/v1/documents three times: without the key (the default, `beside` since
 * DG-119 E), with `labelPlacement: beside` and with `labelPlacement: turn` at the diagram root,
 * and opens each in the technical lens. For every label drawn it checks, in unscaled diagram px:
 *
 *   - a label drawn as words does not overlap any node box (leaf nodes, not zones) and sits
 *     next to its own line (its box is within NEAR px of the line's path);
 *   - a label drawn as a circled number is listed in the legend's Labels section under the same
 *     number, and its words are available on hover (aria-label);
 *   - at least one label is drawn as words, so the key is not silently ignored.
 *
 * It also reports how many labels were words and how many fell back to a number. Exits 1 on any
 * failure. Writes nothing to workspace/ or catalog/. Evidence: `<placement>-technical.png`,
 * `<placement>-labels.json` (every label box and its outcome).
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
import { testFixturePath } from "../scripts/tests/helpers/dialect-fixtures.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const evidence = resolve(
  root,
  arg("--evidence") ?? ".local/evidence/label-placement",
);
mkdirSync(evidence, { recursive: true });
const FIXTURE = readFileSync(
  testFixturePath("scripts/fixtures/layout-quality/answers-peers.yaml"),
  "utf8",
);
// DG-119 E: `default` saves the fixture without the key, which now means `beside`.
const VARIANTS = Object.fromEntries([
  ["default", FIXTURE],
  ...["beside", "turn"].map((placement) => {
    const text = FIXTURE.replace(
      /^direction: LR$/m,
      `direction: LR\nlabelPlacement: ${placement}`,
    );
    if (text === FIXTURE)
      throw new Error("fixture shape changed: no direction");
    return [placement, text];
  }),
]);
const NEAR = 24;
const SETTLE = 1500;
const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures.push(message);
};

/** Every label cluster, every leaf node box and each edge's path samples, in diagram px. */
async function read(page) {
  return page.evaluate(() => {
    const viewport = document.querySelector(".react-flow__viewport");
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
    for (const el of document.querySelectorAll(".react-flow__node[data-id]")) {
      // Only the diagram's own leaf nodes: not zones, and not the visual lens's `lane:` and
      // `box:` frames (a label may sit on those).
      if (
        el.getAttribute("data-id").includes(":") ||
        el.querySelector('[data-slot="arch-zone"]') ||
        el.matches('[data-slot="arch-zone"]')
      )
        continue;
      nodes[el.getAttribute("data-id")] = box(el);
    }
    const labels = [];
    for (const el of document.querySelectorAll(
      '[data-slot="edge-label-cluster"][data-edge-id]',
    )) {
      const id = el.getAttribute("data-edge-id");
      const text = el.querySelector('[data-slot="edge-label-cluster-text"]');
      const name = el.querySelector('[data-slot="edge-label-cluster-name"]');
      const numbered = text?.getAttribute("data-label-mode") === "numbered";
      const edge = document.querySelector(
        `.react-flow__edge[data-id="${CSS.escape(id)}"] path[data-slot="data-flow-edge"]`,
      );
      const samples = [];
      if (edge) {
        const length = edge.getTotalLength();
        const ctm = edge.getScreenCTM();
        for (let d = 0; d <= length; d += 4) {
          const p = edge.getPointAtLength(d);
          samples.push({
            x: (p.x * ctm.a + p.y * ctm.c + ctm.e - origin.left) / zoom,
            y: (p.x * ctm.b + p.y * ctm.d + ctm.f - origin.top) / zoom,
          });
        }
      }
      labels.push({
        id,
        numbered,
        full: text?.getAttribute("data-full-label") ?? name?.textContent ?? "",
        aria: text?.getAttribute("aria-label") ?? null,
        mark: numbered ? (text.textContent ?? "").trim() : null,
        box: box(name ?? el),
        samples,
      });
    }
    return { zoom, nodes, labels };
  });
}

const overlap = (a, b) =>
  Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 0.5 &&
  Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 0.5;

/** Distance from a point to a box (0 inside). */
const toBox = (p, b) =>
  Math.hypot(
    Math.max(b.x - p.x, 0, p.x - (b.x + b.width)),
    Math.max(b.y - p.y, 0, p.y - (b.y + b.height)),
  );

async function legendIndices(page) {
  const section = page.locator('[data-slot="diagram-legend-labels"]');
  if ((await section.count()) === 0) {
    const trigger = page
      .locator('[data-slot="diagram-legend"]')
      .getByRole("button")
      .first();
    if ((await trigger.count()) > 0) await trigger.click();
    await page.waitForTimeout(400);
  }
  return page.evaluate(() =>
    [
      ...document.querySelectorAll(
        '[data-slot="diagram-legend-labels"] li[data-label-index]',
      ),
    ].map((li) => li.getAttribute("data-label-index")),
  );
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

  for (const [placement, yaml] of Object.entries(VARIANTS)) {
    const url = await createDoc(`Label placement ${placement}`, yaml);
    await page.goto("about:blank");
    await page.goto(url);
    await page.waitForSelector('[data-slot="arch-zone"]', { timeout: 60000 });
    await page.waitForTimeout(SETTLE);
    await page.screenshot({ path: `${evidence}/${placement}-technical.png` });
    const { zoom, nodes, labels } = await read(page);
    const legend = await legendIndices(page);
    console.log(
      `${placement}: zoom ${zoom.toFixed(3)}, ${labels.length} label(s), legend ${JSON.stringify(legend)}`,
    );
    const words = labels.filter((l) => !l.numbered);
    const numbered = labels.filter((l) => l.numbered);
    console.log(
      `${placement}: ${words.length} drawn as words, ${numbered.length} fell back to a number`,
    );
    writeFileSync(
      `${evidence}/${placement}-labels.json`,
      `${JSON.stringify(
        labels.map(({ samples: _samples, ...l }) => l),
        null,
        1,
      )}\n`,
    );
    check(labels.length > 0, `${placement}: labels are drawn`);
    check(
      words.length > 0,
      `${placement}: at least one label is drawn as words`,
    );
    for (const l of words) {
      const hit = Object.entries(nodes).filter(([, b]) => overlap(l.box, b));
      check(
        hit.length === 0,
        `${placement}: "${l.full}" overlaps no node box${hit.length ? ` (${hit.map(([id]) => id).join(", ")})` : ""}`,
      );
      const near = Math.min(...l.samples.map((p) => toBox(p, l.box)));
      check(
        l.samples.length > 0 && near <= NEAR,
        `${placement}: "${l.full}" sits next to its line (${near.toFixed(1)} px)`,
      );
    }
    for (const l of numbered) {
      check(
        legend.includes(l.mark),
        `${placement}: marker ${l.mark} for "${l.full}" is listed in the legend`,
      );
      check(
        (l.aria ?? "").includes(l.full) && l.full.length > 0,
        `${placement}: marker ${l.mark} carries its words`,
      );
    }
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
  failures.length ? `${failures.length} failure(s)` : "label placement: all ok",
);
process.exit(failures.length ? 1 : 0);
