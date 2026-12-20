/**
 * DG-544 S3 (G12): a whiteboard scene presented with the audience window.
 *
 * An author saves the wb-small board (three walkthrough steps, st-1 to st-3) and a story whose
 * route runs from a cover slide through a whiteboard scene that names the board to a closing slide.
 *
 * - Live: presented with the audience window open, every press through the board's steps (and
 *   one back) leaves both windows on the same scene and beat; the audience draws the board on the
 *   step's own words, with no step buttons of the board's and no presenter element. The audience
 *   board is a projection: it shows no zoom controls, while the presenter's board keeps them
 *   (DG-620).
 * - Static fallback: when the audience window cannot read the board (its read of the board's
 *   revision fails, as on a blocked network), it shows the scene's authored fallback in step with
 *   the presenter, who still draws the board, and the closing slide follows as usual.
 *
 * The failing read is a test route on the audience's requests only; the product has no hook for
 * it. The route is removed in `finally`, so a failed check cannot leak it into later checks.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";

const SMALL = readFileSync(
  new URL("../fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
const SCENE = "sc-board";
const SCENE_TITLE = "Ingest tour";
const FALLBACK = "The ingest board";
/** The steps of wb-small, in order, and the caption each one shows when it has one. */
const STEPS = [
  ["st-1", "The ingest API takes every write."],
  ["st-2", null],
  ["st-3", "Storage keeps events for 30 days."],
];
const BOARD_BUTTONS =
  '[data-slot="whiteboard-walk-next"], [data-slot="whiteboard-walk-previous"], [data-slot="whiteboard-walk-end"]';
/** The board's zoom controls: the group and its fit, zoom out, zoom in and zoom level. */
const ZOOM_CONTROLS =
  '[data-slot="whiteboard-zoom"], [data-slot^="whiteboard-zoom-"]';

/** The stage section a window shows for `scene`. */
const stageOf = (page, scene) =>
  page.locator(
    `[data-story-stage][data-scene="${scene}"]:not([hidden]):not([data-stage-layer="leave"])`,
  );

export async function runWhiteboardPresentWalk(
  origin,
  { admin: author, api, check, verify, shot, personalRootId },
) {
  const stamp = randomUUID().slice(0, 8);
  const rootId = await personalRootId(author);
  const folder = await api(author, "POST", "/api/v1/folders", {
    parentId: rootId,
    name: `Whiteboard present ${stamp}`,
    accessMode: "inherited",
    grants: [],
  });
  const board = await api(author, "POST", "/api/v1/documents", {
    folderId: folder.body?.id,
    title: `Ingest board ${stamp}`,
    kind: "whiteboard",
    yaml: SMALL,
    schemaVersion: "1",
    dependencySelections: [],
  });
  const boardId = board.body?.id;
  const title = `Board present ${stamp}`;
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
      "  scenes:",
      "    - type: whiteboard",
      `      id: ${SCENE}`,
      `      title: ${SCENE_TITLE}`,
      `      ref: ws/${boardId}`,
      `      fallback: ${FALLBACK}`,
      "  routes:",
      "    - id: rt-main",
      "      title: Main",
      "      default: true",
      `      stops: [s-open, ${SCENE}, s-end]`,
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
    "G12 setup: the wb-small board and a story whose second scene presents it",
    folder.status === 201 &&
      board.status === 201 &&
      story.status === 201 &&
      typeof boardId === "string" &&
      typeof id === "string",
    `${folder.status} ${board.status} ${story.status} ${JSON.stringify(story.body ?? "").slice(0, 600)}`,
  );
  if (typeof id !== "string" || typeof boardId !== "string") return;

  const view = author.locator('[data-slot="presenter-view"]');
  const present = async () => {
    await author.goto(`${origin}/#story/${id}/s-open&present`, {
      waitUntil: "domcontentloaded",
    });
    await author.reload({ waitUntil: "domcontentloaded" });
    await expect(view).toHaveAttribute("data-scene", "s-open", {
      timeout: 60000,
    });
  };
  const press = async (key) => {
    await author.evaluate(() =>
      document.activeElement instanceof HTMLElement
        ? document.activeElement.blur()
        : undefined,
    );
    await author.keyboard.press(key);
  };
  const openAudience = async () => {
    const [audience] = await Promise.all([
      author.context().waitForEvent("page", { timeout: 30000 }),
      author.locator('[data-present-control="open-audience"]').click(),
    ]);
    const shown = audience.locator('[data-slot="audience-window"]');
    await expect(shown).toBeVisible({ timeout: 60000 });
    return { audience, shown };
  };
  /** The presenter stands on `scene` at `beat`; the audience window shows the same. */
  const inStep = async (shown, scene, beat) => {
    await expect(view).toHaveAttribute("data-scene", scene, {
      timeout: 30000,
    });
    await expect(view).toHaveAttribute("data-beat", String(beat));
    await expect(shown).toHaveAttribute("data-scene", scene, {
      timeout: 15000,
    });
    await expect(shown).toHaveAttribute("data-beat", String(beat), {
      timeout: 15000,
    });
  };
  /** A window draws the board on step `index`, with the step's words and no buttons of its own. */
  const drawsStep = async (page, index) => {
    const [step, caption] = STEPS[index];
    const stage = stageOf(page, SCENE);
    const words = stage.locator('[data-slot="whiteboard-walk"]');
    await expect(words).toHaveAttribute("data-step", step, { timeout: 60000 });
    if (caption)
      await expect(
        words.locator('[data-slot="whiteboard-walk-caption"]'),
      ).toHaveText(caption);
    await expect(stage.locator(BOARD_BUTTONS)).toHaveCount(0);
    await expect(
      stage.locator('[data-slot="whiteboard-scene"]').first(),
    ).toBeVisible();
  };
  const closingSlide = async (audience) =>
    expect(stageOf(audience, "s-end")).toContainText("Thank you", {
      timeout: 30000,
    });

  // Live: both windows in step through every step of the board.
  await present();
  let audience = null;
  try {
    const opened = await openAudience();
    audience = opened.audience;
    const { shown } = opened;
    await verify(
      "G12 live: at every press through the board's steps the audience window shows the presenter's step, the board drawn on the step's words and without zoom controls, which the presenter's board keeps",
      async () => {
        for (const index of STEPS.keys()) {
          await press("PageDown");
          await inStep(shown, SCENE, index);
          await drawsStep(author, index);
          await drawsStep(audience, index);
          await expect(audience.locator('[data-slot^="present-"]')).toHaveCount(
            0,
          );
          // DG-620: the audience window is a projection; only the presenter's board can zoom.
          await expect(
            stageOf(audience, SCENE).locator(ZOOM_CONTROLS),
          ).toHaveCount(0);
          await expect(
            stageOf(author, SCENE).locator('[data-slot="whiteboard-zoom"]'),
          ).toBeVisible();
        }
        await shot(audience, "whiteboard-present-audience-step-3");
        await press("PageUp");
        await inStep(shown, SCENE, 1);
        await drawsStep(audience, 1);
        await press("PageDown");
        await inStep(shown, SCENE, 2);
        await press("PageDown");
        await inStep(shown, "s-end", 0);
        await closingSlide(audience);
      },
    );
  } finally {
    await audience?.close().catch(() => {});
  }

  // Static fallback: the audience cannot read the board; the presenter still can.
  const blocked = [];
  const boardRead = (url) =>
    url.pathname.startsWith(`/api/v1/documents/${boardId}/revisions/`);
  const failForAudience = async (route) => {
    let page = null;
    try {
      page = route.request().frame().page();
    } catch {
      page = null;
    }
    if (page === author) return route.continue();
    blocked.push(new URL(route.request().url()).pathname);
    return route.abort("blockedbyclient");
  };
  audience = null;
  await author.context().route(boardRead, failForAudience);
  try {
    await present();
    const opened = await openAudience();
    audience = opened.audience;
    const { shown } = opened;
    await verify(
      "G12 fallback: when the audience window cannot read the board it shows the scene's static fallback in step with the presenter, who still draws the board",
      async () => {
        for (const index of STEPS.keys()) {
          await press("PageDown");
          await inStep(shown, SCENE, index);
          await drawsStep(author, index);
          const stage = stageOf(audience, SCENE);
          const card = stage.locator('[data-slot="story-stage-placeholder"]');
          await expect(card).toContainText(FALLBACK, { timeout: 30000 });
          await expect(card).toContainText(SCENE_TITLE);
          await expect(
            stage.locator('[data-slot="whiteboard-scene"]'),
          ).toHaveCount(0);
        }
        await shot(audience, "whiteboard-present-audience-fallback");
        await press("PageDown");
        await inStep(shown, "s-end", 0);
        await closingSlide(audience);
      },
    );
    check(
      "G12 fallback: only the audience window's read of the board failed",
      blocked.length > 0,
      JSON.stringify(blocked.slice(0, 3)),
    );
  } finally {
    await author.context().unroute(boardRead, failForAudience);
    await audience?.close().catch(() => {});
  }
}
