/** Optional documentation contracts; every persistence test uses isolated temporary files. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runnerImport } from "vite";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { testViteServer } from "./helpers/vite-server.mjs";
import { parse, stringify } from "yaml";
const app = fileURLToPath(new URL("../../", import.meta.url));
const load = async (name) =>
  (
    await runnerImport(join(app, "src", name), {
      root: app,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const api = await load("server-surface.ts");
const { mergeCatalog } = await load("catalog/catalog-merge.ts");
const { buildArchSchema } = await load("spec/dialect/schema.ts");
const { sanitizePublishedText, publicCatalogEntry, validateSnapshot } =
  await load("viewer/manifest.ts");
const { createViewerSnapshot } = await load("viewer/create-snapshot.ts");
const index = {
  "aws/lambda": { path: "/icons/aws/lambda.svg", label: "Lambda", pack: "aws" },
};
const iconNames = new Set(["aws/lambda", "lucide/box"]);
const ref = "catalog/aws/compute/lambda";
const markdown =
  "# Overview\n\n**Formatted text** with [a link](https://example.com).\n\n  whitespace retained  \n";
async function sandbox(run) {
  const dir = await fs.mkdtemp(join(tmpdir(), "atlas-documentation-"));
  try {
    await fs.cp(join(app, "server"), join(dir, "server"), { recursive: true });
    await fs.mkdir(join(dir, "catalog/parts"), { recursive: true });
    await fs.mkdir(join(dir, "public/icons"), { recursive: true });
    await fs.mkdir(join(dir, "workspace"));
    await fs.mkdir(join(dir, "src"));
    await fs.symlink(join(app, "node_modules"), join(dir, "node_modules"));
    await fs.writeFile(
      join(dir, "public/icons/index.json"),
      JSON.stringify(index),
    );
    await fs.writeFile(
      join(dir, "src/server-surface.ts"),
      'export const ICON_NAMES = new Set(["aws/lambda", "lucide/box"]);\n' +
        "export function setUploadedIconNames(names) { for (const name of names) ICON_NAMES.add(name); }\n",
    );
    await fs.writeFile(
      join(dir, "catalog/.folders.yaml"),
      stringify({
        version: 1,
        folders: { "aws/compute": "Compute" },
        entries: { "aws/lambda": "aws/compute" },
      }),
    );
    await fs.writeFile(
      join(dir, "catalog/aws.yaml"),
      "# File comment\nlambda:\n  name: Lambda # name comment\n  description: A summary.\n  docs: https://example.com/docs\n  curated: true\n  tags: [compute]\nsibling: {kind: service, name: Keep me}\n",
    );
    await fs.writeFile(
      join(dir, "catalog/parts/aws.yaml"),
      "preset: {name: Preset, icon: aws/lambda, curated: true}\n",
    );
    const disk = await import(
      pathToFileURL(join(dir, "server/catalog-fs.mjs")).href
    );
    await run({ dir, disk });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test("documentation is additive, bounded, normalized, compiled and retained in published snapshots", async () => {
  for (const version of ["0", "1"]) {
    const checked = api.checkDiagram(
      stringify({
        diagram: version,
        title: "Demo",
        description: "Summary",
        documentation: markdown,
        nodes: [{ id: "a" }],
      }),
    );
    assert.equal(checked.ok, true, JSON.stringify(checked.issues));
    assert.equal(checked.ast.documentation, markdown);
    assert.equal(checked.spec.documentation, markdown);
    assert.equal(checked.spec.description, "Summary");
    assert.ok(!checked.issues.some((issue) => issue.code === "unknown-prop"));
  }
  assert.equal(buildArchSchema().properties.documentation.type, "string");
  assert.equal(buildArchSchema().properties.documentation.maxLength, 100_000);
  for (const documentation of [123, "a".repeat(100_001), "😀".repeat(25_001)]) {
    const checked = api.checkDiagram(
      stringify({ diagram: "1", documentation, nodes: [{ id: "a" }] }),
    );
    assert.equal(checked.ok, false);
    assert.ok(
      checked.issues.some(
        (issue) => issue.path === "documentation" && issue.severity === "error",
      ),
    );
    assert.equal(checked.ast.documentation, undefined);
  }
  const catalog = [
    {
      name: "aws/lambda",
      vendor: "aws",
      slug: "lambda",
      label: "Lambda",
      icon: "aws/lambda",
      documentation: markdown,
      description: "Summary",
      tags: [],
      aliases: [],
      curated: true,
    },
  ];
  const snapshot = await createViewerSnapshot({
    text: stringify({
      diagram: "1",
      documentation: markdown,
      nodes: [
        { id: "a", ref: "catalog/aws/lambda" },
        { id: "b", ref: "ws/child" },
      ],
      private: "private field",
    }),
    theme: loadOrganizationPack({ log: null }).manifest.theme.schemes.light,
    catalog,
    iconNames,
    loadDocument: async () =>
      stringify({
        diagram: "1",
        documentation: markdown,
        nodes: [{ id: "child" }],
      }),
    loadIcon: async () => ({
      label: "Lambda",
      src: "data:image/svg+xml;base64,PHN2Zy8+",
    }),
  });
  validateSnapshot(snapshot);
  assert.equal(snapshot.catalog[0].documentation, markdown);
  assert.equal(publicCatalogEntry(catalog[0]).documentation, markdown);
  for (const text of Object.values(snapshot.documents))
    assert.equal(parse(text).documentation, markdown);
  assert.doesNotMatch(snapshot.documents["published.yaml"], /private field/);
  assert.equal(
    parse(sanitizePublishedText(snapshot.documents["published.yaml"]))
      .documentation,
    markdown,
  );
});

test("catalog documentation preserves comments, curation and siblings; bundled metadata agrees", () =>
  sandbox(async ({ dir, disk }) => {
    const before = await fs.readFile(join(dir, "catalog/aws.yaml"), "utf8");
    const state = await disk.readDocumentation(ref, iconNames);
    assert.equal(state.documentation, "");
    const result = await disk.writeDocumentation(
      { ...state, documentation: markdown },
      iconNames,
    );
    assert.equal(result.documentation, markdown);
    assert.notEqual(result.revision, state.revision);
    const after = await fs.readFile(join(dir, "catalog/aws.yaml"), "utf8");
    assert.match(after, /# File comment/);
    assert.match(after, /# name comment/);
    assert.match(after, /documentation: \|/);
    const expected = parse(before);
    expected.lambda.documentation = markdown;
    assert.deepEqual(parse(after), expected);
    const live = (await disk.readAll(iconNames)).entries.find(
      (entry) => entry.name === "aws/compute/lambda",
    );
    const bundled = mergeCatalog({
      index,
      iconNames,
      vendors: { aws: after },
      parts: {},
    }).entries.find((entry) => entry.slug === "lambda");
    assert.equal(live.documentation, markdown);
    assert.equal(bundled.documentation, markdown);
    const noop = await disk.writeDocumentation(result, iconNames);
    assert.deepEqual(noop, result);
    assert.equal(
      await fs.readFile(join(dir, "catalog/aws.yaml"), "utf8"),
      after,
    );
    const cleared = await disk.writeDocumentation(
      { ...result, documentation: " \n\t " },
      iconNames,
    );
    assert.equal(cleared.documentation, "");
    assert.deepEqual(
      parse(await fs.readFile(join(dir, "catalog/aws.yaml"), "utf8")),
      parse(before),
    );
    assert.equal(
      (await disk.readDocumentation(ref, iconNames)).documentation,
      "",
    );
  }));

test("documentation uses exact hierarchy references, part storage and icon-only metadata", () =>
  sandbox(async ({ dir, disk }) => {
    await assert.rejects(
      disk.readDocumentation("catalog/aws/lambda", iconNames),
      (error) => error.status === 404,
    );
    const part = await disk.readDocumentation("catalog/aws/preset", iconNames);
    await disk.writeDocumentation(
      { ...part, documentation: markdown },
      iconNames,
    );
    assert.equal(
      parse(await fs.readFile(join(dir, "catalog/parts/aws.yaml"), "utf8"))
        .preset.documentation,
      markdown,
    );
    await fs.unlink(join(dir, "catalog/aws.yaml"));
    const icon = await disk.readDocumentation(ref, iconNames);
    await disk.writeDocumentation(
      { ...icon, documentation: markdown },
      iconNames,
    );
    assert.deepEqual(
      parse(await fs.readFile(join(dir, "catalog/aws.yaml"), "utf8")),
      { lambda: { documentation: markdown } },
    );
    assert.equal(
      (await disk.readAll(iconNames)).entries.find(
        (entry) => entry.slug === "lambda",
      ).icon,
      "aws/lambda",
    );
  }));

test("stale and concurrent saves preserve newer text; invalid requests and fill tools cannot mutate documentation", () =>
  sandbox(async ({ dir, disk }) => {
    const state = await disk.readDocumentation(ref, iconNames);
    const settled = await Promise.allSettled(
      ["first", "second"].map((documentation) =>
        disk.writeDocumentation({ ...state, documentation }, iconNames),
      ),
    );
    assert.equal(
      settled.filter((result) => result.status === "fulfilled").length,
      1,
    );
    assert.equal(
      settled.find((result) => result.status === "rejected").reason.status,
      409,
    );
    await assert.rejects(
      disk.writeDocumentation({ ...state, documentation: "stale" }, iconNames),
      (error) => error.status === 409,
    );
    const now = await disk.readDocumentation(ref, iconNames);
    for (const input of [
      null,
      { ...now, extra: "no" },
      { ...now, documentation: 12 },
      { ...now, documentation: "😀".repeat(25_001) },
      { ...now, revision: "bad" },
      { ...now, ref: "catalog/aws/../escape" },
      { ...now, ref: "catalog/aws/lambda\\escape" },
    ])
      await assert.rejects(
        disk.writeDocumentation(input, iconNames),
        (error) => error.status === 400,
      );
    await assert.rejects(
      disk.readDocumentation("catalog/lucide/box", iconNames),
      (error) => error.status === 400,
    );
    const fill = await disk.update(
      "aws",
      [{ slug: "lambda", documentation: "overwrite" }],
      { iconNames },
    );
    assert.equal(fill.rejected.length, 1);
    assert.equal(
      (await disk.readDocumentation(ref, iconNames)).documentation,
      now.documentation,
    );
    // Ordinary metadata fill never touches authored documentation on an uncurated entry.
    const yaml = parse(
      await fs.readFile(join(dir, "catalog/aws.yaml"), "utf8"),
    );
    yaml.lambda.curated = false;
    await fs.writeFile(join(dir, "catalog/aws.yaml"), stringify(yaml));
    await disk.update("aws", [{ slug: "lambda", description: "New summary" }], {
      iconNames,
    });
    assert.equal(
      (await disk.readDocumentation(ref, iconNames)).documentation,
      now.documentation,
    );
  }));

test("anchored entry/documentation and symlink targets are refused without modifying their source", () =>
  sandbox(async ({ dir, disk }) => {
    for (const source of [
      "lambda: &shared {name: Lambda, documentation: Old}\nsibling: *shared\n",
      "lambda: {name: Lambda, documentation: &shared Old}\nsibling: {kind: service, documentation: *shared}\n",
    ]) {
      await fs.writeFile(join(dir, "catalog/aws.yaml"), source);
      const state = await disk.readDocumentation(ref, iconNames);
      await assert.rejects(
        disk.writeDocumentation({ ...state, documentation: "New" }, iconNames),
        (error) => error.status === 409,
      );
      assert.equal(
        await fs.readFile(join(dir, "catalog/aws.yaml"), "utf8"),
        source,
      );
    }
    const outside = join(dir, "outside.yaml");
    await fs.writeFile(outside, "lambda: {documentation: External}\n");
    await fs.unlink(join(dir, "catalog/aws.yaml"));
    await fs.symlink(outside, join(dir, "catalog/aws.yaml"));
    await assert.rejects(
      disk.readDocumentation(ref, iconNames),
      (error) => error.status === 400,
    );
    assert.equal(
      await fs.readFile(outside, "utf8"),
      "lambda: {documentation: External}\n",
    );
  }));

test("isolated HTTP route reads and saves, enforces revision conflicts and rejects foreign origins", () =>
  sandbox(async ({ dir }) => {
    const { atlasWorkspace } = await import(
      pathToFileURL(join(dir, "server/workspace-plugin.mjs")).href
    );
    const vite = await testViteServer({
      root: dir,
      configFile: false,
      plugins: [atlasWorkspace()],
      server: { host: "127.0.0.1", port: 0, strictPort: false },
      logLevel: "silent",
    });
    try {
      await vite.listen();
      const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
      const endpoint = `${origin}/api/catalog/documentation`;
      const response = await fetch(
        `${endpoint}?ref=${encodeURIComponent(ref)}`,
      );
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "no-store");
      const state = await response.json();
      const put = (body, headers = {}) =>
        fetch(endpoint, {
          method: "PUT",
          headers: { "Content-Type": "application/json", ...headers },
          body: JSON.stringify(body),
        });
      assert.equal(
        (
          await put(
            { ...state, documentation: markdown },
            { Origin: "https://foreign.example" },
          )
        ).status,
        403,
      );
      const saved = await put({ ...state, documentation: markdown });
      assert.equal(saved.status, 200);
      assert.equal((await saved.json()).documentation, markdown);
      assert.equal(
        (await put({ ...state, documentation: "stale" })).status,
        409,
      );
      assert.equal((await put({ ...state, documentation: 12 })).status, 400);
      assert.equal(
        (await fetch(`${endpoint}?ref=catalog/aws/../bad`)).status,
        400,
      );
      const session = await (await fetch(`${origin}/api/session`)).json();
      assert.equal(
        session.capabilities["catalog.documentation.write"].allowed,
        true,
      );
    } finally {
      await vite.close();
    }
  }));
