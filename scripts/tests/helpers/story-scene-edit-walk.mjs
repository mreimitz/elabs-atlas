/**
 * DG-364: Edit from a scene opens that scene in the slide editor; Done returns to the same scene.
 *
 * In hosted Atlas a person reads a story at its second slide (`#story/<id>/s-two`), presses E
 * (and, on the way back, clicks "Edit this slide"), and lands in the slide editor on that slide;
 * Done reads the story at the same slide again, not the storyline page or slide 1. The reader
 * and the story's document page are one mounted page, so the hand-off is a route change on a
 * page that is already open (`src/managed/document-view.tsx`). The top bar's Edit and the
 * `&edit-story` deep link on a fresh load still open the editor.
 *
 * Called from managed-e2e-browser.mjs as `storySceneEditStep({ api, check, shot,
 * personalRootId })`, which gives the named walk step `storySceneEditWalk(origin, { admin })`.
 */
import { expect } from "@playwright/test";

const WHO = "Edit from a scene";

async function createStory(admin, { api, check, personalRootId }) {
  const stamp = Date.now();
  const folderId = await personalRootId(admin);
  const diagram = await api(admin, "POST", "/api/v1/documents", {
    folderId,
    title: `Scene edit diagram ${stamp}`,
    kind: "diagram",
    yaml: `diagram: "1"\ntitle: Scene edit diagram ${stamp}\nnodes:\n  - { id: source, title: Source }\n  - { id: engine, title: Engine }\nedges:\n  - { from: source, to: engine }\n`,
    schemaVersion: "1",
    dependencySelections: [],
  });
  const yaml = [
    "---",
    "kind: customer-pitch",
    "template: corporate",
    `title: "Scene edit ${stamp}"`,
    'customer: ""',
    "story:",
    "  scenes:",
    "    - type: diagram",
    "      id: sc-parts",
    '      title: "The parts"',
    `      ref: ws/${diagram.body?.id}`,
    "      lens: technical",
    "  routes:",
    "    - id: rt-main",
    "      title: Main",
    "      default: true",
    "      stops: [s-boxes, s-two, sc-parts]",
    "---",
    "",
    "--- {#s-boxes layout=title-content}",
    "# Two parts",
    "",
    "Every system of record, and one model every app reads.",
    "",
    "--- {#s-two layout=title-content}",
    "# Second slide",
    "",
    "The slide the reader edits from.",
    "",
  ].join("\n");
  const created =
    diagram.status === 201
      ? await api(admin, "POST", "/api/v1/stories", {
          folderId,
          title: `Scene edit ${stamp}`,
          yaml,
        })
      : diagram;
  const id = created.body?.id ?? created.body?.document?.id ?? null;
  check(
    `${WHO}: a person creates a story with two slides and a diagram scene`,
    diagram.status === 201 && created.status === 201 && Boolean(id),
    JSON.stringify(created.body?.error ?? created.status),
  );
  return id;
}

/** Whether `run` settles within its own expectations. */
const passes = (run) =>
  run().then(
    () => true,
    () => false,
  );

/** The reader shows the story at `scene`, with Edit this slide offered. */
function readerAt(admin, id, scene) {
  return passes(async () => {
    await expect
      .poll(() => admin.evaluate(() => location.hash), { timeout: 30000 })
      .toMatch(new RegExp(`^#story/${id}/${scene}(?:[/&]|$)`));
    await expect(
      admin.locator(`[data-slot="explore-scene"][data-scene="${scene}"]`),
    ).toBeVisible({ timeout: 60000 });
    await expect(admin.locator('[data-story-action="edit-scene"]')).toBeVisible(
      { timeout: 30000 },
    );
  });
}

/** The slide editor is open on `slide`. */
function slideEditorAt(admin, slide) {
  return passes(async () => {
    await expect(
      admin.locator('[data-slot="story-view-controls"]'),
    ).toBeVisible({ timeout: 30000 });
    await expect(admin.locator('[data-slot="story-slides"]')).toHaveAttribute(
      "data-slide-id",
      slide,
      { timeout: 30000 },
    );
  });
}

/** The story's document page is in edit mode. */
function editing(admin) {
  return passes(() =>
    expect(
      admin.locator('[data-slot="markdown-document-workspace"]'),
    ).toHaveAttribute("data-mode", "edit", { timeout: 30000 }),
  );
}

async function done(admin) {
  await admin.locator('[data-slot="managed-document-edit"]').click();
}

export function storySceneEditStep(deps) {
  return async function storySceneEditWalk(origin, { admin }) {
    const { check, shot } = deps;
    const errorsBefore = admin.errors.length;
    const id = await createStory(admin, deps);
    if (!id) return;

    // E on a reader opened at the second slide.
    await admin.goto(`${origin}/#story/${id}/s-two`, {
      waitUntil: "domcontentloaded",
    });
    check(
      `${WHO}: the reader opens at the second slide and offers Edit this slide`,
      await readerAt(admin, id, "s-two"),
    );
    await admin.locator('[data-slot="explore-scene"]').first().hover();
    await admin.keyboard.press("e");
    check(
      `${WHO}: E opens the slide editor on the second slide`,
      await slideEditorAt(admin, "s-two"),
      await admin.evaluate(() => location.hash),
    );
    await shot(admin, "story-scene-edit-slide-editor");
    await done(admin);
    check(
      `${WHO}: Done after E reads the story at the second slide again`,
      await readerAt(admin, id, "s-two"),
      await admin.evaluate(() => location.hash),
    );

    // The control, on the same page that already edited once (no reload in between).
    await admin.locator('[data-story-action="edit-scene"]').click();
    check(
      `${WHO}: Edit this slide opens the slide editor on the second slide`,
      await slideEditorAt(admin, "s-two"),
      await admin.evaluate(() => location.hash),
    );
    await done(admin);
    check(
      `${WHO}: Done after Edit this slide reads the story at the second slide again`,
      await readerAt(admin, id, "s-two"),
      await admin.evaluate(() => location.hash),
    );
    await shot(admin, "story-scene-edit-back");

    // Owner ruling 2026-11-23: M reaches the reader while a diagram scene has the focus, as the
    // arrows do (S and E too; the unit test story-pad-model covers those).
    await admin.goto(`${origin}/#story/${id}/sc-parts`, {
      waitUntil: "domcontentloaded",
    });
    await admin.reload({ waitUntil: "domcontentloaded" });
    const diagramScene = admin.locator(
      '[data-slot="explore-scene"][data-scene="sc-parts"]',
    );
    await expect(diagramScene).toBeVisible({ timeout: 60000 });
    const diagramNode = diagramScene.locator(".react-flow__node").first();
    await expect(diagramNode).toBeVisible({ timeout: 60000 });
    await diagramNode.focus();
    const focusInDiagram = await admin.evaluate(() => {
      const active = document.activeElement;
      const stage = active?.closest("[data-story-stage]");
      return Boolean(
        stage && stage !== active && active.closest("[data-keys-local='true']"),
      );
    });
    await admin.keyboard.press("m");
    const flowOpened = await passes(() =>
      expect(admin.locator('[data-slot="explore-flow"]')).toBeVisible({
        timeout: 15000,
      }),
    );
    check(
      `${WHO}: M opens the story's flow while the diagram scene has the focus`,
      focusInDiagram && flowOpened,
      JSON.stringify({ focusInDiagram, flowOpened }),
    );
    await shot(admin, "story-scene-edit-diagram-m");
    // M again closes it; Escape stays with the focused diagram (the ruling names M, S and E).
    await admin.keyboard.press("m");
    await expect(admin.locator('[data-slot="explore-flow"]')).toHaveCount(0);

    // DG-412: the reader's bar has no Edit of the whole story (its pencil is Edit this slide);
    // the bar's back returns to the story page, whose pencil still enters editing.
    await admin
      .locator('[data-explore="storyline"]')
      .filter({ visible: true })
      .click();
    await admin.locator('[data-slot="managed-document-edit"]').click();
    check(
      `${WHO}: back on the story page from the reader, the bar's Edit still opens the story for editing`,
      await editing(admin),
      await admin.evaluate(() => location.hash),
    );
    await done(admin);

    // The authoring address on a fresh load still opens the editor.
    await admin.goto(`${origin}/#m/doc/${id}&edit-story`, {
      waitUntil: "domcontentloaded",
    });
    await admin.reload({ waitUntil: "domcontentloaded" });
    check(
      `${WHO}: the authoring address on a fresh load opens the story for editing`,
      await editing(admin),
      await admin.evaluate(() => location.hash),
    );
    await done(admin);

    const fresh = admin.errors.slice(errorsBefore);
    check(`${WHO}: no page error`, fresh.length === 0, fresh.join(" | "));
  };
}
