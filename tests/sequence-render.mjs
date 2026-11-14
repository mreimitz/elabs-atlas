/** DG-92 S3: browser proof of the sequence renderers on `#dev/sequence`. The gallery reads no
 * workspace or catalog data, but run it from an isolated checkout anyway:
 *   pnpm exec vite --port 5481 --strictPort &
 *   SEQ_URL=http://localhost:5481 SEQ_EVIDENCE=docs/findings/2026-10-04-dg92-sequence-render \
 *     node tests/sequence-render.mjs
 */
/* global localStorage, document, getComputedStyle, process, console */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { PACK_INIT_SCRIPT, themeValue } from "./pack-values.mjs";

const base = process.env.SEQ_URL ?? "http://localhost:5481";
const evidence = process.env.SEQ_EVIDENCE;
if (evidence) await mkdir(evidence, { recursive: true });

const EXPECTED_EDGES = 14;
const EXPECTED_NODES = 9; // 6 participants, 2 fragments, 1 note
const KIND_LOOK = {
  sync: { head: "filled", line: "solid" },
  async: { head: "open", line: "solid" },
  return: { head: "open", line: "dashed" },
  create: { head: "open", line: "dashed" },
  destroy: { head: "filled", line: "solid" },
  self: { head: "filled", line: "solid" },
};

const browser = await chromium.launch();
const results = [];
const failures = [];

async function run(theme, width) {
  const label = `${theme}-${width}`;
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
    // A failed resource load is judged by the response handler below (it knows the URL).
    if (text.startsWith("Failed to load resource")) return;
    if (
      message.type() === "error" ||
      /react flow|xyflow|couldn't create edge|\[ReactFlow\]/i.test(text)
    ) {
      problems.push(`console.${message.type()}: ${text}`);
    }
  });
  await page.goto(`${base}/#dev/sequence`);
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

  const counts = await page.evaluate(() => ({
    nodes: document.querySelectorAll(".react-flow__node").length,
    edges: document.querySelectorAll(".react-flow__edge").length,
    paths: document.querySelectorAll('[data-slot="message-edge"]').length,
    heads: document.querySelectorAll('[data-slot="message-edge-head"]').length,
  }));
  assert.equal(counts.nodes, EXPECTED_NODES, `${label}: node count`);
  assert.equal(counts.edges, EXPECTED_EDGES, `${label}: every edge rendered`);
  assert.equal(counts.paths, EXPECTED_EDGES, `${label}: message paths`);
  assert.equal(counts.heads, EXPECTED_EDGES, `${label}: arrowheads`);

  // Per kind: head shape and dash, as data and as computed style.
  const looks = await page.evaluate(() =>
    [...document.querySelectorAll(".react-flow__edge")].map((edge) => {
      const path = edge.querySelector('[data-slot="message-edge"]');
      const head = edge.querySelector('[data-slot="message-edge-head"]');
      const dash = path ? getComputedStyle(path).strokeDasharray : "";
      return {
        kind: path?.getAttribute("data-kind"),
        head: head?.getAttribute("data-head"),
        tag: head?.tagName.toLowerCase(),
        fill: head ? getComputedStyle(head).fill : "",
        dash,
        label: edge.getAttribute("aria-label"),
      };
    }),
  );
  for (const look of looks) {
    const want = KIND_LOOK[look.kind];
    assert(want, `${label}: unknown kind ${look.kind}`);
    assert.equal(look.head, want.head, `${label}: ${look.kind} head`);
    // An open head must be a polyline: a polygon would close its third side.
    assert.equal(
      look.tag,
      want.head === "open" ? "polyline" : "polygon",
      `${label}: ${look.kind} head element`,
    );
    assert.equal(
      look.fill === "none",
      want.head === "open",
      `${label}: ${look.kind} head paint (${look.fill})`,
    );
    assert.equal(
      look.dash !== "none" && look.dash !== "",
      want.line === "dashed",
      `${label}: ${look.kind} dash (${look.dash})`,
    );
    assert.match(
      look.label ?? "",
      new RegExp(`^.+ to .+: .+, ${look.kind}`),
      `${label}: edge aria-label (${look.label})`,
    );
  }
  assert(
    looks.some(
      (look) =>
        look.label ===
        "Shopper to Edge gateway: POST /orders, sync, HTTPS 443, secured by TLS, walkthrough step 1",
    ),
    `${label}: exact aria-label for message 1`,
  );
  assert.deepEqual(
    [...new Set(looks.map((look) => look.kind))].sort(),
    Object.keys(KIND_LOOK).sort(),
    `${label}: every message kind drawn`,
  );

  // Participants carry an accessible name; the header shows the stereotype word.
  const names = await page.evaluate(() =>
    [...document.querySelectorAll('[data-slot="seq-participant"]')].map(
      (node) => ({
        name: node.closest(".react-flow__node")?.getAttribute("aria-label"),
        stereotype: node.querySelector(
          '[data-slot="seq-participant-stereotype"]',
        )?.textContent,
      }),
    ),
  );
  assert.equal(names.length, 6, `${label}: participants`);
  for (const entry of names) {
    assert.match(entry.name ?? "", /, \w+ participant/, `${label}: name`);
    assert.match(entry.stereotype ?? "", /^«\w+»$/, `${label}: cue`);
  }
  assert.equal(
    await page.locator('[data-slot="seq-activation"]').count(),
    7,
    `${label}: bars`,
  );
  assert.equal(
    await page.locator('[data-slot="seq-activation"][data-depth="2"]').count(),
    1,
    `${label}: depth-2 bar`,
  );
  assert.equal(await page.locator('[data-slot="seq-destroy"]').count(), 1);
  assert.equal(
    await page.locator('[data-slot="seq-fragment-separator"]').count(),
    2,
    `${label}: else and and separators`,
  );
  assert.equal(await page.locator('[data-slot="seq-note"]').count(), 1);
  assert(
    (await page.locator('[data-slot="edge-label-cluster-protocol"]').count()) >=
      4,
    `${label}: protocol chips`,
  );

  // Keyboard: Tab from the canvas reaches a node, and its focus indicator is painted.
  await page.locator(".react-flow__pane").click({ position: { x: 5, y: 5 } });
  let focusedNode = false;
  for (let i = 0; i < 40 && !focusedNode; i += 1) {
    await page.keyboard.press("Tab");
    focusedNode = await page.evaluate(() =>
      document.activeElement?.classList.contains("react-flow__node"),
    );
  }
  assert(focusedNode, `${label}: Tab reaches a node`);
  const focus = await page.evaluate(() => {
    const node = document.activeElement;
    const card = node?.querySelector('[data-slot="seq-participant-header"]');
    const style = card ? getComputedStyle(card) : null;
    return {
      matches: node?.matches(":focus-visible"),
      shadow: style?.boxShadow ?? "none",
      outline: style?.outlineStyle ?? "none",
      name: node?.getAttribute("aria-label"),
    };
  });
  assert(focus.matches, `${label}: node focus-visible`);
  assert(
    focus.shadow !== "none" || focus.outline !== "none",
    `${label}: focus ring painted on the header (${focus.shadow})`,
  );
  // An edge is focusable too.
  const edgeFocus = await page.evaluate(() => {
    const edge = document.querySelector(".react-flow__edge");
    edge?.focus();
    return {
      focusable: document.activeElement === edge,
      tab: edge?.getAttribute("tabindex"),
    };
  });
  assert(edgeFocus.focusable, `${label}: edge takes focus`);

  assert.deepEqual(problems, [], `${label}: console problems`);
  if (evidence) {
    await page.keyboard.press("Escape");
    await page.evaluate(() => document.activeElement?.blur());
    await page.screenshot({ path: `${evidence}/sequence-${label}.png` });
    // The focused-node view, for the keyboard evidence.
    await page.locator('[data-id="auth"]').focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await page.screenshot({
      path: `${evidence}/sequence-${label}-focus.png`,
    });
  }
  results.push(
    `${label}: ${counts.nodes} nodes, ${counts.edges} edges, heads/dashes per kind ok, focus ${focus.name}`,
  );
  await context.close();
}

for (const theme of ["light", "dark"]) {
  for (const width of [1440, 390]) {
    try {
      await run(theme, width);
      console.log(`ok  ${results.at(-1)}`);
    } catch (error) {
      failures.push(`${theme}-${width}: ${error.message}`);
      console.error(`FAIL ${theme}-${width}: ${error.message}`);
    }
  }
}
await browser.close();
if (failures.length) {
  console.error(`${failures.length} failure(s)`);
  process.exit(1);
}
console.log(`sequence-render: ${results.length}/4 passed`);
