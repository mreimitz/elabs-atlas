/**
 * DG-539 W15: stepping through a board's walkthrough in the reader is quick. It starts its own
 * throwaway hosted Atlas (the DG-532 host: `pnpm dev:managed --ephemeral --port 0 --json`, never
 * port 6181, never `--db-port`), stores the representative board (`representative-v2`, eight
 * steps) with one real asset per placement, as `whiteboard-timing.mjs --surface editor` does, opens
 * it in the reader and presses PageDown through all eight steps, once per run, each run on a newly
 * loaded page.
 *
 * - `feedback`: the key's event `timeStamp` to the second animation frame after the walkthrough bar
 *   names the new step (its `data-step`), the convention of `story-present-timing.mjs` and
 *   `whiteboard-timing.mjs`. Target: the DG-532 feedback threshold, 50 ms at the 95th percentile,
 *   with at least 50 samples (7 runs of 8 steps).
 * - `long tasks`: no long task (the browser's own limit, 50 ms of work without a frame) from the
 *   first key to the end of the last glide. The largest animation-frame gap in that window is
 *   reported beside it.
 *
 * The app is the dev server's unbundled build, which is slower than the production build: a pass
 * here holds there too. The run waits for a 1-minute load average of 12 or less, as
 * `story-present-timing.mjs` does, and stops after five minutes without one.
 *
 *   node scripts/tests/whiteboard-step-timing.mjs [--runs 7] [--theme light] [--out dir]
 *
 * Output: `<out>/step-timing.json` (every sample, the long tasks, the checks) and a summary on
 * stdout. Exit 0 when both checks pass, 1 when one fails, 3 when there are too few samples.
 */
import { loadavg } from "node:os";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { fixtureBoard } from "./helpers/whiteboard-hold-previews.mjs";
import {
  addStarterContent,
  apiOf,
  makeAssets,
  placeAssets,
  planAssets,
  storeBoard,
} from "./helpers/whiteboard-timing-content.mjs";
import {
  launchBrowser,
  openContext,
  percentile,
  round,
  runFacts,
  signIn,
  startStudyServer,
  verdict,
} from "./helpers/whiteboard-study-host.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { values } = parseArgs({
  options: {
    runs: { type: "string", default: "7" },
    theme: { type: "string", default: "light" },
    out: { type: "string", default: join(root, ".local/evidence/DG-539") },
  },
});
const RUNS = Number(values.runs);
const TARGET = { feedback: 50 };
const MIN_SAMPLES = 50;
const QUIET_LOAD = 12;
const FIXTURE = "representative-v2";
const VIEW = '[data-slot="whiteboard-view"]';
const WALK = '[data-slot="whiteboard-walk"]';

async function quiet() {
  const until = Date.now() + 5 * 60000;
  while (loadavg()[0] > QUIET_LOAD) {
    if (Date.now() > until)
      throw new Error(`load ${round(loadavg()[0])} over ${QUIET_LOAD}`);
    await new Promise((r) => setTimeout(r, 10000));
  }
}

/** Recorders on the page: step feedback, animation-frame gaps and long tasks. */
async function installRecorders(page) {
  await page.evaluate((walkSelector) => {
    const rec = { feedback: [], gaps: [], longTasks: [], from: null };
    window.__stepTiming = rec;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        rec.longTasks.push({
          start: entry.startTime,
          duration: entry.duration,
        });
    }).observe({ type: "longtask", buffered: true });
    let last = null;
    const tick = (t) => {
      if (rec.from !== null && last !== null) rec.gaps.push(t - last);
      last = t;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    let pending = null;
    document.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "PageDown") pending = event.timeStamp;
      },
      true,
    );
    const walk = document.querySelector(walkSelector);
    new MutationObserver(() => {
      if (pending === null) return;
      const at = pending;
      pending = null;
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          rec.feedback.push({
            step: walk.getAttribute("data-step"),
            ms: performance.now() - at,
          }),
        ),
      );
    }).observe(walk, { attributes: true, attributeFilter: ["data-step"] });
  }, WALK);
}

async function main() {
  await mkdir(values.out, { recursive: true });
  const releases = [];
  const samples = [];
  const longTasks = [];
  const gaps = [];
  let steps = [];
  const loadAtStart = round(loadavg()[0]);
  try {
    const server = await startStudyServer({
      logFile: join(values.out, "step-timing-server.log"),
    });
    releases.push(() => server.stop());
    const browser = await launchBrowser();
    releases.push(() => browser.close());
    const setup = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const person = server.users.find((u) => u.key === "bea") ?? server.users[0];
    const home = await signIn(setup, server.origin, person.displayName);
    const api = apiOf(home);
    const plain = fixtureBoard(FIXTURE);
    steps = plain.steps.map((step) => step.id);
    if (steps.length !== 8)
      throw new Error(`${FIXTURE} has ${steps.length} steps, not 8`);
    const plan = planAssets(plain);
    if (plan.some((asset) => asset.kind === "story")) {
      const office = await browser.newContext();
      const alex = server.users.find((u) => u.key === "alex");
      await addStarterContent(
        apiOf(await signIn(office, server.origin, alex.displayName)),
      );
      await office.close();
    }
    const assets = await makeAssets(api, plan);
    const { id } = await storeBoard(
      api,
      `${FIXTURE} step timing`,
      placeAssets(plain, assets),
    );
    const storageState = await setup.storageState();
    await setup.close();

    for (let run = 0; run < RUNS; run += 1) {
      await quiet();
      const context = await openContext(browser, storageState, {
        theme: values.theme,
      });
      try {
        const page = await context.newPage();
        await page.goto(`${server.origin}/#m/doc/${id}`, {
          waitUntil: "domcontentloaded",
        });
        // The walkthrough bar is the board's sibling, not inside it.
        await page
          .locator(`${VIEW}[data-state="ready"]`)
          .waitFor({ timeout: 120000 });
        await page.locator(WALK).waitFor({ timeout: 10000 });
        await installRecorders(page);
        // The overview first: no step yet, the focus on the page itself.
        await page.evaluate(() => document.activeElement?.blur());
        const glide = await page.evaluate(() => {
          const raw = getComputedStyle(document.documentElement)
            .getPropertyValue("--duration-slow")
            .trim();
          return Number.parseFloat(raw) || 200;
        });
        const from = await page.evaluate(() => {
          window.__stepTiming.from = performance.now();
          return window.__stepTiming.from;
        });
        for (const [i, step] of steps.entries()) {
          await page.keyboard.press("PageDown");
          await page.waitForFunction(
            ([selector, wanted, count]) =>
              document.querySelector(selector)?.getAttribute("data-step") ===
                wanted && window.__stepTiming.feedback.length === count,
            [WALK, step, i + 1],
            { timeout: 10000 },
          );
          await page.waitForTimeout(glide + 100);
        }
        const rec = await page.evaluate(() => window.__stepTiming);
        rec.feedback.forEach((sample, i) => {
          if (sample.step !== steps[i])
            throw new Error(`run ${run + 1}: step ${i + 1} was ${sample.step}`);
          samples.push({ run: run + 1, ...sample, ms: round(sample.ms) });
        });
        longTasks.push(
          ...rec.longTasks
            .filter((task) => task.start >= from)
            .map((task) => ({ run: run + 1, duration: round(task.duration) })),
        );
        gaps.push(...rec.gaps);
      } finally {
        await context.close();
      }
    }
  } finally {
    for (const release of releases.reverse()) await release();
  }

  const ms = samples.map((sample) => sample.ms);
  const p95 = round(percentile(ms, 0.95));
  const checks = [
    {
      name: "step feedback",
      status: verdict(p95, TARGET.feedback, ms.length >= MIN_SAMPLES),
      p95,
      median: round(percentile(ms, 0.5)),
      worst: round(Math.max(...ms)),
      n: ms.length,
      target: TARGET.feedback,
    },
    {
      name: "long tasks while stepping",
      status:
        samples.length === 0
          ? "not-enough-samples"
          : longTasks.length === 0
            ? "pass"
            : "fail",
      n: longTasks.length,
      longest: longTasks.length
        ? Math.max(...longTasks.map((t) => t.duration))
        : null,
      largestFrameGap: round(Math.max(0, ...gaps)),
    },
  ];
  const result = {
    meta: {
      ...runFacts(),
      fixture: FIXTURE,
      theme: values.theme,
      runs: RUNS,
      steps,
      loadAtStart,
      loadAtEnd: round(loadavg()[0]),
      app: "dev server (unbundled)",
    },
    samples,
    longTasks,
    checks,
  };
  await writeFile(
    join(values.out, "step-timing.json"),
    `${JSON.stringify(result, null, 2)}\n`,
  );
  for (const check of checks)
    console.log(
      `${check.status.toUpperCase().padEnd(18)} ${check.name}`,
      check,
    );
  const statuses = checks.map((check) => check.status);
  process.exitCode = statuses.includes("fail")
    ? 1
    : statuses.includes("not-enough-samples")
      ? 3
      : 0;
}

await main();
