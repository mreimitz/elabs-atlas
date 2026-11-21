/**
 * DG-367 walk step: the running app changes scenes on one stage with two layers and plays the
 * transition it resolved (RS-32 motion contract, sections 2 and 3).
 *
 * - The story page: Next shows a leave layer and an enter layer together while the stage names
 *   a transition and the direction forward; Back plays the same transition mirrored (direction
 *   back); never more than one leave layer.
 * - Present with the audience window open: the presenter's stage and the audience window's stage
 *   name the same transition and direction for the same step, forward and back.
 *
 * The stage's attributes stand only while a transition plays (about 400 ms), so each page keeps
 * a recorder on its stage host (a MutationObserver) and the checks read what it saw.
 *
 * Registered by `scripts/tests/managed-e2e-browser.mjs` (deps as its story workflow step passes
 * them: api, check, shot, personalRootId).
 */
import { expect } from "@playwright/test";
import { readFileSync } from "node:fs";

/** What the contract names (section 4): a played step names one of these. */
const PLAYED = new Set(["fade", "slide", "zoom", "auto"]);

/** Starts recording what the stage at `selector` names, and its layers, at every change. */
async function record(page, selector) {
  await page.locator(selector).first().waitFor({ state: "attached" });
  await page.evaluate((selector) => {
    const host = document.querySelector(selector);
    const seen = [];
    const read = () => ({
      transition: host.getAttribute("data-transition"),
      direction: host.getAttribute("data-direction"),
      enter: host.querySelectorAll(':scope > [data-stage-layer="enter"]')
        .length,
      leave: host.querySelectorAll(':scope > [data-stage-layer="leave"]')
        .length,
    });
    window.__sceneMotion?.observer.disconnect();
    const observer = new MutationObserver(() => seen.push(read()));
    observer.observe(host, {
      attributes: true,
      subtree: true,
      childList: true,
      attributeFilter: [
        "data-transition",
        "data-direction",
        "data-stage-layer",
      ],
    });
    window.__sceneMotion = { seen, observer };
  }, selector);
}

/** What the recorder saw since the last call (and forgets it). */
const seen = (page) => page.evaluate(() => window.__sceneMotion.seen.splice(0));

/** The first moment of a played step: both layers on the stage and a transition named. */
const playedStep = (moments) =>
  moments.find(
    (m) =>
      m.transition !== null &&
      m.transition !== "none" &&
      m.enter === 1 &&
      m.leave === 1,
  ) ?? null;

/** Waits until the stage names nothing (the transition is over). */
const settled = (page, selector) =>
  expect(page.locator(selector).first()).not.toHaveAttribute(
    "data-transition",
    /.*/,
    { timeout: 15000 },
  );

export async function runSceneMotionWalk(origin, { admin }, helpers) {
  const { api, check, shot, personalRootId } = helpers;
  const stamp = Date.now();
  const source = readFileSync(
    new URL(
      "../../../tests/fixtures/stories/concept-data-to-decisions.md",
      import.meta.url,
    ),
    "utf8",
  ).replace(
    'title: "From data to decisions"',
    `title: "Scene motion ${stamp}"`,
  );
  const created = await api(admin, "POST", "/api/v1/stories", {
    folderId: await personalRootId(admin),
    title: `Scene motion ${stamp}`,
    yaml: source,
  });
  check(
    "Scene motion: create a story of slides",
    created.status === 201,
    JSON.stringify(created.body?.error ?? created.status),
  );
  if (created.status !== 201) return;
  const id = created.body.id;
  await admin.emulateMedia({ reducedMotion: "no-preference" });

  const scene = admin.locator('[data-slot="explore-scene"]');
  const STAGE = '[data-explore="stage"]';
  /** Presses `key` until the scene shown is another one (a slide steps its beats first). */
  const pressUntilScene = async (press, locator, from) => {
    for (let n = 0; n < 8; n += 1) {
      await press();
      try {
        await expect(locator).not.toHaveAttribute("data-scene", from, {
          timeout: 3000,
        });
        return locator.getAttribute("data-scene");
      } catch {
        // Still on `from`: a beat moved; press again.
      }
    }
    return from;
  };
  const key = (name) => async () => {
    await admin
      .locator(STAGE)
      .focus()
      .catch(() => undefined);
    await admin.keyboard.press(name);
  };

  await admin.goto(`${origin}/#story/${id}/s-open`, {
    waitUntil: "domcontentloaded",
  });
  await expect(scene).toHaveAttribute("data-scene", "s-open", {
    timeout: 60000,
  });
  await record(admin, STAGE);

  const forwardTo = await pressUntilScene(key("ArrowRight"), scene, "s-open");
  await settled(admin, STAGE);
  const onward = await seen(admin);
  const forward = playedStep(onward);
  check(
    "Scene motion: Next on the story page shows a leave and an enter layer while the stage names its transition, forward",
    forwardTo !== "s-open" &&
      forward !== null &&
      PLAYED.has(forward.transition) &&
      forward.direction === "forward" &&
      onward.every((m) => m.leave <= 1),
    JSON.stringify({ forwardTo, onward }),
  );

  const backTo = await pressUntilScene(key("ArrowLeft"), scene, forwardTo);
  await settled(admin, STAGE);
  const returning = await seen(admin);
  const back = playedStep(returning);
  check(
    "Scene motion: Back plays the same transition mirrored (direction back), one leave layer at most",
    backTo === "s-open" &&
      back !== null &&
      back.transition === forward?.transition &&
      back.direction === "back" &&
      returning.every((m) => m.leave <= 1),
    JSON.stringify({ backTo, returning }),
  );
  await shot(admin, "scene-motion-story-page");

  // Present, with the audience window open: both stages play the same step the same way.
  const present = admin
    .locator('[data-story-action="present"]')
    .filter({ visible: true });
  if (await present.count()) await present.click();
  else {
    await admin.locator('[data-slot="document-file-menu"]').click();
    await admin.getByRole("menuitem", { name: /^Present\b/ }).click();
  }
  const presenter = admin.locator('[data-slot="presenter-view"]');
  await expect(presenter).toHaveAttribute("data-scene", "s-open", {
    timeout: 60000,
  });
  const audienceOpened = admin.context().waitForEvent("page");
  await admin.locator('[data-present-control="open-audience"]').click();
  const audience = await audienceOpened;
  try {
    await audience.emulateMedia({ reducedMotion: "no-preference" });
    const watching = audience.locator('[data-slot="audience-window"]');
    await expect(watching).toHaveAttribute("data-scene", "s-open", {
      timeout: 60000,
    });
    const PRESENT_STAGE = '[data-slot="present-stage-host"]';
    const AUDIENCE_STAGE = '[data-slot="audience-stage-host"]';
    await record(admin, PRESENT_STAGE);
    await record(audience, AUDIENCE_STAGE);

    const control = (op) => async () => {
      await admin.bringToFront();
      await admin.locator(`[data-present-control="${op}"]`).click();
    };
    const step = async (op, from) => {
      const to = await pressUntilScene(control(op), presenter, from);
      await expect(watching).toHaveAttribute("data-scene", to, {
        timeout: 15000,
      });
      await settled(admin, PRESENT_STAGE);
      await settled(audience, AUDIENCE_STAGE);
      return {
        to,
        presenter: playedStep(await seen(admin)),
        audience: playedStep(await seen(audience)),
      };
    };
    const ahead = await step("continue", "s-open");
    check(
      "Scene motion: presenter and audience window play the same transition for Next",
      ahead.to !== "s-open" &&
        ahead.presenter !== null &&
        PLAYED.has(ahead.presenter.transition) &&
        ahead.presenter.direction === "forward" &&
        ahead.audience?.transition === ahead.presenter.transition &&
        ahead.audience?.direction === "forward",
      JSON.stringify(ahead),
    );
    const behind = await step("back", ahead.to);
    check(
      "Scene motion: presenter and audience window play the same mirrored transition for Back",
      behind.to === "s-open" &&
        behind.presenter?.transition === ahead.presenter?.transition &&
        behind.presenter?.direction === "back" &&
        behind.audience?.transition === behind.presenter?.transition &&
        behind.audience?.direction === "back",
      JSON.stringify(behind),
    );
    await shot(audience, "scene-motion-audience");
    const end = admin.locator('[data-present-control="end"]');
    await end.click();
    await expect(end).toHaveAccessibleName("Close");
    await end.click();
    await expect(presenter).toBeHidden();
  } finally {
    await audience.close();
  }
}
