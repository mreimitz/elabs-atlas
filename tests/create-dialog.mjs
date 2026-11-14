/**
 * DG-91 D4 — real-browser proof of the Create dialog. It WRITES to workspace/ (a diagram, a
 * component, a template, and a keyboard-created diagram), so run it only against a dev server
 * started inside an isolated checkout, never the shared one:
 *
 *   pnpm exec vite --port 5462 --strictPort
 *   DIAGRAM_URL=http://localhost:5462 EVIDENCE=docs/findings/2026-10-04-dg91-create-dialog \
 *     node tests/create-dialog.mjs
 *
 * Every file it created is removed again at the end (and on failure).
 */
/* global document, localStorage */
import assert from "node:assert/strict";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { runnerImport } from "vite";
import { parseDocument } from "yaml";
import { PACK_INIT_SCRIPT, packFixture, themeValue } from "./pack-values.mjs";
const packSample = packFixture("starters.json");

// The dialect's own kind tables: which kinds are selectable is IMPLEMENTED_KINDS, in the order of
// DIAGRAM_KINDS, so shipping the next kind needs no edit here.
const { DIAGRAM_KINDS, IMPLEMENTED_KINDS } = (
  await runnerImport(
    fileURLToPath(new URL("../src/spec/dialect/types.ts", import.meta.url)),
    {
      root: fileURLToPath(new URL("../", import.meta.url)),
      configFile: false,
      logLevel: "error",
    },
  )
).module;
// The app's own label table (what the cards print), so a swapped or renamed label fails.
const { KIND_LABELS } = (
  await runnerImport(
    fileURLToPath(new URL("../src/chrome/kind-chrome.ts", import.meta.url)),
    {
      root: fileURLToPath(new URL("../", import.meta.url)),
      configFile: false,
      logLevel: "error",
    },
  )
).module;
const expectedSelectable = () =>
  DIAGRAM_KINDS.filter((kind) => IMPLEMENTED_KINDS.includes(kind)).map(
    (kind) => KIND_LABELS[kind],
  );

const base = process.env.DIAGRAM_URL ?? "http://localhost:5462";
const root = fileURLToPath(new URL("../", import.meta.url));
const workspace = `${root}workspace/`;
const evidence = process.env.EVIDENCE
  ? `${root}${process.env.EVIDENCE}/`
  : null;
if (evidence) await mkdir(evidence, { recursive: true });
const stamp = String(process.pid);
const created = [];
const results = [];
const consoleErrors = [];

const names = {
  diagram: `D4 proof diagram ${stamp}`,
  component: `D4 proof component ${stamp}`,
  template: `D4 proof template ${stamp}`,
  keyboard: `D4 proof keyboard ${stamp}`,
  nested: `D4 proof nested ${stamp}`,
  pending: `D4 proof pending ${stamp}`,
  catalog: `D4 proof catalog ${stamp}`,
};
const descriptions = {
  diagram: `Written by the proof, "quoted" and: colon ${stamp}.`,
  component: `A component made by the proof ${stamp}.`,
  template: `A template made by the proof ${stamp}.`,
  keyboard: `Keyboard only ${stamp}.`,
  nested: `Nested component ${stamp}.`,
};
const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-");

const check = async (name, run) => {
  try {
    const detail = await run();
    results.push({ name, pass: true, detail });
    console.log(`PASS ${name}${detail ? ` — ${detail}` : ""}`);
  } catch (error) {
    results.push({ name, pass: false, detail: String(error.message ?? error) });
    console.log(`FAIL ${name}\n${error.stack ?? error}`);
  }
};

const listWorkspace = async () =>
  (await readdir(workspace, { recursive: true }))
    .filter((entry) => !entry.startsWith("_trash"))
    .sort();

const read = (path) => readFile(`${workspace}${path}`, "utf8");
const remove = async (path) => {
  await rm(`${workspace}${path}`, { force: true });
  await rm(`${workspace}${path.replace(/\.yaml$/, ".thumb.png")}`, {
    force: true,
  });
};

const browser = await chromium.launch();
const newContext = async (options = {}) => {
  const theme = options.theme ?? "light";
  const context = await browser.newContext({
    viewport: { width: options.width ?? 1200, height: options.height ?? 900 },
    colorScheme: theme,
    reducedMotion: options.reducedMotion ?? "no-preference",
  });
  await context.addInitScript(PACK_INIT_SCRIPT);
  await context.addInitScript((value) => {
    // The app's own preference key, and brand-ui's older one for completeness.
    localStorage.setItem(
      globalThis.__atlasPack.preferenceKey,
      value === "dark"
        ? globalThis.__atlasPack.dark
        : globalThis.__atlasPack.light,
    );
    localStorage.setItem("brand-ui-theme", value);
  }, theme);
  const page = await context.newPage();
  page.expectedTheme = themeValue(theme);
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(String(error)));
  return { context, page };
};

const openFromToolbar = async (page, item = "Create…") => {
  await page.goto(`${base}/#home`);
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: item }).click();
  const dialog = page.getByRole("dialog", { name: "Create" });
  await dialog.waitFor();
  // A wrong storage key must not pass silently: the provider sets data-theme on <html>.
  assert.equal(
    await page.evaluate(() => document.documentElement.dataset.theme),
    page.expectedTheme,
    "the requested theme is the applied theme",
  );
  // The starters are read from the workspace after the dialog opens; until then Start from waits.
  await expect(dialog.locator("[data-slot=starter-field]")).toBeEnabled();
  return dialog;
};

/** Folder is a tree (owner rule 2026-10-05): open it and choose a folder by its row's name. */
const pickFolder = async (page, dialog, name) => {
  await dialog.getByRole("combobox", { name: "Folder" }).click();
  const tree = page.getByRole("tree", { name: "Folders" });
  await tree.getByRole("treeitem", { name, exact: true }).click();
  await tree.waitFor({ state: "hidden" });
};

/** Start from is one line; its lookup dialog searches the starters and templates. */
const pickStarter = async (page, dialog, name, query = name) => {
  await dialog.locator("[data-slot=starter-field]").click();
  const lookup = page.getByRole("dialog", { name: "Choose a starter" });
  await lookup.getByRole("searchbox").fill(query);
  await lookup.getByRole("treeitem", { name, exact: true }).click();
  await lookup.getByRole("button", { name: "Use this starter" }).click();
  await lookup.waitFor({ state: "hidden" });
  await expect(dialog.locator("[data-slot=starter-field]")).toContainText(name);
};

const folderText = async (dialog) =>
  (await dialog.getByRole("combobox", { name: "Folder" }).innerText())
    .split(/\s*\n\s*/)
    .join(" ");

/** The sidebar tree, open: the tree loads after the page, so wait before deciding to toggle. */
const ensureTree = async (page) => {
  const examples = page.getByRole("button", {
    name: "Actions for examples",
    exact: true,
  });
  try {
    await examples.waitFor({ state: "visible", timeout: 4000 });
  } catch {
    await page
      .getByRole("button", { name: "Toggle Sidebar", exact: true })
      .click();
    await examples.waitFor({ state: "visible" });
  }
};

const shot = async (page, name) => {
  if (evidence) await page.screenshot({ path: `${evidence}${name}.png` });
};

const expectEdit = async (page, path, title) => {
  await page.waitForFunction(
    (p) => decodeURIComponent(location.hash).includes(p),
    path,
  );
  await page.locator(".monaco-editor").first().waitFor({ timeout: 20000 });
  // Edit mode: the editor is shown and the top bar offers "Done" (View mode offers "Edit").
  await page.getByRole("button", { name: /^Done/ }).waitFor({ timeout: 20000 });
  await page.waitForFunction(
    (t) =>
      [...document.querySelectorAll(".monaco-editor .view-line")].some((line) =>
        line.textContent.replaceAll("\u00a0", " ").includes(t),
      ),
    title,
    { timeout: 20000 },
  );
};

try {
  // ── Screenshots first, so no file this proof creates shows up in the evidence ───────
  for (const theme of ["light", "dark"]) {
    const focus = await newContext({ theme });
    await check(
      `screenshot ${theme}: keyboard focus ring on the selected kind`,
      async () => {
        const dialog = await openFromToolbar(focus.page);
        await dialog.getByRole("radio", { name: /^Architecture/ }).focus();
        await focus.page.waitForTimeout(300);
        await shot(focus.page, `dialog-keyboard-focus-1200-${theme}`);
        return "ok";
      },
    );
    await focus.context.close();
    for (const width of [1200, 400]) {
      const shots = await newContext({
        theme,
        width,
        height: width === 400 ? 860 : 900,
      });
      await check(
        `screenshot ${theme} ${width}: no horizontal overflow, no console errors`,
        async () => {
          const dialog = await openFromToolbar(shots.page);
          await dialog.getByLabel("Name").fill("Nova AI platform overview");
          await dialog
            .getByLabel("Description")
            .fill(
              "How the AI foundation, access layer and Analyze, Answer and Act capabilities fit together.",
            );
          await shots.page.waitForTimeout(500);
          await shot(shots.page, `dialog-${width}-${theme}`);
          const overflow = await shots.page.evaluate(() => {
            const dialogEl = document.querySelector(
              "[data-slot=dialog-content]",
            );
            return {
              page:
                document.documentElement.scrollWidth -
                document.documentElement.clientWidth,
              dialog: dialogEl.scrollWidth - dialogEl.clientWidth,
            };
          });
          assert.equal(overflow.page, 0, "page overflow");
          assert.equal(overflow.dialog, 0, "dialog overflow");
          // The preview, scrolled into view, is part of the proof too.
          await dialog
            .locator("[data-slot=preview-yaml]")
            .scrollIntoViewIfNeeded();
          await shot(shots.page, `dialog-preview-${width}-${theme}`);
          return "ok";
        },
      );
      await shots.context.close();
    }
  }

  // ── Mock side by side at 1200, light and dark ────────────────────────────────────────
  for (const theme of ["light", "dark"]) {
    const side = await newContext({ theme, width: 1200, height: 900 });
    const mock = await side.context.newPage();
    await mock.goto(
      `file://${root}docs/findings/2026-10-04-create-dialog-mock.html`,
    );
    await mock.emulateMedia({ colorScheme: theme });
    await mock.waitForTimeout(500);
    await mock.screenshot({
      path: `${evidence ?? root}mock-1200-${theme}.png`,
    });
    await mock.close();
    await side.context.close();
  }

  // The kind cards in DOM order, read from the page: which are selectable comes from each card's
  // own aria-disabled, so the next shipped kind does not break this test again.
  const readKindCards = async (dialog) => {
    const radios = dialog.locator("[data-kind][role=radio]");
    const total = await radios.count();
    const cards = [];
    for (let i = 0; i < total; i += 1) {
      const locator = radios.nth(i);
      cards.push({
        kind: await locator.getAttribute("data-kind"),
        label: await locator.evaluate(
          (n) => n.querySelectorAll(":scope > span")[1]?.textContent ?? "",
        ),
        selectable: (await locator.getAttribute("aria-disabled")) !== "true",
        locator,
      });
    }
    return cards;
  };

  // ── Mouse run: a diagram, a component and a template ─────────────────────────────────
  const { context, page } = await newContext();

  let diagramPath;
  await check(
    "dialog: Architecture selected, the shipped kinds selectable, the others Coming next and cannot be selected",
    async () => {
      const dialog = await openFromToolbar(page);
      const architecture = dialog.getByRole("radio", { name: /^Architecture/ });
      assert.equal(await architecture.getAttribute("aria-checked"), "true");
      // Opened with the mouse and no programmatic focus: the dialog itself puts focus on the
      // selected kind card.
      assert.equal(
        await page.evaluate(
          () => document.activeElement?.getAttribute("data-kind") ?? null,
        ),
        "architecture",
        "focus lands on the Architecture card when the dialog opens",
      );
      // A kind that ships (IMPLEMENTED_KINDS) can take the selection; the rest say Coming next.
      const cards = await readKindCards(dialog);
      assert.deepEqual(
        cards.map((card) => [card.kind, card.label]),
        DIAGRAM_KINDS.map((kind) => [kind, KIND_LABELS[kind]]),
        "one card per kind, in DIAGRAM_KINDS order, labelled from KIND_LABELS",
      );
      const selectable = cards.filter((card) => card.selectable);
      const comingNext = cards.filter((card) => !card.selectable);
      assert.equal(cards.length, DIAGRAM_KINDS.length, "a card per kind");
      assert.deepEqual(
        selectable.map((card) => card.label),
        expectedSelectable(),
        "selectable cards are exactly IMPLEMENTED_KINDS",
      );
      assert.deepEqual(
        comingNext.map((card) => card.kind),
        DIAGRAM_KINDS.filter((kind) => !IMPLEMENTED_KINDS.includes(kind)),
      );
      for (const card of selectable) {
        assert.doesNotMatch(
          (await card.locator.textContent()) ?? "",
          /Coming next/,
          card.label,
        );
      }
      for (const card of comingNext) {
        assert.equal(
          await card.locator.getAttribute("aria-checked"),
          "false",
          card.label,
        );
        assert.match(
          (await card.locator.textContent()) ?? "",
          /Coming next/,
          card.label,
        );
        await card.locator.click({ force: true });
        assert.equal(
          await card.locator.getAttribute("aria-checked"),
          "false",
          `${card.label} stayed unselected after a click`,
        );
      }
      assert.equal(await architecture.getAttribute("aria-checked"), "true");
      // A refused choice is announced, and choosing the shipped kind announces that.
      if (comingNext.length)
        assert.match(
          await dialog.getByRole("status").textContent(),
          new RegExp(
            `^${comingNext.at(-1).label} is coming next and cannot be selected yet`,
          ),
        );
      await architecture.click();
      assert.match(
        await dialog.getByRole("status").textContent(),
        /^Architecture selected\./,
      );
      return `${selectable.length} selectable cards (${selectable.map((card) => card.label).join(", ")}); ${comingNext.length} cards aria-disabled with the Coming next tag; focus on open; live status changes`;
    },
  );

  await check(
    "dialog: Create is disabled while the name is empty, error text appears once touched",
    async () => {
      const dialog = page.getByRole("dialog", { name: "Create" });
      const create = dialog.getByRole("button", { name: "Create and open" });
      assert.equal(await create.isDisabled(), true);
      const name = dialog.getByLabel("Name");
      await name.fill("x");
      await name.fill("");
      await dialog
        .getByText(
          "Give it a name; Atlas uses it as the title and the file name.",
        )
        .waitFor();
      assert.equal(await name.getAttribute("aria-invalid"), "true");
      assert.equal(await create.isDisabled(), true);
      return "disabled + role=alert error + aria-invalid";
    },
  );

  await check("dialog: Escape after typing writes nothing", async () => {
    const dialog = page.getByRole("dialog", { name: "Create" });
    const before = await listWorkspace();
    await dialog.getByLabel("Name").fill(`D4 escape ${stamp}`);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await page.waitForTimeout(500);
    assert.deepEqual(await listWorkspace(), before);
    await openFromToolbar(page);
    return `${before.length} workspace entries before and after`;
  });

  await check(
    "dialog: preview shows exactly the text that is written (diagram 1, no kind)",
    async () => {
      const dialog = page.getByRole("dialog", { name: "Create" });
      await dialog.getByLabel("Name").fill(names.diagram);
      await dialog.getByLabel("Description").fill(descriptions.diagram);
      await pickFolder(page, dialog, "examples");
      const preview = await dialog
        .locator("[data-slot=preview-yaml]")
        .textContent();
      assert.equal(
        preview,
        `diagram: "1"\ntitle: ${JSON.stringify(names.diagram)}\ndescription: ${JSON.stringify(descriptions.diagram)}\n`,
      );
      assert.doesNotMatch(preview, /kind:/);
      assert.equal(
        await dialog.locator("[data-slot=preview-path]").textContent(),
        `examples/${slug(names.diagram).replace(/^-|-$/g, "")}.yaml`,
      );
      await shot(page, "dialog-filled-1200-light");
      return "preview == file text, path examples/…";
    },
  );

  await check(
    "diagram: created in examples/ with title, description, dialect 1; opens in Edit",
    async () => {
      const dialog = page.getByRole("dialog", { name: "Create" });
      await dialog.getByRole("button", { name: "Create and open" }).click();
      diagramPath = `examples/${slug(names.diagram).replace(/^-|-$/g, "")}.yaml`;
      created.push(diagramPath);
      await expectEdit(page, diagramPath, names.diagram);
      const text = await read(diagramPath);
      assert.equal(
        text,
        `diagram: "1"\ntitle: ${JSON.stringify(names.diagram)}\ndescription: ${JSON.stringify(descriptions.diagram)}\n`,
      );
      const doc = parseDocument(text).toJS();
      assert.equal(doc.diagram, "1");
      assert.equal(doc.title, names.diagram);
      assert.equal(doc.description, descriptions.diagram);
      assert.equal(doc.kind, undefined);
      return `${diagramPath}\n${text}`;
    },
  );

  await check(
    "second create with the same name does not overwrite",
    async () => {
      const before = await read(diagramPath);
      const dialog = await openFromToolbar(page);
      await dialog.getByLabel("Name").fill(names.diagram);
      await dialog.getByLabel("Description").fill("a different description");
      await pickFolder(page, dialog, "examples");
      await dialog.getByRole("button", { name: "Create and open" }).click();
      const second = diagramPath.replace(/\.yaml$/, "-2.yaml");
      created.push(second);
      await expectEdit(page, second, names.diagram);
      assert.equal(
        await read(diagramPath),
        before,
        "the first file is untouched",
      );
      assert.match(await read(second), /a different description/);
      return `${second} written; ${diagramPath} unchanged`;
    },
  );

  let componentPath;
  await check(
    "component: New component… starts in Components, which saves a component; written under components/ with a component block",
    async () => {
      const dialog = await openFromToolbar(page, "New component…");
      assert.equal(await folderText(dialog), "Components");
      assert.match(
        await dialog.locator("[data-slot=saves-as]").textContent(),
        /^Saved as a component/,
      );
      await dialog.getByLabel("Name").fill(names.component);
      await dialog.getByLabel("Description").fill(descriptions.component);
      assert.equal(
        await dialog
          .getByRole("button", { name: "Create component and open" })
          .isEnabled(),
        true,
      );
      await page.waitForTimeout(600); // the dialog's fade-in has finished
      await shot(page, "dialog-component-1200-light");
      const componentPreview = await dialog
        .locator("[data-slot=preview-yaml]")
        .textContent();
      await dialog
        .getByRole("button", { name: "Create component and open" })
        .click();
      componentPath = `components/${slug(names.component).replace(/^-|-$/g, "")}.yaml`;
      created.push(componentPath);
      await expectEdit(page, componentPath, names.component);
      const text = await read(componentPath);
      const doc = parseDocument(text).toJS();
      assert.equal(doc.diagram, "1");
      assert.equal(doc.title, names.component);
      assert.equal(doc.description, descriptions.component);
      assert.deepEqual(doc.component, { description: descriptions.component });
      assert.equal(text, componentPreview, "the preview is the written file");
      return `${componentPath}\n${text}`;
    },
  );

  let templatePath;
  await check(
    "template: the Templates folder writes templates/<slug>.yaml from a template found in the lookup, and opens in Edit",
    async () => {
      const dialog = await openFromToolbar(page);
      await pickFolder(page, dialog, "Templates");
      assert.match(
        await dialog.locator("[data-slot=saves-as]").textContent(),
        /^Saved as a template/,
      );
      await dialog.getByLabel("Name").fill(names.template);
      await dialog.getByLabel("Description").fill(descriptions.template);
      await pickStarter(
        page,
        dialog,
        packSample.titles.landscape,
        "customer landscape",
      );
      const preview = await dialog
        .locator("[data-slot=preview-yaml]")
        .textContent();
      assert.match(preview, new RegExp(`^# yaml-language-server`));
      assert.match(preview, /schema\/arch-diagram\.v1\.schema\.json/);
      await dialog.getByRole("button", { name: "Create template" }).click();
      templatePath = `templates/${slug(names.template).replace(/^-|-$/g, "")}.yaml`;
      created.push(templatePath);
      await expectEdit(page, templatePath, names.template);
      const text = await read(templatePath);
      const doc = parseDocument(text).toJS();
      assert.equal(doc.diagram, "1");
      assert.equal(doc.title, names.template);
      assert.equal(doc.description, descriptions.template);
      assert.ok(
        Array.isArray(doc.nodes) || doc.zones,
        "the starter's body is kept",
      );
      const original = parseDocument(
        await read(packSample.files.landscape),
      ).toJS();
      assert.notEqual(doc.title, original.title);
      assert.equal(text, preview, "the preview is the written file");
      return `${templatePath}\n${text.split("\n").slice(0, 14).join("\n")}\n…`;
    },
  );

  await check(
    "starters/ is not in the library: the server has it, the app's tree and the sidebar do not",
    async () => {
      await page.goto(`${base}/#home`);
      await page.waitForTimeout(800);
      const served = await page.evaluate(async () =>
        (await (await fetch("/api/workspace/tree")).json()).files.map(
          (f) => f.path,
        ),
      );
      assert.ok(
        served.includes("starters/architecture/blank.yaml"),
        "the server still serves the starter (so this check can fail)",
      );
      const known = await page.evaluate(async () => {
        const { workspaceStore } =
          await import("/src/workspace/workspace-store.ts");
        const tree = workspaceStore.get().tree;
        return { files: tree.files.map((f) => f.path), folders: tree.folders };
      });
      assert.equal(
        known.files.filter((f) => f.startsWith("starters")).length,
        0,
      );
      assert.equal(
        known.folders.filter((f) => f.startsWith("starters")).length,
        0,
      );
      // The sidebar, with its Diagrams group expanded, has no starters row.
      await ensureTree(page);
      const tree = await page.locator("[data-slot=sidebar]").innerText();
      assert.doesNotMatch(tree, /starters|Untitled diagram/);
      return "server lists starters/; workspace store and sidebar do not";
    },
  );

  await check(
    "tree: 'New diagram here' opens the dialog with the folder preselected",
    async () => {
      await page.goto(`${base}/#home`);
      const row = page.getByRole("button", {
        name: "Actions for examples",
        exact: true,
      });
      await ensureTree(page);
      await row.focus();
      await row.press("Enter");
      await page.getByRole("menuitem", { name: "New diagram here" }).click();
      const dialog = page.getByRole("dialog", { name: "Create" });
      await dialog.waitFor();
      assert.equal(await folderText(dialog), "Diagrams / examples");
      assert.equal(
        await dialog.locator("[data-slot=saves-as]").textContent(),
        "Saved as a diagram.",
      );
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      return "Folder = Diagrams / examples, saved as a diagram";
    },
  );

  await check(
    "pending: Cancel, Escape and the close button do nothing while a create is in flight",
    async () => {
      const dialog = await openFromToolbar(page);
      await dialog.getByLabel("Name").fill(names.pending);
      let release;
      const gate = new Promise((resolve) => (release = resolve));
      await page.route("**/api/workspace/file*", async (route) => {
        try {
          if (route.request().method() === "PUT") await gate;
          await route.continue();
        } catch {
          // the route was removed while it waited: nothing left to continue
        }
      });
      const pendingPath = `${slug(names.pending).replace(/^-|-$/g, "")}.yaml`;
      created.push(pendingPath);
      await dialog.getByRole("button", { name: "Create and open" }).click();
      await expect(
        dialog.getByRole("button", { name: "Cancel" }),
      ).toBeDisabled();
      await page.keyboard.press("Escape");
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
      await page.mouse.click(5, 5); // outside the dialog
      await page.waitForTimeout(300);
      assert.equal(await dialog.isVisible(), true, "still open while writing");
      release();
      await expectEdit(page, pendingPath, names.pending);
      await page.unroute("**/api/workspace/file*");
      assert.equal(await dialog.isVisible(), false);
      return `${pendingPath} written after the dialog stayed open`;
    },
  );

  let nestedPath;
  await check(
    `subfolder: 'New diagram here' on ${packSample.folders.nested} writes into that subfolder`,
    async () => {
      await page.goto(`${base}/#home`);
      await ensureTree(page);
      const row = page.getByRole("button", {
        name: "Actions for SaaS",
        exact: true,
      });
      await row.focus();
      await row.press("Enter");
      await page.getByRole("menuitem", { name: "New diagram here" }).click();
      const dialog = page.getByRole("dialog", { name: "Create" });
      await dialog.waitFor();
      assert.match(
        await dialog.locator("[data-slot=saves-as]").textContent(),
        /^Saved as a component/,
        "a folder under components/ saves a component",
      );
      assert.equal(await folderText(dialog), packSample.folders.nestedLabel);
      await dialog.getByLabel("Name").fill(names.nested);
      await dialog.getByLabel("Description").fill(descriptions.nested);
      nestedPath = `${packSample.folders.nested}/${slug(names.nested).replace(/^-|-$/g, "")}.yaml`;
      assert.equal(
        await dialog.locator("[data-slot=create-path]").textContent(),
        nestedPath,
        "the path hint shows the subfolder",
      );
      const preview = await dialog
        .locator("[data-slot=preview-yaml]")
        .textContent();
      await page.waitForTimeout(600); // the dialog's fade-in has finished
      await shot(page, "dialog-subfolder-1200-light");
      await dialog
        .getByRole("button", { name: "Create component and open" })
        .click();
      created.push(nestedPath);
      await expectEdit(page, nestedPath, names.nested);
      const text = await read(nestedPath);
      assert.equal(text, preview, "the preview is the written file");
      const doc = parseDocument(text).toJS();
      assert.equal(doc.title, names.nested);
      assert.deepEqual(doc.component, { description: descriptions.nested });
      return `${nestedPath}\n${text}`;
    },
  );

  await check(
    "folder tree: every place a file can go, the chosen folder open, and the folder decides what is saved",
    async () => {
      const dialog = await openFromToolbar(page, "New component…");
      await dialog.getByRole("combobox", { name: "Folder" }).click();
      const tree = page.getByRole("tree", { name: "Folders" });
      const rows = await tree
        .getByRole("treeitem")
        .evaluateAll((items) =>
          items.map(
            (item) =>
              `${item.getAttribute("aria-level")}:${item.getAttribute("aria-label")}`,
          ),
        );
      for (const row of [
        "1:Diagrams",
        "2:examples",
        "1:Components",
        `2:${packSample.folders.nestedName}`,
        "1:Templates",
      ])
        assert.ok(rows.includes(row), `${row} in ${rows.join(", ")}`);
      assert.ok(
        rows.every((row) => !/starters|_trash/.test(row)),
        rows.join(", "),
      );
      await tree
        .getByRole("treeitem", { name: "Templates", exact: true })
        .click();
      await expect(
        dialog.getByRole("button", { name: "Create template" }),
      ).toBeVisible();
      await pickFolder(page, dialog, "Diagrams");
      await expect(
        dialog.getByRole("button", { name: "Create and open" }),
      ).toBeVisible();
      assert.match(
        await dialog.locator("[data-slot=preview-path]").textContent(),
        /^untitled\.yaml$/,
        "Diagrams is the workspace root",
      );
      await page.keyboard.press("Escape");
      return rows.join(", ");
    },
  );

  await check(
    `browse: Create… while inside ${packSample.folders.nestedLabel} starts in that folder`,
    async () => {
      await page.goto(
        `${base}/#home&collection=components&folder=${encodeURIComponent(packSample.folders.nested)}&sort=name`,
      );
      await page.getByRole("button", { name: "New", exact: true }).click();
      await page.getByRole("menuitem", { name: "Create…" }).click();
      const dialog = page.getByRole("dialog", { name: "Create" });
      await dialog.waitFor();
      assert.equal(await folderText(dialog), packSample.folders.nestedLabel);
      await expect(
        dialog.getByRole("button", { name: "Create component and open" }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      return `Folder = ${packSample.folders.nestedLabel}, saved as a component`;
    },
  );

  await check(
    "fixed height: the dialog and the lookup keep one height whatever is chosen",
    async () => {
      const dialog = await openFromToolbar(page);
      await page.waitForTimeout(600); // the opening zoom has finished
      const height = async (locator) =>
        Math.round((await locator.boundingBox()).height);
      const heights = { open: await height(dialog) };
      const kindLabels = (await readKindCards(dialog))
        .filter((card) => card.selectable)
        .map((card) => card.label);
      // Every selectable kind in turn, ending on Architecture (the first card).
      for (const kind of [...kindLabels.slice(1), kindLabels[0]]) {
        await dialog
          .getByRole("radio", { name: new RegExp(`^${kind}`) })
          .click();
        heights[kind] = await height(dialog);
      }
      await pickStarter(
        page,
        dialog,
        packSample.titles.pipeline,
        packSample.queries.pipeline,
      );
      heights.template = await height(dialog);
      const name = dialog.getByLabel("Name");
      await name.fill("x");
      await name.fill("");
      heights.error = await height(dialog);
      await dialog.locator("[data-slot=starter-field]").click();
      const lookup = page.getByRole("dialog", { name: "Choose a starter" });
      await page.waitForTimeout(600);
      const lookupHeights = [await height(lookup)];
      for (const query of [packSample.queries.starter, "zzz-nothing", ""]) {
        await lookup.getByRole("searchbox").fill(query);
        lookupHeights.push(await height(lookup));
      }
      assert.equal(
        await lookup
          .getByRole("button", { name: "Use this starter" })
          .isEnabled(),
        true,
      );
      await page.keyboard.press("Escape");
      await lookup.waitFor({ state: "hidden" });
      await page.keyboard.press("Escape");
      assert.equal(
        new Set(Object.values(heights)).size,
        1,
        JSON.stringify(heights),
      );
      assert.equal(new Set(lookupHeights).size, 1, lookupHeights.join(","));
      return `dialog ${JSON.stringify(heights)}; lookup ${lookupHeights.join(",")}`;
    },
  );

  let catalogPath;
  await check(
    "catalog: Create component asks for the kind and links the new component to the entry",
    async () => {
      await page.goto(
        `${base}/#catalog/generic/analytics/ai-agent&collection=catalog&vendor=&sort=name`,
      );
      await page.getByRole("button", { name: "Create component" }).click();
      const dialog = page.getByRole("dialog", { name: "Create" });
      await dialog.waitFor();
      await expect(dialog.locator("[data-slot=starter-field]")).toBeEnabled();
      assert.equal(await dialog.getByLabel("Name").inputValue(), "AI agent");
      assert.equal(await folderText(dialog), "Components");
      assert.match(
        await dialog.locator("[data-slot=catalog-link]").textContent(),
        /^Linked to the catalog entry AI agent/,
      );
      await dialog.getByRole("radio", { name: /^Marketecture/ }).click();
      await dialog.getByLabel("Name").fill(names.catalog);
      const preview = await dialog
        .locator("[data-slot=preview-yaml]")
        .textContent();
      await dialog
        .getByRole("button", { name: "Create component and open" })
        .click();
      catalogPath = `components/${slug(names.catalog).replace(/^-|-$/g, "")}.yaml`;
      created.push(catalogPath);
      await expectEdit(page, catalogPath, names.catalog);
      const text = await read(catalogPath);
      assert.equal(text, preview, "the preview is the written file");
      const doc = parseDocument(text).toJS();
      assert.equal(doc.kind, "marketecture");
      assert.equal(doc.component.catalog, "catalog/generic/analytics/ai-agent");
      assert.ok(doc.component.icon, "the entry's icon is written");
      return `${catalogPath}\n${text.split("\n").slice(0, 9).join("\n")}\n…`;
    },
  );

  await context.close();

  // ── Keyboard-only run ────────────────────────────────────────────────────────────────
  const keyboard = await newContext();
  const kp = keyboard.page;
  await check(
    "keyboard only: open from the toolbar, arrows skip Coming next, Tab through fields, Ctrl+Enter creates",
    async () => {
      await kp.goto(`${base}/#home`);
      const newButton = kp.getByRole("button", { name: "New", exact: true });
      await newButton.focus();
      await kp.keyboard.press("Enter");
      await kp.getByRole("menuitem", { name: "Create…" }).waitFor();
      await kp.keyboard.press("Enter");
      const dialog = kp.getByRole("dialog", { name: "Create" });
      await dialog.waitFor();
      await expect(dialog.locator("[data-slot=starter-field]")).toBeEnabled();
      const architecture = dialog.getByRole("radio", { name: /^Architecture/ });
      await architecture.focus();
      // The footer hint names the platform's own modifier; Name is announced as required.
      const modifier = await kp.evaluate(() =>
        /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
          ? "⌘"
          : "Ctrl",
      );
      assert.match(
        await dialog.locator("[data-slot=dialog-footer] p").textContent(),
        new RegExp(`${modifier}\\s*↵`),
      );
      assert.equal(
        await dialog.getByLabel("Name").getAttribute("aria-required"),
        "true",
      );
      assert.equal(
        await architecture.evaluate((n) => n === document.activeElement),
        true,
      );
      // Arrow keys move through the selectable cards only (read from aria-disabled), skip every
      // Coming next card in both directions, and wrap. Each step names the card that must be
      // selected, focused and announced.
      const kindCards = await readKindCards(dialog);
      const selectable = kindCards.filter((card) => card.selectable);
      assert.deepEqual(
        selectable.map((card) => card.label),
        expectedSelectable(),
        "selectable kinds in card order",
      );
      const forward = ["ArrowRight", "ArrowDown"];
      const count = selectable.length;
      const move = (from, key) =>
        (from + (forward.includes(key) ? 1 : count - 1)) % count;
      const steps = [
        ...selectable.map(() => "ArrowRight"),
        "ArrowLeft",
        "ArrowDown",
        "ArrowUp",
      ];
      // Walk back to the first card so the dialog ends on Architecture for the rest of the run.
      let at = steps.reduce(move, 0);
      while (at !== 0) {
        steps.push("ArrowLeft");
        at = move(at, "ArrowLeft");
      }
      at = 0;
      for (const key of steps) {
        await kp.keyboard.press(key);
        at = move(at, key);
        const want = selectable[at];
        assert.equal(
          await want.locator.getAttribute("aria-checked"),
          "true",
          `${key}: ${want.label} is selected`,
        );
        for (const card of kindCards) {
          if (card !== want) {
            assert.equal(
              await card.locator.getAttribute("aria-checked"),
              "false",
              `${key}: ${card.label} is not selected`,
            );
          }
        }
        assert.equal(
          await want.locator.evaluate((n) => n === document.activeElement),
          true,
          `${key}: focus lands on ${want.label}, never on a Coming next card`,
        );
        await expect(dialog.getByRole("status")).toHaveText(
          new RegExp(`^${want.label} selected\\.`),
        );
      }
      assert.equal(at, 0, "the walk ends on Architecture");
      // Focus is visible: the focused card carries the library's focus ring.
      const ring = await architecture.evaluate((n) => {
        const style = getComputedStyle(n);
        return `${style.outlineStyle}|${style.outlineWidth}|${style.boxShadow}`;
      });
      assert.ok(ring !== "none|0px|none", `visible focus: ${ring}`);
      assert.match(
        await dialog.getByRole("status").textContent(),
        /^Architecture selected\./,
      );
      // Tab: the one tab stop of the kind group, then Name.
      await kp.keyboard.press("Tab");
      assert.equal(
        await kp.evaluate(
          () =>
            document.activeElement?.getAttribute("aria-label") ??
            document.activeElement?.id,
        ),
        await dialog.getByLabel("Name").getAttribute("id"),
        "Tab goes from the kind cards straight to Name",
      );
      await kp.keyboard.type(names.keyboard);
      await kp.keyboard.press("Tab");
      await kp.keyboard.type(descriptions.keyboard);
      await kp.keyboard.press("Tab");
      // Folder: the tree button; Start from: one button that opens the lookup.
      assert.equal(
        await kp.evaluate(() => document.activeElement?.getAttribute("role")),
        "combobox",
      );
      await kp.keyboard.press("Tab");
      assert.equal(
        await kp.evaluate(() =>
          document.activeElement?.getAttribute("data-slot"),
        ),
        "starter-field",
      );
      // Enter opens the lookup with focus in its search; Down moves onto the highlighted
      // starter; Enter on it uses it and closes the lookup, focus back on Start from.
      await kp.keyboard.press("Enter");
      const lookup = kp.getByRole("dialog", { name: "Choose a starter" });
      await lookup.waitFor();
      await expect(lookup.getByRole("searchbox")).toBeFocused();
      await kp.keyboard.type("blank");
      await kp.keyboard.press("ArrowDown");
      assert.equal(
        await kp.evaluate(() => document.activeElement?.getAttribute("role")),
        "treeitem",
      );
      await kp.keyboard.press("Enter");
      await lookup.waitFor({ state: "hidden" });
      await expect(dialog.locator("[data-slot=starter-field]")).toBeFocused();
      await expect(dialog.locator("[data-slot=starter-field]")).toContainText(
        "Blank",
      );
      await kp.keyboard.press("Control+Enter");
      const path = `${slug(names.keyboard).replace(/^-|-$/g, "")}.yaml`;
      created.push(path);
      await expectEdit(kp, path, names.keyboard);
      const doc = parseDocument(await read(path)).toJS();
      assert.equal(doc.title, names.keyboard);
      assert.equal(doc.description, descriptions.keyboard);
      assert.equal(doc.diagram, "1");
      return `${path} created with Ctrl+Enter and opened in Edit`;
    },
  );
  await check(
    "keyboard only: Escape closes without writing and returns focus to New",
    async () => {
      await kp.goto(`${base}/#home`);
      const newButton = kp.getByRole("button", { name: "New", exact: true });
      await newButton.focus();
      await kp.keyboard.press("Enter");
      await kp.keyboard.press("Enter");
      const dialog = kp.getByRole("dialog", { name: "Create" });
      await dialog.waitFor();
      await kp.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      // The New button is icon-only in the top bar: its name is its aria-label, not its text.
      await kp.waitForFunction((name) => {
        const element = document.activeElement;
        return (
          (element?.getAttribute("aria-label") ??
            element?.textContent?.trim()) === name
        );
      }, "New");
      return "focus back on New";
    },
  );
  await keyboard.context.close();

  // ── Reduced motion ───────────────────────────────────────────────────────────────────
  const reduced = await newContext({ reducedMotion: "reduce" });
  await check("reduced motion: card transitions are off", async () => {
    const dialog = await openFromToolbar(reduced.page);
    const duration = await dialog
      .getByRole("radio", { name: /^Architecture/ })
      .evaluate((n) => getComputedStyle(n).transitionDuration);
    // The app's reduced-motion rule clamps durations to about zero (1e-05s), not exactly 0.
    assert.ok(
      duration.split(", ").every((value) => parseFloat(value) <= 0.001),
      duration,
    );
    return `transition-duration ${duration}`;
  });
  await reduced.context.close();
} finally {
  for (const path of created) await remove(path).catch(() => undefined);
  await browser.close();
}

const real = consoleErrors.filter(
  (text) => !/Failed to load resource/.test(text),
);
results.push({
  name: "no console errors",
  pass: real.length === 0,
  detail: real.length ? real.slice(0, 5).join(" | ") : "none",
});
console.log(
  real.length === 0
    ? "PASS no console errors"
    : `FAIL console errors: ${real.join("\n")}`,
);
if (evidence)
  await writeFile(
    `${evidence}results.json`,
    `${JSON.stringify(results, null, 2)}\n`,
  );
const failed = results.filter((r) => !r.pass);
console.log(
  `${results.length - failed.length}/${results.length} checks passed`,
);
process.exit(failed.length === 0 ? 0 : 1);
