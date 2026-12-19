// DG-293 S3 (lead ruling 2026-12-19): a card select in the studio draws again only the cards whose
// selection changed (the one left and the one picked), never every card on the map. Before the
// fix each select drew all 30 cards of the expanded large story four times over (the studio's
// context and each card's node data were new objects on every select).
//
// The harness (tests/story-player/studio-harness/index.html) with the RS-26 study 8 large story,
// sections A, B and C expanded (30 cards), built for production without minifying so React's
// component names survive, served by Vite's preview server (port 5316 + the local testPortOffset,
// ATLAS_STORY_STUDIO_RENDERS_PORT). A stand-in React DevTools hook counts, per commit, the card
// components (`SceneNode`) that rendered. It counts renders, not time, so load does not move it.
// Run by hand: `node scripts/tests/story-studio-select-renders-browser.mjs`.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { chromium } from "@playwright/test";
import { build, preview } from "vite";
import { testPort } from "../../server/local-settings.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(
  process.env.ATLAS_STORY_STUDIO_RENDERS_PORT ?? testPort(5316),
);
const SELECTS = ["s-03", "s-06", "im-09", "s-13", "di-17", "s-22"];
const CARDS = 30;

const dist = await mkdtemp(join(tmpdir(), "atlas-studio-renders-"));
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
    minify: false,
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
const browser = await chromium.launch();
const errors = [];
const results = [];

/** In the page before React loads: a DevTools hook that counts the cards each commit rendered. */
function countCardRenders() {
  const commits = [];
  window.cardRenders = commits;
  const isCard = (fiber) => {
    const type = fiber.type;
    if (!type || typeof type === "string") return false;
    const name = type.displayName ?? type.name ?? type.type?.name ?? "";
    return /^SceneNode\d*$/.test(name);
  };
  let seen = new WeakSet();
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    renderers: new Map(),
    inject: () => 1,
    onScheduleFiberRoot() {},
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    checkDCE() {},
    onCommitFiberRoot(_id, rootFiber) {
      const now = new WeakSet();
      let cards = 0;
      const walk = (start) => {
        for (let fiber = start; fiber; fiber = fiber.sibling) {
          now.add(fiber);
          // PerformedWork (1): rendered in this commit. A fiber the last commit's tree already held
          // was not visited this time and keeps its old flags.
          if (!seen.has(fiber) && fiber.flags & 1 && isCard(fiber)) cards += 1;
          if (fiber.child) walk(fiber.child);
        }
      };
      walk(rootFiber.current.child);
      seen = now;
      commits.push(cards);
    },
  };
}

try {
  const page = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.addInitScript(countCardRenders);
  await page.goto(
    `http://127.0.0.1:${port}/tests/story-player/studio-harness/index.html?fixture=large&expand=se-a,se-b,se-c`,
    { timeout: 120_000 },
  );
  await page.waitForFunction(
    (cards) => document.querySelectorAll(".react-flow__node").length >= cards,
    CARDS,
    { timeout: 30_000 },
  );
  await page.waitForTimeout(1_000);
  const opened = await page.evaluate(() =>
    window.cardRenders.reduce((a, b) => a + b, 0),
  );
  results.push({
    name: `the hook sees the cards render on open (${opened} renders, ${CARDS} cards)`,
    ok: opened >= CARDS,
  });
  for (const id of SELECTS) {
    const start = await page.evaluate(() => window.cardRenders.length);
    await page.locator(`.react-flow__node[data-id="${id}"]`).click();
    await page.waitForFunction(
      (card) =>
        document
          .querySelector(`.react-flow__node[data-id="${card}"]`)
          ?.classList.contains("selected"),
      id,
    );
    await page.waitForTimeout(400);
    const drawn = await page.evaluate(
      (from) => window.cardRenders.slice(from).reduce((a, b) => a + b, 0),
      start,
    );
    // The card picked and the card left: each draws once when its `selected` changes.
    results.push({
      name: `select ${id}: ${drawn} card renders (at most 2: the card left and the card picked)`,
      ok: drawn >= 1 && drawn <= 2,
    });
  }
} finally {
  await browser.close();
  await server.close();
  await rm(dist, { recursive: true, force: true });
}

for (const { name, ok } of results)
  console.log(`${ok ? "ok" : "not ok"} - ${name}`);
for (const error of errors) console.log(`page error: ${error}`);
const failed = results.filter((r) => !r.ok).length + errors.length;
console.log(failed ? `FAIL (${failed})` : `PASS (${results.length} checks)`);
process.exit(failed ? 1 : 0);
