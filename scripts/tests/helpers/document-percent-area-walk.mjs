import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";

const DRAWING = '[data-part="chart-drawing"]';
const NOTICE = "Shares cannot be drawn with negative values.";

const documentOf = (title) => `# ${title}

:::chart{type="area" title="Share of recorded output" height="210"}
direction: { stacking: percent }
unit: tonnes
description: Output shares for two suppliers.
series:
  - key: North
    labels: outside
notes:
  - at: { category: Feb, series: North }
    text: Review before spring
---
Month,North,South
Jan,20,60
Feb,40,120
Mar,0,0
Apr,,
May,80,20
Jun,160,40
:::

:::chart{type="area" title="Negative output"}
direction: { stacking: percent }
---
Month,North,South
Jan,-2,3
Feb,3,5
:::
`;

async function expectShares(chart) {
  const axis = chart.locator('[data-slot="y-axis"]');
  await expect(axis.getByText(/^0\s*%$/)).toBeAttached({ timeout: 30000 });
  await expect(axis.getByText(/^100\s*%$/)).toBeAttached();
  const paths = chart.locator(
    '[data-slot="area-band"] path[fill]:not([fill="none"])',
  );
  await expect(paths).toHaveCount(2);
  const shape = await paths.evaluateAll(([north, south]) => {
    const box = south.getBBox();
    const total = north.getBBox().y + north.getBBox().height - box.y;
    const atShare = (path, share) =>
      path.isPointInFill(new DOMPoint(box.x + 1, box.y + total * (1 - share)));
    return {
      fullHeight: total > 0,
      northFills25Percent: atShare(north, 0.2) && !atShare(north, 0.3),
      southFillsThrough100Percent: atShare(south, 0.3) && atShare(south, 0.99),
      gapsSplitTheBands: [north, south].every(
        (path) => path.getAttribute("d")?.match(/M/g)?.length === 2,
      ),
    };
  });
  expect(shape).toEqual({
    fullHeight: true,
    northFills25Percent: true,
    southFillsThrough100Percent: true,
    gapsSplitTheBands: true,
  });
}

export async function runDocumentPercentAreaWalk(
  origin,
  { admin, reader },
  deps,
) {
  const {
    api,
    publicationBySave,
    openDocumentEditor,
    preferTheme,
    keepTheme,
    restoreTheme,
    appliedTheme,
    verify,
    shot,
    LIGHT,
    DARK,
  } = deps;
  const title = `Percent area ${randomUUID().slice(0, 8)}`;
  const area = await api(admin, "GET", "/api/v1/public?limit=50");
  const folder = area.body?.children?.items?.find(
    (item) => item.slot === "public-documents",
  );
  expect(folder?.id).toBeTruthy();
  const made = await api(admin, "POST", "/api/v1/documents", {
    folderId: folder.id,
    title,
    kind: "doc",
    yaml: documentOf(title),
    schemaVersion: "1",
    dependencySelections: [],
  });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const docId = made.body.id;
  const { publicationId } = await publicationBySave(admin, docId);
  expect(publicationId).toBeTruthy();

  const themeBefore = await keepTheme(admin);
  const viewport = admin.viewportSize();
  const phone = { width: 390, height: 844 };
  const open = async (page, route) => {
    await page.goto(`${origin}/#m/${route}`, { waitUntil: "domcontentloaded" });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: title, exact: true }).first(),
    ).toBeVisible({ timeout: 60000 });
  };
  try {
    for (const [theme, size, view] of [
      [LIGHT, viewport, "light-desktop"],
      [DARK, viewport, "dark-desktop"],
      [LIGHT, phone, "light-phone"],
      [DARK, phone, "dark-phone"],
    ]) {
      if (size) await admin.setViewportSize(size);
      await preferTheme(admin, theme);
      await open(admin, `doc/${docId}`);
      const chart = admin.locator(DRAWING).first();
      await verify(
        `Percent area shows shares and a gap (${view})`,
        async () => {
          expect(await appliedTheme(admin)).toBe(theme);
          await expectShares(chart);
          await expect(admin.getByText(NOTICE, { exact: true })).toBeVisible();
        },
      );
      await chart.scrollIntoViewIfNeeded();
      // The library opens hover interaction only after the chart's reveal.
      await expect(
        chart.locator('svg g[style*="cursor: crosshair"]').first(),
      ).toBeAttached();
      await shot(admin, `document-percent-area-${view}`);
      if (view === "light-desktop") {
        await verify(
          "Percent value labels sit inside their own bands",
          async () => {
            const label = chart
              .locator('[data-part="percent-area-value-label"]')
              .filter({ hasText: /^80\s*%$/ });
            await expect(label).toBeVisible();
            const insideNorth = await label.evaluate((text) => {
              const north = text.ownerSVGElement.querySelector(
                '[data-slot="area-band"] path[fill]:not([fill="none"])',
              );
              const labelBox = text.getBoundingClientRect();
              const x = (labelBox.left + labelBox.right) / 2;
              const y = (labelBox.top + labelBox.bottom) / 2;
              return north.isPointInFill(
                new DOMPoint(x, y).matrixTransform(
                  north.getScreenCTM().inverse(),
                ),
              );
            });
            expect(insideNorth).toBe(true);
          },
        );
        await verify(
          "The chart has an accessible title, description and note",
          async () => {
            const region = chart.locator(
              '[aria-label="Share of recorded output"]',
            );
            await expect(region).toHaveAccessibleDescription(
              /Output shares for two suppliers.*Review before spring/,
            );
          },
        );
        await verify(
          "Percent area tooltip reads the share and original amount",
          async () => {
            const position = await chart
              .locator('[data-slot="area-band"] path[fill]:not([fill="none"])')
              .first()
              .evaluate((path) => {
                const box = path.getBoundingClientRect();
                return { x: box.left + 2, y: (box.top + box.bottom) / 2 };
              });
            await admin.mouse.move(position.x, position.y);
            const tooltip = admin.locator('[data-slot="chart-tooltip-box"]');
            await expect(tooltip).toContainText(/25\s*% \(20 tonnes\)/);
            await expect(tooltip).toContainText(/75\s*% \(60 tonnes\)/);
          },
        );
      }
    }
    await open(reader, `pub/${publicationId}`);
    await verify("A published document shows the same shares and gap", () =>
      expectShares(reader.locator(DRAWING).first()),
    );

    if (viewport) await admin.setViewportSize(viewport);
    await open(admin, `doc/${docId}`);
    await openDocumentEditor(admin);
    await admin.evaluate(() => {
      window.__percentAreaPrint = { original: window.print, opened: false };
      window.print = () => {
        window.__percentAreaPrint.opened = true;
      };
    });
    try {
      const toolbar = admin.locator('[data-slot="diagram-toolbar"]');
      const button = toolbar.getByRole("button", {
        name: "Export",
        exact: true,
      });
      if (await button.isVisible()) await button.click();
      else {
        await admin.getByRole("button", { name: "Document options" }).click();
        await admin
          .getByRole("menuitem", { name: "Export", exact: true })
          .click();
      }
      await admin.getByRole("menuitem", { name: "PDF", exact: true }).click();
      await admin.waitForFunction(
        () => window.__percentAreaPrint.opened,
        null,
        { timeout: 120000 },
      );
      await admin.emulateMedia({ media: "print" });
      const pages = admin.locator(
        '[data-slot="document-print-surface"] .pagedjs_page',
      );
      const paperChart = pages.locator(DRAWING).first();
      await verify("The print pages show the same shares and gap", () =>
        expectShares(paperChart),
      );
      await paperChart.scrollIntoViewIfNeeded();
      await shot(admin, "document-percent-area-print");
    } finally {
      await admin.emulateMedia({ media: null });
      await admin.evaluate(() => {
        window.dispatchEvent(new Event("afterprint"));
        window.print = window.__percentAreaPrint.original;
        delete window.__percentAreaPrint;
      });
    }
  } finally {
    if (viewport) await admin.setViewportSize(viewport);
    await restoreTheme(admin, themeBefore);
  }
}
