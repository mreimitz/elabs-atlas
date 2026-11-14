/* DG-92 S4a2 browser proof: the sequence Full/Compact lenses, the message-kind legend and the
 * per-sheet export of long sequences. Run from the root of an isolated checkout (it writes
 * workspace/_lens/ and removes it):
 *   URL=http://localhost:5501 MAIN_URL=http://localhost:5503 \
 *   OUT=docs/findings/2026-10-04-dg92-sequence-lenses/ node tests/sequence-lenses.mjs
 * `ONLY=a,c` runs only those parts. MAIN_URL is a server of detached main for part (b).
 *
 * (a) Full and Compact switch by click (top bar, or the options menu on a phone) and by L:
 *     Compact hides returns and bars and closes the rows up; geometry has zero issues in both
 *     lenses; the document text and the history counts do not move; light and dark, 1440 and 390.
 * (b) Architecture: L and Technical/Visual behave as on main, also after visiting a sequence tab.
 * (c) The legend lists exactly the kinds drawn, with the renderer's head and dash; it is clear of
 *     the drawing, in the canvas and in the exported picture.
 * (d) Long sequence export: one file per sheet, repeated headers on continuation sheets, SHEET
 *     n / N, text at least the canvas size; whole-picture PNG and SVG at readable size.
 * (e) A story step in Compact shows Full while it plays; Compact returns when it ends.
 * (f) Keyboard: the lens control is reachable by Tab, operable, and its state is announced.
 */
/* global localStorage, document, window, process, console, Image, getComputedStyle */
import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { THEME_PREFERENCE_KEY, themeValue } from "./pack-values.mjs";

const base = process.env.URL ?? "http://localhost:5501";
const mainBase = process.env.MAIN_URL;
const out = process.env.OUT ?? "docs/findings/2026-10-04-dg92-sequence-lenses/";
const workspace = new URL("../workspace/", import.meta.url);
await mkdir(out, { recursive: true });
await mkdir(new URL("_lens/", workspace), { recursive: true });
const browser = await chromium.launch();
const failures = [];
const results = [];
let passed = 0;

const only = process.env.ONLY?.split(",");
async function check(label, run) {
  const part = /^\((\w)\)/.exec(label)?.[1];
  if (only && !only.includes(part)) return;
  try {
    const note = await run();
    passed += 1;
    results.push(`ok   ${label}${note ? ` (${note})` : ""}`);
    console.log(`ok   ${label}${note ? ` (${note})` : ""}`);
  } catch (error) {
    failures.push(`${label}: ${error.message}`);
    results.push(`FAIL ${label}: ${String(error.message).split("\n")[0]}`);
    console.log(`FAIL ${label} - ${String(error.message).split("\n")[0]}`);
  }
}

// ── inputs ────────────────────────────────────────────────────────────────────────────
function longText() {
  const lines = [
    'diagram: "2"',
    "kind: sequence",
    "title: Order pipeline (80 messages)",
    "participants:",
    "  - { id: client, title: Browser, type: actor }",
    "  - { id: api, title: Orders API, type: service }",
    "  - { id: db, title: Orders database, type: database }",
    "messages:",
  ];
  for (let i = 1; i <= 20; i++) {
    lines.push(`  - client -> api: place order ${i}`);
    lines.push(`  - api -> db: insert order ${i}`);
    lines.push(`  - db --> api: row ${i} stored`);
    lines.push(`  - api --> client: order ${i} accepted`);
  }
  lines.push(
    "fragments:",
    "  - type: loop",
    "    title: every order",
    "    from: 5",
    "    to: 40",
    "  - type: opt",
    "    title: only returns",
    "    from: 3",
    "    to: 4",
    "notes:",
    "  - { at: [client, api], text: Halfway through the batch, after: 40 }",
  );
  return `${lines.join("\n")}\n`;
}
const files = {
  "_lens/full.yaml": await readFile(
    new URL(
      "../src/spec/dialect/__fixtures__/valid-sequence-full.yaml",
      import.meta.url,
    ),
    "utf8",
  ),
  "_lens/https.yaml": await readFile(
    new URL("starters/sequence/https-handshake.yaml", workspace),
    "utf8",
  ),
  "_lens/long.yaml": longText(),
};
for (const [path, text] of Object.entries(files))
  await writeFile(new URL(path, workspace), text);

// ── page helpers ──────────────────────────────────────────────────────────────────────
async function newPage(theme, width, { height = 900, server = base } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion: "reduce",
    acceptDownloads: true,
  });
  await context.addInitScript(
    ([key, value]) => localStorage.setItem(key, value),
    [THEME_PREFERENCE_KEY, themeValue(theme)],
  );
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.server = server;
  const problems = [];
  page.on("console", (message) => {
    const text = message.text();
    if (/Failed to load resource/.test(text)) return;
    if (message.type() === "error" || /React Flow/i.test(text))
      problems.push(`${message.type()}: ${text}`);
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("response", (response) => {
    if (response.status() >= 400 && !/\.thumb\.png(\?|$)/.test(response.url()))
      problems.push(`HTTP ${response.status()} ${response.url()}`);
  });
  return { context, page, problems };
}

async function assertTheme(page, theme) {
  assert.equal(
    await page.evaluate(() =>
      document.documentElement.getAttribute("data-theme"),
    ),
    themeValue(theme),
    "the requested theme is applied",
  );
}

async function openDoc(page, path, theme, { edit = false } = {}) {
  await page.goto(`${page.server}/#d/${path}`);
  await page.locator(`[data-slot="diagram-title"]:visible`).first().waitFor();
  await page.locator(".react-flow__node:visible").first().waitFor();
  if (edit) {
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.locator(".monaco-editor").first().waitFor();
  }
  await page.waitForTimeout(1500);
  await assertTheme(page, theme);
}

/** What the canvas shows and what the family recomputes in the page for the same lens. */
async function probe(page, lens) {
  return page.evaluate(async (lensArg) => {
    const { diagramStore } = await import("/src/state/diagram-store.ts");
    const { historyCounts } = await import("/src/state/history.ts");
    const family = await import("/src/layout/families/sequence.ts");
    const style = await import("/src/edges/message-edge-style.ts");
    const drawn = diagramStore.get().drawn;
    const layout = family.layoutSequence(
      drawn.graph,
      drawn.sequence,
      family.probeMeasure(),
      { lens: lensArg },
    );
    const pane = document.querySelector(
      `[data-lens-pane="technical"] .react-flow`,
    );
    const paths = [...pane.querySelectorAll(`[data-slot="message-edge"]`)].map(
      (el) => el.getAttribute("d"),
    );
    const want = layout.messages.map((m) => style.polylinePath(m.points));
    const edgeIds = [...pane.querySelectorAll(".react-flow__edge")].map(
      (el) => el.dataset.id,
    );
    const rows = layout.messages.map((m) => m.y).sort((a, b) => a - b);
    return {
      lens: lensArg,
      text: diagramStore.get().text,
      history: historyCounts(),
      issues: family.checkSequenceGeometry(layout).map((i) => i.code),
      layoutMessages: layout.messages.length,
      domMessages: paths.length,
      pathsMatch:
        paths.length === want.length && want.every((d) => paths.includes(d)),
      returnsDrawn: pane.querySelectorAll(
        `[data-slot="message-edge"][data-kind="return"]`,
      ).length,
      returnEdgesInDom: edgeIds.length,
      bars: pane.querySelectorAll(`[data-slot="seq-activation"]`).length,
      layoutBars: layout.activations.length,
      fragments: pane.querySelectorAll(`[data-slot="seq-fragment"]`).length,
      layoutFragments: layout.fragments.length,
      lastRow: rows.at(-1),
      height: layout.height,
      sheets: layout.sheets.length,
      pressed: [
        ...document.querySelectorAll(
          `[data-kind-lens="sequence"] [role="radio"][aria-checked="true"]`,
        ),
      ].map((el) => el.textContent),
    };
  }, lens);
}

const isPhone = (width) => width < 600;

/** Switch by the control: the segmented group on a wide bar, the options menu on a phone. */
async function chooseLens(page, width, lens) {
  const name = lens === "compact" ? "Compact" : "Full";
  if (isPhone(width)) {
    await page.getByRole("button", { name: "Diagram options" }).click();
    await page.getByRole("menuitemradio", { name, exact: true }).click();
  } else {
    await page
      .locator(`[data-kind-lens="sequence"] [role="radio"]`)
      .filter({ hasText: name })
      .click();
  }
}

/** The pressed lens as the user can read it: the group, or the options menu on a phone. */
async function pressedOf(page, width) {
  if (!isPhone(width))
    return page.evaluate(() =>
      [
        ...document.querySelectorAll(
          `[data-kind-lens="sequence"] [role="radio"][aria-checked="true"]`,
        ),
      ].map((el) => el.textContent),
    );
  await page.getByRole("button", { name: "Diagram options" }).click();
  const checked = await page
    .getByRole("menuitemradio", { checked: true })
    .allTextContents();
  await page.keyboard.press("Escape");
  return checked.filter((text) => text === "Full" || text === "Compact");
}

async function pressL(page) {
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("l");
}

/** Waits until the canvas shows `lens` (returns drawn or not) and the layout is quiet. */
async function settle(page, lens, hasReturns = true) {
  if (hasReturns)
    await page.waitForFunction((want) => {
      const n = document.querySelectorAll(
        `[data-lens-pane="technical"] [data-slot="message-edge"][data-kind="return"]`,
      ).length;
      return want === "compact" ? n === 0 : n > 0;
    }, lens);
  await page.waitForTimeout(900);
}

// ── (a) lens switching ────────────────────────────────────────────────────────────────
const DOCS = [
  ["full", "_lens/full.yaml"],
  ["https", "_lens/https.yaml"],
  ["long", "_lens/long.yaml"],
];
for (const theme of ["light", "dark"])
  for (const width of [1440, 390])
    await check(`(a) Full and Compact switch ${theme} ${width}`, async () => {
      const { context, page, problems } = await newPage(theme, width);
      const notes = [];
      try {
        for (const [name, path] of DOCS) {
          await openDoc(page, path, theme);
          const full = await probe(page, "full");
          assert.deepEqual(
            await pressedOf(page, width),
            ["Full"],
            `${name} starts on Full`,
          );
          assert.deepEqual(full.issues, [], `${name} full geometry`);
          assert.ok(full.pathsMatch, `${name} full DOM == layout`);
          assert.ok(
            full.returnsDrawn > 0 && full.bars > 0,
            `${name} has returns and bars`,
          );
          if (name !== "long")
            await page.screenshot({
              path: `${out}a-${name}-full-${theme}-${width}.png`,
            });

          // by click
          await chooseLens(page, width, "compact");
          await settle(page, "compact");
          const compact = await probe(page, "compact");
          assert.deepEqual(
            await pressedOf(page, width),
            ["Compact"],
            `${name} pressed`,
          );
          assert.equal(compact.returnsDrawn, 0, `${name}: no return drawn`);
          assert.equal(compact.bars, 0, `${name}: no bar drawn`);
          assert.equal(compact.domMessages, compact.layoutMessages);
          assert.ok(compact.layoutMessages < full.layoutMessages);
          assert.ok(compact.pathsMatch, `${name} compact DOM == layout`);
          assert.deepEqual(compact.issues, [], `${name} compact geometry`);
          assert.ok(compact.lastRow < full.lastRow, `${name}: rows closed up`);
          assert.ok(
            compact.height < full.height,
            `${name}: drawing is shorter`,
          );
          assert.equal(
            compact.fragments,
            compact.layoutFragments,
            `${name}: fragments`,
          );
          assert.equal(compact.text, full.text, `${name}: text unchanged`);
          assert.deepEqual(
            compact.history,
            full.history,
            `${name}: history unchanged`,
          );
          await page.screenshot({
            path: `${out}a-${name}-compact-${theme}-${width}.png`,
          });

          // by L, both ways
          await pressL(page);
          await settle(page, "full");
          const back = await probe(page, "full");
          assert.ok(
            back.pathsMatch && back.bars === full.bars,
            `${name}: L returns to Full exactly`,
          );
          assert.equal(back.fragments, full.fragments);
          await pressL(page);
          await settle(page, "compact");
          const again = await probe(page, "compact");
          assert.equal(again.returnsDrawn, 0, `${name}: L back to Compact`);
          assert.deepEqual(
            again.issues,
            [],
            `${name} compact geometry after L`,
          );
          assert.equal(again.text, full.text);
          assert.deepEqual(again.history, full.history);
          await chooseLens(page, width, "full");
          await settle(page, "full");
          notes.push(
            `${name} ${full.layoutMessages}->${compact.layoutMessages} messages, ${full.bars}->0 bars, height ${full.height}->${compact.height}`,
          );
        }
        assert.deepEqual(problems, []);
        return notes.join("; ");
      } finally {
        await context.close();
      }
    });

await check(
  "(a) lens switching in edit mode leaves text and history alone",
  async () => {
    const { context, page, problems } = await newPage("light", 1440);
    try {
      await openDoc(page, "_lens/full.yaml", "light", { edit: true });
      const before = await probe(page, "full");
      await chooseLens(page, 1440, "compact");
      await settle(page, "compact");
      const during = await probe(page, "compact");
      await pressL(page);
      await settle(page, "full");
      const after = await probe(page, "full");
      assert.equal(during.text, before.text);
      assert.equal(after.text, before.text);
      assert.deepEqual(during.history, before.history);
      assert.deepEqual(after.history, before.history);
      assert.equal(
        await page.evaluate(
          () => document.querySelector(".monaco-editor textarea") !== null,
        ),
        true,
      );
      assert.deepEqual(problems, []);
      return `history ${JSON.stringify(before.history)} unchanged`;
    } finally {
      await context.close();
    }
  },
);

// ── (b) architecture unchanged ────────────────────────────────────────────────────────
async function archTrace(page, theme) {
  const state = () =>
    page.evaluate(async () => {
      const { lensStore } = await import("/src/shell/lens-store.ts");
      const s = lensStore.get();
      const group = document.querySelector(`[aria-label="Lens"]`);
      return {
        lens: s.lens,
        target: s.target,
        position: s.position,
        hash: window.location.hash,
        pressed: [
          ...document.querySelectorAll(
            `[aria-label="Lens"] [aria-checked="true"]`,
          ),
        ].map((e) => e.textContent),
        items: group
          ? [...group.querySelectorAll("[role=radio]")].map(
              (e) => e.textContent,
            )
          : null,
        sequenceControls: document.querySelectorAll(
          `[data-kind-lens="sequence"]`,
        ).length,
        panes: [...document.querySelectorAll("[data-lens-pane]")].map(
          (e) => e.dataset.lensPane,
        ),
      };
    });
  const wait = () => page.waitForTimeout(900);
  const trace = [];
  await page.goto(`${page.server}/#d/examples/lakehouse-aws.yaml`);
  await page.locator(`[data-slot="diagram-title"]:visible`).first().waitFor();
  await page.locator(".react-flow__node:visible").first().waitFor();
  await wait();
  await assertTheme(page, theme);
  trace.push(["start", await state()]);
  await pressL(page);
  await wait();
  trace.push(["L", await state()]);
  await pressL(page);
  await wait();
  trace.push(["L again", await state()]);
  await page
    .locator(`[aria-label="Lens"] [role=radio]`)
    .filter({ hasText: "Visual" })
    .click();
  await wait();
  trace.push(["Visual click", await state()]);
  await page
    .locator(`[aria-label="Lens"] [role=radio]`)
    .filter({ hasText: "Technical" })
    .click();
  await wait();
  trace.push(["Technical click", await state()]);
  return trace;
}

for (const theme of ["light", "dark"])
  await check(
    `(b) architecture L and Technical/Visual match main ${theme}`,
    async () => {
      if (!mainBase) return "skipped: no MAIN_URL";
      const mine = await newPage(theme, 1440);
      const main = await newPage(theme, 1440, { server: mainBase });
      try {
        const a = await archTrace(mine.page, theme);
        const b = await archTrace(main.page, theme);
        assert.deepEqual(a, b, "the architecture trace equals main's");
        assert.equal(a[1][1].target, "visual");
        assert.equal(a[2][1].target, "technical");
        assert.deepEqual(a[0][1].items, ["Technical", "Visual"]);
        assert.equal(a[0][1].sequenceControls, 0);
        // After visiting a sequence tab: L there is Full/Compact and never moves architecture's lens.
        const page = mine.page;
        await page.evaluate(
          () => (window.location.hash = "#d/_lens/https.yaml"),
        );
        await page.locator(`[data-kind-lens="sequence"]`).waitFor();
        await page.waitForTimeout(1200);
        await pressL(page);
        await settle(page, "compact");
        const hashAfter = await page.evaluate(() => window.location.hash);
        assert.ok(
          !/lens=/.test(hashAfter),
          `the sequence lens leaves the URL alone: ${hashAfter}`,
        );
        assert.equal(
          await page.evaluate(async () => {
            const { lensStore } = await import("/src/shell/lens-store.ts");
            const s = lensStore.get();
            return `${s.lens}/${s.target}/${s.position}`;
          }),
          "technical/technical/0",
          "architecture's lens store never moved",
        );
        assert.equal(
          await page.locator(`[aria-label="Lens"] [role=radio]`).count(),
          2,
        );
        assert.equal(
          await page.locator(`[data-kind-lens="sequence"]`).count(),
          1,
        );
        assert.equal(
          await page
            .locator(`[aria-label="Lens"] [role=radio]`)
            .filter({ hasText: "Visual" })
            .count(),
          0,
          "no Visual on a sequence",
        );
        // Back to architecture: the same trace as main, with the sequence lens left at Compact.
        const again = await archTrace(page, theme);
        assert.deepEqual(
          again,
          b,
          "architecture after a sequence tab equals main's",
        );
        assert.deepEqual(mine.problems, []);
        assert.deepEqual(main.problems, []);
        return "start, L, L, Visual, Technical equal main before and after a sequence tab";
      } finally {
        await mine.context.close();
        await main.context.close();
      }
    },
  );

// ── (c) legend ────────────────────────────────────────────────────────────────────────
const LOOK = {
  sync: { head: "filled", line: "solid" },
  async: { head: "open", line: "solid" },
  return: { head: "open", line: "dashed" },
  create: { head: "open", line: "dashed" },
  destroy: { head: "filled", line: "solid" },
  self: { head: "filled", line: "solid" },
};

async function legendOf(page, scope = null) {
  return page.evaluate((scopeSel) => {
    const root = scopeSel ? document.querySelector(scopeSel) : document;
    return [
      ...root.querySelectorAll(`[data-slot="diagram-legend-message-swatch"]`),
    ].map((svg) => ({
      kind: svg.dataset.kind,
      head: svg.dataset.head,
      line: svg.dataset.lineStyle,
      self: svg.hasAttribute("data-self-loop"),
      shape: svg.querySelector("polygon")
        ? "polygon"
        : svg.querySelector("polyline")
          ? "polyline"
          : "none",
      dash: svg.querySelector("path")?.getAttribute("stroke-dasharray") ?? null,
      label: svg.parentElement.querySelector("span:last-child")?.textContent,
    }));
  }, scope);
}

async function drawnKinds(page) {
  return page.evaluate(() => {
    const seen = [];
    const heads = {};
    for (const el of document.querySelectorAll(
      `[data-lens-pane="technical"] [data-slot="message-edge"]`,
    )) {
      const k = el.dataset.kind;
      if (!seen.includes(k)) seen.push(k);
      heads[k] = {
        head: el.dataset.head,
        line: el.dataset.lineStyle,
        dash: el.getAttribute("stroke-dasharray"),
      };
    }
    return { seen, heads };
  });
}

async function openLegend(page) {
  const trigger = page.locator(`[data-slot="diagram-legend-trigger"]`).first();
  await trigger.waitFor();
  if (!(await page.locator(`[data-slot="diagram-legend-messages"]`).count()))
    await trigger.click();
  await page.locator(`[data-slot="diagram-legend-messages"]`).waitFor();
}

/** Legend box against every drawn thing: nothing of the drawing is under the legend. */
async function legendClear(page) {
  return page.evaluate(() => {
    const legend = document
      .querySelector(`[data-slot="diagram-legend"]`)
      ?.getBoundingClientRect();
    if (!legend) return ["no legend"];
    const hit = (r) =>
      r.left < legend.right &&
      legend.left < r.right &&
      r.top < legend.bottom &&
      legend.top < r.bottom;
    const drawn = [
      ...document.querySelectorAll(
        `[data-lens-pane="technical"] [data-slot="seq-participant-header"], [data-lens-pane="technical"] [data-slot="message-edge"], [data-lens-pane="technical"] [data-slot="edge-label-cluster"], [data-lens-pane="technical"] [data-slot="seq-note"], [data-lens-pane="technical"] [data-slot="seq-fragment-tab"]`,
      ),
    ];
    return drawn
      .filter((el) => hit(el.getBoundingClientRect()))
      .map((el) => el.dataset.slot);
  });
}

for (const theme of ["light", "dark"])
  for (const width of [1440, 390])
    await check(
      `(c) legend lists the kinds drawn ${theme} ${width}`,
      async () => {
        const { context, page, problems } = await newPage(theme, width);
        const notes = [];
        try {
          for (const [name, path] of DOCS) {
            await openDoc(page, path, theme);
            await openLegend(page);
            const kinds = await drawnKinds(page);
            const legend = await legendOf(page);
            assert.deepEqual(
              legend.map((l) => l.kind),
              kinds.seen,
              `${name}: legend kinds == drawn kinds, in order`,
            );
            for (const entry of legend) {
              assert.equal(
                entry.head,
                LOOK[entry.kind].head,
                `${name} ${entry.kind} head`,
              );
              assert.equal(
                entry.line,
                LOOK[entry.kind].line,
                `${name} ${entry.kind} line`,
              );
              assert.equal(
                entry.shape,
                entry.head === "filled" ? "polygon" : "polyline",
                `${name} ${entry.kind} head shape`,
              );
              assert.equal(
                entry.dash !== null,
                entry.line === "dashed",
                `${name} ${entry.kind} dash`,
              );
              assert.equal(
                entry.self,
                entry.kind === "self",
                `${name} ${entry.kind} loop`,
              );
              assert.deepEqual(
                {
                  head: kinds.heads[entry.kind].head,
                  line: kinds.heads[entry.kind].line,
                },
                { head: entry.head, line: entry.line },
                `${name} ${entry.kind}: swatch == canvas edge`,
              );
              assert.ok(entry.label, `${name} ${entry.kind} has a label`);
            }
            assert.deepEqual(
              await legendClear(page),
              [],
              `${name}: legend clear of the drawing`,
            );
            if (name !== "long")
              await page.screenshot({
                path: `${out}c-legend-${name}-${theme}-${width}.png`,
              });
            notes.push(`${name}: ${legend.map((l) => l.kind).join(",")}`);

            // Compact drops the return entry with the returns.
            await chooseLens(page, width, "compact");
            await settle(page, "compact");
            const compactLegend = await legendOf(page);
            assert.deepEqual(
              compactLegend.map((l) => l.kind),
              kinds.seen.filter((k) => k !== "return"),
              `${name}: Compact legend has no Return`,
            );
            assert.deepEqual(
              (await drawnKinds(page)).seen,
              kinds.seen.filter((k) => k !== "return"),
            );
            await chooseLens(page, width, "full");
            await settle(page, "full");
          }
          assert.deepEqual(problems, []);
          return notes.join("; ");
        } finally {
          await context.close();
        }
      },
    );

await check("(c) legend modes: none, a list without edges, auto", async () => {
  const text = files["_lens/https.yaml"];
  const variants = {
    none: text.replace("kind: sequence\n", "kind: sequence\nlegend: none\n"),
    list: text.replace("kind: sequence\n", "kind: sequence\nlegend: [edges]\n"),
    noEdges: text.replace(
      "kind: sequence\n",
      "kind: sequence\nlegend: [owners]\n",
    ),
  };
  const { context, page, problems } = await newPage("light", 1440);
  try {
    const seen = {};
    for (const [name, body] of Object.entries(variants)) {
      await writeFile(new URL(`_lens/legend-${name}.yaml`, workspace), body);
      await openDoc(page, `_lens/legend-${name}.yaml`, "light");
      seen[name] = {
        panel: await page.locator(`[data-slot="diagram-legend"]`).count(),
        kinds: (await legendOf(page)).length,
      };
      if (seen[name].panel) {
        await openLegend(page);
        seen[name].kinds = (await legendOf(page)).length;
      }
    }
    assert.equal(seen.none.panel, 0, "legend: none shows no legend");
    assert.equal(
      seen.noEdges.panel,
      0,
      "a list without edges shows no message kinds",
    );
    assert.equal(seen.list.kinds, 3, "a list naming edges shows the kinds");
    assert.deepEqual(problems, []);
    return JSON.stringify(seen);
  } finally {
    await context.close();
    for (const name of Object.keys(variants))
      await rm(new URL(`_lens/legend-${name}.yaml`, workspace), {
        force: true,
      });
  }
});

// ── export helpers ────────────────────────────────────────────────────────────────────
const pngSize = (buffer) => ({
  width: buffer.readUInt32BE(16),
  height: buffer.readUInt32BE(20),
});
const cssPx = (value) => Number.parseFloat(value);

/** Render an exported SVG text in the page and measure it (the same engine that draws it). */
async function measureSvg(page, svgText, scope) {
  return page.evaluate(
    ({ svg, sel }) => {
      const holder = document.createElement("div");
      holder.setAttribute("data-export-probe", "");
      holder.style.cssText =
        "position:fixed;left:0;top:0;z-index:-1;opacity:0;pointer-events:none";
      holder.innerHTML = svg;
      document.body.append(holder);
      try {
        const root = holder.querySelector("svg");
        const w = Number(root.getAttribute("width"));
        const h = Number(root.getAttribute("height"));
        const [, , vw, vh] = root
          .getAttribute("viewBox")
          .split(" ")
          .map(Number);
        const label = holder.querySelector(
          `[data-slot="edge-label-cluster-name"]`,
        );
        const headers = [
          ...holder.querySelectorAll(`[data-repeated-header]`),
        ].map((e) => e.dataset.repeatedHeader);
        const sheetCell =
          [
            ...holder.querySelectorAll(`[data-slot="diagram-title-cells"] dt`),
          ].find((e) => e.textContent.trim() === "Sheet")?.nextElementSibling
            ?.textContent ?? null;
        const legend = holder
          .querySelector(`[data-slot="diagram-legend"]`)
          ?.getBoundingClientRect();
        const top = holder.getBoundingClientRect();
        const drawnRects = [
          ...holder.querySelectorAll(
            `[data-slot="seq-participant-header"], [data-slot="message-edge"], [data-slot="seq-note"]`,
          ),
        ]
          .map((e) => ({ slot: e.dataset.slot, r: e.getBoundingClientRect() }))
          .filter(({ r }) => r.width > 0 || r.height > 0);
        // Clipped parts do not paint: only count what is inside the renderer's clip.
        const renderer = holder.querySelector(".react-flow__renderer");
        const clip = /inset\(([\d.]+)px 0(?:px)? ([\d.]+)px/.exec(
          renderer?.style.clipPath ?? "",
        );
        const paintTop = clip
          ? renderer.getBoundingClientRect().top + Number(clip[1])
          : -Infinity;
        const paintBottom = clip
          ? renderer.getBoundingClientRect().bottom - Number(clip[2])
          : Infinity;
        const hits = legend
          ? drawnRects.filter(({ r }) => {
              const top = Math.max(r.top, paintTop);
              const bottom = Math.min(r.bottom, paintBottom);
              return (
                top < bottom &&
                r.left < legend.right &&
                legend.left < r.right &&
                top < legend.bottom &&
                legend.top < bottom
              );
            })
          : [];
        const stage = holder.querySelector(".react-flow");
        return {
          width: w,
          height: h,
          viewBoxMatches: vw === w && vh === h,
          labelFont: label ? getComputedStyle(label).fontSize : null,
          repeated: headers,
          sheetCell,
          legendKinds: [
            ...holder.querySelectorAll(
              `[data-slot="diagram-legend-message-swatch"]`,
            ),
          ].map((e) => e.dataset.kind),
          legendBelowDrawing: legend ? legend.top - top.top : null,
          legendHits: hits.map((h) => h.slot),
          background: stage ? getComputedStyle(stage).backgroundColor : null,
          hasText: holder.textContent.includes(sel ?? ""),
        };
      } finally {
        holder.remove();
      }
    },
    { svg: svgText, sel: scope },
  );
}

async function menuDownloads(page, itemName, count) {
  const downloads = [];
  const waiting = new Promise((resolve) => {
    page.on("download", (d) => {
      downloads.push(d);
      if (downloads.length >= count) resolve();
    });
  });
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("menuitem", { name: itemName }).click();
  await Promise.race([
    waiting,
    page.waitForTimeout(120000).then(() => {
      throw new Error(`only ${downloads.length} of ${count} downloads`);
    }),
  ]);
  await page.waitForTimeout(1000);
  return downloads;
}

// ── (d) export ────────────────────────────────────────────────────────────────────────
for (const theme of ["light", "dark"])
  await check(`(d) long sequence: one SVG per sheet ${theme}`, async () => {
    const { context, page, problems } = await newPage(theme, 1440);
    try {
      await openDoc(page, "_lens/long.yaml", theme);
      const info = await page.evaluate(async () => {
        const { diagramStore } = await import("/src/state/diagram-store.ts");
        const family = await import("/src/layout/families/sequence.ts");
        const drawn = diagramStore.get().drawn;
        const layout = family.layoutSequence(
          drawn.graph,
          drawn.sequence,
          family.probeMeasure(),
        );
        const label = document.querySelector(
          `[data-lens-pane="technical"] [data-slot="edge-label-cluster-name"]`,
        );
        return {
          sheets: layout.sheets.map((s) => ({
            top: s.top,
            bottom: s.bottom,
            headerHeight: s.headerHeight,
          })),
          participants: layout.participants.map((p) => p.id),
          canvasFont: getComputedStyle(label).fontSize,
          width: layout.width,
        };
      });
      const count = info.sheets.length;
      assert.ok(
        count > 1,
        `the 80-message sequence has several sheets (${count})`,
      );
      const files = await menuDownloads(
        page,
        new RegExp(`^SVG, one file per sheet \\(${count}\\)`),
        count,
      );
      assert.equal(files.length, count, "page count equals sheet count");
      const names = files.map((f) => f.suggestedFilename()).sort();
      assert.deepEqual(
        names,
        Array.from(
          { length: count },
          (_, i) => `order-pipeline-80-messages-sheet-${i + 1}-of-${count}.svg`,
        ),
      );
      const sizes = [];
      // Save and measure by sheet number, not by download order.
      for (const download of files) {
        const n = Number(
          /sheet-(\d+)-of/.exec(download.suggestedFilename())[1],
        );
        const file = `${out}d-sheet-${theme}-${n}.svg`;
        await download.saveAs(file);
        const svg = await readFile(file, "utf8");
        const got = await measureSvg(page, svg, "place order");
        sizes.push(`${n}:${got.width}x${got.height}`);
        assert.equal(got.sheetCell, `${n} / ${count}`, `sheet ${n} title cell`);
        assert.ok(got.viewBoxMatches, `sheet ${n} is not scaled`);
        assert.equal(
          got.labelFont,
          info.canvasFont,
          `sheet ${n}: text keeps the canvas size`,
        );
        assert.ok(got.hasText, `sheet ${n} carries its messages`);
        if (n === 1)
          assert.deepEqual(
            got.repeated,
            [],
            "sheet 1 has the real headers only",
          );
        else
          assert.deepEqual(
            got.repeated.sort(),
            [...info.participants].sort(),
            `sheet ${n} repeats every header`,
          );
        assert.deepEqual(
          got.legendKinds,
          ["sync", "return"],
          `sheet ${n} legend`,
        );
        assert.deepEqual(
          got.legendHits,
          [],
          `sheet ${n}: legend clear of the drawing`,
        );
        assert.ok(cssPx(got.labelFont) >= 11, "readable size");
      }
      assert.deepEqual(problems, []);
      return `${count} sheets, ${sizes.sort().join(" ")}; canvas font ${info.canvasFont}`;
    } finally {
      await context.close();
    }
  });

await check("(d) long sequence: one PNG per sheet", async () => {
  const { context, page, problems } = await newPage("dark", 1440);
  try {
    await openDoc(page, "_lens/long.yaml", "dark");
    const count = await page.evaluate(async () => {
      const { diagramStore } = await import("/src/state/diagram-store.ts");
      const family = await import("/src/layout/families/sequence.ts");
      const drawn = diagramStore.get().drawn;
      return family.layoutSequence(
        drawn.graph,
        drawn.sequence,
        family.probeMeasure(),
      ).sheets.length;
    });
    const files = await menuDownloads(
      page,
      new RegExp(`^PNG, one file per sheet \\(${count}\\)`),
      count,
    );
    assert.equal(files.length, count, "page count equals sheet count");
    const dims = [];
    for (const [i, download] of files.entries()) {
      const file = `${out}d-sheet-dark-${i + 1}.png`;
      await download.saveAs(file);
      dims.push(pngSize(await readFile(file)));
    }
    // 2x PNGs of slices at 1:1: tall enough to hold a sheet of rows, none taller than the cap.
    for (const d of dims)
      assert.ok(d.width >= 800 && d.height >= 600 && d.height <= 16384);
    assert.deepEqual(problems, []);
    return `${count} PNGs: ${dims.map((d) => `${d.width}x${d.height}`).join(" ")}`;
  } finally {
    await context.close();
  }
});

for (const theme of ["light", "dark"])
  await check(`(d) HTTPS exports whole at readable size ${theme}`, async () => {
    const { context, page, problems } = await newPage(theme, 1440);
    try {
      await openDoc(page, "_lens/https.yaml", theme);
      const canvasFont = await page.evaluate(
        () =>
          getComputedStyle(
            document.querySelector(
              `[data-lens-pane="technical"] [data-slot="edge-label-cluster-name"]`,
            ),
          ).fontSize,
      );
      const [svgFile] = await menuDownloads(page, "SVG", 1);
      const svgPath = `${out}d-https-${theme}.svg`;
      await svgFile.saveAs(svgPath);
      const svg = await readFile(svgPath, "utf8");
      const got = await measureSvg(page, svg, "ClientHello");
      assert.ok(got.viewBoxMatches, "SVG is not scaled");
      assert.equal(got.labelFont, canvasFont, "SVG text keeps the canvas size");
      assert.ok(got.hasText);
      assert.deepEqual(
        got.legendKinds,
        ["async", "sync", "return"],
        "the legend is in the picture",
      );
      assert.deepEqual(
        got.legendHits,
        [],
        "legend clear of the drawing in the picture",
      );
      assert.equal(got.sheetCell, "1 / 1");
      const dark = /rgb\((\d+), (\d+), (\d+)\)/.exec(got.background ?? "");
      if (dark) {
        const lum = (Number(dark[1]) + Number(dark[2]) + Number(dark[3])) / 3;
        assert.equal(
          lum < 100,
          theme === "dark",
          `${theme} picture background ${got.background}`,
        );
      }
      // PNG 2x: twice the SVG's pixel size, and the dark picture is dark.
      await page.keyboard.press("Escape");
      const [pngFile] = await menuDownloads(page, "PNG 2×", 1);
      const pngPath = `${out}d-https-${theme}.png`;
      await pngFile.saveAs(pngPath);
      const png = pngSize(await readFile(pngPath));
      assert.equal(png.width, got.width * 2);
      assert.equal(png.height, got.height * 2);
      const pixel = await page.evaluate(
        async (dataUrl) => {
          const image = new Image();
          image.src = dataUrl;
          await image.decode();
          const canvas = document.createElement("canvas");
          canvas.width = image.width;
          canvas.height = image.height;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(image, 0, 0);
          const [r, g, b] = ctx.getImageData(4, 4, 1, 1).data;
          return (r + g + b) / 3;
        },
        `data:image/png;base64,${(await readFile(pngPath)).toString("base64")}`,
      );
      assert.equal(
        pixel < 100,
        theme === "dark",
        `PNG corner luminance ${pixel}`,
      );
      assert.deepEqual(problems, []);
      return `SVG ${got.width}x${got.height}, PNG ${png.width}x${png.height}, font ${got.labelFont}`;
    } finally {
      await context.close();
    }
  });

await check(
  "(d) a short sequence offers no per-sheet items; architecture export unchanged",
  async () => {
    const { context, page, problems } = await newPage("light", 1440);
    try {
      await openDoc(page, "_lens/https.yaml", "light");
      await page.getByRole("button", { name: "Export", exact: true }).click();
      assert.equal(
        await page
          .getByRole("menuitem", { name: /one file per sheet/ })
          .count(),
        0,
      );
      await page.keyboard.press("Escape");
      await openDoc(page, "examples/lakehouse-aws.yaml", "light");
      await page.getByRole("button", { name: "Export", exact: true }).click();
      assert.equal(
        await page
          .getByRole("menuitem", { name: /one file per sheet/ })
          .count(),
        0,
      );
      assert.deepEqual(problems, []);
      return "no sheet items on a one-sheet sequence or an architecture file";
    } finally {
      await context.close();
    }
  },
);

// ── (e) story in Compact ──────────────────────────────────────────────────────────────
for (const theme of ["light", "dark"])
  await check(`(e) a story step in Compact shows Full ${theme}`, async () => {
    const { context, page, problems } = await newPage(theme, 1440);
    try {
      await openDoc(page, "_lens/full.yaml", theme);
      await chooseLens(page, 1440, "compact");
      await settle(page, "compact");
      assert.equal((await probe(page, "compact")).returnsDrawn, 0);
      await page.getByRole("button", { name: "Walk through 2 steps" }).click();
      // Step 1 targets `hello` and `resumed`, a return: Compact shows Full while it plays.
      await page
        .locator(
          `[data-story-camera-step="story:0"][data-story-camera-ready="true"]`,
        )
        .waitFor({ timeout: 20000 });
      await page.waitForTimeout(900);
      const during = await page.evaluate(() => ({
        pressed: [
          ...document.querySelectorAll(
            `[data-kind-lens="sequence"] [role="radio"][aria-checked="true"]`,
          ),
        ].map((e) => e.textContent),
        returns: document.querySelectorAll(
          `[data-lens-pane="technical"] [data-slot="message-edge"][data-kind="return"]`,
        ).length,
        bars: document.querySelectorAll(
          `[data-lens-pane="technical"] [data-slot="seq-activation"]`,
        ).length,
        lit: [
          ...document.querySelectorAll(
            `[data-lens-pane="technical"] .react-flow__edge`,
          ),
        ]
          .filter((e) => e.querySelector("[data-lit]"))
          .map((e) => e.dataset.id),
        note: document.querySelector(`[data-slot="sequence-story-mode"]`)
          ?.textContent,
      }));
      assert.deepEqual(
        during.pressed,
        ["Full"],
        "the control reflects the rendered story mode",
      );
      assert.ok(
        during.returns > 0 && during.bars > 0,
        "the drawing is Full during the step",
      );
      assert.ok(
        during.lit.includes("resumed"),
        `the return step target is drawn and lit: ${during.lit}`,
      );
      assert.match(during.note, /Full during walkthrough/i);
      await page.screenshot({ path: `${out}e-story-compact-${theme}.png` });
      await page.getByRole("button", { name: "End story" }).click();
      await settle(page, "compact");
      const after = await probe(page, "compact");
      assert.equal(
        after.returnsDrawn,
        0,
        "Compact returns when the story ends",
      );
      assert.equal(after.bars, 0);
      assert.deepEqual(after.issues, []);
      assert.deepEqual(problems, []);
      return `step 1 lit ${during.lit.join("+")} with ${during.returns} returns drawn; Compact restored after End story`;
    } finally {
      await context.close();
    }
  });

// ── (f) keyboard ──────────────────────────────────────────────────────────────────────
await check(
  "(f) the lens control is reachable by Tab and announced",
  async () => {
    const { context, page, problems } = await newPage("light", 1440);
    try {
      await openDoc(page, "_lens/https.yaml", "light");
      await page.evaluate(() => document.activeElement?.blur());
      let reached = null;
      for (let i = 0; i < 80 && !reached; i++) {
        await page.keyboard.press("Tab");
        reached = await page.evaluate(() => {
          const el = document.activeElement;
          return el?.closest(`[data-kind-lens="sequence"]`)
            ? el.textContent
            : null;
        });
      }
      assert.ok(reached, "Tab reaches the lens control");
      const semantics = await page.evaluate(() => {
        const group = document.querySelector(
          `[data-kind-lens="sequence"] [aria-label="Lens"]`,
        );
        const items = [...group.querySelectorAll("[role=radio]")].map((e) => ({
          name: e.textContent,
          checked: e.getAttribute("aria-checked"),
          keys: e.getAttribute("aria-keyshortcuts"),
        }));
        const note = document.getElementById(
          group.getAttribute("aria-describedby"),
        );
        return {
          role: group.getAttribute("role"),
          items,
          described: note?.textContent,
        };
      });
      assert.equal(semantics.role, "radiogroup");
      assert.deepEqual(
        semantics.items.map((i) => i.name),
        ["Full", "Compact"],
      );
      assert.deepEqual(
        semantics.items.map((i) => i.checked),
        ["true", "false"],
      );
      assert.ok(semantics.items.every((i) => i.keys === "L"));
      assert.match(semantics.described, /story step/i);
      // Operate it from the keyboard: arrow to Compact, then Space.
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(300); // roving focus lands a frame later
      await page.keyboard.press("Space");
      await settle(page, "compact");
      const state = await page.evaluate(() => ({
        checked: [
          ...document.querySelectorAll(
            `[data-kind-lens="sequence"] [role="radio"]`,
          ),
        ].map((e) => e.getAttribute("aria-checked")),
        focus: document.activeElement?.textContent,
        focusVisible: document.activeElement?.matches(":focus-visible"),
      }));
      assert.deepEqual(
        state.checked,
        ["false", "true"],
        "the pressed state moved",
      );
      assert.equal(state.focus, "Compact", "focus stays on the control");
      await page.screenshot({ path: `${out}f-keyboard-focus-light.png` });
      assert.deepEqual(problems, []);
      return `reached on "${reached}", radiogroup Lens: Full|Compact, state announced via aria-checked, focus-visible ${state.focusVisible}`;
    } finally {
      await context.close();
    }
  },
);

// ── (g) Auto/Manual layout control on a sequence file ─────────────────────────────────
/** The edit-mode diagram controls a user can reach, by their accessible group names. */
async function editControls(page) {
  return page.evaluate(() => {
    const groups = [...document.querySelectorAll('[role="radiogroup"]')]
      .map((g) => g.getAttribute("aria-label"))
      .filter(Boolean)
      .sort();
    return {
      groups,
      layoutItems: [
        ...document.querySelectorAll('[aria-label="Layout"] [role="radio"]'),
      ].map((e) => `${e.getAttribute("aria-checked")}`),
    };
  });
}

for (const theme of ["light", "dark"])
  await check(
    `(g) sequence shows Auto/Manual, architecture unchanged ${theme}`,
    async () => {
      const mine = await newPage(theme, 1440);
      try {
        const page = mine.page;
        await openDoc(page, "_lens/https.yaml", theme, { edit: true });
        const seq = await editControls(page);
        assert.ok(
          seq.groups.includes("Layout"),
          `Layout group shown: ${seq.groups}`,
        );
        assert.ok(!seq.groups.includes("Direction"), "no direction toggle");
        assert.ok(!seq.groups.includes("Node style"), "no node style toggle");
        assert.deepEqual(seq.layoutItems, ["true", "false"], "Auto is on");
        await page.screenshot({ path: `${out}g-layout-control-${theme}.png` });
        // Keyboard: Shift+Tab from Export (the bar's far end, before the editor) reaches the
        // Layout group; Arrow and Enter choose Manual.
        await page.getByRole("button", { name: "Export", exact: true }).focus();
        let reached = false;
        for (let i = 0; i < 20 && !reached; i++) {
          await page.keyboard.press("Shift+Tab");
          reached = await page.evaluate(
            () =>
              document.activeElement?.closest('[aria-label="Layout"]') != null,
          );
        }
        assert.ok(reached, "the keyboard reaches the Layout group");
        await page.keyboard.press("ArrowRight");
        await page.waitForTimeout(300);
        await page.keyboard.press("Enter");
        await page.waitForFunction(async () => {
          const { diagramStore } = await import("/src/state/diagram-store.ts");
          return /^layout: manual/m.test(diagramStore.get().text);
        });
        const after = await editControls(page);
        assert.deepEqual(after.layoutItems, ["false", "true"], "Manual is on");
        assert.deepEqual(mine.problems, []);
        return "Layout group shown, no Direction or Node style, Manual by keyboard writes layout: manual";
      } finally {
        await mine.context.close();
      }
    },
  );

for (const theme of ["light", "dark"])
  await check(
    `(g) architecture edit controls match main ${theme}`,
    async () => {
      if (!mainBase) return "skipped: no MAIN_URL";
      const a = await newPage(theme, 1440);
      const b = await newPage(theme, 1440, { server: mainBase });
      try {
        const seen = [];
        for (const { page } of [a, b]) {
          await openDoc(page, "examples/lakehouse-aws.yaml", theme, {
            edit: true,
          });
          seen.push(await editControls(page));
        }
        assert.deepEqual(seen[0], seen[1]);
        assert.ok(
          seen[0].groups.includes("Direction") &&
            seen[0].groups.includes("Layout"),
        );
        return `groups ${seen[0].groups.join(", ")}`;
      } finally {
        await a.context.close();
        await b.context.close();
      }
    },
  );

// ── (h) the layout control only for kinds with their own family ──────────────────────
// DG-96 P1: erd stands in for an undrawn kind that still reads nodes (process has its own
// vocabulary since DG-94 and rejects nodes; tree since DG-96 reads them as tree nodes).
for (const theme of ["light", "dark"])
  await check(`(h) an erd file shows no Layout group ${theme}`, async () => {
    const { context, page, problems } = await newPage(theme, 1440);
    try {
      await writeFile(
        new URL("_lens/erd.yaml", workspace),
        'diagram: "2"\nkind: erd\ntitle: Not drawn yet\nnodes:\n  - id: a\n    title: A\n',
      );
      await openDoc(page, "_lens/erd.yaml", theme, { edit: true });
      const wide = await editControls(page);
      assert.ok(!wide.groups.includes("Layout"), `wide bar: ${wide.groups}`);
      assert.ok(!wide.groups.includes("Direction"));
      await page
        .getByRole("button", { name: "Re-layout" })
        .count()
        .then((n) => assert.equal(n, 0, "no layout button"));
      // The compact menu (phone width) offers no Manual option either.
      await page.setViewportSize({ width: 390, height: 900 });
      await page.waitForTimeout(500);
      await page.getByRole("button", { name: "Diagram options" }).click();
      assert.equal(
        await page.getByRole("menuitemradio", { name: "Manual" }).count(),
        0,
        "no Manual option in the compact menu",
      );
      await page.keyboard.press("Escape");
      assert.deepEqual(problems, []);
      return "no Layout group in the bar, no Manual in the compact menu";
    } finally {
      await context.close();
      await rm(new URL("_lens/erd.yaml", workspace), { force: true });
    }
  });

// ── (i) top-bar Manual makes reorder available; reordering in Compact ─────────────────
const REORDER = `diagram: "2"
kind: sequence
title: Reorder in Compact
participants:
  - { id: client, title: Browser, type: actor }
  - { id: api, title: Orders API, type: service }
  - { id: db, title: Orders database, type: database }
messages:
  - client -> api: place order
  - api -> db: insert
  - db --> api: stored
  - api --> client: accepted
`;
for (const theme of ["light", "dark"])
  await check(
    `(i) top-bar Manual enables reorder, also in Compact ${theme}`,
    async () => {
      const { context, page, problems } = await newPage(theme, 1440);
      try {
        await writeFile(new URL("_lens/reorder.yaml", workspace), REORDER);
        await openDoc(page, "_lens/reorder.yaml", theme, { edit: true });
        const text = () =>
          page.evaluate(
            async () =>
              (await import("/src/state/diagram-store.ts")).diagramStore.get()
                .text,
          );
        await page
          .locator('[aria-label="Layout"] [role="radio"]')
          .nth(1)
          .click();
        await page.waitForFunction(async () => {
          const { diagramStore } = await import("/src/state/diagram-store.ts");
          return /^layout: manual/m.test(diagramStore.get().text);
        });
        const manual = await text();
        assert.ok(!/position/.test(manual), "no position keys written");
        await page.waitForTimeout(800);
        assert.equal(
          await page
            .locator('[data-slot="seq-participant-header"][data-reorderable]')
            .count(),
          3,
          "reorder is available at once under manual",
        );
        // Compact, then reorder: only the participant order changes.
        await pressL(page);
        await settle(page, "compact");
        await page.locator('.react-flow__node[data-id="client"]').focus();
        await page.keyboard.press("Alt+ArrowRight");
        await page.waitForFunction(async () => {
          const { diagramStore } = await import("/src/state/diagram-store.ts");
          return /id: api[\s\S]*id: client/.test(diagramStore.get().text);
        });
        await page.waitForTimeout(1200);
        const after = await text();
        const strip = (t) =>
          t.replace(/^participants:[\s\S]*?^messages:/m, "messages:");
        assert.equal(
          strip(after),
          strip(manual),
          "only the participants list changed",
        );
        const g = await probe(page, "compact");
        assert.deepEqual(g.issues, [], "Compact geometry after the reorder");
        assert.equal(g.returnsDrawn, 0, "still Compact");
        assert.ok(g.pathsMatch);
        assert.deepEqual(problems, []);
        return "Manual from the bar enables reorder; Compact reorder rewrites the participant order only, geometry clean";
      } finally {
        await context.close();
        await rm(new URL("_lens/reorder.yaml", workspace), { force: true });
      }
    },
  );

await rm(new URL("_lens/", workspace), { recursive: true, force: true });
await browser.close();
console.log(`\n${passed} passed, ${failures.length} failed`);
await writeFile(
  `${out}results.txt`,
  `${results.join("\n")}\n\n${passed} passed, ${failures.length} failed\n`,
);
if (failures.length) {
  for (const failure of failures) console.error(failure);
  process.exit(1);
}
