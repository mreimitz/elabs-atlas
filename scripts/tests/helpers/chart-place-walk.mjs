/**
 * DG-554: a saved chart placed in a document with `::chart-asset`.
 *
 * An author saves a chart (the default starter, `chart-only`) and a document that places it with
 * a caption. The document's reading view draws the chart's sheet, headline included, inside the
 * placed figure with the caption below. The author then saves a new chart revision (a new
 * subheader). The author's live view follows the chart's head, as it does for every embed, and
 * the bar shows the stale-pin notice with Update pins (DG-469). The document's pinned view still
 * names the first chart revision. Update pins saves the document again: the notice is gone and
 * the new document revision pins the chart's new revision. DG-562: a second document places the
 * chart with `heading=false`; there the headline and subheader are left out, while the chart's
 * own page still draws them. DG-558: the placed chart's three steps are clicked through in the
 * document, the page under it does not move from step to step, and ending gives the chart back. A third document places a chart of thirty lying bars, which is drawn
 * tall enough to write the name of every row.
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { CHART_STARTERS } from "../../../src/spec/chart-starters.mjs";

/** The headline the default starter (`chart-only`) draws. */
const HEADLINE = "2 of 6 regions ended the year below the 90 % target";
const SUBHEADER = "Share of orders delivered on time, by region and month.";
// No colon: the subheader is a plain YAML scalar in the starter.
const NEW_SUBHEADER = "Revised share of orders on time, by region and month.";

/** Thirty lying bars: more rows than the usual height of a chart has names for. */
const ROWS = 30;
const LONG_HEADLINE = "The last depot handles the most orders";
const LONG_CHART = `chart: 1
title: Orders by depot
form: bars
data:
  columns:
    - { key: depot, label: Depot, type: text }
    - { key: orders, label: Orders, type: number }
  rows:
${Array.from({ length: ROWS }, (_, i) => `    - [Depot ${i + 1}, ${100 + i * 5}]`).join("\n")}
encoding: { x: depot, y: orders }
text:
  headline: { text: ${LONG_HEADLINE} }
parts:
  - { id: chart, kind: chart, width: full }
`;

/**
 * In the page: the dates and target labels of each panel that stand on each other, and each panel
 * without two dates to compare.
 */
export function labelsThatMeet(panels) {
  return panels.flatMap((panel) => {
    const labels = [
      ...panel.querySelectorAll('span, [data-part="chart-reference-label"]'),
    ]
      .filter((node) =>
        /^(?:[A-Z][a-z]{2} \d{4}|Target .*)$/.test(node.textContent),
      )
      .map((node) => [node.textContent, node.getBoundingClientRect()])
      .filter(([, box]) => box.width > 1);
    const dates = labels.filter(([text]) => !text.startsWith("Target"));
    if (dates.length < 2) return [`${dates.length} dates in a panel`];
    return labels.flatMap(([text, a], index) =>
      labels
        .slice(index + 1)
        .filter(
          ([, b]) =>
            a.left < b.right &&
            b.left < a.right &&
            a.top < b.bottom &&
            b.top < a.bottom,
        )
        .map(([other]) => `${text} / ${other}`),
    );
  });
}

/**
 * DG-557: a right-click on one bar of the placed chart comments on that bar. The thread stays in
 * the document, names the bar as the chart writes it, and its arrow sits on the bar in the reading
 * view, after a reload, and in the editor.
 */
async function commentOnBar(
  author,
  {
    who,
    stamp,
    docId,
    chartId,
    figure,
    api,
    check,
    verify,
    shot,
    openDocumentEditor,
  },
) {
  const name = `Depot ${ROWS}`;
  /** The centre of the longest bar, the last depot's, once it has stopped growing. */
  const barCentre = async () => {
    await figure
      .getByText(name, { exact: true })
      .last()
      .scrollIntoViewIfNeeded();
    let last = null;
    await expect
      .poll(
        async () => {
          const before = JSON.stringify(last);
          last = await figure.evaluate((root) => {
            const box = [
              ...root.querySelectorAll('g[class*="bar-series-"] rect'),
            ]
              .filter((rect) => !rect.closest("defs"))
              .map((rect) => rect.getBoundingClientRect())
              .filter((rect) => rect.width > 0 && rect.height > 0)
              .sort((a, b) => a.width - b.width)
              .at(-1);
            return box
              ? { x: box.left + box.width / 2, y: box.top + box.height / 2 }
              : null;
          });
          return last !== null && JSON.stringify(last) === before;
        },
        { timeout: 20000, intervals: [400] },
      )
      .toBe(true);
    return last;
  };
  const at = await barCentre();
  await author.mouse.click(at.x, at.y, { button: "right" });
  const entry = author.locator(
    '[data-slot="document-context-menu"] [data-menu-entry="add-document-comment"]',
  );
  await verify(
    `${who}: a right-click on a bar of the placed chart offers Add comment`,
    () => expect(entry).toHaveText("Add comment", { timeout: 10000 }),
  );
  await entry.click();
  const body = `On the last depot ${stamp}`;
  const composer = author
    .locator(
      '[data-slot="comment-floating-composer"] textarea, [data-slot="comments-new"] textarea',
    )
    .first();
  await expect(composer).toBeVisible({ timeout: 10000 });
  await composer.fill(body);
  await composer.press("Control+Enter");
  let thread = null;
  await expect
    .poll(
      async () => {
        const read = await api(
          author,
          "GET",
          `/api/v1/documents/${docId}/comments?status=all`,
        );
        thread =
          (read.body?.threads ?? []).find((t) => t.firstEntry?.body === body) ??
          null;
        return thread !== null;
      },
      { timeout: 15000 },
    )
    .toBe(true);
  check(
    `${who}: the thread is stored in the document, on the placed chart and its bar`,
    thread?.anchor?.kind === "embed" &&
      thread.anchor.ref === `ws/${chartId}` &&
      thread.anchor.category === name,
    JSON.stringify(thread?.anchor ?? null),
  );
  const mark = author
    .locator(`[data-comment-mark][data-thread="${thread?.id}"]`)
    .first();
  /** The thread's arrow, at the height of its bar. */
  const marked = async () => {
    await expect(mark).toHaveAttribute("data-mark-kind", "arrow", {
      timeout: 30000,
    });
    const { y } = await barCentre();
    const box = await mark.boundingBox();
    expect(box.y - 8).toBeLessThanOrEqual(y);
    expect(box.y + box.height + 8).toBeGreaterThanOrEqual(y);
  };
  await verify(
    `${who}: the thread's arrow sits on the bar in the reading view`,
    marked,
  );
  await shot(author, "chart-place-comment-on-bar");
  await author.reload({ waitUntil: "domcontentloaded" });
  await verify(`${who}: after a reload the arrow is on the bar again`, marked);
  await openDocumentEditor(author);
  await verify(`${who}: in the editor the thread's arrow is drawn too`, () =>
    expect(
      author
        .locator('[data-slot="markdown-visual"]')
        .locator(`[data-comment-mark][data-thread="${thread?.id}"]`),
    ).toHaveAttribute("data-mark-kind", "arrow", { timeout: 60000 }),
  );
  await shot(author, "chart-place-comment-editor");
}

export async function runChartPlaceWalk(
  origin,
  {
    admin: author,
    adminName: authorName,
    api,
    check,
    verify,
    shot,
    personalRootId,
    openDocumentEditor,
  },
) {
  const who = authorName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);
  const rootId = await personalRootId(author);
  check(`Setup: ${who} reads the Personal root`, typeof rootId === "string");
  const folder = await api(author, "POST", "/api/v1/folders", {
    parentId: rootId,
    name: `Chart place ${stamp}`,
    accessMode: "inherited",
    grants: [],
  });
  const chartText = CHART_STARTERS["chart-only"];
  const chart = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Placed chart ${stamp}`,
    kind: "chart",
    yaml: chartText,
    schemaVersion: "1",
    dependencySelections: [],
  });
  const caption = `Delivery by region ${stamp}`;
  const doc = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Chart report ${stamp}`,
    kind: "doc",
    yaml: `# Chart report ${stamp}\n\nThe chart below is placed from its own file.\n\n::chart-asset{ref=ws/${chart.body?.id} caption="${caption}"}\n\nAfter the chart.\n`,
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who} saves a chart and a document that places it`,
    folder.status === 201 && chart.status === 201 && doc.status === 201,
    `${folder.status} ${chart.status} ${doc.status} ${doc.body?.code ?? ""} ${doc.body?.message ?? ""}`,
  );
  const docId = doc.body?.id;
  const figure = author.locator(
    'figure[data-slot="document-embed"][data-figure="chart"]',
  );
  const sheet = figure.locator('[data-part="chart-sheet"]');
  const drawn = (when, subheader) =>
    verify(
      `${who}: ${when} the document draws the placed chart's sheet, headline and caption`,
      async () => {
        await expect(figure).toHaveCount(1, { timeout: 60000 });
        await expect(sheet).toBeVisible({ timeout: 60000 });
        await expect(sheet.locator('[data-part="chart-headline"]')).toHaveText(
          HEADLINE,
        );
        await expect(sheet.locator('[data-part="chart-subheader"]')).toHaveText(
          subheader,
        );
        await expect(figure).toContainText(caption);
      },
    );
  await author.goto(`${origin}/#m/doc/${docId}`, {
    waitUntil: "domcontentloaded",
  });
  await author.reload({ waitUntil: "domcontentloaded" });
  await drawn("in the reading view", SUBHEADER);
  await shot(author, "chart-place-document");

  const bar = figure.locator('[data-part="chart-walkthrough-bar"]');
  const line = sheet.locator('[data-part="chart-reference-line"]');
  const height = async () => (await figure.boundingBox())?.height;
  await figure.locator('[data-walkthrough="start"]').click();
  await verify(
    `${who}: the placed chart starts its walkthrough at the first step, without the target`,
    async () => {
      await expect(bar).toContainText("Six regions, one year");
      await expect(line).toHaveCount(0);
      await expect(bar.locator('[data-walkthrough="next"]')).toBeFocused();
    },
  );
  const before = await height();
  await bar.locator('[data-walkthrough="next"]').click();
  await verify(
    `${who}: Next draws the target line in every panel, and the figure keeps its height`,
    async () => {
      await expect(bar).toContainText("The target");
      await expect(line).toHaveCount(6);
      await expect(line.first()).toHaveCSS("opacity", "1");
      expect(await height()).toBe(before);
    },
  );
  await author.keyboard.press("End");
  await verify(
    `${who}: the End key jumps to the last step, which points at one region`,
    async () => {
      await expect(bar).toContainText("The one going the wrong way");
      await expect(
        sheet.locator('[data-part="chart-panel"][data-emphasised]'),
      ).toHaveAttribute("data-panel", "South");
      expect(await height()).toBe(before);
    },
  );
  await shot(author, "chart-place-walkthrough");
  await bar.locator('[data-walkthrough="end"]').click();
  await verify(`${who}: ending it leaves the whole chart`, async () => {
    await expect(bar).toHaveCount(0);
    await expect(line).toHaveCount(6);
  });

  // A new chart revision: the document keeps its pin and says a newer one exists.
  const chartNow = await api(
    author,
    "GET",
    `/api/v1/documents/${chart.body?.id}`,
  );
  const edited = await api(
    author,
    "POST",
    `/api/v1/documents/${chart.body?.id}/revisions`,
    {
      expectedRevisionId: chartNow.body?.headRevisionId,
      yaml: chartText.replace(SUBHEADER, NEW_SUBHEADER),
      schemaVersion: "1",
      summary: "New subheader",
    },
    { "If-Match": chartNow.etag },
  );
  check(
    `Setup: ${who} saves a new revision of the chart`,
    edited.status === 201 || edited.status === 200,
    `${edited.status} ${edited.body?.code ?? ""}`,
  );
  await author.reload({ waitUntil: "domcontentloaded" });
  await drawn("after the chart changed, the live view:", NEW_SUBHEADER);
  const pinnedChart = async (revisionId) =>
    (
      await api(
        author,
        "GET",
        `/api/v1/documents/${docId}/revisions/${revisionId}/references?view=pinned`,
      )
    ).body?.embeds?.[0]?.target?.revisionId;
  const firstPin = await pinnedChart(doc.body?.headRevisionId);
  check(
    `${who}: the document's pinned view still names the first chart revision`,
    typeof firstPin === "string" &&
      firstPin === chartNow.body?.headRevisionId &&
      // The revision POST answers the new Revision itself: its `id` is the chart's new head.
      typeof edited.body?.id === "string" &&
      firstPin !== edited.body.id,
    `${firstPin} ${chartNow.body?.headRevisionId} ${edited.body?.id}`,
  );
  const notice = author.locator('[data-slot="stale-pins"]');
  const update = author.locator('[data-slot="update-pins"]');
  await verify(
    `${who}: the document bar says once that the placed chart changed, with Update pins`,
    async () => {
      await expect(notice).toHaveCount(1, { timeout: 60000 });
      await expect(notice).toHaveText(
        "1 embed changed since this revision pinned it",
      );
      await expect(update).toHaveCount(1);
      await expect(update).toHaveText("Update pins");
    },
  );
  await shot(author, "chart-place-stale");
  await update.click();
  await verify(
    `${who}: after Update pins the notice is gone and the figure draws the new revision`,
    async () => {
      await expect(notice).toHaveCount(0, { timeout: 60000 });
      await expect(update).toHaveCount(0);
      await expect(sheet.locator('[data-part="chart-subheader"]')).toHaveText(
        NEW_SUBHEADER,
        { timeout: 60000 },
      );
    },
  );
  const after = await api(author, "GET", `/api/v1/documents/${docId}`);
  check(
    `${who}: Update pins saved one new revision of the document`,
    after.status === 200 &&
      typeof after.body?.headRevisionId === "string" &&
      after.body.headRevisionId !== doc.body?.headRevisionId,
    `${after.status} ${after.body?.headRevisionId}`,
  );
  const newPin = await pinnedChart(after.body?.headRevisionId);
  check(
    `${who}: the new document revision pins the chart's new revision`,
    typeof newPin === "string" && newPin !== firstPin,
    `${newPin} ${firstPin}`,
  );
  await author.reload({ waitUntil: "domcontentloaded" });
  await drawn("after a reload:", NEW_SUBHEADER);

  // DG-562: a placement with heading=false leaves the headline and subheader out in that place
  // only; the chart's own page still draws them.
  const bare = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Chart without heading ${stamp}`,
    kind: "doc",
    yaml: `# Chart without heading ${stamp}\n\n::chart-asset{ref=ws/${chart.body?.id} heading=false}\n`,
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who} saves a document placing the chart with heading=false`,
    bare.status === 201,
    `${bare.status} ${bare.body?.code ?? ""} ${bare.body?.message ?? ""}`,
  );
  await author.goto(`${origin}/#m/doc/${bare.body?.id}`, {
    waitUntil: "domcontentloaded",
  });
  await author.reload({ waitUntil: "domcontentloaded" });
  await verify(
    `${who}: placed with heading=false, the chart is drawn without its headline and subheader`,
    async () => {
      await expect(figure).toHaveCount(1, { timeout: 60000 });
      await expect(sheet).toBeVisible({ timeout: 60000 });
      await expect(sheet.locator('[data-part="chart-source"]')).toBeVisible();
      await expect(sheet.locator('[data-part="chart-headline"]')).toHaveCount(
        0,
      );
      await expect(sheet.locator('[data-part="chart-subheader"]')).toHaveCount(
        0,
      );
    },
  );
  await shot(author, "chart-place-no-heading");
  await author.goto(`${origin}/#m/doc/${chart.body?.id}`, {
    waitUntil: "domcontentloaded",
  });
  const page = author.locator(
    '[data-slot="chart-asset-view"][data-state="ready"] [data-part="chart-sheet"]',
  );
  await verify(
    `${who}: the chart's own page still draws its headline and subheader`,
    async () => {
      await expect(page).toBeVisible({ timeout: 60000 });
      await expect(page.locator('[data-part="chart-headline"]')).toHaveText(
        HEADLINE,
      );
      await expect(page.locator('[data-part="chart-subheader"]')).toHaveText(
        NEW_SUBHEADER,
      );
    },
  );

  // DG-562: lying bars grow with their rows, also where the chart is placed.
  const long = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Long chart ${stamp}`,
    kind: "chart",
    yaml: LONG_CHART,
    schemaVersion: "1",
    dependencySelections: [],
  });
  const list = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Long chart report ${stamp}`,
    kind: "doc",
    yaml: `# Long chart report ${stamp}\n\n::chart-asset{ref=ws/${long.body?.id}}\n`,
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who} saves a chart of ${ROWS} lying bars and a document that places it`,
    long.status === 201 && list.status === 201,
    `${long.status} ${long.body?.code ?? ""} ${list.status} ${list.body?.code ?? ""}`,
  );
  await author.goto(`${origin}/#m/doc/${list.body?.id}`, {
    waitUntil: "domcontentloaded",
  });
  await author.reload({ waitUntil: "domcontentloaded" });
  await verify(
    `${who}: the placed chart writes the name of each of its ${ROWS} lying bars`,
    async () => {
      await expect(sheet.locator('[data-part="chart-headline"]')).toHaveText(
        LONG_HEADLINE,
        { timeout: 60000 },
      );
      await expect(
        sheet
          .locator('[data-part="chart-auto"] span:not(.sr-only)')
          .filter({ hasText: /^Depot \d+$/ }),
      ).toHaveCount(ROWS, { timeout: 60000 });
    },
  );
  await shot(author, "chart-place-long-bars");

  await commentOnBar(author, {
    who,
    stamp,
    docId: list.body?.id,
    chartId: long.body?.id,
    figure,
    api,
    check,
    verify,
    shot,
    openDocumentEditor,
  });

  // DG-558: on a phone the dates stand apart, and a target on the axis has its label above it.
  const small = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Small charts ${stamp}`,
    kind: "chart",
    yaml: CHART_STARTERS["small-charts"],
    schemaVersion: "1",
    dependencySelections: [],
  });
  check(
    `Setup: ${who} saves a chart with small charts`,
    small.status === 201,
    `${small.status} ${small.body?.code ?? ""}`,
  );
  const viewport = author.viewportSize();
  await author.setViewportSize({ width: 390, height: 844 });
  // Without the lines drawing in, so that the picture shows the finished chart.
  await author.emulateMedia({ reducedMotion: "reduce" });
  await author.goto(`${origin}/#m/doc/${small.body?.id}`, {
    waitUntil: "domcontentloaded",
  });
  await verify(
    `${who}: on a phone no label of a line chart runs into another`,
    async () => {
      const panels = page.locator('[data-part="chart-panel"]');
      await expect(panels).toHaveCount(4, { timeout: 60000 });
      await expect(
        panels.last().getByText("Jan 2026", { exact: true }),
      ).toBeVisible();
      await expect
        .poll(() => panels.evaluateAll(labelsThatMeet), { timeout: 15000 })
        .toEqual([]);
    },
  );
  await shot(author, "chart-place-phone-labels");
  await author.emulateMedia({ reducedMotion: null });
  if (viewport) await author.setViewportSize(viewport);
}
