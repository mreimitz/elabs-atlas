/**
 * DG-554: a saved chart placed on a story's slide with `::chart-asset`.
 *
 * An author saves a chart (the default starter, `chart-only`) and a story whose second slide
 * places it with a caption. The story player draws the chart's sheet, headline included, inside
 * the slide's figure with the caption below. The story's print page (the PDF's source) draws no
 * slide embed yet, a placed chart included: it gets ready and keeps the chart's caption in its
 * place, and this step pins that until the print page draws embeds. The author then saves a new
 * chart revision (a new subheader). The story's pinned view still names the first chart
 * revision, and the story's bar shows the stale-pin notice with Update pins; Update pins saves
 * the story again, the notice is gone and the new story revision pins the chart's new revision.
 *
 * A key-figure card with a threshold track on a slide: the slide scales the whole card, and
 * each label under the track still stands at its own zone.
 *
 * A stream chart has no value axis wherever it is drawn: the chart's own page, a document that
 * places it and one that writes it as a block, that document on paper, and a slide. An area
 * chart in the same document keeps its axis. The editor offers no reference line for a stream.
 *
 * DG-558: the same chart as a scene of its own. The author adds it from the story map's Add scene
 * dialog, which writes one scene that names the chart and holds no beats. The map's card draws the
 * chart. Presented, each of the chart's three steps is one press, forward and back, and the press
 * after the last step leaves the scene. The print page has one sheet for the scene, with every
 * step drawn on it. The PDF the render service makes of the draft has that sheet as a page with the
 * chart's lines drawn; on a server without the service the documented 503 is asserted instead and
 * the skip is reported.
 */
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { pdfPageCount } from "../../../services/render/service.mjs";
import { CHART_CARD_STARTERS } from "../../../src/spec/chart-card-starters.mjs";
import { CHART_STARTERS } from "../../../src/spec/chart-starters.mjs";
import { pdfPageExtents } from "./pdf-page-extent.mjs";

/** The headline the default starter (`chart-only`) draws. */
const HEADLINE = "2 of 6 regions ended the year below the 90 % target";
const SUBHEADER = "Share of orders delivered on time, by region and month.";
// No colon: the subheader is a plain YAML scalar in the starter.
const NEW_SUBHEADER = "Revised share of orders on time, by region and month.";

export async function runChartStoryWalk(
  origin,
  {
    admin: author,
    adminName: authorName,
    api,
    check,
    verify,
    shot,
    personalRootId,
    openStoryMap,
    storyHead,
    saveSettles,
    renderService,
    evidence,
    skip,
  },
) {
  const who = authorName.split(" ")[0];
  const stamp = randomUUID().slice(0, 8);
  const rootId = await personalRootId(author);
  check(`Setup: ${who} reads the Personal root`, typeof rootId === "string");
  const folder = await api(author, "POST", "/api/v1/folders", {
    parentId: rootId,
    name: `Chart story ${stamp}`,
    accessMode: "inherited",
    grants: [],
  });
  const chartText = CHART_STARTERS["chart-only"];
  const chart = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Slide chart ${stamp}`,
    kind: "chart",
    yaml: chartText,
    schemaVersion: "1",
    dependencySelections: [],
  });
  const caption = `Delivery by region ${stamp}`;
  const title = `Chart story ${stamp}`;
  const yaml = [
    "---",
    "kind: customer-pitch",
    "template: corporate",
    `title: "${title}"`,
    'customer: ""',
    "story:",
    "  routes:",
    "    - id: rt-main",
    "      title: Main",
    "      default: true",
    "      stops: [s-open, s-chart]",
    "---",
    "",
    "--- {#s-open layout=cover}",
    `# ${title}`,
    "",
    "--- {#s-chart layout=title-content}",
    "# Delivery this year",
    `::chart-asset{ref=ws/${chart.body?.id} caption="${caption}"}`,
    "",
  ].join("\n");
  const story = await api(author, "POST", "/api/v1/stories", {
    folderId: folder.body?.id,
    title,
    yaml,
  });
  const storyId = story.body?.id;
  check(
    `Setup: ${who} saves a chart and a story whose slide places it`,
    folder.status === 201 &&
      chart.status === 201 &&
      story.status === 201 &&
      typeof storyId === "string",
    `${folder.status} ${chart.status} ${story.status} ${JSON.stringify(story.body ?? "").slice(0, 800)}`,
  );

  const scene = '[data-slot="slide-scene"][data-scene="s-chart"]';
  const figure = author.locator(`${scene} figure[data-embed="chart-asset"]`);
  const sheet = author.locator(
    `${scene} [data-slot="slide-chart"] [data-part="chart-sheet"]`,
  );
  const drawn = (when, subheader) =>
    verify(
      `${who}: ${when} the slide draws the placed chart's sheet, headline and caption`,
      async () => {
        await expect(figure).toHaveCount(1, { timeout: 60000 });
        await expect(sheet).toBeVisible({ timeout: 60000 });
        await expect(sheet.locator('[data-part="chart-headline"]')).toHaveText(
          HEADLINE,
        );
        await expect(sheet.locator('[data-part="chart-subheader"]')).toHaveText(
          subheader,
        );
        await expect(figure.locator("figcaption")).toHaveText(caption);
      },
    );
  const play = async () => {
    await author.goto(`${origin}/#story/${storyId}/s-chart`, {
      waitUntil: "domcontentloaded",
    });
    await author.reload({ waitUntil: "domcontentloaded" });
  };
  await play();
  await drawn("in the story player", SUBHEADER);
  await shot(author, "chart-story-player");

  // The print page (the story's PDF) draws no slide embed yet (its scene sources get no
  // embed drawer, print-route.tsx): it gets ready and keeps the caption in the chart's place.
  await author.goto(`${origin}/#story/${storyId}&print-pdf&draft`, {
    waitUntil: "domcontentloaded",
  });
  await verify(
    `${who}: the story's print page gets ready and keeps the placed chart's caption (it draws no slide embed yet)`,
    async () => {
      await expect(
        author.locator('[data-slot="story-print"][data-state="ready"]'),
      ).toHaveCount(1, { timeout: 60000 });
      const printed = author.locator(
        '[data-slot="story-print"] figure[data-embed="chart-asset"]',
      );
      await expect(printed).toHaveCount(1);
      await expect(printed.locator("figcaption")).toHaveText(caption);
      await expect(
        author.locator('[data-slot="story-print"] [data-part="chart-sheet"]'),
      ).toHaveCount(0);
    },
  );
  await shot(author, "chart-story-print");

  // A new chart revision: the story keeps its pin and says a newer one exists.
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
    (edited.status === 201 || edited.status === 200) &&
      typeof edited.body?.id === "string",
    `${edited.status} ${edited.body?.id ?? edited.body?.code ?? ""}`,
  );
  const pinnedChart = async (revisionId) =>
    (
      await api(
        author,
        "GET",
        `/api/v1/documents/${storyId}/revisions/${revisionId}/references?view=pinned`,
      )
    ).body?.embeds?.find((entry) => entry.name === "chart-asset")?.target
      ?.revisionId;
  const firstRevision = (
    await api(author, "GET", `/api/v1/documents/${storyId}`)
  ).body?.headRevisionId;
  const firstPin = await pinnedChart(firstRevision);
  check(
    `${who}: the story's pinned view still names the first chart revision`,
    typeof firstPin === "string" &&
      firstPin === chartNow.body?.headRevisionId &&
      firstPin !== edited.body?.id,
    `${firstPin} ${chartNow.body?.headRevisionId}`,
  );

  await author.goto(`${origin}/#m/doc/${storyId}`, {
    waitUntil: "domcontentloaded",
  });
  await author.reload({ waitUntil: "domcontentloaded" });
  const notice = author.locator('[data-slot="stale-pins"]');
  const update = author.locator('[data-slot="update-pins"]');
  await verify(
    `${who}: the story's bar says once that the placed chart changed, with Update pins`,
    async () => {
      await expect(notice).toHaveCount(1, { timeout: 60000 });
      await expect(notice).toHaveText(
        "1 embed changed since this revision pinned it",
      );
      await expect(update).toHaveCount(1);
      await expect(update).toHaveText("Update pins");
    },
  );
  await shot(author, "chart-story-stale");
  await update.click();
  await verify(`${who}: after Update pins the notice is gone`, async () => {
    await expect(notice).toHaveCount(0, { timeout: 60000 });
    await expect(update).toHaveCount(0);
  });
  const after = await api(author, "GET", `/api/v1/documents/${storyId}`);
  check(
    `${who}: Update pins saved one new revision of the story`,
    after.status === 200 &&
      typeof after.body?.headRevisionId === "string" &&
      after.body.headRevisionId !== firstRevision,
    `${after.status} ${after.body?.headRevisionId}`,
  );
  const newPin = await pinnedChart(after.body?.headRevisionId);
  check(
    `${who}: the new story revision pins the chart's new revision`,
    typeof newPin === "string" &&
      newPin === edited.body?.id &&
      newPin !== firstPin,
    `${newPin} ${edited.body?.id}`,
  );
  await play();
  await drawn("after Update pins, the player:", NEW_SUBHEADER);

  await chartScene(origin, {
    author,
    who,
    api,
    check,
    verify,
    shot,
    openStoryMap,
    storyHead,
    saveSettles,
    renderService,
    evidence,
    skip,
    folderId: folder.body?.id,
    chartId: chart.body?.id,
    chartTitle: `Slide chart ${stamp}`,
    stamp,
  });
  await runTrackCard(origin, {
    author,
    who,
    api,
    check,
    verify,
    shot,
    folder,
    stamp,
  });
  await runStream(origin, {
    author,
    who,
    api,
    check,
    verify,
    shot,
    folder,
    stamp,
  });
}

/** The labels under a card's track stand at their zones on a slide, which scales the card. */
async function runTrackCard(
  origin,
  { author, who, api, check, verify, shot, folder, stamp },
) {
  const card = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Slide card ${stamp}`,
    kind: "chart",
    yaml: CHART_CARD_STARTERS["status-threshold"],
    schemaVersion: "1",
    dependencySelections: [],
  });
  const title = `Card story ${stamp}`;
  const story = await api(author, "POST", "/api/v1/stories", {
    folderId: folder.body?.id,
    title,
    yaml: [
      "---",
      "kind: customer-pitch",
      "template: corporate",
      `title: "${title}"`,
      'customer: ""',
      "story:",
      "  routes:",
      "    - id: rt-main",
      "      title: Main",
      "      default: true",
      "      stops: [s-open, s-card]",
      "---",
      "",
      "--- {#s-open layout=cover}",
      `# ${title}`,
      "",
      "--- {#s-card layout=title-content}",
      "# On time this week",
      `::chart-asset{ref=ws/${card.body?.id} caption="On time"}`,
      "",
    ].join("\n"),
  });
  check(
    `Setup: ${who} saves a card with a threshold track and a story that places it`,
    card.status === 201 && story.status === 201,
    `${card.status} ${story.status} ${JSON.stringify(story.body ?? "").slice(0, 400)}`,
  );
  // A low window draws the slide well below its own size; at the walk's usual window the slide
  // is almost unscaled and a label measured on the screen is only a few pixels off.
  const viewport = author.viewportSize();
  await author.setViewportSize({ width: 1440, height: 640 });
  await author.goto(`${origin}/#story/${story.body?.id}/s-card`, {
    waitUntil: "domcontentloaded",
  });
  await author.reload({ waitUntil: "domcontentloaded" });
  const box = author.locator(
    '[data-slot="slide-scene"][data-scene="s-card"] [data-slot="slide-chart"]',
  );
  /** The track, its zones and its labels as drawn on the screen, and the card's scale there. */
  const read = () =>
    box.evaluate((node) => {
      const span = (element) => {
        const { left, right } = element.getBoundingClientRect();
        return { left, right, centre: (left + right) / 2 };
      };
      const zones = [...node.querySelectorAll("[data-zone]")];
      const track = span(zones[0].parentElement);
      return {
        scale: node.getBoundingClientRect().width / node.offsetWidth,
        track,
        labels: zones.map((zone) => {
          const label = node.querySelector(
            `[data-zone-label="${zone.dataset.zone}"]`,
          );
          return {
            key: zone.dataset.zone,
            shown: !label.hasAttribute("data-dropped"),
            zone: span(zone),
            label: span(label),
          };
        }),
      };
    });
  await verify(
    `${who}: on a slide each label under a card's track stands at its zone`,
    async () => {
      await expect(box.locator("[data-zone]")).toHaveCount(3, {
        timeout: 60000,
      });
      await expect(async () => {
        const { scale, track, labels } = await read();
        const seen = JSON.stringify({ scale, track, labels });
        // Unscaled, the check would prove nothing.
        expect(Math.abs(scale - 1), seen).toBeGreaterThan(0.05);
        const shown = labels.filter((item) => item.shown);
        expect(shown.length, seen).toBeGreaterThan(0);
        for (const { zone, label } of shown) {
          expect(label.left, seen).toBeGreaterThanOrEqual(track.left - 1);
          expect(label.right, seen).toBeLessThanOrEqual(track.right + 1);
          // The placement rule: over the zone's centre, or with its own centre in the zone.
          const covers =
            label.left <= zone.centre + 1 && label.right >= zone.centre - 1;
          const inside =
            label.centre >= zone.left - 1 && label.centre <= zone.right + 1;
          expect(covers || inside, seen).toBe(true);
        }
        // A label with room on both sides is centred under its zone.
        const widest = shown.reduce((a, b) =>
          b.zone.right - b.zone.left > a.zone.right - a.zone.left ? b : a,
        );
        expect(
          Math.abs(widest.label.centre - widest.zone.centre),
          seen,
        ).toBeLessThanOrEqual(2);
      }).toPass({ timeout: 15000 });
    },
  );
  await verify(
    `${who}: the value over a card's track stands clear of its marker`,
    async () => {
      const gap = await box.evaluate((node) => {
        const at = (part) =>
          node.querySelector(`[data-part="${part}"]`).getBoundingClientRect();
        return at("card-track-marker").top - at("card-track-value").bottom;
      });
      expect(gap).toBeGreaterThan(0);
    },
  );
  await shot(author, "chart-story-track-card");
  if (viewport) await author.setViewportSize(viewport);
}

const STREAM_ROWS = [
  ["2026-01", 10, 90, 30],
  ["2026-02", 20, 80, 40],
  ["2026-03", 30, 70, 50],
  ["2026-04", 40, 60, 60],
];

/** A stream's bands are drawn without a value axis or grid lines, wherever it is drawn. */
async function runStream(
  origin,
  { author, who, api, check, verify, shot, folder, stamp },
) {
  const chart = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Stream chart ${stamp}`,
    kind: "chart",
    yaml: [
      "chart: 1",
      "title: Orders by region",
      "form: stream",
      "data:",
      "  columns:",
      "    - { key: month, label: Month, type: date }",
      "    - { key: north, label: North, type: number }",
      "    - { key: south, label: South, type: number }",
      "    - { key: west, label: West, type: number }",
      "  rows:",
      ...STREAM_ROWS.map(
        ([month, ...values]) => `    - ["${month}", ${values.join(", ")}]`,
      ),
      "encoding:",
      "  x: month",
      "  y: [north, south, west]",
      "parts:",
      "  - { id: chart, kind: chart, width: full }",
      "",
    ].join("\n"),
    schemaVersion: "1",
    dependencySelections: [],
  });
  const block = (type) =>
    [
      `:::chart{type="${type}" title="Block ${type}"}`,
      "Month,North,South,West",
      ...STREAM_ROWS.map((row) => row.join(",")),
      ":::",
      "",
    ].join("\n");
  const doc = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Stream report ${stamp}`,
    kind: "doc",
    yaml: [
      `# Stream report ${stamp}`,
      "",
      `::chart-asset{ref="ws/${chart.body?.id}"}`,
      "",
      block("stream"),
      block("area"),
    ].join("\n"),
    schemaVersion: "1",
    dependencySelections: [],
  });
  const title = `Stream story ${stamp}`;
  const story = await api(author, "POST", "/api/v1/stories", {
    folderId: folder.body?.id,
    title,
    yaml: [
      "---",
      "kind: customer-pitch",
      "template: corporate",
      `title: "${title}"`,
      'customer: ""',
      "story:",
      "  routes:",
      "    - id: rt-main",
      "      title: Main",
      "      default: true",
      "      stops: [s-open, s-stream]",
      "---",
      "",
      "--- {#s-open layout=cover}",
      `# ${title}`,
      "",
      "--- {#s-stream layout=title-content}",
      "# Orders this year",
      `::chart-asset{ref=ws/${chart.body?.id} caption="Orders"}`,
      "",
    ].join("\n"),
  });
  check(
    `Setup: ${who} saves a stream chart, a document and a story that place it`,
    chart.status === 201 && doc.status === 201 && story.status === 201,
    `${chart.status} ${doc.status} ${story.status} ${JSON.stringify([chart.body, doc.body, story.body]).slice(0, 600)}`,
  );

  /** Every drawn band chart under `scope`, in page order: its bands, and what shows of a scale. */
  const read = (scope) =>
    author.evaluate((scope) => {
      const shown = (node) => {
        const { width, height } = node.getBoundingClientRect();
        return (
          (width > 0 || height > 0) &&
          getComputedStyle(node).visibility !== "hidden"
        );
      };
      const charts = new Map();
      for (const path of document.querySelectorAll(`${scope} svg path`)) {
        const { width, height } = path.getBoundingClientRect();
        // A band is wide, has height and is filled; a line, a marker and an icon are not.
        if (width < 150 || height < 8) continue;
        if (/^(none|rgba\(0, 0, 0, 0\))$/.test(getComputedStyle(path).fill))
          continue;
        const svg = path.closest("svg");
        charts.set(svg, (charts.get(svg) ?? 0) + 1);
      }
      return [...charts].map(([svg, bands]) => {
        // The smallest element around the drawing that holds its axis as well.
        let around = svg.parentElement;
        while (
          around.parentElement &&
          !around.querySelector('[data-slot="y-axis"]')
        )
          around = around.parentElement;
        return {
          bands,
          axis: [...around.querySelectorAll('[data-slot="y-axis"]')].filter(
            shown,
          ).length,
          grid: [...around.querySelectorAll("[data-grid-mode] line")].filter(
            shown,
          ).length,
        };
      });
    }, scope);
  const bare = { bands: 3, axis: 0, grid: 0 };
  const drawsBare = async (scope) =>
    expect(async () => {
      expect(await read(scope)).toEqual([bare]);
    }).toPass({ timeout: 60000 });
  const drawsDocument = async (scope) =>
    expect(async () => {
      const [placed, stream, area, ...rest] = await read(scope);
      const seen = JSON.stringify([placed, stream, area, rest]);
      expect(rest, seen).toEqual([]);
      expect(placed, seen).toEqual(bare);
      expect(stream, seen).toEqual(bare);
      // The same reading finds the axis of a chart that has one.
      expect(area?.axis, seen).toBe(1);
      expect(area?.grid, seen).toBeGreaterThan(0);
    }).toPass({ timeout: 60000 });
  const open = async (hash) => {
    await author.goto(`${origin}/#${hash}`, { waitUntil: "domcontentloaded" });
    await author.reload({ waitUntil: "domcontentloaded" });
  };

  await open(`m/doc/${chart.body?.id}`);
  await verify(
    `${who}: a stream chart's own page draws its bands without a value axis`,
    () => drawsBare('[data-part="chart-sheet"]'),
  );
  await shot(author, "chart-stream-page");
  await author.locator('[data-slot="managed-document-edit"]').first().click();
  await author.locator('[data-add="mark"]').click({ timeout: 60000 });
  await verify(
    `${who}: the editor adds a range or a note to a stream, not a reference line`,
    async () => {
      await expect(author.locator('[data-add-mark="range"]')).toBeVisible();
      await expect(author.locator('[data-add-mark="note"]')).toBeVisible();
      await expect(
        author.locator('[data-add-mark="reference-line"]'),
      ).toHaveCount(0);
    },
  );
  await author.keyboard.press("Escape");

  await open(`story/${story.body?.id}/s-stream`);
  await verify(`${who}: on a slide a stream has no value axis`, () =>
    drawsBare('[data-slot="slide-scene"][data-scene="s-stream"]'),
  );
  await shot(author, "chart-stream-slide");

  await open(`m/doc/${doc.body?.id}`);
  await verify(
    `${who}: in a document a placed stream and a stream block have no value axis, an area block has one`,
    () => drawsDocument("body"),
  );
  await shot(author, "chart-stream-document");

  await author.evaluate(() => {
    window.__e2eStreamPrint = { before: window.print, asked: false };
    window.print = () => {
      window.__e2eStreamPrint.asked = true;
    };
  });
  await author
    .locator('[data-slot="diagram-toolbar"]')
    .getByRole("button", { name: "Export", exact: true })
    .click();
  await author.getByRole("menuitem", { name: "PDF", exact: true }).click();
  await author.waitForFunction(() => window.__e2eStreamPrint.asked, null, {
    timeout: 120000,
  });
  await author.emulateMedia({ media: "print" });
  await verify(`${who}: that document on paper draws them the same way`, () =>
    drawsDocument('[data-slot="document-print-surface"]'),
  );
  await shot(author, "chart-stream-paper");
  await author.emulateMedia({ media: null });
  await author.evaluate(() => {
    window.print = window.__e2eStreamPrint.before;
    window.dispatchEvent(new Event("afterprint"));
  });
}

/** The chart's steps and their titles, as the starter holds them. */
const STEPS = [
  ["step-overview", "Six regions, one year"],
  ["step-target", "The target"],
  ["step-lowest", "The one going the wrong way"],
];

/** DG-558: the chart as a scene of its own, added, presented and printed. */
async function chartScene(origin, walk) {
  const { author, who, api, check, verify, shot, chartId } = walk;
  const title = `Chart scene ${walk.stamp}`;
  const story = await api(author, "POST", "/api/v1/stories", {
    folderId: walk.folderId,
    title,
    yaml: [
      "---",
      "kind: customer-pitch",
      "template: corporate",
      `title: "${title}"`,
      'customer: ""',
      "story:",
      "  routes:",
      "    - id: rt-main",
      "      title: Main",
      "      default: true",
      "      stops: [s-open, s-end]",
      "  connections:",
      "    - { id: cn-1, from: s-open, to: s-end, meaning: continue }",
      "---",
      "",
      "--- {#s-open layout=cover}",
      `# ${title}`,
      "",
      "--- {#s-end layout=cover}",
      "# Thank you",
      "",
    ].join("\n"),
  });
  const id = story.body?.id;
  check(
    `Setup: ${who} saves a story of two slides`,
    story.status === 201 && typeof id === "string",
    `${story.status} ${JSON.stringify(story.body ?? "").slice(0, 400)}`,
  );

  // Added in the story map, from the dialog every scene is added with.
  await walk.openStoryMap(author, origin, id);
  const card = (key) => author.locator(`.react-flow__node[data-id="${key}"]`);
  await expect(card("s-open")).toBeVisible({ timeout: 60000 });
  await card("s-open").hover();
  await card("s-open")
    .locator('[data-slot="studio-card-add-after"]')
    .click({ timeout: 30000 });
  const chooser = author.locator('[data-slot="studio-chooser"]');
  await expect(chooser).toBeVisible({ timeout: 15000 });
  await chooser.locator('[data-kind="asset"]').click();
  await chooser
    .locator('input[data-slot="chooser-search"]')
    .fill(walk.chartTitle);
  const row = chooser
    .locator('[data-slot="chooser-assets"] [role="treeitem"]')
    .filter({ hasText: walk.chartTitle });
  await expect(row).toHaveCount(1, { timeout: 30000 });
  await row.click();
  await shot(author, "chart-scene-chooser");
  await chooser.locator('[data-slot="chooser-add"]').click();
  await expect(chooser).toBeHidden();
  await expect
    .poll(async () => (await walk.storyHead(author, id)).yaml, {
      timeout: 30000,
    })
    .toContain("type: chart");
  await walk.saveSettles(author);
  const text = (await walk.storyHead(author, id)).yaml;
  const sceneId = /type: chart\n\s+id: (\S+)/.exec(text)?.[1];
  check(
    `${who}: the chart added from the story map is one scene that names the chart and holds no beats`,
    text.match(/type: chart/g)?.length === 1 &&
      text.includes(`ref: ws/${chartId}`) &&
      !text.includes("beats:") &&
      typeof sceneId === "string",
    text.slice(0, 900),
  );
  await verify(`${who}: the map's card draws the chart`, async () => {
    await expect(
      card(sceneId).locator(
        '[data-thumbnail="chart"] [data-part="chart-step-figure"] svg',
      ),
    ).not.toHaveCount(0, { timeout: 60000 });
  });
  await shot(author, "chart-scene-map");

  // Presented: one press per step, forward and back; the press after the last step leaves.
  await author.goto(`${origin}/#story/${id}/s-open&present`, {
    waitUntil: "domcontentloaded",
  });
  await author.reload({ waitUntil: "domcontentloaded" });
  const view = author.locator('[data-slot="presenter-view"]');
  await expect(view).toHaveAttribute("data-scene", "s-open", {
    timeout: 60000,
  });
  const stage = author.locator(
    `[data-story-stage][data-scene="${sceneId}"]:not([hidden]):not([data-stage-layer="leave"]):not([inert])`,
  );
  const press = async (key) => {
    await author.evaluate(() =>
      document.activeElement instanceof HTMLElement
        ? document.activeElement.blur()
        : undefined,
    );
    await author.keyboard.press(key);
  };
  const onStep = async (index) => {
    const [step, heading] = STEPS[index];
    await expect(view).toHaveAttribute("data-scene", sceneId, {
      timeout: 30000,
    });
    await expect(view).toHaveAttribute("data-beat", String(index));
    const figure = stage.locator('[data-part="chart-step-figure"]').first();
    await expect(figure).toHaveAttribute("data-chart-step", step, {
      timeout: 60000,
    });
    await expect(figure.locator('[data-part="chart-step-text"]')).toContainText(
      heading,
    );
    await expect(figure.locator("svg").first()).toBeVisible({ timeout: 60000 });
    return figure.evaluate((node) => {
      const box = node.getBoundingClientRect();
      const sheet = node
        .querySelector('[data-part="chart-sheet"]')
        .getBoundingClientRect();
      return {
        width: Math.round(sheet.width),
        covered: (sheet.width * sheet.height) / (box.width * box.height),
        whole:
          sheet.left >= box.left - 1 &&
          sheet.top >= box.top - 1 &&
          sheet.right <= box.right + 1 &&
          sheet.bottom <= box.bottom + 1,
      };
    });
  };
  const sizes = [];
  await verify(
    `${who}: presented, each of the chart's three steps is one press, with its own text`,
    async () => {
      for (const index of STEPS.keys()) {
        await press("PageDown");
        sizes.push(await onStep(index));
        await shot(author, `chart-scene-step-${index + 1}`);
      }
    },
  );
  check(
    `${who}: presented, the chart is whole, fills more than half of the stage and keeps its size from step to step`,
    sizes.length === STEPS.length &&
      sizes.every(
        (size) =>
          size.whole && size.covered > 0.5 && size.width === sizes[0].width,
      ),
    JSON.stringify(sizes),
  );
  await verify(
    `${who}: back shows the step before, and the press after the last step leaves the chart`,
    async () => {
      await press("PageUp");
      await onStep(1);
      await press("PageDown");
      await onStep(2);
      await press("PageDown");
      await expect(view).toHaveAttribute("data-scene", "s-end", {
        timeout: 30000,
      });
    },
  );

  // The PDF's source: one sheet for the scene, with every step on it.
  await author.goto(`${origin}/#story/${id}&print-pdf&draft`, {
    waitUntil: "domcontentloaded",
  });
  await author.reload({ waitUntil: "domcontentloaded" });
  await verify(
    `${who}: the story's print page has one sheet for the chart, with its three steps drawn`,
    async () => {
      const print = author.locator('[data-slot="story-print"]');
      await expect(print).toHaveAttribute("data-state", "ready", {
        timeout: 60000,
      });
      await expect(print.locator("[data-render-page]")).toHaveCount(3);
      const figures = print.locator(
        `[data-scene="${sceneId}"] [data-part="chart-steps-sheet"] [data-part="chart-step-figure"]`,
      );
      await expect(figures).toHaveCount(STEPS.length);
      for (const [index, [step, heading]] of STEPS.entries()) {
        const figure = figures.nth(index);
        await expect(figure).toHaveAttribute("data-chart-step", step);
        await expect(figure).toContainText(heading);
        await expect(figure.locator("svg").first()).toBeVisible();
      }
    },
  );
  await shot(author, "chart-scene-print");
  await chartScenePdf(id, walk);
}

/** The PDF the render service makes of the story's draft, as its author downloads it. */
async function chartScenePdf(id, walk) {
  const { author, who, check } = walk;
  const { revisionId } = await walk.storyHead(author, id);
  const answer = await author.evaluate(
    async ({ path, body }) => {
      const csrf = (
        await (await fetch("/api/auth/csrf", { cache: "no-store" })).json()
      ).token;
      const response = await fetch(path, {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
        body: JSON.stringify(body),
      });
      const bytes = new Uint8Array(await response.arrayBuffer());
      let binary = "";
      for (let at = 0; at < bytes.length; at += 0x8000)
        binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
      return {
        status: response.status,
        type: response.headers.get("content-type") ?? "",
        base64: btoa(binary),
      };
    },
    {
      path: `/api/v1/stories/${id}/pdf`,
      body: { acknowledgeUngoverned: true, revisionId },
    },
  );
  const pdf = Buffer.from(answer.base64, "base64");
  if (!walk.renderService) {
    const text = pdf.toString("utf8");
    check(
      `${who}: without a render service the PDF of a story with a chart scene answers 503 render-unavailable (documented)`,
      answer.status === 503 && text.includes('"render-unavailable"'),
      `${answer.status} ${text.slice(0, 200)}`,
    );
    walk.skip(
      "PDF of a story with a chart scene: the walk's server has no render service (ATLAS_RENDER_SERVICE_URL and ATLAS_RENDER_SERVICE_TOKEN unset), so only the documented 503 render-unavailable was proven",
    );
    return;
  }
  const isPdf =
    answer.status === 200 &&
    answer.type.startsWith("application/pdf") &&
    pdf.subarray(0, 4).toString("latin1") === "%PDF";
  check(
    `${who}: the author downloads the draft with the chart scene as a PDF`,
    isPdf,
    `${answer.status} ${answer.type} ${isPdf ? "" : pdf.toString("utf8").slice(0, 300)}`,
  );
  if (!isPdf) return;
  writeFileSync(join(walk.evidence, "chart-scene.pdf"), pdf);
  const pages = pdfPageExtents(pdf);
  const seen = pages
    .map(
      (page) =>
        `${page.drawnWidth.toFixed(0)}x${page.drawnHeight.toFixed(0)} of ${page.width}x${page.height} pt, ${page.strokes} lines`,
    )
    .join("; ");
  check(
    `${who}: the PDF has three pages, and each page's content fills its page`,
    pdfPageCount(pdf) === 3 &&
      pages.length === 3 &&
      pages.every(
        (page) =>
          page.drawnWidth >= page.width * 0.98 &&
          page.drawnHeight >= page.height * 0.98,
      ),
    seen,
  );
  // Six regions, so six lines in each step's drawing. A placeholder page has none of them.
  check(
    `${who}: the PDF's second page draws the chart's lines once for each step, and the slides around it draw none`,
    pages[1]?.strokes >= 6 * STEPS.length &&
      pages[0].strokes < 6 &&
      pages[2].strokes < 6,
    seen,
  );
}
