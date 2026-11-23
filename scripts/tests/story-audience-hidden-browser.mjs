/**
 * DG-380 browser run: the audience window stays connected while the control window is hidden.
 *
 * A browser slows the timers of a hidden tab (Chrome: once a second at once, once a minute after
 * five minutes) but still delivers its messages. Before DG-380 the audience window showed
 * "Reconnecting…" whenever the presenter's 500 ms ping fell silent for 1.5 s, which is what the
 * owner saw with the audience window in fullscreen over the control window.
 *
 * This run uses the two-page Present harness (tests/story-player/present-harness/) on a throwaway
 * Vite server, port 5380 + the local testPortOffset. A headless page is never hidden, so the
 * presenter page's `setInterval` is held to one turn a minute once the run starts, as Chrome's
 * intensive throttling does; its message handler is untouched. Then, for ATLAS_HIDDEN_SECONDS
 * (default 120):
 *
 * 1. the audience window never shows "Reconnecting…" (every `data-connection` change is recorded);
 * 2. the control window still says "Audience window open" after its slowed timer turns;
 * 3. the control window is closed: the audience shows "Reconnecting…" within 3.5 s.
 *
 * Run: node scripts/tests/story-audience-hidden-browser.mjs
 */
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_STORY_HIDDEN_PORT ?? testPort(5380));
const seconds = Number(process.env.ATLAS_HIDDEN_SECONDS ?? 120);
const note = (line) => console.log(`ok - ${line}`);

const server = await testViteServer({
  root,
  configFile: false,
  logLevel: "error",
  publicDir: `${root}public`,
  plugins: [atlasPack(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
    hmr: false,
    fs: { allow: [root, realpathSync(`${root}node_modules`)] },
  },
  optimizeDeps: {
    noDiscovery: false,
    entries: [
      "tests/story-player/present-harness/presenter.html",
      "tests/story-player/present-harness/audience.html",
    ],
  },
});
await server.listen();
const base = `http://127.0.0.1:${port}/tests/story-player/present-harness/`;
const browser = await chromium.launch();

/**
 * The presenter page's intervals: normal until `__hidden.on`, then at most one turn a minute
 * each (a hidden tab's timers). The audience page records every connection state it shows.
 */
const INIT = () => {
  if (location.pathname.endsWith("/presenter.html")) {
    const hidden = (window.__hidden = { on: false, turns: 0 });
    const native = window.setInterval.bind(window);
    window.setInterval = (run, ms, ...args) => {
      let last = Number.NEGATIVE_INFINITY;
      return native(() => {
        if (hidden.on) {
          const now = performance.now();
          if (now - last < 60_000) return;
          last = now;
          hidden.turns++;
        }
        if (typeof run === "function") run(...args);
      }, ms);
    };
  }
  if (location.pathname.endsWith("/audience.html")) {
    const seen = (window.__connection = []);
    const at = () => Math.round(performance.now());
    const watch = () => {
      const el = document.querySelector("[data-connection]");
      const value = el?.getAttribute("data-connection") ?? null;
      if (value !== seen.at(-1)?.value) seen.push({ at: at(), value });
    };
    new MutationObserver(watch).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-connection"],
    });
  }
};

const status = (presenter) =>
  presenter.locator('[data-slot="present-audience-status"]').innerText();

try {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });
  await ctx.addInitScript(INIT);
  const errors = [];
  ctx.on("page", (page) => {
    page.on("pageerror", (e) => errors.push(`${page.url()}: ${e.message}`));
  });
  const presenter = await ctx.newPage();
  await presenter.goto(`${base}presenter.html?theme=light#story/concept`);
  await presenter.waitForSelector('html[data-harness="ready"]', {
    timeout: 60_000,
  });
  const [audience] = await Promise.all([
    ctx.waitForEvent("page"),
    presenter.locator('[data-present-control="open-audience"]').click(),
  ]);
  await audience.waitForSelector('html[data-harness="ready"]', {
    timeout: 60_000,
  });
  await audience.waitForSelector('[data-connection="connected"]');
  await presenter.waitForFunction(() =>
    /Audience window open/.test(
      document.querySelector('[data-slot="present-audience-status"]')
        ?.textContent ?? "",
    ),
  );
  // The audience window goes in front (fullscreen where the browser allows it); the control
  // window's timers slow down from here on.
  await audience.bringToFront();
  await audience.mouse.click(640, 400);
  await audience
    .evaluate(() => document.documentElement.requestFullscreen?.())
    .catch(() => {});
  const from = await audience.evaluate(() => Math.round(performance.now()));
  await presenter.evaluate(() => {
    window.__hidden.on = true;
  });

  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    await audience.waitForTimeout(Math.min(10_000, deadline - Date.now()));
    const states = await audience.evaluate(
      (from) => window.__connection.filter((s) => s.at >= from),
      from,
    );
    assert.deepEqual(
      states.filter((s) => s.value !== "connected"),
      [],
      "the audience window never shows Reconnecting… while the control window is hidden",
    );
  }
  const turns = await presenter.evaluate(() => window.__hidden.turns);
  assert.ok(
    turns >= Math.floor(seconds / 60),
    `the control window's slowed timer turned (${turns} times)`,
  );
  note(
    `1: ${seconds} s with the control window's timer at one turn a minute: the audience window stayed connected`,
  );
  assert.match(await status(presenter), /Audience window open/);
  note(
    `2: after ${turns} slowed timer turns the control window still says "Audience window open"`,
  );

  const closedAt = await audience.evaluate(() => Math.round(performance.now()));
  await presenter.close();
  await audience.waitForSelector('[data-connection="reconnecting"]', {
    timeout: 5_000,
  });
  const shown = await audience.evaluate(
    (from) =>
      window.__connection.find(
        (s) => s.at >= from && s.value === "reconnecting",
      )?.at ?? null,
    closedAt,
  );
  assert.ok(shown !== null);
  assert.ok(
    shown - closedAt <= 3_500,
    `Reconnecting… within 3.5 s of the control window closing (${shown - closedAt} ms)`,
  );
  note(
    `3: the control window closed: "Reconnecting…" after ${shown - closedAt} ms`,
  );
  assert.deepEqual(errors, []);
  await ctx.close();
} finally {
  await browser.close();
  await server.close();
}
