/* DG-93 D4a browser proof: the catalog entry page's "Use in" row and the tile snippet.
 * Read-only: it writes nothing to workspace/ or catalog/. Run from the root of a checkout
 * with a dev server on URL:
 *   URL=http://localhost:5531 OUT=docs/findings/2026-10-05-dg93-catalog/ node tests/catalog-use-in.mjs
 *
 * For a capability entry, a connectivity entry, a protocol and an entry with no usableIn it asserts,
 * in light and dark at 1440 px: the "Use in" row, the snippet forms, no horizontal overflow and no
 * console errors; it saves a screenshot of each.
 */
/* global localStorage, document, process, console, getComputedStyle */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";
import {
  THEME_PREFERENCE_KEY,
  packFixture,
  themeValue,
} from "./pack-values.mjs";
const packSample = packFixture("starters.json");

const base = process.env.URL ?? "http://localhost:5531";
const out = process.env.OUT ?? "docs/findings/2026-10-05-dg93-catalog/";
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const failures = [];

const CASES = [
  {
    id: "capability",
    entry: packSample.catalog.capability,
    title: "Analytics apps",
    useIn: ["marketecture", "architecture"],
    snippets: [
      {
        name: "YAML snippet (architecture node)",
        text: `- id: analytics-apps\n  ref: catalog/${packSample.catalog.capability}\n`,
      },
      {
        name: "YAML snippet (marketecture tile)",
        text: `- id: analytics-apps\n  ref: catalog/${packSample.catalog.capability}\n  label: Analytics apps\n`,
      },
    ],
  },
  {
    id: "connectivity",
    entry: "connectivity/sources/rdbms",
    title: "Relational databases",
    useIn: ["marketecture", "architecture"],
    snippets: [
      {
        name: "YAML snippet (architecture node)",
        text: "- id: rdbms\n  ref: catalog/connectivity/sources/rdbms\n",
      },
      {
        name: "YAML snippet (marketecture tile)",
        text: "- id: rdbms\n  ref: catalog/connectivity/sources/rdbms\n  label: RDBMS\n",
      },
    ],
  },
  {
    id: "protocol",
    entry: "generic/protocols/security/tls",
    title: "TLS",
    useIn: ["architecture", "sequence"],
    snippets: [
      {
        name: "YAML snippet",
        text: "- id: tls\n  ref: catalog/generic/protocols/security/tls\n",
      },
    ],
  },
  {
    id: "no-usable-in",
    entry: "aws/compute/lambda",
    title: "AWS Lambda",
    useIn: null,
    snippets: [
      {
        name: "YAML snippet",
        text: "- id: lambda\n  ref: catalog/aws/compute/lambda\n",
      },
    ],
  },
];

for (const theme of ["light", "dark"]) {
  for (const c of CASES) {
    const label = `${c.id} ${theme} 1440`;
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    await context.addInitScript(
      ([key, value]) => localStorage.setItem(key, value),
      [THEME_PREFERENCE_KEY, themeValue(theme)],
    );
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    const problems = [];
    page.on("console", (m) => {
      if (m.type() === "error" && !/Failed to load resource/.test(m.text()))
        problems.push(m.text());
    });
    page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
    try {
      await page.goto(`${base}/#catalog/${c.entry}`);
      const view = page.locator('[data-slot="entry-view"]');
      await view.waitFor();
      assert.equal(
        await page.evaluate(() =>
          document.documentElement.getAttribute("data-theme"),
        ),
        themeValue(theme),
        "the requested theme is applied",
      );
      const reference = view.locator('[data-slot="preview-reference"]');
      await reference.waitFor();
      assert.match(
        await reference.innerText(),
        new RegExp(`catalog/${c.entry}$`),
      );
      const row = view.locator('[data-slot="entry-use-in"]');
      await row.waitFor();
      const rowText = (await row.innerText()).replace(/\s+/g, " ").trim();
      const want = c.useIn
        ? `Use in: ${c.useIn.join(" ")}`
        : "Use in: All diagram kinds";
      assert.equal(rowText, want, "Use in row");
      const blocks = view.locator('[data-slot="entry-snippet"]');
      assert.equal(await blocks.count(), c.snippets.length, "snippet count");
      for (const s of c.snippets) {
        const region = view.getByLabel(s.name, { exact: true });
        await region.waitFor();
        assert.equal(await region.innerText(), s.text, s.name);
      }
      // Tokens only: the row's text is readable (not the page background) and nothing overflows.
      const metrics = await page.evaluate(() => {
        const rowEl = document.querySelector('[data-slot="entry-use-in"]');
        const badge = rowEl.querySelector("*:not(:first-child)");
        return {
          overflow:
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
          color: getComputedStyle(badge).color,
          background: getComputedStyle(document.body).backgroundColor,
        };
      });
      assert.ok(
        metrics.overflow <= 0,
        `horizontal overflow ${metrics.overflow}`,
      );
      assert.notEqual(metrics.color, metrics.background, "badge text contrast");
      await view.evaluate((el) => el.scrollTo(0, 0));
      await page.screenshot({ path: `${out}${c.id}-${theme}-1440.png` });
      assert.deepEqual(problems, [], "console errors");
      console.log(`ok   ${label}`);
    } catch (error) {
      failures.push(`${label}: ${error.message}`);
      console.log(`FAIL ${label} - ${String(error.message).split("\n")[0]}`);
    } finally {
      await context.close();
    }
  }
}
await browser.close();
console.log(
  failures.length === 0
    ? `catalog-use-in: all ${CASES.length * 2} checks passed`
    : `catalog-use-in: ${failures.length} failed`,
);
process.exit(failures.length === 0 ? 0 : 1);
