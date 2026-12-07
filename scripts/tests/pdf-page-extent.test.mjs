import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { pdfPageExtents } from "./helpers/pdf-page-extent.mjs";

// The walk's story PDF check (storyExportWalk) reads how much of each page Chromium drew. These
// tests print with Chromium itself: a page that fits is drawn over the whole page; one whose
// layout is wider than the page is shrunk into its top-left corner, and the helper says so.

const browser = await chromium.launch();
after(() => browser.close());

async function print(body) {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  try {
    await page.setContent(`<!doctype html><style>
      @page { size: 960px 540px; margin: 0; }
      html, body { margin: 0; }
      .sheet { width: 960px; height: 540px; background: #123; break-after: page; overflow: hidden; position: relative; }
    </style>${body}`);
    return await page.pdf({ preferCSSPageSize: true, printBackground: true });
  } finally {
    await page.close();
  }
}

test("a page whose sheet fits is drawn over the whole page", async () => {
  const pages = pdfPageExtents(
    await print('<div class="sheet"></div><div class="sheet"></div>'),
  );
  assert.equal(pages.length, 2);
  for (const page of pages) {
    assert.equal(page.width, 720);
    assert.ok(Math.abs(page.height - 405) < 1, String(page.height));
    assert.ok(Math.abs(page.drawnWidth - 720) < 1, String(page.drawnWidth));
    assert.ok(Math.abs(page.drawnHeight - 405) < 1, String(page.drawnHeight));
  }
});

test("a print wider than the page is measured shrunk", async () => {
  // A 1440 px wide box beside the sheets makes Chromium shrink the whole print by 960/1440.
  const pages = pdfPageExtents(
    await print(
      '<div class="sheet"></div><div style="width:1440px;height:1px"></div>',
    ),
  );
  assert.ok(pages.length >= 1);
  assert.ok(
    Math.abs(pages[0].drawnWidth - 480) < 2,
    `drawn ${pages[0].drawnWidth} of ${pages[0].width}`,
  );
});

test("a rectangle that only clips is not counted as drawn", async () => {
  const [page] = pdfPageExtents(await print("<p>no background</p>"));
  assert.equal(page.width, 720);
  assert.ok(page.drawnWidth < 1, String(page.drawnWidth));
});

test("the lines of a drawing are counted, text and filled boxes are not", async () => {
  const pages = pdfPageExtents(
    await print(
      `<div class="sheet"><svg width="400" height="200" fill="none" stroke="#fff">
        <path d="M0 10 L100 40 L200 20" /><path d="M0 60 C50 10 100 90 200 60" />
        <line x1="0" y1="120" x2="300" y2="120" /></svg></div>
      <div class="sheet"><h1 style="color:#fff">Words only</h1></div>`,
    ),
  );
  assert.deepEqual(
    pages.map((page) => page.strokes),
    [3, 0],
  );
});

test("the lines of a drawing inside a see-through group are counted too", async () => {
  // Chromium writes such a group as a form object, and a group within it as a form of that form.
  const lines = (count) =>
    `<svg width="400" height="100" fill="none" stroke="#fff">${'<path d="M0 10 L100 40 L200 20" />'.repeat(count)}</svg>`;
  const pages = pdfPageExtents(
    await print(
      `<div class="sheet">${lines(1)}<div style="opacity:.5">${lines(2)}<div style="opacity:.5">${lines(3)}</div></div></div>
      <div class="sheet"><div style="opacity:.5"><h1 style="color:#fff">Words only</h1></div></div>`,
    ),
  );
  assert.deepEqual(
    pages.map((page) => page.strokes),
    [6, 0],
  );
});
