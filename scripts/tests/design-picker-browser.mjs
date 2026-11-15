// DG-329: the Design choice in the Create dialog and Properties › Design and Theme in a real
// browser, on the harness tests/design-picker/ served by a throwaway Vite server (port 5431 + the local testPortOffset,
// ATLAS_DESIGN_PICKER_PORT; never a dev server's port). No Docker, no Atlas server: the real dialogs on the
// design fixtures; what is created or written is read back from `window.__created`, `__edits`.
//
// - Create: the tenant's default is preselected; each starter and a document write the chosen
//   design's name; several designs and no default: none selected and Create waits; loading,
//   refused then Try again, none published.
// - Properties: one line and no theme pin; Switch and Pin change one line and keep the comment;
//   naming no design shows "Uses the default design"; each of restricted, conflict, read-only and
//   outside Edit; a diagram's Theme writes its root line and offers no pin.
// - Keyboard: the whole flow with Tab, arrows and Space, a visible focus ring 3:1 against the
//   page, Escape closes. Reduced motion removes the cards' transition.
// - Every screen and state, light and dark, 1280 and 390 px: no sideways scroll, text contrast AA,
//   no page or console error.
// - Arrival: held reads draw the ready rows, so the window keeps its height and top when they come;
//   the Create fold shows each design card whole at scroll 0; a design that cannot draw a starter
//   says why on the card.
// - The third round: the panel's code held, the File menu getting Properties ready, one design as
//   information, a design with no print look, Design before the fields, a template named like a
//   design, the version Select, the rows the slide kinds and the Start from list keep.
// - Lines starting "measure -" report a size the owner decides on; they assert nothing.
// - ATLAS_DESIGN_PICKER_SHOTS=<dir> saves them; ATLAS_DESIGN_PICKER_ONLY=<text>[|<text>] runs only
//   the checks whose name contains one of them.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { chromium } from "@playwright/test";
import { testViteServer } from "./helpers/vite-server.mjs";
import { testPort, localSettings } from "../../server/local-settings.mjs";
const DEV_SERVER_PORTS = (({
  devPort,
  localModePort,
  previewPort,
  serverPort,
}) => [devPort, localModePort, previewPort, serverPort])(localSettings());

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.ATLAS_DESIGN_PICKER_PORT ?? testPort(5431));
if (DEV_SERVER_PORTS.includes(port))
  throw new Error(
    "That port belongs to a dev server (the pack's local settings); choose another.",
  );
const shots = process.env.ATLAS_DESIGN_PICKER_SHOTS ?? null;
if (shots) await mkdir(shots, { recursive: true });
const only = process.env.ATLAS_DESIGN_PICKER_ONLY ?? null;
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
          "[aria-hidden=true],svg,[data-stand-in],[data-slide],[data-page]",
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

/** The focused control's ring: present, and 3:1 against the page around it. */
async function focusRing(page) {
  return page.evaluate(() => {
    const node = document.activeElement;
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
      if (color && !/inset/.test(layer) && parseFloat(lengths[3] ?? "0") > 0)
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
  });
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
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`page: ${error.message}`));
  page.on("console", (message) => {
    // A WebSocket line is Vite's dev client, its socket cut by the next navigation.
    if (
      message.type() === "error" &&
      !/favicon/.test(message.location().url) &&
      !/^WebSocket connection to /.test(message.text())
    )
      errors.push(`console: ${message.text()}`);
  });
  current = { page, errors };
  return { page, errors, close: () => context.close() };
}

/** The harness on `view`, in `state`, with the Create dialog's step chosen. */
async function show(page, view, state, theme = "light") {
  await page.goto(url(view, state, theme));
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  if (view === "story-create") {
    await dialog.getByRole("radio", { name: "Story", exact: true }).click();
  }
  if (view === "document-create") {
    await dialog.getByRole("radio", { name: "Document", exact: true }).click();
  }
  // Playwright's click can scroll the body while the window still animates in: a tap does not.
  if (view.endsWith("-create"))
    await dialog.evaluate((node) => {
      for (const box of node.querySelectorAll("*"))
        if (box.scrollTop > 0) box.scrollTop = 0;
    });
  return dialog;
}

const designCard = (dialog, name) =>
  dialog.locator(`[data-design-choice="${name}"]`);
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
      const dialog = await show(page, "story-create", "filled");
      await designCard(dialog, "corporate").waitFor();
      await assert.doesNotReject(
        designCard(dialog, "corporate")
          .locator("[data-state=checked]")
          .first()
          .waitFor(),
      );
      assert.equal(
        await designCard(dialog, "corporate").getAttribute("data-selected"),
        "",
      );
      assert.equal(
        await designCard(dialog, "summit").getAttribute("data-selected"),
        null,
      );
      assert.equal(
        await designCard(dialog, "corporate")
          .getByText("Default", { exact: true })
          .count(),
        1,
      );
    },
  );

  for (const starter of STARTERS) {
    await check(
      `Create: ${starter} writes the chosen story design's name`,
      async () => {
        const dialog = await show(page, "story-create", "filled");
        await designCard(dialog, "summit").waitFor();
        await dialog.locator(`[data-story-starter="${starter}"]`).click();
        await designCard(dialog, "summit").click();
        await dialog.getByLabel(/^Name/).fill("Quarterly pitch");
        await dialog
          .getByRole("button", { name: /Create story and open/ })
          .click();
        await page.waitForFunction(() => window.__created.length > 0);
        const text = await createdText(page);
        assert.match(text, /^template: summit$/m, text.slice(0, 300));
        assert.equal(text.match(/^template:/gm)?.length, 1);
      },
    );
    await check(
      `Create: ${starter} keeps the default when none is picked`,
      async () => {
        const dialog = await show(page, "story-create", "filled");
        await designCard(dialog, "corporate").waitFor();
        await dialog.locator(`[data-story-starter="${starter}"]`).click();
        await dialog.getByLabel(/^Name/).fill("Quarterly pitch");
        await dialog
          .getByRole("button", { name: /Create story and open/ })
          .click();
        await page.waitForFunction(() => window.__created.length > 0);
        assert.match(await createdText(page), /^template: corporate$/m);
      },
    );
  }

  await check(
    "Create: a document writes the chosen design's name",
    async () => {
      const dialog = await show(page, "document-create", "filled");
      await designCard(dialog, "whitepaper").waitFor();
      assert.equal(
        await designCard(dialog, "plain").getAttribute("data-selected"),
        "",
      );
      await designCard(dialog, "whitepaper").click();
      await dialog.getByLabel(/^Name/).fill("Quarterly report");
      await dialog
        .getByRole("button", { name: /Create/ })
        .last()
        .click();
      await page.waitForFunction(() => window.__created.length > 0);
      assert.match(await createdText(page), /^design: whitepaper$/m);
    },
  );

  for (const view of ["story-create", "document-create"]) {
    const [first, second] =
      view === "story-create"
        ? ["corporate", "summit"]
        : ["plain", "whitepaper"];
    await check(
      `Create, ${view}: no default leaves none selected and Create waiting`,
      async () => {
        const dialog = await show(page, view, "nodefault");
        await designCard(dialog, first).waitFor();
        assert.equal(
          await dialog.locator("[data-design-choice][data-selected]").count(),
          0,
        );
        await dialog.getByLabel(/^Name/).fill("Quarterly");
        await dialog.locator("[data-slot=design-choice-required]").waitFor();
        const create = dialog.getByRole("button", { name: /^Create/ }).last();
        assert.equal(await create.isDisabled(), true);
        await designCard(dialog, second).click();
        assert.equal(await create.isDisabled(), false);
        assert.equal(
          await dialog.locator("[data-slot=design-choice-required]").count(),
          0,
        );
      },
    );
    await check(`Create, ${view}: loading`, async () => {
      const dialog = await show(page, view, "loading");
      await dialog.locator('[data-design-choice-state="loading"]').waitFor();
      assert.equal(
        await dialog
          .locator('[data-design-choice-state="loading"]')
          .getAttribute("aria-busy"),
        "true",
      );
    });
    await check(`Create, ${view}: refused, then Try again`, async () => {
      const dialog = await show(page, view, "error");
      await dialog.locator('[data-design-choice-state="error"]').waitFor();
      await page.evaluate(() => {
        window.__designsOk = true;
      });
      await dialog.locator("[data-slot=design-choice-retry]").click();
      await designCard(dialog, first).waitFor();
    });
    await check(`Create, ${view}: none published`, async () => {
      const dialog = await show(page, view, "empty");
      await dialog.locator('[data-design-choice-state="empty"]').waitFor();
    });
    await check(`Create, ${view}: Escape cancels`, async () => {
      const dialog = await show(page, view, "filled");
      await designCard(dialog, first).waitFor();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.deepEqual(await page.evaluate(() => window.__created), []);
    });
  }

  await check(
    "Create: the whole flow by keyboard, with a visible ring",
    async () => {
      const dialog = await show(page, "story-create", "filled");
      await designCard(dialog, "corporate").waitFor();
      await dialog.getByLabel(/^Name/).fill("Keyboard");
      let reached = false;
      for (let i = 0; i < 25 && !reached; i += 1) {
        await page.keyboard.press("Tab");
        reached = await page.evaluate(
          () => !!document.activeElement?.closest("[data-design-choice]"),
        );
      }
      assert.ok(reached, "Tab reaches the design choice");
      const ring = await focusRing(page);
      assert.ok(
        ring.contrast >= 3,
        `ring ${ring.contrast} ${JSON.stringify(ring)}`,
      );
      await page.keyboard.press("ArrowDown", { delay: 60 });
      await page.waitForFunction(() =>
        document
          .querySelector('[data-design-choice="summit"]')
          ?.hasAttribute("data-selected"),
      );
      reached = false;
      for (let i = 0; i < 25 && !reached; i += 1) {
        await page.keyboard.press("Tab");
        reached = await page.evaluate(() =>
          /Create story and open/.test(
            document.activeElement?.textContent ?? "",
          ),
        );
      }
      assert.ok(reached, "Tab reaches Create");
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => window.__created.length > 0);
      assert.match(await createdText(page), /^template: summit$/m);
    },
  );

  await check("Properties, story: one line and no theme pin", async () => {
    const dialog = await show(page, "story-props", "filled");
    const line = dialog.locator("[data-design-line]").first();
    await line.waitFor();
    assert.match(
      (await line.innerText()).replace(/\s+/g, " "),
      /Design\s+Corporate 1\.4\s+· Theme corporate 1\.2\s+· following latest/i,
    );
    assert.equal(await dialog.getByRole("radio").count(), 2);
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
  });

  await check("Properties, document: one line and no theme pin", async () => {
    const dialog = await show(page, "document-props", "filled");
    const line = dialog.locator("[data-design-line]").first();
    await line.waitFor();
    assert.match(
      (await line.innerText()).replace(/\s+/g, " "),
      /Design\s+Plain 1\.1\s+· Theme corporate 1\.2\s+· following latest/i,
    );
    assert.equal(
      await dialog.getByRole("radio", { name: /Pin 1\.2/ }).count(),
      0,
    );
  });

  for (const [view, key, from, to, label] of [
    ["story-props", "template", "corporate", "summit", /Summit/],
    ["document-props", "design", "plain", "whitepaper", /Whitepaper/],
  ]) {
    await check(
      `Properties, ${view}: Switch changes one line and keeps the comment`,
      async () => {
        const dialog = await show(page, view, "filled");
        const before = await page.getByTestId("source").textContent();
        await dialog
          .locator("[data-slot=design-switch] [role=combobox]")
          .click();
        await page.getByRole("option", { name: label }).click();
        await page.waitForFunction(() => window.__edits.length > 0);
        const [after, ...more] = await edits(page);
        assert.deepEqual(more, []);
        assert.ok(oneLineApart(before, after), after);
        assert.match(
          after,
          new RegExp(`^${key}: ${to} # the house look$`, "m"),
        );
        assert.equal(after.includes(`${key}: ${from}`), false);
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
      `Properties, ${view}: naming none shows the default and the diagnostic`,
      async () => {
        const dialog = await show(page, view, "unnamed");
        await dialog.locator("[data-slot=design-default-note]").waitFor();
        assert.match(
          await dialog.locator("[data-slot=design-default-note]").innerText(),
          /Uses the default design/,
        );
      },
    );
    await check(`Properties, ${view}: each state says what it is`, async () => {
      for (const [state, slot] of [
        ["none", "design-none"],
        ["restricted", "design-restricted"],
        ["conflict", "design-conflict"],
        ["readonly", "design-read-only"],
      ]) {
        const shown = await show(page, view, state);
        await shown.locator(`[data-slot=${slot}]`).first().waitFor();
      }
      const loading = await show(page, view, "loading");
      await loading.locator('[data-design-state="loading"]').first().waitFor();
    });
    await check(
      `Properties, ${view}: read-only offers no control that writes`,
      async () => {
        for (const state of ["readonly", "notediting"]) {
          const dialog = await show(page, view, state);
          await dialog.locator("[data-design-line]").first().waitFor();
          assert.equal(await dialog.getByRole("radio").count(), 0, state);
          assert.equal(
            await dialog.locator("[data-slot=design-switch]").count(),
            0,
            state,
          );
          assert.deepEqual(await edits(page), []);
        }
      },
    );
    await check(`Properties, ${view}: refused, then Try again`, async () => {
      const dialog = await show(page, view, "error");
      const retry = dialog.getByRole("button", { name: /Try again/ }).first();
      await retry.waitFor();
      await page.evaluate(() => {
        window.__designsOk = true;
      });
      await retry.click();
      await dialog.locator("[data-design-line]").first().waitFor();
    });
    await check(
      `Properties, ${view}: keyboard, a visible ring, Escape closes`,
      async () => {
        const dialog = await show(page, view, "filled");
        await dialog.getByRole("radio", { name: "Follow latest" }).waitFor();
        let reached = false;
        for (let i = 0; i < 25 && !reached; i += 1) {
          await page.keyboard.press("Tab");
          reached = await page.evaluate(
            () => document.activeElement?.getAttribute("role") === "radio",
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
      await dialog.locator("[data-slot=theme-choice] [role=combobox]").click();
      await page.getByRole("option", { name: /Summit 2026/ }).click();
      await page.waitForFunction(() => window.__edits.length > 0);
      const [after] = await edits(page);
      assert.ok(oneLineApart(before, after), after);
      assert.match(after, /^theme: event # house$/m);
      assert.equal(await dialog.getByRole("radio", { name: /Pin/ }).count(), 0);
    },
  );

  await check(
    "Properties, diagram: naming none, then choosing adds one line",
    async () => {
      const dialog = await show(page, "diagram-props", "unnamed");
      await dialog.locator("[data-slot=design-default-note]").waitFor();
      const before = await page.getByTestId("source").textContent();
      await dialog.locator("[data-slot=theme-choice] [role=combobox]").click();
      await page.getByRole("option", { name: /Summit 2026/ }).click();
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
        assert.equal(
          await dialog.locator("[data-slot=theme-choice]").count(),
          0,
          state,
        );
      }
    },
  );

  await check(
    "Motion: the cards use the fast token, and reduced motion removes it",
    async () => {
      const dialog = await show(page, "story-create", "filled");
      const card = designCard(dialog, "corporate");
      await card.waitFor();
      const moving = await card.evaluate((node) => {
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
      const still = await show(reduced.page, "story-create", "filled");
      const stillCard = designCard(still, "corporate");
      await stillCard.waitFor();
      const property = await stillCard.evaluate(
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
  const CARD_LOOK = (node) => {
    const style = getComputedStyle(node);
    return {
      border: style.borderTopColor,
      width: style.borderTopWidth,
      ground: style.backgroundColor,
      ring: style.boxShadow,
      radius: style.borderTopLeftRadius,
      padding: style.paddingTop,
    };
  };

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
    "Default: Create says who set it beside the heading, with no added row",
    async () => {
      for (const view of ["story-create", "document-create"]) {
        const dialog = await show(page, view, "filled");
        const note = dialog.locator("[data-slot=design-choice-note]");
        await note.waitFor();
        assert.equal(
          await note.innerText(),
          "Your administrators set the default. You can switch later in Properties.",
        );
        const row = await note.evaluate((node) => {
          const heading = node.parentElement.firstElementChild;
          return [
            node.getBoundingClientRect().bottom,
            heading.getBoundingClientRect().bottom,
          ];
        });
        assert.ok(Math.abs(row[0] - row[1]) < 6, `${view}: ${row}`);
      }
      const dialog = await show(page, "story-create", "nodefault");
      await dialog.locator("[data-slot=design-choice-required]").waitFor();
      assert.equal(
        await dialog.locator("[data-slot=design-choice-note]").count(),
        0,
      );
      assert.equal(await dialog.getByText("administrators").count(), 0);
    },
  );

  await check(
    "Default: Properties says who set it and what following it means",
    async () => {
      for (const [view, line] of [
        [
          "story-props",
          "This story names no design, so it uses the default your administrators set, and changes when they change it. Choose a design to keep this one.",
        ],
        [
          "document-props",
          "This document names no design, so it uses the default your administrators set, and changes when they change it. Choose a design to keep this one.",
        ],
        [
          "diagram-props",
          "This diagram names no theme, so it uses the default your administrators set, and changes when they change it. Choose a theme to keep this one.",
        ],
      ]) {
        const dialog = await show(page, view, "unnamed");
        await dialog.getByText(line, { exact: true }).waitFor();
      }
    },
  );

  await check(
    "Create with no design to offer: a story waits, a document may start plain",
    async () => {
      for (const [view, state, line, blocked] of [
        [
          "story-create",
          "empty",
          "A new story needs a design, so it cannot be created until one is available to you.",
          true,
        ],
        [
          "document-create",
          "empty",
          "You can create the document now and choose a design later.",
          false,
        ],
        [
          "story-create",
          "error",
          "A new story needs a design. It can start with the default if your administrators set one; otherwise try again.",
          false,
        ],
        [
          "document-create",
          "error",
          "You can create the document now and choose a design later.",
          false,
        ],
      ]) {
        const dialog = await show(page, view, state);
        await dialog.getByText(line).waitFor();
        await dialog.getByLabel(/^Name/).fill("Quarterly");
        const create = dialog.getByRole("button", { name: /^Create/ }).last();
        assert.equal(await create.isDisabled(), blocked, `${view} ${state}`);
        assert.equal(await dialog.getByText("starts with").count(), 0);
      }
    },
  );

  await check(
    "Switch design: the field says what the line says, and what a switch does",
    async () => {
      for (const [view, state, trigger, hint] of [
        [
          "story-props",
          "pinned",
          "Corporate 1.0 (default)",
          "Switching redraws every slide now and clears the pin. Undo brings it back.",
        ],
        [
          "story-props",
          "filled",
          "Corporate 1.4 (default)",
          "Switching redraws every slide now. Undo brings it back.",
        ],
        [
          "document-props",
          "pinned",
          "Plain 1.0 (default)",
          "Switching redraws every page now and clears the pin. Undo brings it back.",
        ],
      ]) {
        const dialog = await show(page, view, state);
        const field = switchField(dialog);
        await field.waitFor();
        assert.equal(
          (await field.locator("[role=combobox]").innerText()).trim(),
          trigger,
          `${view} ${state}`,
        );
        assert.equal(
          await field.locator("[data-slot=design-switch-hint]").innerText(),
          hint,
        );
      }
      for (const state of ["readonly", "notediting", "unnamed"]) {
        const dialog = await show(page, "story-props", state);
        await settled(dialog);
        assert.equal(
          await dialog.locator("[data-slot=design-switch-hint]").count(),
          0,
          state,
        );
      }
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
    "Create: a chosen design wears the very look of a chosen starter, in both themes",
    async () => {
      for (const theme of ["light", "dark"]) {
        const dialog = await show(page, "story-create", "filled", theme);
        const design = dialog.locator("[data-design-choice][data-selected]");
        await design.waitFor();
        await settle(dialog);
        const starter = dialog.locator(
          "[data-story-starter][aria-checked=true]",
        );
        assert.deepEqual(
          await design.evaluate(CARD_LOOK),
          await starter.evaluate(CARD_LOOK),
          theme,
        );
        const weight = await design
          .locator("[data-slot=design-choice-name]")
          .evaluate((node) => getComputedStyle(node).fontWeight);
        assert.equal(weight, "600");
      }
    },
  );

  await check(
    "Create: the Default badge moves no card's name, and captions stay whole",
    async () => {
      const phone = await openPage({ width: 390, height: 844 });
      for (const open of [page, phone.page]) {
        const dialog = await show(open, "story-create", "filled");
        await designCard(dialog, "corporate").waitFor();
        const rows = await dialog
          .locator("[data-slot=design-choice-name]")
          .evaluateAll((names) =>
            names.map((name) => {
              const card = name.closest("[data-design-choice]");
              return Math.round(
                name.getBoundingClientRect().top -
                  card.getBoundingClientRect().top,
              );
            }),
          );
        assert.equal(new Set(rows).size, 1, `name rows ${rows}`);
        const captions = await designCard(dialog, "corporate")
          .locator("[data-slot=design-choice-caption]")
          .evaluateAll((lines) =>
            lines.map((line) => [
              line.textContent,
              line.getBoundingClientRect().height,
              parseFloat(getComputedStyle(line).lineHeight),
            ]),
          );
        assert.deepEqual(
          captions.map(([text]) => text),
          ["5 layouts", "Theme Corporate"],
        );
        for (const [text, height, lineHeight] of captions)
          assert.ok(height < lineHeight * 1.5, `${text} wraps: ${height}`);
      }
      await phone.close();
    },
  );

  await check(
    "Create: the loading card is as tall as the real card, for both kinds",
    async () => {
      for (const view of ["story-create", "document-create"]) {
        const held = await show(page, view, "loading");
        const shape = held.locator("[data-design-choice-state=loading] > div");
        await shape.first().waitFor();
        const loading = await shape
          .first()
          .evaluate((node) => node.getBoundingClientRect().height);
        const dialog = await show(page, view, "nodefault");
        const card = dialog.locator("[data-design-choice]").last();
        await card.waitFor();
        await card.locator("img,svg,[data-slide]").first().waitFor();
        const real = await card.evaluate(
          (node) => node.getBoundingClientRect().height,
        );
        assert.ok(
          Math.abs(loading - real) < 1.5,
          `${view}: ${loading} ${real}`,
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
        const line = node
          .closest("[data-slot=story-template-source]")
          .querySelector("[data-slot=design-switch]");
        return [
          getComputedStyle(node).borderTopWidth,
          node.getBoundingClientRect().left,
          line.getBoundingClientRect().left,
        ];
      });
      assert.equal(width, "1px");
      assert.equal(left, edge);
    },
  );

  await check("A warning or a refusal draws the warning sign", async () => {
    for (const [view, state] of [
      ["story-create", "error"],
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
    "Field labels say what is open: choose when none is named, switch when one is",
    async () => {
      for (const [view, state, slot, label, trigger] of [
        [
          "story-props",
          "unnamed",
          "design-switch",
          "Choose a design",
          "No design chosen",
        ],
        [
          "story-props",
          "restricted",
          "design-switch",
          "Switch design",
          "Choose another design",
        ],
        [
          "document-props",
          "unnamed",
          "design-switch",
          "Choose a design",
          "No design chosen",
        ],
        ["diagram-props", "filled", "theme-choice", "Switch theme", null],
        [
          "diagram-props",
          "unnamed",
          "theme-choice",
          "Choose a theme",
          "No theme chosen",
        ],
        [
          "diagram-props",
          "restricted",
          "theme-choice",
          "Switch theme",
          "Choose another theme",
        ],
      ]) {
        const dialog = await show(page, view, state);
        const field = dialog.locator(`[data-slot=${slot}]`);
        await field.waitFor();
        assert.equal(await field.locator("label").innerText(), label);
        if (trigger)
          assert.equal(
            (await field.locator("[role=combobox]").innerText()).trim(),
            trigger,
            `${view} ${state}`,
          );
      }
    },
  );

  await check(
    "No design and no way to choose one: Properties says who to ask",
    async () => {
      const dialog = await show(page, "story-props", "empty");
      const none = dialog.locator("[data-slot=design-none]");
      await none.waitFor();
      assert.match(await none.innerText(), /Ask someone who manages designs\./);
      await none.locator("[data-slot=design-owners]").waitFor();
      const can = await show(page, "story-props", "none");
      const offered = can.locator("[data-slot=design-none]");
      await offered.waitFor();
      assert.doesNotMatch(await offered.innerText(), /Ask someone/);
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
      const trigger = switchField(dialog).getByRole("combobox");
      await trigger.focus();
      await page.keyboard.press("Enter");
      await page.getByRole("option", { name: /Summit/ }).click();
      await page.waitForFunction(() => window.__edits.length > 0);
      assert.equal(
        await dialog.locator("[data-design-state=loading]").count(),
        0,
      );
      await page.waitForFunction(
        () => document.activeElement?.getAttribute("role") === "combobox",
      );
      await page.waitForTimeout(300);
      assert.equal(
        await dialog.locator("[data-design-state=loading]").count(),
        0,
      );
    },
  );

  await check(
    "Arrival: Story Create's right column keeps its rows, and lists no placeholder until the design is known",
    async () => {
      for (const width of [1280, 390]) {
        const open = await openPage({
          width,
          height: width < 500 ? 844 : 900,
        });
        const rows = async (dialog) =>
          dialog.evaluate((node) => {
            // Reaching the Story segment can scroll the phone's window; the rows are what counts.
            for (const box of node.querySelectorAll("*"))
              if (box.scrollTop) box.scrollTop = 0;
            const y = (selector) =>
              node.querySelector(selector)?.getBoundingClientRect().top ?? null;
            return {
              preview: y("[data-slot=create-preview]"),
              list:
                y("[data-slot=story-placeholders-loading]") ??
                y("[data-slot=story-placeholders]"),
            };
          });
        const ready = await show(open.page, "story-create", "filled");
        await designCard(ready, "corporate").waitFor();
        await ready.locator("[data-placeholder]").first().waitFor();
        const filled = await rows(ready);
        for (const held of ["loading", "filled&reading=1"]) {
          const dialog = await show(open.page, "story-create", held);
          await dialog
            .locator("[data-slot=story-placeholders-loading]")
            .waitFor();
          assert.equal(await dialog.locator("[data-placeholder]").count(), 0);
          await dialog.getByText("Slides follow", { exact: true }).waitFor();
          assert.equal(
            await dialog.locator("[data-slot=story-slide-kind]").count(),
            0,
          );
          // Starters still being read are no reason to open the text by itself.
          assert.equal(
            await dialog
              .locator("[data-slot=create-preview]")
              .getAttribute("data-state"),
            "closed",
            held,
          );
          const shape = await rows(dialog);
          near(shape.list, filled.list, `${held} ${width} list`);
          near(shape.preview, filled.preview, `${held} ${width} what follows`);
        }
        // Opened meanwhile, the text does not guess at what the design will decide.
        const opened = await show(open.page, "story-create", "loading");
        await opened
          .locator("[data-slot=story-placeholders-loading]")
          .waitFor();
        await opened.locator("[data-slot=create-preview-toggle]").click();
        await opened.locator("[data-slot=preview-reading]").waitFor();
        assert.equal(
          await opened.locator("[data-slot=preview-yaml]").count(),
          0,
        );
        assert.equal(
          await opened.locator("[data-slot=preview-error]").count(),
          0,
        );
        // A starter whose text the design does not decide lists what it holds, while it reads.
        const other = await show(open.page, "story-create", "loading");
        await other
          .locator('[data-story-starter="walkthrough-with-detours"]')
          .click();
        await other.locator("[data-placeholder]").first().waitFor();
        await open.close();
      }
    },
  );

  await check(
    "The fold: each design card shows whole at scroll position 0, for both Create steps",
    async () => {
      const open = await openPage({ width: 1280, height: 900 });
      for (const view of ["story-create", "document-create"]) {
        for (const state of ["filled", "nodefault", "custom"]) {
          const dialog = await show(open.page, view, state);
          await dialog.locator("[data-design-choice]").first().waitFor();
          if (shots)
            await open.page.screenshot({
              path: `${shots}/fold--${view}--${state}.png`,
            });
          const seen = await dialog
            .locator("[data-design-choice]")
            .evaluateAll((cards) =>
              cards.map((card) => {
                let box = card.parentElement;
                while (
                  !["auto", "scroll"].includes(getComputedStyle(box).overflowY)
                )
                  box = box.parentElement;
                return {
                  scroll: box.scrollTop,
                  over:
                    card.getBoundingClientRect().bottom -
                    box.getBoundingClientRect().bottom,
                };
              }),
            );
          for (const { scroll, over } of seen) {
            assert.equal(scroll, 0, `${view} ${state}`);
            assert.ok(over <= 0, `${view} ${state}: ${over} px under the fold`);
          }
        }
      }
      await open.close();
    },
  );

  await check(
    "A design that cannot draw a starter: the card says why, it cannot be taken, and the choice moves",
    async () => {
      const starter = (dialog, id) =>
        dialog.locator(`[data-story-starter="${id}"]`);
      const dialog = await show(page, "story-create", "thin");
      await designCard(dialog, "corporate").waitFor();
      const walk = starter(dialog, "walkthrough-with-detours");
      await walk.click();
      assert.equal(await walk.getAttribute("aria-checked"), "true");
      await designCard(dialog, "summit").click();
      await walk.getByText("Not in this design").waitFor();
      await walk
        .getByText("This design has no Solution walkthrough kind.")
        .waitFor();
      assert.equal(await walk.getAttribute("aria-disabled"), "true");
      assert.equal(await walk.getAttribute("aria-checked"), "false");
      // The first it can draw takes over, and that is said.
      assert.equal(
        await starter(dialog, "linear-deck").getAttribute("aria-checked"),
        "true",
      );
      await dialog
        .locator("[role=status]")
        .filter({
          hasText:
            "This design cannot draw Walkthrough with detours. Linear deck selected.",
        })
        .waitFor({ state: "attached" });
      // Pressed, it says why; arrow keys pass over it.
      await walk.click({ force: true });
      assert.equal(await walk.getAttribute("aria-checked"), "false");
      await dialog
        .locator("[role=status]")
        .filter({ hasText: "This design has no Solution walkthrough kind." })
        .waitFor({ state: "attached" });
      const deck = starter(dialog, "linear-deck");
      await deck.focus();
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(60);
      assert.equal(
        await starter(dialog, "demo-story").getAttribute("aria-checked"),
        "true",
      );
      await starter(dialog, "linear-deck").click();
      // Create writes what the design can draw.
      await dialog.getByLabel(/Name/).fill("Thin story");
      await dialog
        .getByRole("button", { name: "Create story and open" })
        .click();
      await page.waitForFunction(() => window.__created.length > 0);
      assert.match(await createdText(page), /^template: summit$/m);
      assert.match(await createdText(page), /^kind: customer-pitch$/m);

      // The pick comes back with a design that can draw it.
      const back = await show(page, "story-create", "thin");
      await designCard(back, "corporate").waitFor();
      const again = starter(back, "walkthrough-with-detours");
      await again.click();
      await designCard(back, "summit").click();
      await again.getByText("Not in this design").waitFor();
      await designCard(back, "corporate").click();
      await page.waitForTimeout(60);
      assert.equal(await again.getAttribute("aria-checked"), "true");
      assert.equal(await again.getByText("Not in this design").count(), 0);

      // A design that can draw none: every card says so, and Create waits, with the reason shown.
      const bare = await show(page, "story-create", "bare");
      await designCard(bare, "corporate").waitFor();
      await designCard(bare, "summit").click();
      await bare.getByText("Not in this design").first().waitFor();
      assert.equal(await bare.getByText("Not in this design").count(), 3);
      await bare.getByLabel(/Name/).fill("Bare story");
      assert.ok(
        await bare
          .getByRole("button", { name: "Create story and open" })
          .isDisabled(),
      );
      await bare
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
          const refused = await show(open.page, "story-create", "thin", theme);
          await designCard(refused, "corporate").waitFor();
          await starter(refused, "walkthrough-with-detours").click();
          await designCard(refused, "summit").click();
          await refused.getByText("Not in this design").waitFor();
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

  await check("P2: Create's left column needs no scroll", async () => {
    const open = await openPage({ width: 1280, height: 900 });
    for (const view of ["story-create", "document-create"]) {
      const dialog = await show(open.page, view, "filled");
      const card = dialog.locator("[data-design-choice]").first();
      await card.waitFor();
      const fit = await card.evaluate((node) => {
        let box = node.parentElement;
        while (!["auto", "scroll"].includes(getComputedStyle(box).overflowY))
          box = box.parentElement;
        return { full: box.scrollHeight, shown: box.clientHeight };
      });
      assert.ok(fit.full <= fit.shown, `${view}: ${JSON.stringify(fit)}`);
    }
    await open.close();
  });

  await check(
    "P13: the Default badge stands beside the name, and the picture stays clean",
    async () => {
      for (const view of ["story-create", "document-create"]) {
        const dialog = await show(page, view, "filled");
        const card = dialog.locator("[data-design-choice][data-selected]");
        await card.waitFor();
        const seen = await card.evaluate((node) => {
          const badge = node
            .querySelector("[data-slot=design-choice-default]")
            .getBoundingClientRect();
          const name = node
            .querySelector("[data-slot=design-choice-name]")
            .getBoundingClientRect();
          const picture = node.querySelector("span").getBoundingClientRect();
          return {
            belowPicture: badge.top >= picture.bottom,
            beside: badge.left >= name.right && badge.top < name.bottom,
          };
        });
        assert.deepEqual(seen, { belowPicture: true, beside: true }, view);
      }
    },
  );

  await check(
    "P4: a long name leaves the chevron its size and place",
    async () => {
      const chevron = async (state) => {
        const dialog = await show(page, "story-props", state);
        await switchField(dialog).waitFor();
        return switchField(dialog)
          .getByRole("combobox")
          .evaluate((node) => {
            const svg = node.querySelector("svg").getBoundingClientRect();
            return {
              width: svg.width,
              fromEnd: node.getBoundingClientRect().right - svg.right,
            };
          });
      };
      const normal = await chevron("filled");
      const long = await chevron("long");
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
    "P7: Create's selected segment has Properties' shape in dark",
    async () => {
      const shadow = (node) => getComputedStyle(node).boxShadow;
      const props = await show(page, "story-props", "filled", "dark");
      const segment = props.locator(
        '[data-slot=segmented-field-segment][data-state="on"]',
      );
      await segment.waitFor();
      const wanted = await segment.evaluate(shadow);
      const create = await show(page, "story-create", "filled", "dark");
      const selected = create.getByRole("radio", {
        name: "Story",
        exact: true,
      });
      await create.getByRole("heading").first().click();
      assert.equal(await selected.evaluate(shadow), wanted);
      // A keyboard focus keeps its own ring.
      await selected.focus();
      await page.keyboard.press("ArrowLeft");
      await page.waitForTimeout(100);
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(100);
      const again = create.getByRole("radio", { name: "Story", exact: true });
      assert.equal(
        await again.evaluate((node) => node === document.activeElement),
        true,
      );
      const ring = await focusRing(page);
      assert.ok(ring.ok ?? ring.outline ?? ring, JSON.stringify(ring));
      assert.notEqual(await again.evaluate(shadow), wanted);
      // Light is as it was: its fill and shadow already read.
      const light = await show(page, "story-create", "filled", "light");
      await light.getByRole("heading").first().click();
      assert.ok(
        !(
          await light
            .getByRole("radio", { name: "Story", exact: true })
            .evaluate(shadow)
        ).includes("inset"),
      );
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
  const OFFERED_KINDS = [
    "solution-design",
    "reference-architecture",
    "product-description",
    "research",
    "customer-story",
    "blank",
  ];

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
          // Nothing kept: the first opening draws several designs' shape, as before.
          const cold = await openPage({
            width,
            height: width < 500 ? 844 : 900,
          });
          const first = await show(cold.page, view, "single&hold=1");
          await first.locator("[data-design-state=loading]").first().waitFor();
          await cold.page.waitForTimeout(200);
          const several = await windowBox(cold.page);
          assert.ok(
            several.height > after.height + 20,
            `${what}: nothing kept draws ${several.height} against ${after.height}`,
          );
          await cold.close();
        }
    },
  );

  await check(
    "P25: with no default kept, a phone's first card keeps no row for a badge",
    async () => {
      for (const view of ["story-create", "document-create"]) {
        const open = await openPage({ width: 390, height: 844 });
        const block = async (page, state) => {
          const dialog = await show(page, view, state);
          const choice = dialog.locator("[data-slot=design-choice]");
          await choice.waitFor();
          return choice;
        };
        const ready = await block(open.page, "nodefault");
        await ready.locator("[data-design-choice]").first().waitFor();
        await open.page.waitForTimeout(250);
        const drawn = await ready.evaluate(
          (node) => node.getBoundingClientRect().height,
        );
        const tab = await open.page.context().newPage();
        const held = await block(tab, "nodefault&hold=1");
        await held.locator("[data-design-choice-state=loading]").waitFor();
        await tab.waitForTimeout(250);
        const loading = await held.evaluate(
          (node) => node.getBoundingClientRect().height,
        );
        assert.ok(
          Math.abs(loading - drawn) < 0.5,
          `${view}: loading ${loading} against ${drawn}`,
        );
        await tab.close();
        await open.close();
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
    "F7: the line names a story's design as it is listed, not by its stored title",
    async () => {
      const dialog = await show(page, "story-props", "filled");
      const line = dialog.locator("[data-design-line]").first();
      await line.waitFor();
      assert.match(
        (await line.innerText()).replace(/\s+/g, " "),
        /Design Corporate 1\.4/,
      );
    },
  );

  await check(
    "Owner D: one design in Create is shown as information, a second makes it a choice",
    async () => {
      for (const [view, name, line] of [
        ["story-create", "corporate", /^template: corporate$/m],
        ["document-create", "plain", /^design: plain$/m],
      ]) {
        const dialog = await show(page, view, "single");
        const only = dialog.locator("[data-design-choice-only]");
        await only.waitFor();
        assert.equal(await only.getAttribute("data-design-choice"), name);
        assert.equal(await only.getByRole("radio").count(), 0, view);
        assert.equal(await only.getByText("Default").count(), 0, view);
        assert.equal(
          await dialog.locator("[data-slot=design-choice-default]").count(),
          0,
          view,
        );
        assert.equal(
          await dialog.locator("[data-slot=design-choice-note]").count(),
          0,
          view,
        );
        await only.locator("img,svg,[data-slide]").first().waitFor();
        assert.equal(await only.getAttribute("role"), "group");
        await dialog.getByLabel(/^Name/).fill("Quarterly");
        await dialog
          .getByRole("button", { name: /^Create/ })
          .last()
          .click();
        await page.waitForFunction(() => window.__created.length > 0);
        assert.match(await createdText(page), line);

        const several = await show(page, view, "filled");
        const cards = several.locator("[data-design-choice]");
        await cards.first().waitFor();
        assert.equal(
          await several
            .locator("[data-slot=design-choice] [role=radio]")
            .count(),
          2,
          view,
        );
        assert.equal(
          await several.locator("[data-slot=design-choice-default]").count(),
          1,
          view,
        );
      }
    },
  );

  await check(
    "Owner D: the count kept draws the one design's shape while Create reads",
    async () => {
      for (const view of ["story-create", "document-create"]) {
        const ready = await show(page, view, "single");
        await ready.locator("[data-design-choice-only]").waitFor();
        const box = await ready
          .locator("[data-design-choice-only]")
          .boundingBox();
        const held = await show(page, view, "single&hold=1");
        const shape = held.locator('[data-design-choice-state="loading"]');
        await shape.waitFor();
        assert.equal(await shape.locator("[role=radio]").count(), 0, view);
        const drawn = await shape.boundingBox();
        near(drawn.height, box.height, `${view} height`);
        near(drawn.y, box.y, `${view} top`);
      }
    },
  );

  await check(
    "Owner A: a design with no print look stays offered and says it prints plain",
    async () => {
      const dialog = await show(page, "document-create", "custom");
      const custom = designCard(dialog, "northwind-report");
      await custom.waitFor();
      const note = "PDF prints Plain for now.";
      assert.equal(
        await custom
          .locator("[data-slot=design-choice-print-note]")
          .innerText(),
        note,
      );
      assert.equal(await custom.getByRole("alert").count(), 0);
      const [noteHeight, noteLine] = await custom
        .locator("[data-slot=design-choice-print-note]")
        .evaluate((node) => [
          node.getBoundingClientRect().height,
          parseFloat(getComputedStyle(node).lineHeight),
        ]);
      assert.ok(noteHeight < noteLine * 1.5, `the note wraps: ${noteHeight}`);
      assert.equal(
        await designCard(dialog, "plain")
          .locator("[data-slot=design-choice-print-note]")
          .count(),
        0,
      );
      await custom.click();
      await dialog.getByLabel(/^Name/).fill("Report");
      await dialog
        .getByRole("button", { name: /^Create/ })
        .last()
        .click();
      await page.waitForFunction(() => window.__created.length > 0);
      assert.match(await createdText(page), /^design: northwind-report$/m);
      // Every design Atlas prints stays free of the note.
      const shown = await show(page, "document-create", "filled");
      await designCard(shown, "whitepaper").waitFor();
      assert.equal(
        await shown.locator("[data-slot=design-choice-print-note]").count(),
        0,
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
                  "[data-slot=story-template-source]",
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
      const dialog = await show(page, "document-create", "filled");
      await designCard(dialog, "whitepaper").waitFor();
      await dialog.locator('[data-document-kind="blank"]').click();
      const start = dialog.locator("[data-start-from=tpl-whitepaper]");
      await start.waitFor();
      const words = await dialog
        .locator("[data-slot=document-start-from], [role=radiogroup]")
        .last()
        .innerText();
      assert.match(words, /Whitepaper sample text/);
      assert.doesNotMatch(words, /Whitepaper\n/);
      for (const [kind, id, word] of [
        ["customer-story", "tpl-customer-story", /Customer story sample text/],
        [
          "solution-design",
          "tpl-solution-design",
          /Solution design sample text/,
        ],
      ]) {
        await dialog.locator(`[data-document-kind="${kind}"]`).click();
        await dialog.locator(`[data-start-from=${id}]`).waitFor();
        assert.match(await dialog.innerText(), word);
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
    "P14: every kind's note fits two lines, and every card stays above the fold",
    async () => {
      const open = await openPage({ width: 1280, height: 900 });
      const dialog = await show(open.page, "document-create", "filled");
      await designCard(dialog, "plain").waitFor();
      for (const kind of OFFERED_KINDS) {
        await dialog.locator(`[data-document-kind="${kind}"]`).click();
        await open.page.waitForTimeout(100);
        const seen = await dialog.evaluate((node) => {
          const cards = [...node.querySelectorAll("[data-design-choice]")];
          let box = cards[0].parentElement;
          while (!["auto", "scroll"].includes(getComputedStyle(box).overflowY))
            box = box.parentElement;
          const clip = box.getBoundingClientRect().bottom;
          return {
            over: Math.max(
              ...cards.map(
                (card) => card.getBoundingClientRect().bottom - clip,
              ),
            ),
            scroll: box.scrollTop,
          };
        });
        assert.equal(seen.scroll, 0, kind);
        assert.ok(seen.over <= 0, `${kind}: ${seen.over} px under the fold`);
        // Two lines, with room to spare: still two in a column 40 px narrower.
        const notes = await dialog
          .locator("[data-slot=document-kind-note]")
          .evaluateAll((lines) =>
            lines.map((line) => {
              const rowsOf = () => {
                const range = document.createRange();
                range.selectNodeContents(line);
                return new Set(
                  [...range.getClientRects()].map((rect) =>
                    Math.round(rect.top),
                  ),
                ).size;
              };
              const rows = rowsOf();
              const width = line.getBoundingClientRect().width;
              line.style.width = `${width - 40}px`;
              const narrower = rowsOf();
              line.style.width = "";
              return { rows, narrower, text: line.textContent };
            }),
          );
        for (const note of notes) {
          assert.ok(note.rows <= 2, `${kind}: ${note.rows} rows: ${note.text}`);
          assert.ok(
            note.narrower <= 2,
            `${kind}: ${note.narrower} rows when 40 px narrower: ${note.text}`,
          );
        }
        if (
          shots &&
          (kind === "customer-story" || kind === "reference-architecture")
        )
          await open.page.screenshot({
            path: `${shots}/document-create--kind-${kind}--light-1280.png`,
          });
      }
      await open.close();
    },
  );

  await check(
    "P15: Slides follow keeps its room, and says why, with no design chosen",
    async () => {
      const line = "The slide kinds come with the design.";
      for (const width of [1280, 390]) {
        const open = await openPage({ width, height: width < 500 ? 844 : 900 });
        const chipsAt = async (dialog) =>
          dialog.evaluate((node) => {
            for (const box of node.querySelectorAll("*"))
              if (box.scrollTop) box.scrollTop = 0;
            return (
              node
                .querySelector("[data-slot=story-placeholders]")
                ?.getBoundingClientRect().top ?? null
            );
          });
        for (const state of ["nodefault", "error", "empty"]) {
          const dialog = await show(open.page, "story-create", state);
          const waiting = dialog.locator(
            "[data-slot=story-slide-kind-waiting]",
          );
          await waiting.waitFor();
          await waiting.getByText(line, { exact: true }).waitFor();
          assert.equal(
            await dialog.locator("[data-slot=story-slide-kind]").count(),
            0,
            state,
          );
          if (state === "nodefault") {
            await dialog.locator("[data-placeholder]").first().waitFor();
            const before = await chipsAt(dialog);
            await designCard(dialog, "corporate").click();
            await dialog.locator("[data-slot=story-slide-kind]").waitFor();
            near(
              await chipsAt(dialog),
              before,
              `${width}: what is left to fill, as the design is chosen`,
            );
          }
          if (state === "empty") {
            assert.equal(
              await chipsAt(dialog),
              null,
              "no chips for a story with no design",
            );
            assert.equal(await dialog.locator("[data-placeholder]").count(), 0);
          }
        }
        await open.close();
      }
    },
  );

  await check("P16: the open text says which read it waits for", async () => {
    for (const [state, words] of [
      ["loading", "Reading designs…"],
      ["filled&reading=1", "Reading starters…"],
    ]) {
      const dialog = await show(page, "story-create", state);
      await dialog.locator("[data-slot=create-preview-toggle]").click();
      const reading = dialog.locator("[data-slot=preview-reading]");
      await reading.waitFor();
      assert.equal((await reading.innerText()).trim(), words, state);
    }
    if (shots)
      for (const [theme, width] of [
        ["light", 1280],
        ["dark", 1280],
        ["light", 390],
      ]) {
        const open = await openPage({
          width,
          height: width < 500 ? 844 : 900,
        });
        const dialog = await show(open.page, "story-create", "loading", theme);
        await dialog.locator("[data-slot=create-preview-toggle]").click();
        const reading = dialog.locator("[data-slot=preview-reading]");
        await reading.waitFor();
        await reading.scrollIntoViewIfNeeded();
        await open.page.screenshot({
          path: `${shots}/story-create--preview-reading--${theme}-${width}.png`,
        });
        await open.close();
      }
  });

  await check(
    "P17: a slide kind's words wrap whole inside the list",
    async () => {
      for (const width of [1280, 390]) {
        const open = await openPage({ width, height: width < 500 ? 844 : 900 });
        const dialog = await show(open.page, "story-create", "filled");
        const kinds = dialog.locator("[data-slide-kind]");
        await kinds.first().waitFor();
        const seen = await kinds.evaluateAll((radios) =>
          radios.map((radio) => {
            const row = radio.parentElement;
            const clipped = [...row.querySelectorAll("*")].filter(
              (node) =>
                node.scrollWidth > node.clientWidth + 1 &&
                getComputedStyle(node).overflow !== "visible",
            );
            const list = row.parentElement;
            const words = row.querySelector("label > span:last-child");
            const box = words.getBoundingClientRect();
            return {
              clipped: clipped.length,
              listHeight: list.getBoundingClientRect().height,
              past: box.right - row.getBoundingClientRect().right,
              rows: Math.round(
                box.height / parseFloat(getComputedStyle(words).lineHeight),
              ),
              fontSize: getComputedStyle(words).fontSize,
            };
          }),
        );
        for (const row of seen) {
          assert.equal(row.clipped, 0, `${width}: ${JSON.stringify(row)}`);
          assert.ok(row.past <= 1, `${width}: ${JSON.stringify(row)}`);
          // The room P26 sized: 180 px wide, 160 on a phone.
          assert.ok(
            row.listHeight <= (width > 820 ? 180 : 160),
            `${width}: ${row.listHeight}`,
          );
          assert.equal(row.fontSize, seen[0].fontSize);
        }
        assert.ok(
          seen.some((row) => row.rows > 1),
          `${width}: the longest words take a second row`,
        );
        await open.close();
      }
    },
  );

  await check("P19: the default first, then by label", async () => {
    for (const [view, wanted] of [
      ["story-create", ["corporate", "alpha", "zulu"]],
      ["document-create", ["plain", "alpha", "zulu"]],
    ]) {
      const dialog = await show(page, view, "unsorted");
      await designCard(dialog, wanted[0]).waitFor();
      assert.deepEqual(
        await dialog
          .locator("[data-design-choice]")
          .evaluateAll((cards) =>
            cards.map((card) => card.getAttribute("data-design-choice")),
          ),
        wanted,
        view,
      );
    }
  });

  /**
   * Whether the last `rows` px above a scroller's edge show nothing of what it holds: the band as
   * drawn and the band with the scroller unseen are the same pixels.
   */
  const bandShowsNothing = async (page, scroller, rows = 3) => {
    // The edge as far as it is in view: a scroller inside another is clipped by it as well, up to
    // the window itself (the page under it is locked, and holds nothing of it).
    const box = await scroller.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      let top = 0;
      let bottom = innerHeight;
      for (let up = node.parentElement; up; up = up.parentElement) {
        if (getComputedStyle(up).overflowY !== "visible") {
          const outer = up.getBoundingClientRect();
          top = Math.max(top, outer.top);
          bottom = Math.min(bottom, outer.bottom);
        }
        if (up.getAttribute("role") === "dialog") break;
      }
      return { x: rect.x, width: rect.width, edge: rect.bottom, top, bottom };
    });
    if (box.edge > box.bottom || box.edge - rows < box.top) return true;
    const clip = {
      x: Math.ceil(box.x),
      y: Math.floor(box.edge) - rows,
      width: Math.floor(box.width) - 1,
      height: rows,
    };
    const drawn = await page.screenshot({ clip });
    await scroller.evaluate((node) => {
      node.style.opacity = "0";
    });
    const bare = await page.screenshot({ clip });
    await scroller.evaluate((node) => {
      node.style.opacity = "";
    });
    return drawn.equals(bare);
  };

  /**
   * The same at every place the scroller can rest while more is below: one rest may happen to put
   * the gap between two lines at the edge, so it is moved through a line's height, 2 px at a time,
   * and set back where it was.
   */
  const edgeShowsNothing = async (page, scroller) => {
    const start = await scroller.evaluate((node) => node.scrollTop);
    const failed = [];
    for (let offset = 0; offset <= 24; offset += 2) {
      const rest = await scroller.evaluate(async (node, to) => {
        node.scrollTop = to;
        await new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        );
        return {
          at: node.scrollTop,
          marked: node.hasAttribute("data-more-below"),
        };
      }, start + offset);
      if (!rest.marked) break;
      if (!(await bandShowsNothing(page, scroller))) failed.push(rest.at);
    }
    await scroller.evaluate(async (node, to) => {
      node.scrollTop = to;
      await new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      );
    }, start);
    return failed.length === 0;
  };

  await check("P20: nothing shows as a sliver at Create's fold", async () => {
    const problems = [];
    // Which scrollers ran on somewhere: Create's column and the slide kinds' list must both.
    const faded = new Set();
    for (const [width, height] of [
      [1280, 900],
      [1280, 800],
      [390, 844],
    ]) {
      const open = await openPage({ width, height });
      for (const [view, state] of [
        ["story-create", "filled"],
        ["story-create", "single"],
        ["story-create", "nodefault"],
        ["document-create", "filled"],
        ["document-create", "single"],
        ["document-create", "custom"],
        ["story-create", "custom"],
      ]) {
        const dialog = await show(open.page, view, state);
        await dialog.locator("[data-design-choice]").first().waitFor();
        await open.page.waitForLoadState("networkidle");
        await open.page.waitForTimeout(250);
        // Where more is below, the edge fades: its last pixels show nothing of a row (P20, P24).
        for (const scroller of await dialog
          .locator("[data-more-below]")
          .all()) {
          faded.add(
            await scroller.evaluate(
              (node) => node.dataset.slot ?? node.getAttribute("role"),
            ),
          );
          if (!(await edgeShowsNothing(open.page, scroller)))
            problems.push(
              `${view} ${state} ${width}x${height}: ${await scroller.evaluate((node) => node.dataset.slot ?? node.getAttribute("role") ?? node.tagName)} shows a row at its edge`,
            );
        }
        // Wide, Create's own column scrolls; while more is below it is marked, and so it fades.
        if (width > 820) {
          const column = await dialog
            .locator("[data-slot=create-fields]")
            .evaluate((node) => ({
              more: node.scrollTop + node.clientHeight < node.scrollHeight - 1,
              marked: node.hasAttribute("data-more-below"),
            }));
          if (column.more !== column.marked)
            problems.push(
              `${view} ${state} ${width}x${height}: column ${JSON.stringify(column)}`,
            );
        }
        const cut = await dialog.evaluate((node) => {
          const found = [];
          for (const item of node.querySelectorAll(
            "[data-placeholder],[data-design-choice],[data-slide-kind],[data-start-from],[data-document-kind],[data-story-starter],button,input,label,p,h2,h3",
          )) {
            let box = item.parentElement;
            while (box && box !== node) {
              if (["auto", "scroll"].includes(getComputedStyle(box).overflowY))
                break;
              box = box.parentElement;
            }
            if (!box || box.hasAttribute("data-more-below")) continue;
            const clip = box.getBoundingClientRect();
            const rect = item.getBoundingClientRect();
            if (rect.height === 0) continue;
            const shown =
              Math.min(rect.bottom, clip.bottom) - Math.max(rect.top, clip.top);
            if (shown > 0 && shown < Math.min(rect.height, 10))
              found.push(
                `${item.tagName} ${(item.textContent ?? "").slice(0, 24)}: ${shown}`,
              );
          }
          // A line of words cut through, even under whole ones: the slide kinds' own short list
          // scrolls in place and keeps its cue.
          const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
          while (walker.nextNode()) {
            const text = walker.currentNode;
            if (!text.textContent.trim()) continue;
            let box = text.parentElement;
            while (box && box !== node) {
              if (["auto", "scroll"].includes(getComputedStyle(box).overflowY))
                break;
              box = box.parentElement;
            }
            if (
              !box ||
              box === node ||
              box.clientHeight < 200 ||
              box.hasAttribute("data-more-below")
            )
              continue;
            const clip = box.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(text);
            for (const line of range.getClientRects()) {
              const shown =
                Math.min(line.bottom, clip.bottom) -
                Math.max(line.top, clip.top);
              if (shown > 0 && shown < line.height - 1)
                found.push(
                  `line of ${text.textContent.trim().slice(0, 24)}: ${shown} of ${line.height}`,
                );
            }
          }
          return found;
        });
        problems.push(
          ...cut.map((line) => `${view} ${state} ${width}x${height}: ${line}`),
        );
      }
      await open.close();
    }
    assert.deepEqual(problems, []);
    assert.deepEqual([...faded].sort(), ["create-fields", "radiogroup"]);
  });

  await check(
    "P24: the slide kinds' edge fades where the list runs on, and the hint stands apart",
    async () => {
      for (const [width, theme] of [
        [1280, "light"],
        [1280, "dark"],
        [390, "light"],
      ]) {
        const open = await openPage({ width, height: width < 500 ? 844 : 900 });
        const dialog = await show(open.page, "story-create", "filled", theme);
        const list = dialog.locator(
          "[data-slot=story-slide-kind] [role=radiogroup]",
        );
        await list.locator("[data-slide-kind]").first().waitFor();
        // Wide, the list may stand under the column's own edge: the column scrolls it into view.
        await list.evaluate((node) =>
          node.parentElement.scrollIntoView({ block: "nearest" }),
        );
        await open.page.waitForTimeout(250);
        const what = `${width} ${theme}`;
        const shape = await list.evaluate((node) => ({
          more: node.scrollTop + node.clientHeight < node.scrollHeight - 1,
          marked: node.hasAttribute("data-more-below"),
          mask: getComputedStyle(node).maskImage,
          gap:
            node
              .closest("[data-slot=story-slide-kind]")
              .querySelector("[data-slot=story-slide-kind-hint]")
              .getBoundingClientRect().top -
            node.getBoundingClientRect().bottom,
        }));
        assert.ok(
          shape.more,
          `${what}: the list runs on (${JSON.stringify(shape)})`,
        );
        assert.ok(shape.marked, `${what}: ${JSON.stringify(shape)}`);
        assert.ok(
          await edgeShowsNothing(open.page, list),
          `${what}: a row shows cut at the list's edge`,
        );
        assert.ok(
          shape.gap >= 10,
          `${what}: the hint is ${shape.gap} px under the edge`,
        );
        if (shots && theme === "light")
          await list.screenshot({
            path: `${shots}/story-create--slide-kinds-edge--${theme}-${width}.png`,
          });
        // At its end nothing is below: nothing fades, and its last row shows whole.
        const end = await list.evaluate(async (node) => {
          node.scrollTop = node.scrollHeight;
          await new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          );
          const bottom = node.lastElementChild.getBoundingClientRect().bottom;
          return {
            marked: node.hasAttribute("data-more-below"),
            mask: getComputedStyle(node).maskImage,
            under: node.getBoundingClientRect().bottom - bottom,
          };
        });
        assert.equal(end.marked, false, `${what}: ${JSON.stringify(end)}`);
        assert.equal(end.mask, "none", `${what}: ${JSON.stringify(end)}`);
        assert.ok(end.under >= 0, `${what}: ${JSON.stringify(end)}`);
        assert.deepEqual(open.errors, []);
        await open.close();
      }
    },
  );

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

  /**
   * DG-329 P33: how strongly a list's last line shows against a whole one. For the first
   * description line and the last one the fade lets show (its glyphs start above the fade's clear
   * end), the mean over the glyph band's pixel rows of each row's strongest contrast with the
   * ground, as drawn.
   */
  const lastLineInk = async (page, list) => {
    await list.evaluate((node) =>
      node.parentElement.scrollIntoView({ block: "nearest" }),
    );
    await page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        ),
    );
    const found = await list.evaluate((node) => {
      node.scrollTop = 0;
      const box = node.getBoundingClientRect();
      const lines = [];
      for (const part of node.querySelectorAll("[data-edge-words]")) {
        const range = document.createRange();
        range.selectNodeContents(part);
        for (const rect of range.getClientRects())
          if (
            !lines.some((seen) => Math.abs(seen.top - rect.top) < 1) &&
            rect.width > 0
          )
            lines.push({
              left: rect.left,
              right: rect.right,
              top: rect.top,
              bottom: rect.bottom,
            });
      }
      lines.sort((a, b) => a.top - b.top);
      const clear = box.bottom - 4;
      const seen = lines.filter(
        (line) => line.top + (line.bottom - line.top) / 4 < clear,
      );
      return {
        clip: {
          x: Math.floor(box.left),
          y: Math.floor(box.top),
          width: Math.ceil(box.width),
          height: Math.ceil(box.height),
        },
        first: seen[0],
        last: seen.at(-1),
      };
    });
    const png = await page.screenshot({ clip: found.clip });
    return page.evaluate(
      async ({ data, clip, first, last }) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const scale = image.naturalWidth / clip.width;
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(image, 0, 0);
        const lum = (r, g, b) => {
          const f = (v) => {
            v /= 255;
            return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
        };
        const ink = (line) => {
          const quarter = (line.bottom - line.top) / 4;
          const x0 = Math.max(0, Math.round((line.left - clip.x) * scale));
          const x1 = Math.min(
            canvas.width,
            Math.round((line.right - clip.x) * scale),
          );
          const y0 = Math.round((line.top + quarter - clip.y) * scale);
          const y1 = Math.round((line.bottom - quarter - clip.y) * scale);
          const strongest = [];
          for (let y = y0; y < y1 && y < canvas.height; y += 1) {
            const row = ctx.getImageData(x0, y, x1 - x0, 1).data;
            const values = [];
            for (let i = 0; i < row.length; i += 4)
              values.push(lum(row[i], row[i + 1], row[i + 2]));
            const ground = [...values].sort((a, b) => a - b)[
              Math.floor(values.length / 2)
            ];
            let most = 1;
            for (const value of values) {
              const [hi, lo] =
                value > ground ? [value, ground] : [ground, value];
              most = Math.max(most, (hi + 0.05) / (lo + 0.05));
            }
            strongest.push(most);
          }
          return (
            strongest.reduce((sum, value) => sum + value, 0) /
            Math.max(1, strongest.length)
          );
        };
        return {
          whole: ink(first),
          last: ink(last),
          lines: [first, last].map((line) => Math.round(line.top - clip.y)),
        };
      },
      { data: png.toString("base64"), ...found },
    );
  };

  // In a slide kinds list's own measure, from its top at rest: where its edge falls among the
  // rows, and where the hint below it stands in the whole field.
  const kindsEdge = (node) => {
    // Given the loading field, its list.
    if (node.matches("[data-slot^=story-slide-kind]"))
      node = node.querySelector("[data-slide-kinds-list]");
    node.scrollTop = 0;
    const top = node.getBoundingClientRect().top;
    const lines = (parts) =>
      parts.flatMap((span) => {
        const range = document.createRange();
        range.selectNodeContents(span);
        return [...range.getClientRects()].map((line) => [
          line.top - top,
          line.bottom - top,
        ]);
      });
    const field = node.closest("[data-slot^=story-slide-kind]");
    const hint = field
      .querySelector("[data-slot=story-slide-kind-hint]")
      .getBoundingClientRect();
    const box = node.getBoundingClientRect();
    const fieldBox = field.getBoundingClientRect();
    // What follows the field: the next part of the column, wherever the field sits in it.
    let next = field;
    while (next && !next.nextElementSibling) next = next.parentElement;
    const after = next?.nextElementSibling?.getBoundingClientRect();
    return {
      edge: node.clientHeight,
      // The room the slot keeps: the list's own, less its -m-1 at both ends.
      room:
        field.querySelector("[data-slide-kinds-slot]").getBoundingClientRect()
          .height + 8,
      more: node.scrollHeight > node.clientHeight + 1,
      field: fieldBox.height,
      hint: hint.top - fieldBox.top,
      // P34: the hint under the list's foot, and the room left under the hint.
      toHint: hint.top - box.bottom,
      underHint: fieldBox.bottom - hint.bottom,
      toNext: after ? after.top - hint.bottom : null,
      rows: [...node.children].map((row) => {
        const box = row.getBoundingClientRect();
        return {
          top: box.top - top,
          bottom: box.bottom - top,
          name: lines([...row.querySelectorAll("[data-edge-name]")]),
          words: lines([...row.querySelectorAll("[data-edge-words]")]),
        };
      }),
    };
  };
  // The fade is the edge's last rem: its middle must fall on a line of the cut row's description,
  // and that row's name must stand clear above it.
  const edgeInWords = (shape, what) => {
    assert.ok(shape.more, `${what}: the list runs on`);
    // It may end short of its room, by a line at most.
    assert.ok(
      shape.edge <= shape.room + 0.5 && shape.edge >= shape.room - 22,
      `${what}: the list ends at ${shape.edge} in a room of ${shape.room}`,
    );
    // P33: the fade's middle is 10 px above the edge (opaque 16 px up, clear 4 px up).
    const middle = shape.edge - 10;
    const cut = shape.rows.findLast((row) => row.top < shape.edge - 4);
    assert.ok(
      cut && cut.bottom >= shape.edge - 0.5,
      `${what}: the edge falls between rows (${JSON.stringify(shape)})`,
    );
    assert.ok(
      cut.name.at(-1)[1] <= middle,
      `${what}: the name of the row at the edge fades (${JSON.stringify(cut)}, edge ${shape.edge})`,
    );
    // On a line's glyphs (the middle half of its box); a list kept at its room may also have it in
    // the leading over them, where the glyphs below the middle still fade.
    const kept = shape.edge >= shape.room - 0.5;
    assert.ok(
      cut.words.some(([top, bottom]) => {
        const quarter = (bottom - top) / 4;
        return (
          (kept ? top : top + quarter) <= middle && middle <= bottom - quarter
        );
      }),
      `${what}: the fade falls on no line's glyphs (${JSON.stringify(cut)}, edge ${shape.edge})`,
    );
    // P34: the hint stands under the list's foot as it does at full room; the room the list leaves
    // goes under the hint.
    assert.ok(
      Math.abs(shape.toHint - 12) <= 1,
      `${what}: the hint is ${shape.toHint} px under the list (12 at full room)`,
    );
    assert.ok(
      Math.abs(shape.underHint - (shape.room - shape.edge)) <= 1,
      `${what}: ${shape.underHint} px under the hint for a list ${shape.room - shape.edge} px short`,
    );
  };

  await check(
    "P26, P28: the slide kinds' edge lands in a row's words at every width, and the hint keeps its place",
    async () => {
      for (const [width, height] of [
        [1280, 900],
        [1024, 768],
        [1023, 768],
        [950, 768],
        [945, 768],
        [940, 768],
        [900, 768],
        [840, 768],
        [820, 768],
        // Narrower than Create's two columns, where a row's words take one line or two.
        [585, 844],
        [480, 844],
        [430, 932],
        [412, 915],
        [400, 844],
        [390, 844],
      ])
        for (const theme of ["light", "dark"]) {
          const what = `${width} ${theme}`;
          const open = await openPage({ width, height });
          const dialog = await show(open.page, "story-create", "filled", theme);
          const list = dialog.locator(
            "[data-slot=story-slide-kind] [role=radiogroup]",
          );
          await list.locator("[data-slide-kind]").first().waitFor();
          await open.page.waitForTimeout(250);
          const shape = await list.evaluate(kindsEdge);
          console.log(
            `measure - slide kinds ${what}: edge ${shape.edge} in ${shape.room}, field ${shape.field}, hint at ${shape.hint}, list to hint ${shape.toHint}, hint to next ${shape.toNext}`,
          );
          // P33: where the list keeps its room by fading its last line (820 to 940 px), that line
          // reads as fading: its glyphs stand at well under the contrast of a whole line.
          if (width >= 820 && width <= 940) {
            const ink = await lastLineInk(open.page, list);
            console.log(
              `measure - slide kinds ${what}: last line ink ${ink.last.toFixed(2)} against ${ink.whole.toFixed(2)} (${JSON.stringify(ink.lines)})`,
            );
            assert.ok(
              ink.last < ink.whole * 0.8,
              `${what}: the last line shows ${ink.last.toFixed(2)}:1 against ${ink.whole.toFixed(2)}:1 for a whole line`,
            );
          }
          edgeInWords(shape, what);
          if (shots) {
            // P34: in context, with its hint and the start of what follows the field.
            const clip = await list.evaluate((node) => {
              const field = node.closest("[data-slot=story-slide-kind]");
              field.scrollIntoView({ block: "center" });
              const box = field.getBoundingClientRect();
              return {
                x: Math.max(0, box.x - 12),
                y: Math.max(0, box.y - 12),
                width: box.width + 24,
                height: box.height + 64,
              };
            });
            await open.page.waitForTimeout(150);
            await open.page.screenshot({
              clip,
              path: `${shots}/story-create--slide-kinds-fade--${theme}-${width}.png`,
            });
          }
          // While the design is read, the shape's edge lands in its lines too, and the field
          // and its hint stand where the list's do.
          const loading = await show(
            open.page,
            "story-create",
            "loading",
            theme,
          );
          const shell = loading.locator("[data-slot=story-slide-kind-loading]");
          await shell.waitFor();
          await open.page.waitForTimeout(250);
          const held = await shell.evaluate(kindsEdge);
          edgeInWords(held, `${what} loading`);
          near(held.field, shape.field, `${what}: the loading field`);
          near(held.room, shape.room, `${what}: the loading room`);
          // P34: the shape ends where the kinds will, so its hint stands where theirs does.
          near(held.edge, shape.edge, `${what}: the loading edge`);
          near(held.hint, shape.hint, `${what}: the loading hint`);
          assert.deepEqual(open.errors, []);
          await open.close();
        }
      // Between the widths named, every few pixels: the rows rewrap, and the edge follows.
      const open = await openPage({ width: 1280, height: 900 });
      const dialog = await show(open.page, "story-create", "filled");
      const list = dialog.locator(
        "[data-slot=story-slide-kind] [role=radiogroup]",
      );
      await list.locator("[data-slide-kind]").first().waitFor();
      const edges = new Map();
      for (let width = 1280; width >= 360; width -= 5) {
        await open.page.setViewportSize({ width, height: 900 });
        await open.page.evaluate(
          () =>
            new Promise((done) =>
              requestAnimationFrame(() => requestAnimationFrame(done)),
            ),
        );
        const shape = await list.evaluate(kindsEdge);
        edgeInWords(shape, `${width} swept`);
        edges.set(shape.edge, [...(edges.get(shape.edge) ?? []), width]);
      }
      console.log(
        `measure - slide kinds swept: ${[...edges].map(([edge, widths]) => `edge ${edge} at ${Math.min(...widths)}-${Math.max(...widths)}`).join(", ")}`,
      );
      assert.deepEqual(open.errors, []);
      await open.close();
    },
  );

  await check(
    "P34: the slide kinds' hint does not move when the kinds replace their loading shape",
    async () => {
      for (const width of [
        1280, 950, 945, 900, 820, 585, 480, 430, 412, 400, 390,
      ]) {
        const open = await openPage({
          width,
          height: width < 500 ? 844 : 768,
        });
        const at = async (state, field) => {
          const dialog = await show(open.page, "story-create", state);
          const shown = dialog.locator(field);
          await shown.locator("[data-edge-words]").first().waitFor();
          await open.page.waitForTimeout(250);
          return shown.evaluate((node) => {
            const list = node.querySelector("[data-slide-kinds-list]");
            const hint = node
              .querySelector("[data-slot=story-slide-kind-hint]")
              .getBoundingClientRect();
            const box = node.getBoundingClientRect();
            return {
              edge: list.clientHeight,
              hint: hint.top - box.top,
              field: box.height,
            };
          });
        };
        const loading = await at(
          "loading",
          "[data-slot=story-slide-kind-loading]",
        );
        const loaded = await at("filled", "[data-slot=story-slide-kind]");
        // P36: and before any design is read (the starters still coming), the shipped design's
        // shape stands where the kinds will.
        const unread = [1280, 950, 945, 430, 412, 390].includes(width)
          ? await at("filled&reading=1", "[data-slot=story-slide-kind-loading]")
          : null;
        console.log(
          `measure - slide kinds ${width}: loading edge ${loading.edge}, hint ${loading.hint}; loaded edge ${loaded.edge}, hint ${loaded.hint}${unread ? `; unread edge ${unread.edge}, hint ${unread.hint}` : ""}`,
        );
        for (const [what, shape] of [
          ["the design's shape", loading],
          ["the unread shape", unread],
        ]) {
          if (!shape) continue;
          assert.ok(
            Math.abs(shape.hint - loaded.hint) <= 1,
            `${width}: from ${what}, the hint moves ${loaded.hint - shape.hint} px as the kinds come (${JSON.stringify({ shape, loaded })})`,
          );
          near(shape.field, loaded.field, `${width}: ${what}'s field`);
        }
        if (shots && (width === 1280 || width === 390)) {
          // The loading shape itself, in both themes: one bar per line, with gaps between lines.
          for (const [state, picture] of [
            ["loading", "loading"],
            ["filled&reading=1", "unread"],
          ])
            for (const theme of ["light", "dark"]) {
              const dialog = await show(
                open.page,
                "story-create",
                state,
                theme,
              );
              const field = dialog.locator(
                "[data-slot=story-slide-kind-loading]",
              );
              await field.locator("[data-edge-words]").first().waitFor();
              await field.scrollIntoViewIfNeeded();
              await open.page.waitForTimeout(250);
              const box = await field.boundingBox();
              await open.page.screenshot({
                clip: {
                  x: Math.max(0, box.x - 12),
                  y: Math.max(0, box.y - 12),
                  width: box.width + 24,
                  height: box.height + 24,
                },
                path: `${shots}/story-create--slide-kinds-${picture}--${theme}-${width}.png`,
              });
            }
        }
        assert.deepEqual(open.errors, []);
        await open.close();
      }
    },
  );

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
            ["story-props", "pinned&changes=1&summary=long", false],
            ["document-props", "pinned&changes=8", true],
            ["document-props", "pinned&changes=10", true],
          ],
        ],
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
            assert.ok(
              seen.on,
              `${what}: the fade's middle, ${seen.middle} px down, falls on no line of text (${JSON.stringify(seen.near)})`,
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
              const dialog = await show(open.page, view, state, theme);
              if (state === "loading") await open.page.waitForTimeout(150);
              else await open.page.waitForLoadState("networkidle");
              await dialog
                .locator("img,svg,[data-slide]")
                .first()
                .waitFor({ timeout: 2000 })
                .catch(() => undefined);
              // The fold as a person first meets it, before anything is scrolled.
              if (shots && view.endsWith("-create") && state !== "long")
                await open.page.screenshot({
                  path: `${shots}/${view}--top-${state}--${theme}-${width}.png`,
                });
              // The choice itself, as a person gets there: the window's body scrolls, its header
              // and footer stay. `scrollIntoView` would scroll the clipped dialog itself as well.
              await dialog
                .locator("[data-slot=design-choice]")
                .evaluate(
                  (node) => {
                    let box = node.parentElement;
                    while (
                      box &&
                      !["auto", "scroll"].includes(
                        getComputedStyle(box).overflowY,
                      )
                    )
                      box = box.parentElement;
                    if (!box) return;
                    box.scrollTop +=
                      node.getBoundingClientRect().top -
                      box.getBoundingClientRect().top;
                  },
                  undefined,
                  { timeout: 500 },
                )
                .catch(() => undefined);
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
            const trigger = switchField(dialog).locator("[role=combobox]");
            await trigger.click();
            await open.page.getByRole("option").first().waitFor();
            await open.page.waitForTimeout(250);
            await save(`${view}--open-select`);
            await open.page.keyboard.press("Escape");
            await open.page.waitForTimeout(250);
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
            // Focus by keyboard: the chosen card's radio, then a segment, then the switch.
            const dialog = await show(
              open.page,
              "story-create",
              "filled",
              theme,
            );
            const radio = designCard(dialog, "corporate").getByRole("radio");
            await radio.waitFor();
            await radio.focus();
            await open.page.keyboard.press("ArrowRight");
            await reveal(dialog.locator("[data-design-choice][data-selected]"));
            await open.page.waitForTimeout(200);
            await save("story-create--focus-card");
            const props = await show(open.page, "story-props", "pinned", theme);
            const pin = props.getByRole("radio", { name: "Pin 1.0" });
            await pin.waitFor();
            await pin.focus();
            await open.page.keyboard.press("Tab");
            await open.page.keyboard.press("Shift+Tab");
            await reveal(pin);
            await open.page.waitForTimeout(200);
            await save("story-props--focus-segment");
            const field = switchField(props).locator("[role=combobox]");
            await field.focus();
            await open.page.keyboard.press("Tab");
            await open.page.keyboard.press("Shift+Tab");
            await reveal(field);
            await open.page.waitForTimeout(200);
            await save("story-props--focus-switch");
            await open.page.keyboard.press("Enter");
            await open.page.getByRole("option").first().waitFor();
            await open.page.waitForTimeout(250);
            await save("story-props--keyboard-select");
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
