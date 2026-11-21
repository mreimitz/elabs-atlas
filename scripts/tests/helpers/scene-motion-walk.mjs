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
 * `runSceneKindsMotionWalk` (DG-367 milestones 2 and 6): a route that crosses two scene kinds
 * (slide, diagram, slide) on the story page. Each change shows the scene left on a leave layer,
 * still drawn, and the scene entered on an enter layer; Back plays each step's transition
 * mirrored; with reduced motion emulated the stage animates nothing and shows no leave layer.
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
    const read = () => {
      const leaving = host.querySelector(':scope > [data-stage-layer="leave"]');
      return {
        transition: host.getAttribute("data-transition"),
        direction: host.getAttribute("data-direction"),
        enter: host.querySelectorAll(':scope > [data-stage-layer="enter"]')
          .length,
        leave: host.querySelectorAll(':scope > [data-stage-layer="leave"]')
          .length,
        enterScene:
          host.querySelector(':scope > [data-stage-layer="enter"]')?.dataset
            .scene ?? null,
        leaveScene: leaving?.dataset.scene ?? null,
        // What the scene left still shows: diagram nodes, or a slide's shadow root.
        leaveDrawn: leaving
          ? leaving.querySelectorAll(".react-flow__node").length +
            [...leaving.querySelectorAll("*")].filter((el) => el.shadowRoot)
              .length
          : 0,
        // The stage's own animations (`animate()`), not a scene's CSS motion.
        animating: host
          .getAnimations({ subtree: true })
          .filter(
            (a) =>
              !(a instanceof CSSAnimation) && !(a instanceof CSSTransition),
          ).length,
      };
    };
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

/**
 * DG-367: slide, diagram, slide on the story page (`[data-slot="story-stage"]`). Forward and
 * Back through both changes with motion, then the same route with reduced motion emulated.
 * Deps as `runSceneMotionWalk`.
 */
export async function runSceneKindsMotionWalk(origin, { admin }, helpers) {
  const { api, check, shot, personalRootId } = helpers;
  const stamp = Date.now();
  const folderId = await personalRootId(admin);
  const diagram = await api(admin, "POST", "/api/v1/documents", {
    folderId,
    title: `Scene kinds diagram ${stamp}`,
    kind: "diagram",
    yaml: `diagram: "1"\ntitle: Scene kinds diagram ${stamp}\nnodes:\n  - { id: source, title: Source }\n  - { id: engine, title: Engine }\nedges:\n  - { from: source, to: engine }\n`,
    schemaVersion: "1",
    dependencySelections: [],
  });
  const yaml = [
    "---",
    "kind: customer-pitch",
    "template: corporate",
    `title: "Scene kinds ${stamp}"`,
    'customer: ""',
    "story:",
    "  scenes:",
    "    - type: slide",
    "      id: s-open",
    "    - type: diagram",
    "      id: sc-parts",
    '      title: "The parts"',
    `      ref: ws/${diagram.body?.id}`,
    "      lens: technical",
    "  connections:",
    "    - { id: cn-parts, from: s-open, to: sc-parts, meaning: continue }",
    "    - { id: cn-end, from: sc-parts, to: s-end, meaning: continue }",
    "  routes:",
    "    - id: rt-main",
    "      title: Main",
    "      default: true",
    "      stops: [s-open, sc-parts, s-end]",
    "---",
    "",
    "--- {#s-open layout=cover}",
    "# Scene kinds",
    "## A slide, a diagram, a slide",
    "",
    "--- {#s-end layout=end}",
    "# Thank you",
    "",
  ].join("\n");
  const created =
    diagram.status === 201
      ? await api(admin, "POST", "/api/v1/stories", {
          folderId,
          title: `Scene kinds ${stamp}`,
          yaml,
        })
      : diagram;
  check(
    "Scene kinds motion: create a diagram and a story whose route is slide, diagram, slide",
    diagram.status === 201 && created.status === 201,
    JSON.stringify(created.body?.error ?? created.status),
  );
  if (created.status !== 201) return;
  const id = created.body.id;

  const STAGE = '[data-slot="story-stage"]';
  const shown = admin.locator(`${STAGE} > [data-stage-layer="enter"]`);
  const control = (op) =>
    admin.locator(`[data-story-control="${op}"]`).filter({ visible: true });
  /** Clicks `op` until the stage shows another scene (a slide steps its beats first). */
  const stepFrom = async (op, from) => {
    for (let n = 0; n < 8; n += 1) {
      await control(op).first().click();
      try {
        await expect(shown).not.toHaveAttribute("data-scene", from, {
          timeout: 3000,
        });
        await settled(admin, STAGE);
        return {
          to: await shown.getAttribute("data-scene"),
          moments: await seen(admin),
        };
      } catch {
        // Still on `from`: a beat moved; step again.
      }
    }
    return { to: from, moments: await seen(admin) };
  };
  const open = async () => {
    await admin.goto(`${origin}/#story/${id}/s-open`, {
      waitUntil: "domcontentloaded",
    });
    await expect(shown).toHaveAttribute("data-scene", "s-open", {
      timeout: 60000,
    });
    await record(admin, STAGE);
  };
  /** A played change: `from` on the leave layer, still drawn, `to` on the enter layer. */
  const change = (moments, from, to, direction) => {
    const played = playedStep(moments);
    return {
      played,
      ok:
        played !== null &&
        PLAYED.has(played.transition) &&
        played.direction === direction &&
        played.leaveScene === from &&
        played.enterScene === to &&
        moments.some((m) => m.leaveScene === from && m.leaveDrawn > 0) &&
        moments.every((m) => m.leave <= 1),
    };
  };

  try {
    await admin.emulateMedia({ reducedMotion: "no-preference" });
    await open();
    const first = await stepFrom("continue", "s-open");
    const toDiagram = change(first.moments, "s-open", "sc-parts", "forward");
    check(
      "Scene kinds motion: slide to diagram shows the slide on a leave layer, still drawn, and the diagram entering, forward",
      first.to === "sc-parts" && toDiagram.ok,
      JSON.stringify(first),
    );
    const second = await stepFrom("continue", "sc-parts");
    const toSlide = change(second.moments, "sc-parts", "s-end", "forward");
    check(
      "Scene kinds motion: diagram to slide shows the diagram on a leave layer, still drawn, and the slide entering, forward",
      second.to === "s-end" && toSlide.ok,
      JSON.stringify(second),
    );
    await shot(admin, "scene-kinds-motion-story-page");

    const third = await stepFrom("back", "s-end");
    const backToDiagram = change(third.moments, "s-end", "sc-parts", "back");
    check(
      "Scene kinds motion: Back from the slide plays the transition that entered it, mirrored",
      third.to === "sc-parts" &&
        backToDiagram.ok &&
        backToDiagram.played.transition === toSlide.played?.transition,
      JSON.stringify(third),
    );
    const fourth = await stepFrom("back", "sc-parts");
    const backToSlide = change(fourth.moments, "sc-parts", "s-open", "back");
    check(
      "Scene kinds motion: Back from the diagram plays the transition that entered it, mirrored",
      fourth.to === "s-open" &&
        backToSlide.ok &&
        backToSlide.played.transition === toDiagram.played?.transition,
      JSON.stringify(fourth),
    );

    await admin.emulateMedia({ reducedMotion: "reduce" });
    await open();
    const still = [
      await stepFrom("continue", "s-open"),
      await stepFrom("continue", "sc-parts"),
    ];
    check(
      "Scene kinds motion: with reduced motion the stage animates nothing, shows no leave layer and names none",
      still[0].to === "sc-parts" &&
        still[1].to === "s-end" &&
        still.every(
          (s) =>
            s.moments.some((m) => m.transition === "none") &&
            s.moments.every(
              (m) =>
                m.leave === 0 &&
                m.animating === 0 &&
                (m.transition === null || m.transition === "none"),
            ),
        ),
      JSON.stringify(still),
    );
  } finally {
    await admin.emulateMedia({ reducedMotion: "no-preference" });
  }
}
