/**
 * DG-442 walk step: the arrow keys on a story with detours, in the reader and in Present, and a
 * slide that pushes up and down when a step goes into or out of a detour.
 *
 * The story: a route s-open, s-overview, s-next. s-overview has two detours: s-detail (which
 * continues onto s-next, so it rejoins the route there) and sc-parts, a diagram scene with a
 * detour of its own (s-security). Every step slides (`defaults.transition: slide`).
 *
 * - Quick keys: Right and Down pressed at once on s-open reach s-detail (Down is read on the
 *   overview, not on s-open where nothing waits below).
 * - Down in a detour without one of its own goes to the next detour (s-detail to sc-parts).
 * - A focused diagram node in the story leaves the arrows to the story: Down goes deeper,
 *   Up comes back.
 * - A detour that rejoins the route leaves the detour: on s-next, Up has nowhere to go.
 * - The stage names where the scene entered comes in from (`data-enters`): below into a detour,
 *   above out of one, right along the route; the audience window plays the same.
 *
 * Registered by `scripts/tests/managed-e2e-browser.mjs` (deps: api, check, shot, personalRootId).
 */
import { expect } from "@playwright/test";
import { endPresentation, openPresenter } from "./story-present.mjs";

/** Records what the stage at `selector` names at every change. */
async function record(page, selector) {
  await page.locator(selector).first().waitFor({ state: "attached" });
  await page.evaluate((selector) => {
    const host = document.querySelector(selector);
    const seen = [];
    const read = () => ({
      transition: host.getAttribute("data-transition"),
      enters: host.getAttribute("data-enters"),
      enterScene:
        host.querySelector(':scope > [data-stage-layer="enter"]')?.dataset
          .scene ?? null,
      leave: host.querySelectorAll(':scope > [data-stage-layer="leave"]')
        .length,
    });
    window.__detourMotion?.observer.disconnect();
    const observer = new MutationObserver(() => seen.push(read()));
    observer.observe(host, {
      attributes: true,
      subtree: true,
      childList: true,
      attributeFilter: ["data-transition", "data-enters", "data-stage-layer"],
    });
    window.__detourMotion = { seen, observer };
  }, selector);
}

/** What the recorder saw since the last call (and forgets it). */
const seen = (page) =>
  page.evaluate(() => window.__detourMotion.seen.splice(0));

/** The side the slide into `scene` came in from, as the stage named it. */
const entersInto = (moments, scene) =>
  moments.find(
    (m) => m.transition === "slide" && m.enterScene === scene && m.leave === 1,
  )?.enters ?? null;

const settled = (page, selector) =>
  expect(page.locator(selector).first()).not.toHaveAttribute(
    "data-transition",
    /.*/,
    { timeout: 15000 },
  );

function storyYaml(stamp, diagramId) {
  return [
    "---",
    "kind: customer-pitch",
    "template: corporate",
    `title: "Detour keys ${stamp}"`,
    'customer: ""',
    "defaults:",
    "  transition: slide",
    "story:",
    "  scenes:",
    "    - type: diagram",
    "      id: sc-parts",
    '      title: "The parts"',
    `      ref: ws/${diagramId}`,
    "      lens: technical",
    "  connections:",
    "    - { id: cn-overview, from: s-open, to: s-overview, meaning: continue }",
    "    - { id: cn-next, from: s-overview, to: s-next, meaning: continue }",
    '    - { id: cn-detail, from: s-overview, to: s-detail, meaning: explore, label: "The detail" }',
    "    - { id: cn-rejoin, from: s-detail, to: s-next, meaning: continue }",
    '    - { id: cn-parts, from: s-overview, to: sc-parts, meaning: explore, label: "The parts" }',
    '    - { id: cn-security, from: sc-parts, to: s-security, meaning: explore, label: "Security" }',
    "  routes:",
    "    - id: rt-main",
    "      title: Main",
    "      default: true",
    "      stops: [s-open, s-overview, s-next]",
    "---",
    "",
    "--- {#s-open layout=cover}",
    "# Detour keys",
    "## Down goes into a detour",
    "",
    "--- {#s-overview layout=cover}",
    "# Overview",
    "## Two detours wait below",
    "",
    "--- {#s-detail layout=cover}",
    "# The detail",
    "## It continues onto the route",
    "",
    "--- {#s-security layout=cover}",
    "# Security",
    "## A detour of the parts",
    "",
    "--- {#s-next layout=end}",
    "::slot{name=cta}",
    "Thank you",
    "",
  ].join("\n");
}

export async function runDetourKeysWalk(origin, { admin }, helpers) {
  const { api, check, shot, personalRootId } = helpers;
  const stamp = Date.now();
  const folderId = await personalRootId(admin);
  const diagram = await api(admin, "POST", "/api/v1/documents", {
    folderId,
    title: `Detour keys diagram ${stamp}`,
    kind: "diagram",
    yaml: `diagram: "1"\ntitle: Detour keys diagram ${stamp}\nnodes:\n  - { id: source, title: Source }\n  - { id: engine, title: Engine }\nedges:\n  - { from: source, to: engine }\n`,
    schemaVersion: "1",
    dependencySelections: [],
  });
  const created =
    diagram.status === 201
      ? await api(admin, "POST", "/api/v1/stories", {
          folderId,
          title: `Detour keys ${stamp}`,
          yaml: storyYaml(stamp, diagram.body?.id),
        })
      : diagram;
  check(
    "Detour keys: create a story whose overview has two detours, one rejoining the route and one a diagram with its own",
    diagram.status === 201 && created.status === 201,
    JSON.stringify(created.body?.error ?? created.status),
  );
  if (created.status !== 201) return;
  const id = created.body.id;
  await admin.emulateMedia({ reducedMotion: "no-preference" });

  // The reader: the storyline page's scene view.
  const STAGE = '[data-slot="explore-scene"] [data-explore="stage"]';
  const shown = admin.locator(`${STAGE} > [data-stage-layer="enter"]`);
  const at = (scene) =>
    expect(shown).toHaveAttribute("data-scene", scene, { timeout: 15000 });
  const reached = async (scene) => {
    try {
      await at(scene);
      await settled(admin, STAGE);
      return true;
    } catch {
      return false;
    }
  };
  const focusStage = () =>
    admin
      .locator(STAGE)
      .focus()
      .catch(() => undefined);
  const press = async (...keys) => {
    for (const key of keys) await admin.keyboard.press(key);
  };

  await admin.goto(`${origin}/#story/${id}/s-open`, {
    waitUntil: "domcontentloaded",
  });
  await expect(shown).toHaveAttribute("data-scene", "s-open", {
    timeout: 60000,
  });
  await record(admin, STAGE);

  // Cause 1: Right and Down at once, Down pressed while the overview is still coming in.
  await focusStage();
  await press("ArrowRight", "ArrowDown");
  const quick = await reached("s-detail");
  const quickMoments = await seen(admin);
  check(
    "Detour keys: Right and Down pressed at once reach the overview's first detour",
    quick,
    `${await shown.getAttribute("data-scene")} ${JSON.stringify(quickMoments)}`,
  );
  check(
    "Detour keys: along the route the slide comes in from the right, into the detour from below",
    entersInto(quickMoments, "s-overview") === "right" &&
      entersInto(quickMoments, "s-detail") === "below",
    JSON.stringify(quickMoments),
  );

  // Down in a detour without its own goes to the next detour.
  await press("ArrowDown");
  const sibling = await reached("sc-parts");
  const siblingMoments = await seen(admin);
  check(
    "Detour keys: Down in a detour without one of its own goes to the next detour, from below",
    sibling && entersInto(siblingMoments, "sc-parts") === "below",
    `${await shown.getAttribute("data-scene")} ${JSON.stringify(siblingMoments)}`,
  );

  // Cause 3: a focused diagram node leaves the arrows to the story.
  const node = shown.locator(".react-flow__node").first();
  await node.waitFor({ state: "visible", timeout: 30000 });
  await node.focus();
  const nodeFocused = await node.evaluate(
    (el) => document.activeElement === el,
  );
  await press("ArrowDown");
  const deeper = await reached("s-security");
  const deeperMoments = await seen(admin);
  check(
    "Detour keys: with a diagram node focused, Down goes deeper into the diagram's own detour",
    nodeFocused &&
      deeper &&
      entersInto(deeperMoments, "s-security") === "below",
    `focused ${nodeFocused}, ${await shown.getAttribute("data-scene")} ${JSON.stringify(deeperMoments)}`,
  );
  await shot(admin, "detour-keys-reader-deeper");

  await press("ArrowUp");
  const upToParts = await reached("sc-parts");
  const upMoments = await seen(admin);
  const partsNode = shown.locator(".react-flow__node").first();
  await partsNode.waitFor({ state: "visible", timeout: 30000 });
  await partsNode.focus();
  // From the second detour, Up goes to the previous detour first, then back to the scene.
  await press("ArrowUp");
  const upToDetail = await reached("s-detail");
  const detailMoments = await seen(admin);
  await press("ArrowUp");
  const upToOverview = await reached("s-overview");
  const overviewMoments = await seen(admin);
  check(
    "Detour keys: Up comes back out, from above, also with a diagram node focused",
    upToParts &&
      upToDetail &&
      upToOverview &&
      entersInto(upMoments, "sc-parts") === "above" &&
      entersInto(detailMoments, "s-detail") === "above" &&
      entersInto(overviewMoments, "s-overview") === "above",
    JSON.stringify({ upMoments, detailMoments, overviewMoments }),
  );

  // Cause 2: the detour that continues onto the route rejoins it.
  await focusStage();
  await press("ArrowDown");
  const detail = await reached("s-detail");
  await seen(admin);
  await press("ArrowRight");
  const rejoined = await reached("s-next");
  const rejoinMoments = await seen(admin);
  await press("ArrowUp");
  // Nothing should move: give a stale detour frame the time to show itself.
  await admin.waitForTimeout(1500);
  const afterUp = await shown.getAttribute("data-scene");
  const up = admin
    .locator('[data-slot="story-pad"] [data-pad="up"]')
    .filter({ visible: true });
  const upDimmed =
    (await up.count()) === 0 ||
    (await up.first().getAttribute("aria-disabled")) === "true";
  check(
    "Detour keys: a detour that continues onto the route rejoins it: the slide comes from above and Up has nowhere to go",
    detail &&
      rejoined &&
      entersInto(rejoinMoments, "s-next") === "above" &&
      afterUp === "s-next" &&
      upDimmed,
    JSON.stringify({ detail, rejoined, afterUp, upDimmed, rejoinMoments }),
  );
  await shot(admin, "detour-keys-reader-rejoined");

  // Present, with the audience window open: the presenter's keys, both stages push up and down.
  await admin.goto(`${origin}/#story/${id}/s-open`, {
    waitUntil: "domcontentloaded",
  });
  await expect(shown).toHaveAttribute("data-scene", "s-open", {
    timeout: 60000,
  });
  await openPresenter(admin);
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
    const both = async (scene) => {
      try {
        await expect(presenter).toHaveAttribute("data-scene", scene, {
          timeout: 15000,
        });
        await expect(watching).toHaveAttribute("data-scene", scene, {
          timeout: 15000,
        });
        await settled(admin, PRESENT_STAGE);
        await settled(audience, AUDIENCE_STAGE);
        return true;
      } catch {
        return false;
      }
    };

    await admin.bringToFront();
    await admin.evaluate(() => document.activeElement?.blur());
    await press("ArrowRight", "ArrowDown");
    const down = await both("s-detail");
    const presented = await seen(admin);
    const watched = await seen(audience);
    check(
      "Detour keys: in Present, Right and Down at once reach the detour; presenter and audience both slide it in from below",
      down &&
        entersInto(presented, "s-detail") === "below" &&
        entersInto(watched, "s-detail") === "below",
      JSON.stringify({
        scene: await presenter.getAttribute("data-scene"),
        presented,
        watched,
      }),
    );
    await press("ArrowUp");
    const back = await both("s-overview");
    const presentedUp = await seen(admin);
    const watchedUp = await seen(audience);
    check(
      "Detour keys: in Present, Up comes back out; presenter and audience both slide it in from above",
      back &&
        entersInto(presentedUp, "s-overview") === "above" &&
        entersInto(watchedUp, "s-overview") === "above",
      JSON.stringify({ presentedUp, watchedUp }),
    );
    await shot(audience, "detour-keys-audience");
    await endPresentation(admin);
  } finally {
    await audience.close();
  }
}
