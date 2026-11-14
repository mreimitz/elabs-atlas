/** Tree reader proof, isolated application and fixtures; no shared workspace writes. */
/* global localStorage, getComputedStyle */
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
import { pathToFileURL } from "node:url";
import { chromium, expect } from "@playwright/test";
import {
  DARK_THEME,
  LIGHT_THEME,
  THEME_PREFERENCE_KEY,
} from "./pack-values.mjs";
const root = process.cwd();
const sandbox = await mkdtemp(path.join(tmpdir(), "atlas-tree-reading-"));
const evidence = process.env.UI_EVIDENCE ?? "/tmp/atlas-tree-reading";
const port = Number(process.env.REVIEW_PORT ?? 5197);
const base = `http://localhost:${port}`;
const kinds = process.env.REVIEW_KINDS?.split(",") ?? ["lr", "tb", "radial"];
const sources = new Map();
const errors = [],
  writes = [],
  results = [];
let browser,
  server,
  activePage,
  log = "";
const longDescription =
  "This description explains responsibilities, boundaries and dependencies in enough detail to need more than two lines. The complete explanation must remain accessible without widening or lengthening this node relative to its siblings.";
function fixture(kind) {
  return `diagram: "2"
kind: tree
title: Tree reading proof
direction: ${kind === "lr" ? "LR" : "TB"}
variant: ${kind === "radial" ? "radial" : "tidy"}
nodes:
  - id: platform
    title: Platform
    children:
      - id: analytics
        title: Analytics and reporting
        linkLabel: supports
        description: ${longDescription}
        details:
          - { label: Owner, value: Finance }
          - { label: Status, value: Planned }
        children:
          - { id: dashboards, title: Dashboards, description: ${longDescription} }
          - id: reporting
            title: Reporting
            children:
              - { id: schedule, title: Scheduled delivery }
      - id: integration
        title: Integration
        linkLabel: +
        children:
          - { id: ingest, title: Ingest, details: [{ label: Team, value: Data engineering }] }
          - { id: transform, title: Transform }
cross:
  - { from: dashboards, to: ingest, label: Depends on }
story:
  steps:
    - { title: Analytics branch, targets: [analytics] }
    - { title: Integration branch, targets: [integration] }
`;
}
const visibleCards = (page) =>
  page.locator('.react-flow__node:visible [data-slot="tree-node"]');
const branch = (page, id) =>
  page.locator(
    `.react-flow__node[data-id="${id}"] [data-slot="tree-branch-toggle"]`,
  );
/** Issue #17: Collapse all / Expand all are entries of the bar's View options menu. */
const viewOption = async (page, name) => {
  await page
    .locator('[data-slot="diagram-toolbar"]')
    .getByRole("button", { name: "View options", exact: true })
    .click();
  await page.getByRole("menuitem", { name, exact: true }).click();
};
async function stable(page, count) {
  await expect(visibleCards(page)).toHaveCount(count, { timeout: 60000 });
  await page.waitForTimeout(700);
}
async function metrics(page) {
  return page
    .locator('.react-flow__node:visible [data-slot="tree-node"]')
    .evaluateAll((cards) =>
      cards.map((card) => {
        const wrapper = card.closest(".react-flow__node");
        const depth = Number(card.closest("[data-depth]").dataset.depth);
        const box = card.getBoundingClientRect();
        const style = getComputedStyle(card);
        return {
          id: wrapper.dataset.id,
          depth,
          width: parseFloat(style.width),
          height: parseFloat(style.height),
          box: { x: box.x, y: box.y, width: box.width, height: box.height },
        };
      }),
    );
}
function assertLevels(rows) {
  for (const depth of new Set(rows.map((r) => r.depth))) {
    const group = rows.filter((r) => r.depth === depth);
    assert.ok(
      group.every(
        (r) =>
          Math.abs(r.width - group[0].width) < 1 &&
          Math.abs(r.height - group[0].height) < 1,
      ),
      `equal boxes at depth ${depth}`,
    );
  }
  for (let i = 0; i < rows.length; i++)
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i].box,
        b = rows[j].box;
      assert.ok(
        !(
          a.x < b.x + b.width - 1 &&
          a.x + a.width > b.x + 1 &&
          a.y < b.y + b.height - 1 &&
          a.y + a.height > b.y + 1
        ),
        `no overlap ${rows[i].id}/${rows[j].id}`,
      );
    }
}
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
    const source = fixture(kind);
    sources.set(kind, source);
    await writeFile(
      path.join(sandbox, "workspace", "_review", `${kind}.yaml`),
      source,
    );
  }
  const drillFixtures = JSON.parse(
    await readFile(
      path.join(
        root,
        "docs/findings/2026-10-07-tree-reading/drill-results.json",
      ),
      "utf8",
    ),
  ).prerequisites.fixtures;
  for (const [file, text] of Object.entries(drillFixtures)) {
    await mkdir(path.dirname(path.join(sandbox, file)), { recursive: true });
    await writeFile(path.join(sandbox, file), text);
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

  for (const theme of process.env.REVIEW_THEMES?.split(",") ?? [
    LIGHT_THEME,
    DARK_THEME,
  ]) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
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
        ["POST", "PUT", "PATCH", "DELETE"].includes(r.method()) &&
        /api\/workspace/.test(r.url())
      )
        writes.push(r.url());
    });
    for (const kind of kinds) {
      await page.goto(`${base}/#d/_review/${kind}.yaml`);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await stable(page, 8);
      await expect(
        page.locator('[data-slot="tree-branch-controls"]'),
      ).toHaveCount(0);
      await page
        .locator('[data-slot="diagram-toolbar"]')
        .getByRole("button", { name: "View options", exact: true })
        .click();
      await expect(
        page.getByRole("menuitem", {
          name: "Expand all branches",
          exact: true,
        }),
      ).toBeDisabled();
      await expect(
        page.getByRole("menu").getByRole("menuitem").first(),
      ).toHaveAccessibleName("Collapse all branches");
      await page.keyboard.press("Escape");
      await expect(page.locator('[data-slot="tree-link-label"]')).toHaveCount(
        2,
      );
      await expect(
        page
          .locator('[data-slot="tree-link-label"]')
          .filter({ hasText: "supports" }),
      ).toBeVisible();
      await expect(
        page.locator('[data-slot="tree-link-label"]').filter({ hasText: "+" }),
      ).toBeVisible();
      const storyMarkers = page.locator('[data-slot="story-node-marker"]');
      await expect(storyMarkers).toHaveCount(2);
      await expect(storyMarkers).toHaveText(["1", "2"]);
      const before = await metrics(page);
      assertLevels(before);
      await expect(branch(page, "analytics")).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      await branch(page, "analytics").click();
      await stable(page, 5);
      await expect(page.locator(".react-flow__edge:visible")).toHaveCount(4);
      await expect(branch(page, "analytics")).toHaveAttribute(
        "aria-expanded",
        "false",
      );
      const collapsed = await metrics(page);
      assertLevels(collapsed);
      for (const node of collapsed) {
        const old = before.find((r) => r.id === node.id);
        assert.equal(node.width, old.width);
        assert.equal(node.height, old.height);
      }
      await branch(page, "analytics").focus();
      await page.keyboard.press("Space");
      await stable(page, 8);
      await expect(branch(page, "analytics")).toBeFocused();
      await branch(page, "reporting").click();
      await stable(page, 7);
      await branch(page, "analytics").click();
      await stable(page, 5);
      await branch(page, "analytics").click();
      await stable(page, 7);
      await viewOption(page, "Expand all branches");
      await stable(page, 8);
      await viewOption(page, "Collapse all branches");
      await stable(page, 1);
      await expect(storyMarkers).toHaveCount(2);
      const firstMarker = page.getByRole("button", {
        name: "Step 1: Analytics branch",
        exact: true,
      });
      await firstMarker.focus();
      await page.keyboard.press("Enter");
      await stable(page, 8);
      await expect(firstMarker).toBeInViewport();
      await expect(firstMarker).toHaveText("1");
      await page.screenshot({ path: `${evidence}/story-${kind}-${theme}.png` });
      await expect(branch(page, "platform")).toBeDisabled();
      await page
        .getByRole("button", { name: "End story", exact: true })
        .click();
      await stable(page, 1);
      await viewOption(page, "Expand all branches");
      await stable(page, 8);
      const description = page.locator(
        '.react-flow__node[data-id="analytics"] [data-slot="tree-node-description"]',
      );
      await expect(description).toBeVisible();
      const type = await description.evaluate((el) => ({
        font: parseFloat(getComputedStyle(el).fontSize),
        height: el.clientHeight,
        line: parseFloat(getComputedStyle(el).lineHeight),
        title: parseFloat(
          getComputedStyle(
            el
              .closest('[data-slot="tree-node"]')
              .querySelector('[data-slot="tree-node-title"]'),
          ).fontSize,
        ),
      }));
      assert.ok(type.font < type.title);
      assert.ok(type.height <= type.line * 2 + 1);
      await description.hover();
      const readCard = page
        .locator('[data-slot="details-card"]')
        .filter({ hasText: longDescription });
      await expect(readCard).toBeVisible();
      await page.keyboard.press("Escape");
      await page.mouse.move(0, 0);
      await expect(readCard).toHaveCount(0);
      const analytics = page
        .locator(".react-flow__node")
        .filter({ hasText: "Analytics and reporting" })
        .first();
      await analytics.focus();
      await page.keyboard.press("?");
      await expect(readCard).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(readCard).toHaveCount(0);
      await expect(analytics).toBeFocused();
      await page.screenshot({ path: `${evidence}/${kind}-${theme}.png` });
      await page.setViewportSize({ width: 900, height: 900 });
      await stable(page, 8);
      assertLevels(await metrics(page));
      await page
        .getByRole("button", { name: "Diagram options", exact: true })
        .click();
      await page
        .getByRole("menuitem", { name: "Collapse all branches", exact: true })
        .click();
      await stable(page, 1);
      await page
        .getByRole("button", { name: "Diagram options", exact: true })
        .click();
      await page
        .getByRole("menuitem", { name: "Expand all branches", exact: true })
        .click();
      await stable(page, 8);
      await branch(page, "analytics").click();
      await stable(page, 5);
      await page.setViewportSize({ width: 1440, height: 1000 });
      if (kind === "lr") {
        const picture = await page.evaluate(async () => {
          const { pictureOfCanvas, pngBlob } =
            await import("/src/io/export.ts");
          const output = await pictureOfCanvas("Tree reading proof");
          const xml = new DOMParser().parseFromString(
            output.svg,
            "image/svg+xml",
          );
          const png = await pngBlob(output, 1);
          return {
            titles: [
              ...xml.querySelectorAll('[data-slot="tree-node-title"]'),
            ].map((el) => el.textContent),
            controls: xml.querySelectorAll('[data-slot="tree-branch-toggle"]')
              .length,
            labels: [
              ...xml.querySelectorAll('[data-slot="tree-link-label"]'),
            ].map((el) => el.textContent),
            svg: output.svg,
            pngBytes: png.blob.size,
          };
        });
        assert.equal(picture.titles.length, 5);
        assert.ok(!picture.titles.includes("Dashboards"));
        assert.equal(picture.controls, 0);
        assert.ok(picture.labels.includes("supports"));
        assert.ok(picture.pngBytes > 1000);
        await writeFile(`${evidence}/collapsed-${theme}.svg`, picture.svg);
        await page.getByRole("button", { name: "Export", exact: true }).click();
        const download = page.waitForEvent("download", { timeout: 180000 });
        await page
          .getByRole("menuitem", { name: "Interactive HTML", exact: true })
          .click();
        const output = `${evidence}/${theme}.atlas.html`;
        await (await download).saveAs(output);
        const offline = await browser.newContext({
          viewport: { width: 1200, height: 900 },
          reducedMotion: "reduce",
        });
        const view = await offline.newPage();
        const network = [];
        view.on("pageerror", (e) => errors.push(e.message));
        view.on("request", (r) => {
          if (/^https?:/.test(r.url())) network.push(r.url());
        });
        await view.goto(pathToFileURL(output).href);
        await stable(view, 8);
        await expect(
          view.locator('header [data-slot="tree-branch-controls"]'),
        ).toBeVisible();
        await expect(
          view.locator(
            '[data-slot="canvas-navigation"] [data-slot="tree-branch-controls"]',
          ),
        ).toHaveCount(0);
        await view
          .getByRole("button", { name: "Collapse all branches", exact: true })
          .click();
        await stable(view, 1);
        await view
          .getByRole("button", { name: "Expand all branches", exact: true })
          .click();
        await stable(view, 8);
        assertLevels(await metrics(view));
        await branch(view, "analytics").click();
        await stable(view, 5);
        await expect(
          view.locator('[data-slot="story-node-marker"]'),
        ).toHaveCount(2);
        await view
          .getByRole("button", {
            name: "Step 1: Analytics branch",
            exact: true,
          })
          .click();
        await stable(view, 8);
        await expect(
          view.getByRole("button", {
            name: "Step 1: Analytics branch",
            exact: true,
          }),
        ).toBeInViewport();
        await view
          .getByRole("button", { name: "End story", exact: true })
          .click();
        await stable(view, 5);
        await view.screenshot({ path: `${evidence}/offline-${theme}.png` });
        assert.deepEqual(network, []);
        await offline.close();
      }
      results.push({
        kind,
        theme,
        collapsed: 5,
        expanded: 8,
        levelSizing: true,
        keyboard: true,
        description: true,
        story: true,
      });
      console.log(`PASS ${kind} ${theme}`);
    }
    // The same toolbar targets the active drill canvas and restores the parent on Back.
    await page.goto(`${base}/#d/review/tree-host.yaml`);
    await stable(page, 4);
    await branch(page, "local").click();
    await stable(page, 3);
    await page
      .locator(
        '.react-flow__node[data-id="child"]:visible [data-slot="tree-node-title"]',
      )
      .dblclick();
    const drilled = page.locator('[data-slot="drill-canvas"]');
    await expect(
      drilled.locator('[data-slot="tree-node"]:visible'),
    ).toHaveCount(5);
    await page
      .getByRole("button", { name: "Collapse all branches", exact: true })
      .click();
    await expect(
      drilled.locator('[data-slot="tree-node"]:visible'),
    ).toHaveCount(1);
    await page
      .getByRole("button", { name: "Expand all branches", exact: true })
      .click();
    await expect(
      drilled.locator('[data-slot="tree-node"]:visible'),
    ).toHaveCount(5);
    await page.keyboard.press("Escape");
    await expect(drilled).toHaveCount(0);
    await stable(page, 3);
    await viewOption(page, "Expand all branches");
    await stable(page, 4);
    await viewOption(page, "Collapse all branches");
    await stable(page, 1);
    await context.close();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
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
} catch (error) {
  await activePage
    ?.screenshot({ path: `${evidence}/failure.png` })
    .catch(() => {});
  await writeFile(
    path.join(evidence, "failure.json"),
    JSON.stringify({ message: error.message, errors, writes, log }, null, 2),
  );
  throw error;
} finally {
  await browser?.close();
  server?.kill("SIGTERM");
  await rm(sandbox, { recursive: true, force: true });
}
