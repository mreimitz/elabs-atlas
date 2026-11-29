// DG-93 D4b — `component_replacements` matches marketecture tiles and regions and sequence
// participants by the rule it uses for nodes (the `ref` names the component's catalog entry),
// blocks an occurrence whose label/title the catalog supplies or whose id the ref derives, and
// writes `ws/<component>` into the chosen ones only. The sandbox is component-lifecycle's.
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
const wsRef = "ws/" + path.replace(/\.yaml$/, "");
const text = `diagram: "1"\ntitle: Acme Answers\ncomponent:\n  icon: aws/glue\n  catalog: ${source}\nnodes:\n  - id: internal\n    title: Internal service\n`;
const overview = `diagram: "2"\nkind: marketecture\ntitle: Overview\nregions:\n  - id: row\n    type: row\n    children:\n      - id: answers\n        label: Answers # keep\n        icon: aws/glue\n        ref: ${source}\n      - ref: ${source}\n      - id: other\n        label: Other\n`;
const flow = `diagram: "2"\nkind: sequence\ntitle: Ask\nparticipants:\n  - id: user\n    type: actor\n  - id: answers\n    title: Answers\n    icon: aws/glue\n    ref: ${source}\n  - id: bare\n    ref: ${source}\nmessages:\n  - user -> answers: ask\n  - user -> bare: ask\n`;

test("replacement review lists tiles and participants and writes only the chosen refs", () =>
  sandbox(async ({ components, workspace }) => {
    await workspace.write(path, text, { exclusive: true });
    await components.publish(
      { path, revision: (await components.status(path)).revision },
      surface,
    );
    await workspace.write("examples/overview.yaml", overview, {
      exclusive: true,
    });
    await workspace.write("examples/ask.yaml", flow, { exclusive: true });
    const review = await components.replacements(path, surface);
    const byPath = new Map(review.files.map((f) => [f.path, f]));
    const mk = byPath.get("examples/overview.yaml");
    assert.deepEqual(
      mk.occurrences.map((o) => [o.id, o.blocked !== null]),
      [
        ["answers", false],
        ["answers-2", true],
      ],
    );
    assert.equal(mk.occurrences[0].title, "Answers");
    assert.match(mk.occurrences[1].blocked, /supplies this tile.s label/);
    const seq = byPath.get("examples/ask.yaml");
    assert.deepEqual(
      seq.occurrences.map((o) => [o.id, o.blocked !== null]),
      [
        ["answers", false],
        ["bare", true],
      ],
    );
    const result = await components.replace(
      {
        path,
        publishedAt: review.publishedAt,
        files: [mk, seq].map((f) => ({
          path: f.path,
          revision: f.revision,
          keys: [f.occurrences[0].key],
        })),
      },
      surface,
    );
    assert.deepEqual(result.written.map((w) => [w.path, w.count]).sort(), [
      ["examples/ask.yaml", 1],
      ["examples/overview.yaml", 1],
    ]);
    const written = (await workspace.read("examples/overview.yaml")).text;
    assert.match(written, /label: Answers # keep/);
    const after = parse(written);
    assert.equal(after.regions[0].children[0].ref, wsRef);
    assert.equal(after.regions[0].children[1].ref, source);
    const asked = parse((await workspace.read("examples/ask.yaml")).text);
    assert.equal(asked.participants[1].ref, wsRef);
    assert.equal(asked.participants[2].ref, source);
    // A blocked occurrence is refused even when chosen.
    const again = await components.replacements(path, surface);
    const left = again.files.find((f) => f.path === "examples/overview.yaml");
    await assert.rejects(
      components.replace(
        {
          path,
          publishedAt: again.publishedAt,
          files: [
            {
              path: left.path,
              revision: left.revision,
              keys: [left.occurrences[0].key],
            },
          ],
        },
        surface,
      ),
      /unavailable/,
    );
  }));

// Review round 1 (items 3 and 4): an id is blocked only when the dialect derives it from the ref
// (a region with a written title takes its id from the title, section 8.5), and every field the
// old catalog ref visibly supplied (label or title, caption, icon, participant type) blocks the
// swap, since a ws/ ref supplies none of them.
const servicePath = "components/answers-service.yaml";
const serviceRef = "ws/components/answers-service";
const swaps = `diagram: "2"\nkind: marketecture\ntitle: Swaps\nregions:\n  - type: row\n    title: Answers row\n    icon: aws/glue\n    ref: ${source}\n    children:\n      - { id: keep, label: Keep, icon: aws/glue, ref: ${source} }\n      - { label: Derived, icon: aws/glue, ref: ${source} }\n      - { id: iconless, label: Iconless, ref: ${source} }\n  - type: row\n    ref: ${source}\n    children:\n      - { id: x, label: X }\n`;
const asks = `diagram: "2"\nkind: sequence\ntitle: Asks\nparticipants:\n  - { id: user, type: actor }\n  - { id: p, title: P, ref: ${source} }\nmessages:\n  - user -> p: ask\n`;
test("replacement review blocks exactly the swaps that would change the picture", () =>
  sandbox(async ({ components, workspace }) => {
    await workspace.write(servicePath, text, { exclusive: true });
    await components.publish(
      {
        path: servicePath,
        revision: (await components.status(servicePath)).revision,
      },
      surface,
    );
    await workspace.write("examples/swaps.yaml", swaps, { exclusive: true });
    await workspace.write("examples/asks.yaml", asks, { exclusive: true });
    const review = await components.replacements(servicePath, surface);
    const byPath = new Map(review.files.map((f) => [f.path, f]));
    const reason = new Map(
      byPath
        .get("examples/swaps.yaml")
        .occurrences.map((o) => [o.id, o.blocked]),
    );
    assert.equal(reason.get("answers-row"), null, "id from the written title");
    assert.equal(reason.get("keep"), null, "everything written");
    assert.match(reason.get("answers"), /id comes from the reference/);
    assert.match(reason.get("iconless"), /icon/);
    assert.match(reason.get("answers-2"), /id comes from the reference/);
    assert.match(reason.get("answers-2"), /title/);
    const p = byPath.get("examples/asks.yaml").occurrences[0];
    assert.equal(p.id, "p");
    assert.match(p.blocked, /icon/);
    // A safe swap writes the ws/ ref and keeps the id and the picture.
    const swapFile = byPath.get("examples/swaps.yaml");
    const safe = swapFile.occurrences.filter((o) => o.blocked === null);
    const result = await components.replace(
      {
        path: servicePath,
        publishedAt: review.publishedAt,
        files: [
          {
            path: swapFile.path,
            revision: swapFile.revision,
            keys: safe.map((o) => o.key),
          },
        ],
      },
      surface,
    );
    assert.deepEqual(result.written, [{ path: swapFile.path, count: 2 }]);
    const after = surface.checkDiagram(
      (await workspace.read(swapFile.path)).text,
    ).ast.marketecture.regions[0];
    assert.equal(after.id, "answers-row");
    assert.equal(after.ref, serviceRef);
    assert.equal(after.children[0].id, "keep");
    assert.equal(after.children[0].ref, serviceRef);
  }));
