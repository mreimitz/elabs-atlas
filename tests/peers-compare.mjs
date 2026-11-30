/**
 * DG-120 deliverable 120-C: browser check that `peers: compare` draws the answers
 * formulation zone as two aligned bands, left to right and top to bottom, against the hosted
 * mode, nothing mocked.
 *
 *   node tests/peers-compare.mjs [--origin <url>] [--evidence <dir>]
 *
 * Without --origin it starts `pnpm dev:managed --ephemeral --port 0 --json` (a throwaway
 * PostgreSQL container, temporary state, removed afterwards; see
 * scripts/tests/helpers/managed-dev-harness.mjs) and signs in as Bea through the development
 * sign-in. It saves the answers-peers fixture
 * (scripts/fixtures/layout-quality/answers-peers.yaml) with `peers: compare` on `formulation`
 * through POST /api/v1/documents, once as written (LR) and once turned top to bottom (the root
 * and `formulation` TB, `collation` LR), opens each in the technical lens and screenshots it.
 * Then it reads the laid-out boxes from the DOM (React Flow node boxes, in unscaled diagram px)
 * and checks, along the formulation's flow: `structured` and `unstructured` share one extent
 * and one leading border (within 2 px); each sibling's steps form ranks (nodes overlapping
 * along the flow); the first ranks and the last ranks of the two siblings are centred on one
 * line, and every rank of the shorter sibling is centred on a rank of the longer one (each
 * within 2 px). Exits 1 on any failure. Writes nothing to workspace/ or catalog/. Evidence:
 * `<direction>-technical.png`, `<direction>-formulation.png` and `<direction>-boxes.json` (every
 * node box, so a run can be replayed through the layout engine in node).
 *
 * First run (2026-10-10, DG-120 C): the bands and leading borders hold in both directions, but
 * the stage checks fail. The canvas draws no stage columns (unstructured's second rank sits in
 * column 2, not 4), while `layoutDiagram` in node, given these leaf sizes, records
 * `stages.shared`. The canvas run differs in its handle anchors and DOM label measurement.
 *
 * Fixed (2026-10-11, DG-120 D): the cause was neither the handles nor the label probe. The
 * canvas hands the layout React Flow's nodes, whose leaves carry their size only in `measured`;
 * the stage functions (`stageColumns`, `heldStages` in src/layout/semantic-layout.ts) read only
 * `width`/`height`, so every leaf was zero-size, the ranks and pads came out wrong, and the
 * stage pass was dropped (`stages.unmet`). They now fall back to `measured`. Every check passes
 * in both directions: LR first, last and shorter-path stages 0.00 px off (was 0, 669.48 and
 * 2.78), TB 0.00 px each (was 9, 402 and 9). The node replay of the canvas input is
 * scripts/tests/peers-stages-canvas.test.mjs.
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
  arg("--evidence") ?? ".local/evidence/peers-compare",
);
mkdirSync(evidence, { recursive: true });
const FIXTURE = readFileSync(
  testFixturePath("scripts/fixtures/layout-quality/answers-peers.yaml"),
  "utf8",
);
const compared = FIXTURE.replace(
  /^ {4}arrangement: parallel\n/m,
  "    arrangement: parallel\n    peers: compare\n",
);
if (compared === FIXTURE)
  throw new Error("fixture shape changed: no formulation arrangement");
const VARIANTS = {
  LR: compared,
  // Turned top to bottom: the root and formulation flow TB, the collation across it.
  TB: compared
    .replace(/^direction: LR$/m, "direction: TB")
    .replace(/^ {4}direction: LR$/m, "    direction: __TB__")
    .replace(/^ {4}direction: TB$/m, "    direction: LR")
    .replace("direction: __TB__", "direction: TB"),
};
const SIBLINGS = ["structured", "unstructured"];
const TOLERANCE = 2;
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
    for (const el of document.querySelectorAll(".react-flow__node[data-id]")) {
      const r = el.getBoundingClientRect();
      out[el.getAttribute("data-id")] = {
        x: (r.left - origin.left) / zoom,
        y: (r.top - origin.top) / zoom,
        width: r.width / zoom,
        height: r.height / zoom,
      };
    }
    return { zoom, nodes: out };
  });
}

/** A sibling's direct children grouped into ranks along `along` (overlapping boxes = one rank). */
function ranks(nodes, ids, along, size) {
  const spans = ids
    .map((id) => ({
      id,
      start: nodes[id][along],
      end: nodes[id][along] + nodes[id][size],
    }))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const out = [];
  for (const s of spans) {
    const last = out.at(-1);
    if (last && Math.min(last.end, s.end) - s.start > 1) {
      last.ids.push(s.id);
      last.end = Math.max(last.end, s.end);
    } else out.push({ ids: [s.id], start: s.start, end: s.end });
  }
  // A rank's centre: the mean of its members' centres along the flow.
  return out.map((r) => ({
    ids: r.ids,
    centre:
      r.ids.reduce(
        (sum, id) => sum + nodes[id][along] + nodes[id][size] / 2,
        0,
      ) / r.ids.length,
  }));
}

const CHILDREN = {
  structured: ["semantic", "analyst", "chart", "dashboard"],
  unstructured: ["retrieval", "kb-agent", "help-agent"],
};

function measure(direction, nodes) {
  const along = direction === "LR" ? "x" : "y";
  const size = direction === "LR" ? "width" : "height";
  const missing = [...SIBLINGS, ...Object.values(CHILDREN).flat()].filter(
    (id) => !nodes[id],
  );
  check(
    missing.length === 0,
    `${direction}: every compared box drawn ${JSON.stringify(missing)}`,
  );
  if (missing.length) return null;
  const [a, b] = SIBLINGS.map((id) => nodes[id]);
  const extent = [a[size], b[size]];
  const leading = [a[along], b[along]];
  console.log(
    `${direction}: ${size} structured ${a[size].toFixed(1)} unstructured ${b[size].toFixed(1)}; leading ${along} ${a[along].toFixed(1)} / ${b[along].toFixed(1)}`,
  );
  check(
    Math.abs(extent[0] - extent[1]) <= TOLERANCE,
    `${direction}: structured and unstructured share one ${size} (${extent.map((v) => v.toFixed(1)).join(" vs ")})`,
  );
  check(
    Math.abs(leading[0] - leading[1]) <= TOLERANCE,
    `${direction}: structured and unstructured share a leading border (${leading.map((v) => v.toFixed(1)).join(" vs ")})`,
  );
  const [ra, rb] = SIBLINGS.map((id) =>
    ranks(nodes, CHILDREN[id], along, size),
  );
  for (const [id, r] of [
    ["structured", ra],
    ["unstructured", rb],
  ])
    console.log(
      `  ${id} ranks: ${r.map((k) => `${k.ids.join("+")} @ ${k.centre.toFixed(1)}`).join(" | ")}`,
    );
  check(
    ra.length >= 2 && rb.length >= 2,
    `${direction}: both siblings hold at least two ranks`,
  );
  const first = Math.abs(ra[0].centre - rb[0].centre);
  const last = Math.abs(ra.at(-1).centre - rb.at(-1).centre);
  check(
    first <= TOLERANCE,
    `${direction}: first stages centred together (off by ${first.toFixed(2)} px)`,
  );
  check(
    last <= TOLERANCE,
    `${direction}: last stages centred together (off by ${last.toFixed(2)} px)`,
  );
  const [long, short] = ra.length >= rb.length ? [ra, rb] : [rb, ra];
  const offsets = short.map((k) =>
    Math.min(...long.map((l) => Math.abs(l.centre - k.centre))),
  );
  check(
    offsets.every((o) => o <= TOLERANCE),
    `${direction}: every stage of the shorter sibling sits on a shared column (off by ${offsets.map((o) => o.toFixed(2)).join(", ")} px)`,
  );
  return { extent, leading, ranks: { structured: ra, unstructured: rb } };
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

  for (const [direction, yaml] of Object.entries(VARIANTS)) {
    const url = await createDoc(`Peers compare ${direction}`, yaml);
    await page.goto("about:blank");
    await page.goto(url);
    await page.waitForSelector('[data-slot="arch-zone"]', { timeout: 60000 });
    await page.waitForTimeout(SETTLE);
    await page.screenshot({ path: `${evidence}/${direction}-technical.png` });
    const formulation = page.locator(
      '.react-flow__node[data-id="formulation"]',
    );
    if ((await formulation.count()) > 0)
      await formulation.screenshot({
        path: `${evidence}/${direction}-formulation.png`,
      });
    const { zoom, nodes } = await boxes(page);
    console.log(`${direction}: zoom ${zoom.toFixed(3)}`);
    writeFileSync(
      `${evidence}/${direction}-boxes.json`,
      `${JSON.stringify({ zoom, nodes }, null, 1)}\n`,
    );
    measure(direction, nodes);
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
  failures.length ? `${failures.length} failure(s)` : "peers compare: all ok",
);
process.exit(failures.length ? 1 : 0);
