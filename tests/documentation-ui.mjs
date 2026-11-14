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
import { pathToFileURL } from "node:url";
import { chromium, expect } from "@playwright/test";
import { parse, stringify } from "yaml";
import { PACK_INIT_SCRIPT, THEMES, packFixture } from "./pack-values.mjs";
const packSample = packFixture("starters.json");
const root = process.cwd();
const sandbox = await mkdtemp(path.join(tmpdir(), "atlas-documentation-ui-"));
const evidence = path.resolve(
  process.env.UI_EVIDENCE ?? ".evidence/documentation-ui",
);
const port = Number(process.env.DOC_UI_PORT ?? 5197);
const base = `http://localhost:${port}`;
const file = packSample.files.gateway;
const original = await readFile(path.join(root, "workspace", file), "utf8");
const initial =
  "## Overview\n\nA **documented architecture** with [local context](#overview).\n\n- One decision\n- Another decision\n\n| Detail | Value |\n| --- | --- |\n| Region | EU |\n\n<script>window.documentationUnsafe = true</script>\n\n![Image description](https://example.invalid/tracker.png)\n";
let activePage;
let server,
  browser,
  log = "";
const errors = [],
  results = [],
  mediaRequests = [];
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
  await writeFile(
    path.join(sandbox, "workspace", file),
    original + stringify({ documentation: initial }),
  );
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
  const replaceMarkdown = async (input, text) => {
    await input.focus();
    await input.page().keyboard.press("ControlOrMeta+A");
    await input.page().keyboard.insertText(text);
  };
  const assertReadOnly = async (locator) => {
    await expect(
      locator.locator('[contenteditable="true"], .monaco-editor'),
    ).toHaveCount(0);
    await expect(
      locator.getByRole("button", {
        name: /Add documentation|Edit documentation|Save documentation/,
      }),
    ).toHaveCount(0);
  };
  const diskDocumentation = async (resource) =>
    parse(await readFile(path.join(sandbox, "workspace", resource), "utf8"))
      .documentation;
  for (const theme of THEMES) {
    const longDocumentation =
      initial +
      Array.from(
        { length: 35 },
        (_, i) =>
          `\n## Decision ${i + 1}\n\nA considered architecture decision with a useful explanation.\n`,
      ).join("");
    await writeFile(
      path.join(sandbox, "workspace", file),
      original + stringify({ documentation: longDocumentation }),
    );
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
      reducedMotion: "reduce",
    });
    await context.addInitScript(PACK_INIT_SCRIPT);
    await context.addInitScript((theme) => {
      localStorage.setItem(globalThis.__atlasPack.preferenceKey, theme);
      localStorage.removeItem("brand-ui-theme-system");
    }, theme);
    const page = await context.newPage();
    activePage = page;
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => {
      if (request.url().includes("example.invalid"))
        mediaRequests.push(request.url());
    });
    await page.goto(`${base}/#d/${file}`);
    const title = page.locator(
      '[data-lens-chrome="technical"] [data-slot="diagram-title"]',
    );
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(title).toHaveAttribute("data-mode", "summary");
    await expect(title).toBeVisible({ timeout: 60000 });
    await expect
      .poll(async () => (await title.boundingBox())?.height ?? 0)
      .toBeGreaterThan(0);
    const summarySize = await title.boundingBox();
    const unchangedSource = await readFile(
      path.join(sandbox, "workspace", file),
      "utf8",
    );
    const minimize = title.getByRole("button", {
      name: "Collapse to title only",
    });
    await minimize.focus();
    await page.keyboard.press("Enter");
    await expect(title).toHaveAttribute("data-mode", "title");
    await expect(
      title.locator('[data-slot="diagram-title-cells"]'),
    ).toHaveCount(0);
    await expect(title.getByRole("heading")).toBeVisible();
    await expect
      .poll(async () => (await title.boundingBox()).height)
      .toBeLessThan(summarySize.height);
    await page.screenshot({ path: `${evidence}/${theme}-title-only.png` });
    await title.getByRole("button", { name: "Show diagram summary" }).click();
    await expect(title).toHaveAttribute("data-mode", "summary");
    await expect(
      title.locator('[data-slot="diagram-title-cells"]'),
    ).toBeVisible();
    await title.getByRole("button", { name: "Collapse to title only" }).click();
    // Going directly from title-only to documentation restores the normal reading width.
    await title
      .getByRole("button", { name: "Expand documentation" })
      .click({ timeout: 60000 });
    await expect
      .poll(async () =>
        Math.abs((await title.boundingBox()).width - summarySize.width),
      )
      .toBeLessThan(2);
    assert.equal(
      await readFile(path.join(sandbox, "workspace", file), "utf8"),
      unchangedSource,
    );
    const reading = title.locator('[data-slot="diagram-title-documentation"]');
    await expect(reading).toContainText("documented architecture");
    await assertReadOnly(reading);
    assert.equal(
      await reading.evaluate((el) => el.scrollHeight > el.clientHeight),
      true,
    );
    const panelGap = () =>
      page.evaluate(() => {
        const panel = document
          .querySelector(
            '[data-lens-chrome="technical"] [data-slot="diagram-title-card"]',
          )
          .getBoundingClientRect();
        const legend = document
          .querySelector(
            '[data-lens-chrome="technical"] [data-slot="diagram-legend"]',
          )
          .getBoundingClientRect();
        return legend.top - panel.bottom;
      });
    await expect
      .poll(async () => {
        const gap = await panelGap();
        return gap >= 0 && gap <= 24;
      })
      .toBe(true);
    assert.equal(await reading.locator("script").count(), 0);
    const hash = new URL(page.url()).hash;
    await reading.getByRole("link", { name: "local context" }).click();
    assert.equal(new URL(page.url()).hash, hash);
    await page.screenshot({ path: `${evidence}/${theme}-expanded.png` });
    const picture = () =>
      page.evaluate(async () => {
        const { pictureOfCanvas } = await import("/src/io/export.ts");
        const output = await pictureOfCanvas();
        return {
          width: output.width,
          height: output.height,
          includesReading: output.svg.includes(
            "A considered architecture decision",
          ),
        };
      });
    const expandedPicture = await picture();
    assert.equal(expandedPicture.includesReading, false);
    await title.getByRole("button", { name: "Collapse documentation" }).click();
    const collapsedPicture = await picture();
    assert.deepEqual(expandedPicture, collapsedPicture);
    // The controls stay inside the title panel at phone width, including a long heading.
    await page.setViewportSize({ width: 390, height: 900 });
    await title.getByRole("button", { name: "Collapse to title only" }).click();
    await expect(title).toHaveAttribute("data-mode", "title");
    const phoneCard = title.locator('[data-slot="diagram-title-card"]');
    // The decorative hairline extends beyond the box; interactive controls must not.
    assert.equal(
      await phoneCard.evaluate((el) => {
        const frame = el.getBoundingClientRect();
        return [...el.querySelectorAll("button")].every((button) => {
          const box = button.getBoundingClientRect();
          return box.left >= frame.left && box.right <= frame.right;
        });
      }),
      true,
    );
    const phoneBox = await phoneCard.boundingBox();
    assert.ok(phoneBox.x >= 0 && phoneBox.x + phoneBox.width <= 390);
    await page.screenshot({
      path: `${evidence}/${theme}-title-only-phone.png`,
    });
    await title.getByRole("button", { name: "Show diagram summary" }).click();
    await expect(
      title.locator('[data-slot="diagram-title-cells"]'),
    ).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const pane = page.locator('[data-slot="diagram-editor-pane"]');
    await pane
      .getByRole("radio", { name: "Documentation", exact: true })
      .click();
    const workspace = pane.locator('[data-slot="documentation-workspace"]');
    const input = workspace.locator(".monaco-editor textarea.inputarea");
    await expect(input).toBeVisible({ timeout: 60000 });
    const untouched = await readFile(
      path.join(sandbox, "workspace", file),
      "utf8",
    );
    await pane.getByRole("radio", { name: "Viewer", exact: true }).click();
    await expect(workspace).toContainText("documented architecture");
    await page.waitForTimeout(1000);
    assert.equal(
      await readFile(path.join(sandbox, "workspace", file), "utf8"),
      untouched,
    );
    await pane.getByRole("radio", { name: "Editor", exact: true }).click();
    await expect(input).toBeVisible();
    await replaceMarkdown(
      input,
      `Saved in ${theme}. A useful architecture decision.`,
    );
    await expect
      .poll(() => diskDocumentation(file), { timeout: 20000 })
      .toBe(`Saved in ${theme}. A useful architecture decision.`);
    // Separate the formatting action from typing in the app's coalesced history.
    await page.waitForTimeout(550);
    // The full published workspace has a visible, functional native formatting toolbar.
    await expect(pane.getByRole("toolbar")).toHaveCount(1);
    await expect(
      workspace.locator('[data-testid="markdown-workspace"]'),
    ).toBeVisible();
    await input.focus();
    await page.keyboard.press("ControlOrMeta+A");
    await workspace.getByRole("button", { name: "Bold", exact: true }).click();
    await expect
      .poll(() => diskDocumentation(file), { timeout: 20000 })
      .toContain(`**Saved in ${theme}.`);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect
      .poll(() => diskDocumentation(file), { timeout: 20000 })
      .toBe(`Saved in ${theme}. A useful architecture decision.`);
    await expect(workspace.locator(".view-lines")).toHaveText(
      `Saved in ${theme}. A useful architecture decision.`,
    );
    await page.getByRole("button", { name: "Redo", exact: true }).click();
    await expect
      .poll(() => diskDocumentation(file), { timeout: 20000 })
      .toBe(`**Saved in ${theme}. A useful architecture decision.**`);
    await expect(workspace.locator(".view-lines")).toHaveText(
      `**Saved in ${theme}. A useful architecture decision.**`,
    );
    await page.screenshot({ path: `${evidence}/${theme}-native-editor.png` });

    await pane.getByRole("radio", { name: "Viewer", exact: true }).click();
    await expect(workspace).toContainText(`Saved in ${theme}.`);
    await expect(workspace.locator("strong")).toContainText(
      `Saved in ${theme}.`,
    );
    await assertReadOnly(workspace);
    await pane.getByRole("radio", { name: "YAML", exact: true }).click();
    await expect(
      pane.getByRole("textbox", { name: "Diagram YAML" }),
    ).toBeVisible();
    await pane
      .getByRole("radio", { name: "Documentation", exact: true })
      .click();
    await expect(input).toBeVisible();
    await input.focus();
    await page.keyboard.press("End");
    await page.keyboard.type(" Last words before switching.");
    await pane.getByRole("radio", { name: "YAML", exact: true }).click();
    await expect
      .poll(() => diskDocumentation(file), { timeout: 20000 })
      .toContain("Last words before switching.");
    const stored = await readFile(
      path.join(sandbox, "workspace", file),
      "utf8",
    );
    assert.deepEqual(
      { ...parse(stored), documentation: undefined },
      { ...parse(original), documentation: undefined },
    );
    assert.ok(stored.startsWith(original));
    await pane
      .getByRole("radio", { name: "Documentation", exact: true })
      .click();
    await pane.getByRole("radio", { name: "Viewer", exact: true }).click();
    await expect(workspace).toContainText("Last words before switching.");
    await workspace.screenshot({
      path: `${evidence}/${theme}-editor-viewer.png`,
    });
    // Save failures preserve the same live draft and retry through the existing autosave.
    await pane.getByRole("radio", { name: "Editor", exact: true }).click();
    await page.route("**/api/workspace/file?**", async (route) => {
      if (route.request().method() === "PUT")
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "Test save failure" }),
        });
      else await route.continue();
    });
    await replaceMarkdown(input, "A retained draft after a failed save.");
    await expect(
      page.getByText("Test save failure", { exact: false }).first(),
    ).toBeVisible({ timeout: 15000 });
    await expect(workspace.locator(".view-lines")).toContainText(
      "retained draft",
    );
    assert.equal(
      await readFile(path.join(sandbox, "workspace", file), "utf8"),
      stored,
    );
    await page.unroute("**/api/workspace/file?**");
    await input.focus();
    await page.keyboard.press("End");
    await page.keyboard.type(" Retried successfully.");
    await expect
      .poll(() => diskDocumentation(file), { timeout: 20000 })
      .toBe("A retained draft after a failed save. Retried successfully.");
    await page.getByRole("button", { name: "Done", exact: true }).click();
    // Card info opens read-only documentation without following its stretched card link.
    await page.goto(`${base}/#home&collection=diagrams`);
    const emptyCard = page.locator(
      `[data-resource-id="workspace:${packSample.files.onprem}"]`,
    );
    await expect(emptyCard).toBeVisible();
    await expect(
      emptyCard.getByRole("button", { name: /Read documentation for/ }),
    ).toHaveCount(0);
    await expect(
      page.locator('[data-slot="browser-result"] .lucide-arrow-up-right'),
    ).toHaveCount(0);
    const card = page.locator(`[data-resource-id="workspace:${file}"]`);
    await card
      .getByRole("button", { name: /Read documentation for/ })
      .click({ timeout: 60000 });
    const dialog = page.locator('[data-slot="documentation-reader-dialog"]');
    await expect(dialog).toContainText("retained draft");
    await assertReadOnly(dialog);
    assert.ok(new URL(page.url()).hash.startsWith("#home"));
    await page.screenshot({ path: `${evidence}/${theme}-card-reader.png` });
    await page.keyboard.press("Escape");
    await expect(
      card.getByRole("button", { name: /Read documentation for/ }),
    ).toBeFocused();
    // Empty resources do not advertise a documentation reader.
    await page.goto(`${base}/#catalog/aws/operations/cloudwatch`);
    const emptyPreview = page.locator('[data-atlas-surface="preview-drawer"]');
    await expect(emptyPreview).toBeVisible();
    await expect(
      emptyPreview.getByRole("button", { name: /Read documentation for/ }),
    ).toHaveCount(0);
    // The real export keeps the diagram's expandable reader and makes zero network requests.
    await page.goto(`${base}/#d/${file}`);
    await page.getByRole("button", { name: "Export", exact: true }).click();
    const download = page.waitForEvent("download", { timeout: 120000 });
    await page
      .getByRole("menuitem", { name: "Interactive HTML", exact: true })
      .click();
    const output = `${evidence}/${theme}.atlas.html`;
    await (await download).saveAs(output);
    const offline = await browser.newContext({
      viewport: { width: 900, height: 900 },
      reducedMotion: "reduce",
    });
    await offline.addInitScript(PACK_INIT_SCRIPT);
    await offline.addInitScript((choice) => {
      localStorage.setItem(globalThis.__atlasPack.preferenceKey, choice);
    }, theme);
    const view = await offline.newPage();
    const network = [];
    view.on("pageerror", (error) => errors.push(error.message));
    view.on("request", (request) => {
      if (/^https?:/.test(request.url())) network.push(request.url());
    });
    await view.goto(pathToFileURL(output).href);
    await expect(view.locator("html")).toHaveAttribute("data-theme", theme);
    await view.getByRole("button", { name: "Collapse to title only" }).click();
    await expect(
      view.locator(
        '[data-slot="diagram-title"]:visible [data-slot="diagram-title-summary"]',
      ),
    ).toHaveCount(0);
    await view.getByRole("button", { name: "Show diagram summary" }).click();
    await expect(
      view.locator(
        '[data-slot="diagram-title"]:visible [data-slot="diagram-title-summary"]',
      ),
    ).toBeVisible();
    await view.getByRole("button", { name: "Expand documentation" }).click();
    await expect(
      view.locator('[data-slot="diagram-title-documentation"]'),
    ).toContainText("Retried successfully.");
    await assertReadOnly(
      view.locator('[data-slot="diagram-title-documentation"]'),
    );
    const offlineTitle = view.locator('[data-slot="diagram-title"]:visible');
    let lastReaderBox = "";
    let readerStable = 0;
    await expect
      .poll(async () => {
        const box = JSON.stringify(await offlineTitle.boundingBox());
        readerStable = box === lastReaderBox ? readerStable + 1 : 0;
        lastReaderBox = box;
        return readerStable;
      })
      .toBeGreaterThanOrEqual(3);
    const readingSpace = await offlineTitle.evaluate((element) => {
      const panel = element.getBoundingClientRect();
      const pane = element.closest(".react-flow").getBoundingClientRect();
      return {
        panel: panel.height,
        pane: pane.height,
        remainingWidth: pane.width - panel.width,
      };
    });
    assert.ok(
      readingSpace.remainingWidth < 352,
      "fixture exercises a long title and narrow remaining canvas",
    );
    assert.ok(
      readingSpace.panel <= readingSpace.pane * 0.45 + 1,
      "wide reader reserves lower canvas even at desktop viewport width",
    );
    assert.deepEqual(network, []);
    await view.screenshot({ path: `${evidence}/${theme}-offline.png` });
    await offline.close();
    // Visual lens uses the same documentation; authoring it cannot rewrite the architecture.
    await page.goto(`${base}/#d/${file}&lens=visual`);
    await page
      .locator('[data-lens-chrome="visual"]')
      .getByRole("button", { name: "Expand documentation" })
      .click();
    await expect(
      page.locator(
        '[data-lens-chrome="visual"] [data-slot="diagram-title-documentation"]',
      ),
    ).toContainText("Retried successfully.");
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await pane
      .getByRole("radio", { name: "Documentation", exact: true })
      .click();
    await expect(input).toBeVisible();
    await replaceMarkdown(input, "Documentation in the visual lens.");
    await expect
      .poll(() => diskDocumentation(file), { timeout: 20000 })
      .toContain("visual lens");
    const visualStored = await readFile(
      path.join(sandbox, "workspace", file),
      "utf8",
    );
    assert.deepEqual(
      { ...parse(visualStored), documentation: undefined },
      { ...parse(original), documentation: undefined },
    );
    // No notification debounce grace: closing and navigation capture the active engine now.
    await input.focus();
    await page.keyboard.press("End");
    await page.keyboard.insertText(` Immediate Done in ${theme}.`);
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await expect
      .poll(() => diskDocumentation(file), { timeout: 20000 })
      .toContain(`Immediate Done in ${theme}.`);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await pane
      .getByRole("radio", { name: "Documentation", exact: true })
      .click();
    await expect(input).toBeVisible();
    await input.focus();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText(` Immediate Home in ${theme}.`);
    await page.getByRole("link", { name: "Home", exact: true }).first().click();
    await expect.poll(() => new URL(page.url()).hash).toMatch(/^#home/);
    await expect
      .poll(() => diskDocumentation(file), { timeout: 20000 })
      .toContain(`Immediate Home in ${theme}.`);
    await context.close();
    results.push({
      theme,
      editorViewer: true,
      sharedYaml: true,
      rapidSwitch: true,
      failedAutosave: true,
      immediateExits: true,
      cardReader: true,
      canvasScrollable: true,
      visualLens: true,
      offline: true,
      network,
    });
  }
  const context = await browser.newContext({
    viewport: { width: 390, height: 900 },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  activePage = page;
  page.on("pageerror", (error) => errors.push(error.message));
  for (const resource of [
    packSample.files.answers,
    packSample.files.landscape,
  ]) {
    const before = await readFile(
      path.join(sandbox, "workspace", resource),
      "utf8",
    );
    await page.goto(`${base}/#d/${resource}`);
    await page
      .getByRole("button", { name: "Edit", exact: true })
      .click({ timeout: 60000 });
    await page.getByRole("tab", { name: "Editor", exact: true }).click();
    const pane = page.locator('[data-slot="diagram-editor-pane"]');
    await pane
      .getByRole("radio", { name: "Documentation", exact: true })
      .click();
    const workspace = pane.locator('[data-slot="documentation-workspace"]');
    const input = workspace.locator(".monaco-editor textarea.inputarea");
    await expect(input).toBeVisible({ timeout: 60000 });
    await replaceMarkdown(input, `Documentation for ${resource}.`);
    await pane.getByRole("radio", { name: "Viewer", exact: true }).click();
    await expect(workspace).toContainText(resource);
    await expect
      .poll(() => diskDocumentation(resource), { timeout: 20000 })
      .toContain(resource);
    const after = await readFile(
      path.join(sandbox, "workspace", resource),
      "utf8",
    );
    assert.deepEqual(
      { ...parse(after), documentation: undefined },
      { ...parse(before), documentation: undefined },
    );
    assert.equal(
      await workspace.evaluate((el) => el.scrollWidth > el.clientWidth),
      false,
    );
    await workspace.screenshot({
      path: `${evidence}/${resource.startsWith("components") ? "component" : "template"}-phone.png`,
    });
    await pane.getByRole("radio", { name: "Editor", exact: true }).click();
    await input.focus();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText(" Immediate phone exit.");
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await expect
      .poll(() => diskDocumentation(resource), { timeout: 20000 })
      .toContain("Immediate phone exit.");
  }
  await context.close();
  results.push({ phoneEditor: true, component: true, template: true });
  assert.deepEqual(mediaRequests, []);
  assert.deepEqual(errors, []);
  await writeFile(
    `${evidence}/results.json`,
    JSON.stringify({ results, errors, mediaRequests }, null, 2),
  );
  console.log(
    JSON.stringify({ passed: results.length, errors, mediaRequests }),
  );
} catch (error) {
  if (activePage && !activePage.isClosed()) {
    await activePage
      .screenshot({ path: `${evidence}/failure.png` })
      .catch(() => undefined);
    await writeFile(
      `${evidence}/failure.txt`,
      await activePage
        .locator("body")
        .ariaSnapshot()
        .catch(() => ""),
    ).catch(() => undefined);
  }
  throw error;
} finally {
  await writeFile(`${evidence}/server.log`, log);
  await browser?.close();
  server?.kill("SIGTERM");
  if (server)
    await new Promise((resolve) => {
      if (server.exitCode !== null) resolve();
      else server.once("exit", resolve);
    });
  await rm(sandbox, { recursive: true, force: true });
}
