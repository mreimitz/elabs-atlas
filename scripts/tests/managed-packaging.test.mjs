import assert from "node:assert/strict";
import test from "node:test";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildManaged,
  checkEngineImports,
  managedBuildBoundary,
  BACKUP_ONLY_MODULES,
  DEVELOPMENT_ONLY_MODULES,
  OPS_DATA_FILES,
  OPS_DEPENDENCIES,
  OPS_SCRIPTS,
  RUNTIME_ALLOWLIST,
  RUNTIME_DEPENDENCIES,
  assertSafeRuntimeOutput,
  opsImportAllowed,
  runtimeImportGraph,
  runtimePackageClosure,
  runtimePackageFile,
  stageManagedOps,
  stageManagedRuntime,
} from "../build-managed.mjs";
// Read by namespace too, so a build without RUNTIME_BROWSER_ONLY_PACKAGES (or,
// DG-399, without RUNTIME_NESTED_PACKAGES and stageRuntimePackages) still
// loads this file and the tests below fail rather than the import.
import * as build from "../build-managed.mjs";
import { loadAssets } from "../../server/managed/assets.mjs";
import { imageBuildArgs } from "../local-image.mjs";

const root = new URL("../../", import.meta.url);
test("managed build ships the release catalog and starters and still refuses other private documents", () => {
  const boundary = managedBuildBoundary();
  const importer = fileURLToPath(new URL("src/state/diagram-store.ts", root));
  const seed = boundary.resolveId(
    "../../workspace/examples/lakehouse-aws.yaml?raw",
    importer,
  );
  assert.match(boundary.load(seed), /Untitled/);
  assert.doesNotMatch(boundary.load(seed), /Lakehouse on AWS/);
  const catalogImporter = fileURLToPath(
    new URL("src/catalog/release-catalog.ts", root),
  );
  // Release sources resolve normally (undefined = Vite's own resolution).
  for (const source of [
    "../../catalog/aws.yaml?raw",
    "../../catalog/parts/generic.yaml?raw",
    "../../catalog/.folders.yaml?raw",
    "../../workspace/starters/process/approval.yaml?raw",
  ])
    assert.equal(
      boundary.resolveId(source, catalogImporter),
      undefined,
      source,
    );
  // The catalog bundle is no longer replaced by an empty stub.
  assert.equal(
    boundary.resolveId("../catalog/catalog-bundle", importer),
    undefined,
  );
  for (const source of [
    "../../workspace/custom-secret.yaml?raw",
    // A pack's own starter files are its check's (pack/<id>/checks/managed-packaging.test.mjs).
    "../../catalog/README.md?raw",
    "../../catalog/images/logo.png",
    "../../catalog/parts/nested/x.yaml?raw",
  ])
    assert.throws(
      () => boundary.resolveId(source, catalogImporter),
      /private document/,
      source,
    );
});

test("managed module graph admits release sources only", () => {
  const boundary = managedBuildBoundary();
  for (const path of [
    "workspace/secret.yaml",
    "workspace/examples/lakehouse-aws.yaml",
    "catalog/private.md",
    "src/spec/__fixtures__/secret.yaml",
  ])
    assert.throws(
      () =>
        boundary.generateBundle.call({
          getModuleIds: () => [fileURLToPath(new URL(path, root))],
        }),
      /private\/test module/,
      path,
    );
  boundary.generateBundle.call({
    getModuleIds: () =>
      [
        "src/style/profiles/atlas-clean.yaml",
        "src/catalog/catalog-bundle.ts",
        "catalog/aws.yaml",
        "catalog/parts/generic.yaml",
        "catalog/.folders.yaml",
        "workspace/starters/erd/star.yaml",
      ].map((path) => fileURLToPath(new URL(path, root)) + "?raw"),
  });
});

test("failed managed rebuild invalidates prior provenance before viewer work", async () => {
  const output = await mkdtemp(join(tmpdir(), "atlas-managed-build-test-"));
  const marker = join(output, ".atlas-managed-build.json");
  try {
    await writeFile(marker, JSON.stringify({ version: 1, mode: "managed" }));
    await assert.rejects(
      buildManaged({
        outDir: output,
        viewerBuild: async () => {
          await assert.rejects(readFile(marker), { code: "ENOENT" });
          throw new Error("viewer-build-failed");
        },
      }),
      /viewer-build-failed/,
    );
    await assert.rejects(readFile(marker), { code: "ENOENT" });
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});

test("ordinary build output is refused before its local data can be served", async () => {
  const output = await mkdtemp(join(tmpdir(), "atlas-local-build-test-"));
  try {
    await writeFile(join(output, "index.html"), '<div id="root"></div>');
    await writeFile(
      join(output, "local.js"),
      'export const text="private-local-workspace-data";',
    );
    await assert.rejects(
      loadAssets(output),
      /Managed build marker is unavailable or invalid/,
    );
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});

const pathOf = (path) => fileURLToPath(new URL(path, root));
// Every runtime module: the managed tree without the development-only and
// backup-only modules.
const managedModules = async () =>
  (await readdir(pathOf("server/managed"), { recursive: true }))
    .filter((file) => file.endsWith(".mjs"))
    .map((file) => join("server/managed", file))
    .filter(
      (file) =>
        !DEVELOPMENT_ONLY_MODULES.includes(file) &&
        !BACKUP_ONLY_MODULES.includes(file),
    );
const allowlisted = (file) =>
  RUNTIME_ALLOWLIST.some((pattern) =>
    pattern.endsWith("/")
      ? file.startsWith(pattern)
      : new RegExp(
          "^" +
            pattern
              .split("**/")
              .map((part) => part.replace(/\./g, "\\.").replace(/\*/g, "[^/]+"))
              .join("(?:[^/]+/)*") +
            "$",
        ).test(file),
  );

test("runtime dependency allowlist matches the managed server imports and is production-only", async () => {
  // The content engine is a gitignored build output: CI runs tests before
  // any managed build, so the source graph records it as an artifact.
  // stageManagedRuntime passes no artifacts and requires the built engine.
  const engine = ".managed/content-engine.mjs";
  const graph = await runtimeImportGraph(pathOf("./"), await managedModules(), {
    artifacts: [engine],
  });
  assert.deepEqual(graph.artifacts, [engine]);
  assert.ok(allowlisted(engine));
  assert.ok(!graph.files.includes(engine));
  assert.deepEqual(graph.packages, [...RUNTIME_DEPENDENCIES].sort());
  assert.ok(graph.files.includes("schema/managed-api.v1.json"));
  assert.ok(graph.files.includes("server/catalog-core.mjs"));
  assert.ok(graph.files.includes("server/catalog-hierarchy.mjs"));
  for (const file of graph.files)
    assert.ok(allowlisted(file), `${file} is reached but not allowlisted`);
  const manifest = JSON.parse(await readFile(pathOf("package.json"), "utf8"));
  for (const name of RUNTIME_DEPENDENCIES) {
    assert.ok(manifest.dependencies[name], name);
    assert.equal(manifest.devDependencies?.[name], undefined, name);
  }
  // DG-400: the SCIM plugin moves only with the better-auth engine, at
  // exactly this version (no range).
  assert.equal(manifest.dependencies["@better-auth/scim"], "1.7.29");
});

test("development-only modules exist, are never staged and no runtime module reaches them", async () => {
  assert.deepEqual(DEVELOPMENT_ONLY_MODULES, [
    "server/managed/dev-identity.mjs",
  ]);
  for (const file of DEVELOPMENT_ONLY_MODULES) {
    await readFile(pathOf(file), "utf8");
    // Matched by the managed glob, so only the explicit exclusion keeps it out.
    assert.ok(allowlisted(file), file);
  }
  const graph = await runtimeImportGraph(pathOf("./"), await managedModules(), {
    artifacts: [".managed/content-engine.mjs"],
  });
  for (const file of DEVELOPMENT_ONLY_MODULES)
    assert.ok(!graph.files.includes(file), `${file} is reached at runtime`);
  // The development provider itself needs no package beyond the runtime set.
  const development = await runtimeImportGraph(
    pathOf("./"),
    DEVELOPMENT_ONLY_MODULES,
    { artifacts: [".managed/content-engine.mjs"] },
  );
  for (const name of development.packages)
    assert.ok(RUNTIME_DEPENDENCIES.includes(name), name);
});

test("backup-only modules exist, are never staged and no runtime module reaches them", async () => {
  assert.deepEqual(BACKUP_ONLY_MODULES, [
    "server/managed/backup-content-details.mjs",
    "server/managed/backup-export-services.mjs",
    "server/managed/backup-review-history.mjs",
    "server/managed/backup-rows.mjs",
    "server/managed/backup-store.mjs",
    "server/managed/table-rows-dump.mjs",
  ]);
  // The smoke of the runtime image refuses every file of this name, so a
  // module the runtime image does carry is called something else.
  for (const file of await managedModules())
    assert.doesNotMatch(file, /(^|\/)backup-[^/]*\.mjs$/, file);
  for (const file of BACKUP_ONLY_MODULES) {
    await readFile(pathOf(file), "utf8");
    // Matched by the managed glob, so only the explicit exclusion keeps it out.
    assert.ok(allowlisted(file), file);
  }
  const graph = await runtimeImportGraph(pathOf("./"), await managedModules(), {
    artifacts: [".managed/content-engine.mjs"],
  });
  for (const file of BACKUP_ONLY_MODULES)
    assert.ok(!graph.files.includes(file), `${file} is reached at runtime`);
  // The backup modules need no package beyond the runtime set.
  const backup = await runtimeImportGraph(pathOf("./"), BACKUP_ONLY_MODULES, {
    artifacts: [".managed/content-engine.mjs"],
  });
  for (const name of backup.packages)
    assert.ok(RUNTIME_DEPENDENCIES.includes(name), name);
});

test("runtime import graph refuses missing or escaping modules", async () => {
  const base = await mkdtemp(join(tmpdir(), "atlas-runtime-graph-"));
  try {
    await mkdir(join(base, "server"), { recursive: true });
    await writeFile(join(base, "server/a.mjs"), 'import "./missing.mjs";\n');
    await assert.rejects(
      runtimeImportGraph(base, ["server/a.mjs"]),
      /import is missing: server\/missing\.mjs/,
    );
    await writeFile(
      join(base, "server/a.mjs"),
      'export { x } from "../../outside.mjs";\n',
    );
    await assert.rejects(
      runtimeImportGraph(base, ["server/a.mjs"]),
      /leaves the runtime/,
    );
    await writeFile(
      join(base, "server/a.mjs"),
      [
        'import pg from "pg";',
        'import A from "ajv/dist/2020.js";',
        'import "node:fs";',
        'import process from "process";',
        'const load = () => import("./b.mjs");',
        "",
      ].join("\n"),
    );
    await writeFile(
      join(base, "server/b.mjs"),
      'export * from "@scope/x/y";\n',
    );
    assert.deepEqual(await runtimeImportGraph(base, ["server/a.mjs"]), {
      files: ["server/a.mjs", "server/b.mjs"],
      packages: ["@scope/x", "ajv", "pg"],
      artifacts: [],
    });
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test("managed build refuses a content engine that names a module it does not carry", async () => {
  const base = await mkdtemp(join(tmpdir(), "atlas-engine-graph-"));
  const engine = join(base, ".managed/content-engine.mjs");
  try {
    await mkdir(dirname(engine), { recursive: true });
    // React's development build quotes this line in a warning; staging reads
    // it as a literal dynamic import, so the managed build must refuse it.
    await writeFile(
      engine,
      "const hint = \"const MyComponent = lazy(() => import('./MyComponent'))\";\n",
    );
    await assert.rejects(
      checkEngineImports(base),
      /import is missing: \.managed\/MyComponent/,
    );
    await writeFile(engine, 'import "jsdom";\n');
    await assert.rejects(
      checkEngineImports(base),
      /Content engine imports undeclared packages: jsdom/,
    );
    await writeFile(engine, 'import { Buffer } from "node:buffer";\n');
    assert.deepEqual((await checkEngineImports(base)).files, [
      ".managed/content-engine.mjs",
    ]);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test("runtime package copy drops nested installs, dotfiles and test directories", () => {
  for (const path of [
    "",
    "package.json",
    "dist/index.js",
    "lib/test.js",
    "src/testing/x.js",
  ])
    assert.equal(runtimePackageFile(path), true, path);
  for (const path of [
    ".github",
    ".github/workflows/ci.yml",
    ".env",
    "lib/.secret",
    "node_modules/x/index.js",
    "test/index.js",
    "tests",
    "spec/a.js",
    "benchmark/run.js",
  ])
    assert.equal(runtimePackageFile(path), false, path);
});

async function writeTree(base, files) {
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(base, file)), { recursive: true });
    await writeFile(join(base, file), text);
  }
}
const listTree = async (base) =>
  (await readdir(base, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => relative(base, join(entry.parentPath, entry.name)))
    .sort();
const pkg = (name, extra = {}) =>
  JSON.stringify({ name, version: "1.0.0", ...extra });

test("staged runtime contains only the allowlist and the runtime package closure", async () => {
  const source = await mkdtemp(join(tmpdir(), "atlas-runtime-source-"));
  const output = await mkdtemp(join(tmpdir(), "atlas-runtime-output-"));
  // The staging reads ATLAS_PACK; this tree's pack is the made-up "acme", whatever pack the run has.
  const outerPack = process.env.ATLAS_PACK;
  process.env.ATLAS_PACK = "acme";
  try {
    await writeTree(source, {
      "package.json": JSON.stringify({
        dependencies: Object.fromEntries(
          RUNTIME_DEPENDENCIES.map((name) => [name, "1.0.0"]),
        ),
        devDependencies: { vite: "1.0.0" },
      }),
      "dist/.atlas-managed-build.json": '{"version":1,"mode":"managed"}\n',
      "dist/index.html": '<div id="root"></div>',
      // DG-357: a pack piece over a base slug, as the managed build wrote it (writeReleaseIcons);
      // the image ships the built file, never the base one in public/.
      "dist/icons/design/swoosh.svg": "<svg id='pack'/>\n",
      "public/icons/design/swoosh.svg": "<svg id='base'/>\n",
      ".managed/content-engine.mjs": 'import b from "buffer";\n',
      "schema/managed-api.v1.json": "{}",
      "schema/arch-diagram.v1.schema.json": "{}",
      "server/authoring-guidance.mjs":
        "export const AUTHORING_RULES = 'test';\n",
      "server/catalog-core.mjs": "export const c = 1;\n",
      "server/catalog-hierarchy.mjs": "export const h = 1;\n",
      "server/compose-edits.mjs": "export const e = 1;\n",
      "server/tables-and-keys-erd.mjs": "export const q = 1;\n",
      "server/session.mjs": "export const local = 1;\n",
      "server/managed/start.mjs": [
        'import "./routes/index.mjs";',
        'import c from "../../schema/managed-api.v1.json" with { type: "json" };',
        'import "../catalog-hierarchy.mjs";',
        "",
      ].join("\n"),
      "server/managed/routes/index.mjs": [
        'import pg from "pg";',
        'import "yaml";',
        'import "openid-client";',
        'import "ajv/dist/2020.js";',
        'import "ajv-formats";',
        "",
      ].join("\n"),
      "server/managed/migrations/001-foundation.sql": "select 1;\n",
      "server/managed/migrations/notes.md": "private\n",
      "server/managed/content-engine-entry.ts": "export {};\n",
      "server/managed/start.test.mjs": "private\n",
      // Development-only: present in the source tree, never staged.
      "server/managed/dev-identity.mjs":
        'import "./routes/index.mjs";\nexport const flag = "ATLAS_DEV_IDENTITY";\n',
      "server/managed/.env": "SECRET=1\n",
      "workspace/secret.yaml": "secret\n",
      // DG-109: starter YAML (and DG-140 template Markdown) is staged; thumbnails,
      // dot files, other text and every other workspace directory are not.
      "workspace/examples/lakehouse.yaml": "title: Lakehouse\n",
      "workspace/examples/lakehouse.thumb.png": "png\n",
      "workspace/examples/.hidden.yaml": "title: Hidden\n",
      "workspace/examples/notes.md": "private\n",
      "workspace/templates/landscape.yaml": "title: Landscape\n",
      // DG-140: the templates group also stages Markdown document templates.
      "workspace/templates/design.md": "# Design\n",
      "workspace/templates/.hidden.md": "private\n",
      "workspace/components/Quark/SaaS/answers.yaml": "title: Answers\n",
      "workspace/components/.gitkeep": "",
      "workspace/diagrams/mine.yaml": "title: Mine\n",
      "workspace/starters/erd/star.yaml": "title: Star\n",
      // DG-263: the Atlas project is staged from its sources: the project file
      // and about text, the releases written from the release notes, the logo,
      // and gallery pictures only; nothing else under src/ or public/.
      "src/settings/atlas-project/project.yaml": "name: Atlas\nslug: atlas\n",
      "src/settings/atlas-project/about.md": "About\n",
      "src/settings/atlas-project/gallery/board.png": "png\n",
      "src/settings/atlas-project/gallery/notes.txt": "private\n",
      "src/settings/atlas-project/gallery/.hidden.png": "private\n",
      "src/settings/atlas-project/notes.md": "private\n",
      "src/settings/release-notes.ts":
        'export const RELEASE_NOTES = [{ version: "1.0.0", date: "2026-01-02", title: "First", changes: [{ type: "new", text: "A thing" }] }];\n',
      "src/settings/release-notes-document.ts": await readFile(
        new URL("src/settings/release-notes-document.ts", root),
        "utf8",
      ),
      // DG-309: the release document's labels (shared with the About tab).
      "src/settings/release-timeline-labels.ts": await readFile(
        new URL("src/settings/release-timeline-labels.ts", root),
        "utf8",
      ),
      "src/settings/secret.ts": "export const s = 1;\n",
      // DG-348: the starter project's logo is the active pack's light logo piece.
      ...Object.fromEntries(
        ["neutral", "acme"].map((id) => [
          `pack/${id}/pack.json`,
          JSON.stringify({
            contract: 2,
            atlas: ">=0.1.0 <1.0.0",
            id,
            organization: { name: id, shortName: id },
            product: { name: "Atlas", wording: {} },
            theme: {
              schemes: { light: "light", dark: "dark" },
              storagePrefix: id,
            },
            // DG-348: the starter products are the active pack's data.
            starters:
              id === "acme"
                ? {
                    productGroups: {
                      analytics: "Analytics",
                      "data-integration": "Data Integration",
                    },
                    products: [
                      {
                        path: "analytics/quark-cloud",
                        // The pack's catalog.entryUpgrade: the one entry that
                        // stages entry.yaml (starterCatalogEntries).
                        entry: "acme/acme-cloud",
                      },
                      {
                        path: "analytics/quark-cloud/quark-answers",
                        entry: "quark/answers",
                      },
                      {
                        path: "analytics/quark-cloud/quark-analytics",
                        entry: "quark/cloud",
                        name: "Quark Analytics",
                      },
                      {
                        path: "analytics/quark-cloud/quark-automate",
                        entry: "quark/automate",
                      },
                      {
                        path: "data-integration/quark-flow-cloud",
                        entry: "quark/flow-cloud",
                      },
                    ],
                  }
                : {},
            // The starter products' entry.yaml list comes from this, not from core.
            catalog:
              id === "acme"
                ? { entryUpgrade: { vendor: "acme", entry: "acme-cloud" } }
                : {},
            decorations:
              id === "acme"
                ? {
                    catalog: "decorations/design.yaml",
                    artwork: "decorations/artwork",
                    logo: { light: "slide-logo" },
                  }
                : {},
          }),
        ]),
      ),
      "pack/acme/decorations/design.yaml": "slide-logo:\n  name: Logo\n",
      "pack/acme/decorations/artwork/slide-logo.svg": "<svg/>\n",
      "public/icons/design/other.svg": "<svg/>\n",
      // DG-259: the starter products are staged from the release catalog's entries and
      // their shipped icons; `entry.yaml` only for an entry the seed may add.
      "catalog/acme.yaml": [
        "# The vendor of the pack's catalog.entryUpgrade entry",
        "acme-cloud:",
        "  name: Quark Cloud",
        "  description: The platform.",
        "  icon: quark/logo",
        "  docs: https://help.example/cloud",
        "",
      ].join("\n"),
      "catalog/quark.yaml": [
        "# Quark",
        "answers:",
        "  name: Quark Answers",
        "  description: Answers.",
        "cloud:",
        "  name: Quark Cloud Analytics",
        "  description: Analytics.",
        "automate:",
        "  name: Quark Automate",
        "  description: Automation.",
        "flow-cloud:",
        "  name: Quark Flow Cloud",
        "  description: Integration.",
        "",
      ].join("\n"),
      "public/icons/quark/logo.svg": "<svg>logo</svg>\n",
      "public/icons/quark/answers.svg": "<svg/>\n",
      "public/icons/quark/cloud.svg": "<svg/>\n",
      "public/icons/quark/automate.svg": "<svg/>\n",
      "public/icons/quark/flow-cloud.svg": "<svg/>\n",
      ".env": "SECRET=1\n",
      "node_modules/vite/package.json": pkg("vite"),
      "node_modules/pg/package.json": pkg("pg", {
        dependencies: { "pg-types": "1" },
        peerDependencies: { "pg-native": "1" },
      }),
      "node_modules/pg/index.js": "",
      "node_modules/pg/.github/ci.yml": "",
      "node_modules/pg/test/a.js": "",
      "node_modules/pg-types/package.json": pkg("pg-types"),
      "node_modules/yaml/package.json": pkg("yaml"),
      // DG-596: the formula evaluator.
      "node_modules/@formulajs/formulajs/package.json": pkg(
        "@formulajs/formulajs",
      ),
      "node_modules/openid-client/package.json": pkg("openid-client", {
        dependencies: { jose: "1" },
      }),
      "node_modules/jose/package.json": pkg("jose"),
      "node_modules/ajv/package.json": pkg("ajv"),
      "node_modules/ajv-formats/package.json": pkg("ajv-formats", {
        peerDependencies: { ajv: "1" },
      }),
      "node_modules/nodemailer/package.json": pkg("nodemailer"),
      // DG-397: the identity engine of the Better Auth adapter.
      "node_modules/better-auth/package.json": pkg("better-auth"),
      // DG-397 B1b: its passkey plugin.
      "node_modules/@better-auth/passkey/package.json": pkg(
        "@better-auth/passkey",
      ),
      // DG-399: its single sign-on plugin.
      "node_modules/@better-auth/sso/package.json": pkg("@better-auth/sso"),
      // DG-400: its SCIM plugin.
      "node_modules/@better-auth/scim/package.json": pkg("@better-auth/scim"),
    });
    const result = await stageManagedRuntime({ outDir: output, from: source });
    assert.deepEqual(
      [...result.packages].sort(),
      [
        "@better-auth/passkey@1.0.0",
        "@better-auth/scim@1.0.0",
        "@better-auth/sso@1.0.0",
        "@formulajs/formulajs@1.0.0",
        "ajv-formats@1.0.0",
        "ajv@1.0.0",
        "better-auth@1.0.0",
        "jose@1.0.0",
        "nodemailer@1.0.0",
        "openid-client@1.0.0",
        "pg-types@1.0.0",
        "pg@1.0.0",
        "yaml@1.0.0",
      ].sort(),
    );
    assert.deepEqual(await listTree(output), [
      ".managed/content-engine.mjs",
      "dist/.atlas-managed-build.json",
      "dist/icons/design/swoosh.svg",
      "dist/index.html",
      "node_modules/@better-auth/passkey/package.json",
      "node_modules/@better-auth/scim/package.json",
      "node_modules/@better-auth/sso/package.json",
      "node_modules/@formulajs/formulajs/package.json",
      "node_modules/ajv-formats/package.json",
      "node_modules/ajv/package.json",
      "node_modules/better-auth/package.json",
      "node_modules/jose/package.json",
      "node_modules/nodemailer/package.json",
      "node_modules/openid-client/package.json",
      "node_modules/pg-types/package.json",
      "node_modules/pg/index.js",
      "node_modules/pg/package.json",
      "node_modules/yaml/package.json",
      "schema/managed-api.v1.json",
      "server/authoring-guidance.mjs",
      "server/catalog-core.mjs",
      "server/catalog-hierarchy.mjs",
      "server/compose-edits.mjs",
      "server/managed/migrations/001-foundation.sql",
      "server/managed/routes/index.mjs",
      "server/managed/start.mjs",
      "server/tables-and-keys-erd.mjs",
      "starter-content/components/Quark/SaaS/answers.yaml",
      // DG-323 A2: the shipped designs, generated from src/themes/corporate/.
      "starter-content/designs/defaults.yaml",
      "starter-content/designs/document-designs/plain.yaml",
      "starter-content/designs/document-designs/whitepaper.yaml",
      "starter-content/designs/themes/corporate.yaml",
      "starter-content/examples/lakehouse.yaml",
      "starter-content/products/analytics/group.yaml",
      "starter-content/products/analytics/quark-cloud/entry.yaml",
      "starter-content/products/analytics/quark-cloud/icon.svg",
      "starter-content/products/analytics/quark-cloud/product.yaml",
      "starter-content/products/analytics/quark-cloud/quark-analytics/icon.svg",
      "starter-content/products/analytics/quark-cloud/quark-analytics/product.yaml",
      "starter-content/products/analytics/quark-cloud/quark-answers/icon.svg",
      "starter-content/products/analytics/quark-cloud/quark-answers/product.yaml",
      "starter-content/products/analytics/quark-cloud/quark-automate/icon.svg",
      "starter-content/products/analytics/quark-cloud/quark-automate/product.yaml",
      "starter-content/products/data-integration/group.yaml",
      "starter-content/products/data-integration/quark-flow-cloud/icon.svg",
      "starter-content/products/data-integration/quark-flow-cloud/product.yaml",
      "starter-content/projects/atlas/about.md",
      "starter-content/projects/atlas/gallery/board.png",
      "starter-content/projects/atlas/logo.svg",
      "starter-content/projects/atlas/project.yaml",
      "starter-content/projects/atlas/releases.md",
      "starter-content/templates/design.md",
      "starter-content/templates/landscape.yaml",
    ]);
    assert.equal(
      await readFile(join(output, "dist/icons/design/swoosh.svg"), "utf8"),
      "<svg id='pack'/>\n",
    );
    assert.equal(
      await readFile(
        join(output, "starter-content/projects/atlas/releases.md"),
        "utf8",
      ),
      '---\nkind: release-notes\ntitle: "Atlas releases"\n---\n\n## 1.0.0 — 2026-01-02\n\nFirst\n\n- **New** A thing\n',
      "the releases document written from the release notes",
    );
    assert.equal(
      await readFile(
        join(output, "starter-content/projects/atlas/logo.svg"),
        "utf8",
      ),
      "<svg/>\n",
    );
    assert.equal(
      await readFile(
        join(
          output,
          "starter-content/products/analytics/quark-cloud/product.yaml",
        ),
        "utf8",
      ),
      "name: Quark Cloud\nslug: quark-cloud\nsummary: The platform.\ncatalog: catalog/acme/acme-cloud\nhelp: https://help.example/cloud\n",
      "the product file written from the entry",
    );
    assert.equal(
      await readFile(
        join(
          output,
          "starter-content/products/analytics/quark-cloud/entry.yaml",
        ),
        "utf8",
      ),
      "acme-cloud:\n  name: Quark Cloud\n  description: The platform.\n  icon: quark/logo\n  docs: https://help.example/cloud\n",
      "the entry's exact release text",
    );
    assert.equal(
      await readFile(
        join(output, "starter-content/products/analytics/quark-cloud/icon.svg"),
        "utf8",
      ),
      "<svg>logo</svg>\n",
      "the entry's own icon",
    );
    assert.equal(
      await readFile(
        join(output, "starter-content/examples/lakehouse.yaml"),
        "utf8",
      ),
      "title: Lakehouse\n",
      "staged byte for byte",
    );

    // A runtime module that imports a development-only module cannot be staged.
    await writeTree(source, {
      "server/managed/extra.mjs": 'import "./dev-identity.mjs";\n',
    });
    await assert.rejects(
      stageManagedRuntime({ outDir: output, from: source }),
      /import is missing: server\/managed\/dev-identity\.mjs/,
    );
    await writeTree(source, {
      "server/managed/extra.mjs":
        'const load = () => import("./dev-identity.mjs");\n',
    });
    await assert.rejects(
      stageManagedRuntime({ outDir: output, from: source }),
      /import is missing: server\/managed\/dev-identity\.mjs/,
    );

    // Backup-only modules are never staged, and a runtime module that
    // imports one (statically or by a literal dynamic import) is refused
    // with a clear message.
    await writeTree(source, {
      "server/managed/backup-export-services.mjs":
        'import "./backup-store.mjs";\nexport const everyone = true;\n',
      "server/managed/backup-store.mjs": 'import pg from "pg";\n',
    });
    await rm(join(source, "server/managed/extra.mjs"));
    await stageManagedRuntime({ outDir: output, from: source });
    for (const file of BACKUP_ONLY_MODULES)
      assert.ok(!(await listTree(output)).includes(file), file);
    for (const extra of [
      'import { x } from "./backup-export-services.mjs";\n',
      'const load = () => import("./backup-store.mjs");\n',
    ]) {
      await writeTree(source, { "server/managed/extra.mjs": extra });
      await assert.rejects(
        stageManagedRuntime({ outDir: output, from: source }),
        /imports a backup-only module: server\/managed\/extra\.mjs -> server\/managed\/backup-/,
      );
    }
    await writeTree(source, {
      "server/managed/routes/extra.mjs":
        'export * from "../backup-export-services.mjs";\n',
    });
    await rm(join(source, "server/managed/extra.mjs"));
    await assert.rejects(
      stageManagedRuntime({ outDir: output, from: source }),
      /imports a backup-only module: server\/managed\/routes\/extra\.mjs -> server\/managed\/backup-export-services\.mjs/,
    );
    await rm(join(source, "server/managed/routes/extra.mjs"));

    // Undeclared runtime imports and incomplete builds are refused.
    await writeTree(source, {
      "server/managed/extra.mjs": 'import "left-pad";\n',
    });
    await assert.rejects(
      stageManagedRuntime({ outDir: output, from: source }),
      /undeclared packages: left-pad/,
    );
    await rm(join(source, "server/managed/extra.mjs"));
    await writeTree(source, {
      "dist/.atlas-managed-build.json": '{"version":1,"mode":"local"}',
    });
    await assert.rejects(
      stageManagedRuntime({ outDir: output, from: source }),
      /complete pnpm build:managed/,
    );
    await rm(join(source, "dist/.atlas-managed-build.json"));
    await assert.rejects(
      stageManagedRuntime({ outDir: output, from: source }),
      /ENOENT/,
    );
  } finally {
    if (outerPack === undefined) delete process.env.ATLAS_PACK;
    else process.env.ATLAS_PACK = outerPack;
    await rm(source, { recursive: true, force: true });
    await rm(output, { recursive: true, force: true });
  }
});

test("runtime package closure refuses a missing required dependency", async () => {
  const base = await mkdtemp(join(tmpdir(), "atlas-runtime-closure-"));
  try {
    await writeTree(base, {
      "node_modules/pg/package.json": pkg("pg", {
        dependencies: { "pg-types": "1" },
      }),
    });
    await assert.rejects(
      runtimePackageClosure(["pg"], { from: base }),
      /not installed: pg-types/,
    );
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test("runtime package lookup never leaves the source root", async () => {
  const parent = await mkdtemp(join(tmpdir(), "atlas-runtime-parent-"));
  const outside = await mkdtemp(join(tmpdir(), "atlas-runtime-outside-"));
  const source = join(parent, "nested-checkout");
  try {
    // A parent checkout's installs must never satisfy the nested source.
    await writeTree(parent, {
      "node_modules/pg/package.json": pkg("pg"),
      "node_modules/pg-types/package.json": pkg("pg-types"),
      "nested-checkout/node_modules/pg/package.json": pkg("pg", {
        dependencies: { "pg-types": "1" },
      }),
    });
    await assert.rejects(
      runtimePackageClosure(["pg"], { from: source }),
      /not installed: pg-types/,
    );
    await assert.rejects(
      runtimePackageClosure(["pg-types"], { from: source }),
      /not installed: pg-types/,
    );
    // A package whose real location is outside the root is refused.
    await writeTree(outside, { "yaml/package.json": pkg("yaml") });
    await symlink(
      join(outside, "yaml"),
      join(source, "node_modules/yaml"),
      "dir",
    );
    await assert.rejects(
      runtimePackageClosure(["yaml"], { from: source }),
      /resolves outside the source root: yaml/,
    );
  } finally {
    await rm(parent, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

// DG-399: @better-auth/sso's SAML stack resolves two versions of
// @xmldom/xmldom and of xpath. Only the exact pairs of RUNTIME_NESTED_PACKAGES
// are staged twice, nested under their consumer where Node finds them, and
// each consumer loads from the image exactly what it loads from the install.
const xmlStack = (extra = {}) => ({
  "node_modules/samlify/package.json": pkg("samlify", {
    version: "2.15.1",
    dependencies: {
      "@authenio/xml-encryption": "^6",
      "@xmldom/xmldom": "^0.9",
      "xml-crypto": "^6",
      xpath: "^0.0.35",
    },
  }),
  "node_modules/@xmldom/xmldom/package.json": pkg("@xmldom/xmldom", {
    version: "0.9.12",
  }),
  "node_modules/@xmldom/xmldom/index.js": 'module.exports = "0.9.12";\n',
  "node_modules/xpath/package.json": pkg("xpath", { version: "0.0.35" }),
  "node_modules/xpath/index.js": 'module.exports = "0.0.35";\n',
  "node_modules/xml-crypto/package.json": pkg("xml-crypto", {
    version: "6.4.0",
    dependencies: { "@xmldom/xmldom": "^0.8", xpath: "^0.0.33" },
  }),
  "node_modules/xml-crypto/node_modules/@xmldom/xmldom/package.json": pkg(
    "@xmldom/xmldom",
    { version: "0.8.15" },
  ),
  "node_modules/xml-crypto/node_modules/@xmldom/xmldom/index.js":
    'module.exports = "0.8.15";\n',
  "node_modules/xml-crypto/node_modules/xpath/package.json": pkg("xpath", {
    version: "0.0.33",
  }),
  "node_modules/xml-crypto/node_modules/xpath/index.js":
    'module.exports = "0.0.33";\n',
  "node_modules/@authenio/xml-encryption/package.json": pkg(
    "@authenio/xml-encryption",
    { version: "6.0.2", dependencies: { "@xmldom/xmldom": "^0.8" } },
  ),
  "node_modules/@authenio/xml-encryption/node_modules/@xmldom/xmldom/package.json":
    pkg("@xmldom/xmldom", { version: "0.8.15" }),
  "node_modules/@authenio/xml-encryption/node_modules/@xmldom/xmldom/index.js":
    'module.exports = "0.8.15";\n',
  ...extra,
});

test("runtime package closure stages an allowed second version nested under its consumer", async () => {
  const base = await mkdtemp(join(tmpdir(), "atlas-runtime-nested-"));
  const output = await mkdtemp(join(tmpdir(), "atlas-runtime-nested-out-"));
  try {
    await writeTree(base, xmlStack());
    const closure = await runtimePackageClosure(["samlify"], { from: base });
    assert.deepEqual(
      closure.map(({ name, version, path }) => [name, version, path]),
      [
        [
          "@authenio/xml-encryption",
          "6.0.2",
          "node_modules/@authenio/xml-encryption",
        ],
        [
          "@xmldom/xmldom",
          "0.8.15",
          "node_modules/@authenio/xml-encryption/node_modules/@xmldom/xmldom",
        ],
        ["@xmldom/xmldom", "0.9.12", "node_modules/@xmldom/xmldom"],
        [
          "@xmldom/xmldom",
          "0.8.15",
          "node_modules/xml-crypto/node_modules/@xmldom/xmldom",
        ],
        ["samlify", "2.15.1", "node_modules/samlify"],
        ["xml-crypto", "6.4.0", "node_modules/xml-crypto"],
        ["xpath", "0.0.33", "node_modules/xml-crypto/node_modules/xpath"],
        ["xpath", "0.0.35", "node_modules/xpath"],
      ],
    );
    await build.stageRuntimePackages(closure, output);
    const from = (consumer) =>
      createRequire(join(output, "node_modules", consumer, "package.json"));
    assert.equal(from("samlify")("@xmldom/xmldom"), "0.9.12");
    assert.equal(from("samlify")("xpath"), "0.0.35");
    assert.equal(from("xml-crypto")("@xmldom/xmldom"), "0.8.15");
    assert.equal(from("xml-crypto")("xpath"), "0.0.33");
    assert.equal(from("@authenio/xml-encryption")("@xmldom/xmldom"), "0.8.15");
  } finally {
    await rm(base, { recursive: true, force: true });
    await rm(output, { recursive: true, force: true });
  }
});

test("runtime package closure still refuses a duplicate version the allow-list does not name", async () => {
  const base = await mkdtemp(join(tmpdir(), "atlas-runtime-duplicate-"));
  try {
    // Any other package with two versions fails the build.
    await writeTree(base, {
      "node_modules/a/package.json": pkg("a", { dependencies: { c: "1" } }),
      "node_modules/b/package.json": pkg("b", { dependencies: { c: "2" } }),
      "node_modules/c/package.json": pkg("c"),
      "node_modules/b/node_modules/c/package.json": pkg("c", {
        version: "2.0.0",
      }),
    });
    await assert.rejects(
      runtimePackageClosure(["a", "b"], { from: base }),
      /conflicting versions of c: 1\.0\.0 and 2\.0\.0/,
    );
    // A listed pair at another version, or under another consumer version, fails too.
    await rm(join(base, "node_modules"), { recursive: true });
    await writeTree(
      base,
      xmlStack({
        "node_modules/xml-crypto/node_modules/@xmldom/xmldom/package.json": pkg(
          "@xmldom/xmldom",
          { version: "0.8.14" },
        ),
      }),
    );
    await assert.rejects(
      runtimePackageClosure(["samlify"], { from: base }),
      /conflicting versions of @xmldom\/xmldom: 0\.9\.12 and 0\.8\.14/,
    );
    await rm(join(base, "node_modules"), { recursive: true });
    await writeTree(
      base,
      xmlStack({
        "node_modules/xml-crypto/package.json": pkg("xml-crypto", {
          version: "6.4.1",
          dependencies: { "@xmldom/xmldom": "^0.8", xpath: "^0.0.33" },
        }),
      }),
    );
    await assert.rejects(
      runtimePackageClosure(["samlify"], { from: base }),
      /conflicting versions of @xmldom\/xmldom: 0\.9\.12 and 0\.8\.15/,
    );
    // An allowed pair is only allowed under its consumer, never at the top.
    await rm(join(base, "node_modules"), { recursive: true });
    await writeTree(base, xmlStack());
    await assert.rejects(
      runtimePackageClosure(["samlify"], { from: base, nested: [] }),
      /conflicting versions of @xmldom\/xmldom/,
    );
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test("runtime package closure refuses a nested layout in which a package would load another version", async () => {
  const base = await mkdtemp(join(tmpdir(), "atlas-runtime-shadow-"));
  try {
    // pnpm layout: xml-crypto's helper lives in its own store directory and
    // resolves xpath 0.0.35 there. Staged nested under xml-crypto, Node would
    // find xml-crypto's nested xpath 0.0.33 first, so the image would differ.
    await writeTree(
      base,
      xmlStack({
        "node_modules/xml-crypto/package.json": pkg("xml-crypto", {
          version: "6.4.0",
          dependencies: {
            "@xmldom/xmldom": "^0.8",
            xpath: "^0.0.33",
            helper: "2",
          },
        }),
        "store/helper/node_modules/helper/package.json": pkg("helper", {
          version: "2.0.0",
          dependencies: { xpath: "^0.0.35" },
        }),
      }),
    );
    await symlink(
      join(base, "store/helper/node_modules/helper"),
      join(base, "node_modules/xml-crypto/node_modules/helper"),
      "dir",
    );
    await symlink(
      join(base, "node_modules/xpath"),
      join(base, "store/helper/node_modules/xpath"),
      "dir",
    );
    const nested = [
      ...build.RUNTIME_NESTED_PACKAGES,
      { consumer: "xml-crypto@6.4.0", package: "helper@2.0.0" },
    ];
    await assert.rejects(
      runtimePackageClosure(["samlify"], { from: base, nested }),
      /would load another version of xpath for helper@2\.0\.0/,
    );
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test("runtime staging refuses outputs that could delete the source, root or home", async () => {
  const source = await mkdtemp(join(tmpdir(), "atlas-runtime-guard-"));
  const sibling = await mkdtemp(join(tmpdir(), "atlas-runtime-sibling-"));
  try {
    await writeTree(source, { "keep.txt": "keep\n", "out/keep.txt": "x\n" });
    for (const [output, message] of [
      ["/", /filesystem root/],
      [homedir(), /home directory/],
      [dirname(homedir()), /home directory/],
      [source, /outside the source root/],
      [join(source, "out"), /outside the source root/],
      [join(source, "new/deeper"), /outside the source root/],
      [dirname(source), /outside the source root/],
    ])
      await assert.rejects(
        assertSafeRuntimeOutput(output, source),
        message,
        output,
      );
    await assertSafeRuntimeOutput(join(sibling, "runtime"), source);
    // Staging checks before deleting anything.
    await assert.rejects(
      stageManagedRuntime({ outDir: join(source, "out"), from: source }),
      /outside the source root/,
    );
    assert.equal(await readFile(join(source, "out/keep.txt"), "utf8"), "x\n");
    assert.equal(await readFile(join(source, "keep.txt"), "utf8"), "keep\n");
  } finally {
    await rm(source, { recursive: true, force: true });
    await rm(sibling, { recursive: true, force: true });
  }
});

// --- atlas-ops (the Dockerfile's ops target) ---------------------------------

test("ops CLIs: the import closure stays in the ops allowlist and needs exactly the runtime packages", async () => {
  const engine = ".managed/content-engine.mjs";
  const graph = await runtimeImportGraph(pathOf("./"), OPS_SCRIPTS, {
    artifacts: [engine],
  });
  // The import CLI reaches the private content engine of the managed build.
  assert.deepEqual(graph.artifacts, [engine]);
  assert.ok(opsImportAllowed(engine));
  for (const file of graph.files)
    assert.ok(opsImportAllowed(file), `${file} is reached but not allowed`);
  assert.deepEqual(graph.packages, [...OPS_DEPENDENCIES].sort());
  for (const file of OPS_SCRIPTS) assert.ok(graph.files.includes(file), file);
  // The backup export ships here and only here; the development identity never.
  for (const file of BACKUP_ONLY_MODULES)
    assert.ok(graph.files.includes(file), file);
  for (const file of DEVELOPMENT_ONLY_MODULES) {
    assert.ok(!graph.files.includes(file), file);
    assert.equal(opsImportAllowed(file), false, file);
  }
  for (const file of [
    "scripts/build-managed.mjs",
    "scripts/dev-managed.mjs",
    "scripts/tests/helpers/runtime-grants.mjs",
    "server/session.mjs",
    "src/spec/index.ts",
    "workspace/examples/x.yaml",
  ])
    assert.equal(opsImportAllowed(file), false, file);
  // Every job command is an ops CLI.
  const jobs = await readFile(pathOf("infra/azure/modules/jobs.bicep"), "utf8");
  const commands = [...jobs.matchAll(/'(scripts\/[a-z-]+\.mjs)'/g)].map(
    (m) => m[1],
  );
  assert.ok(commands.length >= 4);
  for (const command of commands) assert.ok(OPS_SCRIPTS.includes(command));
});

test("ops CLIs: the chart formula conversion (DG-596 M4) ships with the job and the formula language it runs", async () => {
  const cli = "scripts/convert-chart-formulas.mjs";
  assert.ok(OPS_SCRIPTS.includes(cli));
  const graph = await runtimeImportGraph(pathOf("./"), OPS_SCRIPTS, {
    artifacts: [".managed/content-engine.mjs"],
  });
  for (const file of [
    cli,
    "server/managed/chart-formula-conversion.mjs",
    // The revision hooks the job registers for its own process.
    "server/managed/lock-services.mjs",
    "server/managed/search-text.mjs",
    "server/managed/revision-digest.mjs",
    "server/managed/block-pins.mjs",
    // Both languages: the proof reads the old one and the new one.
    "src/spec/chart-formula-dg559.mjs",
    "src/spec/chart-formula.mjs",
    "src/spec/formula/index.mjs",
    "src/spec/formula/engine-adapter.mjs",
  ])
    assert.ok(graph.files.includes(file), `${file} is not staged`);
  // The formula library the engine adapter imports is an ops package.
  assert.ok(OPS_DEPENDENCIES.includes("@formulajs/formulajs"));
  const dockerfile = await readFile(pathOf("Dockerfile"), "utf8");
  assert.equal(
    dockerfile.match(
      /^COPY scripts\/convert-chart-formulas\.mjs \.\/scripts\/$/gm,
    )?.length,
    2,
    "copied into the ops build and the builder",
  );
  const ignore = await readFile(pathOf(".dockerignore"), "utf8");
  assert.match(ignore, /^!scripts\/convert-chart-formulas\.mjs$/m);
});

test("Dockerfile and .dockerignore: the ops target copies exactly the ops CLIs; runtime stays last", async () => {
  const dockerfile = await readFile(pathOf("Dockerfile"), "utf8");
  const stages = [...dockerfile.matchAll(/^FROM (\S+) AS ([a-z-]+)$/gm)].map(
    (m) => [m[1].split("@")[0], m[2]],
  );
  // DG-390: the pack-independent `source` stage feeds the in-tree build and the builder.
  // DG-529: `test-kit-data` stages the pack test kit's data the builder copies.
  assert.deepEqual(stages, [
    ["node:22-bookworm-slim", "source"],
    ["source", "build"],
    ["build", "ops-build"],
    ["source", "test-kit-data"],
    ["source", "builder"],
    ["node:22-bookworm-slim", "ops"],
    ["node:22-bookworm-slim", "runtime"],
  ]);
  const digests = new Set(
    [
      ...dockerfile.matchAll(
        /^FROM node:22-bookworm-slim@(sha256:[a-f0-9]{64}) /gm,
      ),
    ].map((m) => m[1]),
  );
  assert.equal(digests.size, 1, "one pinned base image");
  const section = (name) => {
    const from = dockerfile.indexOf(` AS ${name}\n`);
    const next = dockerfile.indexOf("\nFROM ", from);
    return dockerfile.slice(from, next === -1 ? undefined : next);
  };
  const copied = [
    ...section("ops-build").matchAll(/^COPY (.+) \.\/scripts\/$/gm),
  ]
    .flatMap((m) => m[1].split(" "))
    .sort();
  assert.deepEqual(copied, [...OPS_SCRIPTS].sort());
  assert.match(
    section("ops-build"),
    /^COPY infra\/azure\/sql\/ \.\/infra\/azure\/sql\/$/m,
  );
  assert.match(section("ops-build"), /--stage-ops \/ops$/m);
  const ops = section("ops");
  assert.match(
    ops,
    /apt-get install --yes --no-install-recommends git openssh-client/,
  );
  assert.match(ops, /rm -rf \/var\/lib\/apt\/lists\/\*/);
  assert.match(ops, /^COPY --from=ops-build \/ops\/ \.\/$/m);
  assert.match(ops, /^USER node$/m);
  // The runtime stage copies only the staged runtime tree; DG-389 adds the A4 build arguments, labels and version environment.
  const runtime = section("runtime");
  assert.deepEqual(
    [...runtime.matchAll(/^(COPY|RUN|USER|CMD|ENV|WORKDIR|EXPOSE) .*$/gm)].map(
      (m) => m[0],
    ),
    [
      "WORKDIR /app",
      "ENV NODE_ENV=production ATLAS_HOST=0.0.0.0 PORT=8080 ATLAS_DIST_DIR=/app/dist",
      "COPY --from=build /runtime/ ./",
      "ENV ATLAS_VERSION=${ATLAS_VERSION} ATLAS_BUILD=${ATLAS_BUILD} ATLAS_COMMIT=${ATLAS_COMMIT}",
      "USER node",
      "EXPOSE 8080",
      'CMD ["node", "server/managed/start.mjs"]',
    ],
  );
  // DG-390: the in-tree build adds only the packs to the shared sources, then builds and stages.
  assert.deepEqual(
    [
      ...section("build").matchAll(
        /^(COPY|RUN|USER|CMD|ENV|WORKDIR|ARG) .*$/gm,
      ),
    ].map((m) => m[0]),
    [
      "COPY pack/ ./pack/",
      "ARG ATLAS_PACK=",
      "RUN pnpm build:managed",
      "RUN node scripts/build-managed.mjs --stage-runtime /runtime",
    ],
  );
  // DG-103: the build's source stage receives exactly the release sources; the runtime stage is unchanged.
  const build = section("source");
  assert.doesNotMatch(
    build,
    /^COPY pack\//m,
    "the shared sources carry no pack",
  );
  assert.match(
    build,
    /^COPY scripts\/managed-release-sources\.mjs \.\/scripts\/$/m,
  );
  assert.doesNotMatch(build, /managed-catalog\.mjs/);
  assert.match(
    build,
    /^COPY catalog\/\*\.yaml catalog\/\.folders\.yaml \.\/catalog\/$/m,
  );
  assert.match(build, /^COPY catalog\/parts\/ \.\/catalog\/parts\/$/m);
  assert.match(
    build,
    /^COPY workspace\/starters\/ \.\/workspace\/starters\/$/m,
  );
  // DG-109: the starter Examples and Templates reach the build stage, which stages
  // only their YAML (starter-content/); no other workspace directory is copied.
  // DG-348: the base has no Components (a pack adds them through COPY pack/).
  for (const group of ["examples", "templates"])
    assert.match(
      build,
      new RegExp(`^COPY workspace/${group}/ \\./workspace/${group}/$`, "m"),
    );
  assert.deepEqual(
    [...build.matchAll(/^COPY (workspace\/[^ ]*)/gm)].map((m) => m[1]).sort(),
    ["workspace/examples/", "workspace/starters/", "workspace/templates/"],
  );
  const ignore = await readFile(pathOf(".dockerignore"), "utf8");
  const allowedScripts = [
    ...ignore.matchAll(/^!(scripts\/[a-z-]+\.mjs)$/gm),
  ].map((m) => m[1]);
  for (const file of OPS_SCRIPTS)
    assert.ok(allowedScripts.includes(file), file);
  for (const line of [
    "!scripts/managed-release-sources.mjs",
    "!catalog/",
    "!catalog/*.yaml",
    "!catalog/.folders.yaml",
    "!catalog/parts/",
    "!catalog/parts/*.yaml",
  ])
    assert.ok(ignore.split("\n").includes(line), line);
  assert.doesNotMatch(ignore, /managed-catalog/);
  // Workspace exceptions name YAML files only: an exception for a directory (such as
  // !workspace/) re-includes every file below it, thumbnails and private files too.
  assert.deepEqual(
    ignore.split("\n").filter((line) => line.startsWith("!workspace")),
    [
      "!workspace/starters/*/*.yaml",
      "!workspace/examples/**/*.yaml",
      "!workspace/templates/**/*.yaml",
      "!workspace/templates/**/*.md",
      "!workspace/components/**/*.yaml",
    ],
  );
  assert.match(ignore, /^!infra\/azure\/sql\/\*\.sql$/m);
  assert.match(ignore, /^\*\*$/m, "deny by default");
  const manifest = JSON.parse(await readFile(pathOf("package.json"), "utf8"));
  // The tags are the active pack's local settings (`imagePrefix`; scripts/local-image.mjs).
  assert.equal(
    manifest.scripts["image:ops"],
    "node scripts/local-image.mjs ops",
  );
  assert.equal(
    manifest.scripts["image:managed"],
    "node scripts/local-image.mjs managed",
  );
  const tags = {
    managed: "x-internal-v1-test",
    ops: "x-ops-test",
    render: "x-render-test",
  };
  assert.deepEqual(imageBuildArgs("ops", tags), [
    "build",
    "--target",
    "ops",
    "--tag",
    "x-ops-test",
    ".",
  ]);
  assert.deepEqual(imageBuildArgs("managed", tags), [
    "build",
    "--tag",
    "x-internal-v1-test",
    ".",
  ]);
});

test("staged ops tree holds only the CLIs, their imports, the data files and the package closure", async () => {
  const source = await mkdtemp(join(tmpdir(), "atlas-ops-source-"));
  const output = await mkdtemp(join(tmpdir(), "atlas-ops-output-"));
  try {
    const scripts = Object.fromEntries(
      OPS_SCRIPTS.map((file) => [file, "export const cli = 1;\n"]),
    );
    await writeTree(source, {
      "package.json": JSON.stringify({
        dependencies: Object.fromEntries(
          OPS_DEPENDENCIES.map((name) => [name, "1.0.0"]),
        ),
        devDependencies: { vite: "1.0.0" },
      }),
      "dist/.atlas-managed-build.json": '{"version":1,"mode":"managed"}\n',
      "dist/index.html": '<div id="root"></div>',
      ".managed/content-engine.mjs": 'import "yaml";\n',
      "schema/managed-api.v1.json": "{}",
      ...scripts,
      "scripts/migrate-managed.mjs":
        'import pg from "pg";\nimport "../server/managed/store-errors.mjs";\n',
      "scripts/backup-managed.mjs":
        'import "../server/managed/backup-store.mjs";\nimport "./managed-output.mjs";\n',
      "scripts/import-managed.mjs":
        'import "../server/managed/import-services.mjs";\n',
      "scripts/build-managed.mjs": "export const build = 1;\n",
      "scripts/tests/x.test.mjs": "private\n",
      "server/managed/store-errors.mjs": "export const e = 1;\n",
      "server/managed/backup-store.mjs": 'import pg from "pg";\n',
      "server/managed/import-services.mjs":
        'const engine = () => import("../../.managed/content-engine.mjs");\nimport "openid-client";\nimport "ajv/dist/2020.js";\nimport "ajv-formats";\n',
      "server/managed/routes/index.mjs": "export const notReached = 1;\n",
      "server/managed/dev-identity.mjs": "export const dev = 1;\n",
      "server/managed/migrations/001-foundation.sql": "select 1;\n",
      "server/managed/migrations/002-next.sql": "select 2;\n",
      "infra/azure/sql/10-database-and-schema.sql": "select 10;\n",
      "infra/azure/sql/20-runtime-grants.sql": "select 20;\n",
      "infra/azure/main.bicep": "private\n",
      "workspace/secret.yaml": "secret\n",
      ".env": "SECRET=1\n",
      "node_modules/vite/package.json": pkg("vite"),
      "node_modules/pg/package.json": pkg("pg", {
        dependencies: { "pg-types": "1" },
      }),
      "node_modules/pg/index.js": "",
      "node_modules/pg-types/package.json": pkg("pg-types"),
      "node_modules/yaml/package.json": pkg("yaml"),
      // DG-596: the formula evaluator.
      "node_modules/@formulajs/formulajs/package.json": pkg(
        "@formulajs/formulajs",
      ),
      "node_modules/openid-client/package.json": pkg("openid-client"),
      "node_modules/ajv/package.json": pkg("ajv"),
      "node_modules/ajv-formats/package.json": pkg("ajv-formats"),
      "node_modules/nodemailer/package.json": pkg("nodemailer"),
    });
    const result = await stageManagedOps({ outDir: output, from: source });
    assert.deepEqual(result.data, [
      "infra/azure/sql/10-database-and-schema.sql",
      "infra/azure/sql/20-runtime-grants.sql",
      "server/managed/migrations/001-foundation.sql",
      "server/managed/migrations/002-next.sql",
    ]);
    assert.deepEqual(
      await listTree(output),
      [
        ".managed/content-engine.mjs",
        "infra/azure/sql/10-database-and-schema.sql",
        "infra/azure/sql/20-runtime-grants.sql",
        "node_modules/@formulajs/formulajs/package.json",
        "node_modules/ajv-formats/package.json",
        "node_modules/ajv/package.json",
        "node_modules/nodemailer/package.json",
        "node_modules/openid-client/package.json",
        "node_modules/pg-types/package.json",
        "node_modules/pg/index.js",
        "node_modules/pg/package.json",
        "node_modules/yaml/package.json",
        ...[
          ...OPS_SCRIPTS,
          "server/managed/backup-store.mjs",
          "server/managed/import-services.mjs",
          "server/managed/migrations/001-foundation.sql",
          "server/managed/migrations/002-next.sql",
          "server/managed/store-errors.mjs",
        ].sort(),
      ].sort(),
    );

    const refuses = async (files, message, remove = []) => {
      await writeTree(source, files);
      for (const file of remove) await rm(join(source, file));
      await assert.rejects(
        stageManagedOps({ outDir: output, from: source }),
        message,
      );
    };
    const restore = (file) => writeTree(source, { [file]: scripts[file] });
    // A CLI that imports something outside the ops allowlist, the
    // development identity, a missing module or an undeclared package fails.
    for (const [text, message] of [
      [
        'import "./build-managed.mjs";\n',
        /outside the ops allowlist: scripts\/build-managed\.mjs/,
      ],
      [
        'import "./tests/x.test.mjs";\n',
        /outside the ops allowlist: scripts\/tests\/x\.test\.mjs/,
      ],
      [
        'import "../server/managed/dev-identity.mjs";\n',
        /outside the ops allowlist: server\/managed\/dev-identity\.mjs/,
      ],
      [
        'import "../server/managed/missing.mjs";\n',
        /import is missing: server\/managed\/missing\.mjs/,
      ],
      ['import "left-pad";\n', /undeclared packages: left-pad/],
    ]) {
      await refuses({ "scripts/export-managed.mjs": text }, message);
      await restore("scripts/export-managed.mjs");
    }
    // A stray file in a data directory fails instead of shipping.
    await refuses(
      { "infra/azure/sql/notes.md": "x\n" },
      /must hold only its numbered files/,
    );
    await rm(join(source, "infra/azure/sql/notes.md"));
    await stageManagedOps({ outDir: output, from: source });
    // An incomplete managed build is refused.
    await refuses(
      { "dist/.atlas-managed-build.json": '{"version":1,"mode":"local"}' },
      /complete pnpm build:managed/,
    );
    // The staging output is guarded like the runtime's.
    await assert.rejects(
      stageManagedOps({ outDir: join(source, "ops"), from: source }),
      /outside the source root/,
    );
    assert.deepEqual(
      OPS_DATA_FILES.map((d) => d.directory),
      ["server/managed/migrations", "infra/azure/sql"],
    );
  } finally {
    await rm(source, { recursive: true, force: true });
    await rm(output, { recursive: true, force: true });
  }
});

// DG-397 fix round 1: the runtime closure is what the server loads. A peer
// its package marks optional is never followed, so better-auth's installed
// client and framework peers (react, react-dom, vue and its compilers,
// typescript, postcss, @babel/parser) stay out of the image. Pinned: a new
// package in the image is a reviewed change to this list. DG-397 B1b: the
// passkey plugin adds 23 (@simplewebauthn/server and its ASN.1 and X.509
// stack); a pnpm override gives tsyringe the one tslib 2 the stack shares.
// DG-397 B2: @simplewebauthn/browser, which only the plugin's browser entry
// loads, is not in the image (RUNTIME_BROWSER_ONLY_PACKAGES). DG-399: the
// single sign-on plugin adds 20 packages (itself, samlify's SAML and XML
// stack, fast-xml-parser, tldts) and 3 nested copies: @xmldom/xmldom appears
// three times and xpath twice, the second versions nested under their
// consumers (RUNTIME_NESTED_PACKAGES, pinned in the test below).
test("the runtime package closure is exactly the pinned list, without optional peers", async () => {
  const closure = await runtimePackageClosure(RUNTIME_DEPENDENCIES);
  assert.deepEqual(
    closure.map((entry) => entry.name),
    [
      "@authenio/xml-encryption",
      "@better-auth/core",
      "@better-auth/drizzle-adapter",
      "@better-auth/kysely-adapter",
      "@better-auth/memory-adapter",
      "@better-auth/mongo-adapter",
      "@better-auth/passkey",
      "@better-auth/prisma-adapter",
      "@better-auth/scim",
      "@better-auth/sso",
      "@better-auth/telemetry",
      "@better-auth/utils",
      "@better-fetch/fetch",
      "@formulajs/formulajs",
      "@hexagon/base64",
      "@levischuck/tiny-cbor",
      "@noble/ciphers",
      "@noble/hashes",
      "@nodable/entities",
      "@peculiar/asn1-android",
      "@peculiar/asn1-cms",
      "@peculiar/asn1-csr",
      "@peculiar/asn1-ecc",
      "@peculiar/asn1-pfx",
      "@peculiar/asn1-pkcs8",
      "@peculiar/asn1-pkcs9",
      "@peculiar/asn1-rsa",
      "@peculiar/asn1-schema",
      "@peculiar/asn1-x509",
      "@peculiar/asn1-x509-attr",
      "@peculiar/utils",
      "@peculiar/x509",
      "@simplewebauthn/server",
      "@standard-schema/spec",
      "@xmldom/is-dom-node",
      "@xmldom/xmldom",
      "@xmldom/xmldom",
      "@xmldom/xmldom",
      "ajv",
      "ajv-formats",
      "anynum",
      "asn1js",
      "bessel",
      "better-auth",
      "better-call",
      "defu",
      "escape-html",
      "fast-deep-equal",
      "fast-uri",
      "fast-xml-builder",
      "fast-xml-parser",
      "is-unsafe",
      "jose",
      "json-schema-traverse",
      "jstat",
      "kysely",
      "nanostores",
      "nodemailer",
      "oauth4webapi",
      "openid-client",
      "path-expression-matcher",
      "pg",
      "pg-cloudflare",
      "pg-connection-string",
      "pg-int8",
      "pg-pool",
      "pg-protocol",
      "pg-types",
      "pgpass",
      "postgres-array",
      "postgres-bytea",
      "postgres-date",
      "postgres-interval",
      "pvtsutils",
      "pvutils",
      "reflect-metadata",
      "require-from-string",
      "rou3",
      "samlify",
      "set-cookie-parser",
      "split2",
      "strnum",
      "tldts",
      "tldts-core",
      "tslib",
      "tsyringe",
      "xml",
      "xml-crypto",
      "xml-escape",
      "xml-naming",
      "xpath",
      "xpath",
      "xtend",
      "yaml",
      "zod",
    ],
  );
});

// DG-399: the real install. @better-auth/sso and samlify load @xmldom/xmldom
// 0.9.12 and xpath 0.0.35 from the top level; xml-crypto 6.4.0 and
// @authenio/xml-encryption 6.0.2 each get their own nested @xmldom/xmldom
// 0.8.15, and xml-crypto its xpath 0.0.33, exactly the installed versions.
test("the single sign-on plugin's closure stages both @xmldom/xmldom and xpath versions where their consumers resolve them", async () => {
  assert.deepEqual(build.RUNTIME_NESTED_PACKAGES, [
    {
      consumer: "@authenio/xml-encryption@6.0.2",
      package: "@xmldom/xmldom@0.8.15",
    },
    { consumer: "xml-crypto@6.4.0", package: "@xmldom/xmldom@0.8.15" },
    { consumer: "xml-crypto@6.4.0", package: "xpath@0.0.33" },
  ]);
  const closure = await runtimePackageClosure(["@better-auth/sso"]);
  const placed = closure
    .filter((entry) => ["@xmldom/xmldom", "xpath"].includes(entry.name))
    .map(({ name, version, path }) => [name, version, path]);
  assert.deepEqual(placed, [
    [
      "@xmldom/xmldom",
      "0.8.15",
      "node_modules/@authenio/xml-encryption/node_modules/@xmldom/xmldom",
    ],
    ["@xmldom/xmldom", "0.9.12", "node_modules/@xmldom/xmldom"],
    [
      "@xmldom/xmldom",
      "0.8.15",
      "node_modules/xml-crypto/node_modules/@xmldom/xmldom",
    ],
    ["xpath", "0.0.33", "node_modules/xml-crypto/node_modules/xpath"],
    ["xpath", "0.0.35", "node_modules/xpath"],
  ]);
  // Each staged copy is the installed package its consumer resolves.
  const consumer = (name) => closure.find((entry) => entry.name === name);
  const resolves = (name, dependency) =>
    realpathSync(
      dirname(
        createRequire(join(consumer(name).directory, "package.json")).resolve(
          `${dependency}/package.json`,
        ),
      ),
    );
  const at = (path) => closure.find((entry) => entry.path === path).directory;
  assert.equal(
    resolves("@better-auth/sso", "@xmldom/xmldom"),
    at("node_modules/@xmldom/xmldom"),
  );
  assert.equal(
    resolves("samlify", "@xmldom/xmldom"),
    at("node_modules/@xmldom/xmldom"),
  );
  assert.equal(resolves("samlify", "xpath"), at("node_modules/xpath"));
  assert.equal(
    resolves("xml-crypto", "@xmldom/xmldom"),
    at("node_modules/xml-crypto/node_modules/@xmldom/xmldom"),
  );
  assert.equal(
    resolves("xml-crypto", "xpath"),
    at("node_modules/xml-crypto/node_modules/xpath"),
  );
  assert.equal(
    resolves("@authenio/xml-encryption", "@xmldom/xmldom"),
    at("node_modules/@authenio/xml-encryption/node_modules/@xmldom/xmldom"),
  );
  // The operations image never carries the identity engine or its plugins.
  assert.ok(!OPS_DEPENDENCIES.includes("@better-auth/sso"));
  assert.ok(!OPS_DEPENDENCIES.includes("@better-auth/scim"));
});

// DG-397 B2: the passkey plugin declares @simplewebauthn/browser as a
// dependency, but only its browser entry (dist/client.mjs) imports it. The
// image leaves it out; the install keeps it for the frontend bundle.
test("@simplewebauthn/browser stays out of the runtime image but stays installed for the browser", async () => {
  assert.deepEqual(build.RUNTIME_BROWSER_ONLY_PACKAGES, [
    "@simplewebauthn/browser",
  ]);
  const closure = await runtimePackageClosure(["@better-auth/passkey"]);
  const names = closure.map((entry) => entry.name);
  assert.ok(names.includes("@better-auth/passkey"));
  assert.ok(names.includes("@simplewebauthn/server"));
  assert.ok(!names.includes("@simplewebauthn/browser"));
  const passkey = closure.find(
    (entry) => entry.name === "@better-auth/passkey",
  );
  const manifest = JSON.parse(
    await readFile(join(passkey.directory, "package.json"), "utf8"),
  );
  assert.ok(manifest.dependencies["@simplewebauthn/browser"]);
  const browserEntry = await readFile(
    join(passkey.directory, "dist", "client.mjs"),
    "utf8",
  );
  assert.match(browserEntry, /@simplewebauthn\/browser/);
  for (const file of await readdir(join(passkey.directory, "dist")))
    if (file !== "client.mjs" && file.endsWith(".mjs"))
      assert.doesNotMatch(
        await readFile(join(passkey.directory, "dist", file), "utf8"),
        /@simplewebauthn\/browser/,
        `${file} is a server entry and must not load the browser package`,
      );
  const installed = JSON.parse(
    await readFile(
      join(
        passkey.directory,
        "..",
        "..",
        "@simplewebauthn",
        "browser",
        "package.json",
      ),
      "utf8",
    ),
  );
  assert.equal(installed.name, "@simplewebauthn/browser");
});
