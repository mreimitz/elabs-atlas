/* DG-92 S4a1 browser proof: the sequence kind drawn end to end, run from the root of an
 * isolated checkout (it writes workspace/_seq/ and one created file, and removes them).
 *   URL=http://localhost:5491 MAIN_URL=http://localhost:5493 \
 *   OUT=docs/findings/2026-10-04-dg92-sequence-activation/ node tests/sequence-activation.mjs
 * Expects in workspace/_seq/: full.yaml and min.yaml (copies of the dialect fixtures
 * valid-sequence-full.yaml and valid-sequence-min.yaml) and starter-<name>.yaml (copies of the
 * four workspace/starters/sequence/ files). It writes _seq/https-story.yaml (the HTTPS starter
 * with a shorter story and a callout) and one created file, and removes them. MAIN_URL is a server
 * of detached main for the architecture comparison (f); without it (f) is skipped and reported.
 *
 * (a) real layout drawn (the full fixture and the HTTPS handshake starter; the small fixture and
 *     every starter once): view and edit, light and dark, 1440 and 390; every participant,
 *     message, fragment and note; no console error or React Flow warning; the live layout is
 *     the family layout recomputed in the page and passes checkSequenceGeometry; badge on,
 *     not-drawn notice off; the fitted drawing inside the pane and clear of the title block.
 * (b) story playback in authored order (the fixture story, and a story over the HTTPS starter
 *     played with Play), with camera framing and highlight, both themes.
 * (c) viewer parity: the app exports Interactive HTML, the file opens offline and its DOM
 *     picture equals the canvas, notes included (owner decision 2026-10-04), with a working
 *     story step; canvas and viewer screenshots at the same size are compared.
 * (d) Create dialog: Sequence, the HTTPS handshake starter, writes diagram 2 + kind sequence,
 *     opens drawn.
 * (e) keyboard: focus reaches a participant header and a message edge with accessible names.
 * (f) architecture untouched against detached main.
 * (g) PNG export of the sequence file contains the drawing.
 */
/* global localStorage, document, window, process, console, getComputedStyle */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { chromium, expect } from "@playwright/test";
import {
  PACK_INIT_SCRIPT,
  THEME_PREFERENCE_KEY,
  themeValue,
} from "./pack-values.mjs";

const base = process.env.URL ?? "http://localhost:5491";
const mainBase = process.env.MAIN_URL;
const out =
  process.env.OUT ?? "docs/findings/2026-10-04-dg92-sequence-activation/";
const workspace = new URL("../workspace/", import.meta.url);
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const failures = [];
const results = [];
let passed = 0;

/** `ONLY=b,c` runs only those parts (for iterating); the evidence run sets none. */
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

const sha = (buffer) => createHash("sha256").update(buffer).digest("hex");

/** A page with the theme preference set before the app reads it, and every console problem. */
async function newPage(theme, width, { motion = "reduce", height = 900 } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion: motion,
    acceptDownloads: true,
  });
  await context.addInitScript(
    ([key, value]) => localStorage.setItem(key, value),
    [THEME_PREFERENCE_KEY, themeValue(theme)],
  );
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const problems = [];
  page.on("console", (message) => {
    const text = message.text();
    if (page.skipNextResourceError && /Failed to load resource/.test(text)) {
      page.skipNextResourceError = false;
      return;
    }
    if (message.type() === "error" || /React Flow/i.test(text))
      problems.push(`${message.type()}: ${text}`);
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  // A resource that failed: named with its URL. A thumbnail not written yet (a file this run
  // just created) is the only expected miss; its console line is dropped below.
  page.on("response", (response) => {
    if (response.status() < 400) return;
    if (/\.thumb\.png(\?|$)/.test(response.url())) {
      const at = problems.findIndex((p) => /Failed to load resource/.test(p));
      if (at >= 0) problems.splice(at, 1);
      else page.skipNextResourceError = true;
      return;
    }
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

/** Opens a workspace document and waits for its first layout to be shown. */
async function openDoc(page, path, theme, { edit = false } = {}) {
  await page.goto(`${base}/#d/${path}`);
  await page.locator(`[data-slot="diagram-title"]:visible`).first().waitFor();
  await page.locator(".react-flow__node:visible").first().waitFor();
  if (edit) {
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.locator(".monaco-editor").first().waitFor();
  }
  await page.waitForTimeout(1500);
  await assertTheme(page, theme);
}

/**
 * The live picture against the `sequence` family recomputed in the page (the same modules the
 * app runs, the same offscreen probe widths): geometry issues, DOM positions that differ from
 * the layout, element counts, and what lies outside the pane or under the title block.
 */
async function liveGeometry(page, scope = `[data-lens-pane="technical"]`) {
  return page.evaluate(async (scopeSelector) => {
    const { diagramStore } = await import("/src/state/diagram-store.ts");
    const family = await import("/src/layout/families/sequence.ts");
    const style = await import("/src/edges/message-edge-style.ts");
    const drawn = diagramStore.get().drawn;
    const layout = family.layoutSequence(
      drawn.graph,
      drawn.sequence,
      family.probeMeasure(),
    );
    const issues = family.checkSequenceGeometry(layout);
    const root = document.querySelector(scopeSelector) ?? document;
    const pane = root.querySelector(".react-flow");
    const node = (id) =>
      pane.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
    const at = (el) => {
      const m = /translate\(([-\d.]+)px, ?([-\d.]+)px\)/.exec(
        el?.style.transform ?? "",
      );
      return m ? { x: Number(m[1]), y: Number(m[2]) } : null;
    };
    const mismatches = [];
    const near = (id, got, x, y) => {
      if (!got || Math.abs(got.x - x) > 0.5 || Math.abs(got.y - y) > 0.5)
        mismatches.push(
          `${id}: dom ${JSON.stringify(got)} vs layout ${x},${y}`,
        );
    };
    for (const p of layout.participants)
      near(p.id, at(node(p.id)), p.x - p.columnWidth / 2, p.header.y);
    for (const f of layout.fragments)
      near(f.id, at(node(f.id)), f.rect.x, f.rect.y);
    for (const n of layout.notes)
      near(n.id, at(node(n.id)), n.rect.x, n.rect.y);
    for (const m of layout.messages) {
      const path = pane.querySelector(
        `.react-flow__edge[data-id="${CSS.escape(m.id)}"] path.react-flow__edge-path`,
      );
      if (path?.getAttribute("d") !== style.polylinePath(m.points))
        mismatches.push(`${m.id}: path differs from the layout route`);
    }
    const box = pane.getBoundingClientRect();
    const rects = [
      ...pane.querySelectorAll(
        `[data-slot="seq-participant-header"], [data-slot="seq-note"], [data-slot="seq-fragment-tab"], [data-slot="edge-label-cluster"], [data-slot="seq-lifeline"]`,
      ),
    ].map((el) => ({ slot: el.dataset.slot, r: el.getBoundingClientRect() }));
    const outside = rects
      .filter(
        ({ r }) =>
          r.left < box.left - 1 ||
          r.top < box.top - 1 ||
          r.right > box.right + 1 ||
          r.bottom > box.bottom + 1,
      )
      .map(({ slot }) => slot);
    // The chrome is portaled beside the pane (`LensChrome`), not inside it.
    const chrome =
      document.querySelector(`[data-lens-chrome="technical"]`) ?? root;
    const title = chrome
      .querySelector(`[data-slot="diagram-title-card"]`)
      ?.getBoundingClientRect();
    const hit = (a, b) =>
      a.left < b.right &&
      b.left < a.right &&
      a.top < b.bottom &&
      b.top < a.bottom;
    const underTitle = title
      ? rects
          .filter(({ slot }) => slot !== "seq-lifeline")
          .filter(({ r }) => hit(r, title))
          .map(({ slot }) => slot)
      : [];
    // No lifeline or activation bar is drawn over a fragment operator or guard: wherever one
    // crosses it, the fragment node stacks higher, and the label paints an opaque background
    // (a hit test cannot tell: the frame takes no pointer events, by design).
    const zOf = (el) =>
      Number(getComputedStyle(el.closest(".react-flow__node")).zIndex) || 0;
    const crosses = (a, b) =>
      a.left - b.right < 0 &&
      b.left - a.right < 0 &&
      a.top - b.bottom < 0 &&
      b.top - a.bottom < 0;
    const strokes = [
      ...pane.querySelectorAll(
        `[data-slot="seq-lifeline"], [data-slot="seq-activation"]`,
      ),
    ];
    const covered = [];
    for (const el of pane.querySelectorAll(
      `[data-slot="seq-fragment-operator"], [data-slot="seq-fragment-guard"]`,
    )) {
      const r = el.getBoundingClientRect();
      const paint =
        el.dataset.slot === "seq-fragment-guard"
          ? getComputedStyle(el).backgroundColor
          : getComputedStyle(
              el
                .closest(`[data-slot="seq-fragment"]`)
                .querySelector(`[data-slot="seq-fragment-tab"]`),
            ).fill;
      if (
        !paint ||
        paint === "none" ||
        paint === "transparent" ||
        /rgba\([^)]*, 0\)$/.test(paint)
      )
        covered.push(`${el.textContent} has no opaque background`);
      for (const stroke of strokes)
        if (
          crosses(r, stroke.getBoundingClientRect()) &&
          zOf(stroke) - zOf(el) >= 0
        )
          covered.push(`${el.textContent} under ${stroke.dataset.slot}`);
    }
    const count = (type) =>
      pane.querySelectorAll(`.react-flow__node-${CSS.escape(type)}`).length;
    return {
      issues,
      mismatches,
      outside,
      underTitle,
      covered,
      size: { width: layout.width, height: layout.height },
      counts: {
        participants: count("seq/participant"),
        fragments: count("seq/fragment"),
        notes: count("seq/note"),
        messages: pane.querySelectorAll(`.react-flow__edge`).length,
        heads: pane.querySelectorAll(`[data-slot="message-edge-head"]`).length,
      },
      expected: {
        participants: layout.participants.length,
        fragments: layout.fragments.length,
        notes: layout.notes.length,
        messages: layout.messages.length,
      },
      badge:
        chrome.querySelector(`[data-slot="diagram-kind-badge"]`)?.textContent ??
        null,
      notice:
        chrome.querySelector(`[data-slot="diagram-kind-notice"]`) !== null,
    };
  }, scope);
}

// ── (a) real layout drawn ─────────────────────────────────────────────────────────────
/** The drawn files: the full dialect fixture and the S4b HTTPS handshake starter. */
const DRAWN = {
  full: {
    path: "_seq/full.yaml",
    counts: { participants: 4, fragments: 6, notes: 3, messages: 15 },
  },
  https: {
    path: "_seq/starter-https-handshake.yaml",
    counts: { participants: 2, fragments: 1, notes: 2, messages: 15 },
  },
};
for (const [name, file] of Object.entries(DRAWN))
  for (const theme of ["light", "dark"])
    for (const width of [1440, 390])
      for (const mode of width === 1440 ? ["view", "edit"] : ["view"]) {
        await check(`(a) ${name} drawn ${mode} ${theme} ${width}`, async () => {
          const { context, page, problems } = await newPage(theme, width);
          try {
            await openDoc(page, file.path, theme, { edit: mode === "edit" });
            const g = await liveGeometry(page);
            await page.screenshot({
              path: `${out}a-${name}-${mode}-${theme}-${width}.png`,
            });
            assert.deepEqual(
              g.issues,
              [],
              "checkSequenceGeometry on the live layout",
            );
            assert.deepEqual(g.mismatches, [], "the DOM is the family layout");
            const { heads: _heads, ...drawn } = g.counts;
            assert.deepEqual(drawn, file.counts, "every element is drawn");
            assert.deepEqual(g.expected, file.counts, "and laid out");
            assert.ok(
              g.counts.heads >= file.counts.messages - 1,
              `arrowheads drawn: ${g.counts.heads}`,
            );
            assert.equal(g.badge, "Sequence diagram");
            assert.equal(g.notice, false, "no not-drawn notice");
            assert.deepEqual(
              g.covered,
              [],
              "no fragment operator or guard is covered",
            );
            if (width === 1440) {
              assert.deepEqual(
                g.outside,
                [],
                "the fit shows the whole drawing",
              );
              assert.deepEqual(
                g.underTitle,
                [],
                "nothing under the title block",
              );
            }
            assert.deepEqual(problems, []);
            return `layout ${g.size.width}x${g.size.height}, 0 geometry issues, outside the pane ${g.outside.length}, under the title ${g.underTitle.length}`;
          } finally {
            await context.close();
          }
        });
      }

await check("(a) the small file draws too", async () => {
  const { context, page, problems } = await newPage("light", 1440);
  try {
    await openDoc(page, "_seq/min.yaml", "light");
    const g = await liveGeometry(page);
    assert.deepEqual(g.issues, []);
    assert.deepEqual(g.mismatches, []);
    assert.equal(g.counts.participants, 2);
    assert.equal(g.counts.messages, 2);
    assert.deepEqual(problems, []);
    await page.screenshot({ path: `${out}a-min-light-1440.png` });
  } finally {
    await context.close();
  }
});

/** The current viewport zoom of the technical canvas. */
const zoomOf = (page) =>
  page.evaluate(() => {
    const viewport = document.querySelector(
      `[data-lens-pane="technical"] .react-flow__viewport, .react-flow__viewport`,
    );
    const m = /scale\(([-\d.]+)\)/.exec(viewport?.style.transform ?? "");
    return m ? Number(m[1]) : null;
  });

/** Which edges and nodes the walk-through lights and dims right now. */
const highlight = (page) =>
  page.evaluate(() => {
    const edges = [...document.querySelectorAll(".react-flow__edge")];
    const nodes = [...document.querySelectorAll(".react-flow__node")];
    return {
      litEdges: edges
        .filter((e) => e.querySelector("[data-lit]"))
        .map((e) => e.dataset.id),
      dimmedEdges: edges.filter((e) => e.querySelector("[data-dimmed]")).length,
      litNodes: nodes
        .filter(
          (n) =>
            n.classList.contains("react-flow__node-seq/participant") &&
            !n.hasAttribute("data-dimmed"),
        )
        .map((n) => n.dataset.id),
      caption:
        document.querySelector(`[data-slot="story-caption"]`)?.textContent ??
        "",
    };
  });

/** Starts the walk-through and waits until the camera settles on step `id`. */
async function cameraOn(page, id) {
  await page
    .locator(`[data-story-camera-step="${id}"][data-story-camera-ready="true"]`)
    .waitFor({ timeout: 20000 });
}

/** Screen box of one message path, and the pane box. */
const rowBox = (page, edgeId) =>
  page.evaluate((id) => {
    const pane = document.querySelector(".react-flow").getBoundingClientRect();
    const path = document
      .querySelector(
        `.react-flow__edge[data-id="${CSS.escape(id)}"] path.react-flow__edge-path`,
      )
      ?.getBoundingClientRect();
    return path
      ? {
          inside:
            path.left >= pane.left &&
            path.right <= pane.right &&
            path.top >= pane.top &&
            path.bottom <= pane.bottom,
          width: path.width,
        }
      : null;
  }, edgeId);

// The S4b starters (copied to _seq/starter-*.yaml) draw with no geometry issue either.
for (const name of [
  "blank",
  "request-response",
  "https-handshake",
  "oauth-code",
])
  await check(
    `(a) starter ${name} draws with zero geometry issues`,
    async () => {
      const { context, page, problems } = await newPage("dark", 1440);
      try {
        await openDoc(page, `_seq/starter-${name}.yaml`, "dark");
        const g = await liveGeometry(page);
        assert.deepEqual(g.issues, []);
        assert.deepEqual(g.mismatches, []);
        assert.equal(g.counts.messages, g.expected.messages);
        assert.deepEqual(problems, []);
        await page.screenshot({
          path: `${out}a-starter-${name}-dark-1440.png`,
        });
        return `${g.counts.participants} participants, ${g.counts.messages} messages, ${g.counts.fragments} fragments`;
      } finally {
        await context.close();
      }
    },
  );

// ── (b) story playback ────────────────────────────────────────────────────────────────
// The HTTPS starter ships a four-step story (played as is). A copy swaps it for a short one with
// a callout (2 s steps, so Play can be watched advancing on its own); removed at the end.
const httpsStory = `${(
  await readFile(
    new URL("_seq/starter-https-handshake.yaml", workspace),
    "utf8",
  )
).replace(/^story:\n(?:[ ].*\n)*/m, "")}story:
  steps:
    - title: Say hello
      targets: [client-hello]
      duration: 2
    - title: Resume the session
      targets: [hello-psk]
      duration: 2
      callouts:
        - { at: server, text: Accepts the pre-shared key. }
    - title: First request
      targets: [request]
      duration: 2
`;
await writeFile(new URL("_seq/https-story.yaml", workspace), httpsStory);
await writeFile(
  new URL("_seq/ws-ref.yaml", workspace),
  (await readFile(new URL("_seq/full.yaml", workspace), "utf8")).replace(
    "  - id: client\n    title: Browser\n",
    "  - id: client\n    ref: ws/examples/lakehouse-aws\n    title: Browser\n",
  ),
);
// Review round 2: a callout on a column right of the step messages (at phone width, where the
// frame fills the pane) must still be in view. A copy of the full fixture, removed at the end.
await writeFile(
  new URL("_seq/far-callout.yaml", workspace),
  (await readFile(new URL("_seq/full.yaml", workspace), "utf8")).replace(
    /^story:\n(?:[ ].*\n)*/m,
    [
      "story:",
      "  steps:",
      "    - title: Far pin",
      "      targets: [hello]",
      "      callouts:",
      "        - { at: cache, text: Holds the ticket. }",
      "",
    ].join("\n"),
  ),
);

const STORIES = {
  far: {
    path: "_seq/far-callout.yaml",
    messages: 15,
    width: 390,
    steps: [
      {
        caption: /Far pin/,
        edges: ["hello"],
        nodes: ["cache", "client", "server"],
        callout: true,
      },
    ],
  },
  starter: {
    path: "_seq/starter-https-handshake.yaml",
    messages: 15,
    steps: [
      {
        caption: /TCP connection established/,
        edges: ["ack"],
        nodes: ["client", "server"],
      },
      {
        caption: /TLS hello/,
        edges: ["client-hello", "hello-psk"],
        nodes: ["client", "server"],
      },
      {
        caption: /Keys derived/,
        edges: ["client-finished"],
        nodes: ["client", "server"],
      },
      {
        caption: /First request/,
        edges: ["request"],
        nodes: ["client", "server"],
      },
    ],
  },
  full: {
    path: "_seq/full.yaml",
    messages: 15,
    steps: [
      {
        caption: /Handshake/,
        edges: ["hello", "resumed"],
        nodes: ["client", "server"],
      },
      { caption: /First request/, edges: [], nodes: ["client", "server"] },
    ],
  },
  https: {
    path: "_seq/https-story.yaml",
    messages: 15,
    play: true,
    steps: [
      {
        caption: /Say hello/,
        edges: ["client-hello"],
        nodes: ["client", "server"],
      },
      {
        caption: /Resume the session/,
        edges: ["hello-psk"],
        nodes: ["client", "server"],
        callout: true,
      },
      {
        caption: /First request/,
        edges: ["request"],
        nodes: ["client", "server"],
      },
    ],
  },
};

async function expectStep(page, story, index) {
  await cameraOn(page, `story:${index}`);
  const want = story.steps[index];
  const got = await highlight(page);
  assert.match(got.caption, want.caption, `step ${index + 1} caption`);
  assert.deepEqual(
    got.litEdges.sort(),
    [...want.edges].sort(),
    `step ${index + 1} lit messages`,
  );
  assert.equal(
    got.dimmedEdges,
    story.messages - want.edges.length,
    `step ${index + 1}: every other message is dimmed`,
  );
  assert.deepEqual(
    got.litNodes.sort(),
    [...want.nodes].sort(),
    `step ${index + 1} lit participants`,
  );
  for (const id of want.edges) {
    const box = await rowBox(page, id);
    assert.ok(box?.inside, `${id} is framed on step ${index + 1}`);
  }
  if (want.callout) {
    // The pin follows the framed rows and stays in view.
    const pin = await page.evaluate(() => {
      const pane = document
        .querySelector(".react-flow")
        .getBoundingClientRect();
      const el = document.querySelector(`[data-slot="story-callout-pin"]`);
      if (!el) return null;
      // Painted above every node and label of the picture.
      const layer = el.closest(`[data-slot="story-callouts"]`);
      if (Number(getComputedStyle(layer).zIndex) - 1000 <= 0) return "under";
      const r = el.getBoundingClientRect();
      return (
        r.top - pane.top >= 0 &&
        pane.bottom - r.bottom >= 0 &&
        r.left - pane.left >= 0 &&
        pane.right - r.right >= 0
      );
    });
    assert.equal(
      pin,
      true,
      `the callout pin is inside the view on step ${index + 1}`,
    );
  }
}

for (const [name, story] of Object.entries(STORIES))
  for (const theme of ["light", "dark"])
    await check(`(b) ${name} story playback ${theme}`, async () => {
      const { context, page, problems } = await newPage(
        theme,
        story.width ?? 1440,
      );
      try {
        await openDoc(page, story.path, theme);
        const overview = await zoomOf(page);
        const n = story.steps.length;
        await page
          .getByRole("button", {
            name: `Walk through ${n} ${n === 1 ? "step" : "steps"}`,
          })
          .click();
        await expectStep(page, story, 0);
        const zoomOne = await zoomOf(page);
        assert.ok(
          zoomOne > overview,
          `the camera moved in: ${overview} -> ${zoomOne}`,
        );
        await page.screenshot({ path: `${out}b-${name}-step1-${theme}.png` });
        // Authored order with Next, back with Previous.
        for (let index = 1; index < story.steps.length; index++) {
          await page.getByRole("button", { name: "Next step" }).click();
          await expectStep(page, story, index);
          await page.screenshot({
            path: `${out}b-${name}-step${index + 1}-${theme}.png`,
          });
        }
        if (story.steps.length > 1) {
          await page.getByRole("button", { name: "Previous step" }).click();
          await expectStep(page, story, story.steps.length - 2);
        }
        if (story.play) {
          // Play from the first step: the player advances through the rest on its own.
          for (let i = story.steps.length - 2; i > 0; i--)
            await page.getByRole("button", { name: "Previous step" }).click();
          await expectStep(page, story, 0);
          await page.getByRole("button", { name: "Play story" }).click();
          for (let index = 1; index < story.steps.length; index++)
            await expectStep(page, story, index);
        }
        await page.getByRole("button", { name: "End story" }).click();
        await page.waitForTimeout(500);
        assert.deepEqual((await highlight(page)).litEdges, []);
        assert.equal(
          (await highlight(page)).dimmedEdges,
          0,
          "nothing dimmed after End",
        );
        assert.deepEqual(problems, []);
        return `${story.steps.length} steps in order${story.play ? ", Play advanced through them" : ""}; zoom ${overview.toFixed(3)} -> ${zoomOne.toFixed(3)} on step 1`;
      } finally {
        await context.close();
      }
    });

/**
 * Pixels that differ between two same-size PNGs, counted in a page canvas. With `split` (a row),
 * `above` counts the differing pixels in the rows above it and `below` those from it down
 * (`differing` stays the total).
 */
async function pixelDiff(a, b, split = 0) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(
      async ([one, two, row]) => {
        const load = (data) =>
          new Promise((resolve) => {
            const img = new window.Image();
            img.onload = () => resolve(img);
            img.src = `data:image/png;base64,${data}`;
          });
        const [x, y] = await Promise.all([load(one), load(two)]);
        if (x.width !== y.width || x.height !== y.height)
          return { size: false, differing: -1 };
        const read = (img) => {
          const canvas = document.createElement("canvas");
          canvas.width = img.width;
          canvas.height = img.height;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0);
          return ctx.getImageData(0, 0, img.width, img.height).data;
        };
        const p = read(x);
        const q = read(y);
        let differing = 0;
        let above = 0;
        let lastRow = -1;
        for (let i = 0; i < p.length; i += 4)
          if (p[i] !== q[i] || p[i + 1] !== q[i + 1] || p[i + 2] !== q[i + 2]) {
            differing++;
            const y = Math.floor(i / 4 / x.width);
            if (y < row) above++;
            else lastRow = y;
          }
        return {
          size: true,
          differing,
          above,
          below: differing - above,
          lastBelowRow: lastRow,
          total: p.length / 4,
        };
      },
      [a.toString("base64"), b.toString("base64"), split],
    );
  } finally {
    await page.close();
  }
}

// ── (c) viewer parity ─────────────────────────────────────────────────────────────────
/** Flow-coordinate positions of every node and the path of every message, for parity. */
const pictureModel = (page) =>
  page.evaluate(() => {
    const pane = document.querySelector(".react-flow");
    return {
      nodes: [...pane.querySelectorAll(".react-flow__node")]
        .map((n) => [
          n.dataset.id,
          n.style.transform,
          n.offsetWidth,
          n.offsetHeight,
          // DG-93 D4b: a published file has no drill-in (owner decision), so the picture is
          // compared without the canvas-only drill mark (its kind badge text).
          (() => {
            const copy = n.cloneNode(true);
            copy
              .querySelectorAll('[data-slot="seq-participant-drill"]')
              .forEach((mark) => mark.remove());
            return copy.textContent;
          })(),
        ])
        .sort((a, b) => a[0].localeCompare(b[0])),
      edges: [...pane.querySelectorAll(".react-flow__edge")]
        .map((e) => [
          e.dataset.id,
          e.querySelector("path.react-flow__edge-path")?.getAttribute("d"),
          e.getAttribute("aria-label"),
        ])
        .sort((a, b) => a[0].localeCompare(b[0])),
    };
  });

/**
 * The canvas-only drill-in marks: the mark element and the "; opens the … read-only." hint that
 * rides on an accessible name. A published file carries neither.
 */
const drillMarks = (page) =>
  page.evaluate(() => {
    const pane = document.querySelector(".react-flow");
    return {
      marks: pane.querySelectorAll('[data-slot="seq-participant-drill"]')
        .length,
      hints: [...pane.querySelectorAll("[aria-label]")].filter((n) =>
        /; opens the [\s\S]* read-only\./.test(n.getAttribute("aria-label")),
      ).length,
    };
  });

const scratch = "node_modules/.seq-wrapper/";
/**
 * Published files: a note text that must be in the file (owner decision 2026-10-04: a sequence
 * keeps its notes), a word that must be in, and the first story step.
 */
const PUBLISHED = {
  full: {
    file: "full",
    note: "Opens a TCP connection first.",
    word: /ClientHello/,
    step: { name: "Walk through 2 steps", edges: ["hello", "resumed"] },
  },
  // Review round 2: a participant with a ws/ ref to a real diagram (the canvas carries it,
  // nothing reads it; `_`-folders are reserved and cannot be referenced).
  wsref: {
    file: "ws-ref",
    note: "Opens a TCP connection first.",
    word: /ClientHello/,
    step: { name: "Walk through 2 steps", edges: ["hello", "resumed"] },
  },
  https: {
    file: "starter-https-handshake",
    note: "Traffic keys derived on both sides",
    word: /CertificateVerify/,
    step: { name: "Walk through 4 steps", edges: ["ack"] },
  },
};
for (const [name, item] of Object.entries(PUBLISHED))
  for (const theme of ["light", "dark"])
    await check(
      `(c) ${name} viewer parity: Interactive HTML from the app ${theme}`,
      async () => {
        const { context, page, problems } = await newPage(theme, 1440);
        try {
          await openDoc(page, `_seq/${item.file}.yaml`, theme);
          const author = await pictureModel(page);
          // Only the ws/ ref participant carries the drill mark on the canvas.
          const canvasDrill = await drillMarks(page);
          if (name === "wsref") {
            assert.equal(
              canvasDrill.marks,
              1,
              "the canvas shows the drill mark",
            );
            assert.ok(canvasDrill.hints >= 1, "the canvas names the drill-in");
          } else {
            assert.deepEqual(canvasDrill, { marks: 0, hints: 0 });
          }
          await page.screenshot({
            path: `${out}c-${name}-canvas-${theme}-1440.png`,
          });
          await page
            .getByRole("button", { name: "Export", exact: true })
            .click();
          const downloading = page.waitForEvent("download", {
            timeout: 180000,
          });
          await page
            .getByRole("menuitem", { name: "Interactive HTML", exact: true })
            .click();
          const download = await downloading;
          await mkdir(scratch, { recursive: true });
          const published = `${scratch}sequence-${name}-${theme}.atlas.html`;
          await download.saveAs(published);
          const html = await readFile(published, "utf8");
          assert.ok(html.includes(item.note), "the notes are published");
          assert.match(html, item.word);
          const viewer = await browser.newContext({
            viewport: { width: 1440, height: 900 },
            reducedMotion: "reduce",
          });
          await viewer.addInitScript(PACK_INIT_SCRIPT);
          await viewer.addInitScript(
            (value) =>
              localStorage.setItem(globalThis.__atlasPack.preferenceKey, value),
            themeValue(theme),
          );
          const view = await viewer.newPage();
          const external = [];
          const url = pathToFileURL(published).href;
          view.on("request", (request) => {
            if (request.url() !== url && !request.url().startsWith("data:"))
              external.push(request.url());
          });
          const viewerProblems = [];
          view.on("console", (m) => {
            if (m.type() === "error" || /React Flow/i.test(m.text()))
              viewerProblems.push(m.text());
          });
          view.on("pageerror", (e) => viewerProblems.push(e.message));
          await view.goto(url);
          await view.locator(".react-flow__node:visible").first().waitFor();
          await view.waitForTimeout(2000);
          await assertTheme(view, theme);
          const model = await pictureModel(view);
          assert.deepEqual(
            await drillMarks(view),
            { marks: 0, hints: 0 },
            "a published file carries no drill-in",
          );
          // The exact picture: every node (notes included) at the same place and size with the
          // same text, every message path and accessible name.
          assert.deepEqual(model, author, "viewer == canvas, notes included");
          assert.ok(
            model.nodes.some(([id]) => id.startsWith("note:")),
            "notes drawn in the viewer",
          );
          assert.equal(
            await view
              .locator(`[data-slot="diagram-kind-badge"]`)
              .first()
              .textContent(),
            "Sequence diagram",
          );
          assert.equal(
            await view.getByRole("radio", { name: "Technical" }).count(),
            0,
            "no lens switch for a sequence",
          );
          const viewerShot = await view.screenshot({
            path: `${out}c-${name}-viewer-${theme}-1440.png`,
          });
          const canvasShot = await readFile(
            `${out}c-${name}-canvas-${theme}-1440.png`,
          );
          const diff = await pixelDiff(canvasShot, viewerShot);
          await view.getByRole("button", { name: item.step.name }).click();
          await view
            .locator(
              `[data-story-camera-step="story:0"][data-story-camera-ready="true"]`,
            )
            .waitFor({ timeout: 20000 });
          const lit = await highlight(view);
          assert.deepEqual(lit.litEdges.sort(), [...item.step.edges].sort());
          await view.screenshot({
            path: `${out}c-${name}-viewer-step1-${theme}-1440.png`,
          });
          assert.deepEqual(
            external,
            [],
            "no network request from the offline file",
          );
          assert.deepEqual(viewerProblems, []);
          assert.deepEqual(problems, []);
          await viewer.close();
          return `${model.nodes.length} nodes (notes included), ${model.edges.length} messages, viewer DOM picture == canvas; story step 1 lit; full-page canvas vs viewer: ${diff.differing} of ${diff.total} pixels differ (app top bar vs viewer header give different pane sizes and fits)`;
        } finally {
          await context.close();
        }
      },
    );

// ── (d) Create dialog ─────────────────────────────────────────────────────────────────
await check(
  "(d) Create: Sequence + HTTPS handshake starter writes diagram 2 + kind sequence and opens drawn",
  async () => {
    const { context, page, problems } = await newPage("light", 1440);
    let created = null;
    try {
      await page.goto(`${base}/#home`);
      await assertTheme(page, "light");
      await page.getByRole("button", { name: "New", exact: true }).click();
      await page.getByRole("menuitem", { name: "Create…" }).click();
      const dialog = page.getByRole("dialog", { name: "Create" });
      await dialog.waitFor();
      const card = dialog.getByRole("radio", { name: /^Sequence/ });
      assert.notEqual(await card.getAttribute("aria-disabled"), "true");
      await card.click();
      assert.equal(await card.getAttribute("aria-checked"), "true");
      // S4b shipped real starters; Start from's lookup lists them (owner rule 2026-10-05).
      const starterField = dialog.locator("[data-slot=starter-field]");
      await expect(starterField).toBeEnabled();
      await starterField.click();
      const lookup = page.getByRole("dialog", { name: "Choose a starter" });
      await lookup
        .getByRole("treeitem", { name: "Blank", exact: true })
        .waitFor();
      await lookup
        .getByRole("treeitem", { name: "HTTPS handshake", exact: true })
        .click();
      await lookup.getByRole("button", { name: "Use this starter" }).click();
      await lookup.waitFor({ state: "hidden" });
      const strip = await dialog.locator("dl").textContent();
      assert.match(strip, /Two-axis grid/);
      assert.match(strip, /Participants reorder under layout: manual/);
      assert.match(strip, /Full · Compact/);
      assert.doesNotMatch(strip, /next/);
      await dialog.getByLabel("Name").fill("Sequence S4a1 created");
      await dialog.getByRole("combobox", { name: "Folder" }).click();
      await page
        .getByRole("tree", { name: "Folders" })
        .getByRole("treeitem", { name: "_seq", exact: true })
        .click();
      const preview = await dialog
        .locator("[data-slot=preview-yaml]")
        .textContent();
      assert.match(preview, /^diagram: "2"$/m);
      assert.match(preview, /^kind: sequence$/m);
      assert.match(preview, /^title: "Sequence S4a1 created"$/m);
      assert.match(preview, /CertificateVerify/);
      assert.doesNotMatch(preview, /starter-label/);
      await page.screenshot({ path: `${out}d-dialog-light-1440.png` });
      created = (
        await dialog.locator("[data-slot=preview-path]").textContent()
      ).trim();
      await dialog.getByRole("button", { name: "Create and open" }).click();
      await page.waitForFunction(
        (p) => decodeURIComponent(location.hash).includes(p),
        created,
      );
      await page.locator(".react-flow__node:visible").first().waitFor();
      await page.waitForTimeout(1500);
      const text = await readFile(new URL(created, workspace), "utf8");
      assert.equal(text, preview, "the file is exactly the preview");
      const g = await liveGeometry(page);
      assert.deepEqual(g.issues, []);
      assert.deepEqual(g.mismatches, []);
      const { heads: _heads, ...drawn } = g.counts;
      assert.deepEqual(drawn, DRAWN.https.counts);
      assert.equal(g.badge, "Sequence diagram");
      await page.screenshot({ path: `${out}d-created-light-1440.png` });
      assert.deepEqual(problems, []);
      return `${created} written and drawn`;
    } finally {
      await context.close();
      if (created) {
        await rm(new URL(created, workspace), { force: true });
        await rm(new URL(created.replace(/\.yaml$/, ".thumb.png"), workspace), {
          force: true,
        });
      }
    }
  },
);

// ── (e) keyboard ──────────────────────────────────────────────────────────────────────
await check(
  "(e) keyboard reaches a participant and a message with names and a visible focus",
  async () => {
    const { context, page, problems } = await newPage("dark", 1440);
    try {
      await openDoc(page, "_seq/full.yaml", "dark");
      // Visible focus: the same element pictured before and after it takes focus must differ.
      const header = page.locator(
        `.react-flow__node[data-id="client"] [data-slot="seq-participant-header"]`,
      );
      const headerBefore = await header.screenshot();
      const edgeClip = async (id) => {
        const box = await page
          .locator(
            `.react-flow__edge[data-id="${id}"] path.react-flow__edge-path`,
          )
          .boundingBox();
        return page.screenshot({
          clip: {
            x: box.x - 6,
            y: box.y - 6,
            width: box.width + 12,
            height: box.height + 12,
          },
        });
      };
      const edgesBefore = new Map();
      for (const id of ["msg:0", "msg:1", "msg:2", "hello"])
        edgesBefore.set(id, await edgeClip(id));
      await page.locator(`[data-lens-pane="technical"]`).focus();
      const seen = { node: null, edge: null };
      for (let i = 0; i < 80 && !(seen.node && seen.edge); i++) {
        await page.keyboard.press("Tab");
        const focused = await page.evaluate(() => {
          const el = document.activeElement;
          if (!el) return null;
          const style = getComputedStyle(el);
          const ring =
            (style.outlineStyle !== "none" &&
              parseFloat(style.outlineWidth) > 0) ||
            style.boxShadow !== "none" ||
            !!el.querySelector(
              ":scope [data-focus-visible], :scope :focus-visible",
            );
          return {
            node: el.classList.contains("react-flow__node"),
            edge: el.classList.contains("react-flow__edge"),
            id: el.getAttribute("data-id"),
            label: el.getAttribute("aria-label"),
            ring,
            focusVisible: el.matches(":focus-visible"),
          };
        });
        if (focused?.node && !seen.node && focused.id === "client") {
          seen.node = focused;
          seen.node.changed =
            sha(await header.screenshot()) !== sha(headerBefore);
          await page.screenshot({ path: `${out}e-participant-focus-dark.png` });
        }
        if (focused?.edge && !seen.edge && edgesBefore.has(focused.id)) {
          seen.edge = focused;
          seen.edge.changed =
            sha(await edgeClip(focused.id)) !==
            sha(edgesBefore.get(focused.id));
          await page.screenshot({ path: `${out}e-message-focus-dark.png` });
        }
      }
      assert.ok(seen.node, "Tab reached the Browser participant");
      assert.equal(seen.node.label, "Browser, actor participant");
      assert.ok(seen.node.focusVisible, "participant focus is :focus-visible");
      assert.ok(
        seen.node.changed,
        "the participant header looks different when focused",
      );
      assert.ok(seen.edge, "Tab reached a message");
      assert.match(seen.edge.label, / to .*: /);
      assert.ok(seen.edge.focusVisible, "message focus is :focus-visible");
      assert.ok(seen.edge.changed, "the message looks different when focused");
      assert.deepEqual(problems, []);
      return `participant "${seen.node.label}" (pixels change on focus); message "${seen.edge.label}" (pixels change on focus)`;
    } finally {
      await context.close();
    }
  },
);

await check(
  "(e) the HTTPS first message is named and drawn async",
  async () => {
    const { context, page, problems } = await newPage("dark", 1440);
    try {
      await openDoc(page, "_seq/starter-https-handshake.yaml", "dark");
      const first = page.locator(`.react-flow__edge[data-id="msg:0"]`);
      assert.equal(
        await first.getAttribute("aria-label"),
        "Browser to Web server: SYN, async, TCP",
      );
      assert.equal(
        await first
          .locator(`[data-slot="message-edge"]`)
          .getAttribute("data-head"),
        "open",
      );
      assert.deepEqual(problems, []);
      return "Browser to Web server: SYN, async, TCP (open head)";
    } finally {
      await context.close();
    }
  },
);

// ── (g) PNG export ────────────────────────────────────────────────────────────────────
/** Width and height from a PNG IHDR chunk. */
const pngSize = (buffer) => ({
  width: buffer.readUInt32BE(16),
  height: buffer.readUInt32BE(20),
});
for (const theme of ["light", "dark"])
  await check(`(g) PNG export contains the drawing ${theme}`, async () => {
    const { context, page, problems } = await newPage(theme, 1440);
    try {
      await openDoc(page, "_seq/full.yaml", theme);
      const g = await liveGeometry(page);
      await page.getByRole("button", { name: "Export", exact: true }).click();
      const downloading = page.waitForEvent("download", { timeout: 120000 });
      await page.getByRole("menuitem", { name: "PNG 1×", exact: true }).click();
      const download = await downloading;
      const file = `${out}g-export-${theme}.png`;
      await download.saveAs(file);
      const size = pngSize(await readFile(file));
      // The picture is the drawing plus its title block and margins, at 1 px per CSS px.
      assert.ok(
        size.width >= g.size.width - 2 * 24 &&
          size.height >= g.size.height - 2 * 24,
        `picture ${size.width}x${size.height} vs drawing ${g.size.width}x${g.size.height}`,
      );
      assert.deepEqual(problems, []);
      return `picture ${size.width}x${size.height}, drawing ${g.size.width}x${g.size.height}`;
    } finally {
      await context.close();
    }
  });

// ── (f) architecture untouched ────────────────────────────────────────────────────────
for (const theme of ["light", "dark"])
  await check(
    `(f) architecture example unchanged against main ${theme}`,
    async () => {
      if (!mainBase) return "skipped: no MAIN_URL";
      const shots = [];
      const models = [];
      // DG-93 D4b put one "Promote lens to marketecture diagram" button in the architecture top
      // bar, so the rows of the top bar and the diagram toolbar may differ from main. The canvas
      // and the title block sit below them: those rows must stay pixel-identical.
      let barBottom = 0;
      // The third run (this branch again) measures the run-to-run noise floor.
      for (const server of [base, mainBase, base]) {
        const { context, page, problems } = await newPage(theme, 1440);
        try {
          await page.goto(`${server}/#d/examples/lakehouse-aws.yaml`);
          await page
            .locator(`[data-slot="diagram-title"]:visible`)
            .first()
            .waitFor();
          await page.locator(".react-flow__node:visible").first().waitFor();
          await page.waitForTimeout(2500);
          await assertTheme(page, theme);
          assert.equal(
            await page.locator(`[data-slot="diagram-kind-badge"]`).count(),
            0,
            "architecture shows no kind badge",
          );
          models.push(await pictureModel(page));
          if (server === base && !barBottom) {
            const bar = await page
              .locator('[data-slot="diagram-toolbar"]')
              .boundingBox();
            barBottom = Math.ceil(bar.y + bar.height);
            assert.ok(
              barBottom > 0 && barBottom < 200,
              `top bar ends at ${barBottom}`,
            );
            assert.equal(
              await page
                .getByRole("button", {
                  name: "Promote lens to marketecture diagram",
                })
                .count(),
              1,
              "the branch top bar carries the Promote button",
            );
          }
          shots.push(await page.screenshot());
          assert.deepEqual(problems, [], server);
        } finally {
          await context.close();
        }
      }
      await writeFile(`${out}f-architecture-branch-${theme}.png`, shots[0]);
      await writeFile(`${out}f-architecture-main-${theme}.png`, shots[1]);
      assert.deepEqual(
        models[0],
        models[1],
        "same nodes, positions, texts and edge paths",
      );
      assert.deepEqual(models[0], models[2]);
      if (sha(shots[0]) === sha(shots[1])) return "screenshots byte-identical";
      const diff = await pixelDiff(shots[0], shots[1], barBottom);
      const noise = await pixelDiff(shots[0], shots[2], barBottom);
      assert.equal(diff.size, true, "same screenshot size as main");
      // A handful of anti-aliased pixels move between any two runs of the same build; allow
      // no more than that floor plus a small margin below the top bar, and report all numbers.
      assert.ok(
        diff.below <= Math.max(noise.below, 0) + 32,
        `pixels below the top bar (row ${barBottom}) differ: main ${diff.below} (last row ${diff.lastBelowRow}), same-build noise ${noise.below}`,
      );
      return `DOM model identical; top bar ends at row ${barBottom}; pixels differing vs main ${diff.differing} of ${diff.total}: ${diff.above} in the top bar, ${diff.below} below it (canvas and title block${diff.below ? `, last differing row ${diff.lastBelowRow}` : ""}); same-build rerun ${noise.differing} (${noise.below} below)`;
    },
  );

// ── summary ───────────────────────────────────────────────────────────────────────────
await browser.close();
await rm(new URL("_seq/https-story.yaml", workspace), { force: true });
for (const name of ["far-callout", "ws-ref"]) {
  await rm(new URL(`_seq/${name}.yaml`, workspace), { force: true });
  await rm(new URL(`_seq/${name}.thumb.png`, workspace), { force: true });
}
await rm(new URL("_seq/https-story.thumb.png", workspace), { force: true });
await writeFile(`${out}results.txt`, `${results.join("\n")}\n`);
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log(failures.join("\n"));
  process.exitCode = 1;
}
