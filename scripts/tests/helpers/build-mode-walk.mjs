/**
 * DG-368 (RS-32 builds): in hosted Atlas a person sets a slide's build order by clicking its
 * elements in Build mode, scrubs the beats under the slide, and gives a diagram scene a step in
 * the scene inspector, never opening Source. Autosave carries each change: the head revision is
 * read after each.
 *
 * Called from managed-e2e-browser.mjs with its helpers, as `runSlideEditorWalk` is:
 * `{ api, check, shot, personalRootId, openDocumentEditor, showStoryMap, storyHead }`.
 */
import { expect } from "@playwright/test";

export async function runBuildModeWalk(origin, { admin }, deps) {
  const {
    api,
    check,
    shot,
    personalRootId,
    openDocumentEditor,
    showStoryMap,
    storyHead,
  } = deps;
  const who = "Build mode";
  const errorsBefore = admin.errors.length;
  const stamp = Date.now();
  const folderId = await personalRootId(admin);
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

  const diagram = await api(admin, "POST", "/api/v1/documents", {
    folderId,
    title: `Build mode diagram ${stamp}`,
    kind: "diagram",
    yaml: `diagram: "1"\ntitle: Build mode diagram ${stamp}\nnodes:\n  - { id: source, title: Source }\n  - { id: engine, title: Engine }\nedges:\n  - { from: source, to: engine }\n`,
    schemaVersion: "1",
    dependencySelections: [],
  });
  // DG-385: a document excerpt card, the kind the "Inspect does not work" report named.
  const doc = await api(admin, "POST", "/api/v1/documents", {
    folderId,
    title: `Build mode guide ${stamp}`,
    kind: "doc",
    yaml: "# Build mode guide\n\n## Data layer {#data-layer}\n\nThe data layer stores governed data.\n",
    schemaVersion: "1",
    dependencySelections: [],
  });
  const yaml = [
    "---",
    "kind: customer-pitch",
    "template: corporate",
    `title: "Build mode ${stamp}"`,
    'customer: ""',
    "story:",
    "  scenes:",
    "    - type: diagram",
    "      id: sc-parts",
    '      title: "The parts"',
    `      ref: ws/${diagram.body?.id}`,
    "      lens: technical",
    "    - type: document-excerpt",
    "      id: sc-excerpt",
    '      title: "The data layer"',
    `      ref: "ws/${doc.body?.id}#section:data-layer"`,
    "  routes:",
    "    - id: rt-main",
    "      title: Main",
    "      default: true",
    "      stops: [s-boxes, sc-parts, sc-excerpt]",
    "---",
    "",
    "--- {#s-boxes layout=title-content}",
    "# Two parts",
    "",
    ":::box{#b-sources x=4 y=10 w=28 h=40}",
    "Every system of record",
    ":::",
    "",
    ":::box{#b-engine x=36 y=10 w=28 h=40}",
    "One model every app reads",
    ":::",
    "",
  ].join("\n");
  const created =
    diagram.status === 201 && doc.status === 201
      ? await api(admin, "POST", "/api/v1/stories", {
          folderId,
          title: `Build mode ${stamp}`,
          yaml,
        })
      : diagram.status === 201
        ? doc
        : diagram;
  const id = created.body?.id ?? created.body?.document?.id;
  check(
    `${who}: a person creates a diagram, a document and a story with a two-box slide, a diagram scene and an excerpt`,
    diagram.status === 201 &&
      doc.status === 201 &&
      created.status === 201 &&
      Boolean(id),
    JSON.stringify(created.body?.error ?? created.status),
  );
  if (!id) return;

  await admin.goto(`${origin}/#m/doc/${id}`, {
    waitUntil: "domcontentloaded",
  });
  await openDocumentEditor(admin);
  await admin
    .locator('[data-slot="story-view-controls"] [data-story-view="slides"]')
    .click();
  const slides = admin.locator('[data-slot="story-slides"]');
  await expect(slides).toHaveAttribute("data-slide-id", "s-boxes", {
    timeout: 60000,
  });

  // Build mode: two clicks set the build order, one write each.
  const toggle = admin.locator('[data-slot="story-build-toggle"]');
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  const target = (element) => admin.locator(`[data-build-target="${element}"]`);
  await expect(target("b-sources")).toBeVisible({ timeout: 30000 });
  check(
    `${who}: the toggle shows the build list in the panel's place`,
    (await admin.locator('[data-slot="story-build-panel"]').count()) === 1,
  );
  await target("b-sources").click();
  await expect(
    admin.locator('[data-build-target="b-sources"] [data-build-badge="1"]'),
  ).toBeVisible({ timeout: 30000 });
  await target("b-engine").click();
  check(
    `${who}: clicking two boxes in turn autosaves the build order, step 1 then step 2`,
    await saved(
      id,
      (text) =>
        text.includes(":::box{#b-sources x=4 y=10 w=28 h=40 reveal=1-}") &&
        text.includes(":::box{#b-engine x=36 y=10 w=28 h=40 reveal=2-}"),
      "build order saved",
    ),
  );
  check(
    `${who}: each built box wears its step number`,
    (await admin
      .locator('[data-build-target="b-engine"] [data-build-badge="2"]')
      .count()) === 1,
  );
  await shot(admin, "build-mode-order");

  // The beat scrubber under the slide: it follows the last beat, and the keyboard scrubs it.
  const scrubber = admin.locator('[data-slot="story-beat-scrubber"]');
  await expect(scrubber).toHaveAttribute("data-beat", "2", { timeout: 30000 });
  await scrubber.getByRole("slider").focus();
  await admin.keyboard.press("Home");
  await expect(scrubber).toHaveAttribute("data-beat", "0");
  await admin.keyboard.press("ArrowRight");
  await expect(scrubber).toHaveAttribute("data-beat", "1");
  check(
    `${who}: the scrubber shows the last beat, then the opening and step 1 by keyboard`,
    true,
  );
  await shot(admin, "build-mode-scrubbed");

  // Drag to reorder: the second row's grip dropped on the first row swaps the order, one write.
  const row = (element) => admin.locator(`[data-build-row="${element}"]`);
  await row("b-engine").locator("[data-build-grip]").dragTo(row("b-sources"));
  check(
    `${who}: dragging the second row onto the first swaps the build order`,
    await saved(
      id,
      (text) =>
        text.includes(":::box{#b-engine x=36 y=10 w=28 h=40 reveal=1-}") &&
        text.includes(":::box{#b-sources x=4 y=10 w=28 h=40 reveal=2-}"),
      "dragged build order saved",
    ),
  );
  check(
    `${who}: after the drag the badges and the list follow the new order`,
    (await admin
      .locator('[data-build-target="b-engine"] [data-build-badge="1"]')
      .count()) === 1 &&
      (await admin
        .locator('[data-slot="story-build-steps"] > li')
        .first()
        .getAttribute("data-build-row")) === "b-engine",
  );
  await shot(admin, "build-mode-dragged");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");

  // The diagram scene's steps: added in the scene inspector on the map, opened from the story
  // page's Flow tab, "Whole story" (DG-413; the shared `showStoryMap` in managed-e2e-browser.mjs).
  await showStoryMap(admin, "sc-parts");
  await expect(admin.locator('[data-slot="studio-map"]')).toBeVisible({
    timeout: 60000,
  });
  // Details on the card selects it and opens its panel; a plain click only selects.
  await admin
    .locator('[data-slot="studio-scene-card"][data-scene-id="sc-parts"]')
    .locator('[data-slot="studio-card-details"]')
    .click();
  const steps = admin.locator('[data-slot="scene-steps"]');
  await expect(steps).toBeVisible({ timeout: 30000 });
  check(
    `${who}: a diagram scene without steps says so in its inspector`,
    (await steps.locator('[data-slot="scene-steps-empty"]').count()) === 1,
  );
  await steps.locator('[data-slot="scene-steps-add"]').click();
  await steps.locator('[data-slot="scene-steps-new"]').fill("Sources");
  await admin.keyboard.press("Enter");
  check(
    `${who}: adding a step to the diagram scene autosaves its beats`,
    await saved(
      id,
      (text) =>
        /\n {6}beats:\n {8}- id: bt-[a-z0-9-]+\n {10}label: Sources\n/.test(
          text,
        ),
      "step saved",
    ),
    JSON.stringify((await headYaml(id)).split("---")[1] ?? ""),
  );
  await shot(admin, "build-mode-scene-steps");

  // DG-385: Details on a document excerpt card opens the panel with focus on its heading, the
  // excerpt's title; pressed again while the panel shows it, focus comes back to that heading.
  const excerptDetails = admin
    .locator('[data-slot="studio-scene-card"][data-scene-id="sc-excerpt"]')
    .locator('[data-slot="studio-card-details"]');
  const heading = admin.locator(
    '[data-slot="studio-panel"] [data-slot="scene-panel-title"]',
  );
  const headingFocused = () =>
    admin.evaluate(
      () =>
        document.activeElement?.getAttribute("data-slot") ===
        "scene-panel-title",
    );
  await excerptDetails.click();
  await expect(heading).toHaveText("The data layer", { timeout: 30000 });
  check(
    `${who}: Details on a document excerpt card opens the panel with focus on the excerpt's title`,
    await headingFocused(),
  );
  await admin.locator('[data-slot="studio-panel-toggle"]').focus();
  await excerptDetails.click();
  check(
    `${who}: Details pressed again while the panel shows that excerpt moves focus to its title again`,
    (await headingFocused()) &&
      (await heading.textContent())?.trim() === "The data layer",
  );

  const fresh = admin.errors.slice(errorsBefore);
  check(`${who}: no page error`, fresh.length === 0, fresh.join(" | "));
}
