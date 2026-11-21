/**
 * DG-365 (RS-32 D3, D6): a person fills a new slide end to end in the Slides view, never opening
 * Source, in light and dark. They create a story, add a slide from the filmstrip, type into its
 * empty body through the body's placeholder, change its layout in the Slide tab (the remedy to
 * move the body onto the new layout is offered), and take the change back with the keyboard
 * (Cmd/Ctrl+Z). Autosave carries each step: the head revision is read after each.
 *
 * Called from managed-e2e-browser.mjs with its helpers, as `runStoryWorkflowWalk` is:
 * `{ api, check, shot, personalRootId, wearTheme, openDocumentEditor, storyHead }`.
 */
import { expect } from "@playwright/test";
import { loadOrganizationPack } from "../../../server/organization-pack.mjs";

const PACK = loadOrganizationPack({ log: null });
const THEMES = [
  ["light", PACK.manifest.theme.schemes.light],
  ["dark", PACK.manifest.theme.schemes.dark],
];

const storySource = (title) =>
  [
    "---",
    "kind: customer-pitch",
    "template: corporate",
    `title: ${JSON.stringify(title)}`,
    'customer: "Example customer"',
    "---",
    "",
    "--- {#s-first layout=title-content}",
    "# The first slide",
    "",
    "A sentence on the first slide.",
    "",
  ].join("\n");

export async function runSlideEditorWalk(origin, { admin }, deps) {
  const {
    api,
    check,
    shot,
    personalRootId,
    wearTheme,
    openDocumentEditor,
    storyHead,
  } = deps;
  const who = "slide editor";
  const errorsBefore = admin.errors.length;
  const headYaml = async (id) => (await storyHead(admin, id))?.yaml ?? "";
  const saved = (id, predicate, label) =>
    expect
      .poll(async () => predicate(await headYaml(id)), {
        timeout: 30000,
        message: label,
      })
      .toBe(true)
      .then(
        () => true,
        () => false,
      );

  for (const [scheme, theme] of THEMES) {
    const title = `Slide editor ${scheme} ${Date.now()}`;
    await wearTheme(admin, origin, theme);
    const created = await api(admin, "POST", "/api/v1/stories", {
      folderId: await personalRootId(admin),
      title,
      yaml: storySource(title),
    });
    const id = created.body?.id ?? created.body?.document?.id;
    check(
      `${who} (${scheme}): a person creates a story`,
      created.status === 201 && Boolean(id),
      `${created.status} ${JSON.stringify(created.body?.error ?? "")}`,
    );
    if (!id) continue;

    await admin.goto(`${origin}/#m/doc/${id}`, {
      waitUntil: "domcontentloaded",
    });
    await openDocumentEditor(admin);
    await admin
      .locator('[data-slot="story-view-controls"] [data-story-view="slides"]')
      .click();
    const slides = admin.locator('[data-slot="story-slides"]');
    const source = admin.locator(
      '[data-slot="managed-document"] .monaco-editor',
    );
    await expect(slides).toHaveAttribute("data-slide-id", "s-first", {
      timeout: 60000,
    });
    check(
      `${who} (${scheme}): the Slides view has a filmstrip, an Insert menu and Undo`,
      (await admin.locator('[data-slot="story-filmstrip"]').count()) === 1 &&
        (await admin.locator('[data-slot="story-insert-menu"]').count()) ===
          1 &&
        (await admin.locator('[data-slot="story-undo"]').count()) === 1,
    );

    // Add a slide after the first from its filmstrip menu, and present it.
    await admin
      .locator(
        '[data-slot="story-filmstrip-entry"][data-slide-id="s-first"] [data-slot="story-filmstrip-menu"]',
      )
      .click();
    await admin.locator('[data-filmstrip-action="add"]').click();
    const entry = admin.locator(
      '[data-slot="story-filmstrip-entry"][data-slide-id="s-slide-1"]',
    );
    await expect(entry).toBeVisible({ timeout: 30000 });
    check(`${who} (${scheme}): the new slide is in the filmstrip`, true);
    await entry.locator('[data-slot="story-filmstrip-slide"]').click();
    await expect(slides).toHaveAttribute("data-slide-id", "s-slide-1");
    check(
      `${who} (${scheme}): adding the slide autosaves it`,
      await saved(
        id,
        (yaml) => yaml.includes("--- {#s-slide-1 layout=title-content}"),
        "new slide saved",
      ),
    );

    // The new slide's empty body shows a placeholder and takes typed text.
    const body = admin.locator('[data-slot-target="content"]');
    await expect(body).toHaveAttribute("data-empty", "");
    check(
      `${who} (${scheme}): the empty body shows its placeholder`,
      (await body.locator('[data-slot="slot-placeholder"]').count()) === 1,
    );
    await body.click();
    await expect(
      admin.locator('[data-slot="story-slot-editor"]'),
    ).toBeVisible();
    await admin.keyboard.type("Our first sentence on a new slide");
    await admin.keyboard.press("Escape");
    check(
      `${who} (${scheme}): the typed body autosaves into the new slide`,
      await saved(
        id,
        (yaml) =>
          /--- \{#s-slide-1 layout=title-content\}\nOur first sentence on a new slide\n/.test(
            yaml,
          ),
        "body saved",
      ),
    );
    await shot(admin, `slide-editor-filled-${scheme}`);

    // Change the layout; the body has no place on the new one, and a move is offered.
    if (
      (await admin
        .locator('[data-slot="story-panel"][data-state="closed"]')
        .count()) > 0
    )
      await admin.locator('[data-slot="story-panel-toggle"]').click();
    await admin.locator('[data-story-panel-tab="slide"]').click();
    await admin.locator('[data-slot="story-layout-trigger"]').click();
    check(
      `${who} (${scheme}): the layout choices show thumbnails of the design`,
      (await admin
        .locator('[role="option"] [data-slot="story-layout-thumbnail"]')
        .count()) > 1,
    );
    await admin
      .locator('[role="option"][data-layout-id="title-2-content"]')
      .click();
    // The body has no place on the new layout, so the story cannot be saved as it is (the server
    // refuses a slide whose text has no region); the picker offers the move, and the move saves.
    const move = admin.locator('[data-slot="story-layout-remedy-move"]');
    check(
      `${who} (${scheme}): the change offers to move the body onto the new layout`,
      (await move.count()) >= 1,
    );
    await shot(admin, `slide-editor-layout-remedy-${scheme}`);
    await move.first().click();
    check(
      `${who} (${scheme}): the layout change and the move autosave, the body kept`,
      await saved(
        id,
        (yaml) =>
          yaml.includes("--- {#s-slide-1 layout=title-2-content}") &&
          yaml.includes("Our first sentence on a new slide"),
        "layout and move saved",
      ),
    );

    // Undo both with the keyboard, focus outside a text field: the move, then the layout.
    await admin.locator('[data-slot="story-slide-position"]').click();
    const undo = process.platform === "darwin" ? "Meta+z" : "Control+z";
    await admin.keyboard.press(undo);
    await admin.waitForTimeout(500);
    await admin.keyboard.press(undo);
    check(
      `${who} (${scheme}): Cmd/Ctrl+Z takes the layout change back, and autosave keeps the body`,
      await saved(
        id,
        (yaml) =>
          /--- \{#s-slide-1 layout=title-content\}\nOur first sentence on a new slide\n/.test(
            yaml,
          ),
        "undo saved",
      ),
      JSON.stringify((await headYaml(id)).split("--- {#s-slide-1")[1] ?? ""),
    );
    check(
      `${who} (${scheme}): Source was never opened`,
      (await source.count()) === 0 || !(await source.first().isVisible()),
    );
  }
  const fresh = admin.errors.slice(errorsBefore);
  check(`${who}: no page error`, fresh.length === 0, fresh.join(" | "));
}
