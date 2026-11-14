/** DG-94 P3: browser proof of the process renderers on `#dev/process`. The gallery reads no
 * workspace or catalog data, but run it from an isolated checkout anyway:
 *   pnpm exec vite --port 5601 --strictPort &
 *   PROC_URL=http://localhost:5601 PROC_EVIDENCE=docs/findings/2026-10-05-dg94-process-render \
 *     node tests/process-render.mjs
 */
/* global localStorage, document, getComputedStyle, process, console */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { PACK_INIT_SCRIPT, themeValue } from "./pack-values.mjs";

const base = process.env.PROC_URL ?? "http://localhost:5601";
const evidence = process.env.PROC_EVIDENCE;
if (evidence) await mkdir(evidence, { recursive: true });

const FIXTURES = {
  tb: {
    nodes: 17, // 2 phases, 3 lanes, 12 steps
    edges: 12, // 11 next, 1 association
    next: 11,
    types: [
      "annotation",
      "data",
      "decision",
      "document",
      "end",
      "event",
      "gateway",
      "start",
      "subprocess",
      "task",
    ],
    names: [
      "Start: Request in, Sales lane, Intake phase",
      "Task: Qualify lead, Sales lane, Intake phase",
      "Decision: Good fit?, Sales lane, Intake phase",
      "Document: Draft contract, Legal lane, Intake phase",
      "Event: Lead lost, Sales lane, Fulfilment phase",
      "Subprocess: Contract review, Legal lane, Fulfilment phase",
      "Annotation: Review takes 5 days, Finance lane, Fulfilment phase",
      "Gateway, parallel: In parallel, Legal lane, Fulfilment phase",
      "Gateway, exclusive: Paid?, Finance lane, Fulfilment phase",
      "Data: Billing record, Finance lane, Fulfilment phase",
      "End: Done, Legal lane, Fulfilment phase",
    ],
    edgeNames: [
      "Good fit? to Draft contract: Yes, when score >= 7",
      "Good fit? to Lead lost: No, default flow",
      "Paid? to Done: [settled]",
      "Review takes 5 days is attached to Contract review",
    ],
    defaultMarks: 1,
  },
  lr: {
    nodes: 10,
    edges: 6,
    next: 6,
    types: ["decision", "document", "end", "start", "task"],
    names: [
      "Decision: Known issue?, Triage lane, Report phase",
      "Document: KB article, Support lane, Report phase",
      "End: Closed, Support lane, Resolve phase",
    ],
    edgeNames: [
      "Known issue? to KB article: Yes",
      "Known issue? to Escalate: No, default flow",
    ],
    defaultMarks: 1,
  },
  // P1's valid-process-full.yaml through compileProcess and P2's layoutProcess (the browser's
  // own text metrics): 3 lanes, 3 phases, 17 steps; 17 next flows and 1 association.
  real: {
    nodes: 23,
    edges: 18,
    next: 17,
    types: null,
    names: [
      "Start: Lead received, Sales lane, Qualify phase",
      "Decision: Good fit?, Sales lane, Qualify phase",
      "Gateway, exclusive, Sales lane, Close phase",
      "Subprocess: Contract review, Administrator lane, Close phase",
      "Annotation: Legal answers within two days., Administrator lane, Close phase",
      "End: Customer live, Data engineer lane, Deliver phase",
    ],
    edgeNames: [
      "Good fit? to Proposal: Yes",
      "Good fit? to Nurture for 90 days: No, when budget below 10k, default flow",
      "Proposal to Gateway, exclusive",
      "Legal answers within two days. is attached to Contract review",
    ],
    defaultMarks: 1,
  },
};

const browser = await chromium.launch();
const results = [];
const failures = [];

async function run(theme, width, direction) {
  const want = FIXTURES[direction];
  const label = `${direction}-${theme}-${width}`;
  const context = await browser.newContext({
    viewport: { width, height: width > 600 ? 900 : 844 },
    reducedMotion: "reduce",
  });
  await context.addInitScript(PACK_INIT_SCRIPT);
  await context.addInitScript((value) => {
    // The app's own preference (src/shell/theme-preference.ts): the pack's light or dark theme | system.
    localStorage.setItem(
      globalThis.__atlasPack.preferenceKey,
      value === "dark"
        ? globalThis.__atlasPack.dark
        : globalThis.__atlasPack.light,
    );
  }, theme);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const problems = [];
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("response", (response) => {
    if (response.status() < 400) return;
    // An isolated worktree symlinks node_modules, and Vite's fs.allow refuses the symlink
    // target for the self-hosted mono font (403). A real checkout does not; anything else fails.
    if (response.status() === 403 && /\.woff2$/.test(response.url())) return;
    problems.push(`http ${response.status()}: ${response.url()}`);
  });
  page.on("console", (message) => {
    const text = message.text();
    if (text.startsWith("Failed to load resource")) return;
    if (
      message.type() === "error" ||
      message.type() === "warning" ||
      /react flow|xyflow|couldn't create edge|\[ReactFlow\]/i.test(text)
    ) {
      problems.push(`console.${message.type()}: ${text}`);
    }
  });
  await page.goto(`${base}/#dev/process/${direction}`);
  await page.locator(".react-flow__node").first().waitFor();
  await page.waitForTimeout(1500);
  const applied = await page.evaluate(() =>
    document.documentElement.getAttribute("data-theme"),
  );
  assert.equal(
    applied,
    themeValue(theme),
    `${label}: theme not applied (storage key wrong?)`,
  );
  assert.equal(
    await page
      .locator(`[data-gallery-direction="${direction}"]`)
      .getAttribute("aria-pressed"),
    "true",
    `${label}: switcher shows the fixture`,
  );

  const counts = await page.evaluate(() => ({
    nodes: document.querySelectorAll(".react-flow__node").length,
    edges: document.querySelectorAll(".react-flow__edge").length,
    next: document.querySelectorAll('[data-slot="proc-next"]').length,
    heads: document.querySelectorAll('[data-slot="proc-next-head"]').length,
    marks: document.querySelectorAll('[data-slot="proc-next-default-mark"]')
      .length,
  }));
  assert.equal(counts.nodes, want.nodes, `${label}: node count`);
  assert.equal(counts.edges, want.edges, `${label}: every edge rendered`);
  assert.equal(counts.next, want.next, `${label}: next paths`);
  assert.equal(counts.heads, want.next, `${label}: arrowheads`);
  assert.equal(counts.marks, want.defaultMarks, `${label}: default marks`);

  // Every step type drawn, with its shape.
  const types = await page.evaluate(() =>
    [
      ...new Set(
        [...document.querySelectorAll('[data-slot="proc-step"]')].map((n) =>
          n.getAttribute("data-type"),
        ),
      ),
    ].sort(),
  );
  if (want.types) assert.deepEqual(types, want.types, `${label}: step types`);
  if (direction === "tb") {
    const shapes = await page.evaluate(() => {
      const out = {};
      for (const node of document.querySelectorAll('[data-slot="proc-step"]')) {
        const shape = node.querySelector('[data-slot="proc-step-shape"]');
        const type = node.getAttribute("data-type");
        out[type] = {
          tag: shape?.tagName.toLowerCase(),
          d: shape?.getAttribute("d") ?? "",
          width: shape ? getComputedStyle(shape).strokeWidth : "",
          gateway: node.getAttribute("data-gateway"),
          marker:
            node
              .querySelector('[data-slot="proc-step-gateway-marker"]')
              ?.getAttribute("d") ?? "",
          ring: !!node.querySelector('[data-slot="proc-step-event-ring"]'),
          sub: !!node.querySelector(
            '[data-slot="proc-step-subprocess-marker"]',
          ),
        };
      }
      return out;
    });
    assert.equal(shapes.event.tag, "ellipse", `${label}: event is a circle`);
    assert(shapes.event.ring, `${label}: event has an inner ring`);
    assert(shapes.subprocess.sub, `${label}: subprocess marker`);
    assert(
      /^M[\d.]+ [\d.]+L[\d.]+ [\d.]+L[\d.]+ [\d.]+L[\d.]+ [\d.]+Z$/.test(
        shapes.decision.d,
      ),
      `${label}: decision is a diamond (${shapes.decision.d})`,
    );
    assert(/Q/.test(shapes.document.d), `${label}: document has a wavy base`);
    assert(
      parseFloat(shapes.end.width) > parseFloat(shapes.start.width),
      `${label}: end border heavier than start`,
    );
    assert.equal(
      shapes.annotation.d.includes("Z"),
      false,
      `${label}: open bracket`,
    );
    // Gateway markers: × is two diagonals, + a horizontal and a vertical bar.
    const gateways = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          '[data-slot="proc-step"][data-type="gateway"]',
        ),
      ].map((n) => ({
        kind: n.getAttribute("data-gateway"),
        d: n
          .querySelector('[data-slot="proc-step-gateway-marker"]')
          ?.getAttribute("d"),
      })),
    );
    const exclusive = gateways.find((g) => g.kind === "exclusive");
    const parallel = gateways.find((g) => g.kind === "parallel");
    assert(
      exclusive && /L/.test(exclusive.d) && !/[HV]/.test(exclusive.d),
      `${label}: × marker`,
    );
    assert(
      parallel && /H/.test(parallel.d) && /V/.test(parallel.d),
      `${label}: + marker`,
    );

    // Association: dashed (DG-244; dotted before), no head.
    const assoc = await page.evaluate(() => {
      const path = document.querySelector('[data-slot="proc-association"]');
      const edge = path?.closest(".react-flow__edge");
      return {
        dash: path ? getComputedStyle(path).strokeDasharray : "",
        heads: edge?.querySelectorAll("polygon, polyline").length ?? -1,
      };
    });
    assert(
      assoc.dash !== "none" && assoc.dash !== "",
      `${label}: dashed association`,
    );
    assert.equal(assoc.heads, 0, `${label}: association has no head`);
    // A guard is a tooltip on the line and on the label: label plus guard, and a guard alone.
    const tips = await page.evaluate(() => ({
      line: [
        ...document.querySelectorAll('[data-slot="proc-next-tooltip"] title'),
      ].map((t) => t.textContent),
      pill: [
        ...document.querySelectorAll(
          '[data-slot="proc-next-label"] > span[title]',
        ),
      ].map((t) => t.getAttribute("title")),
    }));
    for (const want of [
      "Yes, when score >= 7",
      "When settled",
      "No, default flow",
    ]) {
      assert(
        tips.line.includes(want),
        `${label}: line tooltip "${want}" in ${tips.line}`,
      );
    }
    // The tooltip path is hidden from assistive technology: the edge's own name already says it.
    assert.equal(
      await page
        .locator('[data-slot="proc-next-tooltip"]:not([aria-hidden="true"])')
        .count(),
      0,
      `${label}: tooltip paths are aria-hidden`,
    );
    assert(
      tips.pill.includes("Yes, when score >= 7"),
      `${label}: label tooltip`,
    );
  }

  // Accessible names.
  const nodeNames = await page.evaluate(() =>
    [...document.querySelectorAll(".react-flow__node")].map((n) =>
      n.getAttribute("aria-label"),
    ),
  );
  for (const name of want.names)
    assert(
      nodeNames.includes(name),
      `${label}: node name "${name}" in ${nodeNames}`,
    );
  const edgeNames = await page.evaluate(() =>
    [...document.querySelectorAll(".react-flow__edge")].map((n) =>
      n.getAttribute("aria-label"),
    ),
  );
  for (const name of want.edgeNames)
    assert(
      edgeNames.includes(name),
      `${label}: edge name "${name}" in ${edgeNames}`,
    );

  // Bands carry no ARIA of their own: no name, role presentation, no roledescription.
  const bandAria = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        '[data-slot="proc-lane"], [data-slot="proc-phase"]',
      ),
    ].map((n) => {
      const wrap = n.closest(".react-flow__node");
      return {
        label: wrap.getAttribute("aria-label"),
        role: wrap.getAttribute("role"),
        roledescription: wrap.getAttribute("aria-roledescription"),
        describedby: wrap.getAttribute("aria-describedby"),
        inner: n.querySelectorAll("[aria-label]").length,
      };
    }),
  );
  assert(bandAria.length >= 4, `${label}: bands found`);
  for (const band of bandAria) {
    assert.equal(band.label, null, `${label}: band has no aria-label`);
    assert.equal(band.role, "presentation", `${label}: band role`);
    assert.equal(band.roledescription, null, `${label}: band roledescription`);
    assert.equal(band.describedby, null, `${label}: band describedby`);
  }
  // Each phase draws its start and its closing rule.
  assert.equal(
    await page.locator('[data-slot="proc-phase-rule"]').count(),
    2 * (await page.locator('[data-slot="proc-phase"]').count()),
    `${label}: phase rules`,
  );

  // Text: the drawn glyphs fit the box the family measured (real layout: probe-measured), and a
  // branch-label pill is exactly its box, with no padding of its own.
  const fit = await page.evaluate(() => {
    const over = [];
    for (const node of document.querySelectorAll(
      '[data-slot="proc-step-label"], [data-slot="proc-lane-title"], [data-slot="proc-phase-title"]',
    )) {
      const lines = [...node.querySelectorAll("span.block")];
      const widest = Math.max(
        ...lines.map((l) => l.getBoundingClientRect().width),
      );
      const box = node.getBoundingClientRect().width;
      if (widest > box + 1)
        over.push(
          `${node.textContent}: ${widest.toFixed(1)} > ${box.toFixed(1)}`,
        );
    }
    const pills = [
      ...document.querySelectorAll('[data-slot="proc-next-label"] > span'),
    ].map((pill) => {
      const lines = [...pill.querySelectorAll("span.block")];
      return {
        text: pill.textContent,
        pill: pill.getBoundingClientRect().width,
        widest: Math.max(...lines.map((l) => l.getBoundingClientRect().width)),
        role: pill.querySelector("div")?.getAttribute("class") ?? "",
      };
    });
    return { over, pills };
  });
  for (const pill of fit.pills) {
    assert(
      pill.widest <= pill.pill + 1,
      `${label}: pill "${pill.text}" holds its text`,
    );
    assert(pill.role.includes("text-caption"), `${label}: label role class`);
  }
  if (direction === "real")
    assert.deepEqual(fit.over, [], `${label}: text fits its measured box`);

  // Branch labels are drawn.
  const labels = await page.evaluate(() =>
    [...document.querySelectorAll('[data-slot="proc-next-label"]')].map(
      (n) => n.textContent,
    ),
  );
  assert(
    labels.includes("Yes") && labels.includes("No"),
    `${label}: Yes/No labels ${labels}`,
  );

  // Bands: not interactive, not tab stops; adjacent lanes tinted differently.
  const bands = await page.evaluate(() => {
    const lanes = [...document.querySelectorAll('[data-slot="proc-lane"]')];
    const tints = lanes.map(
      (n) =>
        getComputedStyle(n.querySelector('[data-slot="proc-lane-band"]'))
          .backgroundColor,
    );
    const bandNodes = [
      ...document.querySelectorAll(
        '[data-slot="proc-lane"], [data-slot="proc-phase"]',
      ),
    ].map((n) => n.closest(".react-flow__node"));
    // The step's centre must hit the step, not the lane or phase behind it.
    const hits = [...document.querySelectorAll('[data-slot="proc-step"]')].map(
      (n) => {
        const r = n.getBoundingClientRect();
        const top = document.elementFromPoint(
          r.x + r.width / 2,
          r.y + r.height / 2,
        );
        return {
          type: n.getAttribute("data-type"),
          ok: !!top?.closest('[data-slot="proc-step"]'),
          vis: r.width > 0,
        };
      },
    );
    return {
      tints,
      tabbable: bandNodes.filter((n) => n?.getAttribute("tabindex") !== null)
        .length,
      events: bandNodes.map((n) => getComputedStyle(n).pointerEvents),
      hits,
      lanes: lanes.length,
    };
  });
  assert.equal(bands.tabbable, 0, `${label}: bands are not tab stops`);
  assert(
    bands.events.every((e) => e === "none"),
    `${label}: bands take no pointer events`,
  );
  assert(
    new Set(bands.tints).size > 1,
    `${label}: adjacent lanes tinted apart (${bands.tints})`,
  );
  // On a phone the fit zoom shrinks the drawing; hits are only meaningful where the centre is visible.
  const missed = bands.hits.filter((h) => !h.ok);
  assert.equal(
    missed.length,
    0,
    `${label}: steps hit-testable ${JSON.stringify(missed)}`,
  );

  // Keyboard: Tab from the canvas reaches a step, and its focus ring is painted.
  await page.locator(".react-flow__pane").click({ position: { x: 5, y: 5 } });
  let focusedNode = false;
  for (let i = 0; i < 40 && !focusedNode; i += 1) {
    await page.keyboard.press("Tab");
    focusedNode = await page.evaluate(() =>
      document.activeElement?.classList.contains("react-flow__node"),
    );
  }
  assert(focusedNode, `${label}: Tab reaches a node`);
  // Reduced motion shortens every transition to ~0 ms, but a computed value is read mid-frame.
  await page.waitForTimeout(150);
  const focus = await page.evaluate(() => {
    const node = document.activeElement;
    const ring = node?.querySelector('[data-slot="proc-step-ring"]');
    const contour = node?.querySelector('[data-slot="proc-step-contour"]');
    return {
      matches: node?.matches(":focus-visible"),
      ring: ring ? getComputedStyle(ring).opacity : "none",
      contour: contour ? getComputedStyle(contour).opacity : "none",
      stroke: ring ? getComputedStyle(ring).stroke : "",
      name: node?.getAttribute("aria-label"),
      isStep: !!node?.querySelector('[data-slot="proc-step"]'),
    };
  });
  assert(
    focus.isStep,
    `${label}: the first tab stop is a step (${focus.name})`,
  );
  assert(focus.matches, `${label}: node focus-visible`);
  assert.equal(
    focus.ring,
    "1",
    `${label}: focus ring painted ${JSON.stringify(focus)}`,
  );
  assert.equal(focus.contour, "1", `${label}: focus contour painted`);
  const edgeFocus = await page.evaluate(() => {
    const edge = document.querySelector(".react-flow__edge");
    edge?.focus();
    return document.activeElement === edge;
  });
  assert(edgeFocus, `${label}: edge takes focus`);
  assert.deepEqual(problems, [], `${label}: console problems`);

  if (evidence) {
    await page.evaluate(() => document.activeElement?.blur());
    await page.screenshot({ path: `${evidence}/process-${label}.png` });
    if (width > 600) {
      // Focused step, the keyboard evidence.
      // A diamond, so the ring is seen following a non-rectangular outline.
      await page.keyboard.press("Tab");
      await page
        .locator(
          `.react-flow__node[data-id="${direction === "lr" ? "known" : "fit"}"]`,
        )
        .focus();
      await page.waitForTimeout(150);
      await page.screenshot({ path: `${evidence}/process-${label}-focus.png` });
    }
  }
  results.push(
    `${label}: ${counts.nodes} nodes, ${counts.edges} edges, ${types.length} step types, first focus "${focus.name}"`,
  );
  await context.close();
}

for (const direction of ["tb", "lr", "real"]) {
  for (const theme of ["light", "dark"]) {
    for (const width of [1440, 390]) {
      try {
        await run(theme, width, direction);
        console.log(`ok  ${results.at(-1)}`);
      } catch (error) {
        failures.push(`${direction}-${theme}-${width}: ${error.message}`);
        console.error(`FAIL ${direction}-${theme}-${width}: ${error.message}`);
      }
    }
  }
}
// The route is the state: the switcher writes the URL, Back and Forward switch the fixture.
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(`${base}/#dev/process`);
  await page.locator(".react-flow__node").first().waitFor();
  // The hash changes before React re-renders on `hashchange`: wait for the switcher and the
  // canvas to follow it, then read them (a read right after the hash raced the render).
  const pressed = async (key) => {
    await page
      .locator(`[data-gallery-direction="${key}"][aria-pressed="true"]`)
      .waitFor({ timeout: 5000 })
      .catch(() => {});
    return page
      .locator(`[data-gallery-direction="${key}"]`)
      .getAttribute("aria-pressed");
  };
  const nodeCount = async (want) => {
    await page
      .waitForFunction(
        (n) => document.querySelectorAll(".react-flow__node").length === n,
        want,
        { timeout: 5000 },
      )
      .catch(() => {});
    return page.locator(".react-flow__node").count();
  };
  assert.equal(await pressed("tb"), "true");
  await page.locator('[data-gallery-direction="lr"]').click();
  await page.waitForFunction(() => location.hash === "#dev/process/lr");
  assert.equal(await pressed("lr"), "true", "switcher follows a click");
  assert.equal(await nodeCount(10), 10);
  await page.goBack();
  await page.waitForFunction(() => location.hash === "#dev/process");
  assert.equal(await pressed("tb"), "true", "Back returns to top to bottom");
  assert.equal(await nodeCount(17), 17);
  await page.goForward();
  await page.waitForFunction(() => location.hash === "#dev/process/lr");
  assert.equal(await pressed("lr"), "true", "Forward returns to left to right");
  await context.close();
  results.push(
    "history: switcher writes the URL; Back and Forward switch the fixture",
  );
  console.log(`ok  ${results.at(-1)}`);
} catch (error) {
  failures.push(`history: ${error.message}`);
  console.error(`FAIL history: ${error.message}`);
}
await browser.close();
if (failures.length) {
  console.error(`${failures.length} failure(s)`);
  process.exit(1);
}
console.log(`process-render: ${results.length}/13 passed`);
