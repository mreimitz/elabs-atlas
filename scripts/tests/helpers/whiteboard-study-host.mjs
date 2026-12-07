// DG-532: starts a throwaway hosted Atlas (`pnpm dev:managed --ephemeral --port 0 --json`, never
// the owner's port, never `--db-port`), signs a person in through the development sign-in page
// and finds one document to open the study on (`#m/doc/<id>` with `?wb-study`). Shared by
// `whiteboard-timing.mjs` and `whiteboard-study-browser.mjs`.
import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import {
  startDevManagedHarness,
  stopDevManagedHarness,
  waitForHarnessEvent,
} from "./managed-dev-harness.mjs";

/** The study's URL: `plant` is a name from `?wb-plant` (development builds only). */
export function studyUrl(origin, docId, { board = "wb-small", plant } = {}) {
  const query = new URLSearchParams({ "wb-study": board });
  if (plant) query.set("wb-plant", plant);
  return `${origin}/?${query}#m/doc/${docId}`;
}

/** Starts the server and returns `{ origin, apiOrigin, users, stop }`. */
export async function startStudyServer({ logFile }) {
  const harness = startDevManagedHarness([], { logFile });
  let ready;
  try {
    ready = await waitForHarnessEvent(
      harness,
      (event) => event.event === "dev-managed-ready",
      "the hosted dev server's readiness",
    );
  } catch (error) {
    await stopDevManagedHarness(harness);
    throw error;
  }
  return {
    origin: ready.origin,
    apiOrigin: ready.apiOrigin,
    users: ready.users,
    stop: () => stopDevManagedHarness(harness),
  };
}

export async function launchBrowser() {
  return chromium.launch();
}

/** Signs `name` in on a fresh page of `context` and returns the page. */
export async function signIn(context, origin, name) {
  const page = await context.newPage();
  await page.goto(`${origin}/#home`, { waitUntil: "domcontentloaded" });
  await page
    .getByRole("button", { name: /sign in/i })
    .click({ timeout: 120000 });
  await page.waitForURL(/\/api\/auth\/dev\/sign-in/, { timeout: 30000 });
  await page.getByRole("button", { name: new RegExp(name) }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/api/"), {
    timeout: 30000,
  });
  await page
    .getByText(`Welcome, ${name}`)
    .waitFor({ state: "visible", timeout: 120000 });
  return page;
}

/** The id of the person's first published document (the seeded example diagram). */
export async function firstDocumentId(page) {
  const answer = await page.evaluate(async () => {
    const response = await fetch("/api/v1/me/published?limit=5");
    return { status: response.status, body: await response.json() };
  });
  const id = answer.body?.items?.[0]?.documentId;
  if (answer.status !== 200 || !id)
    throw new Error(`no document to open: ${JSON.stringify(answer)}`);
  return id;
}

/** Commit, branch and machine facts recorded beside every measurement. */
export function runFacts() {
  const git = (...args) => {
    try {
      return execFileSync("git", args, { encoding: "utf8" }).trim();
    } catch {
      return "unknown";
    }
  };
  return {
    commit: git("rev-parse", "HEAD"),
    branch: git("rev-parse", "--abbrev-ref", "HEAD"),
    dirty: git("status", "--short") !== "",
  };
}

export async function evidenceDir(path) {
  await mkdir(path, { recursive: true });
  return join(path, "");
}

// ---- Page helpers shared by the study scripts ------------------------------------------------

export const CANVAS_NAME = "Whiteboard canvas";

/** Waits for the study's `select-ready` mark and returns the marks as `{ name: startTime }`. */
export async function waitSelectReady(page, timeout = 120000) {
  await page.waitForFunction(
    () => performance.getEntriesByName("wb-study:select-ready").length > 0,
    undefined,
    { timeout },
  );
  return page.evaluate(() =>
    Object.fromEntries(
      performance
        .getEntriesByType("mark")
        .filter((m) => m.name.startsWith("wb-study:"))
        .map((m) => [m.name, m.startTime]),
    ),
  );
}

/** The viewport transform of the flow canvas: `{ x, y, k }` (screen px per board unit is `k`). */
export const viewport = (page) =>
  page.evaluate(() => {
    const style = document.querySelector(".react-flow__viewport")?.style
      .transform;
    const m =
      /translate\(([-\d.e]+)px,\s*([-\d.e]+)px\)\s*scale\(([-\d.e]+)\)/.exec(
        style ?? "",
      );
    return m ? { x: Number(m[1]), y: Number(m[2]), k: Number(m[3]) } : null;
  });

/** The flow pane's screen rectangle (the canvas the board is drawn in). */
export const canvasRect = (page) =>
  page.evaluate(() => {
    const r = document.querySelector(".react-flow")?.getBoundingClientRect();
    return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null;
  });

/** Screen centre of a board object, from the DOM. */
export const nodeCentre = (page, id) =>
  page.evaluate((id) => {
    const el = document.querySelector(
      `.react-flow__node[data-id="${CSS.escape(id)}"]`,
    );
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      x: r.x + r.width / 2,
      y: r.y + r.height / 2,
      w: r.width,
      h: r.height,
    };
  }, id);

/** Waits for `n` animation frames in the page (one pointer event per frame, like a 60 Hz input). */
export const frames = (page, n = 1) =>
  page.evaluate(
    (n) =>
      new Promise((done) => {
        const step = () => (n-- <= 0 ? done() : requestAnimationFrame(step));
        step();
      }),
    n,
  );

/** Ctrl+wheel zoom anchored at a screen point: `deltaY` 100 is x0.25, -200 is x4 (flow's maths). */
export async function wheelZoom(page, at, deltaY) {
  await page.mouse.move(at.x, at.y);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, deltaY);
  await page.keyboard.up("Control");
}

/** Sets the zoom to exactly 25%, 100% or 400% around `at`; resolves to the resulting scale. */
export async function setZoom(page, level, at) {
  const canvas = page.getByRole("application", { name: CANVAS_NAME });
  await canvas.focus();
  await page.keyboard.press("Control+1");
  await page.waitForFunction(
    () => {
      const s = document.querySelector(".react-flow__viewport")?.style
        .transform;
      return /scale\(1\)/.test(s ?? "");
    },
    undefined,
    { timeout: 10000 },
  );
  if (level !== 1) {
    const here = at ?? (await nodeCentre(page, "n3"));
    await wheelZoom(page, here, level === 0.25 ? 100 : -200);
    await page.waitForFunction(
      (level) => {
        const s = document.querySelector(".react-flow__viewport")?.style
          .transform;
        const m = /scale\(([-\d.e]+)\)/.exec(s ?? "");
        return m && Math.abs(Number(m[1]) - level) < 0.005 * level;
      },
      level,
      { timeout: 10000 },
    );
  }
  await frames(page, 3);
  return (await viewport(page)).k;
}

/** Browser context with the signed-in state, the theme and an optional CPU and network throttle. */
export async function openContext(
  browser,
  storageState,
  { theme, viewport: size },
) {
  const context = await browser.newContext({
    storageState,
    viewport: size ?? { width: 1440, height: 900 },
  });
  await context.addInitScript((theme) => {
    // The shell's own storage keys (`<prefix>-theme` and `<prefix>-theme-preference`).
    const prefix = "atlas";
    try {
      localStorage.setItem(`${prefix}-theme-preference`, theme);
      localStorage.setItem(`${prefix}-theme`, theme);
    } catch {
      // Storage unavailable: the page draws in Light.
    }
  }, theme);
  return context;
}

/** Throttles the page: CPU slowdown rate and the browser's network conditions (round trip ms). */
export async function throttle(page, { cpuSlowdown = 1, roundTripMs = 0 }) {
  const cdp = await page.context().newCDPSession(page);
  if (cpuSlowdown > 1)
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuSlowdown });
  if (roundTripMs > 0) {
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      // Chromium's `latency` is the minimum time from a request being sent to its response
      // headers: the whole round trip, so 50 here is 25 ms each way.
      latency: roundTripMs,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
  }
  return cdp;
}

// ---- Statistics shared by the timing and tablet scripts ---------------------------------------

/** Nearest-rank percentile of a list of numbers (`p` in 0..1); null for an empty list. */
export function percentile(samples, p) {
  if (samples.length === 0) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}
export const round = (n) => (n === null ? null : Math.round(n * 100) / 100);

/** `pass`, `fail` or `not-enough-samples` (never a pass below the minimum). */
export function verdict(p95, target, enough) {
  if (p95 === null) return "not-enough-samples";
  if (p95 > target) return "fail";
  return enough ? "pass" : "not-enough-samples";
}
