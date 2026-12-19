// DG-293 criterion 15: the studio's timing on the RS-26 study 8 representative large story
// (tests/story-player/studio-harness/large-story.ts, 40 scenes, 46 scene instances, 3 routes),
// on the harness tests/story-player/studio-harness/index.html, built for production and served
// by Vite's preview server (port 5315 + the local testPortOffset, ATLAS_STORY_STUDIO_PORT).
//
// The budgets are re-derived (lead ruling 2026-12-19, DG-293 log) with study 8's own rule, worst
// + 25 %, rounded up to 5 ms, from two runs after the select fix (a select no longer draws every
// card again), on this machine at load 10:
// (planning/Research/RS-26-story-platform-investigations/notes/2026-11-06-study-8-large-story-budgets.md)
//
// - Studio open to map interactive (every card drawn and visible, then the second frame), from
//   the harness's render call, so module loading is not counted. Sections collapsed (the opening
//   view): worst 68.9 ms, budget 90 ms. The three owned sections expanded (30 cards, 3 frames,
//   35 lines): worst 88.4 ms, budget 115 ms. Study 8's 45 ms is out of reach: React Flow draws
//   the cards unseen, measures them, then shows them, and that floor is most of the time.
// - Phone, 390 x 844 at device scale 3 with touch: studio open to its first surface interactive,
//   worst 39.2 ms, budget 50 ms (study 8: 60 ms).
// - Card select, pointer down to the second frame after the card shows selected: worst 47.0 ms,
//   budget 60 ms (study 8: 45 ms; two frames are most of it).
// - Script and layout of a select (pointer down to the end of the click's synchronous work plus
//   a forced layout), the regression tripwire: worst 10.2 ms, budget 15 ms (study 8: 5 ms; before
//   the fix, worst 16.4 ms, median 12.3 ms).
//
// Run by hand only (`node scripts/tests/story-studio-timing-browser.mjs`): the numbers move with
// the machine's load, so the gate does not run it. Seven runs per mode, each in a fresh browser
// context; "worst" is the largest sample, as in the study. ATLAS_STORY_STUDIO_TIMING=<file>
// writes every sample as JSON. A budget missed is a failure; the numbers are printed either way.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { chromium } from "@playwright/test";
import { build, preview } from "vite";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_STORY_STUDIO_PORT ?? testPort(5315));
const out = process.env.ATLAS_STORY_STUDIO_TIMING ?? null;
const RUNS = 7;
const SELECTS = ["s-03", "s-06", "im-09", "s-13", "di-17", "s-22"];
const BUDGET = { map: 90, expanded: 115, phone: 50, select: 60, script: 15 };

// The budgets are for what an author runs, so the harness is measured as a production build
// (React's production bundle), served by Vite's preview server from a throwaway folder.
const dist = await mkdtemp(join(tmpdir(), "atlas-studio-timing-"));
const shared = {
  root,
  configFile: false,
  logLevel: "error",
  publicDir: `${root}public`,
  plugins: [atlasPack(), tailwindcss()],
};
await build({
  ...shared,
  mode: "production",
  build: {
    outDir: dist,
    emptyOutDir: true,
    rollupOptions: {
      input: `${root}tests/story-player/studio-harness/index.html`,
    },
  },
});
const server = await preview({
  ...shared,
  build: { outDir: dist },
  preview: { host: "127.0.0.1", port, strictPort: true },
});
const harness = `http://127.0.0.1:${port}/tests/story-player/studio-harness/index.html`;
const browser = await chromium.launch();
const samples = {
  open: [],
  expanded: [],
  phone: [],
  select: [],
  script: [],
  work: [],
};
const loads = [];
const errors = [];

/**
 * In the page from its first script: each frame, whether the studio's first surface stands
 * drawn and visible, `cards` map cards (or, on a phone, an outline row); the frame after the
 * first such frame is the "second frame" of study 8, and its time less `studioStart` is kept.
 */
function watchOpen({ cards, phone }) {
  const visible = (el) => {
    const box = el.getBoundingClientRect();
    return (
      box.width > 0 &&
      box.height > 0 &&
      getComputedStyle(el).visibility !== "hidden"
    );
  };
  const ready = () => {
    if (phone)
      return [...document.querySelectorAll("[data-outline-id]")].some(visible);
    const nodes = [...document.querySelectorAll(".react-flow__node")];
    return nodes.length >= cards && nodes.every(visible);
  };
  const tick = () => {
    if (window.studioStart === undefined || !ready()) {
      requestAnimationFrame(tick);
      return;
    }
    requestAnimationFrame(() => {
      window.studioOpen = performance.now() - window.studioStart;
    });
  };
  requestAnimationFrame(tick);
}

async function open({ query, cards, phone = false }) {
  const context = await browser.newContext(
    phone
      ? {
          viewport: { width: 390, height: 844 },
          deviceScaleFactor: 3,
          hasTouch: true,
          isMobile: true,
        }
      : { viewport: { width: 1920, height: 1080 } },
  );
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.addInitScript(watchOpen, { cards, phone });
  loads.push(loadavg()[0]);
  await page.goto(`${harness}?${query}`, { timeout: 120_000 });
  await page.waitForFunction(() => window.studioOpen !== undefined, null, {
    timeout: 30_000,
  });
  return { page, context, ms: await page.evaluate(() => window.studioOpen) };
}

/** Selects a card by a press on its head; resolves both select timings. */
async function select(page, id) {
  const card = page.locator(`.react-flow__node[data-id="${id}"]`);
  await card.scrollIntoViewIfNeeded();
  const box = await card.boundingBox();
  if (!box) throw new Error(`card ${id} is not drawn`);
  await page.evaluate((id) => {
    window.selectTiming = new Promise((resolve) => {
      let down = null;
      // The synchronous work of each event of the press: from the window's capture listener
      // to its bubble listener plus a forced layout. React's handler and the render it flushes
      // (a microtask, run as its listener returns) fall between; the gaps between the events
      // (the driver's round trips) do not count. The map stops the bubble of mousedown and
      // mouseup, so their work is not counted here; the frame time holds it.
      const work = {};
      const EVENTS = [
        "pointerdown",
        "mousedown",
        "pointerup",
        "mouseup",
        "click",
      ];
      for (const type of EVENTS) {
        let start = 0;
        addEventListener(
          type,
          (e) => {
            if (type === "pointerdown") down = e.timeStamp;
            start = performance.now();
          },
          { capture: true, once: true },
        );
        addEventListener(
          type,
          () => {
            void document.body.offsetHeight;
            work[type] = performance.now() - start;
          },
          { once: true },
        );
      }
      const script = () => Object.values(work).reduce((sum, ms) => sum + ms, 0);
      const node = () =>
        document.querySelector(`.react-flow__node[data-id="${id}"]`);
      const tick = () => {
        if (down === null || !node()?.classList.contains("selected")) {
          requestAnimationFrame(tick);
          return;
        }
        requestAnimationFrame(() =>
          resolve({
            frame: performance.now() - down,
            script: script(),
            work,
          }),
        );
      };
      requestAnimationFrame(tick);
    });
  }, id);
  await page.mouse.click(box.x + box.width / 2, box.y + 18);
  return page.evaluate(() => window.selectTiming);
}

try {
  // One load first, so the browser's own start-up is no part of any sample.
  (await open({ query: "fixture=large", cards: 4 })).context.close();

  for (let run = 0; run < RUNS; run++) {
    const collapsed = await open({ query: "fixture=large", cards: 4 });
    samples.open.push(collapsed.ms);
    await collapsed.context.close();

    const expanded = await open({
      query: "fixture=large&expand=se-a,se-b,se-c",
      cards: 30,
    });
    samples.expanded.push(expanded.ms);
    for (const id of SELECTS) {
      const timing = await select(expanded.page, id);
      samples.select.push(timing.frame);
      samples.script.push(timing.script);
      samples.work.push(timing.work);
    }
    await expanded.context.close();

    const phone = await open({
      query: "fixture=large&phone=1",
      cards: 0,
      phone: true,
    });
    samples.phone.push(phone.ms);
    await phone.context.close();
  }
} finally {
  await browser.close();
  await server.close();
  await rm(dist, { recursive: true, force: true });
}

const stats = (list) => {
  const sorted = [...list].sort((a, b) => a - b);
  return {
    n: list.length,
    median: sorted[Math.floor(sorted.length / 2)],
    worst: sorted.at(-1),
    fastest: sorted[0],
  };
};
const rows = [
  ["Studio open, sections collapsed (4 cards)", samples.open, BUDGET.map],
  [
    "Studio open, A, B, C expanded (30 cards)",
    samples.expanded,
    BUDGET.expanded,
  ],
  ["Phone 390x844, studio open", samples.phone, BUDGET.phone],
  ["Card select, pointer to second frame", samples.select, BUDGET.select],
  ["Card select, script and layout", samples.script, BUDGET.script],
];
let failed = errors.length > 0;
console.log(
  `load average (1 min) before each context: ${loads.map((l) => l.toFixed(1)).join(", ")}`,
);
for (const [name, list, budget] of rows) {
  const s = stats(list);
  const ok = s.worst <= budget;
  if (!ok) failed = true;
  console.log(
    `${ok ? "ok" : "not ok"} - ${name}: n ${s.n}, median ${s.median.toFixed(1)}, worst ${s.worst.toFixed(1)}, fastest ${s.fastest.toFixed(1)} ms (budget ${budget} ms)`,
  );
}
if (errors.length)
  console.log(`not ok - no page or console error\n  ${errors.join("\n  ")}`);
if (out)
  await writeFile(
    out,
    JSON.stringify({ samples, loads, budget: BUDGET, errors }, null, 2),
  );
process.exit(failed ? 1 : 0);
