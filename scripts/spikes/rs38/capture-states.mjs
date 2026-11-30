// RS-38: capture every state of the search modal prototype, and measure it.
//
// The prototype (planning/Research/RS-38-.../outputs/search-modal-prototype.html) gives each
// state an address (query string). This script opens every address in `STATES`, writes one
// image per state to scripts/spikes/rs38/states/, and writes measurements.json: the box, type
// and colour of every named part, read from the rendered page. The modal item builds to these.
//
//   node scripts/spikes/rs38/capture-states.mjs            # all states
//   node scripts/spikes/rs38/capture-states.mjs 13 21      # states whose name contains 13 or 21
//   ATLAS_CHROME=/path/to/chrome node ...                  # use an installed browser
//
// Reads no Atlas server and writes nothing outside scripts/spikes/rs38/states/.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const prototype = path.join(
  root,
  "planning/Research/RS-38-search-part-index-ranking-objectives/outputs/search-modal-prototype.html",
);
const out = path.join(here, "states");

const q = (text) => `q=${encodeURIComponent(text)}`;

/** name, address, what to shoot ("dialog" | "page"), viewport width, what the state shows. */
export const STATES = [
  [
    "01-recent",
    "q=",
    "dialog",
    1440,
    "Empty question: recent assets, then actions.",
  ],
  [
    "02-results",
    q("hybrid architecture"),
    "dialog",
    1440,
    "Titles and headings, then In the text; first row selected; preview with outline.",
  ],
  [
    "03-content",
    q("disaster recovery"),
    "dialog",
    1440,
    "Content hits: part label, snippet, +n, owner avatar, date.",
  ],
  [
    "04-corrected",
    q("soverign"),
    "dialog",
    1440,
    "Corrected stage: notice with the corrected word and the way back.",
  ],
  [
    "05-literal",
    `${q("soverign")}&literal=1`,
    "dialog",
    1440,
    "The literal question after the person refused the correction.",
  ],
  [
    "06-closest",
    q("how does disaster recovery work in hybrid deployments"),
    "dialog",
    1440,
    "Any stage: Closest matches, missing words struck through.",
  ],
  [
    "07-none",
    q("quantum billing"),
    "dialog",
    1440,
    "No result: full-width state with the ways out.",
  ],
  ["08-actions", q(">new"), "dialog", 1440, "Actions after >."],
  [
    "09-kind-tab",
    `${q("architecture")}&tab=diagram`,
    "dialog",
    1440,
    "One kind tab selected; counts on every tab.",
  ],
  [
    "10-scope-menu",
    `${q("hybrid architecture")}&pop=scope`,
    "dialog",
    1440,
    "The In menu open.",
  ],
  [
    "11-scope-set",
    `${q("hybrid architecture")}&scope=public`,
    "dialog",
    1440,
    "Scope set: the chip is on.",
  ],
  [
    "12-tags-menu",
    `${q("architecture")}&pop=tags`,
    "dialog",
    1440,
    "The Tags menu open: find field, counts, checks.",
  ],
  [
    "13-tags-set",
    `${q("architecture")}&tags=reference,hybrid`,
    "dialog",
    1440,
    "Two tags set: chip shows them; preview tags pressed.",
  ],
  [
    "14-timeline",
    `${q("architecture")}&pop=when`,
    "dialog",
    1440,
    "Timeline popover: Updated, no range.",
  ],
  [
    "15-timeline-range",
    `${q("architecture")}&field=created&from=2026-05-01&to=2026-09-30&pop=when`,
    "dialog",
    1440,
    "Timeline popover: Created, a range set, band and handles.",
  ],
  [
    "16-range-set",
    `${q("architecture")}&preset=90`,
    "dialog",
    1440,
    "A quick range set: the chip is on.",
  ],
  [
    "17-titles-only",
    `${q("recovery")}&titles=1`,
    "dialog",
    1440,
    "Titles only pressed.",
  ],
  [
    "18-newest",
    `${q("architecture")}&sort=newest`,
    "dialog",
    1440,
    "Newest first pressed.",
  ],
  [
    "19-part-picked",
    `${q("disaster recovery")}&sel=0&part=2`,
    "dialog",
    1440,
    "A part picked in the preview outline.",
  ],
  [
    "20-open-tab",
    `${q("hybrid architecture")}&opened=a3&go=tab`,
    "page",
    1440,
    "After Open tab: the search stays, the row carries the tab mark, the tab appears behind, the status line reports it.",
  ],
  [
    "21-open",
    `${q("disaster recovery")}&go=open`,
    "page",
    1440,
    "After Open: the search is closed, the asset shows in a new tab at the first finding, findings marked, find bar.",
  ],
  [
    "22-reference",
    `mode=reference&${q("standby")}`,
    "dialog",
    1440,
    "Insert reference: context chip, Insert, the line it writes.",
  ],
  [
    "23-reference-part",
    `mode=reference&${q("disaster")}&sel=1`,
    "dialog",
    1440,
    "Insert reference with a part row selected.",
  ],
  [
    "24-comments",
    q("tested value"),
    "dialog",
    1440,
    "A comment in the list: author avatar, thread state, part, snippet.",
  ],
  [
    "30-dark-results",
    `theme=dark&${q("hybrid architecture")}`,
    "dialog",
    1440,
    "Dark: results.",
  ],
  [
    "31-dark-content",
    `theme=dark&${q("disaster recovery")}`,
    "dialog",
    1440,
    "Dark: content hits.",
  ],
  [
    "32-dark-timeline",
    `theme=dark&${q("architecture")}&field=created&from=2026-05-01&to=2026-09-30&pop=when`,
    "dialog",
    1440,
    "Dark: timeline with a range.",
  ],
  [
    "33-dark-tags",
    `theme=dark&${q("architecture")}&pop=tags`,
    "dialog",
    1440,
    "Dark: Tags menu.",
  ],
  [
    "34-dark-reference",
    `theme=dark&mode=reference&${q("standby")}`,
    "dialog",
    1440,
    "Dark: Insert reference.",
  ],
  [
    "35-dark-open",
    `theme=dark&${q("disaster recovery")}&go=open`,
    "page",
    1440,
    "Dark: after Open.",
  ],
  [
    "40-width-1100",
    q("hybrid architecture"),
    "page",
    1100,
    "1100 px window: the dialog keeps 1040.",
  ],
  [
    "41-width-860",
    q("hybrid architecture"),
    "page",
    860,
    "860 px window: the dialog shrinks, the preview narrows.",
  ],
  [
    "42-width-390",
    q("hybrid architecture"),
    "page",
    390,
    "390 px window: one column, no preview.",
  ],
];

/** Parts measured in state 02 (and 15, 12 for the popovers). name -> selector. */
const PARTS = {
  dialog: ".dialog",
  "question row": ".ask",
  "question icon": ".ask > svg.i",
  "question field": "#q",
  "tags chip": "#tagsChip",
  "scope chip": "#scope",
  "close button": "#close",
  "kind row": ".narrow",
  "kind tab (selected)": '.tab[aria-selected="true"]',
  "kind tab": '.tab[aria-selected="false"]',
  "kind tab count": ".tab .n",
  "time chip": "#when",
  "titles only button": "#titles",
  "newest first button": "#sort",
  body: ".body",
  "results list": ".results",
  "section heading": ".section",
  "row (selected)": '.row[aria-selected="true"]',
  row: '.row[aria-selected="false"]',
  "row kind icon": ".row > svg.i",
  "row title": ".row .title",
  "row state word": ".row .tagline",
  "row right side": ".row .where",
  "row path": ".row .where .path",
  "row date": ".row .where .date",
  "row owner avatar": ".row .where .av",
  "row evidence line": ".row .ev",
  "row part label": ".row .ev .part",
  "row snippet": ".row .ev .snip",
  "row more count": ".row .ev .more",
  "match mark": ".row mark",
  preview: ".preview",
  "preview head": ".preview .head",
  "preview path": ".preview .crumb",
  "preview title": ".preview h2",
  "preview meta": ".preview .meta",
  "preview tag": ".tagchip",
  "preview figure": ".figure",
  "preview caption": ".cap",
  "outline row (current)": '.hit[aria-current="true"]',
  "outline row": '.hit[aria-current="false"]',
  "action row": ".preview .acts",
  "Open button": ".preview .acts .btn.primary",
  "Open tab button": ".preview .acts .btn.outline",
  "action icon button": ".preview .acts .iconbtn",
  "key row": ".keys",
  "key cap": ".keys kbd",
  "result count": ".keys .count",
};
const POPOVER_PARTS = {
  "timeline popover": "#whenPop",
  "timeline head": ".pop-head",
  "date field switch": ".seg",
  "date field switch button (on)": '.seg button[aria-pressed="true"]',
  "timeline chart": "#whenPop svg",
  "timeline summary": ".tl-sum",
  "quick ranges": ".presets",
  "quick range button": ".presets button",
};
const TAGS_PARTS = {
  "tags menu": "#tagsMenu",
  "tags find row": ".menu.tags .find",
  "tags list": ".menu.tags .list",
  "tags row": ".menu.tags .list button",
  "tags row count": ".menu.tags button .n",
  "tags foot": ".menu.tags .foot",
};

function measure(parts) {
  const px = (v) => Math.round(parseFloat(v) * 100) / 100;
  const dialog = document.querySelector(".dialog").getBoundingClientRect();
  const result = {};
  for (const [name, selector] of Object.entries(parts)) {
    const el = document.querySelector(selector);
    if (!el) {
      result[name] = { selector, missing: true };
      continue;
    }
    const box = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    result[name] = {
      selector,
      x: px(box.x - dialog.x),
      y: px(box.y - dialog.y),
      width: px(box.width),
      height: px(box.height),
      font: `${cs.fontWeight} ${cs.fontSize}/${cs.lineHeight}`,
      color: cs.color,
      background: cs.backgroundColor,
      padding: cs.padding,
      gap: cs.gap,
      radius: cs.borderRadius,
      border: `${cs.borderTopWidth} ${cs.borderRightWidth} ${cs.borderBottomWidth} ${cs.borderLeftWidth} ${cs.borderTopColor}`,
      shadow: cs.boxShadow === "none" ? undefined : cs.boxShadow,
    };
  }
  return result;
}

async function main() {
  const only = process.argv.slice(2);
  await mkdir(out, { recursive: true });
  const browser = await chromium.launch({
    executablePath: process.env.ATLAS_CHROME || undefined,
    args: ["--no-sandbox"],
  });
  const errors = [];
  const manifest = [];
  const measurements = {};
  for (const [name, address, target, width, shows] of STATES) {
    if (only.length && !only.some((part) => name.includes(part))) continue;
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      deviceScaleFactor: 1,
    });
    page.on("pageerror", (error) => errors.push(`${name}: ${error.message}`));
    await page.goto(`${pathToFileURL(prototype)}?${address}&bar=0`);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(350);
    const file = path.join(out, `${name}.png`);
    if (target === "dialog")
      await page.locator(".dialog").screenshot({ path: file });
    else await page.screenshot({ path: file });
    manifest.push({
      name,
      file: `states/${name}.png`,
      address: `?${address}`,
      shows,
    });
    if (name === "02-results")
      measurements.light = await page.evaluate(measure, PARTS);
    if (name === "30-dark-results")
      measurements.dark = await page.evaluate(measure, PARTS);
    if (name === "15-timeline-range")
      measurements.timeline = await page.evaluate(measure, POPOVER_PARTS);
    if (name === "12-tags-menu")
      measurements.tags = await page.evaluate(measure, TAGS_PARTS);
    await page.close();
  }
  await browser.close();
  if (!only.length) {
    await writeFile(
      path.join(out, "states.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
    );
    await writeFile(
      path.join(out, "measurements.json"),
      `${JSON.stringify(measurements, null, 2)}\n`,
    );
  }
  console.log(
    `${manifest.length} states written to ${path.relative(root, out)}`,
  );
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  }
}

main();
