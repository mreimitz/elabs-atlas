import assert from "node:assert/strict";
import { test } from "node:test";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runnerImport } from "vite";
import { parse } from "yaml";
const app = fileURLToPath(new URL("../../", import.meta.url));
const { module: surface } = await runnerImport(
  join(app, "src/server-surface.ts"),
  { root: app, configFile: false, logLevel: "error" },
);
const ACME_CATALOG = `answers:
  name: Acme Answers
  description: Answers questions from the team's documents.
  kind: service
  icon: aws/glue
`;
/** The base layout with the test vendor's folders and its one entry added. */
const withAcmeFolders = (text) =>
  text
    .replace(
      /^folders:\n/m,
      "folders:\n  acme/analytics: Analytics\n  acme/analytics/ai: AI\n",
    )
    .replace(/^entries:\n/m, "entries:\n  acme/answers: acme/analytics/ai\n");
async function sandbox(run) {
  const dir = await fs.mkdtemp(join(tmpdir(), "atlas-components-"));
  try {
    await fs.mkdir(join(dir, "server"));
    await fs.mkdir(join(dir, "workspace"));
    await fs.symlink(join(app, "node_modules"), join(dir, "node_modules"));
    await fs.cp(join(app, "catalog"), join(dir, "catalog"), {
      recursive: true,
    });
    // A vendor of the test's own, filed in folders, so its full and short paths differ under
    // every organization pack.
    await fs.writeFile(join(dir, "catalog/acme.yaml"), ACME_CATALOG);
    const folders = join(dir, "catalog/.folders.yaml");
    await fs.writeFile(
      folders,
      withAcmeFolders(await fs.readFile(folders, "utf8")),
    );
    // DG-347: the shipped catalog is catalog/ with the organization pack layered over it.
    await fs.cp(join(app, "pack"), join(dir, "pack"), { recursive: true });
    // DG-392: the loader checks a pack's atlas range against its checkout's package.json version.
    await fs.copyFile(join(app, "package.json"), join(dir, "package.json"));
    for (const shared of ["src", "schema"])
      await fs.symlink(join(app, shared), join(dir, shared));
    await fs.mkdir(join(dir, "public/icons"), { recursive: true });
    await fs.copyFile(
      join(app, "public/icons/index.json"),
      join(dir, "public/icons/index.json"),
    );
    for (const name of [
      "workspace-fs.mjs",
      "catalog-fs.mjs",
      "catalog-core.mjs",
      // DG-352: catalog-core reads the pack's picker icon sets through this.
      "authoring-guidance.mjs",
      "catalog-hierarchy.mjs",
      "component-lifecycle.mjs",
      "components-fs.mjs",
      // DG-347: catalog-fs reads the catalog through the pack layering reader.
      "pack-catalog-files.mjs",
      "organization-pack.mjs",
      "organization-pack-plugin.mjs",
      // DG-348: the plugin reads starters and decorations through these.
      "organization-pack-starters.mjs",
      "organization-pack-decorations.mjs",
    ])
      await fs.copyFile(join(app, "server", name), join(dir, "server", name));
    const components = await import(
      pathToFileURL(join(dir, "server/components-fs.mjs")).href
    );
    const workspace = await import(
      pathToFileURL(join(dir, "server/workspace-fs.mjs")).href
    );
    await run({ components, workspace, dir });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
const path = "components/acme/analytics/ai/answers.yaml";
const source = "catalog/acme/analytics/ai/answers";
const text = `diagram: "1"\ntitle: Acme Answers\ncomponent:\n  icon: aws/glue\n  catalog: ${source}\nnodes:\n  - id: internal\n    title: Internal service\n`;
test("component lifecycle preserves release while author edits, flags drafts, and carries release through move/trash", () =>
  sandbox(async ({ components, workspace }) => {
    const created = await components.create(
      { path, catalogRef: source },
      surface,
    );
    assert.equal(created.componentState, "draft");
    assert.equal(created.catalogRef, source);
    assert.equal(
      parse((await components.readReference(path)).text).component.state,
      "draft",
    );
    await assert.rejects(
      components.create({ path, catalogRef: source }, surface),
      /already exists/,
    );
    await assert.rejects(
      components.publish({ path, revision: created.revision }, surface),
      /Add diagram/,
    );
    await workspace.write(path, text, { overwrite: true });
    const before = await components.status(path);
    const published = await components.publish(
      { path, revision: before.revision },
      surface,
    );
    assert.equal(published.componentState, "published");
    await workspace.write(
      path,
      text.replace("Internal service", "Unfinished edits"),
      { overwrite: true },
    );
    const draft = await components.status(path);
    assert.equal(draft.componentState, "draft");
    assert.equal(draft.hasPublished, true);
    const reference = parse((await components.readReference(path)).text);
    assert.equal(reference.nodes[0].title, "Internal service");
    assert.equal(reference.component.state, "published");
    await assert.rejects(
      components.publish({ path, revision: before.revision }, surface),
      /changed/,
    );
    await components.publish({ path, revision: draft.revision }, surface);
    assert.match(
      (await components.readReference(path)).text,
      /Unfinished edits/,
    );
    await workspace.move(path, "components/moved.yaml");
    assert.equal(
      (await components.status("components/moved.yaml")).hasPublished,
      true,
    );
    const trashed = await workspace.trash("components/moved.yaml");
    assert.ok(trashed.trashedTo);
  }));
test("replacement review is occurrence-specific, preserves overrides/comments/edges and rejects stale reviews", () =>
  sandbox(async ({ components, workspace }) => {
    await workspace.write(path, text, { exclusive: true });
    await components.publish(
      { path, revision: (await components.status(path)).revision },
      surface,
    );
    const original = `diagram: "1"\ntitle: Consumer\nnodes:\n  - id: one\n    ref: ${source} # keep comment\n    title: Custom title\n  - id: two\n    ref: ${source}\nflows:\n  - from: one\n    to: two\n    label: Retain connection\n`;
    await workspace.write("examples/consumer.yaml", original, {
      exclusive: true,
    });
    let review = await components.replacements(path, surface);
    assert.equal(review.files.length, 1);
    assert.equal(review.files[0].occurrences.length, 2);
    const selected = {
      path: review.files[0].path,
      revision: review.files[0].revision,
      keys: [review.files[0].occurrences[0].key],
    };
    const result = await components.replace(
      { path, publishedAt: review.publishedAt, files: [selected] },
      surface,
    );
    assert.equal(result.written[0].count, 1);
    const after = (await workspace.read(selected.path)).text;
    assert.match(after, /# keep comment/);
    assert.match(after, /title: Custom title/);
    assert.match(after, /label: Retain connection/);
    assert.equal(
      parse(after).nodes[0].ref,
      "ws/" + path.replace(/\.yaml$/, ""),
    );
    assert.equal(parse(after).nodes[1].ref, source);
    await assert.rejects(
      components.replace(
        { path, publishedAt: review.publishedAt, files: [selected] },
        surface,
      ),
      /changed/,
    );
    review = await components.replacements(path, surface);
    assert.equal(review.files[0].occurrences.length, 1);
  }));
test("draft dependencies and reference cycles block publication; linking uses canonical full paths", () =>
  sandbox(async ({ components, workspace }) => {
    await workspace.write(path, text, { exclusive: true });
    const matches = await components.matches(surface);
    assert.equal(matches[0].suggestions[0].name, source);
    const linked = await components.link(
      {
        path,
        catalogRef: "catalog/acme/answers",
        revision: matches[0].revision,
      },
      surface,
    );
    assert.equal(linked.catalogRef, source);
    await workspace.write(
      "components/parent.yaml",
      text.replace(
        "title: Internal service",
        "ref: ws/" + path.replace(/\.yaml$/, ""),
      ),
      { exclusive: true },
    );
    await assert.rejects(
      components.publish(
        {
          path: "components/parent.yaml",
          revision: (await components.status("components/parent.yaml"))
            .revision,
        },
        surface,
      ),
      /Publish the draft dependency/,
    );
    await workspace.write(
      path,
      text.replace(
        "title: Internal service",
        "ref: ws/" + path.replace(/\.yaml$/, ""),
      ),
      { overwrite: true },
    );
    await assert.rejects(
      components.publish(
        { path, revision: (await components.status(path)).revision },
        surface,
      ),
      /cycle|recursive|itself/i,
    );
    await assert.rejects(
      components.create(
        { path: "components/../../escape.yaml", catalogRef: source },
        surface,
      ),
    );
  }));

test("draft state reaches compiled references and the offline viewer projection", () =>
  sandbox(async ({ components, workspace }) => {
    await workspace.write(path, text, { exclusive: true });
    const consumer =
      'diagram: "1"\nnodes:\n  - id: reused\n    ref: ws/' +
      path.replace(/\.yaml$/, "") +
      "\n";
    const checked = await surface.checkDiagramResolved(consumer, (p) =>
      components.readReference(p),
    );
    assert.equal(checked.ok, true, JSON.stringify(checked.issues));
    assert.equal(checked.spec.nodes[0].data.componentState, "draft");
    const { module: viewer } = await runnerImport(
      join(app, "src/viewer/manifest.ts"),
      { root: app, configFile: false, logLevel: "error" },
    );
    const projected = parse(
      viewer.sanitizePublishedText((await components.readReference(path)).text),
    );
    assert.equal(projected.component.state, "draft");
    assert.equal(projected.component.catalog, undefined);
  }));

test("anchored catalog references are blocked instead of rewriting aliases indirectly", () =>
  sandbox(async ({ components, workspace }) => {
    await workspace.write(path, text, { exclusive: true });
    await components.publish(
      { path, revision: (await components.status(path)).revision },
      surface,
    );
    await workspace.write(
      "examples/anchored.yaml",
      `diagram: "1"\nnodes:\n  - id: anchor\n    ref: &source ${source}\n  - id: alias\n    ref: *source\n`,
      { exclusive: true },
    );
    const review = await components.replacements(path, surface),
      file = review.files[0];
    assert.equal(file.occurrences.length, 2);
    assert.ok(file.occurrences.every((o) => o.blocked));
    assert.match(file.occurrences[0].blocked, /Anchored/);
    await assert.rejects(
      components.replace(
        {
          path,
          publishedAt: review.publishedAt,
          files: [
            {
              path: file.path,
              revision: file.revision,
              keys: [file.occurrences[0].key],
            },
          ],
        },
        surface,
      ),
      /unavailable/,
    );
  }));
