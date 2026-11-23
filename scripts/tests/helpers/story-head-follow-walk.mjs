/**
 * DG-432 (RS-37 contract R): an open story page follows a new head revision.
 *
 * In hosted Atlas a person reads a story at its diagram scene (`#story/<id>/sc-parts`, Explore),
 * so the scene's drawing holds the shared diagram store. A save of the story through the API
 * (as an MCP client's save arrives) renames that scene. The open page shows the new title within
 * the change stream's reach, without a reload, on the same scene, with its diagram still drawn.
 * Before the fix the page dropped the new head whenever a diagram scene had been shown, and the
 * old title stayed until a full reload.
 *
 * Called from managed-e2e-browser.mjs as `storyHeadFollowStep({ api, check, shot,
 * personalRootId })`, which gives the named walk step `storyHeadFollowWalk(origin, { admin })`.
 */
import { expect } from "@playwright/test";

const WHO = "Story page follows a new head";

const storyText = (diagramId, title) =>
  [
    "---",
    "kind: customer-pitch",
    "template: corporate",
    `title: "Head follow"`,
    'customer: ""',
    "story:",
    "  scenes:",
    "    - type: diagram",
    "      id: sc-parts",
    `      title: "${title}"`,
    `      ref: ws/${diagramId}`,
    "      lens: technical",
    "  routes:",
    "    - id: rt-main",
    "      title: Main",
    "      default: true",
    "      stops: [s-open, sc-parts]",
    "---",
    "",
    "--- {#s-open layout=title-content}",
    "# Opening",
    "",
    "The slide before the diagram.",
    "",
  ].join("\n");

/** Whether `run` settles within its own expectations. */
const passes = (run) =>
  run().then(
    () => true,
    () => false,
  );

export function storyHeadFollowStep({ api, check, shot, personalRootId }) {
  return async function storyHeadFollowWalk(origin, { admin }) {
    const stamp = Date.now();
    const first = `First parts ${stamp}`;
    const saved = `Saved parts ${stamp}`;
    const folderId = await personalRootId(admin);
    const diagram = await api(admin, "POST", "/api/v1/documents", {
      folderId,
      title: `Head follow diagram ${stamp}`,
      kind: "diagram",
      yaml: `diagram: "1"\ntitle: Head follow diagram ${stamp}\nnodes:\n  - { id: source, title: Source }\n  - { id: engine, title: Engine }\nedges:\n  - { from: source, to: engine }\n`,
      schemaVersion: "1",
      dependencySelections: [],
    });
    const created =
      diagram.status === 201
        ? await api(admin, "POST", "/api/v1/stories", {
            folderId,
            title: `Head follow ${stamp}`,
            yaml: storyText(diagram.body?.id, first),
          })
        : diagram;
    const id = created.body?.id ?? null;
    check(
      `${WHO}: a person creates a story with a slide and a diagram scene`,
      diagram.status === 201 && created.status === 201 && Boolean(id),
      JSON.stringify(created.body?.error ?? created.status),
    );
    if (!id) return;

    const scene = admin.locator(
      '[data-slot="explore-scene"][data-scene="sc-parts"]',
    );
    const drawn = scene.locator(".react-flow__node").first();
    await admin.goto(`${origin}/#story/${id}/sc-parts`, {
      waitUntil: "domcontentloaded",
    });
    check(
      `${WHO}: the reader opens at the diagram scene with its first title and its drawing`,
      await passes(async () => {
        await expect(scene).toContainText(first, { timeout: 60000 });
        await expect(drawn).toBeVisible({ timeout: 60000 });
      }),
    );
    // A mark on the window: a reload or a fresh page load would clear it.
    await admin.evaluate(() => {
      window.__storyHeadFollow = true;
    });

    const read = await api(admin, "GET", `/api/v1/documents/${id}`);
    const save = await api(
      admin,
      "POST",
      `/api/v1/documents/${id}/revisions`,
      {
        expectedRevisionId: read.body?.headRevisionId,
        yaml: storyText(diagram.body.id, saved),
        schemaVersion: "1",
        summary: "A save from elsewhere (DG-432 walk).",
        reviewBasePublicationId: read.body?.publicationId ?? null,
      },
      { "If-Match": read.etag },
    );
    check(
      `${WHO}: the story is saved again through the API with the scene renamed`,
      save.status === 201,
      `${save.status} ${JSON.stringify(save.body?.code ?? save.body?.error ?? "")}`,
    );
    if (save.status !== 201) return;

    check(
      `${WHO}: the open page shows the new title on the same scene, without a reload`,
      await passes(async () => {
        await expect(scene).toContainText(saved, { timeout: 15000 });
        await expect(scene).not.toContainText(first);
        await expect
          .poll(() => admin.evaluate(() => location.hash))
          .toMatch(new RegExp(`^#story/${id}/sc-parts(?:[/&]|$)`));
      }),
      await scene.innerText().catch(() => "(no scene)"),
    );
    check(
      `${WHO}: the page was not reloaded and the scene still draws its diagram`,
      (await admin.evaluate(() => window.__storyHeadFollow === true)) &&
        (await passes(() => expect(drawn).toBeVisible({ timeout: 30000 }))),
    );
    await shot(admin, "dg432-story-head-follow");
  };
}
