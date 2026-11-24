/**
 * DG-381: a person moves through a story's scenes in Edit, Slides with the keyboard, as in a slide
 * editor, and widens the story panel. Page Down and Page Up, Home and End, and the arrows (while
 * nothing on the slide is selected) change scene; with a box selected the arrows nudge the box
 * and Page Down still changes scene; keys typed into a slot being edited change nothing. The Notes
 * field fills the panel and keeps its size from scene to scene. The panel's left edge widens it
 * from the keyboard and with the pointer, and the width survives a scene change and a reload.
 * The wheel over the stage changes scene one scene per gesture: one notch moves one scene, one
 * trackpad swipe with its inertia moves exactly one, and Ctrl with the wheel stays the browser's.
 *
 * Called from managed-e2e-browser.mjs with its helpers, as `runSlideEditorWalk` is:
 * `{ api, check, shot, personalRootId, wearTheme, openDocumentEditor, storyHead }`.
 */
import { expect } from "@playwright/test";
import { loadOrganizationPack } from "../../../server/organization-pack.mjs";

const PACK = loadOrganizationPack({ log: null });
const SCENES = ["s-one", "s-two", "s-three", "s-four", "s-five"];

const storySource = (title) =>
  [
    "---",
    "kind: customer-pitch",
    "template: corporate",
    `title: ${JSON.stringify(title)}`,
    'customer: "Example customer"',
    "---",
    "",
    "--- {#s-one layout=title-content}",
    "# The first scene",
    "",
    ":::box{#b-one x=4 y=10 w=28 h=40}",
    "A box to nudge",
    ":::",
    "",
    ...SCENES.slice(1).flatMap((id, index) => [
      `--- {#${id} layout=title-content}`,
      `# Scene ${index + 2}`,
      "",
      `A sentence on scene ${index + 2}.`,
      "",
    ]),
  ].join("\n");

export async function runSlideKeysWalk(origin, { admin }, deps) {
  const {
    api,
    check,
    shot,
    personalRootId,
    wearTheme,
    openDocumentEditor,
    storyHead,
  } = deps;
  const who = "slide keys";
  const errorsBefore = admin.errors.length;
  const headYaml = async (id) => (await storyHead(admin, id))?.yaml ?? "";

  await wearTheme(admin, origin, PACK.manifest.theme.schemes.light);
  const title = `Slide keys ${Date.now()}`;
  const created = await api(admin, "POST", "/api/v1/stories", {
    folderId: await personalRootId(admin),
    title,
    yaml: storySource(title),
  });
  const id = created.body?.id ?? created.body?.document?.id;
  check(
    `${who}: a person creates a five-scene story with a box`,
    created.status === 201 && Boolean(id),
    `${created.status} ${JSON.stringify(created.body?.error ?? "")}`,
  );
  if (!id) return;

  const slides = admin.locator('[data-slot="story-slides"]');
  const openSlides = async () => {
    await admin.goto(`${origin}/#m/doc/${id}`, {
      waitUntil: "domcontentloaded",
    });
    await openDocumentEditor(admin);
    await admin
      .locator('[data-slot="story-view-controls"] [data-story-view="slides"]')
      .click();
    await expect(slides).toHaveAttribute("data-slide-id", /^s-/, {
      timeout: 60000,
    });
  };
  const scene = () => slides.getAttribute("data-slide-id");
  /** The key pressed with the focus on the page itself (a click on the stage leaves it there). */
  const pagePress = async (key) => {
    await admin.evaluate(() => {
      if (document.activeElement instanceof HTMLElement)
        document.activeElement.blur();
    });
    await admin.keyboard.press(key);
  };
  const reaches = (expected) =>
    expect(slides)
      .toHaveAttribute("data-slide-id", expected, { timeout: 10000 })
      .then(
        () => true,
        () => false,
      );

  await openSlides();
  await expect(slides).toHaveAttribute("data-slide-id", "s-one");

  // The scene keys, from the page with nothing selected.
  const walk = [
    ["PageDown", "s-two"],
    ["ArrowRight", "s-three"],
    ["ArrowDown", "s-four"],
    ["PageUp", "s-three"],
    ["ArrowLeft", "s-two"],
    ["ArrowUp", "s-one"],
    ["End", "s-five"],
    ["PageDown", "s-five"],
    ["Home", "s-one"],
    ["PageUp", "s-one"],
  ];
  const seen = [];
  let walked = true;
  for (const [key, expected] of walk) {
    await pagePress(key);
    walked = (await reaches(expected)) && walked;
    seen.push(`${key}:${await scene()}`);
  }
  check(
    `${who}: Page Down, Page Up, the arrows, Home and End change scene, and stop at the deck's ends`,
    walked,
    seen.join(" "),
  );

  // The wheel over the stage: one scene per gesture, Ctrl with the wheel stays the browser's.
  const stage = admin.locator('[data-slot="story-slide-stage"]');
  const stageBox = await stage.boundingBox();
  if (stageBox)
    await admin.mouse.move(
      stageBox.x + stageBox.width * 0.75,
      stageBox.y + stageBox.height * 0.75,
    );
  await admin.mouse.wheel(0, 100);
  const notchDown = await reaches("s-two");
  await admin.waitForTimeout(400);
  await admin.mouse.wheel(0, -100);
  const notchUp = await reaches("s-one");
  check(
    `${who}: one wheel notch over the stage moves one scene, down the next and up the previous`,
    notchDown && notchUp,
    `${notchDown} ${notchUp} ${await scene()}`,
  );
  await admin.waitForTimeout(400);
  // One trackpad swipe as macOS sends it: rising deltas, then over a second of inertia, one
  // event every 16 ms. The scene changes once, and every event is the pane's (none scrolls).
  const swipe = await stage.evaluate(async (element) => {
    const slidesEl = element.closest('[data-slot="story-slides"]');
    const changes = [];
    const observer = new MutationObserver(() =>
      changes.push(slidesEl.getAttribute("data-slide-id")),
    );
    observer.observe(slidesEl, { attributeFilter: ["data-slide-id"] });
    const deltas = [2, 6, 14, 30, 48, 60, 64];
    for (let d = 60; d >= 1; d = Math.floor(d * 0.93)) deltas.push(d);
    for (let i = 0; i < 40; i += 1) deltas.push(1);
    const rect = element.getBoundingClientRect();
    const started = performance.now();
    let unhandled = 0;
    for (const deltaY of deltas) {
      const handled = !element.dispatchEvent(
        new WheelEvent("wheel", {
          deltaY,
          bubbles: true,
          cancelable: true,
          clientX: rect.x + rect.width * 0.75,
          clientY: rect.y + rect.height * 0.75,
        }),
      );
      if (!handled) unhandled += 1;
      await new Promise((resolve) => setTimeout(resolve, 16));
    }
    const ms = Math.round(performance.now() - started);
    await new Promise((resolve) => setTimeout(resolve, 300));
    observer.disconnect();
    return { events: deltas.length, ms, unhandled, changes };
  });
  check(
    `${who}: one trackpad swipe with its inertia over the stage moves exactly one scene`,
    swipe.ms > 1000 &&
      swipe.unhandled === 0 &&
      JSON.stringify(swipe.changes) === JSON.stringify(["s-two"]) &&
      (await scene()) === "s-two",
    JSON.stringify(swipe),
  );
  await admin.waitForTimeout(400);
  const zoom = await stage.evaluate(async (element) => {
    const event = new WheelEvent("wheel", {
      deltaY: 100,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    element.dispatchEvent(event);
    await new Promise((resolve) => setTimeout(resolve, 300));
    return event.defaultPrevented;
  });
  check(
    `${who}: Ctrl with the wheel over the stage keeps the scene and stays the browser's zoom`,
    zoom === false && (await scene()) === "s-two",
    `${zoom} ${await scene()}`,
  );
  await pagePress("Home");
  await reaches("s-one");

  // A selected box keeps the arrows (they nudge it); Page Down still changes scene.
  const frame = admin.locator('[data-box-frame="b-one"]');
  await frame.focus();
  await expect(frame).toHaveAttribute("data-selected", "");
  await admin.keyboard.press("ArrowRight");
  const nudged = await expect
    .poll(async () => (await headYaml(id)).includes(":::box{#b-one x=5 "), {
      timeout: 30000,
    })
    .toBe(true)
    .then(
      () => true,
      () => false,
    );
  check(
    `${who}: with the box selected, an arrow nudges the box and keeps the scene`,
    nudged && (await scene()) === "s-one",
    `${await scene()} ${(await headYaml(id)).match(/:::box\{[^}]*\}/)?.[0]}`,
  );
  await frame.focus();
  await admin.keyboard.press("PageDown");
  check(
    `${who}: with the box selected, Page Down changes scene`,
    await reaches("s-two"),
    String(await scene()),
  );

  // Keys typed into a slot being edited change nothing.
  await admin.locator('[data-slot-target="title"]').click();
  const slotEditor = admin.locator('[data-slot="story-slot-editor"]');
  await expect(slotEditor).toBeVisible();
  for (const key of ["PageDown", "ArrowRight", "End", "Home"])
    await admin.keyboard.press(key);
  check(
    `${who}: Page Down, the arrows, Home and End typed into a slot keep the scene`,
    (await scene()) === "s-two",
    String(await scene()),
  );
  await admin.keyboard.press("Escape");

  // The Notes field fills the panel and keeps its size from scene to scene.
  if (
    (await admin
      .locator('[data-slot="story-panel"][data-state="closed"]')
      .count()) > 0
  )
    await admin.locator('[data-slot="story-panel-toggle"]').click();
  await admin.locator('[data-story-panel-tab="notes"]').click();
  const field = admin.locator('[data-slot="story-notes-field"]');
  const body = admin.locator('[data-slot="story-panel-body"]');
  await expect(field).toBeVisible();
  const notesBox = async () => ({
    field: await field.boundingBox(),
    body: await body.boundingBox(),
  });
  const before = await notesBox();
  await pagePress("PageDown");
  await reaches("s-three");
  await expect(field).toBeVisible();
  const after = await notesBox();
  const tall =
    before.field &&
    before.body &&
    before.field.height >= before.body.height * 0.6 &&
    before.field.y + before.field.height >=
      before.body.y + before.body.height - 48;
  check(
    `${who}: the Notes field fills the panel's height`,
    Boolean(tall),
    JSON.stringify(before),
  );
  check(
    `${who}: the Notes field has the same size on the next scene`,
    Boolean(
      before.field &&
      after.field &&
      Math.abs(before.field.height - after.field.height) <= 1 &&
      Math.abs(before.field.width - after.field.width) <= 1,
    ),
    JSON.stringify({ before: before.field, after: after.field }),
  );

  // The panel's edge: keys and a drag widen it; the width survives a scene and a reload.
  const edge = admin.locator('[data-slot="story-panel-edge"]');
  const panel = admin.locator(
    '[data-slot="story-panel"] [data-slot="inspector-panel"]',
  );
  const panelWidth = async () =>
    Math.round((await panel.boundingBox())?.width ?? 0);
  check(
    `${who}: the docked panel has a resize edge that starts at 288 px`,
    (await edge.count()) === 1 &&
      (await edge.getAttribute("aria-valuenow")) === "288",
    String(await edge.getAttribute("aria-valuenow")),
  );
  const startWidth = await panelWidth();
  await edge.focus();
  await admin.keyboard.press("ArrowLeft");
  await admin.keyboard.press("ArrowLeft");
  await expect(edge).toHaveAttribute("aria-valuenow", "320");
  await expect.poll(panelWidth).toBe(startWidth + 32);
  check(
    `${who}: Left on the focused edge widens the panel by 16 px a press`,
    (await panelWidth()) === startWidth + 32,
    `${startWidth} to ${await panelWidth()}`,
  );
  const handle = await edge.boundingBox();
  if (handle) {
    const x = handle.x + handle.width / 2;
    const y = handle.y + handle.height / 2;
    await admin.mouse.move(x, y);
    await admin.mouse.down();
    await admin.mouse.move(x - 100, y, { steps: 10 });
    await admin.mouse.up();
  }
  await expect.poll(panelWidth).toBeGreaterThan(startWidth + 100);
  const dragged = await panelWidth();
  check(
    `${who}: dragging the edge left widens the panel and keeps the width`,
    Math.abs(dragged - (startWidth + 132)) <= 2 &&
      (await edge.getAttribute("aria-valuenow")) === String(320 + 100),
    `${dragged} ${await edge.getAttribute("aria-valuenow")}`,
  );
  await pagePress("PageDown");
  await reaches("s-four");
  check(
    `${who}: the panel keeps its width on the next scene`,
    (await panelWidth()) === dragged,
    `${dragged} to ${await panelWidth()}`,
  );
  await shot(admin, "slide-keys-wide-panel-light");

  await admin.goto("about:blank");
  await openSlides();
  if (
    (await admin
      .locator('[data-slot="story-panel"][data-state="closed"]')
      .count()) > 0
  )
    await admin.locator('[data-slot="story-panel-toggle"]').click();
  await expect(edge).toBeVisible();
  check(
    `${who}: the panel keeps its width after a reload`,
    (await panelWidth()) === dragged,
    `${dragged} to ${await panelWidth()}`,
  );

  await wearTheme(admin, origin, PACK.manifest.theme.schemes.dark);
  await openSlides();
  if (
    (await admin
      .locator('[data-slot="story-panel"][data-state="closed"]')
      .count()) > 0
  )
    await admin.locator('[data-slot="story-panel-toggle"]').click();
  await admin.locator('[data-story-panel-tab="notes"]').click();
  await expect(field).toBeVisible();
  await shot(admin, "slide-keys-wide-panel-dark");

  // Home on the edge puts the panel back at its start, for the steps after this one.
  await edge.focus();
  await admin.keyboard.press("Home");
  await expect(edge).toHaveAttribute("aria-valuenow", "288");
  // A key's width eases in (only a drag turns the easing off): wait for it to settle.
  await expect.poll(panelWidth).toBe(startWidth);
  check(
    `${who}: Home on the focused edge makes the panel its narrowest again`,
    (await panelWidth()) === startWidth,
    `${await panelWidth()}`,
  );
  await wearTheme(admin, origin, PACK.manifest.theme.schemes.light);

  const fresh = admin.errors.slice(errorsBefore);
  check(`${who}: no page error`, fresh.length === 0, fresh.join(" | "));
}
