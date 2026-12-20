// DG-329: the Design choice in the Create window and Properties › Design and Theme in a real
// browser, on the harness tests/design-picker/ served by a throwaway Vite server (port 5431 + the local testPortOffset,
// ATLAS_DESIGN_PICKER_PORT; never a dev server's port). No Docker, no Atlas server: the real dialogs on the
// design fixtures; what is created or written is read back from `window.__created`, `__edits`.
//
// - Create: the tenant's default is preselected; each starter and a document write the chosen
//   design's name; several designs and no default: none selected and Create waits, saying why;
//   loading, refused then Try again, none published.
// - Properties (DG-611: the design cards, `design-choice-panel`, replace the old Switch): the status
//   line holds only version, theme and pin mode (the design's name is on the selected card, once);
//   a card changes one line and keeps the comment, drops a pin in the same change, and Undo puts it
//   back; Follow the folder removes the line; naming none shows Follow selected and what draws it;
//   Pin and Follow latest still change one line; an own choice no readable system provides selects
//   no card and says so; with no right to change (read-only, outside Edit, reader) every card is
//   disabled and one line gives the reason; a conflict notice stands above the cards; a refused
//   read says so with Try again; a diagram's choice writes its root line and offers no pin.
// - Keyboard: the whole flow with Tab, arrows and Enter; Tab and an arrow choose a card, then reach
//   Pin; a visible focus ring 3:1 against the page, Escape closes. Reduced motion removes the pictures' transition.
// - Every screen and state, light and dark, 1280 and 390 px: no sideways scroll, text contrast AA,
//   no page or console error.
// - Arrival: held reads draw the ready rows, so the window keeps its height and top when they come;
//   Create's Name, Design and Create button stand still; a design that cannot draw a starter says
//   why on the starter's picture.
// - The third round: the panel's code held, the File menu getting Properties ready, one design as
//   information, an organization's own design, a template named like a design, the version Select.
// - Lines starting "measure -" report a size the owner decides on; they assert nothing.
// - ATLAS_DESIGN_PICKER_SHOTS=<dir> saves them; ATLAS_DESIGN_PICKER_ONLY=<text>[|<text>] runs only
//   the checks whose name contains one of them.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { chromium, expect } from "@playwright/test";
import {
  contractFromManifest,
  parseTemplate,
} from "../../server/managed/story-template.mjs";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { createWindow } from "./helpers/create-window.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort, localSettings } from "../../server/local-settings.mjs";
const DEV_SERVER_PORTS = (({ devPort, previewPort, serverPort }) => [
  devPort,
  previewPort,
  serverPort,
])(localSettings());

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_DESIGN_PICKER_PORT ?? testPort(5431));
if (DEV_SERVER_PORTS.includes(port))
  throw new Error(
    "That port belongs to a dev server (the pack's local settings); choose another.",
  );
const shots = process.env.ATLAS_DESIGN_PICKER_SHOTS ?? null;
if (shots) await mkdir(shots, { recursive: true });
const only = process.env.ATLAS_DESIGN_PICKER_ONLY ?? null;
const storyContract = contractFromManifest(
  parseTemplate(
    readFileSync(
      `${loadOrganizationPack().files["starters.folder"]}/templates/corporate.story-template.yaml`,
      "utf8",
    ),
  ).manifest,
);
// A version list's rows as shown; its unseen sizer (P37) is no row.
const SHOWN_ROWS = ":scope > li:not([data-slot=newest-changes-sizer])";

/** Every visible text's contrast with the ground under it, below AA (4.5:1; 3:1 large). */
async function contrastProblems(page) {
  return page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const rgba = (color) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "#000";
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const over = (top, bottom) => {
      const a = top[3];
      return [0, 1, 2].map((i) => top[i] * a + bottom[i] * (1 - a)).concat(1);
    };
    const ground = (node) => {
      const layers = [];
      for (let n = node; n; n = n.parentElement) {
        const style = getComputedStyle(n);
        if (style.backgroundImage !== "none") return null; // a picture: not judged here
        const c = rgba(style.backgroundColor);
        if (c[3] > 0) layers.push(c);
        if (c[3] >= 1) break;
      }
      let result = [255, 255, 255, 1];
      for (const layer of layers.reverse()) result = over(layer, result);
      return result;
    };
    const lum = ([r, g, b]) => {
      const f = (v) => {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const ratio = (a, b) => {
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    };
    const problems = [];
    const walker = document.createTreeWalker(
      document.querySelector("[role=dialog]") ?? document.body,
      NodeFilter.SHOW_TEXT,
    );
    const seen = new Set();
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      const node = t.parentElement;
      if (!node || seen.has(node) || !t.textContent.trim()) continue;
      seen.add(node);
      // Pictures of slides and pages draw a design's own colours, not the app's.
      if (
        node.closest(
          "[aria-hidden=true],svg,[data-stand-in],[data-slide],[data-page],[data-slot=create-preview-picture]",
        )
      )
        continue;
      const box = node.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      if (box.bottom < 0 || box.top > innerHeight) continue;
      const style = getComputedStyle(node);
      if (style.visibility === "hidden" || Number(style.opacity) < 0.99)
        continue;
      const bg = ground(node);
      if (!bg) continue;
      const fg = over(rgba(style.color), bg);
      const size = parseFloat(style.fontSize);
      const bold = Number(style.fontWeight) >= 700;
      const large = size >= 24 || (bold && size >= 18.66);
      const value = ratio(fg, bg);
      if (value < (large ? 3 : 4.5))
        problems.push(
          `${t.textContent.trim().slice(0, 40)} ${value.toFixed(2)}`,
        );
    }
    return problems;
  });
}

/**
 * The focused control's ring: present, and 3:1 against the page around it. `inset`: the control
 * fills its place to the edge, so its ring is drawn inside.
 */
async function focusRing(page, { inset = false, on = null } = {}) {
  return page.evaluate(
    ([inside, drawnOn]) => {
      const focused = document.activeElement;
      // A field's ring stands on its label, a tile's on its picture.
      const node = !drawnOn
        ? focused
        : (focused.closest(drawnOn) ?? focused.querySelector(drawnOn));
      const style = getComputedStyle(node);
      const outline =
        style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      const rgb = (color) => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
      };
      const lum = ([r, g, b]) => {
        const f = (v) => {
          v /= 255;
          return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      let bgColor = "rgb(255,255,255)";
      for (let n = node.parentElement; n; n = n.parentElement) {
        const c = getComputedStyle(n).backgroundColor;
        if (rgb(c) && !/rgba\(.*, 0\)$/.test(c) && c !== "transparent") {
          bgColor = c;
          break;
        }
      }
      // The indicator's layers: the outline, and each outset box-shadow with a spread (the
      // ring; the soft elevation shadows have none). The ring counts when one layer stands 3:1
      // against the page it is drawn on.
      const COLOR =
        /(rgba?\([^)]*\)|oklch\([^)]*\)|oklab\([^)]*\)|lab\([^)]*\)|color\([^)]*\)|#[0-9a-f]+)/i;
      const layers = [];
      if (outline) layers.push(style.outlineColor);
      for (const layer of style.boxShadow.split(/,(?![^(]*\))/)) {
        const color = layer.match(COLOR)?.[0];
        const lengths = layer.replace(COLOR, "").match(/-?[\d.]+px/g) ?? [];
        if (
          color &&
          /inset/.test(layer) === inside &&
          // Inside, a line along one edge counts too: nothing else is drawn there.
          (inside || parseFloat(lengths[3] ?? "0") > 0)
        )
          layers.push(color);
      }
      const alpha = (color) => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        return ctx.getImageData(0, 0, 1, 1).data[3];
      };
      const ratios = layers
        .filter((color) => alpha(color) === 255)
        .map((color) => {
          const [x, y] = [lum(rgb(color)), lum(rgb(bgColor))].sort(
            (a, b) => b - a,
          );
          return (x + 0.05) / (y + 0.05);
        });
      return {
        layers,
        page: bgColor,
        open: node.getAttribute("data-open"),
        visible: ratios.length > 0,
        contrast: Math.max(0, ...ratios),
      };
    },
    [inset, on],
  );
}

const CREATE_STATES = [
  "filled",
  "nodefault",
  "loading",
  "error",
  "empty",
  "long",
  "single",
];
const PROP_STATES = [
  "filled",
  "pinned",
  "unnamed",
  "none",
  "empty",
  "loading",
  "error",
  "restricted",
  "conflict",
  "readonly",
  "notediting",
  "reader",
  "long",
  "single",
  "fields",
  "fields13",
  "fields-notediting",
  "fields-reader",
];
const SCREENS = [
  ["story-create", [...CREATE_STATES, "thin"]],
  ["document-create", [...CREATE_STATES, "custom"]],
  ["story-props", PROP_STATES],
  ["document-props", PROP_STATES],
  [
    "diagram-props",
    PROP_STATES.filter(
      (s) => !["pinned", "conflict"].includes(s) && !s.startsWith("fields"),
    ),
  ],
];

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
    entries: ["tests/design-picker/index.html"],
    // Found only when a lazy window first opens. Vite then rebuilds its dependencies mid-run and a
    // page loading at that moment gets two Reacts ("Invalid hook call"), failing whichever check
    // it was. Named here, they are built before the first page.
    include: [
      "@elabs-ai/components-editor/markdown",
      "@elabs-ai/components-ui/lib/cn",
      "@floating-ui/react-dom",
      "@milkdown/kit/prose/state",
      "@milkdown/kit/utils",
      "modern-screenshot",
      "monaco-editor",
      "elkjs/lib/elk.bundled.js",
      "@milkdown/kit/preset/commonmark",
      "@milkdown/kit/prose/model",
      "@milkdown/kit/prose/transform",
      "@elabs-ai/components-data",
      "@milkdown/kit/plugin/history",
      "@milkdown/kit/preset/gfm",
      "@milkdown/kit/prose/tables",
      "@milkdown/kit/prose/commands",
      "@milkdown/kit/prose/history",
      "mdast-util-directive",
      "micromark-extension-directive",
      "d3-hierarchy",
      "@prosemirror-adapter/react",
    ],
  },
});
await server.listen();
const browser = await chromium.launch();
const failures = [];
let ran = 0;
let current = null;
let freshTab = null;

async function check(name, run) {
  if (only && !only.split("|").some((part) => name.includes(part))) return;
  ran += 1;
  try {
    await freshTab?.();
    await run();
    console.log(`ok - ${name}`);
  } catch (error) {
    failures.push(name);
    console.error(`not ok - ${name}\n${error.message ?? error}`);
    // What was on the page, to read the failure by.
    if (current) {
      console.error(`errors: ${JSON.stringify(current.errors.slice(-5))}`);
      const text = await current.page
        .locator("body")
        .innerText({ timeout: 2000 })
        .catch(() => "");
      console.error(`page: ${JSON.stringify(text.slice(0, 600))}`);
      if (shots)
        await current.page
          .screenshot({ path: `${shots}/failed-${failures.length}.png` })
          .catch(() => undefined);
    }
  }
}

const url = (view, state, theme = "light") =>
  `http://127.0.0.1:${port}/tests/design-picker/index.html?view=${view}&state=${state}&theme=${theme}`;

/** Pages showing the Create window: its sheet reads a server this harness does not have. */
const answered = new WeakSet();
const API = "**/api/v1/**";
const STORY_CONTRACT = /\/api\/v1\/story-contract(\?|$)/;

async function openPage({
  width = 1280,
  height = 900,
  reducedMotion,
  errors = [],
} = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion,
    deviceScaleFactor: width < 500 ? 2 : 1,
  });
  // A story's design, as the server answers it, for Create and Properties alike.
  await context.route(STORY_CONTRACT, (route) => {
    const asked = new URL(route.request().url()).searchParams;
    const template = asked.get("template");
    return route.fulfill({
      json: {
        template,
        version: asked.get("version") ?? "1",
        publicationId: `design:${template}`,
        documentId: "d1",
        contract: storyContract,
      },
    });
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`page: ${error.message}`));
  page.on("console", (message) => {
    // A WebSocket line is Vite's dev client, its socket cut by the next navigation.
    if (
      message.type() === "error" &&
      !/favicon/.test(message.location().url) &&
      !/^WebSocket connection to /.test(message.text()) &&
      !(answered.has(page) && /\/api\/v1\//.test(message.location().url))
    )
      errors.push(`console: ${message.text()} ${message.location().url}`);
  });
  current = { page, errors };
  return { page, errors, close: () => context.close() };
}

/** The harness on `view`, in `state`: Properties. Any request it cannot answer is an error. */
async function show(page, view, state, theme = "light") {
  if (answered.delete(page)) await page.unroute(API);
  await page.goto(url(view, state, theme));
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  return dialog;
}

/** The harness on `view`, in `state`: the Create window, with the view's type chosen. */
async function showCreate(page, view, state, theme = "light") {
  if (!answered.has(page)) {
    answered.add(page);
    await page.route(API, (route) =>
      STORY_CONTRACT.test(route.request().url())
        ? route.fallback()
        : route.fulfill({ status: 404, json: {} }),
    );
  }
  await page.goto(url(view, state, theme));
  const ui = createWindow(page);
  await ui.opened();
  await ui.type(view.replace("-create", ""));
  return ui;
}

/** Resolves when the Design choice says `words`. */
const designRead = (ui, words) =>
  ui.cellOf("design").getByText(words, { exact: true }).waitFor();
/** The Design choice as a control: there is none while nothing can be chosen. */
const designMenu = (ui) =>
  ui.cellOf("design").and(ui.dialog.locator('button[aria-haspopup="listbox"]'));
/** Create waits and says `reason`; null: it can be pressed. */
async function waitsFor(ui, reason) {
  await expect(ui.submit).toHaveAccessibleDescription(reason ?? "");
  if (reason) await expect(ui.submit).toHaveAttribute("aria-disabled", "true");
  else await expect(ui.submit).not.toHaveAttribute("aria-disabled", "true");
}
/** Names the asset, creates it and answers with the text that was sent. */
async function createAs(page, ui, name) {
  await ui.name(name);
  await ui.create();
  await page.waitForFunction(() => window.__created.length > 0);
  return createdText(page);
}
const createdText = (page) =>
  page.evaluate(() => window.__created.at(-1)?.text ?? null);
const edits = (page) => page.evaluate(() => window.__edits);

/** Whether `after` differs from `before` by exactly one line changed, added or removed. */
function oneLineApart(before, after) {
  const a = before.split("\n");
  const b = after.split("\n");
  if (Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  )
    end += 1;
  return a.length - start - end <= 1 && b.length - start - end <= 1;
}

const STARTERS = ["linear-deck", "walkthrough-with-detours", "demo-story"];

try {
  // One tab for all checks grows about 40 MB a load (this page is thousands of modules, measured
  // 2026-11-09) and its renderer crashed near 2 GB, failing every check after it. So each check
  // takes a fresh tab; `errors` gathers all of them.
  const errors = [];
  let { page, close } = await openPage({ errors });
  freshTab = async () => {
    await close();
    ({ page, close } = await openPage({ errors }));
  };

  await check(
    "Create: the tenant's default story design is preselected",
    async () => {
      const ui = await showCreate(page, "story-create", "filled");
      await designRead(ui, "Corporate");
      await ui.openMenu("design");
      const [first, second] = [
        ui.optionOf("design", "Corporate"),
        ui.optionOf("design", "Summit 2026"),
      ];
      assert.equal(await first.getAttribute("aria-selected"), "true");
      assert.equal(await second.getAttribute("aria-selected"), "false");
      assert.equal(
        await first.locator("[data-option-mark]").innerText(),
        "Default",
      );
      assert.equal(await second.locator("[data-option-mark]").count(), 0);
    },
  );

  for (const starter of STARTERS) {
    await check(
      `Create: ${starter} writes the chosen story design's name`,
      async () => {
        const ui = await showCreate(page, "story-create", "filled");
        await designRead(ui, "Corporate");
        await ui.tile(`story:${starter}`);
        await ui.cell("design", "Summit 2026");
        const text = await createAs(page, ui, "Quarterly pitch");
        assert.match(text, /^template: summit$/m, text.slice(0, 300));
        assert.equal(text.match(/^template:/gm)?.length, 1);
      },
    );
    await check(
      `Create: ${starter} keeps the default when none is picked`,
      async () => {
        const ui = await showCreate(page, "story-create", "filled");
        await designRead(ui, "Corporate");
        await ui.tile(`story:${starter}`);
        assert.match(
          await createAs(page, ui, "Quarterly pitch"),
          /^template: corporate$/m,
        );
      },
    );
  }

  await check(
    "Create: a document writes the chosen design's name",
    async () => {
      const ui = await showCreate(page, "document-create", "filled");
      await designRead(ui, "Plain");
      await ui.cell("design", "Whitepaper");
      assert.match(
        await createAs(page, ui, "Quarterly report"),
        /^design: whitepaper$/m,
      );
    },
  );

  for (const [view, first, second] of [
    ["story-create", "Corporate", "Summit 2026"],
    ["document-create", "Plain", "Whitepaper"],
  ]) {
    await check(
      `Create, ${view}: no default leaves none selected and Create waiting`,
      async () => {
        const ui = await showCreate(page, view, "nodefault");
        await designRead(ui, "Choose a design");
        await ui.name("Quarterly");
        await waitsFor(ui, "Choose a design first");
        await ui.openMenu("design");
        assert.equal(
          await ui
            .menuOf("design")
            .locator('[role=option][aria-selected="true"]')
            .count(),
          0,
        );
        await ui.closeMenu("design");
        await ui.cell("design", second);
        await waitsFor(ui, null);
      },
    );
    await check(`Create, ${view}: loading`, async () => {
      const ui = await showCreate(page, view, "loading");
      await designRead(ui, "Loading…");
      assert.equal(await designMenu(ui).count(), 0);
    });
    await check(`Create, ${view}: refused, then Try again`, async () => {
      const ui = await showCreate(page, view, "error");
      await designRead(ui, "Did not load");
      await page.evaluate(() => {
        window.__designsOk = true;
      });
      await ui
        .cellOf("design")
        .getByRole("button", { name: "Try again" })
        .click();
      await designRead(ui, first);
    });
    await check(`Create, ${view}: Escape cancels`, async () => {
      const ui = await showCreate(page, view, "filled");
      await designRead(ui, first);
      await page.keyboard.press("Escape");
      await ui.dialog.waitFor({ state: "hidden" });
      assert.deepEqual(await page.evaluate(() => window.__created), []);
    });
  }

  await check(
    "Create: the whole flow by keyboard, with a visible ring",
    async () => {
      const ui = await showCreate(page, "story-create", "filled");
      await designRead(ui, "Corporate");
      await ui.name("Keyboard");
      const tabTo = async (selector) => {
        for (let i = 0; i < 25; i += 1) {
          await page.keyboard.press("Tab");
          if (
            await page.evaluate(
              (wanted) => document.activeElement?.matches(wanted),
              selector,
            )
          )
            return;
        }
        assert.fail(`Tab reaches ${selector}`);
      };
      const ringed = async (selector, options) => {
        await tabTo(selector);
        const ring = await focusRing(page, options);
        assert.ok(
          ring.contrast >= 3,
          `${selector} ring ${ring.contrast} ${JSON.stringify(ring)}`,
        );
      };
      const inField = { inset: true, on: "label" };
      await ringed("[data-type]", { inset: true });
      await ringed("input[type=search]", inField);
      await ringed("[data-tile]", { on: "span" });
      await ringed("[data-slot=create-name]", inField);
      await ringed('[data-cell="slides"]', { inset: true });
      await ringed('[data-cell="design"]', { inset: true });
      await page.keyboard.press("Enter");
      await ui.menuOf("design").waitFor();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await ui.menuOf("design").waitFor({ state: "detached" });
      await designRead(ui, "Summit 2026");
      await tabTo('[data-slot="dialog-shell-primary"]');
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => window.__created.length > 0);
      assert.match(await createdText(page), /^template: summit$/m);
    },
  );

  // DG-611: Properties › Design is the choice panel (radio cards); the old Switch is gone. The
  // old blocks below it keep the status line, the thumbnail, Pin and the version controls.
  const panelOf = (dialog) => dialog.locator("[data-slot=design-choice-panel]");
  const choiceRadio = (dialog, name) =>
    panelOf(dialog).getByRole("radio", { name, exact: true });
  /** The Pin and Follow latest radios of the old block: every radio outside the choice panel. */
  const pinRadios = (dialog) =>
    dialog.locator("[role=radio]:not([data-slot=design-choice-panel] *)");

  await check("Properties, story: one line and no theme pin", async () => {
    const dialog = await show(page, "story-props", "filled");
    const line = dialog.locator("[data-design-line]").first();
    await line.waitFor();
    // The cards name the design once: the line holds only version, theme and pin mode.
    const said = (await line.innerText()).replace(/\s+/g, " ").trim();
    assert.equal(said, "Version 1.4 · Theme Corporate 1.2 · following latest");
    assert.doesNotMatch(said, /Design|Corporate(?! 1\.2)/);
    assert.equal(await pinRadios(dialog).count(), 2);
    assert.equal(
      await dialog.getByRole("radio", { name: "Follow latest" }).count(),
      1,
    );
    assert.equal(
      await dialog.getByRole("radio", { name: "Pin 1.4" }).count(),
      1,
    );
    assert.equal(
      await dialog.getByRole("radio", { name: /Pin 1\.2/ }).count(),
      0,
    );
    // The panel shows the own choice: Corporate is the one selected card.
    await expect(choiceRadio(dialog, "Corporate")).toBeChecked();
    await expect(choiceRadio(dialog, "Follow the folder")).not.toBeChecked();
  });

  await check("Properties, document: one line and no theme pin", async () => {
    const dialog = await show(page, "document-props", "filled");
    const line = dialog.locator("[data-design-line]").first();
    await line.waitFor();
    const said = (await line.innerText()).replace(/\s+/g, " ").trim();
    assert.equal(said, "Version 1.1 · Theme Corporate 1.2 · following latest");
    assert.doesNotMatch(said, /Plain|Design/);
    assert.equal(
      await dialog.getByRole("radio", { name: /Pin 1\.2/ }).count(),
      0,
    );
    await expect(choiceRadio(dialog, "Corporate")).toBeChecked();
  });

  for (const [view, key, from, to] of [
    ["story-props", "template", "corporate", "summit"],
    ["document-props", "design", "plain", "whitepaper"],
  ]) {
    await check(
      `Properties, ${view}: a choice changes one line, keeps the comment, and Undo puts it back`,
      async () => {
        const dialog = await show(page, view, "filled");
        const before = await page.getByTestId("source").textContent();
        await choiceRadio(dialog, "Summit 2026").click();
        await page.waitForFunction(() => window.__edits.length > 0);
        const [after, ...more] = await edits(page);
        assert.deepEqual(more, []);
        assert.ok(oneLineApart(before, after), after);
        assert.match(
          after,
          new RegExp(`^${key}: ${to} # the house look$`, "m"),
        );
        assert.equal(after.includes(`${key}: ${from}`), false);
        await expect(choiceRadio(dialog, "Summit 2026")).toBeChecked();
        await page.getByText("Now uses Summit 2026").waitFor();
        await page.getByRole("button", { name: "Undo", exact: true }).click();
        await page.waitForFunction(() => window.__edits.length === 2);
        // Undo is on the toast, outside the window: the window stays open (a close would have
        // started by now; while it animates the window is still visible, so read its state).
        await page.waitForTimeout(400);
        await expect(dialog).toHaveAttribute("data-state", "open");
        const restored = (await edits(page))[1];
        assert.ok(oneLineApart(after, restored), restored);
        assert.match(
          restored,
          new RegExp(`^${key}: ${from} # the house look$`, "m"),
        );
      },
    );
    await check(
      `Properties, ${view}: Follow the folder removes the line, one change`,
      async () => {
        const dialog = await show(page, view, "filled");
        const before = await page.getByTestId("source").textContent();
        await choiceRadio(dialog, "Follow the folder").click();
        await page.waitForFunction(() => window.__edits.length > 0);
        const [after, ...more] = await edits(page);
        assert.deepEqual(more, []);
        assert.ok(oneLineApart(before, after), after);
        assert.equal(new RegExp(`^${key}:`, "m").test(after), false, after);
        await expect(choiceRadio(dialog, "Follow the folder")).toBeChecked();
      },
    );
    await check(
      `Properties, ${view}: a choice drops the pin, in the same change`,
      async () => {
        const dialog = await show(page, view, "pinned");
        const before = await page.getByTestId("source").textContent();
        assert.match(before, new RegExp(`^${key}-version: `, "m"));
        await choiceRadio(dialog, "Summit 2026").click();
        await page.waitForFunction(() => window.__edits.length > 0);
        const [after, ...more] = await edits(page);
        assert.deepEqual(more, []);
        assert.match(after, new RegExp(`^${key}: ${to}`, "m"));
        assert.equal(
          new RegExp(`^${key}-version:`, "m").test(after),
          false,
          after,
        );
      },
    );
    await check(
      `Properties, ${view}: Pin and Follow each change one line`,
      async () => {
        const dialog = await show(page, view, "filled");
        const before = await page.getByTestId("source").textContent();
        await dialog.getByRole("radio", { name: /^Pin / }).click();
        await page.waitForFunction(() => window.__edits.length === 1);
        const [pinned] = await edits(page);
        assert.ok(oneLineApart(before, pinned), pinned);
        assert.match(pinned, new RegExp(`^${key}-version: \\d`, "m"));
        await dialog.getByRole("radio", { name: "Follow latest" }).click();
        await page.waitForFunction(() => window.__edits.length === 2);
        assert.equal((await edits(page))[1], before);
      },
    );
    await check(
      `Properties, ${view}: naming none follows the folder and says what draws it`,
      async () => {
        const dialog = await show(page, view, "unnamed");
        await expect(choiceRadio(dialog, "Follow the folder")).toBeChecked();
        await panelOf(dialog)
          .getByText(
            "No folder design system; the workspace default draws it",
            { exact: true },
          )
          .waitFor();
        // The panel says it once: the old block's default note is not drawn beside it.
        assert.equal(
          await dialog.locator("[data-slot=design-default-note]").count(),
          0,
        );
        // With a folder design system, Follow names it and where it lives.
        const folder = await show(page, view, "unnamed&folder=corporate");
        await panelOf(folder)
          .getByText("Brand · Corporate", { exact: true })
          .waitFor();
      },
    );
    await check(`Properties, ${view}: each state says what it is`, async () => {
      for (const [state, slot] of [
        ["restricted", "design-restricted"],
        ["conflict", "design-conflict"],
      ]) {
        const shown = await show(page, view, state);
        await shown.locator(`[data-slot=${slot}]`).first().waitFor();
      }
      // A choice no readable design system provides: no card is selected, and the panel says so.
      const restricted = await show(page, view, "restricted");
      await restricted.locator("[data-slot=design-choice-unknown]").waitFor();
      assert.equal(
        await panelOf(restricted).getByRole("radio", { checked: true }).count(),
        0,
      );
      // Nothing readable: Follow is selected and the list says none matches.
      const none = await show(page, view, "none");
      await expect(choiceRadio(none, "Follow the folder")).toBeChecked();
      await panelOf(none)
        .getByText("No design system matches", { exact: true })
        .waitFor();
      // Designs are readable, only none is the default: nobody is sent to ask for one. Wait for
      // the block to settle first; while it loads it shows neither.
      await none.locator('[data-design-state="none"]').waitFor();
      assert.equal(
        await none.locator("[data-slot=design-none-ask]").count(),
        0,
        `${view}: no "ask" line beside readable designs`,
      );
      assert.doesNotMatch(await none.innerText(), /Ask someone/);
      // Reading: the cards wait, disabled, and the old block says it is loading.
      const loading = await show(page, view, "loading");
      await loading.locator('[data-design-state="loading"]').first().waitFor();
      await expect(choiceRadio(loading, "Follow the folder")).toBeDisabled();
    });
    await check(
      `Properties, ${view}: read-only offers no control that writes`,
      async () => {
        for (const state of ["readonly", "notediting"]) {
          const dialog = await show(page, view, state);
          await dialog.locator("[data-design-line]").first().waitFor();
          const cards = panelOf(dialog).getByRole("radio");
          await expect(choiceRadio(dialog, "Follow the folder")).toBeDisabled();
          const total = await cards.count();
          assert.ok(total >= 3, `${state}: the cards are drawn`);
          for (let i = 0; i < total; i += 1)
            await expect(cards.nth(i)).toBeDisabled();
          await panelOf(dialog)
            .getByText("You can read this choice but not change it.", {
              exact: true,
            })
            .waitFor();
          // No Pin or Follow latest either.
          assert.equal(await pinRadios(dialog).count(), 0, state);
          await choiceRadio(dialog, "Summit 2026").click({ force: true });
          assert.deepEqual(await edits(page), [], state);
        }
      },
    );
    await check(
      `Properties, ${view}: with no right to change, the cards are read-only and one line says why`,
      async () => {
        const reason = "You can read this choice but not change it.";
        for (const state of ["readonly", "notediting", "reader"]) {
          const dialog = await show(page, view, state);
          await expect(choiceRadio(dialog, "Follow the folder")).toBeDisabled();
          // Once: in the panel, and not again as the old block's note.
          assert.equal(await dialog.getByText(reason).count(), 1, state);
          await panelOf(dialog).getByText(reason, { exact: true }).waitFor();
          assert.equal(
            await dialog.locator("[data-slot=design-read-only]").count(),
            0,
            state,
          );
        }
      },
    );
    await check(
      `Properties, ${view}: the conflict notice stands above the cards, once`,
      async () => {
        const dialog = await show(page, view, "conflict");
        const notice = dialog.locator("[data-slot=design-conflict]");
        await notice.waitFor();
        await choiceRadio(dialog, "Follow the folder").waitFor();
        assert.equal(await notice.count(), 1);
        const [above, cards] = [
          await notice.boundingBox(),
          await panelOf(dialog).boundingBox(),
        ];
        assert.ok(
          above.y + above.height <= cards.y + 1,
          `notice ${above.y + above.height} below cards ${cards.y}`,
        );
        // The line keeps the missing version and does not name the design.
        const said = (
          await dialog.locator("[data-design-line]").first().innerText()
        )
          .replace(/\s+/g, " ")
          .trim();
        assert.match(said, /version 9\.9\.9 not found$/);
        assert.doesNotMatch(said, /Design|Plain/);
        assert.equal(said, "Theme Corporate 1.2 · version 9.9.9 not found");
        // The cards still choose: a choice settles it.
        await expect(choiceRadio(dialog, "Summit 2026")).toBeEnabled();
      },
    );
    await check(`Properties, ${view}: refused, then Try again`, async () => {
      const dialog = await show(page, view, "error");
      // The panel's own read: it says so and offers Try again.
      const failed = dialog.locator("[data-slot=design-choice-failed]");
      await failed.waitFor();
      const retry = dialog
        .getByRole("button", { name: /Try again/ })
        .and(
          dialog.locator("button:not([data-slot=design-choice-failed] button)"),
        );
      await retry.first().waitFor();
      await page.evaluate(() => {
        window.__designsOk = true;
      });
      await failed.getByRole("button", { name: "Try again" }).click();
      await choiceRadio(dialog, "Follow the folder").waitFor();
      await retry.first().click();
      await dialog.locator("[data-design-line]").first().waitFor();
    });
    await check(
      `Properties, ${view}: keyboard, arrows choose, a visible ring, Escape closes`,
      async () => {
        const dialog = await show(page, view, "filled");
        await expect(choiceRadio(dialog, "Corporate")).toBeChecked();
        let reached = false;
        for (let i = 0; i < 25 && !reached; i += 1) {
          await page.keyboard.press("Tab");
          reached = await page.evaluate(
            () =>
              document.activeElement?.getAttribute("role") === "radio" &&
              !!document.activeElement.closest(
                "[data-slot=design-choice-panel]",
              ),
          );
        }
        assert.ok(reached, "Tab reaches the choice cards");
        const ring = await focusRing(page);
        assert.ok(
          ring.contrast >= 3,
          `ring ${ring.contrast} ${JSON.stringify(ring)}`,
        );
        // Arrow Up moves to Follow the folder and chooses it: one change, the line removed.
        await page.keyboard.press("ArrowUp", { delay: 60 });
        await page.waitForFunction(() => window.__edits.length === 1);
        assert.equal(
          new RegExp(`^${key}:`, "m").test((await edits(page))[0]),
          false,
        );
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
      },
    );
    await check(
      `Properties, ${view}: keyboard reaches Pin after the cards, a ring, an arrow pins`,
      async () => {
        const dialog = await show(page, view, "filled");
        await dialog.getByRole("radio", { name: "Follow latest" }).waitFor();
        let reached = false;
        for (let i = 0; i < 40 && !reached; i += 1) {
          await page.keyboard.press("Tab");
          reached = await page.evaluate(
            () =>
              document.activeElement?.getAttribute("role") === "radio" &&
              !document.activeElement.closest(
                "[data-slot=design-choice-panel]",
              ),
          );
        }
        assert.ok(reached, "Tab reaches Follow or Pin");
        const ring = await focusRing(page);
        assert.ok(
          ring.contrast >= 3,
          `ring ${ring.contrast} ${JSON.stringify(ring)}`,
        );
        await page.keyboard.press("ArrowRight", { delay: 60 });
        await page.waitForFunction(() => window.__edits.length === 1);
        assert.match(
          (await edits(page))[0],
          new RegExp(`^${key}-version: `, "m"),
        );
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
      },
    );
  }

  await check(
    "Properties, diagram: Theme writes its root line, and no pin",
    async () => {
      const dialog = await show(page, "diagram-props", "filled");
      const before = await page.getByTestId("source").textContent();
      await expect(choiceRadio(dialog, "Corporate")).toBeChecked();
      await choiceRadio(dialog, "Summit 2026").click();
      await page.waitForFunction(() => window.__edits.length > 0);
      const [after, ...more] = await edits(page);
      assert.deepEqual(more, []);
      assert.ok(oneLineApart(before, after), after);
      assert.match(after, /^theme: event # house$/m);
      assert.equal(await dialog.getByRole("radio", { name: /Pin/ }).count(), 0);
      // The old picker is not drawn.
      assert.equal(await dialog.locator("[data-slot=theme-choice]").count(), 0);
    },
  );

  await check(
    "Properties, diagram: naming none, then choosing adds one line",
    async () => {
      const dialog = await show(page, "diagram-props", "unnamed");
      await dialog.locator("[data-slot=design-default-note]").waitFor();
      await expect(choiceRadio(dialog, "Follow the folder")).toBeChecked();
      const before = await page.getByTestId("source").textContent();
      await choiceRadio(dialog, "Summit 2026").click();
      await page.waitForFunction(() => window.__edits.length > 0);
      const [after] = await edits(page);
      assert.ok(oneLineApart(before, after), after);
      assert.match(after, /^theme: event$/m);
    },
  );

  await check(
    "Properties, diagram: read-only shows the theme with no control",
    async () => {
      for (const state of ["readonly", "notediting"]) {
        const dialog = await show(page, "diagram-props", state);
        await dialog.locator("[data-design-line]").first().waitFor();
        await expect(choiceRadio(dialog, "Follow the folder")).toBeDisabled();
        await expect(choiceRadio(dialog, "Corporate")).toBeDisabled();
        assert.equal(
          await dialog.locator("[data-slot=theme-choice]").count(),
          0,
          state,
        );
        assert.deepEqual(await edits(page), [], state);
      }
    },
  );

  await check(
    "Motion: the pictures use the fast token, and reduced motion removes it",
    async () => {
      const pictureOf = (ui) =>
        ui.tileOf("story:linear-deck").locator(":scope > span").first();
      const ui = await showCreate(page, "story-create", "filled");
      await pictureOf(ui).waitFor();
      const moving = await pictureOf(ui).evaluate((node) => {
        const style = getComputedStyle(node);
        const probe = document.createElement("div");
        probe.style.transitionDuration = "var(--t-fast)";
        document.body.append(probe);
        const fast = getComputedStyle(probe).transitionDuration;
        probe.remove();
        return { duration: style.transitionDuration, fast };
      });
      assert.equal(moving.duration, moving.fast);
      assert.notEqual(moving.duration, "0s");
      const reduced = await openPage({ reducedMotion: "reduce" });
      const still = await showCreate(reduced.page, "story-create", "filled");
      await pictureOf(still).waitFor();
      const property = await pictureOf(still).evaluate(
        (node) => getComputedStyle(node).transitionProperty,
      );
      assert.equal(property, "none");
      await reduced.close();
    },
  );

  await check(
    "Reader wording: one who may not write a story is told only its editors can",
    async () => {
      for (const state of ["reader", "readonly", "fields-reader"]) {
        const dialog = await show(page, "story-props", state);
        await dialog
          .getByText("Only the story’s editors can change its design.")
          .waitFor();
        assert.equal(
          await dialog.getByText("Switch to Edit").count(),
          0,
          state,
        );
      }
    },
  );

  await check(
    "Reader wording: one who may write a story, outside Edit, is told to switch",
    async () => {
      const dialog = await show(page, "story-props", "notediting");
      await dialog.getByText("Switch to Edit to change the design.").waitFor();
      assert.equal(await dialog.getByText("editors can").count(), 0);
    },
  );

  await check(
    "Reader wording: the window's subtitle says story on a story, document on a document",
    async () => {
      for (const [state, story, document] of [
        [
          "fields",
          "See this story's design, and fill in the fields it leaves open.",
          "See this document's design, and fill in the fields it leaves open.",
        ],
        [
          "fields-notediting",
          "This story's design, and the fields it leaves open. Switch to Edit to fill them in.",
          "This document's design, and the fields it leaves open. Switch to Edit to fill them in.",
        ],
        [
          "fields-reader",
          "This story's design, and the fields it leaves open.",
          "This document's design, and the fields it leaves open.",
        ],
      ]) {
        for (const [view, line] of [
          ["story-props", story],
          ["document-props", document],
        ]) {
          const dialog = await show(page, view, state);
          await dialog.getByText(line, { exact: true }).waitFor();
        }
      }
    },
  );

  // The critic's round on DG-329: what each screen now says and draws.
  const pagesLine = (dialog) =>
    dialog.locator("[data-slot=story-template-pages]");
  const settled = (dialog) =>
    dialog
      .locator("[data-design-state]:not([data-design-state=loading])")
      .first()
      .waitFor();
  const switchField = (dialog) => dialog.locator("[data-slot=design-switch]");
  const designBlock = (dialog) =>
    dialog.locator("[data-slot=story-template-source]").first();
  const settle = (node) => node.page().waitForTimeout(250);

  await check(
    "Pages line: said only when a design draws, as one line with no box",
    async () => {
      for (const state of ["empty", "none", "restricted", "error"]) {
        const dialog = await show(page, "story-props", state);
        await settled(dialog);
        assert.equal(await pagesLine(dialog).count(), 0, state);
        assert.equal(await dialog.getByText("Following latest").count(), 0);
      }
      // A story that names no design has nothing to pin, so nothing to tell apart.
      const unnamed = await show(page, "story-props", "unnamed");
      await settled(unnamed);
      assert.equal(await pagesLine(unnamed).count(), 0);
      const dialog = await show(page, "story-props", "pinned");
      await pagesLine(dialog).waitFor();
      assert.equal(
        await pagesLine(dialog).innerText(),
        "Opening and ending pages always follow the latest version, even when the story is pinned.",
      );
      assert.equal(
        await pagesLine(dialog).evaluate(
          (node) => getComputedStyle(node).borderTopWidth,
        ),
        "0px",
      );
    },
  );

  await check(
    "Default: Properties says what draws an asset that names no design",
    async () => {
      // A story and a document: the choice panel says it once (Follow the folder, selected).
      for (const view of ["story-props", "document-props"]) {
        const dialog = await show(page, view, "unnamed");
        await expect(choiceRadio(dialog, "Follow the folder")).toBeChecked();
        await panelOf(dialog)
          .getByText(
            "No folder design system; the workspace default draws it",
            { exact: true },
          )
          .waitFor();
        assert.equal(
          await dialog.locator("[data-slot=design-default-note]").count(),
          0,
          view,
        );
      }
      // A diagram keeps the note on the default theme beside the panel.
      const dialog = await show(page, "diagram-props", "unnamed");
      await dialog
        .getByText(
          "This diagram names no theme, so it uses the default your administrators set, and changes when they change it. Choose a theme to keep this one.",
          { exact: true },
        )
        .waitFor();
      await expect(choiceRadio(dialog, "Follow the folder")).toBeChecked();
    },
  );

  await check(
    "Create with no design to offer: a story waits and says why, a document may start plain",
    async () => {
      for (const [view, state, shown, reason] of [
        [
          "story-create",
          "empty",
          null,
          "A new story needs a design, so it cannot be created until one is available to you.",
        ],
        ["document-create", "empty", "Plain", null],
        [
          "story-create",
          "error",
          "Did not load",
          "The story designs did not load",
        ],
        ["document-create", "error", "Did not load", null],
      ]) {
        const ui = await showCreate(page, view, state);
        if (shown) await designRead(ui, shown);
        await ui.name("Quarterly");
        await waitsFor(ui, reason);
        if (reason)
          await ui.dialog
            .locator("[data-slot=create-preview]")
            .getByText(reason)
            .waitFor();
      }
    },
  );

  await check(
    "Choice: the selected card says what the line says; no old Switch or hint is drawn",
    async () => {
      for (const [view, state, card] of [
        ["story-props", "pinned", "Corporate"],
        ["story-props", "filled", "Corporate"],
        ["document-props", "pinned", "Corporate"],
      ]) {
        const dialog = await show(page, view, state);
        await expect(choiceRadio(dialog, card)).toBeChecked();
        assert.equal(
          await dialog.locator("[data-slot=design-switch]").count(),
          0,
          `${view} ${state}`,
        );
        assert.equal(
          await dialog.locator("[data-slot=design-switch-hint]").count(),
          0,
          `${view} ${state}`,
        );
      }
      // What a switch does is said by the change itself: a toast with Undo (checked above), and
      // a pin goes with it (checked above). Once chosen, the line says the same.
      const dialog = await show(page, "story-props", "filled");
      await choiceRadio(dialog, "Summit 2026").click();
      await page.getByText("Now uses Summit 2026").waitFor();
      await page.getByRole("button", { name: "Undo", exact: true }).waitFor();
    },
  );

  await check(
    "Compare: a follower is told it sees the newest change; a pin at the latest offers none",
    async () => {
      const dialog = await show(page, "story-props", "filled");
      const compare = dialog.locator("[data-slot=story-template-compare]");
      await compare.waitFor();
      assert.equal(
        (await compare.innerText()).trim(),
        "See what changed in 1.4",
      );
      await compare.click();
      const opened = page.locator("[data-slot=story-template-compare-dialog]");
      await opened
        .getByText("The previous version beside the latest.")
        .waitFor();
      await page.keyboard.press("Escape");
      await opened.waitFor({ state: "detached" });

      await dialog.getByRole("radio", { name: "Pin 1.4" }).click();
      await dialog.getByText("pinned to 1.4").waitFor();
      await settle(dialog);
      assert.equal(await compare.count(), 0, "1.4 beside 1.4 shows nothing");

      const pinned = await show(page, "story-props", "pinned");
      const held = pinned.locator("[data-slot=story-template-compare]");
      await held.waitFor();
      assert.equal((await held.innerText()).trim(), "Compare with latest");
      await held.click();
      await page
        .locator("[data-slot=story-template-compare-dialog]")
        .getByText("Every slide drawn under the version it follows")
        .waitFor();
    },
  );

  await check(
    "Conflict: both kinds say the same true things and write the latest on Pin",
    async () => {
      for (const [view, settleLine, key] of [
        [
          "story-props",
          "The story asks for 9.9.9; the latest is 1.4. Nothing has been changed. Follow latest or choose another version to settle it.",
          "template-version",
        ],
        [
          "document-props",
          "The document asks for 9.9.9; the latest is 1.1. Nothing has been changed. Follow latest or choose another version to settle it.",
          "design-version",
        ],
      ]) {
        const dialog = await show(page, view, "conflict");
        const alert = dialog.locator("[data-slot=design-conflict]");
        await alert.waitFor();
        assert.match(await alert.innerText(), new RegExp(settleLine));
        const block = designBlock(dialog);
        const line = await block.locator("[data-design-line]").innerText();
        assert.match(line, /· version 9\.9\.9 not found/, view);
        assert.doesNotMatch(line, /(Corporate|Plain) 9\.9\.9/);
        // Not the whole block's words on "what changed": the design's picture may say them.
        const all = await block.innerText();
        assert.doesNotMatch(
          all,
          /keeps|Latest is|is the latest|Newer versions/,
        );
        assert.equal(
          await block.getByRole("button", { name: /what changed/i }).count(),
          0,
          view,
        );
        assert.equal(
          await dialog.getByRole("radio", { name: /9\.9\.9/ }).count(),
          0,
        );
        assert.equal(
          await block.locator("[data-slot=story-template-compare]").count(),
          0,
          view,
        );
        const follow = dialog.getByRole("radio", { name: "Follow latest" });
        const pin = dialog.getByRole("radio", { name: /^Pin / });
        assert.equal(await follow.getAttribute("aria-checked"), "false");
        assert.equal(await pin.getAttribute("aria-checked"), "false");
        await pin.click();
        await page.waitForFunction(() => window.__edits.length > 0);
        const [written] = await edits(page);
        assert.match(
          written,
          new RegExp(
            `^${key}: ${view === "story-props" ? "1\\.4\\.0" : "1\\.1\\.0"}$`,
            "m",
          ),
        );
      }
    },
  );

  await check(
    "Version controls: Pin and the version menu share a row, the hint under them",
    async () => {
      const dialog = await show(page, "story-props", "pinned");
      const menu = dialog.locator("[data-slot=story-template-switch]");
      await menu.waitFor();
      const segment = dialog.locator("[data-slot=story-template-versions]");
      const [a, b] = [await segment.boundingBox(), await menu.boundingBox()];
      assert.ok(
        Math.abs(a.y + a.height - (b.y + b.height)) <= 1,
        `bottoms ${a.y + a.height} ${b.y + b.height}`,
      );
      const hint = await dialog
        .getByText("The story keeps 1.0 until you choose another version.")
        .boundingBox();
      assert.ok(hint.y >= b.y + b.height);
      await menu.click();
      const items = await page.getByRole("option").allInnerTexts();
      assert.deepEqual(
        items.map((item) => item.replace(/\s+/g, " ").trim()),
        ["Corporate 1.4 latest", "Corporate 1.1", "Corporate 1.0"],
      );
      await page.keyboard.press("Escape");
      const phone = await openPage({ width: 390, height: 844 });
      const small = await show(phone.page, "story-props", "pinned");
      await small.locator("[data-slot=story-template-switch]").waitFor();
      const width = await small.evaluate((node) => [
        node.scrollWidth,
        node.clientWidth,
      ]);
      assert.ok(width[0] <= width[1], `sideways ${width}`);
      await phone.close();
    },
  );

  await check(
    "Document versions: named as newer versions, with who and when",
    async () => {
      const dialog = await show(page, "document-props", "pinned");
      const list = dialog.locator("[data-slot=story-template-changes]");
      await list.waitFor();
      await dialog.getByRole("heading", { name: "Newer versions" }).waitFor();
      const row = list.locator("li").first();
      assert.equal(await row.locator("[data-slot=person-avatar]").count(), 1);
      assert.match(await row.innerText(), /Dana Reed · .*2026/);
      assert.equal(
        await row.locator("time").getAttribute("datetime"),
        "2026-10-01T09:00:00Z",
      );
      assert.doesNotMatch(await row.innerText(), /Published/);
    },
  );

  await check("Versions read short everywhere in the block", async () => {
    const story = await show(page, "story-props", "pinned");
    await story.getByText("Latest is 1.4, a minor update.").waitFor();
    assert.match(
      await story.locator("[data-slot=story-template-changes]").innerText(),
      /^1\.4\s+A wider quote layout/,
    );
    const document = await show(page, "document-props", "pinned");
    await document.getByText("Latest is 1.1.").waitFor();
    assert.match(
      await document.locator("[data-slot=story-template-changes]").innerText(),
      /^1\.1\s/,
    );
  });

  await check(
    "Open design is one quiet framed button, on the block's edge",
    async () => {
      const dialog = await show(page, "document-props", "filled");
      const open = dialog.locator("[data-slot=story-template-open]");
      await open.waitFor();
      const [width, left, edge] = await open.evaluate((node) => {
        // The block's own edge: where its picture starts (the line stands right of the picture).
        const block = node.closest("[data-slot=story-template-source]");
        const style = getComputedStyle(block);
        return [
          getComputedStyle(node).borderTopWidth,
          node.getBoundingClientRect().left,
          block.getBoundingClientRect().left +
            parseFloat(style.borderLeftWidth) +
            parseFloat(style.paddingLeft),
        ];
      });
      assert.equal(width, "1px");
      assert.equal(left, edge);
    },
  );

  await check("A warning or a refusal draws the warning sign", async () => {
    for (const [view, state] of [
      ["story-props", "error"],
      ["story-props", "restricted"],
      ["story-props", "conflict"],
      ["document-props", "conflict"],
      ["diagram-props", "error"],
      ["diagram-props", "restricted"],
    ]) {
      const dialog = await show(page, view, state);
      const alert = dialog.getByRole("alert").first();
      await alert.waitFor();
      assert.equal(
        await alert.locator("svg.lucide-triangle-alert").count(),
        1,
        `${view} ${state}`,
      );
    }
  });

  await check(
    "The cards say what is open: Follow when none is named, the system's card when one is, none when no system provides it",
    async () => {
      for (const [view, state, card] of [
        ["story-props", "unnamed", "Follow the folder"],
        ["story-props", "filled", "Corporate"],
        ["document-props", "unnamed", "Follow the folder"],
        ["document-props", "filled", "Corporate"],
        ["diagram-props", "filled", "Corporate"],
        ["diagram-props", "unnamed", "Follow the folder"],
        ["story-props", "restricted", null],
        ["diagram-props", "restricted", null],
      ]) {
        const dialog = await show(page, view, state);
        await choiceRadio(dialog, "Follow the folder").waitFor();
        const checked = panelOf(dialog).getByRole("radio", { checked: true });
        if (card) await expect(choiceRadio(dialog, card)).toBeChecked();
        else
          await dialog.locator("[data-slot=design-choice-unknown]").waitFor();
        assert.equal(await checked.count(), card ? 1 : 0, `${view} ${state}`);
      }
    },
  );

  await check(
    "No design to choose: the panel says none matches, and follows the folder",
    async () => {
      const dialog = await show(page, "story-props", "empty");
      await expect(choiceRadio(dialog, "Follow the folder")).toBeChecked();
      await panelOf(dialog)
        .getByText("No design system matches", { exact: true })
        .waitFor();
      // Nobody here can read a design: the block still says who to ask, once.
      const ask = dialog.locator("[data-slot=design-none-ask]");
      await ask.getByText("Ask someone who manages designs.").waitFor();
      await ask.getByText("Dana Reyes").waitFor();
      assert.equal(await dialog.locator("[data-slot=design-none]").count(), 0);
    },
  );

  await check(
    "The line wraps between its parts, and a separator never ends a row",
    async () => {
      const narrow = await openPage({ width: 390, height: 844 });
      for (const [open, view, state] of [
        [page, "story-props", "pinned"],
        [page, "document-props", "readonly"],
        [narrow.page, "story-props", "pinned"],
        [narrow.page, "diagram-props", "filled"],
      ]) {
        const dialog = await show(open, view, state);
        const line = dialog.locator("[data-design-line]").first();
        await line.waitFor();
        const parts = await line.evaluate((node) =>
          [...node.children].map((part) => ({
            text: part.textContent,
            height: part.getBoundingClientRect().height,
            lineHeight: parseFloat(getComputedStyle(part).lineHeight),
          })),
        );
        for (const [index, part] of parts.entries()) {
          assert.ok(
            part.height < part.lineHeight * 1.5,
            `${view} breaks "${part.text}": ${part.height}`,
          );
          if (index > 0) assert.match(part.text, /^· /);
          assert.doesNotMatch(part.text, /·\s*$/);
        }
      }
      await narrow.close();
    },
  );

  // The critic's second round on DG-329: arrival, the fold, what cannot be drawn, small craft.

  /** The window's height and top, and the height of each row of the design block, to read a miss by. */
  // Measured once the window's opening animation has run; a shape's endless pulse is not waited on.
  const windowBox = (open) =>
    open.evaluate(async () => {
      await Promise.all(
        document
          .getAnimations()
          .filter(
            (motion) =>
              motion.effect?.getComputedTiming().iterations !== Infinity,
          )
          .map((motion) => motion.finished.catch(() => undefined)),
      );
      const box = document
        .querySelector("[role=dialog]")
        .getBoundingClientRect();
      const block = document.querySelector("[data-slot=story-template-source]");
      const rows = [];
      const walk = (node) => {
        for (const row of node.children) {
          if (getComputedStyle(row).display === "contents") walk(row);
          else if (!row.matches(".sr-only"))
            rows.push(Math.round(row.getBoundingClientRect().height * 10) / 10);
        }
      };
      if (block) walk(block);
      return { height: box.height, top: box.top, rows };
    });
  // A picture waits for the window's lazy thumbnails: no skeleton left, fonts and images in.
  const thumbnailsDrawn = (open) =>
    open
      .waitForFunction(
        () =>
          document.querySelector("[role=dialog] [data-slot=skeleton]") ===
            null &&
          [...document.querySelectorAll("[role=dialog] img")].every(
            (image) => image.complete,
          ),
        undefined,
        { timeout: 10000 },
      )
      .then(() =>
        open.evaluate(async () => {
          await document.fonts.ready;
          await new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          );
        }),
      );
  const near = (a, b, what) =>
    assert.ok(Math.abs(a - b) <= 1, `${what}: ${a} against ${b}`);

  for (const width of [1280, 390]) {
    await check(
      `Arrival, ${width}: Properties keeps its size when the read comes`,
      async () => {
        const open = await openPage({
          width,
          height: width < 500 ? 844 : 900,
        });
        const misses = [];
        for (const [view, states] of [
          [
            "story-props",
            ["filled", "unnamed", "readonly", "notediting", "fields", "pinned"],
          ],
          [
            "document-props",
            ["filled", "unnamed", "readonly", "notediting", "fields", "pinned"],
          ],
          ["diagram-props", ["filled", "unnamed", "readonly", "notediting"]],
        ]) {
          for (const state of states) {
            const shape = await show(open.page, view, `${state}&hold=1`);
            await shape
              .locator("[data-design-state=loading]")
              .first()
              .waitFor();
            await open.page.waitForTimeout(100);
            const before = await windowBox(open.page);
            const ready = await show(open.page, view, state);
            await settled(ready);
            await open.page.waitForLoadState("networkidle");
            await open.page.waitForTimeout(300);
            const after = await windowBox(open.page);
            if (
              Math.abs(before.height - after.height) > 1 ||
              Math.abs(before.top - after.top) > 1
            )
              misses.push(
                `${view} ${state}: ${before.height} against ${after.height}; rows ${before.rows} against ${after.rows}`,
              );
          }
        }
        assert.deepEqual(misses, []);
        assert.deepEqual(open.errors, []);
        await open.close();
      },
    );
  }

  await check(
    "Arrival: a document opened pinned waits for its versions, with one swap from shape to block",
    async () => {
      const open = await openPage({ width: 1280, height: 900 });
      const shape = await show(
        open.page,
        "document-props",
        "pinned&versions=hold",
      );
      await open.page.waitForLoadState("networkidle");
      await open.page.waitForTimeout(300);
      assert.ok(
        (await shape.locator("[data-design-state=loading]").count()) > 0,
        "the block drew before its versions came",
      );
      const before = await windowBox(open.page);
      const ready = await show(open.page, "document-props", "pinned");
      await settled(ready);
      await open.page.waitForLoadState("networkidle");
      await open.page.waitForTimeout(300);
      const after = await windowBox(open.page);
      assert.ok(
        Math.abs(before.height - after.height) <= 1,
        `${before.height} against ${after.height}`,
      );
      assert.deepEqual(open.errors, []);
      await open.close();
    },
  );

  await check(
    "Arrival: a tenant with one design opens without a field that comes and goes",
    async () => {
      for (const view of ["story-props", "document-props"]) {
        const dialog = await show(page, view, "single");
        await settled(dialog);
        await page.waitForLoadState("networkidle");
        await page.waitForTimeout(300);
        assert.equal(await switchField(dialog).count(), 0, view);
        const opened = await windowBox(page);
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await page.evaluate(() => {
          window.__holdDesigns = true;
          window.__openProperties();
        });
        await page.locator("[data-design-state=loading]").first().waitFor();
        await page.waitForTimeout(300);
        const again = await windowBox(page);
        near(again.height, opened.height, `${view} second opening`);
      }
    },
  );

  await check(
    "Arrival: choosing a design on an unnamed story keeps the block and the focus",
    async () => {
      const dialog = await show(page, "story-props", "unnamed");
      await settled(dialog);
      const card = choiceRadio(dialog, "Summit 2026");
      await expect(card).toBeEnabled();
      await card.focus();
      await page.keyboard.press("Space");
      await page.waitForFunction(() => window.__edits.length > 0);
      assert.equal(
        await dialog.locator("[data-design-state=loading]").count(),
        0,
      );
      await page.waitForFunction(
        () =>
          document.activeElement?.getAttribute("role") === "radio" &&
          !!document.activeElement.closest("[data-slot=design-choice-panel]"),
      );
      await page.waitForTimeout(300);
      assert.equal(
        await dialog.locator("[data-design-state=loading]").count(),
        0,
      );
    },
  );

  await check(
    "Arrival: Name, Design and Create stand in the same place while the designs load and once they are read",
    async () => {
      for (const width of [1280, 390]) {
        const open = await openPage({ width, height: width < 500 ? 844 : 900 });
        for (const [view, label] of [
          ["story-create", "Corporate"],
          ["document-create", "Plain"],
        ])
          for (const [held, read] of [
            ["loading", "filled"],
            ["single&hold=1", "single"],
          ]) {
            const places = async (state, words) => {
              const ui = await showCreate(open.page, view, state);
              await designRead(ui, words);
              await open.page.waitForTimeout(400);
              if (width === 1280)
                assert.deepEqual(
                  await ui.dialog.evaluate((node) =>
                    [...node.querySelectorAll("*")]
                      .filter(
                        (box) =>
                          ["auto", "scroll"].includes(
                            getComputedStyle(box).overflowY,
                          ) &&
                          !box.closest("[data-slot=create-preview]") &&
                          box.scrollHeight > box.clientHeight + 1,
                      )
                      .map((box) => box.dataset.slot ?? box.className),
                  ),
                  [],
                  `${view} ${state}: nothing to scroll`,
                );
              return {
                name: await ui.nameField.boundingBox(),
                design: await ui.cellOf("design").boundingBox(),
                create: await ui.submit.boundingBox(),
              };
            };
            const before = await places(held, "Loading…");
            const after = await places(read, label);
            for (const part of Object.keys(after))
              for (const side of ["x", "y", "width", "height"])
                near(
                  before[part][side],
                  after[part][side],
                  `${width} ${view} ${read}: ${part} ${side}`,
                );
          }
        await open.close();
      }
    },
  );

  await check(
    "A design that cannot draw a starter: its picture says why, it cannot be taken, and the choice moves",
    async () => {
      const WALK = "story:walkthrough-with-detours";
      const REFUSAL = "This design has no Solution walkthrough kind.";
      const chosen = (ui, key) => ui.tileOf(key).getAttribute("data-chosen");
      const said = (ui, words) =>
        ui.dialog
          .locator("[role=status]")
          .filter({ hasText: words })
          .waitFor({ state: "attached" });
      const refuse = async (open, theme) => {
        const ui = await showCreate(open, "story-create", "thin", theme);
        await designRead(ui, "Corporate");
        await ui.tile(WALK);
        await ui.cell("design", "Summit 2026");
        await ui.tileOf(WALK).getByText(REFUSAL).waitFor();
        return ui;
      };
      const ui = await refuse(page);
      const walk = ui.tileOf(WALK);
      assert.equal(await walk.getAttribute("aria-disabled"), "true");
      assert.equal(await chosen(ui, WALK), null);
      // The first it can draw takes over, and that is said.
      assert.equal(await chosen(ui, "story:linear-deck"), "true");
      await said(
        ui,
        "This design cannot draw Walkthrough with detours. Linear deck selected.",
      );
      // Pressed, it says why and is not taken.
      await walk.click({ force: true });
      await said(ui, REFUSAL);
      assert.equal(await chosen(ui, WALK), null);
      // The arrow keys stop there as well, and the choice stays until the next one.
      await ui.tileOf("story:linear-deck").focus();
      await page.keyboard.press("ArrowRight");
      assert.equal(
        await page.evaluate(() =>
          document.activeElement?.getAttribute("data-tile"),
        ),
        WALK,
      );
      assert.equal(await chosen(ui, "story:linear-deck"), "true");
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(60);
      assert.equal(await chosen(ui, "story:demo-story"), "true");
      // Create writes what the design can draw.
      await ui.tile("story:linear-deck");
      const text = await createAs(page, ui, "Thin story");
      assert.match(text, /^template: summit$/m);
      assert.match(text, /^kind: customer-pitch$/m);

      // The pick comes back with a design that can draw it.
      const back = await refuse(page);
      await back.cell("design", "Corporate");
      await page.waitForTimeout(60);
      assert.equal(await chosen(back, WALK), "true");
      assert.equal(await back.tileOf(WALK).getByText(REFUSAL).count(), 0);

      // A design that can draw none: every picture says so, and Create waits, with the reason shown.
      const bare = await showCreate(page, "story-create", "bare");
      await designRead(bare, "Corporate");
      await bare.cell("design", "Summit 2026");
      await page.waitForTimeout(60);
      assert.equal(
        await bare.gallery.locator('[data-tile][aria-disabled="true"]').count(),
        3,
      );
      await bare.name("Bare story");
      await waitsFor(bare, "This design has no Customer pitch kind.");
      await bare.dialog
        .locator("[data-slot=create-preview]")
        .getByText("This design has no Customer pitch kind.")
        .waitFor();
      if (shots)
        for (const [theme, width] of [
          ["light", 1280],
          ["dark", 1280],
          ["light", 390],
          ["dark", 390],
        ]) {
          const open = await openPage({
            width,
            height: width < 500 ? 844 : 900,
          });
          await refuse(open.page, theme);
          await open.page.waitForLoadState("networkidle");
          await open.page.waitForTimeout(300);
          await open.page.screenshot({
            path: `${shots}/story-create--refused--${theme}-${width}.png`,
          });
          await open.close();
        }
    },
  );

  await check("P1: no row of the line starts with a separator", async () => {
    const narrow = await openPage({ width: 390, height: 844 });
    for (const [open, view, state] of [
      [page, "story-props", "filled"],
      [page, "document-props", "filled"],
      [page, "diagram-props", "filled"],
      [page, "story-props", "long"],
      [narrow.page, "story-props", "filled"],
      [narrow.page, "document-props", "conflict"],
      [narrow.page, "diagram-props", "filled"],
    ]) {
      const dialog = await show(open, view, state);
      const line = dialog.locator("[data-design-line]").first();
      await line.waitFor();
      const seen = await line.evaluate((node) => {
        // How far the line can be seen from: its clipping box, if it has one.
        const clip = node.parentElement;
        const edge =
          getComputedStyle(clip).overflowX === "hidden"
            ? clip.getBoundingClientRect().left
            : -Infinity;
        const parts = [...node.children];
        const dots = [];
        for (const [index, part] of parts.entries()) {
          if (index === 0) continue;
          const walker = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
          let text = walker.nextNode();
          while (text && !text.textContent.includes("·"))
            text = walker.nextNode();
          const range = document.createRange();
          const at = text.textContent.indexOf("·");
          range.setStart(text, at);
          range.setEnd(text, at + 1);
          const dot = range.getBoundingClientRect();
          const last = parts[index - 1].getBoundingClientRect();
          dots.push({
            part: part.textContent,
            startsRow: part.getBoundingClientRect().top > last.top + 2,
            shown: dot.left >= edge,
          });
        }
        return dots;
      });
      for (const dot of seen) {
        if (dot.startsRow)
          assert.equal(dot.shown, false, `${view} ${state} "${dot.part}"`);
        else assert.equal(dot.shown, true, `${view} ${state} "${dot.part}"`);
      }
    }
    await narrow.close();
  });

  await check(
    "P4: a long name leaves the card's radio its size and place",
    async () => {
      const radio = async (state) => {
        const dialog = await show(page, "story-props", state);
        await choiceRadio(dialog, "Follow the folder").waitFor();
        // Measured once the window's opening zoom has run: mid-zoom, the radio's box is scaled
        // by however far the animation got (15.95 against 15.98 px under load), not by the name.
        return panelOf(dialog)
          .locator('[data-design-choice="sys-corporate"] [role=radio]')
          .evaluate(async (node) => {
            await Promise.all(
              document
                .getAnimations()
                .filter(
                  (motion) =>
                    motion.effect?.getComputedTiming().iterations !== Infinity,
                )
                .map((motion) => motion.finished.catch(() => undefined)),
            );
            const box = node.getBoundingClientRect();
            const card = node.closest("[data-design-choice]");
            return {
              width: box.width,
              fromStart: box.left - card.getBoundingClientRect().left,
              sideways: card.scrollWidth > card.clientWidth,
            };
          });
      };
      const normal = await radio("filled");
      const long = await radio("long");
      assert.deepEqual(long, normal);
    },
  );

  await check(
    "P5: the version menu keeps the dialog's margin on a phone",
    async () => {
      const open = await openPage({ width: 390, height: 844 });
      for (const view of ["story-props", "document-props"]) {
        const dialog = await show(open.page, view, "long");
        const button = dialog.locator("[data-slot=story-template-switch]");
        await button.waitFor();
        await button.click();
        const box = await open.page
          .locator("[role=listbox]")
          .evaluate((node) => node.getBoundingClientRect().toJSON());
        assert.ok(box.right <= 390 - 16 + 0.5, `${view}: right ${box.right}`);
        assert.ok(box.left >= 16 - 0.5, `${view}: left ${box.left}`);
      }
      await open.close();
    },
  );

  await check(
    "P6: the sections' headings are one level and one size",
    async () => {
      for (const view of ["story-props", "document-props"]) {
        const dialog = await show(page, view, "fields");
        await dialog.getByRole("heading", { name: "Design" }).waitFor();
        const heads = await dialog
          .locator("[data-slot=document-fields] > :first-child, section > h3")
          .evaluateAll((nodes) =>
            nodes.map((node) => ({
              tag: node.tagName,
              size: getComputedStyle(node).fontSize,
              weight: getComputedStyle(node).fontWeight,
            })),
          );
        assert.ok(heads.length >= 2, view);
        for (const head of heads) assert.deepEqual(head, heads[0], view);
      }
    },
  );

  await check(
    "P8: compare speaks the button's version format and plain words",
    async () => {
      const dialog = await show(page, "story-props", "filled");
      const compare = dialog.locator("[data-slot=story-template-compare]");
      await compare.waitFor();
      assert.equal(
        (await compare.innerText()).trim(),
        "See what changed in 1.4",
      );
      await compare.click();
      const shown = page.locator("[data-slot=story-template-compare-dialog]");
      const summary = shown.locator("[data-slot=template-compare-summary]");
      await summary.waitFor();
      assert.equal(await summary.innerText(), "No slide changed.");
      assert.deepEqual(
        await shown
          .locator("[data-slot=compare-version]")
          .evaluateAll((pills) =>
            pills.map((pill) => pill.innerText.replace(/\s+/g, " ")),
          ),
        ["Before 1.1", "After 1.4"],
      );
      assert.doesNotMatch(await shown.innerText(), /1\.[0-9]\.[0-9]/);
    },
  );

  await check("P9: a diagram's unknown theme names who to ask", async () => {
    const dialog = await show(page, "diagram-props", "restricted");
    const alert = dialog.locator("[data-slot=design-restricted]");
    await alert.waitFor();
    await alert.getByText("Ask someone who manages designs.").waitFor();
    await alert.locator("[data-slot=design-owners]").first().waitFor();
  });

  // The critic's third round on DG-329, and the owner's four decisions.
  /** Holds a lazy file's load until the returned function lets it through. */
  const holdFile = async (open, file) => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    await open.route(`**/src/managed/${file}*`, async (route) => {
      await gate;
      await route.continue();
    });
    return release;
  };
  const CHUNK_OF = {
    "story-props": "story-template-panel.tsx",
    "document-props": "design-properties.tsx",
    "diagram-props": "design-properties.tsx",
  };

  for (const width of [1280, 390]) {
    await check(
      `F5, ${width}: the panel's code held, the window keeps the size of what comes`,
      async () => {
        const misses = [];
        for (const [view, state] of [
          ["story-props", "filled"],
          ["story-props", "pinned"],
          ["story-props", "fields"],
          ["story-props", "readonly"],
          ["document-props", "filled"],
          ["document-props", "fields"],
          ["diagram-props", "filled"],
          ["diagram-props", "unnamed"],
        ]) {
          const open = await openPage({
            width,
            height: width < 500 ? 844 : 900,
          });
          const release = await holdFile(open.page, CHUNK_OF[view]);
          const dialog = await show(open.page, view, state);
          await dialog.locator("[data-design-state=loading]").first().waitFor();
          await open.page.waitForTimeout(200);
          if (shots && state === "filled")
            await open.page.screenshot({
              path: `${shots}/${view}--chunk-held--light-${width}.png`,
            });
          const before = await windowBox(open.page);
          release();
          await settled(dialog);
          await open.page.waitForLoadState("networkidle");
          await open.page.waitForTimeout(300);
          const after = await windowBox(open.page);
          if (
            Math.abs(before.height - after.height) > 1 ||
            Math.abs(before.top - after.top) > 1
          )
            misses.push(
              `${view} ${state}: ${before.height} top ${before.top} against ${after.height} top ${after.top}`,
            );
          assert.deepEqual(open.errors, []);
          await open.close();
        }
        assert.deepEqual(misses, []);
      },
    );
  }

  await check(
    "F5: the menu that holds Properties starts its code and its read as it opens",
    async () => {
      for (const [view, reads] of [
        ["story-props", 1],
        ["document-props", 1],
        ["diagram-props", 0],
      ]) {
        const open = await openPage();
        const asked = [];
        open.page.on("request", (request) => {
          if (request.url().includes(`/src/managed/${CHUNK_OF[view]}`))
            asked.push(request.url());
        });
        await open.page.goto(url(view, "filled&menu=1"));
        const file = open.page.getByRole("button", { name: "File" });
        await file.waitFor();
        await open.page.waitForLoadState("networkidle");
        assert.equal(
          asked.length,
          0,
          `${view}: its code loads before the menu`,
        );
        await file.click();
        const properties = open.page.locator(
          "[data-managed-file-entry=properties]",
        );
        await properties.waitFor();
        await open.page.waitForLoadState("networkidle");
        await open.page.waitForTimeout(200);
        assert.ok(asked.length > 0, `${view}: the menu did not start its code`);
        assert.equal(
          await open.page.evaluate(() => window.__designAreaReads),
          reads,
          view,
        );
        await properties.click();
        await open.page.getByRole("dialog").waitFor();
        await open.close();
      }
    },
  );

  await check(
    "F6: the read the menu started tells the first opening there is one design",
    async () => {
      for (const [view, kind] of [
        ["story-props", "story"],
        ["document-props", "doc"],
      ]) {
        const ready = await show(page, view, "single");
        await settled(ready);
        await page.waitForLoadState("networkidle");
        await page.waitForTimeout(300);
        const opened = await windowBox(page);
        const first = await openPage();
        await first.page.goto(url(view, "single&closed=1"));
        await first.page.waitForFunction(
          () => document.documentElement.dataset.harness === "ready",
        );
        await first.page.evaluate(async (which) => {
          await window.__prepareProperties(which);
          window.__holdDesigns = true;
          window.__openProperties();
        }, kind);
        await first.page
          .locator("[data-design-state=loading]")
          .first()
          .waitFor();
        await first.page.waitForTimeout(300);
        const shape = await windowBox(first.page);
        near(shape.height, opened.height, `${view} height`);
        near(shape.top, opened.top, `${view} top`);
        await first.close();

        // One read, not two: the opening takes what the menu read, and asks the server nothing.
        const once = await openPage();
        await once.page.goto(url(view, "single&closed=1&ownread=1"));
        await once.page.waitForFunction(
          () => document.documentElement.dataset.harness === "ready",
        );
        await once.page.evaluate(async (which) => {
          await window.__prepareProperties(which);
          window.__openProperties();
        }, kind);
        const dialog = once.page.getByRole("dialog");
        await settled(dialog);
        await dialog.locator("[data-design-line]").first().waitFor();
        assert.equal(
          await once.page.evaluate(() => window.__designAreaReads),
          0,
          `${view}: the opening read again`,
        );
        await once.close();
      }
    },
  );

  await check(
    "measure - a cold first opening at one design: no menu, no stored count",
    async () => {
      for (const width of [1280, 390])
        for (const view of ["story-props", "document-props"]) {
          const open = await openPage({
            width,
            height: width < 500 ? 844 : 900,
          });
          const shape = await show(open.page, view, "single&hold=1");
          await shape.locator("[data-design-state=loading]").first().waitFor();
          await open.page.waitForTimeout(200);
          if (shots)
            await open.page.screenshot({
              path: `${shots}/${view}--cold-first--light-${width}.png`,
            });
          const before = await windowBox(open.page);
          const ready = await show(open.page, view, "single");
          await settled(ready);
          await open.page.waitForLoadState("networkidle");
          await open.page.waitForTimeout(300);
          const after = await windowBox(open.page);
          console.log(
            `measure - cold ${view} ${width}: height ${before.height} to ${after.height}, top ${before.top} to ${after.top}`,
          );
          await open.close();
        }
    },
  );

  /** What the body holds, seen or below its edge: on a phone the window fills the screen either way. */
  const contentHeight = (open) =>
    open
      .locator("[data-dialog-shell-body]")
      .evaluate((node) => node.scrollHeight);

  await check(
    "P25: a new tab's first opening draws the count the account kept, and does not move",
    async () => {
      for (const width of [1280, 390])
        for (const view of ["story-props", "document-props"]) {
          const what = `${view} ${width}`;
          const open = await openPage({
            width,
            height: width < 500 ? 844 : 900,
          });
          // An earlier visit read the designs (one, here) and kept the count for the account.
          const ready = await show(open.page, view, "single");
          await settled(ready);
          await open.page.waitForLoadState("networkidle");
          await open.page.waitForTimeout(300);
          const after = await windowBox(open.page);
          const one = await contentHeight(open.page);
          // A new tab of the same browser: nothing in its own storage, its first opening held.
          const tab = await open.page.context().newPage();
          const shape = await show(tab, view, "single&hold=1");
          await shape.locator("[data-design-state=loading]").first().waitFor();
          await tab.waitForTimeout(200);
          assert.equal(
            await tab.evaluate(() => sessionStorage.length),
            0,
            `${what}: the tab is new`,
          );
          const before = await windowBox(tab);
          assert.ok(
            Math.abs(before.height - after.height) < 0.5 &&
              Math.abs(before.top - after.top) < 0.5,
            `${what}: ${before.height} top ${before.top} against ${after.height} top ${after.top}`,
          );
          await tab.close();
          await open.close();
          // Nothing kept: the first opening draws the same shape (the cards hold the designs).
          const cold = await openPage({
            width,
            height: width < 500 ? 844 : 900,
          });
          const first = await show(cold.page, view, "single&hold=1");
          await first.locator("[data-design-state=loading]").first().waitFor();
          await cold.page.waitForTimeout(200);
          const several = await contentHeight(cold.page);
          // DG-611: the cards, not a Switch field, show the designs: the count the account kept
          // no longer decides the window's size, and nothing kept draws the same shape.
          assert.ok(
            Math.abs(several - one) < 1,
            `${what}: nothing kept draws ${several} against ${one}`,
          );
          await cold.close();
        }
    },
  );

  if (shots)
    await check(
      "Pictures: a held panel and a cold first opening, in dark",
      async () => {
        for (const width of [1280, 390])
          for (const view of ["story-props", "document-props"]) {
            const held = await openPage({
              width,
              height: width < 500 ? 844 : 900,
            });
            const release = await holdFile(held.page, CHUNK_OF[view]);
            const chunk = await show(held.page, view, "filled", "dark");
            await chunk
              .locator("[data-design-state=loading]")
              .first()
              .waitFor();
            await held.page.waitForTimeout(200);
            await held.page.screenshot({
              path: `${shots}/${view}--chunk-held--dark-${width}.png`,
            });
            release();
            await held.close();
            const cold = await openPage({
              width,
              height: width < 500 ? 844 : 900,
            });
            const shape = await show(cold.page, view, "single&hold=1", "dark");
            await shape
              .locator("[data-design-state=loading]")
              .first()
              .waitFor();
            await cold.page.waitForTimeout(200);
            await cold.page.screenshot({
              path: `${shots}/${view}--cold-first--dark-${width}.png`,
            });
            await cold.close();
          }
      },
    );

  await check(
    "F7: the card names a story's design as it is listed, and the line does not repeat it",
    async () => {
      const dialog = await show(page, "story-props", "filled");
      const line = dialog.locator("[data-design-line]").first();
      await line.waitFor();
      await expect(choiceRadio(dialog, "Corporate")).toBeChecked();
      assert.doesNotMatch(await line.innerText(), /Design|Corporate(?! 1\.2)/);
      // Neither the stored title above the line: the design's name is said once.
      assert.equal(
        await dialog
          .locator("[data-slot=story-template-source]")
          .getByText("corporate", { exact: true })
          .count(),
        0,
      );
    },
  );

  await check(
    "Owner D: one design in Create is shown as information, a second makes it a choice",
    async () => {
      for (const [view, label, line] of [
        ["story-create", "Corporate", /^template: corporate$/m],
        ["document-create", "Plain", /^design: plain$/m],
      ]) {
        const ui = await showCreate(page, view, "single");
        await designRead(ui, label);
        assert.equal(await designMenu(ui).count(), 0, view);
        assert.equal(
          await ui.cellOf("design").getByText("Default").count(),
          0,
          view,
        );
        assert.match(await createAs(page, ui, "Quarterly"), line);

        const several = await showCreate(page, view, "filled");
        await designRead(several, label);
        const menu = await several.openMenu("design");
        assert.equal(await several.optionsOf("design").count(), 2, view);
        assert.equal(await menu.locator("[data-option-mark]").count(), 1, view);
      }
    },
  );

  await check(
    "Owner A: an organization's own document design is offered and written",
    async () => {
      const ui = await showCreate(page, "document-create", "custom");
      await designRead(ui, "Plain");
      await ui.cell("design", "Northwind report");
      assert.match(
        await createAs(page, ui, "Report"),
        /^design: northwind-report$/m,
      );
    },
  );

  for (const width of [1280, 390]) {
    await check(
      `Owner B, ${width}: Properties opens with Design first, the body at its top`,
      async () => {
        const open = await openPage({
          width,
          height: width < 500 ? 844 : 900,
        });
        for (const view of ["story-props", "document-props"]) {
          for (const state of ["fields", "fields13"]) {
            const dialog = await show(open.page, view, state);
            await settled(dialog);
            await open.page.waitForLoadState("networkidle");
            await open.page.waitForTimeout(250);
            const seen = await dialog.evaluate((node) => {
              const design = [...node.querySelectorAll("h3")].find(
                (head) => head.textContent === "Design",
              );
              const fields = node.querySelector("[data-slot=document-fields]");
              let box = fields.parentElement;
              while (
                box !== node &&
                !["auto", "scroll"].includes(getComputedStyle(box).overflowY)
              )
                box = box.parentElement;
              return {
                first:
                  design.getBoundingClientRect().bottom <=
                  fields.getBoundingClientRect().top,
                scroll: box.scrollTop,
                fieldAt: Math.round(fields.getBoundingClientRect().top),
                folded: box.scrollHeight > box.clientHeight,
                focusOnDialog: document.activeElement === node,
              };
            });
            assert.equal(seen.first, true, `${view} ${state}`);
            assert.equal(seen.scroll, 0, `${view} ${state}`);
            assert.equal(seen.focusOnDialog, true, `${view} ${state}`);
            await dialog
              .getByText(
                view === "story-props"
                  ? "See this story's design, and fill in the fields it leaves open."
                  : "See this document's design, and fill in the fields it leaves open.",
                { exact: true },
              )
              .waitFor({ timeout: 2000 });
            console.log(
              `measure - ${view} ${state} ${width}: the fields begin at y ${seen.fieldAt}`,
            );
            await open.page.keyboard.press("Tab");
            const reached = await open.page.evaluate(() =>
              Boolean(
                document.activeElement?.closest(
                  "[data-slot=design-choice-panel]",
                ),
              ),
            );
            assert.equal(
              reached,
              true,
              `${view} ${state}: Tab starts at Design`,
            );
            if (state === "fields13") {
              assert.equal(
                seen.folded,
                true,
                `${view}: the fields scroll below`,
              );
              const last = dialog
                .locator("[data-slot=document-fields] input")
                .last();
              await last.scrollIntoViewIfNeeded();
              assert.ok(await last.isVisible(), view);
            }
          }
        }
        await open.close();
      },
    );
  }

  await check(
    "Owner C: a start from named like a design or a kind says what it holds",
    async () => {
      const ui = await showCreate(page, "document-create", "filled");
      await designRead(ui, "Plain");
      for (const [kind, words] of [
        ["blank", "Whitepaper sample text"],
        ["customer-story", "Customer story sample text"],
        ["solution-design", "Solution design sample text"],
      ]) {
        await ui.tile(`document:${kind}`);
        await ui.openMenu("start");
        await ui.optionOf("start", words).waitFor();
        assert.equal(await ui.optionOf("start", "Whitepaper").count(), 0, kind);
        await ui.closeMenu("start");
      }
    },
  );

  await check("P12, P22: controls in one row share one height", async () => {
    for (const width of [1280, 390]) {
      const open = await openPage({ width, height: width < 500 ? 844 : 900 });
      for (const view of ["story-props", "document-props"]) {
        const dialog = await show(open.page, view, "pinned");
        const menu = dialog.locator("[data-slot=story-template-switch]");
        await menu.waitFor();
        const segment = await dialog
          .locator("[data-slot=story-template-versions] [role=radiogroup]")
          .boundingBox();
        near(
          (await menu.boundingBox()).height,
          segment.height,
          `${view} ${width}`,
        );
        const fields = await show(open.page, view, "fields");
        await settled(fields);
        const apply = fields.getByRole("button", { name: /^Apply / }).first();
        await apply.waitFor();
        const input = fields
          .locator("[data-slot=document-fields] input")
          .first();
        near(
          (await apply.boundingBox()).height,
          (await input.boundingBox()).height,
          `${view} ${width} Apply`,
        );
      }
      await open.close();
    }
  });

  await check(
    "P17: a slide kind's words stand whole in the Slides for menu",
    async () => {
      for (const width of [1280, 390]) {
        const open = await openPage({ width, height: width < 500 ? 844 : 900 });
        const ui = await showCreate(open.page, "story-create", "filled");
        await designRead(ui, "Corporate");
        await ui.openMenu("slides");
        const labels = ui.menuOf("slides").locator("[data-option-label]");
        assert.ok((await labels.count()) > 1);
        assert.deepEqual(
          await labels.evaluateAll((nodes) =>
            nodes
              .filter((node) => node.scrollWidth > node.clientWidth + 1)
              .map((node) => node.textContent),
          ),
          [],
          `${width}: cut off`,
        );
        await open.close();
      }
    },
  );

  await check("P19: the default first, then by label", async () => {
    for (const [view, wanted] of [
      ["story-create", ["Corporate", "Alpha", "Zulu"]],
      ["document-create", ["Plain", "Alpha", "Zulu"]],
    ]) {
      const ui = await showCreate(page, view, "unsorted");
      await designRead(ui, wanted[0]);
      await ui.openMenu("design");
      assert.deepEqual(
        await ui
          .menuOf("design")
          .locator("[data-option-label]")
          .allInnerTexts(),
        wanted,
        view,
      );
    }
  });

  /** DG-329 P32: how much of the Properties body is under its foot, and whether it says so. */
  const bodyEdge = (dialog) =>
    dialog.locator("[data-dialog-shell-body]").evaluate((node) => ({
      clipped: Math.max(
        0,
        Math.round(node.scrollHeight - node.clientHeight - node.scrollTop),
      ),
      more: node.hasAttribute("data-more-below"),
      mask: getComputedStyle(node).maskImage,
    }));

  await check(
    "P21: versions are one Select, its latest in muted words, by keyboard",
    async () => {
      const dialog = await show(page, "story-props", "pinned");
      const trigger = dialog.locator("[data-slot=story-template-switch]");
      await trigger.waitFor();
      assert.equal(await trigger.getAttribute("role"), "combobox");
      assert.equal((await trigger.innerText()).trim(), "Switch version");
      const before = await page.getByTestId("source").textContent();
      await trigger.focus();
      await page.keyboard.press("Enter");
      await page.locator("[role=option][data-state=checked]:focus").waitFor();
      const look = await page.evaluate(() => {
        const latest = [
          ...document.querySelectorAll("[role=option] span"),
        ].find((node) => node.textContent.trim() === "latest");
        const option = latest.closest("[role=option]");
        return {
          word: getComputedStyle(latest).color,
          row: getComputedStyle(option).color,
          height: option.getBoundingClientRect().height,
        };
      });
      assert.notEqual(look.word, look.row, "latest reads muted");
      await page.keyboard.press("ArrowUp");
      await page
        .locator("[role=option]:focus", { hasText: "Corporate 1.1" })
        .waitFor();
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => window.__edits.length === 1);
      const [after] = await edits(page);
      assert.ok(oneLineApart(before, after), after);
      assert.match(after, /^template-version: 1\.1\.0$/m);
    },
  );

  await check(
    "P23: a pin however far behind shows its newest change and the rest on request",
    async () => {
      for (const [view, noun] of [
        ["story-props", "change"],
        ["document-props", "version"],
      ])
        for (const changes of [1, 2, 3, 8]) {
          const what = `${view} ${changes} behind`;
          const held = await show(
            page,
            view,
            `pinned&hold=1&changes=${changes}`,
          );
          await held.locator("[data-design-state=loading]").first().waitFor();
          await page.waitForTimeout(150);
          const before = await windowBox(page);
          const dialog = await show(page, view, `pinned&changes=${changes}`);
          await settled(dialog);
          await page.waitForLoadState("networkidle");
          const list = dialog.locator("[data-slot=story-template-changes]");
          await list.waitFor();
          await page.waitForTimeout(300);
          const after = await windowBox(page);
          console.log(
            `measure - ${what}: height ${before.height} to ${after.height}, top ${before.top} to ${after.top}`,
          );
          near(after.height, before.height, `${what}: height`);
          near(after.top, before.top, `${what}: top`);
          assert.equal(await list.locator(SHOWN_ROWS).count(), 1, what);
          const more = dialog.locator("[data-slot=newest-changes-more]");
          if (changes === 1) {
            assert.equal(await more.count(), 0, what);
            continue;
          }
          const label = `Show ${changes - 1} earlier ${noun}${changes - 1 === 1 ? "" : "s"}`;
          assert.equal((await more.innerText()).trim(), label, what);
          assert.equal(await more.getAttribute("aria-expanded"), "false");
          assert.equal(
            await more.evaluate(
              (node) =>
                document.getElementById(node.getAttribute("aria-controls"))
                  ?.dataset.slot,
            ),
            "story-template-changes",
          );
          // A small control, its row no taller for it.
          const sizes = await more.evaluate((node) => ({
            button: node.getBoundingClientRect().height,
            row: node.parentElement.getBoundingClientRect().height,
            small: (() => {
              const probe = document.createElement("div");
              probe.className = "h-control-sm";
              document.body.append(probe);
              const height = probe.getBoundingClientRect().height;
              probe.remove();
              return height;
            })(),
          }));
          near(sizes.button, sizes.small, `${what}: button height`);
          near(sizes.row, sizes.small, `${what}: heading row`);
          if (shots && changes === 8)
            await page.screenshot({
              path: `${shots}/${view}--pin-${changes}-behind--light-1280.png`,
            });
          // By keyboard: the button opens the rest, keeps the focus, and closes it again.
          await more.focus();
          await page.keyboard.press("Enter");
          await page.waitForFunction(
            (count) =>
              document.querySelectorAll(
                "[data-slot=story-template-changes] > li:not([data-slot=newest-changes-sizer])",
              ).length === count,
            changes,
          );
          assert.equal(await more.getAttribute("aria-expanded"), "true");
          assert.equal((await more.innerText()).trim(), `Show fewer ${noun}s`);
          assert.ok(
            await more.evaluate((node) => node === document.activeElement),
          );
          if (shots && changes === 8)
            await page.screenshot({
              path: `${shots}/${view}--pin-${changes}-behind-all--light-1280.png`,
            });
          await page.keyboard.press("Space");
          await page.waitForFunction(
            () =>
              document.querySelectorAll(
                "[data-slot=story-template-changes] > li:not([data-slot=newest-changes-sizer])",
              ).length === 1,
          );
          assert.ok(
            await more.evaluate((node) => node === document.activeElement),
          );
        }
    },
  );

  await check(
    "P27: an unfolded list keeps one edge for each column, light and dark",
    async () => {
      for (const theme of ["light", "dark"])
        for (const view of ["story-props", "document-props"]) {
          // Ten behind: "1.10" against "1.9" on a story, "1.1" against "1.0.9" on a document.
          const what = `${view} ${theme}`;
          const dialog = await show(page, view, "pinned&changes=10", theme);
          const list = dialog.locator("[data-slot=story-template-changes]");
          await list.waitFor();
          await dialog.locator("[data-slot=newest-changes-more]").click();
          await page.waitForFunction(
            () =>
              document.querySelectorAll(
                "[data-slot=story-template-changes] > li:not([data-slot=newest-changes-sizer])",
              ).length === 10,
          );
          const columns = await list.evaluate((node) =>
            [...node.querySelectorAll(":scope > li")].map((row) => ({
              starts: [...row.children].map(
                (part) =>
                  Math.round(part.getBoundingClientRect().left * 10) / 10,
              ),
              figures: getComputedStyle(row.firstElementChild)
                .fontVariantNumeric,
            })),
          );
          for (const [index, row] of columns.entries()) {
            assert.equal(row.figures, "tabular-nums", `${what} row ${index}`);
            for (const [part, left] of row.starts.entries())
              assert.ok(
                Math.abs(left - columns[0].starts[part]) <= 0.5,
                `${what}: row ${index} part ${part} starts at ${left}, the first at ${columns[0].starts[part]}`,
              );
          }
          if (shots) {
            await thumbnailsDrawn(page);
            await page.screenshot({
              path: `${shots}/${view}--pin-10-behind-all--${theme}-1280.png`,
            });
          }
        }
    },
  );

  await check(
    "P23: a long change summary keeps the newest row to one line, and unfolds whole",
    async () => {
      for (const width of [1280, 390]) {
        const open = await openPage({ width, height: width < 500 ? 844 : 900 });
        for (const changes of [1, 3]) {
          const what = `${width} ${changes} behind`;
          const state = `pinned&changes=${changes}&summary=long`;
          const held = await show(open.page, "story-props", `${state}&hold=1`);
          await held.locator("[data-design-state=loading]").first().waitFor();
          await open.page.waitForTimeout(150);
          const before = await windowBox(open.page);
          const dialog = await show(open.page, "story-props", state);
          await settled(dialog);
          await open.page.waitForLoadState("networkidle");
          const list = dialog.locator("[data-slot=story-template-changes]");
          await list.waitFor();
          await open.page.waitForTimeout(300);
          const after = await windowBox(open.page);
          near(after.height, before.height, `${what}: height`);
          near(after.top, before.top, `${what}: top`);
          const words = list.locator("[data-newest-clamp]");
          const folded = await words.evaluate((node) => ({
            lines: node.getClientRects().length,
            height: node.getBoundingClientRect().height,
            line: parseFloat(getComputedStyle(node).lineHeight),
            cut: node.scrollWidth > node.clientWidth + 1,
            title: node.getAttribute("title"),
            text: node.textContent,
          }));
          assert.ok(
            folded.height <= folded.line + 0.5,
            `${what}: ${JSON.stringify(folded)}`,
          );
          assert.ok(folded.cut, `${what}: the summary is cut`);
          assert.equal(
            folded.title,
            folded.text,
            `${what}: its words in a title`,
          );
          // Cut, it is a reason to unfold: the button offers its whole text.
          const more = dialog.locator("[data-slot=newest-changes-more]");
          assert.equal(
            (await more.innerText()).trim(),
            changes === 1 ? "Show more" : `Show ${changes - 1} earlier changes`,
            what,
          );
          await more.focus();
          await open.page.keyboard.press("Enter");
          await open.page.waitForFunction(
            () =>
              document
                .querySelector("[data-slot=newest-changes-more]")
                ?.getAttribute("aria-expanded") === "true",
          );
          const whole = await list
            .locator("[data-newest-clamp]")
            .first()
            .evaluate((node) => ({
              height: node.getBoundingClientRect().height,
              line: parseFloat(getComputedStyle(node).lineHeight),
              title: node.getAttribute("title"),
            }));
          assert.ok(
            whole.height > whole.line * 1.5,
            `${what}: ${JSON.stringify(whole)}`,
          );
          assert.equal(whole.title, null, what);
          assert.equal(
            (await more.innerText()).trim(),
            changes === 1 ? "Show less" : "Show fewer changes",
            what,
          );
          if (shots && changes === 1)
            await open.page.screenshot({
              path: `${shots}/story-props--long-summary-whole--light-${width}.png`,
            });
          await open.page.keyboard.press("Space");
          await open.page.waitForFunction(
            () =>
              document
                .querySelector("[data-slot=newest-changes-more]")
                ?.getAttribute("aria-expanded") === "false",
          );
          assert.ok(
            await more.evaluate((node) => node === document.activeElement),
            what,
          );
          near(
            (await windowBox(open.page)).height,
            before.height,
            `${what}: folded again`,
          );
          if (shots && changes === 1)
            await open.page.screenshot({
              path: `${shots}/story-props--long-summary--light-${width}.png`,
            });
        }
        // The same two pictures in dark.
        if (shots) {
          const dark = await show(
            open.page,
            "story-props",
            "pinned&changes=1&summary=long",
            "dark",
          );
          await settled(dark);
          await open.page.waitForLoadState("networkidle");
          await thumbnailsDrawn(open.page);
          await windowBox(open.page);
          await open.page.screenshot({
            path: `${shots}/story-props--long-summary--dark-${width}.png`,
          });
          await dark.locator("[data-slot=newest-changes-more]").click();
          await windowBox(open.page);
          await open.page.screenshot({
            path: `${shots}/story-props--long-summary-whole--dark-${width}.png`,
          });
        }
        assert.deepEqual(open.errors, []);
        await open.close();
      }
    },
  );

  await check(
    "P29: unfolding and folding the version list leaves the pressed button where it is",
    async () => {
      for (const [width, height] of [
        [1280, 900],
        [1024, 768],
        [390, 844],
        // A small phone: the window fills the height and its body scrolls to the list.
        [390, 568],
      ]) {
        const open = await openPage({ width, height });
        for (const [view, state] of [
          ["story-props", "pinned&changes=8"],
          ["story-props", "pinned&changes=10"],
          ["story-props", "pinned&changes=1&summary=long"],
          ["document-props", "pinned&changes=8"],
          ["document-props", "pinned&changes=10"],
        ]) {
          const what = `${view} ${state} ${width}x${height}`;
          const dialog = await show(open.page, view, state);
          await settled(dialog);
          await open.page.waitForLoadState("networkidle");
          const more = dialog.locator("[data-slot=newest-changes-more]");
          await more.waitFor();
          await more.scrollIntoViewIfNeeded();
          await windowBox(open.page);
          const at = () =>
            more.evaluate((node) => {
              const box = node.getBoundingClientRect();
              return { top: box.top, left: box.left, right: box.right };
            });
          const toggle = async (expanded) => {
            const box = await more.boundingBox();
            await open.page.mouse.click(
              box.x + box.width / 2,
              box.y + box.height / 2,
            );
            await open.page.waitForFunction(
              (value) =>
                document
                  .querySelector("[data-slot=newest-changes-more]")
                  ?.getAttribute("aria-expanded") === value,
              expanded,
            );
            await windowBox(open.page);
            return at();
          };
          const first = await at();
          const name = `${view}--${state.replace(/^pinned&/, "").replace(/[&=]/g, "-")}`;
          if (shots && (width === 1024 || height === 568))
            await open.page.screenshot({
              path: `${shots}/${name}--folded--light-${width}x${height}.png`,
            });
          const unfolded = await toggle("true");
          // P32: a body that hides some of the list says so, with the fade at its foot.
          const body = await bodyEdge(dialog);
          assert.ok(
            !body.clipped || body.more,
            `${what}: unfolded, the body hides ${body.clipped} px with no fade`,
          );
          if (shots && (width === 1024 || height === 568))
            await open.page.screenshot({
              path: `${shots}/${name}--unfolded--light-${width}x${height}.png`,
            });
          const folded = await toggle("false");
          console.log(
            `measure - ${what}: button top ${first.top} unfolded ${unfolded.top} folded ${folded.top}; left ${first.left} unfolded ${unfolded.left} folded ${folded.left}`,
          );
          // P30: and the button keeps one width, both its edges where they were.
          for (const [step, place] of [
            ["unfolded", unfolded],
            ["folded", folded],
          ])
            for (const edge of ["top", "left", "right"])
              assert.ok(
                Math.abs(place[edge] - first[edge]) < 0.5,
                `${what}: ${step}, the button's ${edge} ${place[edge]} against ${first[edge]}`,
              );
          // The window stays on the screen: a long list scrolls in its body.
          const box = await dialog.evaluate((node) => {
            const rect = node.getBoundingClientRect();
            return { top: rect.top, bottom: rect.bottom };
          });
          assert.ok(box.top >= 0 && box.bottom <= height + 0.5, what);
        }
        assert.deepEqual(open.errors, []);
        await open.close();
      }
    },
  );

  await check(
    "P32: an unfolded list that runs under the window's foot fades there, and not at its end",
    async () => {
      for (const [width, height, cases] of [
        [
          1280,
          900,
          [
            ["story-props", "pinned&changes=8", true],
            ["story-props", "pinned&changes=10", true],
            // DG-611: the design cards stand above the block, so this no longer fits 900 px.
            ["story-props", "pinned&changes=1&summary=long", true],
            ["document-props", "pinned&changes=8", true],
            ["document-props", "pinned&changes=10", true],
          ],
        ],
        // Tall enough for the cards and the block: nothing is hidden, so nothing fades.
        [1280, 1300, [["story-props", "pinned&changes=1&summary=long", false]]],
        // The phone the critic saw end on half a line.
        [390, 844, [["story-props", "pinned&changes=1&summary=long", true]]],
      ]) {
        const open = await openPage({ width, height });
        for (const theme of ["light", "dark"])
          for (const [view, state, runsOn] of cases) {
            const what = `${view} ${state} ${theme} ${width}`;
            const name = `${view}--${state.replace(/^pinned&/, "").replace(/[&=]/g, "-")}`;
            const dialog = await show(open.page, view, state, theme);
            await settled(dialog);
            await open.page.waitForLoadState("networkidle");
            await thumbnailsDrawn(open.page);
            const more = dialog.locator("[data-slot=newest-changes-more]");
            await more.waitFor();
            await more.scrollIntoViewIfNeeded();
            await more.click();
            await open.page.waitForFunction(
              () =>
                document
                  .querySelector("[data-slot=newest-changes-more]")
                  ?.getAttribute("aria-expanded") === "true",
            );
            await windowBox(open.page);
            await thumbnailsDrawn(open.page);
            const top = await bodyEdge(dialog);
            console.log(`measure - ${what}: ${JSON.stringify(top)}`);
            // A body with nothing under its foot does not fade; one that hides some says so.
            assert.equal(
              top.clipped > 0,
              runsOn,
              `${what}: the body overflows`,
            );
            assert.equal(top.more, runsOn, `${what}: marked more below`);
            assert.equal(
              top.mask !== "none",
              runsOn,
              `${what}: faded at the foot`,
            );
            if (!runsOn) continue;
            if (shots)
              await open.page.screenshot({
                path: `${shots}/${name}--opened-fade--${theme}-${width}.png`,
              });
            await dialog
              .locator("[data-dialog-shell-body]")
              .evaluate((node) => node.scrollTo({ top: node.scrollHeight }));
            await open.page.waitForFunction(
              () =>
                !document
                  .querySelector("[data-dialog-shell-body]")
                  ?.hasAttribute("data-more-below"),
            );
            const end = await bodyEdge(dialog);
            assert.ok(end.clipped <= 1, `${what}: scrolled to the end`);
            assert.ok(!end.more, `${what}: no mark at the end`);
            assert.equal(end.mask, "none", `${what}: no fade at the end`);
            if (shots)
              await open.page.screenshot({
                path: `${shots}/${name}--opened-end--${theme}-${width}.png`,
              });
          }
        assert.deepEqual(open.errors, []);
        await open.close();
      }
    },
  );

  /**
   * DG-329 P35: the lines of text the Properties body shows, and whether the middle of its foot's
   * fade (10 px above the edge, `MORE_BELOW_FADE`) falls on one. From the body's top.
   */
  const bodyFade = (dialog) =>
    dialog.locator("[data-dialog-shell-body]").evaluate((node) => {
      const box = node.getBoundingClientRect();
      const middle = box.bottom - 10;
      const lines = [];
      const range = document.createRange();
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        const parent = text.parentElement;
        if (
          !text.textContent.trim() ||
          !parent.checkVisibility({
            opacityProperty: true,
            visibilityProperty: true,
          })
        )
          continue;
        range.selectNodeContents(text);
        for (const rect of range.getClientRects())
          if (rect.height >= 4 && rect.width >= 1)
            lines.push({
              top: rect.top,
              bottom: rect.bottom,
              words: text.textContent.trim().slice(0, 24),
            });
      }
      const on = lines.find(
        (line) => line.top <= middle && middle <= line.bottom,
      );
      // A design's picture under the fade: a part of the body, not the room between two parts.
      const picture = [...node.querySelectorAll("[data-design-picture]")].some(
        (part) => {
          const rect = part.getBoundingClientRect();
          return rect.top <= middle && middle <= rect.bottom;
        },
      );
      const near = lines
        .map((line) => ({
          words: line.words,
          top: Math.round(line.top - box.top),
          bottom: Math.round(line.bottom - box.top),
        }))
        .sort(
          (a, b) =>
            Math.abs((a.top + a.bottom) / 2 - (middle - box.top)) -
            Math.abs((b.top + b.bottom) / 2 - (middle - box.top)),
        )
        .slice(0, 2);
      return {
        clipped: Math.max(
          0,
          Math.round(node.scrollHeight - node.clientHeight - node.scrollTop),
        ),
        more: node.hasAttribute("data-more-below"),
        height: Math.round(box.height),
        middle: Math.round(middle - box.top),
        on: on ? on.words : null,
        picture,
        near,
      };
    });

  /** Unfolds or folds a Properties version list with a press, as a person does. */
  const pressMore = async (open, expanded) => {
    const more = open.page.locator("[data-slot=newest-changes-more]");
    await more.scrollIntoViewIfNeeded();
    const box = await more.boundingBox();
    await open.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await open.page.waitForFunction(
      (value) =>
        document
          .querySelector("[data-slot=newest-changes-more]")
          ?.getAttribute("aria-expanded") === value,
      expanded,
    );
    await windowBox(open.page);
  };

  /** Opens a pinned Properties window, ready: its designs, versions and pictures drawn. */
  const openPinned = async (open, view, state, theme = "light") => {
    const dialog = await show(open.page, view, state, theme);
    await settled(dialog);
    await open.page.waitForLoadState("networkidle");
    await thumbnailsDrawn(open.page);
    await dialog.locator("[data-slot=newest-changes-more]").waitFor();
    return dialog;
  };

  const PINNED_SIZES = [
    [1280, 900],
    [1024, 768],
    [390, 844],
    [390, 568],
  ];
  const PINNED_LISTS = [
    ["story-props", "pinned&changes=8"],
    ["story-props", "pinned&changes=10"],
    ["document-props", "pinned&changes=8"],
    ["document-props", "pinned&changes=10"],
  ];

  await check(
    "P35: where the Properties body runs on, its fade falls on a line of text, folded and unfolded",
    async () => {
      let faded = 0;
      for (const [width, height] of PINNED_SIZES) {
        const open = await openPage({ width, height });
        for (const [view, state] of PINNED_LISTS) {
          const dialog = await openPinned(open, view, state);
          for (const step of ["folded", "unfolded"]) {
            const what = `${view} ${state} ${width}x${height} ${step}`;
            if (step === "unfolded") {
              await pressMore(open, "true");
              await thumbnailsDrawn(open.page);
            }
            // At its top, as it opens: where the edge was set for.
            await dialog
              .locator("[data-dialog-shell-body]")
              .evaluate((node) => node.scrollTo({ top: 0 }));
            await open.page.evaluate(
              () =>
                new Promise((done) =>
                  requestAnimationFrame(() => requestAnimationFrame(done)),
                ),
            );
            const seen = await bodyFade(dialog);
            console.log(`measure - ${what}: ${JSON.stringify(seen)}`);
            if (seen.clipped === 0) continue;
            faded += 1;
            assert.ok(seen.more, `${what}: marked more below`);
            // DG-329 P35: the body ends where the fade's middle falls on a line of text, "never in
            // the room between two parts"; it "ends at most 32 px short of its room (it then keeps
            // its room)" (40 since 7247cc671). DG-611: on a short phone the cards push a design's
            // picture under the fold, with no line within that reach: the body keeps its room and
            // the fade falls on the picture, a part, never on the room between two parts.
            assert.ok(
              seen.on || seen.picture,
              `${what}: the fade's middle, ${seen.middle} px down, falls on no line of text and no picture (${JSON.stringify(seen.near)})`,
            );
          }
        }
        assert.deepEqual(open.errors, []);
        await open.close();
      }
      // The windows the critic saw run on: not a check that passes with nothing to fade.
      assert.ok(faded >= 8, `${faded} bodies ran on`);
    },
  );

  await check(
    "P37: the newest version row does not move sideways when the earlier ones unfold",
    async () => {
      const moved = [];
      const sizers = [];
      for (const [width, height] of [
        [1280, 900],
        [1024, 768],
        [390, 844],
      ]) {
        const open = await openPage({ width, height });
        for (const [view, state] of PINNED_LISTS) {
          const what = `${view} ${state} ${width}x${height}`;
          const dialog = await openPinned(open, view, state);
          const first = dialog.locator(
            "[data-slot=story-template-changes] > li:first-child > :nth-child(2)",
          );
          const left = () =>
            first.evaluate((node) => node.getBoundingClientRect().left);
          const folded = await left();
          await pressMore(open, "true");
          const unfolded = await left();
          await pressMore(open, "false");
          const again = await left();
          console.log(
            `measure - ${what}: first row's second cell at ${folded}, unfolded ${unfolded}, folded again ${again}`,
          );
          for (const [step, place] of [
            ["unfolded", unfolded],
            ["folded again", again],
          ])
            if (Math.abs(place - folded) > 0.5)
              moved.push(
                `${what}: ${step}, the newest row's second cell at ${place} against ${folded}`,
              );
          // The sizer is unseen, unannounced and adds no row.
          const sizer = dialog.locator("[data-slot=newest-changes-sizer]");
          sizers.push([
            what,
            (await sizer.count())
              ? await sizer.evaluate((node) => ({
                  hidden: node.getAttribute("aria-hidden"),
                  visibility: getComputedStyle(node).visibility,
                  height: node.getBoundingClientRect().height,
                }))
              : null,
          ]);
        }
        assert.deepEqual(open.errors, []);
        await open.close();
      }
      assert.ok(moved.length === 0, moved.join("; "));
      for (const [what, sizer] of sizers)
        assert.deepEqual(
          sizer,
          { hidden: "true", visibility: "hidden", height: 0 },
          what,
        );
    },
  );

  await check(
    "P38: a control reached by Tab comes to rest above the body's fade, folded and unfolded",
    async () => {
      // Kinds with a case that tests it: the fade still there when the control is reached.
      const faded = { "story-props": 0, "document-props": 0 };
      for (const [width, height] of [
        [1280, 900],
        [1024, 768],
        [390, 568],
      ]) {
        const open = await openPage({ width, height });
        for (const [view, state] of PINNED_LISTS) {
          const dialog = await openPinned(open, view, state);
          for (const step of ["folded", "unfolded"]) {
            const what = `${view} ${state} ${width}x${height} ${step}`;
            if (step === "unfolded") await pressMore(open, "true");
            const body = dialog.locator("[data-dialog-shell-body]");
            // At the body's top, from the control before the first one under the fade's middle,
            // Tab once: the body scrolls only as far as that control needs, its fade still there.
            const ready = await body.evaluate((node) => {
              node.scrollTo({ top: 0 });
              const middle = node.getBoundingClientRect().bottom - 10;
              const controls = [
                ...node.querySelectorAll(
                  "button, a[href], input, select, textarea, [tabindex]:not([tabindex='-1'])",
                ),
              ].filter(
                (control) =>
                  !control.disabled &&
                  control.tabIndex >= 0 &&
                  control.checkVisibility({ visibilityProperty: true }),
              );
              const under = controls.findIndex(
                (control) => control.getBoundingClientRect().bottom > middle,
              );
              if (under < 1) return null;
              controls[under - 1].focus({ preventScroll: true });
              node.scrollTo({ top: 0 });
              return controls.length;
            });
            if (!ready) {
              console.log(`measure - ${what}: no control under the fade`);
              continue;
            }
            await open.page.keyboard.press("Tab");
            await open.page.evaluate(
              () =>
                new Promise((done) =>
                  requestAnimationFrame(() => requestAnimationFrame(done)),
                ),
            );
            const seen = await body.evaluate((node) => {
              const focused = document.activeElement;
              const box = node.getBoundingClientRect();
              const control = focused.getBoundingClientRect();
              return {
                inBody: node.contains(focused),
                label: (
                  focused.getAttribute("aria-label") ??
                  focused.textContent ??
                  ""
                )
                  .trim()
                  .slice(0, 30),
                more: node.hasAttribute("data-more-below"),
                scrolled: Math.round(node.scrollTop),
                // How far above the fade's middle the control's foot is.
                clear: Math.round((box.bottom - 10 - control.bottom) * 10) / 10,
              };
            });
            console.log(`measure - ${what}: ${JSON.stringify(seen)}`);
            assert.ok(seen.inBody, `${what}: Tab stays in the body`);
            if (!seen.more) continue;
            faded[view] += 1;
            assert.ok(
              seen.clear >= 0,
              `${what}: "${seen.label}" rests ${-seen.clear} px into the fade's lower half`,
            );
          }
        }
        assert.deepEqual(open.errors, []);
        await open.close();
      }
      // Not a check that passes with no fade to rest above, for either kind.
      for (const [view, count] of Object.entries(faded))
        assert.ok(
          count >= 1,
          `${view}: ${count} controls reached with the fade there`,
        );
      console.log(
        `measure - P38 cases with the fade there: ${JSON.stringify(faded)}`,
      );
    },
  );

  await check(
    "P39: the Properties window's drawn top is a whole pixel and holds as the versions unfold",
    async () => {
      const moved = [];
      for (const [width, height] of [
        [390, 568],
        [390, 844],
        [1024, 768],
      ]) {
        const open = await openPage({ width, height });
        for (const [view, state] of PINNED_LISTS) {
          const what = `${view} ${state} ${width}x${height}`;
          await openPinned(open, view, state);
          // Unrounded: a half pixel is a device pixel on a phone, and a soft border.
          const top = async () => {
            await windowBox(open.page);
            return open.page.evaluate(
              () =>
                document.querySelector("[role=dialog]").getBoundingClientRect()
                  .top,
            );
          };
          const folded = await top();
          await pressMore(open, "true");
          const unfolded = await top();
          console.log(
            `measure - ${what}: window top folded ${folded}, unfolded ${unfolded}`,
          );
          if (!Number.isInteger(folded))
            moved.push(`${what}: folded, its top at ${folded}`);
          if (unfolded !== folded)
            moved.push(
              `${what}: unfolded, its top at ${unfolded} against ${folded}`,
            );
          if (shots && width === 390 && height === 568)
            await open.page.screenshot({
              path: `${shots}/${view}--${state.replace("pinned&", "").replace("=", "-")}--top-unfolded--light-390x568.png`,
            });
        }
        assert.deepEqual(open.errors, []);
        await open.close();
      }
      assert.ok(moved.length === 0, moved.join("; "));
    },
  );

  await check(
    "P41: a closed Properties or Compare window leaves no window listener or observer behind",
    async () => {
      const open = await openPage();
      // Each observer that still watches something: a closed window's must be let go of.
      await open.page.addInitScript(() => {
        const watching = new Map();
        window.__watchingObservers = () =>
          [...watching.values()].filter((targets) => targets.size > 0).length;
        for (const name of ["ResizeObserver", "MutationObserver"]) {
          const Base = window[name];
          window[name] = class extends Base {
            observe(target, ...rest) {
              if (!watching.has(this)) watching.set(this, new Set());
              watching.get(this).add(target);
              return super.observe(target, ...rest);
            }
            unobserve(target) {
              watching.get(this)?.delete(target);
              return super.unobserve(target);
            }
            disconnect() {
              watching.delete(this);
              return super.disconnect();
            }
          };
        }
      });
      const cdp = await open.page.context().newCDPSession(open.page);
      // What hangs on `window`, read by the browser itself.
      const held = async () => {
        const { result } = await cdp.send("Runtime.evaluate", {
          expression: "window",
        });
        const { listeners } = await cdp.send("DOMDebugger.getEventListeners", {
          objectId: result.objectId,
        });
        await cdp.send("Runtime.releaseObject", {
          objectId: result.objectId,
        });
        return {
          resize: listeners.filter((one) => one.type === "resize").length,
          observers: await open.page.evaluate(() =>
            window.__watchingObservers(),
          ),
        };
      };
      const counts = [];
      const dialog = await show(open.page, "story-props", "filled");
      await settled(dialog);
      const closeProperties = async () => {
        await open.page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await open.page.waitForTimeout(100);
      };
      const openProperties = async () => {
        await open.page.evaluate(() => window.__openProperties());
        await settled(dialog);
        await dialog.locator("[data-slot=story-template-compare]").waitFor();
        await open.page.waitForTimeout(100);
      };
      const shown = await held();
      await closeProperties();
      const closed = await held();
      for (let round = 1; round <= 3; round += 1) {
        await openProperties();
        counts.push({ round, open: await held() });
        await closeProperties();
        counts.push({ round, closed: await held() });
      }
      const compare = open.page.locator(
        "[data-slot=story-template-compare-dialog]",
      );
      await openProperties();
      const under = await held();
      for (let round = 1; round <= 3; round += 1) {
        await dialog.locator("[data-slot=story-template-compare]").click();
        await compare.locator("[data-slot=template-compare-summary]").waitFor();
        await open.page.waitForTimeout(100);
        counts.push({ round, compare: await held() });
        await open.page.keyboard.press("Escape");
        await compare.waitFor({ state: "detached" });
        await open.page.waitForTimeout(100);
        counts.push({ round, compareClosed: await held() });
      }
      const after = await held();
      await closeProperties();
      const last = await held();
      console.log(
        `measure - P41 window resize listeners and watching observers: ${JSON.stringify({ shown, closed, counts, under, after, last })}`,
      );
      assert.deepEqual(last, closed, "after three Properties windows");
      assert.deepEqual(after, under, "after three Compare windows");
      // Not vacuous: the open window's own placement and body edge listen to the screen's size.
      assert.ok(
        shown.resize >= closed.resize + 2,
        `open ${JSON.stringify(shown)}, closed ${JSON.stringify(closed)}`,
      );
      assert.deepEqual(open.errors, []);
      await cdp.detach();
      await open.close();
    },
  );

  await check(
    "P42: the Compare window's top is a whole pixel and holds as its views change",
    async () => {
      const moved = [];
      for (const [width, height] of [
        [1280, 900],
        [390, 568],
      ]) {
        const open = await openPage({ width, height });
        const what = `${width}x${height}`;
        // Unrounded, from the window itself, once its opening has run.
        const top = async (slot) => {
          await windowBox(open.page);
          return open.page.evaluate(
            (selector) =>
              document
                .querySelector(selector)
                .closest("[role=dialog]")
                .getBoundingClientRect().top,
            `[data-slot=${slot}]`,
          );
        };
        const dialog = await show(open.page, "story-props", "filled");
        await dialog.locator("[data-slot=story-template-compare]").click();
        const compare = open.page.locator(
          "[data-slot=story-template-compare-dialog]",
        );
        await compare
          .locator("[data-slot=template-compare-slide]")
          .first()
          .waitFor();
        await open.page.waitForLoadState("networkidle");
        const tabs = compare.getByRole("tablist");
        const tabsTop = () =>
          tabs.evaluate((node) => node.getBoundingClientRect().top);
        const first = await top("story-template-compare-dialog");
        const firstTabs = await tabsTop();
        if (!Number.isInteger(first))
          moved.push(`${what}: opened, its top at ${first}`);
        for (const [name, shows] of [
          ["Changed only", "Side by side shows every slide."],
          ["Overlay", null],
          ["Side by side", null],
        ]) {
          await compare.getByRole("tab", { name }).click();
          if (shows)
            await compare
              .getByRole("tabpanel")
              .getByText(shows, { exact: true })
              .waitFor();
          const now = await top("story-template-compare-dialog");
          const nowTabs = await tabsTop();
          // Once its views have faded over, which `top` waited for.
          if (shots && name === "Changed only")
            await open.page.screenshot({
              path: `${shots}/story-props--compare-changed-only--light-${width}x${height}.png`,
            });
          console.log(
            `measure - P42 ${what} ${name}: window top ${now} against ${first}, tabs ${nowTabs} against ${firstTabs}`,
          );
          if (now !== first)
            moved.push(`${what} ${name}: its top at ${now} against ${first}`);
          if (nowTabs !== firstTabs)
            moved.push(
              `${what} ${name}: its tabs at ${nowTabs} against ${firstTabs}`,
            );
        }
        // A document's Compare, from its Design, stands on a whole pixel too.
        const pinned = await show(open.page, "document-props", "pinned");
        await pinned.locator("[data-slot=story-template-compare]").click();
        await open.page.locator("[data-slot=design-compare-dialog]").waitFor();
        await open.page.waitForLoadState("networkidle");
        const documentTop = await top("design-compare-dialog");
        console.log(
          `measure - P42 ${what} document compare: top ${documentTop}`,
        );
        if (!Number.isInteger(documentTop))
          moved.push(`${what} document compare: its top at ${documentTop}`);
        assert.deepEqual(open.errors, []);
        await open.close();
      }
      assert.ok(moved.length === 0, moved.join("; "));
    },
  );

  await check(
    "P43: the first press or key leaves a window's foot and its Close button where they are",
    async () => {
      const moved = [];
      // The window by its slot (a Compare's, or the Properties window itself), and its own Close.
      const foot = (open, slot) =>
        open.page.evaluate(async (selector) => {
          await Promise.all(
            document
              .getAnimations()
              .filter(
                (motion) =>
                  motion.effect?.getComputedTiming().iterations !== Infinity,
              )
              .map((motion) => motion.finished.catch(() => undefined)),
          );
          const shown = document.querySelector(selector);
          const box = shown.closest("[role=dialog]") ?? shown;
          const close = [
            ...box.querySelectorAll("[data-slot=dialog-footer] button"),
          ].at(-1);
          const edges = (node) => {
            const rect = node.getBoundingClientRect();
            return { top: rect.top, bottom: rect.bottom };
          };
          return {
            window: edges(box),
            close: edges(close),
            slides: box.querySelectorAll("[data-slot=template-compare-slide]")
              .length,
          };
        }, `[data-slot=${slot}]`);
      const windows = [
        {
          name: "story compare",
          slot: "story-template-compare-dialog",
          view: "story-props",
          state: "filled",
          open: async (dialog, page) => {
            await dialog.locator("[data-slot=story-template-compare]").click();
            await page
              .locator(
                "[data-slot=story-template-compare-dialog] [data-slot=template-compare-slide]",
              )
              .first()
              .waitFor();
          },
          // The view already shown: the press itself changes nothing in the window.
          press: (page) =>
            page
              .locator("[data-slot=story-template-compare-dialog]")
              .getByRole("tab", { name: "Side by side" }),
        },
        {
          name: "story compare, 3 slides",
          slot: "story-template-compare-dialog",
          view: "story-props",
          state: "filled&slides=3",
          open: async (dialog, page) => {
            await dialog.locator("[data-slot=story-template-compare]").click();
            await page
              .locator(
                "[data-slot=story-template-compare-dialog] [data-slot=template-compare-slide]",
              )
              .first()
              .waitFor();
          },
          press: (page) =>
            page
              .locator("[data-slot=story-template-compare-dialog]")
              .getByRole("tab", { name: "Side by side" }),
        },
        {
          name: "document compare",
          slot: "design-compare-dialog",
          view: "document-props",
          state: "pinned",
          open: async (dialog, page) => {
            await dialog.locator("[data-slot=story-template-compare]").click();
            await page.locator("[data-slot=design-compare-dialog]").waitFor();
          },
          press: (page) =>
            page
              .locator("[data-slot=design-compare-dialog]")
              .locator("[data-slot=dialog-header]"),
        },
        {
          name: "properties",
          slot: "document-properties",
          view: "story-props",
          state: "pinned&changes=3",
          open: async (dialog) => settled(dialog),
          press: (page) =>
            page
              .locator("[data-slot=document-properties]")
              .locator("[data-slot=dialog-header]"),
        },
      ];
      for (const [width, height] of [
        [390, 844],
        [390, 568],
        [1280, 900],
      ]) {
        const open = await openPage({ width, height });
        for (const shown of windows) {
          for (const by of ["pointer", "key"]) {
            const what = `${shown.name} ${width}x${height} ${by}`;
            const dialog = await show(open.page, shown.view, shown.state);
            await shown.open(dialog, open.page);
            await open.page.waitForLoadState("networkidle");
            const before = await foot(open, shown.slot);
            const target = shown.press(open.page);
            if (by === "pointer") {
              const box = await target.boundingBox();
              await open.page.mouse.move(
                box.x + box.width / 2,
                box.y + box.height / 2,
              );
              await open.page.mouse.down();
              await open.page.mouse.up();
            } else {
              // A key that does nothing, from the focus the window took as it opened.
              assert.ok(
                await open.page.evaluate(
                  (selector) =>
                    document
                      .querySelector(selector)
                      .closest("[role=dialog]")
                      .contains(document.activeElement),
                  `[data-slot=${shown.slot}]`,
                ),
                `${what}: the focus is in the window`,
              );
              await open.page.keyboard.press("Shift");
            }
            await open.page.waitForTimeout(150);
            const after = await foot(open, shown.slot);
            console.log(
              `measure - P43 ${what}: ${before.slides} slides, window ${before.window.top} to ${before.window.bottom}, then ${after.window.top} to ${after.window.bottom}; Close ${before.close.top} then ${after.close.top}`,
            );
            if (after.window.bottom !== before.window.bottom)
              moved.push(
                `${what}: foot ${after.window.bottom} against ${before.window.bottom}`,
              );
            if (after.close.top !== before.close.top)
              moved.push(
                `${what}: Close ${after.close.top} against ${before.close.top}`,
              );
            if (after.window.top !== before.window.top)
              moved.push(
                `${what}: top ${after.window.top} against ${before.window.top}`,
              );
          }
        }
        assert.deepEqual(open.errors, []);
        await open.close();
      }
      assert.ok(moved.length === 0, moved.join("; "));
    },
  );

  await check(
    "P44: nothing changed: Changed only says so once, and offers Side by side by keyboard and pointer",
    async () => {
      const problems = [];
      for (const theme of ["light", "dark"]) {
        for (const [width, height] of [
          [1280, 900],
          [390, 568],
          [390, 844],
        ]) {
          const what = `${theme} ${width}x${height}`;
          const open = await openPage({ width, height });
          for (const by of ["keyboard", "pointer"]) {
            const dialog = await show(
              open.page,
              "story-props",
              "filled",
              theme,
            );
            await dialog.locator("[data-slot=story-template-compare]").click();
            const compare = open.page.locator(
              "[data-slot=story-template-compare-dialog]",
            );
            await compare
              .locator("[data-slot=template-compare-slide]")
              .first()
              .waitFor();
            await open.page.waitForLoadState("networkidle");
            const changedTab = compare.getByRole("tab", {
              name: "Changed only",
            });
            await changedTab.click();
            const link = compare.locator(
              "[data-slot=template-compare-show-all]",
            );
            // The Changed only view drawn: its pills stand in its panel.
            await compare
              .getByRole("tabpanel")
              .locator("[data-slot=compare-version]")
              .first()
              .waitFor();
            const said = (await compare.innerText()).split(
              "No slide changed.",
            ).length;
            if (said !== 2)
              problems.push(
                `${what}: "No slide changed." ${said - 1} times in the window`,
              );
            if (
              !(await link
                .waitFor({ timeout: 2000 })
                .then(() => true)
                .catch(() => false))
            ) {
              problems.push(`${what} ${by}: no way to Side by side`);
              continue;
            }
            if (
              (await link.innerText()).trim() !==
              "Side by side shows every slide."
            )
              problems.push(
                `${what}: the link reads ${await link.innerText()}`,
              );
            if (by === "keyboard") {
              // From the tab just chosen, Tab reaches the link: through the panel, then the link.
              await changedTab.focus();
              let reached = false;
              for (let step = 0; step < 4 && !reached; step += 1) {
                await open.page.keyboard.press("Tab");
                reached = await link.evaluate(
                  (node) => node === document.activeElement,
                );
              }
              if (!reached) {
                problems.push(`${what}: Tab does not reach the link`);
                continue;
              }
              await open.page.waitForTimeout(200);
              for (const text of await contrastProblems(open.page))
                problems.push(`${what} contrast: ${text}`);
              if (shots)
                await open.page.screenshot({
                  path: `${shots}/story-props--compare-changed-only-link--${theme}-${width}x${height}.png`,
                });
              await open.page.keyboard.press("Enter");
            } else await link.click();
            const sideTab = compare.getByRole("tab", { name: "Side by side" });
            await compare
              .locator("[data-slot=template-compare-slide]")
              .first()
              .waitFor({ timeout: 2000 })
              .catch(() => problems.push(`${what} ${by}: no slide shown`));
            if ((await sideTab.getAttribute("aria-selected")) !== "true")
              problems.push(`${what} ${by}: Side by side is not chosen`);
            if (!(await sideTab.evaluate((n) => n === document.activeElement)))
              problems.push(`${what} ${by}: the focus is not on Side by side`);
            if (by === "keyboard" && shots) {
              // Once the tabs' underline has moved over.
              await open.page.waitForTimeout(300);
              await open.page.screenshot({
                path: `${shots}/story-props--compare-changed-only-link-then--${theme}-${width}x${height}.png`,
              });
            }
          }
          problems.push(...open.errors);
          await open.close();
        }
      }
      assert.deepEqual(problems, []);
    },
  );

  await check(
    "P31: a change summary that fits has no title, a cut one has its words in one",
    async () => {
      for (const [width, height] of [
        [1280, 900],
        [390, 844],
      ]) {
        const open = await openPage({ width, height });
        for (const [state, long] of [
          ["pinned&changes=3", false],
          ["pinned&changes=1&summary=long", true],
        ]) {
          const what = `${state} ${width}`;
          const dialog = await show(open.page, "story-props", state);
          await settled(dialog);
          await open.page.waitForLoadState("networkidle");
          const words = dialog.locator("[data-newest-clamp]").first();
          await words.waitFor();
          const seen = await words.evaluate((node) => ({
            cut: node.scrollWidth > node.clientWidth + 1,
            title: node.getAttribute("title"),
            text: node.textContent,
          }));
          if (long) assert.ok(seen.cut, `${what}: cut`);
          if (!long && width > 500) assert.ok(!seen.cut, `${what}: fits`);
          assert.equal(
            seen.title,
            seen.cut ? seen.text : null,
            `${what}: ${JSON.stringify(seen)}`,
          );
        }
        assert.deepEqual(open.errors, []);
        await open.close();
      }
    },
  );

  freshTab = null;
  await close();
  await check("No page or console error in the behaviour checks", async () => {
    assert.deepEqual(errors, []);
  });

  // Every screen, in every state, light and dark, at 1280 and 390.
  for (const theme of ["light", "dark"]) {
    for (const width of [1280, 390]) {
      await check(
        `Screens, ${theme}, ${width}: fit, contrast, no error`,
        async () => {
          const open = await openPage({
            width,
            height: width < 500 ? 844 : 900,
          });
          const problems = [];
          for (const [view, states] of SCREENS) {
            for (const state of states) {
              const where = `${view} ${state}`;
              const creating = view.endsWith("-create");
              const dialog = creating
                ? (await showCreate(open.page, view, state, theme)).dialog
                : await show(open.page, view, state, theme);
              if (state === "loading") await open.page.waitForTimeout(150);
              else await open.page.waitForLoadState("networkidle");
              await dialog
                .locator("img,svg,[data-slide]")
                .first()
                .waitFor({ timeout: 2000 })
                .catch(() => undefined);
              if (creating) {
                await open.page.waitForTimeout(400);
                await open.page.waitForFunction(() => {
                  const picture = document.querySelector(
                    "[data-slot=create-preview-picture]",
                  );
                  return !picture || picture.hasAttribute("data-settled");
                });
              }
              const size = await open.page.evaluate(() => ({
                scroll: document.documentElement.scrollWidth,
                width: innerWidth,
                inner:
                  document.querySelector("[role=dialog]")?.scrollWidth ?? 0,
                box: document.querySelector("[role=dialog]")?.clientWidth ?? 0,
              }));
              if (size.scroll > size.width || size.inner > size.box)
                problems.push(
                  `${where} scrolls sideways: ${JSON.stringify(size)}`,
                );
              for (const text of await contrastProblems(open.page))
                problems.push(`${where} contrast: ${text}`);
              if (shots)
                await open.page.screenshot({
                  path: `${shots}/${view}--${state}--${theme}-${width}.png`,
                });
            }
          }
          problems.push(...open.errors);
          await open.close();
          assert.deepEqual(problems, []);
        },
      );
    }
  }

  // What only an action opens: menus, compare windows, focus, by keyboard.
  for (const theme of ["light", "dark"]) {
    for (const width of [1280, 390]) {
      await check(
        `Opened and focused, ${theme}, ${width}: each draws, nothing sideways`,
        async () => {
          const open = await openPage({
            width,
            height: width < 500 ? 844 : 900,
          });
          const problems = [];
          const save = async (name) => {
            const size = await open.page.evaluate(() => [
              document.documentElement.scrollWidth,
              innerWidth,
            ]);
            if (size[0] > size[1])
              problems.push(`${name} scrolls sideways: ${size}`);
            for (const text of await contrastProblems(open.page))
              problems.push(`${name} contrast: ${text}`);
            if (shots)
              await open.page.screenshot({
                path: `${shots}/${name}--${theme}-${width}.png`,
              });
          };
          const reveal = (node) =>
            node.evaluate((n) => n.scrollIntoView({ block: "nearest" }));
          for (const view of ["story-props", "document-props"]) {
            const dialog = await show(open.page, view, "pinned", theme);
            await dialog.locator("[data-slot=story-template-switch]").waitFor();
            await save(`${view}--choice-cards`);
            const menu = dialog.locator("[data-slot=story-template-switch]");
            await menu.click();
            await open.page.getByRole("option").first().waitFor();
            await open.page.waitForTimeout(250);
            await save(`${view}--open-version-menu`);
            await open.page.keyboard.press("Escape");
            await open.page.waitForTimeout(250);
            const compare = dialog.locator(
              "[data-slot=story-template-compare]",
            );
            await compare.waitFor();
            await compare.click();
            await open.page
              .locator(
                "[data-slot=story-template-compare-dialog],[data-slot=design-compare-dialog]",
              )
              .waitFor();
            await open.page.waitForLoadState("networkidle");
            await open.page.waitForTimeout(600);
            await save(`${view}--compare-pinned`);
          }
          {
            const dialog = await show(
              open.page,
              "story-props",
              "filled",
              theme,
            );
            const compare = dialog.locator(
              "[data-slot=story-template-compare]",
            );
            await compare.waitFor();
            await compare.click();
            await open.page
              .locator("[data-slot=story-template-compare-dialog]")
              .waitFor();
            await open.page.waitForLoadState("networkidle");
            await open.page.waitForTimeout(600);
            await save("story-props--compare-following");
          }
          {
            // Focus by keyboard: the Design choice and its menu, then a segment, then the switch.
            const ui = await showCreate(
              open.page,
              "story-create",
              "filled",
              theme,
            );
            await designRead(ui, "Corporate");
            await designMenu(ui).focus();
            await open.page.keyboard.press("Tab");
            await open.page.keyboard.press("Shift+Tab");
            await open.page.waitForTimeout(200);
            await save("story-create--focus-design");
            await open.page.keyboard.press("Enter");
            await ui.menuOf("design").waitFor();
            await open.page.waitForTimeout(250);
            await save("story-create--open-design");
            const props = await show(open.page, "story-props", "pinned", theme);
            const pin = props.getByRole("radio", { name: "Pin 1.0" });
            await pin.waitFor();
            await pin.focus();
            await open.page.keyboard.press("Tab");
            await open.page.keyboard.press("Shift+Tab");
            await reveal(pin);
            await open.page.waitForTimeout(200);
            await save("story-props--focus-segment");
            const field = choiceRadio(props, "Corporate");
            await field.focus();
            await open.page.keyboard.press("Tab");
            await open.page.keyboard.press("Shift+Tab");
            await reveal(field);
            await open.page.waitForTimeout(200);
            await save("story-props--focus-card");
          }
          problems.push(...open.errors);
          await open.close();
          assert.deepEqual(problems, []);
        },
      );
    }
  }
} finally {
  await browser.close();
  await server.close();
}

console.log(`${ran - failures.length} of ${ran} checks passed`);
if (failures.length) {
  console.error(`Failed:\n${failures.join("\n")}`);
  process.exit(1);
}
