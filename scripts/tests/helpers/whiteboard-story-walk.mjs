/**
 * DG-539: a whiteboard as a scene of a story.
 *
 * An author saves the wb-small board (three walkthrough steps, st-1 to st-3) and a story whose
 * route runs from a cover slide through a whiteboard scene that names the board to a closing slide.
 * Presented, each of the board's steps is one press, forward and back, with the step's own words
 * under the board and no second set of step buttons; the press after the last step leaves the
 * scene for the closing slide. The story's print page (the PDF's source) has one sheet for the
 * scene: the board's overview, and its three steps listed in words.
 *
 * Who may not read the board gets the scene's placeholder: proven on PostgreSQL by
 * scripts/integration/managed-whiteboard-story.test.mjs, not repeated here.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";

const SMALL = readFileSync(
  new URL("../fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
const SCENE = "sc-board";
/** The steps of wb-small, in order, and the caption each one shows when it has one. */
const STEPS = [
  ["st-1", "The ingest API takes every write."],
  ["st-2", null],
  ["st-3", "Storage keeps events for 30 days."],
];

export async function runWhiteboardStoryWalk(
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
    name: `Whiteboard story ${stamp}`,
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
  const title = `Board story ${stamp}`;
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
      "      title: Ingest tour",
      `      ref: ws/${board.body?.id}`,
      "      fallback: The ingest board",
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
    `Setup: ${who} saves the wb-small board and a story with a scene that names it`,
    folder.status === 201 &&
      board.status === 201 &&
      story.status === 201 &&
      typeof id === "string",
    `${folder.status} ${board.status} ${story.status} ${JSON.stringify(story.body ?? "").slice(0, 600)}`,
  );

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
    `[data-story-stage][data-scene="${SCENE}"]:not([hidden]):not([data-stage-layer="leave"]):not([inert])`,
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
    const [step, caption] = STEPS[index];
    await expect(view).toHaveAttribute("data-scene", SCENE, {
      timeout: 30000,
    });
    await expect(view).toHaveAttribute("data-beat", String(index));
    const words = stage.locator('[data-slot="whiteboard-walk"]');
    await expect(words).toHaveAttribute("data-step", step, { timeout: 60000 });
    if (caption)
      await expect(
        words.locator('[data-slot="whiteboard-walk-caption"]'),
      ).toHaveText(caption);
    await expect(
      stage.locator(
        '[data-slot="whiteboard-walk-next"], [data-slot="whiteboard-walk-previous"], [data-slot="whiteboard-walk-end"]',
      ),
    ).toHaveCount(0);
    await expect(
      stage.locator('[data-slot="whiteboard-scene"]').first(),
    ).toBeVisible();
  };
  await verify(
    `${who}: presented, each of the board's three steps is one press, with its own words and no step buttons of its own`,
    async () => {
      for (const index of STEPS.keys()) {
        await press("PageDown");
        await onStep(index);
        await shot(author, `whiteboard-scene-step-${index + 1}`);
      }
    },
  );
  await verify(
    `${who}: back shows the step before, and the press after the last step leaves the board`,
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

  // The PDF's source: one sheet for the scene, the board's overview and its steps in words.
  await author.goto(`${origin}/#story/${id}&print-pdf&draft`, {
    waitUntil: "domcontentloaded",
  });
  await author.reload({ waitUntil: "domcontentloaded" });
  await verify(
    `${who}: the story's print page has one sheet for the board, its overview drawn and its three steps listed`,
    async () => {
      const print = author.locator('[data-slot="story-print"]');
      await expect(print).toHaveAttribute("data-state", "ready", {
        timeout: 60000,
      });
      await expect(print.locator("[data-render-page]")).toHaveCount(3);
      const sheet = print.locator('[data-slot="print-whiteboard"]');
      await expect(sheet).toHaveCount(1);
      await expect(
        sheet.locator('[data-slot="print-whiteboard-board"] svg'),
      ).toBeVisible();
      const steps = sheet.locator('[data-slot="print-whiteboard-steps"] li');
      await expect(steps).toHaveCount(STEPS.length);
      await expect(steps.nth(0)).toContainText(STEPS[0][1]);
      await expect(steps.nth(2)).toContainText(STEPS[2][1]);
    },
  );
  await shot(author, "whiteboard-scene-print");
}
