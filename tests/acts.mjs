/**
 * DG-122 deliverable 122-C: browser check that root `acts` (here inferred from each file's
 * story) puts each act in one rank band, in reading order, in both view directions, against the
 * hosted mode, nothing mocked.
 *
 *   node tests/acts.mjs [--origin <url>] [--evidence <dir>]
 *
 * Without --origin it starts `pnpm dev:managed --ephemeral --port 0 --json` (a throwaway
 * PostgreSQL container, temporary state, removed afterwards; see
 * scripts/tests/helpers/managed-dev-harness.mjs) and signs in as Bea through the development
 * sign-in. It saves two diagrams through POST /api/v1/documents: Order platform
 * (scripts/fixtures/layout-quality/order-platform.yaml: edge, cloud with `flow: along`, then
 * warehouse and distribution told as one act) and the pack's answers component (its corpus
 * copy, named in the pack's sample data starters.json: sources and
 * knowledge told as one act). It opens each, reads the laid-out boxes from the DOM (React Flow
 * node boxes, in unscaled diagram px), switches the toolbar's "Direction (only for you)" to top
 * to bottom, and reads them again. Checks, per view: the top-level zones read in act order
 * along the main axis; the zones of one act share their leading border and stack across the
 * flow; the expected number of top-level bands; the cloud zone's long side follows the main
 * axis (it turns with the view); no two leaf nodes overlap; no page errors. Exits 1 on any
 * failure. Writes nothing to workspace/ or catalog/ and never saves the view choice.
 * Evidence: `<diagram>-<direction>.png` and `<diagram>-<direction>-boxes.json`.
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
import { packFixture } from "./pack-values.mjs";
const packSample = packFixture("starters.json");

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const evidence = resolve(root, arg("--evidence") ?? ".local/evidence/acts");
mkdirSync(evidence, { recursive: true });

const DIAGRAMS = [
  {
    name: "order-platform",
    title: "Order platform",
    path: "scripts/fixtures/layout-quality/order-platform.yaml",
    // Top-level zones per act, in reading order.
    acts: [["edge"], ["cloud"], ["warehouse", "distribution"]],
    bands: 3,
    turns: "cloud",
  },
  {
    name: "answers",
    title: packSample.titles.answers,
    path: packSample.corpus.answers,
    acts: [["sources", "knowledge"]],
    top: [
      "sources",
      "knowledge",
      "parsing",
      "formulation",
      "collation",
      "inference",
    ],
    bands: 5,
  },
];
const SETTLE = 1500;
const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures.push(message);
};

/** Every React Flow node box in unscaled diagram px (screen box minus pan, over zoom). */
async function boxes(page) {
  return page.evaluate(() => {
    const viewport = document.querySelector(".react-flow__viewport");
    const zoom = new DOMMatrixReadOnly(getComputedStyle(viewport).transform).a;
    const origin = viewport.getBoundingClientRect();
    const out = {};
    // Only the technical canvas (the first viewport): the visual lens draws its own nodes.
    const flow = viewport.closest(".react-flow") ?? document;
    for (const el of flow.querySelectorAll(".react-flow__node[data-id]")) {
      const r = el.getBoundingClientRect();
      out[el.getAttribute("data-id")] = {
        x: (r.left - origin.left) / zoom,
        y: (r.top - origin.top) / zoom,
        width: r.width / zoom,
        height: r.height / zoom,
        zone: el.classList.contains("react-flow__node-arch/zone"),
        note: el.classList.contains("react-flow__node-arch/note"),
      };
    }
    return { zoom, nodes: out };
  });
}

/** Distinct bands along `axis`: overlapping intervals merge into one band. */
function bandCount(list, axis) {
  const size = axis === "x" ? "width" : "height";
  const spans = list
    .map((b) => [b[axis], b[axis] + b[size]])
    .sort((a, b) => a[0] - b[0]);
  let count = 0;
  let end = -Infinity;
  for (const [start, stop] of spans) {
    if (start >= end - 0.5) count++;
    end = Math.max(end, stop);
  }
  return count;
}

function overlaps(nodes) {
  const leaves = Object.entries(nodes).filter(([, b]) => !b.zone && !b.note);
  const out = [];
  for (let i = 0; i < leaves.length; i++)
    for (let j = i + 1; j < leaves.length; j++) {
      const [ia, a] = leaves[i];
      const [ib, b] = leaves[j];
      const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (w > 1 && h > 1) out.push([ia, ib]);
    }
  return out;
}

function measure(diagram, view, nodes) {
  const main = view === "LR" ? "x" : "y";
  const cross = view === "LR" ? "y" : "x";
  const size = main === "x" ? "width" : "height";
  const crossSize = cross === "x" ? "width" : "height";
  const tag = `${diagram.name} ${view}`;
  const ids = diagram.top ?? diagram.acts.flat();
  const missing = ids.filter((id) => !nodes[id]);
  check(missing.length === 0, `${tag}: zones drawn ${JSON.stringify(missing)}`);
  if (missing.length) return;
  for (const id of ids) {
    const b = nodes[id];
    console.log(
      `${tag}: ${id} at (${b.x.toFixed(0)}, ${b.y.toFixed(0)}) ${b.width.toFixed(0)}x${b.height.toFixed(0)}`,
    );
  }
  const start = (id) => nodes[id][main];
  const end = (id) => nodes[id][main] + nodes[id][size];
  diagram.acts.forEach((act, i) => {
    const lead = act.map(start);
    check(
      Math.max(...lead) - Math.min(...lead) < 2,
      `${tag}: act ${i + 1} [${act}] shares its leading border (${lead.map((v) => v.toFixed(1))})`,
    );
    for (let k = 1; k < act.length; k++)
      check(
        nodes[act[k - 1]][cross] + nodes[act[k - 1]][crossSize] <=
          nodes[act[k]][cross] + 1,
        `${tag}: ${act[k - 1]} stacks before ${act[k]} across the flow`,
      );
    if (i > 0)
      for (const before of diagram.acts[i - 1])
        for (const id of act)
          check(
            end(before) <= start(id) + 1,
            `${tag}: ${before} reads before ${id}`,
          );
  });
  const bands = bandCount(
    ids.map((id) => nodes[id]),
    main,
  );
  check(
    bands === diagram.bands,
    `${tag}: ${bands} top-level bands (expected ${diagram.bands})`,
  );
  if (diagram.turns) {
    const z = nodes[diagram.turns];
    check(
      z[size] > z[crossSize],
      `${tag}: ${diagram.turns} ${z.width.toFixed(0)}x${z.height.toFixed(0)} runs along the ${view} flow`,
    );
  }
  const hits = overlaps(nodes);
  check(hits.length === 0, `${tag}: no node overlaps ${JSON.stringify(hits)}`);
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

  for (const diagram of DIAGRAMS) {
    const yaml = readFileSync(resolve(root, diagram.path), "utf8");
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
      { yaml, title: diagram.title },
    );
    if (saved.status !== 201)
      throw new Error(`${diagram.name} not saved: ${JSON.stringify(saved)}`);
    await page.goto(`${origin}/#m/doc/${saved.body.id}`);
    await page.waitForSelector('[data-slot="arch-zone"]', { timeout: 60000 });
    await page.waitForTimeout(SETTLE);
    for (const view of ["LR", "TB"]) {
      await page
        .getByRole("radio", {
          name: view === "LR" ? "Left to right (LR)" : "Top to bottom (TB)",
          exact: true,
        })
        .click();
      await page.waitForTimeout(SETTLE);
      await page.screenshot({
        path: `${evidence}/${diagram.name}-${view}.png`,
      });
      const { zoom, nodes } = await boxes(page);
      writeFileSync(
        `${evidence}/${diagram.name}-${view}-boxes.json`,
        `${JSON.stringify({ zoom, nodes }, null, 1)}\n`,
      );
      measure(diagram, view, nodes);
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
console.log(failures.length ? `${failures.length} failure(s)` : "acts: all ok");
process.exit(failures.length ? 1 : 0);
