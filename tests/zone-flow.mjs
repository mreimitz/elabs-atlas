/**
 * DG-122 deliverable 122-A: browser check that a zone's relative `flow` turns with the
 * toolbar's view direction while a legacy absolute zone `direction` keeps its axis, against the
 * hosted mode, nothing mocked.
 *
 *   node tests/zone-flow.mjs [--origin <url>] [--evidence <dir>]
 *
 * Without --origin it starts `pnpm dev:managed --ephemeral --port 0 --json` (a throwaway
 * PostgreSQL container, temporary state, removed afterwards; see
 * scripts/tests/helpers/managed-dev-harness.mjs) and signs in as Bea through the development
 * sign-in. It saves one diagram (below) through POST /api/v1/documents: root `direction: LR`,
 * a top-level `platform` zone holding two nested zones of three chained nodes each, `turning`
 * with `flow: across` and `fixed` with the legacy `direction: TB`. It opens the diagram, reads
 * the laid-out boxes from the DOM (React Flow node boxes, in unscaled diagram px), switches the
 * toolbar's "Direction (only for you)" to top to bottom, and reads them again. A zone's axis is
 * the one its children's centres spread along. Checks: under LR both nested zones flow TB
 * (`across` LR is TB); under the TB view `turning` flows LR and `fixed` still flows TB, so only
 * the `flow` zone turned. Exits 1 on any failure. Writes nothing to workspace/ or catalog/ and
 * never saves the view choice. Evidence: `<direction>.png` and `<direction>-boxes.json`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import {
  startDevManagedHarness,
  stopDevManagedHarness,
  waitForHarnessEvent,
} from "../scripts/tests/helpers/managed-dev-harness.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const evidence = resolve(
  root,
  arg("--evidence") ?? ".local/evidence/zone-flow",
);
mkdirSync(evidence, { recursive: true });

const YAML = `diagram: "1"
title: Zone flow turns with the view
direction: LR
nodeStyle: icon

nodes:
  - id: client
    icon: lucide/user
    title: Client

zones:
  - id: platform
    title: Platform
    children:
      - id: turning
        title: Relative flow
        flow: across
        children:
          - id: t1
            icon: lucide/box
            title: Turn one
          - id: t2
            icon: lucide/box
            title: Turn two
          - id: t3
            icon: lucide/box
            title: Turn three
      - id: fixed
        title: Legacy direction
        direction: TB
        children:
          - id: f1
            icon: lucide/box
            title: Fixed one
          - id: f2
            icon: lucide/box
            title: Fixed two
          - id: f3
            icon: lucide/box
            title: Fixed three

flows:
  - client -> t1
  - t1 -> t2
  - t2 -> t3
  - t3 -> f1
  - f1 -> f2
  - f2 -> f3
`;
const CHILDREN = { turning: ["t1", "t2", "t3"], fixed: ["f1", "f2", "f3"] };
const EXPECTED = {
  LR: { turning: "TB", fixed: "TB" },
  TB: { turning: "LR", fixed: "TB" },
};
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

/** The axis a zone's children spread along: LR when their centres spread wider in x. */
function axisOf(nodes, ids) {
  const centres = ids.map((id) => ({
    x: nodes[id].x + nodes[id].width / 2,
    y: nodes[id].y + nodes[id].height / 2,
  }));
  const spread = (k) =>
    Math.max(...centres.map((c) => c[k])) -
    Math.min(...centres.map((c) => c[k]));
  return {
    axis: spread("x") > spread("y") ? "LR" : "TB",
    dx: spread("x"),
    dy: spread("y"),
    centres,
  };
}

function measure(view, nodes) {
  const out = {};
  for (const [zone, ids] of Object.entries(CHILDREN)) {
    const missing = ids.filter((id) => !nodes[id]);
    check(
      missing.length === 0,
      `${view}: ${zone} children drawn ${JSON.stringify(missing)}`,
    );
    if (missing.length) continue;
    const a = axisOf(nodes, ids);
    out[zone] = a;
    console.log(
      `${view}: ${zone} centres ${a.centres.map((c) => `(${c.x.toFixed(1)}, ${c.y.toFixed(1)})`).join(" ")}; spread x ${a.dx.toFixed(1)} y ${a.dy.toFixed(1)}`,
    );
    check(
      a.axis === EXPECTED[view][zone],
      `${view}: ${zone} flows ${a.axis} (expected ${EXPECTED[view][zone]})`,
    );
  }
  return out;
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

  const saved = await page.evaluate(async (yaml) => {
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
        title: "Zone flow",
        kind: "diagram",
        yaml,
        schemaVersion: "1",
        dependencySelections: [],
      }),
    });
  }, YAML);
  if (saved.status !== 201)
    throw new Error(`diagram not saved: ${JSON.stringify(saved)}`);
  await page.goto(`${origin}/#m/doc/${saved.body.id}`);
  await page.waitForSelector('[data-slot="arch-zone"]', { timeout: 60000 });
  await page.waitForTimeout(SETTLE);

  const results = {};
  for (const view of ["LR", "TB"]) {
    if (view === "TB")
      await page
        .getByRole("radio", { name: "Top to bottom (TB)", exact: true })
        .click();
    await page.waitForTimeout(SETTLE);
    await page.screenshot({ path: `${evidence}/${view}.png` });
    const { zoom, nodes } = await boxes(page);
    writeFileSync(
      `${evidence}/${view}-boxes.json`,
      `${JSON.stringify({ zoom, nodes }, null, 1)}\n`,
    );
    results[view] = measure(view, nodes);
  }
  if (results.LR.fixed && results.TB.fixed)
    check(
      results.LR.fixed.axis === results.TB.fixed.axis,
      "the legacy direction zone keeps its axis across the view switch",
    );
  if (results.LR.turning && results.TB.turning)
    check(
      results.LR.turning.axis !== results.TB.turning.axis,
      "the flow zone turns with the view switch",
    );
  check(errors.length === 0, `no page errors ${JSON.stringify(errors)}`);
} catch (error) {
  failures.push(String(error?.stack ?? error));
  console.error(error);
} finally {
  await browser?.close();
  if (harness) await stopDevManagedHarness(harness);
}
console.log(
  failures.length ? `${failures.length} failure(s)` : "zone flow: all ok",
);
process.exit(failures.length ? 1 : 0);
