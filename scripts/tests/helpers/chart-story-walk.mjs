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
 */
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { CHART_STARTERS } from "../../../src/spec/chart-starters.mjs";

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
}
