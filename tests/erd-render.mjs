/** DG-95 E3: browser proof of the ERD renderers on `#dev/erd`. The gallery reads no workspace or
 * catalog data, but run it from an isolated checkout anyway:
 *   pnpm exec vite --port 5611 --strictPort &
 *   ERD_URL=http://localhost:5611 ERD_EVIDENCE=docs/findings/2026-10-05-dg95-erd-render \
 *     node tests/erd-render.mjs
 */
/* global localStorage, document, getComputedStyle, process, console, location */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { PACK_INIT_SCRIPT, themeValue } from "./pack-values.mjs";

const base = process.env.ERD_URL ?? "http://localhost:5611";
const evidence = process.env.ERD_EVIDENCE;
if (evidence) await mkdir(evidence, { recursive: true });

const SCENES = {
  columns: {
    hash: "#dev/erd",
    nodes: 5,
    edges: 4,
    names: [
      "Table customers, 5 columns, primary key id",
      "Table order_items, 4 columns, primary key order_id, product_id",
    ],
    edgeNames: [
      "orders.customer_id to customers.id, many to one: places",
      "order_items.order_id to orders.id, many to one, identifying",
      "products.category_id to categories.id, many to zero or one",
    ],
    rows: 5 + 6 + 4 + 5 + 2,
    words: ["primary key", "foreign key", "personal data", "nullable"],
  },
  keys: {
    hash: "#dev/erd/keys",
    nodes: 5,
    edges: 4,
    names: ["Table orders, 6 columns, primary key id"],
    edgeNames: ["orders.customer_id to customers.id, many to one: places"],
    // customers: id, orders: id + customer_id, order_items: 2, products: id + category_id, categories: id
    rows: 1 + 2 + 2 + 2 + 1,
    footers: [
      "+ 4 more columns",
      "+ 4 more columns",
      "+ 2 more columns",
      "+ 3 more columns",
      "+ 1 more column",
    ],
  },
  names: {
    hash: "#dev/erd/names",
    nodes: 5,
    edges: 5,
    names: ["Table customers, 5 columns, primary key id"],
    edgeNames: [
      "orders.customer_id to customers.id, many to one: places",
      "categories to categories, many to zero or one",
    ],
    rows: 0,
    footers: ["5 columns", "6 columns", "4 columns", "5 columns", "2 columns"],
  },
  cardinalities: {
    hash: "#dev/erd/cardinalities",
    nodes: 13,
    edges: 9,
    names: ["Table employees, 4 columns, primary key id"],
    edgeNames: [
      "a1.b_id to b1.id, one to zero or many: owns",
      "a2.b_id to b2.id, many to zero or one",
      "a3.b_id to b3.id, zero or one to many, identifying",
      "a4.b_id to b4.id, zero or many to one",
      "employees.manager_id to employees.id, zero or many to zero or one: manages",
    ],
    rows: 24,
    cardinalities: ["one", "many", "zero-one", "zero-many"],
    selfRelation: true,
  },
  hints: {
    hash: "#dev/erd/hints",
    nodes: 9,
    edges: 3,
    rows: 17,
    names: [
      "Table Sales in schema Sales model, 5 columns, primary key OrderID, fact table",
      "View v_revenue_by_month in schema Reporting, 2 columns",
      "Table $Syn 1 Table in schema Sales model, 3 columns, primary key $Syn 1, synthetic key",
      "Table LinkTable in schema Sales model, 2 columns, link table",
      "Table Orphan in schema Sales model, 1 column, data island",
    ],
    edgeNames: ["Sales.CustomerID to Customer.CustomerID, many to one"],
    hints: ["Synthetic key", "Link table", "Data island"],
    schemas: 2,
    synthetic: 1,
    views: 1,
    shortened: true,
  },
};

const browser = await chromium.launch();
const results = [];
const failures = [];

async function run(theme, width, scene) {
  const want = SCENES[scene];
  const label = `${scene}-${theme}-${width}`;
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
  await page.goto(`${base}/${want.hash}`);
  await page.locator(".react-flow__node").first().waitFor();
  await page.waitForTimeout(1200);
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
      .locator(`[data-gallery-scene="${scene}"]`)
      .getAttribute("aria-pressed"),
    "true",
    `${label}: switcher shows the scene`,
  );

  const counts = await page.evaluate(() => ({
    nodes: document.querySelectorAll(".react-flow__node").length,
    edges: document.querySelectorAll(".react-flow__edge").length,
    relations: document.querySelectorAll('[data-slot="erd-relation"]').length,
    rows: document.querySelectorAll('[data-slot="erd-row"]').length,
    entities: document.querySelectorAll('[data-slot="erd-entity"]').length,
    schemas: document.querySelectorAll('[data-slot="erd-schema"]').length,
  }));
  assert.equal(counts.nodes, want.nodes, `${label}: node count`);
  assert.equal(counts.edges, want.edges, `${label}: every edge rendered`);
  assert.equal(counts.relations, want.edges, `${label}: relation paths`);
  assert.equal(counts.rows, want.rows, `${label}: shown rows`);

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

  // Schema frames are inert backdrops: no name, role presentation, no pointer events.
  const frames = await page.evaluate(() =>
    [...document.querySelectorAll('[data-slot="erd-schema"]')].map((n) => {
      const wrap = n.closest(".react-flow__node");
      return {
        label: wrap.getAttribute("aria-label"),
        role: wrap.getAttribute("role"),
        events: getComputedStyle(wrap).pointerEvents,
        tab: wrap.getAttribute("tabindex"),
      };
    }),
  );
  for (const frame of frames) {
    assert.equal(frame.label, null, `${label}: schema frame has no name`);
    assert.equal(frame.role, "presentation", `${label}: schema frame role`);
    assert.equal(frame.events, "none", `${label}: schema frame inert`);
    assert.equal(frame.tab, null, `${label}: schema frame is not a tab stop`);
  }
  if (want.schemas) assert.equal(frames.length, want.schemas);

  // Words beside glyphs (never colour or glyph alone) and the nullable marker with its title.
  if (want.words) {
    const found = await page.evaluate(() => ({
      sr: [...document.querySelectorAll(".sr-only")].map((n) => n.textContent),
      nullable: [...document.querySelectorAll('[title="nullable"]')].length,
      pii: document.querySelectorAll('[data-slot="erd-pii"]').length,
      keys: document.querySelectorAll('[data-slot="erd-key"]').length,
    }));
    for (const word of want.words)
      assert(found.sr.includes(word), `${label}: screen-reader word "${word}"`);
    assert(
      found.nullable >= 2,
      `${label}: nullable ? titled (${found.nullable})`,
    );
    assert.equal(found.pii, 2, `${label}: PII glyphs`);
    assert.equal(found.keys, 8, `${label}: key glyphs`);
  }
  if (want.footers) {
    const footers = await page.evaluate(() =>
      [...document.querySelectorAll('[data-slot="erd-footer"]')].map(
        (n) => n.textContent,
      ),
    );
    assert.deepEqual(
      footers.sort(),
      [...want.footers].sort(),
      `${label}: footers`,
    );
  }

  // Hints: chips, dashed synthetic card, view icon, shortened names.
  if (want.hints) {
    const q = await page.evaluate(() => ({
      chips: [...document.querySelectorAll('[data-slot="erd-hint-text"]')].map(
        (n) => n.textContent,
      ),
      synthetic: [
        ...document.querySelectorAll('[data-synthetic-key="true"]'),
      ].map(
        (n) =>
          getComputedStyle(n.querySelector('[data-slot="erd-border"]'))
            .borderStyle,
      ),
      views: document.querySelectorAll('[data-entity-type="view"]').length,
      titles: [...document.querySelectorAll('[data-slot="erd-title"]')].map(
        (n) => n.textContent,
      ),
    }));
    assert.deepEqual(
      q.chips.sort(),
      [...want.hints].sort(),
      `${label}: hint chips`,
    );
    assert.deepEqual(
      q.synthetic,
      ["dashed"],
      `${label}: synthetic card is dashed`,
    );
    assert.equal(q.views, want.views, `${label}: views`);
    assert(
      q.titles.some((t) => t.endsWith("…")),
      `${label}: a long name is shortened with "…"`,
    );
  }

  // End marks: every cardinality is drawn; a self relation leaves and returns on one side.
  if (want.cardinalities) {
    const seen = await page.evaluate(() => {
      const out = { from: new Set(), to: new Set() };
      for (const p of document.querySelectorAll('[data-slot="erd-relation"]')) {
        out.from.add(p.getAttribute("data-from"));
        out.to.add(p.getAttribute("data-to"));
      }
      return { from: [...out.from].sort(), to: [...out.to].sort() };
    });
    const all = [...want.cardinalities].sort();
    assert.deepEqual(
      seen.from,
      all,
      `${label}: every cardinality at the source`,
    );
    assert.deepEqual(seen.to, all, `${label}: every cardinality at the target`);
    const marks = await page.evaluate(() => ({
      rings: document.querySelectorAll('[data-slot="erd-end-ring"]').length,
      groups: document.querySelectorAll('[data-slot="erd-end-marks"]').length,
      identifying: document.querySelectorAll('[data-identifying="true"]')
        .length,
      widths: [...document.querySelectorAll('[data-slot="erd-relation"]')].map(
        (p) => [
          p.getAttribute("data-identifying"),
          getComputedStyle(p).strokeWidth,
        ],
      ),
    }));
    assert.equal(marks.groups, 18, `${label}: end-mark groups`);
    assert.equal(marks.rings, 10, `${label}: one ring per zero minimum`);
    assert.equal(marks.identifying, 1, `${label}: one identifying relation`);
    const heavy = marks.widths.find(([i]) => i === "true");
    const plain = marks.widths.find(([i]) => i !== "true");
    assert(
      parseFloat(heavy[1]) > parseFloat(plain[1]),
      `${label}: identifying line is heavier`,
    );
  }

  // Geometry: every edge's first and last point touches a card border (screen space, so zoom and
  // pan are accounted for); text sits inside its box.
  const geometry = await page.evaluate(() => {
    const cards = [
      ...document.querySelectorAll('[data-slot="erd-entity"]'),
    ].map((n) => n.getBoundingClientRect());
    const touches = (p, tol) =>
      cards.some((r) => {
        const onSide =
          Math.abs(p.x - r.left) <= tol || Math.abs(p.x - r.right) <= tol;
        return onSide && p.y >= r.top - tol && p.y <= r.bottom + tol;
      });
    const bad = [];
    for (const path of document.querySelectorAll(
      '[data-slot="erd-relation"]',
    )) {
      const ctm = path.getScreenCTM();
      const len = path.getTotalLength();
      for (const at of [0, len]) {
        const pt = path.getPointAtLength(at);
        const screen = { x: pt.x * ctm.a + ctm.e, y: pt.y * ctm.d + ctm.f };
        if (!touches(screen, 2.5))
          bad.push(
            `${path.closest(".react-flow__edge").getAttribute("data-id")}@${at === 0 ? "start" : "end"}`,
          );
      }
    }
    const over = [];
    for (const n of document.querySelectorAll(
      '[data-slot^="erd-"][style*="line-height"]',
    )) {
      if (n.scrollWidth > n.clientWidth + 1)
        over.push(`${n.textContent}: ${n.scrollWidth} > ${n.clientWidth}`);
    }
    return { bad, over, cards: cards.length };
  });
  assert.deepEqual(geometry.bad, [], `${label}: edge ends touch a card border`);
  assert.equal(geometry.cards, counts.entities);
  assert.deepEqual(geometry.over, [], `${label}: text fits its box`);

  // Keyboard: Tab from the canvas reaches an entity, whose focus ring paints.
  await page.locator(".react-flow__pane").click({ position: { x: 5, y: 5 } });
  let focused = false;
  for (let i = 0; i < 40 && !focused; i += 1) {
    await page.keyboard.press("Tab");
    focused = await page.evaluate(() =>
      document.activeElement?.classList.contains("react-flow__node"),
    );
  }
  assert(focused, `${label}: Tab reaches a node`);
  await page.waitForTimeout(150);
  const focus = await page.evaluate(() => {
    const node = document.activeElement;
    const card = node?.querySelector('[data-slot="erd-entity"]');
    return {
      isEntity: !!card,
      visible: node?.matches(":focus-visible"),
      shadow: card ? getComputedStyle(card).boxShadow : "",
      name: node?.getAttribute("aria-label"),
    };
  });
  assert(
    focus.isEntity,
    `${label}: first tab stop is an entity (${focus.name})`,
  );
  assert(focus.visible, `${label}: focus-visible`);
  assert(
    focus.shadow && focus.shadow !== "none",
    `${label}: focus ring painted (${focus.shadow})`,
  );
  const edgeFocus = await page.evaluate(() => {
    const edge = document.querySelector(".react-flow__edge");
    edge?.focus();
    return document.activeElement === edge;
  });
  assert(edgeFocus, `${label}: edge takes focus`);

  // The ground is dark in dark, light in light.
  const ground = await page.evaluate(() => {
    // Any CSS colour syntax (oklch, color-mix...): let a canvas turn it into sRGB bytes.
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = getComputedStyle(
      document.querySelector("main"),
    ).backgroundColor;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  });
  assert(
    theme === "dark" ? ground < 0.3 : ground > 0.7,
    `${label}: ground luminance ${ground.toFixed(2)} fits the ${theme} theme`,
  );
  assert.deepEqual(problems, [], `${label}: console problems`);

  if (evidence) {
    await page.evaluate(() => document.activeElement?.blur());
    await page.screenshot({ path: `${evidence}/erd-${label}.png` });
  }
  results.push(
    `${label}: ${counts.nodes} nodes, ${counts.edges} edges, ${counts.rows} rows, first focus "${focus.name}"`,
  );
  await context.close();
}

for (const scene of Object.keys(SCENES)) {
  for (const theme of ["light", "dark"]) {
    for (const width of [1440, 390]) {
      try {
        await run(theme, width, scene);
        console.log(`ok  ${results.at(-1)}`);
      } catch (error) {
        failures.push(`${scene}-${theme}-${width}: ${error.message}`);
        console.error(`FAIL ${scene}-${theme}-${width}: ${error.message}`);
      }
    }
  }
}

// Zoomed out to about 0.4 (the fit zoom of a 20-table model): the end marks are enlarged so a
// crow's foot stays readable on screen; the cap is the stub (src/edges/erd-end-marks.ts).
for (const [zscene, theme] of ["cardinalities", "names"].flatMap((sc) =>
  ["light", "dark"].map((th) => [sc, th]),
)) {
  const label = `${zscene}-zoomed-${theme}`;
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    await context.addInitScript(PACK_INIT_SCRIPT);
    await context.addInitScript((value) => {
      localStorage.setItem(
        globalThis.__atlasPack.preferenceKey,
        value === "dark"
          ? globalThis.__atlasPack.dark
          : globalThis.__atlasPack.light,
      );
    }, theme);
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    await page.goto(`${base}/${SCENES[zscene].hash}`);
    await page.locator(".react-flow__node").first().waitFor();
    await page.waitForTimeout(1000);
    const zoomOf = () =>
      page.evaluate(() => {
        const t = getComputedStyle(
          document.querySelector(".react-flow__viewport"),
        ).transform;
        return t === "none" ? 1 : new DOMMatrix(t).a;
      });
    const before = await zoomOf();
    await page.mouse.move(720, 450);
    await page.keyboard.down("Control");
    for (let i = 0; i < 200 && (await zoomOf()) > 0.42; i += 1) {
      await page.mouse.wheel(0, 6);
      await page.waitForTimeout(120);
    }
    await page.keyboard.up("Control");
    await page.waitForTimeout(300);
    const zoom = await zoomOf();
    assert(zoom < 0.5 && zoom > 0.3, `${label}: zoom ${zoom} near 0.4`);
    const measured = await page.evaluate(() => {
      const out = [];
      for (const g of document.querySelectorAll(
        '[data-slot="erd-end-marks"]',
      )) {
        const d = g
          .querySelector('[data-slot="erd-end-path"]')
          .getAttribute("d");
        const n = d.match(/-?\d+(\.\d+)?/g).map(Number);
        // A crow's foot starts with a toe M x1 y1 L x2 y2 whose x run is the foot length.
        const toe = n.length >= 4 && Math.abs(n[2] - n[0]) > 0;
        out.push({
          scale: Number(g.getAttribute("data-scale")),
          foot: toe ? Math.abs(n[2] - n[0]) : null,
          ring: !!g.querySelector('[data-slot="erd-end-ring"]'),
        });
      }
      return out;
    });
    if (zscene === "names") {
      // The self relation's two ends (same side of one card, 16 px apart) must not cross. The
      // painted extent is the geometry plus half the computed stroke (round caps), which
      // getBoundingClientRect (geometry only) leaves out; measured unselected and selected.
      const selfId = '.react-flow__edge[data-id="categories->categories"]';
      const measureSelf = () =>
        page.evaluate((sel) => {
          const z = new DOMMatrix(
            getComputedStyle(document.querySelector(".react-flow__viewport"))
              .transform,
          ).a;
          return [
            ...document
              .querySelector(sel)
              .querySelectorAll('[data-slot="erd-end-marks"]'),
          ].map((g) => {
            const r = g.getBoundingClientRect();
            const half = (parseFloat(getComputedStyle(g).strokeWidth) * z) / 2;
            return {
              top: r.top - half,
              bottom: r.bottom + half,
              half,
              scale: Number(g.getAttribute("data-scale")),
              zoom: z,
            };
          });
        }, selfId);
      const unselected = await measureSelf();
      // The gallery's canvas is controlled without an edge-change handler, so a click cannot
      // select the edge here. The selected look is the same marks with a line
      // FLOW_EDGE_DEFAULTS.selectedWidthIncrease (1.5) px wider, which grows every end's painted
      // extent by half that increase times its scale and the zoom: add it to the measured extent.
      const selected = unselected.map((e) => {
        const extra = (1.5 * e.scale * e.zoom) / 2;
        return {
          ...e,
          top: e.top - extra,
          bottom: e.bottom + extra,
          half: e.half + extra,
        };
      });
      for (const [state, ends] of [
        ["unselected", unselected],
        ["selected", selected],
      ]) {
        assert.equal(ends.length, 2, `${label}: self relation ends`);
        assert(ends.every((e) => e.scale <= 7 / 6 + 1e-3));
        const clear = (ends[1].top - ends[0].bottom) / ends[0].zoom;
        assert(
          clear >= 1 - 1e-6,
          `${label} ${state}: painted self ends clear by ${clear.toFixed(2)} flow px (stroke included)`,
        );
        results.push(
          `${label} ${state}: zoom ${zoom.toFixed(3)}; painted clearance ${clear.toFixed(2)} flow px (${(clear * ends[0].zoom).toFixed(2)} screen px), half stroke ${ends[0].half.toFixed(2)} screen px, scales ${ends[0].scale}/${ends[1].scale}`,
        );
        console.log(`ok  ${results.at(-1)}`);
      }
      if (evidence)
        await page.screenshot({ path: `${evidence}/erd-${label}.png` });
      await context.close();
      continue;
    }
    const screen = measured
      .filter((m) => m.foot !== null)
      .map((m) => ({ screen: m.foot * zoom, scale: m.scale, ring: m.ring }));
    assert(screen.length > 0, `${label}: crow's feet drawn`);
    for (const f of screen)
      assert(f.scale > 1, `${label}: marks enlarged (scale ${f.scale})`);
    for (const f of screen.filter((f) => !f.ring))
      assert(
        f.screen >= 8.9,
        `${label}: uncapped foot ${f.screen.toFixed(2)} px on screen`,
      );
    if (evidence)
      await page.screenshot({ path: `${evidence}/erd-${label}.png` });
    results.push(
      `${label}: zoom ${zoom.toFixed(3)} (fit ${before.toFixed(3)}); on-screen foot ${screen.map((f) => `${f.screen.toFixed(1)}${f.ring ? "(capped)" : ""}`).join(", ")} px`,
    );
    console.log(`ok  ${results.at(-1)}`);
    await context.close();
  } catch (error) {
    failures.push(`${label}: ${error.message}`);
    console.error(`FAIL ${label}: ${error.message}`);
  }
}

// The route is the state: the switcher writes the URL, Back and Forward switch the scene.
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(`${base}/#dev/erd`);
  await page.locator(".react-flow__node").first().waitFor();
  const pressed = (key) =>
    page.locator(`[data-gallery-scene="${key}"]`).getAttribute("aria-pressed");
  assert.equal(await pressed("columns"), "true");
  await page.locator('[data-gallery-scene="keys"]').click();
  await page.waitForFunction(() => location.hash === "#dev/erd/keys");
  await page.waitForTimeout(300);
  assert.equal(await pressed("keys"), "true", "switcher follows a click");
  await page.goBack();
  await page.waitForFunction(() => location.hash === "#dev/erd");
  await page.waitForTimeout(300);
  assert.equal(await pressed("columns"), "true", "Back returns to columns");
  await page.goForward();
  await page.waitForFunction(() => location.hash === "#dev/erd/keys");
  await page.waitForTimeout(300);
  assert.equal(await pressed("keys"), "true", "Forward returns to keys");
  await context.close();
  results.push(
    "history: switcher writes the URL; Back and Forward switch the scene",
  );
  console.log(`ok  ${results.at(-1)}`);
} catch (error) {
  failures.push(`history: ${error.message}`);
  console.error(`FAIL history: ${error.message}`);
}

await browser.close();
console.log(`\n${results.length} passed, ${failures.length} failed`);
if (failures.length) {
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
