/**
 * DG-239 milestone 1: an illustration's story walk plays like a diagram's, on the canvas and in
 * the published viewer, and under reduced motion each step shows a static frame.
 *
 * The free-drawn animated fixture (its own SVG with draw, flow and pulse motion, and a three-step
 * story) is saved as a diagram. Then:
 * - canvas with reduced motion: the drawing is still (`data-motion-off`, no SMIL element, no
 *   running animation) and the walk holds each step's parts;
 * - Export > Interactive HTML, opened as a file: the viewer plays the motion and the walk holds
 *   the same parts per step as the canvas (parity);
 * - the same file with reduced motion: still, and the same parts per step.
 *
 * Motion on the canvas with the walk is `illustrationKindWalk`'s; this step adds what it does
 * not cover. Called from managed-e2e-browser.mjs with `{ apiAgain, check, verify, shot, root, out }`.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { expect } from "@playwright/test";

const FIGURE = {
  file: "src/spec/dialect/__fixtures__/illustration/animated-pipeline.yaml",
  total: 3,
  steps: [
    ["sources", "stream"],
    ["processor", "status"],
    ["load", "engine"],
  ],
};

const DRAWING =
  '[data-slot="illustration-figure"] svg[data-atlas-illustration]';

/** What the drawing shows right now: held parts, motion state, live SMIL and running animations. */
const frame = (drawing) =>
  drawing.evaluate((svg) => ({
    held: [...svg.querySelectorAll("[data-held]")]
      .map((one) => one.getAttribute("data-part"))
      .sort(),
    off: svg.hasAttribute("data-motion-off"),
    ready: svg.hasAttribute("data-motion-ready"),
    smil: svg.querySelectorAll("animate, animateTransform, animateMotion")
      .length,
    running: svg
      .getAnimations({ subtree: true })
      .filter((one) => one.playState === "running").length,
  }));

export async function runIllustrationStoryWalk(
  origin,
  { admin, adminName },
  deps,
) {
  const { apiAgain, check, verify, shot, root, out } = deps;
  const who = `${adminName}: illustration story walk`;
  const errorsBefore = admin.errors.length;
  const serverErrorsBefore = admin.serverErrors.length;
  const personal = await apiAgain(admin, "GET", "/api/v1/personal?limit=50");
  const diagramsFolder = (personal.body?.children?.items ?? []).find(
    (folder) => folder.slot === "personal-diagrams",
  );
  const title = `E2E illustration story ${randomUUID().slice(0, 8)}`;
  const yaml = readFileSync(resolve(root, FIGURE.file), "utf8").replace(
    /^title: .*$/m,
    `title: ${title}`,
  );
  const made = await apiAgain(admin, "POST", "/api/v1/documents", {
    folderId: diagramsFolder?.id,
    title,
    kind: "diagram",
    yaml,
    schemaVersion: "2",
    dependencySelections: [],
  });
  check(
    `Setup: ${who}: the animated fixture saves as a diagram without errors`,
    made.status === 201 &&
      !(made.body?.diagnostics ?? []).some((one) => one.severity === "error"),
    `${made.status} ${JSON.stringify(made.body?.diagnostics ?? made.body?.code ?? "")}`,
  );
  if (made.status !== 201) return;

  /**
   * Walks the story on `page` and returns the held parts per step. With `still`, every step's
   * frame is checked to be static (motion off, no SMIL left, nothing running).
   */
  const walkStory = async (page, where, still) => {
    const drawing = page.locator(DRAWING).first();
    await verify(`${who} (${where}): the drawing and its walk show`, () =>
      expect(
        page.getByRole("button", {
          name: `Walk through ${FIGURE.total} steps`,
        }),
      ).toBeVisible({ timeout: 120000 }),
    );
    await page
      .getByRole("button", { name: `Walk through ${FIGURE.total} steps` })
      .click();
    const seen = [];
    for (const [index, parts] of FIGURE.steps.entries()) {
      if (index > 0)
        await page.getByRole("button", { name: "Next step" }).click();
      await verify(
        `${who} (${where}): step ${index + 1} holds ${parts.join(" and ") || "no part"}`,
        async () => {
          await expect(
            page
              .locator(`[aria-label="Step ${index + 1} of ${FIGURE.total}"]`)
              .first(),
          ).toBeVisible({ timeout: 30000 });
          await expect
            .poll(async () => (await frame(drawing)).held, { timeout: 15000 })
            .toEqual([...parts].sort());
        },
      );
      if (still)
        await verify(
          `${who} (${where}): step ${index + 1} under reduced motion is a static frame`,
          () =>
            expect
              .poll(
                async () => {
                  const { off, smil, running } = await frame(drawing);
                  return { off, smil, running };
                },
                { timeout: 15000 },
              )
              .toEqual({ off: true, smil: 0, running: 0 }),
        );
      seen.push((await frame(drawing)).held);
    }
    return seen;
  };

  // 1. The canvas under reduced motion.
  await admin.emulateMedia({ reducedMotion: "reduce" });
  let canvasSteps = [];
  try {
    await admin.goto(`${origin}/#m/doc/${made.body?.id}`, {
      waitUntil: "domcontentloaded",
    });
    await admin.reload({ waitUntil: "domcontentloaded" });
    canvasSteps = await walkStory(admin, "canvas, reduced motion", true);
    await shot(admin, "illustration-story-canvas-reduced");
  } finally {
    await admin.emulateMedia({ reducedMotion: null });
  }

  // 2. Export > Interactive HTML from the same page.
  await admin.reload({ waitUntil: "domcontentloaded" });
  await expect(admin.locator(DRAWING).first()).toBeVisible({ timeout: 120000 });
  const wide = admin
    .locator('[data-slot="diagram-toolbar"]')
    .getByRole("button", { name: "Export", exact: true });
  if (await wide.isVisible()) {
    await expect(wide).toBeEnabled({ timeout: 60000 });
    await wide.click();
  } else {
    await admin.getByRole("button", { name: "Diagram options" }).click();
    await admin.getByRole("menuitem", { name: "Export", exact: true }).click();
  }
  const published = join(out, "illustration-story-viewer.html");
  const [download] = await Promise.all([
    admin.waitForEvent("download", { timeout: 120000 }),
    admin
      .getByRole("menuitem", { name: "Interactive HTML", exact: true })
      .click(),
  ]);
  await download.saveAs(published);

  // 3. The viewer with motion, then with reduced motion.
  for (const reduced of [false, true]) {
    const where = reduced ? "viewer, reduced motion" : "viewer";
    const view = await admin.context().newPage();
    const viewErrors = [];
    view.on("pageerror", (error) => viewErrors.push(error.message));
    try {
      if (reduced) await view.emulateMedia({ reducedMotion: "reduce" });
      await view.goto(pathToFileURL(published).href);
      if (!reduced) {
        const drawing = view.locator(DRAWING).first();
        await verify(
          `${who} (${where}): the drawing plays its motion`,
          async () => {
            await expect(drawing).toHaveAttribute("data-motion-ready", "", {
              timeout: 60000,
            });
            await expect(drawing).not.toHaveAttribute("data-motion-off", "");
            await expect(
              drawing.locator('[data-part="stream"][data-motion-play~="flow"]'),
            ).toBeAttached();
          },
        );
      }
      const viewerSteps = await walkStory(view, where, reduced);
      check(
        `${who} (${where}): every step holds the same parts as on the canvas`,
        JSON.stringify(viewerSteps) === JSON.stringify(canvasSteps),
        `viewer ${JSON.stringify(viewerSteps)} canvas ${JSON.stringify(canvasSteps)}`,
      );
      await shot(
        view,
        reduced
          ? "illustration-story-viewer-reduced"
          : "illustration-story-viewer",
      );
      check(
        `${who} (${where}): no page error`,
        viewErrors.length === 0,
        viewErrors.join(" | "),
      );
    } finally {
      await view.close();
    }
  }

  await admin.goto(`${origin}/#home`, { waitUntil: "domcontentloaded" });
  const fresh = admin.errors.slice(errorsBefore);
  check(`${who}: no page error`, fresh.length === 0, fresh.join(" | "));
  const failed = admin.serverErrors.slice(serverErrorsBefore);
  check(
    `${who}: no server error (5xx)`,
    failed.length === 0,
    failed.join(", "),
  );
}
