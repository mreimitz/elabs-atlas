/** DG-96 T1: browser proof of the tree renderers on `#dev/tree`. The gallery reads no workspace or
 * catalog data and writes nothing, but run it from an isolated checkout anyway:
 *   pnpm exec vite --port 5613 --strictPort &
 *   TREE_URL=http://localhost:5613 TREE_EVIDENCE=docs/findings/2026-10-06-dg96-tree-render \
 *     node tests/tree-render.mjs
 */
/* global localStorage, document, window, getComputedStyle, process, console */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { PACK_INIT_SCRIPT, themeValue } from "./pack-values.mjs";

const base = process.env.TREE_URL ?? "http://localhost:5613";
const evidence = process.env.TREE_EVIDENCE;
if (evidence) await mkdir(evidence, { recursive: true });

const CAPABILITY = {
  nodes: 60,
  links: 59,
  cross: 3,
  labels: 3,
  names: [
    "Nova Cloud Analytics platform, root, 5 children. Everything a Nova Cloud tenant offers, by capability.",
    "Analytics, branch, 4 children, in Nova Cloud Analytics platform, depth 1",
    "Spaces and roles, branch, 1 child, in Identity and access, depth 3",
    "Sheets and charts, leaf, in Visualisation, depth 3",
  ],
  edgeNames: [
    "Insight Advisor to Associative engine, cross link: queries",
    "Nova Automate to Application automation, cross link: same engine",
  ],
};
const SCENES = {
  tb: { ...CAPABILITY, path: "tree", variant: "tidy" },
  lr: { ...CAPABILITY, path: "tree/lr", variant: "tidy" },
  radial: { ...CAPABILITY, path: "tree/radial", variant: "radial" },
  forest: {
    path: "tree/forest",
    variant: "tidy",
    nodes: 12,
    links: 9,
    cross: 4,
    labels: 3,
    names: [
      "Web shop, root, 3 children. The customer-facing storefront.",
      "Fulfilment, branch, 2 children, in Operations, depth 1",
      "Checkout, leaf, in Web shop, depth 1",
    ],
    edgeNames: [
      "Checkout to Shipping, cross link: depends on",
      "Product catalogue to Shared settings store, cross link: reads configuration from the shared settings store",
      "Sales reports to Picking, cross link",
    ],
  },
};

const browser = await chromium.launch();
const results = [];
const failures = [];
const metrics = {};
const focusPaint = {};

/**
 * A fresh context on the gallery. Called inside each check's `try`: a scene that fails to open is
 * recorded as that check's failure (its context closed here) and the run goes on.
 */
async function open(theme, width, path, density) {
  const context = await browser.newContext({
    viewport: { width, height: width > 600 ? 900 : 844 },
    reducedMotion: "reduce",
  });
  try {
    return await openIn(context, theme, path, density);
  } catch (error) {
    await context.close();
    throw error;
  }
}

async function openIn(context, theme, path, density) {
  await context.addInitScript(PACK_INIT_SCRIPT);
  await context.addInitScript(
    ([value, density]) => {
      // The app's own preference (src/shell/theme-preference.ts): the pack's light or dark theme | system.
      localStorage.setItem(
        globalThis.__atlasPack.preferenceKey,
        value === "dark"
          ? globalThis.__atlasPack.dark
          : globalThis.__atlasPack.light,
      );
      // components-tokens' ThemeProvider reads the density from its default storage key and
      // writes `data-density` on <html>, which scales every type role.
      if (density) localStorage.setItem("brand-ui-density", density);
    },
    [theme, density],
  );
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const problems = [];
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("response", (response) => {
    if (response.status() < 400) return;
    // A worktree whose node_modules is a symlink can 403 the self-hosted mono font.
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
    )
      problems.push(`console.${message.type()}: ${text}`);
  });
  await page.goto(`${base}/#dev/${path}`);
  await page.locator(".react-flow__node").first().waitFor();
  await page.waitForTimeout(1200);
  return { context, page, problems };
}

/** Everything one picture of a scene must show (see the README for the list). */
async function inspect(page, want) {
  return page.evaluate(async (want) => {
    const out = { errors: [] };
    const fail = (message) => out.errors.push(message);
    out.theme = document.documentElement.getAttribute("data-theme");
    out.density = document.documentElement.getAttribute("data-density");
    const nodes = [...document.querySelectorAll(".react-flow__node")];
    const edges = [...document.querySelectorAll(".react-flow__edge")];
    out.nodes = nodes.length;
    out.links = document.querySelectorAll('[data-slot="tree-link"]').length;
    out.cross = document.querySelectorAll('[data-slot="tree-cross"]').length;
    out.heads = document.querySelectorAll(
      '[data-slot="tree-cross-head"]',
    ).length;
    out.pills = document.querySelectorAll(
      '[data-slot="tree-cross-pill"]',
    ).length;
    out.edges = edges.length;
    out.names = nodes.map((n) => n.getAttribute("aria-label"));
    out.edgeNames = edges.map((e) => e.getAttribute("aria-label"));
    const viewport = document.querySelector(".react-flow__viewport");
    const zoom = new DOMMatrixReadOnly(getComputedStyle(viewport).transform).a;
    out.zoom = zoom;
    const switcher = document
      .querySelector('[role="group"]')
      .getBoundingClientRect();
    const controls = document
      .querySelector('[data-slot="canvas-navigation"]')
      ?.getBoundingClientRect();
    // Read-only keyboard descriptions: no arrow-key moves, no Delete.
    out.descriptions = [
      ...document.querySelectorAll(
        '[id^="react-flow__node-desc"], [id^="react-flow__edge-desc"]',
      ),
    ].map((d) => d.textContent);
    if (out.descriptions.length !== 2) fail("keyboard descriptions missing");
    for (const text of out.descriptions)
      if (/arrow|delete|remove/i.test(text))
        fail(`a keyboard description promises an edit: ${text}`);
    const inside = (r, x, y) =>
      r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    // Cards: fill the node box, keep their text inside, sit above every line.
    const cardRects = [];
    let hitChecked = 0;
    for (const node of nodes) {
      const card = node.querySelector('[data-slot="tree-node"]');
      if (!card) {
        fail(`${node.dataset.id}: no card`);
        continue;
      }
      if (
        card.offsetWidth !== node.offsetWidth ||
        card.offsetHeight !== node.offsetHeight
      )
        fail(
          `${node.dataset.id}: card ${card.offsetWidth}x${card.offsetHeight} vs node ${node.offsetWidth}x${node.offsetHeight}`,
        );
      const nodeW = parseFloat(node.style.width);
      const nodeH = parseFloat(node.style.height);
      if (
        Math.abs(nodeW - card.offsetWidth) > 0.5 ||
        Math.abs(nodeH - card.offsetHeight) > 0.5
      )
        fail(
          `${node.dataset.id}: card does not fill the rect ${nodeW}x${nodeH}`,
        );
      if (card.scrollHeight > card.clientHeight + 1)
        fail(`${node.dataset.id}: text overflows the card's height`);
      const title = card.querySelector('[data-slot="tree-node-title"]');
      const tr = title.getBoundingClientRect();
      const cr = card.getBoundingClientRect();
      if (tr.bottom > cr.bottom - 1 * zoom || tr.right > cr.right - 1 * zoom)
        fail(`${node.dataset.id}: title runs past the border`);
      cardRects.push(cr);
      const x = cr.left + cr.width / 2;
      const y = cr.top + cr.height / 2;
      if (
        x > 0 &&
        y > 0 &&
        x < window.innerWidth &&
        y < window.innerHeight &&
        !inside(switcher, x, y) &&
        !inside(controls, x, y)
      ) {
        const hit = document
          .elementFromPoint(x, y)
          ?.closest(".react-flow__node");
        if (hit !== node) fail(`${node.dataset.id}: covered at its centre`);
        hitChecked++;
      }
    }
    out.hitChecked = hitChecked;
    // Handles: present, invisible, not connectable.
    const handles = [...document.querySelectorAll(".react-flow__handle")];
    out.handles = handles.length;
    for (const h of handles) {
      if (getComputedStyle(h).opacity !== "0") fail("a handle is visible");
      if (h.classList.contains("connectable")) fail("a handle is connectable");
      if (h.getAttribute("aria-hidden") !== "true") fail("a handle is exposed");
    }
    // Lines: links solid and inert, cross links dashed tab stops with a head.
    for (const path of document.querySelectorAll('[data-slot="tree-link"]')) {
      const dash = getComputedStyle(path).strokeDasharray;
      if (dash !== "none") fail(`a link is dashed (${dash})`);
      const wrapper = path.closest(".react-flow__edge");
      if (wrapper.getAttribute("tabindex") === "0")
        fail("a link is a tab stop");
      // Hidden from assistive technology: no named role="img" per link.
      if (wrapper.getAttribute("aria-hidden") !== "true")
        fail("a link is exposed to assistive technology");
      if (wrapper.getAttribute("role") !== "presentation")
        fail(`a link has role ${wrapper.getAttribute("role")}`);
      if (
        wrapper.hasAttribute("aria-label") ||
        wrapper.hasAttribute("aria-roledescription")
      )
        fail("a link still carries a name or role description");
    }
    out.linkWrapper = (() => {
      const w = document
        .querySelector('[data-slot="tree-link"]')
        ?.closest(".react-flow__edge");
      return w
        ? ["role", "aria-hidden", "aria-label", "tabindex"]
            .map((a) => `${a}=${w.getAttribute(a)}`)
            .join(" ")
        : "";
    })();
    for (const path of document.querySelectorAll('[data-slot="tree-cross"]')) {
      const wrapper = path.closest(".react-flow__edge");
      if (wrapper.getAttribute("role") !== "group")
        fail(`a cross link has role ${wrapper.getAttribute("role")}`);
      if (!wrapper.getAttribute("aria-label")) fail("a cross link is unnamed");
      if (wrapper.getAttribute("aria-hidden")) fail("a cross link is hidden");
    }
    // Wrap agreement: every card drawn wraps its title on as many lines as its natural box (the
    // one the gallery measured, rebuilt here offscreen from a clone without the laid-out size),
    // and its box is what `measureTreeCard` makes of that natural box (rounded up, never past
    // max-width).
    const { measureTreeCard } = await import("/src/nodes/tree/tree-measure.ts");
    const host = document.createElement("div");
    host.style.cssText =
      "position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;display:flex;flex-direction:column;align-items:flex-start";
    document.body.append(host);
    let agree = 0;
    for (const node of nodes) {
      const card = node.querySelector('[data-slot="tree-node"]');
      if (!card) {
        fail(`${node.dataset.id}: no card to check the wrap of`);
        continue;
      }
      const clone = card.cloneNode(true);
      clone.removeAttribute("style");
      const holder = document.createElement("div");
      holder.style.width = "max-content";
      holder.append(clone);
      host.append(holder);
      const titleOf = (c) => c.querySelector('[data-slot="tree-node-title"]');
      const lh = parseFloat(getComputedStyle(titleOf(card)).lineHeight);
      const natural = Math.round(titleOf(clone).offsetHeight / lh);
      const drawn = Math.round(titleOf(card).offsetHeight / lh);
      const want = measureTreeCard(clone);
      const box = {
        width: parseFloat(getComputedStyle(card).width),
        height: parseFloat(getComputedStyle(card).height),
      };
      if (natural !== drawn)
        fail(`${node.dataset.id}: measured ${natural} lines, drawn ${drawn}`);
      else if (
        !want ||
        Math.abs(box.width - want.width) > 1 / 64 ||
        Math.abs(box.height - want.height) > 1 / 64
      )
        fail(
          `${node.dataset.id}: box ${box.width}x${box.height} vs measured ${JSON.stringify(want)}`,
        );
      else agree++;
    }
    host.remove();
    out.wrapAgree = agree;
    for (const path of document.querySelectorAll('[data-slot="tree-cross"]')) {
      const dash = getComputedStyle(path).strokeDasharray;
      if (!/^6(px)?,? 4(px)?$/.test(dash))
        fail(`a cross link is not dashed (${dash})`);
      const wrapper = path.closest(".react-flow__edge");
      if (wrapper.getAttribute("tabindex") !== "0")
        fail("a cross link is not a tab stop");
      if (!wrapper.querySelector("title")?.textContent)
        fail("a cross link has no tooltip");
    }
    // Labels: opaque pills, lines as given, never over a card.
    for (const pill of document.querySelectorAll(
      '[data-slot="tree-cross-pill"]',
    )) {
      const bg = getComputedStyle(pill).backgroundColor;
      const alpha = /rgba?\(([^)]+)\)/.exec(bg)?.[1].split(",")[3];
      if (alpha !== undefined && Number(alpha) < 1)
        fail(`a pill is see-through (${bg})`);
      if (/oklab|oklch|color\(/.test(bg) && /\/ ?0?\.\d/.test(bg))
        fail(`a pill is see-through (${bg})`);
      if (
        pill.scrollWidth > pill.clientWidth + 1 ||
        pill.scrollHeight > pill.clientHeight + 1
      )
        fail(`label text overflows its pill: ${pill.textContent}`);
      for (const line of pill.children)
        if (getComputedStyle(line).whiteSpace !== "pre")
          fail("a label line may re-wrap");
      // The lines fill the pill exactly (drawn at the block's line height, at any density).
      const linesHeight = [...pill.children].reduce(
        (sum, line) => sum + line.offsetHeight,
        0,
      );
      if (Math.abs(linesHeight - pill.clientHeight) > 0.5)
        fail(
          `pill lines ${linesHeight} px in a ${pill.clientHeight} px pill: ${pill.textContent}`,
        );
      const pr = pill.getBoundingClientRect();
      for (const cr of cardRects)
        if (
          pr.left < cr.right - 0.5 &&
          pr.right > cr.left + 0.5 &&
          pr.top < cr.bottom - 0.5 &&
          pr.bottom > cr.top + 0.5
        )
          fail(`a label covers a card: ${pill.textContent}`);
      if (!pill.getAttribute("title")) fail("a label has no tooltip");
    }
    // The family's card estimate against the card the browser drew (its natural box, measured
    // by the gallery). Report only: the switch-on lays out the measured box, never the estimate.
    const model = await import("/src/layout/families/tree-model.ts");
    const { measureProbe } = await import("/src/layout/measure-probe.ts");
    const measure = model.probeTreeMeasure(measureProbe);
    const rows = [];
    for (const node of nodes) {
      const card = node.querySelector('[data-slot="tree-node"]');
      if (!card) continue;
      const title = card.querySelector(
        '[data-slot="tree-node-title"]',
      ).textContent;
      const icon = card.querySelector('[data-slot="tree-node-icon"]')
        ? "x"
        : undefined;
      const est = model.estimateCard({ title, icon }, measure);
      const lines = Math.round(
        card
          .querySelector('[data-slot="tree-node-title"]')
          .getBoundingClientRect().height /
          zoom /
          18,
      );
      rows.push({
        id: node.dataset.id,
        dom: [card.offsetWidth, card.offsetHeight],
        estimate: [est.width, est.height],
        lines,
        icon: Boolean(icon),
      });
    }
    out.estimate = rows;
    // The card's real metrics, from one card.
    const card = nodes[0].querySelector('[data-slot="tree-node"]');
    const cs = getComputedStyle(card);
    out.cardMetrics = {
      padding: [
        cs.paddingTop,
        cs.paddingRight,
        cs.paddingBottom,
        cs.paddingLeft,
      ],
      border: cs.borderTopWidth,
      radius: cs.borderTopLeftRadius,
      minWidth: cs.minWidth,
      maxWidth: cs.maxWidth,
      title: (() => {
        const t = getComputedStyle(
          card.querySelector('[data-slot="tree-node-title"]'),
        );
        return `${t.fontSize}/${t.lineHeight} ${t.fontWeight}`;
      })(),
      gap: cs.columnGap,
    };
    void want;
    return out;
  }, want);
}

async function run(scene, theme, width, density) {
  const want = SCENES[scene];
  const label = `${scene}-${theme}-${width}${density ? `-${density}` : ""}`;
  let session;
  try {
    session = await open(theme, width, want.path, density);
    const { page, problems } = session;
    const got = await inspect(page, want);
    if (density)
      assert.equal(got.density, density, "density applied to <html>");
    assert.equal(got.theme, themeValue(theme), "theme");
    assert.deepEqual(problems, [], "console and network");
    assert.deepEqual(got.errors, [], "renderer checks");
    assert.equal(got.nodes, want.nodes, "nodes");
    assert.equal(got.links, want.links, "links");
    assert.equal(got.cross, want.cross, "cross links");
    assert.equal(got.heads, want.cross, "arrowheads");
    assert.equal(got.pills, want.labels, "label pills");
    assert.equal(got.edges, want.links + want.cross, "edges");
    assert.equal(got.handles, 2 * want.nodes, "two handles a card");
    for (const name of want.names)
      assert(got.names.includes(name), `name: ${name}`);
    for (const name of want.edgeNames)
      assert(got.edgeNames.includes(name), `edge name: ${name}`);
    assert(got.hitChecked > 0, "some card centres were hit-tested");
    assert.equal(got.wrapAgree, want.nodes, "measured and drawn wraps agree");
    if (evidence)
      await page.screenshot({ path: `${evidence}/tree-${label}.png` });
    if (width === 1440 && theme === "light" && !density) {
      metrics[scene] = { cardMetrics: got.cardMetrics, estimate: got.estimate };
    }
    results.push(
      `${label}: ok (zoom ${got.zoom.toFixed(2)}, ${got.hitChecked} centres hit, ${got.wrapAgree}/${want.nodes} wraps agree; link edge: ${got.linkWrapper})`,
    );
  } catch (error) {
    failures.push(`${label}: ${error.message}`);
    if (evidence && session)
      await session.page
        .screenshot({ path: `${evidence}/FAILED-tree-${label}.png` })
        .catch(() => {});
  } finally {
    await session?.context.close();
  }
}

/** A detail at zoom 1 around a node: the fit view of a 60-node tree is too small to read. */
async function detail(scene, theme, around, name) {
  let session;
  try {
    session = await open(theme, 1440, SCENES[scene].path);
    const { page, problems } = session;
    await page.evaluate((id) => {
      const node = document.querySelector(`.react-flow__node[data-id="${id}"]`);
      const m = /translate\(([-\d.]+)px, ?([-\d.]+)px\)/.exec(
        node.style.transform,
      );
      const x = Number(m[1]) + node.offsetWidth / 2;
      const y = Number(m[2]) + node.offsetHeight / 2;
      document.querySelector(".react-flow__viewport").style.transform =
        `translate(${720 - x}px, ${450 - y}px) scale(1)`;
    }, around);
    await page.waitForTimeout(300);
    assert.deepEqual(problems, [], "console and network");
    if (evidence) await page.screenshot({ path: `${evidence}/${name}.png` });
    results.push(`${name}: ok`);
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
  } finally {
    await session?.context.close();
  }
}

/** Keyboard: Tab reaches a cross link and a card; both show their focus indicator. */
async function focus(theme) {
  const label = `forest-${theme}-1440-focus`;
  let session;
  try {
    session = await open(theme, 1440, SCENES.forest.path);
    const { page, problems } = session;
    // Every card's resting paint, to tell the focus ring from the resting shadow.
    const resting = await page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll(".react-flow__node")].map((n) => {
          const cs = getComputedStyle(
            n.querySelector('[data-slot="tree-node"]'),
          );
          return [
            n.dataset.id,
            `${cs.boxShadow} | ${cs.outlineStyle} ${cs.outlineWidth}`,
          ];
        }),
      ),
    );
    let reached = { cross: false, card: false };
    for (let i = 0; i < 30 && !(reached.cross && reached.card); i++) {
      await page.keyboard.press("Tab");
      // Reduced motion shortens transitions to 0.01 ms (components-tokens), which still need a
      // frame to finish: read the painted state after one.
      await page.waitForTimeout(100);
      const active = await page.evaluate(() => {
        const a = document.activeElement;
        if (a?.classList.contains("react-flow__edge"))
          return { kind: "edge", name: a.getAttribute("aria-label") };
        if (a?.classList.contains("react-flow__node"))
          return { kind: "node", name: a.getAttribute("aria-label") };
        return { kind: a?.tagName ?? "none" };
      });
      if (active.kind === "edge" && !reached.cross) {
        // The focus layers of FlowEdgePath are painted on the dashed line.
        const painted = await page.evaluate(() => {
          const a = document.activeElement;
          const ring = a.querySelector('[data-slot="flow-edge-focus-ring"]');
          return {
            visible: a.matches(":focus-visible"),
            ring: ring ? getComputedStyle(ring).opacity : "missing",
            dash: ring?.getAttribute("stroke-dasharray"),
          };
        });
        assert.equal(painted.visible, true, "cross link focus-visible");
        assert.equal(painted.ring, "1", "cross link focus ring painted");
        assert.equal(painted.dash, "6 4", "focus ring keeps the dash");
        if (evidence)
          await page.screenshot({
            path: `${evidence}/tree-${label}-cross.png`,
          });
        reached.cross = true;
      }
      if (active.kind === "node" && !reached.card) {
        const painted = await page.evaluate(() => {
          const a = document.activeElement;
          const cs = getComputedStyle(
            a.querySelector('[data-slot="tree-node"]'),
          );
          return {
            id: a.dataset.id,
            visible: a.matches(":focus-visible"),
            paint: `${cs.boxShadow} | ${cs.outlineStyle} ${cs.outlineWidth}`,
          };
        });
        assert.equal(painted.visible, true, "card focus-visible");
        // The focused card's paint differs from its resting paint (the resting shadow-xs alone
        // would pass a "has a box-shadow" check).
        assert.notEqual(
          painted.paint,
          resting[painted.id],
          `card focus ring painted (${painted.paint})`,
        );
        focusPaint[theme] = {
          resting: resting[painted.id],
          focused: painted.paint,
        };
        if (evidence)
          await page.screenshot({ path: `${evidence}/tree-${label}-card.png` });
        reached.card = true;
      }
    }
    assert(reached.cross, "Tab reaches a cross link");
    assert(reached.card, "Tab reaches a card");
    assert.deepEqual(problems, [], "console and network");
    results.push(`${label}: ok`);
  } catch (error) {
    failures.push(`${label}: ${error.message}`);
  } finally {
    await session?.context.close();
  }
}

/** The viewport transform as `x y zoom`. */
const transformOf = (page) =>
  page.evaluate(() => {
    const m = new DOMMatrixReadOnly(
      getComputedStyle(document.querySelector(".react-flow__viewport"))
        .transform,
    );
    return { x: m.e, y: m.f, zoom: m.a };
  });
const near = (a, b) =>
  Math.abs(a.x - b.x) < 0.5 &&
  Math.abs(a.y - b.y) < 0.5 &&
  Math.abs(a.zoom - b.zoom) < 0.001;

/**
 * The fit frames the whole drawing once per scene: a pan survives a window resize (no re-fit),
 * and the Fit button gives exactly the initial fit of a fresh page at the new size.
 */
async function fitChecks() {
  const label = "fit";
  let session;
  let fresh;
  try {
    session = await open("light", 1440, SCENES.forest.path);
    const { page, problems } = session;
    const initial = await transformOf(page);
    await page.mouse.move(700, 800);
    await page.mouse.down();
    await page.mouse.move(560, 740, { steps: 6 });
    await page.mouse.up();
    // The last drag step lands a frame later: read the pan once it has settled.
    await page.waitForTimeout(400);
    const panned = await transformOf(page);
    assert(!near(panned, initial), "the drag panned the view");
    await page.setViewportSize({ width: 1100, height: 760 });
    await page.waitForTimeout(400);
    const resized = await transformOf(page);
    assert(
      near(resized, panned),
      `a resize does not re-fit: ${JSON.stringify(panned)} became ${JSON.stringify(resized)}`,
    );
    await page
      .locator(
        '[data-slot="canvas-navigation"] [data-slot="zoom-controls"] button',
      )
      .last()
      .click();
    await page.waitForTimeout(400);
    const refit = await transformOf(page);
    fresh = await open("light", 1100, SCENES.forest.path);
    await fresh.page.setViewportSize({ width: 1100, height: 760 });
    await fresh.page.reload();
    await fresh.page.locator(".react-flow__node").first().waitFor();
    await fresh.page.waitForTimeout(1200);
    const freshFit = await transformOf(fresh.page);
    assert(
      near(refit, freshFit),
      `Fit ${JSON.stringify(refit)} equals a fresh fit ${JSON.stringify(freshFit)}`,
    );
    assert.deepEqual(problems, [], "console and network");
    results.push(
      `${label}: ok (Fit = fresh whole-drawing fit, zoom ${refit.zoom.toFixed(3)})`,
    );
  } catch (error) {
    failures.push(`${label}: ${error.message}`);
  } finally {
    await session?.context.close();
    await fresh?.context.close();
  }
}

/** The route is the state: the switcher writes the URL; Back and Forward switch the scene. */
async function history() {
  let session;
  try {
    session = await open("light", 1440, "tree");
    const { page, problems } = session;
    await page.getByRole("button", { name: "Radial" }).click();
    await page.waitForFunction(
      () => window.location.hash === "#dev/tree/radial",
    );
    await page
      .locator('[aria-pressed="true"]', { hasText: "Radial" })
      .waitFor();
    await page.locator(".react-flow__node").first().waitFor();
    await page.goBack();
    await page.waitForFunction(() => window.location.hash === "#dev/tree");
    await page
      .locator('[aria-pressed="true"]', { hasText: "Top to bottom" })
      .waitFor();
    await page.goForward();
    await page.waitForFunction(
      () => window.location.hash === "#dev/tree/radial",
    );
    await page.locator(".react-flow__node").first().waitFor();
    assert.equal(await page.locator(".react-flow__node").count(), 60);
    assert.deepEqual(problems, [], "console and network");
    results.push("history: ok");
  } catch (error) {
    failures.push(`history: ${error.message}`);
  } finally {
    await session?.context.close();
  }
}

// `TREE_ONLY=fit,focus` runs just those groups (scenes, density, fit, focus, detail, history).
const only = process.env.TREE_ONLY?.split(",");
const runs = (group) => !only || only.includes(group);

if (runs("scenes"))
  for (const scene of Object.keys(SCENES))
    for (const theme of ["light", "dark"])
      for (const width of [1440, 390]) await run(scene, theme, width);
if (runs("density")) {
  // The label pill at a larger density: text-caption's own line height grows, the pill's do not.
  await run("forest", "light", 1440, "spacious");
  // Long capability titles reach the card's 240 px ceiling, which is fractional at these
  // densities (spacious 268.8 px, compact 213.12 px): wrap agreement must hold there too.
  await run("tb", "light", 1440, "spacious");
  await run("tb", "light", 1440, "compact");
}
if (runs("fit")) await fitChecks();
if (runs("focus")) {
  await focus("light");
  await focus("dark");
}
if (runs("detail")) {
  await detail("tb", "light", "engine", "tree-tb-light-detail");
  await detail("tb", "dark", "quality", "tree-tb-dark-detail");
  await detail("lr", "light", "analytics", "tree-lr-light-detail");
  await detail("radial", "light", "platform", "tree-radial-light-detail");
  await detail("radial", "dark", "analytics", "tree-radial-dark-detail");
}
if (runs("history")) await history();
await browser.close();

if (evidence)
  await writeFile(
    `${evidence}/card-metrics.json`,
    `${JSON.stringify({ focusPaint, ...metrics }, null, 2)}\n`,
  );
for (const line of results) console.log(line);
for (const line of failures) console.error(`FAIL ${line}`);
const total = results.length + failures.length;
console.log(`tree-render: ${results.length}/${total} passed`);
process.exit(failures.length ? 1 : 0);
