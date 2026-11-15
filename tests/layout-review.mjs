/** Mutating browser proof runs only in a disposable copy of the application and data. */
/* global document, localStorage */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { THEMES, THEME_PREFERENCE_KEY } from "./pack-values.mjs";
import { testPort } from "../server/local-settings.mjs";

const root = process.cwd();
const sandbox = await mkdtemp(path.join(tmpdir(), "atlas-layout-review-"));
const evidence = path.resolve(
  process.env.UI_EVIDENCE ?? ".evidence/layout-review",
);
const port = Number(process.env.REVIEW_PORT ?? testPort(5198));
const base = `http://localhost:${port}`;

const input = process.env.REVIEW_INPUT_DIR ?? "/tmp/atlas-review-input";
const kinds = [
  "architecture",
  "marketecture",
  "process",
  "sequence",
  "erd",
  "tree",
];
const sources = new Map();
const results = [],
  errors = [],
  writes = [];
let browser,
  server,
  activePage,
  log = "";
await mkdir(evidence, { recursive: true });
try {
  for (const name of [
    "src",
    "server",
    "scripts",
    "schema",
    "public",
    "workspace",
    "catalog",
    "patches",
    "index.html",
    "package.json",
    "vite.config.ts",
    "tsconfig.json",
  ]) {
    await cp(path.join(root, name), path.join(sandbox, name), {
      recursive: true,
    });
  }
  await symlink(
    path.join(root, "node_modules"),
    path.join(sandbox, "node_modules"),
    "dir",
  );
  const configPath = path.join(sandbox, "vite.config.ts");
  await writeFile(
    configPath,
    (await readFile(configPath, "utf8"))
      .replace(
        'cacheDir: "node_modules/.vite-atlas"',
        'cacheDir: ".evidence/node_modules/.vite-atlas"',
      )
      .replace(
        "plugins:",
        `server: { fs: { allow: ${JSON.stringify([sandbox, await realpath(sandbox), root])} } }, plugins:`,
      ),
  );
  await mkdir(path.join(sandbox, "workspace", "_review"), { recursive: true });
  for (const kind of kinds) {
    const source = await readFile(path.join(input, `${kind}.yaml`), "utf8");
    sources.set(kind, source);
    await writeFile(
      path.join(sandbox, "workspace", "_review", `${kind}.yaml`),
      source,
    );
  }
  server = spawn(
    process.execPath,
    [
      path.join(root, "node_modules/vite/bin/vite.js"),
      "--host",
      "localhost",
      "--port",
      String(port),
      "--strictPort",
    ],
    {
      cwd: sandbox,
      env: { ...process.env, NODE_OPTIONS: "--max-old-space-size=4096" },
    },
  );
  server.stdout.on("data", (data) => {
    log += data;
  });
  server.stderr.on("data", (data) => {
    log += data;
  });
  for (let i = 0; i < 150; i++) {
    if (server.exitCode !== null) throw Error(log);
    try {
      if ((await fetch(`${base}/api/session`)).ok) break;
    } catch {
      /* Starting. */
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  browser = await chromium.launch();

  for (const width of [1440, 1024])
    for (const theme of THEMES) {
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        reducedMotion: "reduce",
      });
      await context.addInitScript(
        ([key, value]) => localStorage.setItem(key, value),
        [THEME_PREFERENCE_KEY, theme],
      );
      const page = await context.newPage();
      activePage = page;
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("request", (r) => {
        if (
          ["PUT", "POST", "PATCH", "DELETE"].includes(r.method()) &&
          r.url().includes("/api/workspace")
        )
          writes.push(r.url());
      });
      const chooseLens = async (name) => {
        const button = page
          .locator('[data-slot="lens-control"] button')
          .filter({ hasText: new RegExp(`^${name}$`) });
        if (await button.isVisible()) await button.click();
        else {
          await page.getByRole("button", { name: "Diagram options" }).click();
          await page.getByRole("menuitemradio", { name, exact: true }).click();
        }
      };
      const assertLens = async (name, walking = false) => {
        const button = page
          .locator('[data-kind-lens="sequence"] [role="radio"]')
          .filter({ hasText: name });
        const compact = !(await button.isVisible());
        if (compact)
          await page.getByRole("button", { name: "Diagram options" }).click();
        await expect(
          compact
            ? page.getByRole("menuitemradio", { name, exact: true })
            : button,
        ).toHaveAttribute("aria-checked", "true");
        if (walking && compact)
          await expect(
            page.getByText("Full during walkthrough", { exact: true }),
          ).toBeVisible();
        else if (walking)
          await expect(
            page.locator('[data-kind-lens="sequence"]'),
          ).toHaveAttribute("title", "Full during walkthrough");
        if (compact) await page.keyboard.press("Escape");
      };
      for (const kind of kinds) {
        await page.goto(`${base}/#d/_review/${kind}.yaml`);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        const title = page.locator('[data-slot="diagram-title"]:visible');
        await expect(title).toBeVisible({ timeout: 60000 });
        await expect(
          page.locator(".react-flow__node:visible").first(),
        ).toBeVisible({ timeout: 60000 });
        await page.waitForTimeout(1400);
        const viewButtons = page.locator(
          '[data-slot="lens-control"] button:visible',
        );
        for (const button of await viewButtons.all()) {
          await expect(button.locator("svg")).toBeVisible();
          await expect(button).toHaveAttribute("aria-label", /\S/);
          const bounds = await button.boundingBox();
          assert.ok(bounds.width <= 36, `${kind}: view switch is icon-sized`);
          await button.hover();
          await expect(page.getByRole("tooltip").last()).toBeVisible();
          await page.mouse.move(0, 0);
        }
        if (kind === "erd" && (await viewButtons.count()) > 0) {
          const all = page.locator('[data-erd-detail="columns"]');
          await all.focus();
          await page.keyboard.press("ArrowRight");
          await expect(
            page.locator('[data-erd-detail="keys"]'),
          ).toHaveAttribute("aria-checked", "true");
          await page.keyboard.press("Home");
          await expect(all).toHaveAttribute("aria-checked", "true");
        }
        const stats = await page.evaluate(() => ({
          nodes: document.querySelectorAll(".react-flow__node").length,
          scale: document.querySelector('[data-slot="diagram-title-cells"]')
            ?.textContent,
        }));
        const row = { kind, width, theme, ...stats };
        results.push(row);
        await page.screenshot({
          path: `${evidence}/${kind}-${theme}-${width}.png`,
        });
        await page.getByRole("button", { name: "Read at 100 percent" }).click();
        await expect
          .poll(() =>
            page
              .locator('[data-lens-pane="technical"] .react-flow__viewport')
              .evaluate((el) => el.style.transform),
          )
          .toMatch(/scale\(1\)/);
        await page
          .getByRole("button", { name: /Fit view/ })
          .first()
          .click();
        if (kind === "sequence") await chooseLens("Compact");
        await page
          .getByRole("button", { name: /Walk through \d+ steps?/ })
          .click();
        const bar = page.locator('[data-slot="story-bar"]:visible');
        await expect(bar).toBeVisible();
        if (kind === "sequence") await assertLens("Full", true);
        if (["sequence", "process"].includes(kind))
          await expect(
            bar.locator('[data-slot="story-context"]'),
          ).toBeVisible();
        const steps = await bar
          .locator('[data-slot="story-caption"]')
          .innerText();
        row.story = steps;
        await page
          .getByRole("button", { name: "Next step", exact: true })
          .click();
        await page.waitForTimeout(600);
        await page.screenshot({
          path: `${evidence}/${kind}-story-${theme}-${width}.png`,
        });
        await page
          .getByRole("button", { name: "End story", exact: true })
          .click();
        if (kind === "sequence") await assertLens("Compact");
        if (["architecture", "tree"].includes(kind)) {
          await title
            .getByRole("button", { name: "Expand documentation", exact: true })
            .click();
          await page.waitForTimeout(1100);
          const collisions = async () =>
            page.evaluate(() => {
              const panel = document.querySelector(
                '[data-lens-chrome="technical"] [data-slot="diagram-title"]',
              );
              const a = panel.getBoundingClientRect();
              return [
                ...document.querySelectorAll(
                  '[data-lens-pane="technical"] .react-flow__node',
                ),
              ]
                .filter((el) => {
                  if (
                    el.className.includes("zone") ||
                    el.className.includes("schema")
                  )
                    return false;
                  const b = el.getBoundingClientRect();
                  return (
                    b.width > 0 &&
                    b.height > 0 &&
                    a.left < b.right - 2 &&
                    a.right > b.left + 2 &&
                    a.top < b.bottom - 2 &&
                    a.bottom > b.top + 2
                  );
                })
                .map((el) => el.getAttribute("data-id"));
            });
          row.autoOverlap = await collisions();
          assert.deepEqual(
            row.autoOverlap,
            [],
            `${kind} automatically clears documentation`,
          );
          await page
            .getByRole("button", { name: /Fit view/ })
            .first()
            .click();
          await page.waitForTimeout(700);
          row.fitOverlap = await collisions();
          assert.deepEqual(
            row.fitOverlap,
            [],
            `${kind} fit avoids documentation`,
          );
          await page.screenshot({
            path: `${evidence}/${kind}-documentation-${theme}-${width}.png`,
          });
          await title
            .getByRole("button", {
              name: "Collapse documentation",
              exact: true,
            })
            .click();
        }
        if (kind === "architecture") {
          await chooseLens("Visual");
          await expect(
            page.locator(
              '[data-lens-chrome="visual"] [data-slot="diagram-title"]',
            ),
          ).toBeVisible();
          await page.waitForTimeout(1200);
          row.visual = await page
            .locator('[data-lens-pane="visual"]')
            .innerText();
          await page.screenshot({
            path: `${evidence}/architecture-visual-${theme}-${width}.png`,
          });
        }
        console.log(`PASS ${kind} ${theme} ${width}`);
      }
      await context.close();
    }
  assert.deepEqual(errors, [], "no browser errors");
  assert.deepEqual(writes, [], "no document writes");
  for (const kind of kinds)
    assert.equal(
      await readFile(
        path.join(sandbox, "workspace", "_review", `${kind}.yaml`),
        "utf8",
      ),
      sources.get(kind),
    );
  await writeFile(
    path.join(evidence, "results.json"),
    JSON.stringify({ results, errors, writes }, null, 2),
  );
  console.log(JSON.stringify({ passed: results.length, errors, writes }));
} catch (error) {
  if (activePage && !activePage.isClosed())
    await activePage
      .screenshot({ path: `${evidence}/failure.png` })
      .catch(() => {});
  await writeFile(
    path.join(evidence, "failure.json"),
    JSON.stringify(
      { message: error.message, results, errors, writes, log },
      null,
      2,
    ),
  );
  throw error;
} finally {
  await browser?.close();
  server?.kill("SIGTERM");
  await rm(sandbox, { recursive: true, force: true });
}
