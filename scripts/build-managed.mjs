import { build, runnerImport } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import {
  dirname,
  isAbsolute,
  join,
  relative as relativePath,
  resolve,
  sep,
} from "node:path";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import {
  chmod,
  cp,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { buildViewer, liveFile } from "./build-viewer.mjs";
import { buildManagedEngine } from "./build-managed-engine.mjs";
import { stageMapBoundaries } from "../src/geography/stage-map-boundaries.mjs";
import { fontNotices } from "../server/font-notices.mjs";
import {
  CORPORATE_THEME,
  CORPORATE_THEME_NAME,
} from "../src/themes/corporate/corporate-theme.mjs";
import {
  DEFAULT_DOCUMENT_DESIGN,
  SHIPPED_DOCUMENT_DESIGNS,
} from "../src/themes/corporate/document-designs.mjs";
import {
  packStarterFolders,
  releaseSourcePath as releaseSource,
} from "./managed-release-sources.mjs";
import {
  BASE_THEME_DATA_MODULE,
  atlasPack,
  baseThemeDataSource,
  shippedIconFile,
  writePackIcons,
  packDrawingPalette,
  repaintPrimitiveFiles,
} from "../server/organization-pack-plugin.mjs";
import { loadOrganizationPack } from "../server/organization-pack.mjs";
import { layeredCatalogTexts } from "../server/pack-catalog-files.mjs";
import {
  packDesignArtwork,
  packDesignLogo,
} from "../server/organization-pack-decorations.mjs";
import {
  STARTER_CONTENT_GROUPS,
  layeredStarterContent,
} from "../server/organization-pack-starters.mjs";
import { catalogEntryText } from "../server/managed/catalog-entry-text.mjs";

// DG-348: the active pack's starters folder admits only its New diagram starters.
let starterFolders = null;
export function releaseSourcePath(relative) {
  starterFolders ??= packStarterFolders(loadOrganizationPack({ root }), root);
  return releaseSource(relative, { starterFolders });
}
import { builtinModules } from "node:module";

const root = fileURLToPath(new URL("../", import.meta.url));
const seed = "diagram: '1'\ntitle: Untitled\nnodes: []\nflows: []\n";
const virtual = "\0atlas-managed:";
// Organization packs are private like the catalog: only the release paths of
// managed-release-sources.mjs (never a pack's working folder) reach a bundle.
const privatePath = /^(workspace|catalog|pack)\//;

/** No filesystem document is an implicit public frontend asset in managed mode. */
export function managedBuildBoundary() {
  return {
    name: "atlas-managed-build-boundary",
    enforce: "pre",
    resolveId(source, importer) {
      if (!importer || !source.startsWith(".")) return;
      const absolute = resolve(dirname(importer), source.split("?")[0]);
      const relative = absolute.slice(root.length);
      if (relative === "src/dev/spec-check-view")
        return virtual + "SpecCheckView";
      if (relative === "src/dev/lens-check-view")
        return virtual + "LensCheckView";
      if (relative === "workspace/examples/lakehouse-aws.yaml")
        return virtual + "seed";
      if (privatePath.test(relative) && !releaseSourcePath(relative))
        throw new Error(
          `Managed build refuses private document import: ${source}`,
        );
    },
    load(id) {
      if (id === virtual + "seed")
        return `export default ${JSON.stringify(seed)}`;
      if (id === virtual + "SpecCheckView")
        return "export function SpecCheckView(){return null}";
      if (id === virtual + "LensCheckView")
        return "export function LensCheckView(){return null}";
    },
    generateBundle() {
      for (const id of this.getModuleIds()) {
        if (id.startsWith(virtual)) continue;
        const relative = id.startsWith(root) ? id.slice(root.length) : "";
        const path = relative.split("?")[0];
        if (
          (privatePath.test(path) && !releaseSourcePath(path)) ||
          path.includes("/__fixtures__/")
        )
          throw new Error(
            `Managed bundle includes private/test module: ${path}`,
          );
      }
    },
  };
}

export async function buildManaged({
  outDir = resolve(root, "dist"),
  viewerBuild = buildViewer,
  engineBuild = buildManagedEngine,
} = {}) {
  const output = resolve(root, outDir);
  const marker = resolve(output, ".atlas-managed-build.json");
  // Invalidate previous provenance before any build can fail or serve stale output.
  await rm(marker, { force: true });
  const viewer = await viewerBuild();
  await build({
    root,
    configFile: false,
    envFile: false,
    publicDir: false,
    css: { postcss: { plugins: [fontNotices()] } },
    plugins: [managedBuildBoundary(), atlasPack(), react(), tailwindcss()],
    build: { outDir: output, emptyOutDir: true, sourcemap: false },
  });
  // The private server content engine is part of every managed build so a
  // runtime can never pair a fresh frontend with a stale or missing engine.
  await engineBuild();
  await checkEngineImports(root);
  await writeReleaseIcons({ from: root, outDir: output });
  await stageMapBoundaries(root, output);
  // DG-474: the live figure code is a file of its own, fetched only by a figure page's publish.
  // DG-560: so is the page of a chart. DG-591: and of a table.
  const { live, chart, table, ...template } = viewer;
  await writeFile(
    resolve(output, "viewer.template.json"),
    JSON.stringify(template),
  );
  if (typeof live === "string")
    await writeFile(resolve(output, "viewer.live.json"), liveFile(live));
  if (chart)
    await writeFile(
      resolve(output, "viewer.chart.json"),
      JSON.stringify(chart),
    );
  if (table)
    await writeFile(
      resolve(output, "viewer.table.json"),
      JSON.stringify(table),
    );
  // Only complete managed artifacts may be accepted by the managed runtime.
  await writeFile(
    marker,
    JSON.stringify({ version: 1, mode: "managed" }) + "\n",
    {
      flag: "wx",
    },
  );
}

/**
 * The release's `icons/` folder in `outDir`: the base `public/icons/`, the active organization
 * pack's icon sets with the layered `icons/index.json` (DG-347), then the pack's design artwork
 * at `icons/design/` (DG-348), so a pack piece that overrides a base piece's slug replaces its
 * file (DG-357), then the catalog's ready-made drawings repainted in the pack's colours (DG-358).
 */
export async function writeReleaseIcons({ from = root, outDir, palette }) {
  const pack = loadOrganizationPack({ root: from });
  await cp(resolve(from, "public/icons"), resolve(outDir, "icons"), {
    recursive: true,
  });
  writePackIcons(pack, resolve(outDir, "icons"));
  for (const { url, file } of packDesignArtwork(pack))
    await cp(file, resolve(outDir, url.slice(1)));
  // DG-358: the catalog's ready-made drawings in the pack's backup colours (`palette`, absent the
  // active pack's drawing palette); the neutral pack's leaves them byte for byte.
  await repaintPrimitiveFiles(
    resolve(outDir, "icons"),
    palette ?? (await packDrawingPalette()),
  );
}

/**
 * Third-party packages the managed server imports at runtime. Each must be a
 * production dependency in package.json; the image receives exactly these and
 * their transitive production closure, resolved from the frozen lockfile
 * install. `stageManagedRuntime` fails when server code imports anything else.
 */
export const RUNTIME_DEPENDENCIES = Object.freeze([
  // DG-397: the Better Auth passkey plugin (WebAuthn sign-in and owner
  // registration in identity-port/better-auth.mjs), MIT, pinned exactly to the
  // engine's version.
  "@better-auth/passkey",
  // DG-399: the Better Auth single sign-on plugin (OIDC, identity-port/
  // better-auth.mjs), MIT, pinned exactly to the engine's version. Its SAML
  // stack brings two versions of @xmldom/xmldom and xpath, staged nested
  // (RUNTIME_NESTED_PACKAGES).
  "@better-auth/sso",
  // DG-400: the Better Auth SCIM plugin (inbound directory provisioning,
  // identity-port/scim.mjs), MIT, pinned exactly to the engine's version.
  "@better-auth/scim",
  // DG-596: the formula engine library (src/spec/formula/engine-adapter.mjs), MIT, pinned exactly.
  "@formulajs/formulajs",
  "ajv",
  "ajv-formats",
  // DG-397: the Better Auth identity adapter (identity-port/better-auth.mjs),
  // MIT, pinned exactly.
  "better-auth",
  // DG-403: the smtp mail adapter (server/managed/mail-smtp.mjs), MIT-0.
  "nodemailer",
  "openid-client",
  "pg",
  "yaml",
]);

/**
 * Browser-only packages a runtime dependency declares but the server never
 * loads. The runtime closure skips them, so the image does not carry them;
 * they stay installed for the frontend bundle. DG-397 B2: only the passkey
 * plugin's `./client` entry (`dist/client.mjs`, the browser ceremony) imports
 * @simplewebauthn/browser; the server imports the package root, which needs
 * @simplewebauthn/server alone. Staging still fails if server code imports
 * one of these, because none is a RUNTIME_DEPENDENCIES entry.
 */
export const RUNTIME_BROWSER_ONLY_PACKAGES = Object.freeze([
  "@simplewebauthn/browser",
]);

/**
 * Repository files and directories the runtime image may contain, except the
 * DEVELOPMENT_ONLY_MODULES below.
 */
export const RUNTIME_ALLOWLIST = Object.freeze([
  "dist/",
  ".managed/content-engine.mjs",
  "schema/managed-api.v1.json",
  "server/authoring-guidance.mjs",
  "server/catalog-core.mjs",
  "server/catalog-hierarchy.mjs",
  "server/compose-edits.mjs",
  "server/tables-and-keys-erd.mjs",
  "server/managed/**/*.mjs",
  "src/illustration/authoring/*.mjs",
  "src/illustration/kit/*.mjs",
  // DG-472: the figure model build the illustration builder runs (ILLUSTRATION_RUNTIME_ENTRIES).
  "src/illustration/figure/*.mjs",
  "src/spec/story-reachability.mjs",
  // DG-366: the element pairing server/managed/story-compile.mjs (L-010) shares with the stage.
  // DG-596: the formula language (grammar, checker, labels) and the document and story values
  // and calculations server/managed/story-compile.mjs draws.
  "src/spec/formula/tokens.mjs",
  "src/spec/formula/parse.mjs",
  "src/spec/formula/functions.mjs",
  "src/spec/formula/check.mjs",
  "src/spec/formula/labels.mjs",
  "src/spec/formula/convert-chart.mjs",
  "src/spec/formula/values.mjs",
  "src/spec/formula/excel-rules.mjs",
  "src/spec/formula/engine-adapter.mjs",
  "src/spec/formula/evaluate.mjs",
  "src/spec/formula/to-sql.mjs",
  "src/spec/formula/index.mjs",
  "src/spec/document-formulas.mjs",
  // DG-596 (M7): the whiteboard calculations the MCP formula warnings check.
  "src/spec/whiteboard-formulas.mjs",
  "src/spec/story-pairing.mjs",
  // DG-367: the stage's transition names server/managed/story-resolution.mjs sends.
  "src/spec/story-stage.mjs",
  // DG-321: the version grammar server/managed/story-template.mjs shares with src/spec.
  "src/spec/semver.mjs",
  // DG-320: the base theme's token table and extension defaults (theme validation): the
  // active organization pack's data, written into base-theme-data.mjs by the staging.
  "src/themes/extension-defaults.mjs",
  "src/themes/base-theme-data.mjs",
  // DG-611: the follow word story-compile.mjs and theme resolution share (imports nothing).
  "src/spec/design-follow.mjs",
  // DG-321 D2: theme resolution and the content-root emitter (SHARED_SPEC_RUNTIME).
  "src/spec/theme-resolution.mjs",
  // DG-610: the brand line and the counted colours brand-mode.mjs reads (imports base-theme-data).
  "src/spec/brand-rules.mjs",
  "src/spec/theme-css.mjs",
  // DG-326: the contrast measure server/managed/design-impact.mjs shares (SHARED_SPEC_RUNTIME).
  "src/spec/colour-contrast.mjs",
  // DG-358: the backup colours server/managed/illustration-build-services.mjs passes the drawing
  // toolkit, read from the pack's content theme (SHARED_SPEC_RUNTIME).
  "src/themes/drawing-palette.mjs",
  "src/themes/content-root.mjs",
  "src/themes/corporate/corporate-theme.mjs",
  // DG-335: the span-scoped Artwork splice the hosted MCP design facade
  // (server/managed/mcp/design-area-tools.mjs) shares with the Artwork editor, and the design
  // splice it builds on (SHARED_SPEC_RUNTIME; both import the runtime dependency yaml).
  "src/spec/artwork-splice.mjs",
  "src/spec/design-splice.mjs",
  // DG-608: the theme editor's role edit and colour field, which the hosted MCP design facade's
  // draft colours (server/managed/mcp/design-role-colours.mjs) share with the editor; theme-edit
  // imports the design splice, theme-colour nothing.
  "src/design/theme-edit.mjs",
  "src/design/theme-colour.mjs",
  // DG-551: the picture formats, kinds and limits a theme holds, which the server, the theme
  // schema, the backup and the Artwork splice read (SHARED_SPEC_RUNTIME; imports nothing).
  "src/spec/theme-artwork-rules.mjs",
  // DG-549: the font formats, limits and checks a theme's typefaces hold, which the server, the
  // theme schema and the bundles read (imports nothing), and the typeface splice the hosted MCP
  // design facade uses (imports the runtime dependency yaml, the design splice and the rules).
  "src/spec/theme-font-rules.mjs",
  "src/spec/typeface-splice.mjs",
  // DG-549 part 2: the private typeface names theme-css.mjs emits (imports nothing).
  "src/spec/theme-typefaces.mjs",
  // DG-550: the diagram look a theme carries, which the theme schema, theme validation and
  // theme resolution read (imports nothing).
  "src/spec/theme-diagram-look.mjs",
  // DG-227: the story the hosted MCP story facade's verb from-document builds from a document
  // (SHARED_SPEC_RUNTIME; imports the runtime dependency yaml only).
  "src/spec/story-starters/document-story.mjs",
  // DG-533: the whiteboard source format server/managed/content-compatibility.mjs checks every
  // whiteboard save with, and its schema (SHARED_SPEC_RUNTIME; both import the design splice
  // above and the runtime dependency yaml only).
  "src/spec/whiteboard-source.mjs",
  "src/spec/whiteboard-schema.mjs",
  // DG-538: where a layout's cells are, which the source and the edit commands read
  // (SHARED_SPEC_RUNTIME; imports nothing).
  "src/spec/whiteboard-layout.mjs",
  // DG-538: the layout commands of the MCP whiteboard facade.
  "src/spec/whiteboard-layout-edit.mjs",
  // DG-536: text as sticky notes, which the editor and the MCP whiteboard operations share
  // (imports nothing).
  "src/spec/whiteboard-stickies.mjs",
  // DG-541: bringing back objects of an earlier revision, which the editor and the MCP
  // whiteboard facade share.
  "src/spec/whiteboard-restore.mjs",
  // DG-541: what changed between two versions of a whiteboard, which the version comparison
  // (server/managed/revision-digest.mjs) and the browser share.
  "src/spec/whiteboard-changes.mjs",
  // DG-533: the board starters the hosted MCP whiteboard facade's verb create offers
  // (server/managed/mcp/whiteboard-tools.mjs; SHARED_SPEC_RUNTIME; imports nothing).
  "src/spec/whiteboard-starters.mjs",
  // DG-534: the browser editor's edit commands and selection rules, which the MCP whiteboard
  // facade's typed operations and `select` run (SHARED_SPEC_RUNTIME; they import the whiteboard
  // source above and the runtime dependency yaml only).
  "src/spec/whiteboard-edit.mjs",
  "src/spec/whiteboard-geometry.mjs",
  "src/spec/whiteboard-steps.mjs",
  // DG-542: copying a scope of a board, and a whole-board copy's placements of its own cloned
  // charts (server/managed/content-services.mjs); imports the edit commands, the geometry, the
  // whiteboard source and the runtime dependency yaml only.
  "src/spec/whiteboard-remap.mjs",
  // DG-567: combining a stale whiteboard proposal with the published board
  // (server/managed/whiteboard-combine-services.mjs); imports the edit commands, the geometry
  // and the whiteboard source only.
  "src/spec/whiteboard-combine.mjs",
  // DG-542: what a whiteboard export draws (server/managed/whiteboard-exports.mjs); imports
  // the steps module only.
  "src/spec/whiteboard-export.mjs",
  // DG-540: the scope of a document's ::whiteboard, which server/managed/document-references.mjs
  // reads and the reference index stores (imports nothing).
  "src/spec/whiteboard-embed-scope.mjs",
  // DG-534: a board text's IDs and its highest retired ones, which server/managed/whiteboard-ids.mjs
  // shares with the browser (SHARED_SPEC_RUNTIME; imports the two whiteboard modules above only).
  "src/spec/whiteboard-ids.mjs",
  // DG-545: the line style rules the whiteboard source reads (imports nothing), and the
  // arrangement rules and edits the editor and the MCP whiteboard operations share
  // (server/managed/whiteboard-operations.mjs; SHARED_SPEC_RUNTIME; whiteboard modules only).
  "src/spec/whiteboard-line-style.mjs",
  "src/spec/whiteboard-arrange.mjs",
  "src/spec/whiteboard-precision-edit.mjs",
  // DG-535: the ink outline and reach the edit commands read and the Smart assist fitting (both
  // import nothing), and the ink commands the editor and the MCP whiteboard operations share
  // (SHARED_SPEC_RUNTIME; whiteboard modules only).
  "src/spec/whiteboard-ink.mjs",
  "src/spec/whiteboard-assist.mjs",
  "src/spec/whiteboard-ink-edit.mjs",
  // DG-554: the chart source format server/managed/content-compatibility.mjs checks every chart
  // save with, its constants, and the starters the hosted MCP chart facade's verb create offers
  // (SHARED_SPEC_RUNTIME; the source imports the constants and the runtime dependency yaml only).
  // DG-562: the key-figure card forms the source and the starters reach in turn: their reader,
  // their constants and their starters (they import each other and yaml only).
  "src/spec/chart-source.mjs",
  // DG-559: the computed column; the source imports it, and it imports the constants.
  // DG-596: the adapter draws chart formulas with the formula language (it imports
  // @formulajs/formulajs, listed above) and reads DG-559 formulas with the old language.
  "src/spec/chart-formula.mjs",
  "src/spec/chart-formula-dg559.mjs",
  "src/spec/chart-schema.mjs",
  // DG-564: the table form's columns; the source, the JSON Schema and the edits import it, and it
  // imports the constants only.
  "src/spec/chart-table.mjs",
  "src/spec/chart-table-rows.mjs",
  // DG-566: the filled map's settings, which the source, the JSON Schema and the edits import
  // (constants only).
  "src/spec/chart-map.mjs",
  // DG-565: the driver tree's fields and arithmetic, which the source, the JSON Schema and the
  // checks import (constants only).
  "src/spec/chart-tree.mjs",
  // DG-565 part D: the links of a flow or network, which the source and the checks import.
  "src/spec/chart-links.mjs",
  "src/spec/chart-starters.mjs",
  "src/spec/chart-card-source.mjs",
  "src/spec/chart-card-schema.mjs",
  "src/spec/chart-card-starters.mjs",
  // DG-554: the chart format's JSON Schema the MCP chart facade's verb contract answers (part
  // schema; SHARED_SPEC_RUNTIME; imports the two constant modules above only).
  "src/spec/chart-json-schema.mjs",
  // DG-584: the table format server/managed/content-compatibility.mjs checks every table
  // save with, its constants (the source imports them and the runtime dependency yaml only),
  // and its JSON Schema, which imports the constants only (SHARED_SPEC_RUNTIME).
  "src/spec/table-source.mjs",
  "src/spec/table-schema.mjs",
  // DG-590: the form format, whose rules server/managed/form-answers.mjs checks an answer
  // with (imports the table source, its constants and yaml only).
  "src/spec/form-source.mjs",
  // DG-583: the formula columns of a table, which the source checks every save with and the
  // rows API works out every read with (imports the formula language above only).
  "src/spec/table-formula.mjs",
  // DG-593: what of a person's id a table column can show, which a copy for Public is taken by
  // (imports the formula language above only).
  "src/spec/table-person-origin.mjs",
  // DG-585: a table definition's change (MCP table define; the table page's column card and
  // views); imports the table source, its formulas, the formula language above and yaml only.
  "src/spec/table-define.mjs",
  "src/spec/delimited.mjs",
  "src/spec/table-start.mjs",
  "src/spec/table-templates.mjs",
  "src/spec/table-workbook.mjs",
  "src/spec/table-json-schema.mjs",
  // DG-592: the workbook reader (imports itself only) and the plan of an Excel or CSV import
  // server/managed/table-import-plan.mjs works out in its worker thread (the reader, the table
  // format and the formula language above only).
  "src/spec/xlsx/ranges.mjs",
  "src/spec/xlsx/formula-text.mjs",
  "src/spec/xlsx/zip.mjs",
  "src/spec/xlsx/xml.mjs",
  "src/spec/xlsx/formats.mjs",
  "src/spec/xlsx/styles.mjs",
  "src/spec/xlsx/limits.mjs",
  "src/spec/xlsx/package.mjs",
  "src/spec/xlsx/drawings.mjs",
  "src/spec/xlsx/sheet.mjs",
  "src/spec/xlsx/read-workbook.mjs",
  "src/spec/table-import/rules.mjs",
  "src/spec/table-import/columns.mjs",
  "src/spec/table-import/regions.mjs",
  "src/spec/table-import/index.mjs",
  "src/spec/table-import/csv.mjs",
  "src/spec/table-import/excel-formula.mjs",
  "src/spec/table-import/excel-expression.mjs",
  "src/spec/table-import/formulas.mjs",
  "src/spec/table-import/compare.mjs",
  // DG-562: the chart editor's pure edits server/managed/chart-operations.mjs applies for the MCP
  // chart facade's verb write (SHARED_SPEC_RUNTIME; they import each other, the chart modules
  // above and yaml only). Of src/chart/, only these and the DG-561 checks below ship.
  "src/spec/chart-language.mjs",
  "src/spec/chart-values.mjs",
  // DG-557: stacks as shares of 100 %; the values read it, and it imports nothing.
  "src/spec/chart-shares.mjs",
  "src/spec/chart-card-values.mjs",
  "src/chart/chart-edit.mjs",
  // DG-559: what each column is used for; the edits and the operations read it.
  "src/chart/chart-encoding.mjs",
  // DG-560: the chart's data as CSV text, for the MCP chart facade's verb read.
  "src/chart/chart-frame.mjs",
  "src/chart/chart-card-edit.mjs",
  "src/chart/chart-arrange.mjs",
  "src/chart/chart-linked.mjs",
  "src/chart/chart-sizes.mjs",
  "src/chart/chart-text.mjs",
  "src/chart/chart-design-options.mjs",
  // DG-561: the chart checks a chart's publication is refused by (chart-publish-checks.mjs) and
  // the MCP chart facade answers, and the pure drawing models they read (each other, the chart
  // modules above and colour-contrast only).
  "src/chart/chart-checks.mjs",
  "src/chart/chart-colour-vision.mjs",
  "src/chart/chart-scale.mjs",
  "src/chart/chart-sheet-model.mjs",
  "src/chart/chart-table-model.mjs",
  "src/chart/chart-value-scale.mjs",
  "src/chart/chart-map-model.mjs",
  // DG-565: the driver tree's drawing model, which the sheet model imports.
  "src/chart/chart-tree-model.mjs",
  // DG-565 part D: the flow and network drawing model, which the sheet model imports.
  "src/chart/chart-links-model.mjs",
  "server/managed/migrations/*.sql",
  "starter-content/",
]);

/**
 * DG-109 release content: the starter Examples, Templates and Components. Every
 * `<group>/**\/*.yaml` file (no thumbnail, dot file or other file) is staged as
 * `starter-content/<group>/...`, where server/managed/starter-seed.mjs reads it.
 * DG-140: the templates group also stages its `*.md` document templates.
 * DG-348: the files come from the base `workspace/` folder, layered with the active
 * organization pack's starters folder (server/organization-pack-starters.mjs); a file keeps
 * its key (its path below the folder) wherever it lives.
 */
export { STARTER_CONTENT_GROUPS };

/**
 * The active pack for the starter content of `from` (`env` chooses it, docs/organization-pack.md).
 * A source tree without a `pack/` folder (a staging fixture) has the base only; the build itself
 * never gets here without one, because `atlasPack()` refuses a missing pack when the build starts.
 */
const starterPack = (from, env) =>
  existsSync(join(resolve(from), "pack"))
    ? loadOrganizationPack({ root: resolve(from), env })
    : null;

/**
 * The staged starter files: `{ key, file }` sorted by key, `file` the absolute source (the base
 * workspace file or the pack file that adds or replaces it).
 */
export async function starterContentSources(from = root, { env } = {}) {
  return layeredStarterContent({
    root: from,
    pack: starterPack(from, env ?? process.env),
  }).map(({ key, file }) => ({ key, file }));
}

/**
 * The staged starter files as `workspace/<key>`, sorted: the workspace path each file has, whether
 * its bytes come from the base or from the pack (`starterContentSources`).
 */
export async function starterContentFiles(from = root, { env } = {}) {
  return (await starterContentSources(from, { env })).map(
    ({ key }) => `workspace/${key}`,
  );
}

/**
 * DG-263: the starter projects, each staged as `starter-content/projects/<slug>/`, where
 * server/managed/starter-seed.mjs reads it: `project.yaml` (the project's contract §1 keys)
 * and `about.md` from `source`, `releases.md` written from `releaseNotes` by
 * src/settings/release-notes-document.ts, the logo from `logo` as `logo.<extension>`, and
 * every picture (`*.png`, `*.jpg`, `*.jpeg`, `*.webp`, `*.svg`) in `source/gallery/`, if
 * there is one, as `gallery/<name>`. Only Atlas: its about text is PRODUCT.md's product
 * outcome, its releases the About tab's release notes, its logo the active pack's light logo
 * piece (`decorations.logo.light`, DG-348; none when the pack names none).
 */
export const STARTER_PROJECTS = Object.freeze([
  Object.freeze({
    slug: "atlas",
    source: "src/settings/atlas-project",
    releaseNotes: "src/settings/release-notes.ts",
    releasesTitle: "Atlas releases",
  }),
]);
const STARTER_PICTURE = /^[A-Za-z0-9][A-Za-z0-9 ._-]*\.(?:png|jpe?g|webp|svg)$/;

/** A starter project's gallery picture names (sorted); none without a gallery folder. */
async function starterGallery(source, project) {
  const entries = await readdir(join(source, project.source, "gallery"), {
    withFileTypes: true,
  }).catch((error) => {
    if (error?.code === "ENOENT") return [];
    throw error;
  });
  return entries
    .filter((entry) => entry.isFile() && STARTER_PICTURE.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

/** The starter project logo's source file (the active pack's light logo piece), or null. */
const projectLogo = (source) =>
  packDesignLogo(starterPack(source, process.env), "light")?.file ?? null;
const logoName = (file) => `logo${file.slice(file.lastIndexOf("."))}`;

/**
 * One file of a starter project (`project.yaml`, `about.md`): the active pack's
 * `projects/<slug>/<name>` in its starters folder when it has one (an organization's own
 * links and wording), else the base file in `source`.
 */
function projectFile(source, project, name) {
  const folder = starterPack(source, process.env)?.files?.["starters.folder"];
  const own = folder && join(folder, "projects", project.slug, name);
  return own && existsSync(own) ? own : join(source, project.source, name);
}

/** The staged paths of the starter projects below `starter-content/`, sorted. */
export async function starterProjectFiles(from = root) {
  const source = resolve(from);
  const out = [];
  const logo = projectLogo(source);
  for (const project of STARTER_PROJECTS) {
    const base = `projects/${project.slug}`;
    out.push(
      `${base}/project.yaml`,
      `${base}/about.md`,
      `${base}/releases.md`,
      ...(logo ? [`${base}/${logoName(logo)}`] : []),
      ...(await starterGallery(source, project)).map(
        (name) => `${base}/gallery/${name}`,
      ),
    );
  }
  return out.sort();
}

/** One starter project's staged files: path below `starter-content/` to its content. */
async function starterProjectContent(source, project) {
  const load = async (path) =>
    (
      await runnerImport(join(source, path), {
        root: source,
        configFile: false,
        logLevel: "error",
      })
    ).module;
  const [{ RELEASE_NOTES }, { releaseNotesDocument }] = await Promise.all([
    load(project.releaseNotes),
    load("src/settings/release-notes-document.ts"),
  ]);
  const base = `projects/${project.slug}`;
  const files = new Map([
    [
      `${base}/project.yaml`,
      await readFile(projectFile(source, project, "project.yaml")),
    ],
    [
      `${base}/about.md`,
      await readFile(projectFile(source, project, "about.md")),
    ],
    [
      `${base}/releases.md`,
      releaseNotesDocument(RELEASE_NOTES, project.releasesTitle),
    ],
  ]);
  const logo = projectLogo(source);
  if (logo) files.set(`${base}/${logoName(logo)}`, await readFile(logo));
  for (const name of await starterGallery(source, project))
    files.set(
      `${base}/gallery/${name}`,
      await readFile(join(source, project.source, "gallery", name)),
    );
  return files;
}

/**
 * DG-259, DG-352: the entries the starter products may add to a tenant's catalog
 * (`vendor/key`): the active pack's `catalog.entryUpgrade`, the release entry hosted catalogs
 * also receive at startup (docs/organization-pack.md, "Catalog"). None without one, and none in
 * a source tree without `pack/`.
 */
export function starterCatalogEntries(from = root, { env } = {}) {
  if (!existsSync(join(from, "pack"))) return Object.freeze([]);
  const upgrade = loadOrganizationPack({ root: from, env: env ?? process.env })
    .manifest.catalog?.entryUpgrade;
  return Object.freeze(upgrade ? [`${upgrade.vendor}/${upgrade.entry}`] : []);
}

/** `starterCatalogEntries` of this checkout's active pack. */
export const STARTER_CATALOG_ENTRIES = starterCatalogEntries();

/**
 * DG-259: the starter products (RS-22 catalog mapping), staged as
 * `starter-content/products/`, where server/managed/starter-product.mjs reads them. A group
 * is a folder with `group.yaml` (`name`); a product a folder with `product.yaml` (`name`,
 * the entry's own unless `name` is given; `slug`, the path's last segment; `summary` and
 * `help`, the entry's `description` and `docs`; `catalog`, the entry's reference) and
 * `icon.svg`, the entry's shipped icon, plus `entry.yaml`, the entry's exact release text,
 * when the seed may add the entry to a tenant's catalog (`starterCatalogEntries`). A
 * sub-product's folder is inside its parent's. Entries come from the release catalog (the
 * base catalog with the pack's layered over it).
 * DG-348: the groups and products are the active organization pack's data
 * (`starters.productGroups`, `starters.products`, docs/organization-pack.md "Starters"); a pack
 * that names none, and a source tree without `pack/`, stage no products.
 */
export function starterProducts(from = root, { env } = {}) {
  const starters =
    starterPack(from, env ?? process.env)?.manifest.starters ?? {};
  const groups = starters.productGroups ?? {};
  const products = starters.products ?? [];
  const paths = new Set(products.map(({ path }) => path));
  products.forEach(({ path }, index) => {
    const parent = path.slice(0, path.lastIndexOf("/"));
    if (!Object.hasOwn(groups, path.split("/")[0]))
      throw new Error(
        `Starter product starters.products.${index} "${path}" is in no product group`,
      );
    if (parent.includes("/") && !paths.has(parent))
      throw new Error(
        `Starter product starters.products.${index} "${path}" is inside no product "${parent}"`,
      );
  });
  return { groups, products };
}

/** The staged paths of the starter products below `starter-content/`, sorted. */
export async function starterProductFiles(from = root, { env } = {}) {
  const { groups, products } = starterProducts(from, { env });
  return [
    ...Object.keys(groups).map((group) => `products/${group}/group.yaml`),
    ...products.flatMap(({ path, entry }) => [
      `products/${path}/product.yaml`,
      `products/${path}/icon.svg`,
      ...(starterCatalogEntries(from, { env }).includes(entry)
        ? [`products/${path}/entry.yaml`]
        : []),
    ]),
  ].sort();
}

/** The starter products' staged files: path below `starter-content/` to its content. */
async function starterProductContent(source, { env } = {}) {
  const { groups, products } = starterProducts(source, { env });
  // DG-347: a vendor's text as the release catalog ships it, the organization pack layered over
  // catalog/ (a source tree without pack/ has the base catalog alone, layeredCatalogTexts).
  let catalog;
  const packText = async (pack) => {
    catalog ??= await layeredCatalogTexts({
      root: source,
      env: env ?? process.env,
    });
    if (typeof catalog.vendors[pack] !== "string")
      throw new Error(`Starter product vendor ${pack} is not in the catalog`);
    return catalog.vendors[pack];
  };
  const entryOf = async (key) => {
    const [pack, slug] = key.split("/");
    const entry = parseYaml(await packText(pack))?.[slug];
    if (!entry) throw new Error(`Starter product entry ${key} is missing`);
    return entry;
  };
  const files = new Map();
  for (const [group, name] of Object.entries(groups))
    files.set(`products/${group}/group.yaml`, stringifyYaml({ name }));
  for (const product of products) {
    const entry = await entryOf(product.entry);
    const base = `products/${product.path}`;
    files.set(
      `${base}/product.yaml`,
      stringifyYaml({
        name: product.name ?? entry.name,
        slug: product.path.slice(product.path.lastIndexOf("/") + 1),
        summary: entry.description,
        catalog: `catalog/${product.entry}`,
        ...(entry.docs ? { help: entry.docs } : {}),
      }),
    );
    const icon = entry.icon ?? product.entry;
    files.set(
      `${base}/icon.svg`,
      await readFile(
        // A tree without `pack/` (a packaging test's copy) has the base icons alone.
        existsSync(join(source, "pack"))
          ? shippedIconFile(
              loadOrganizationPack({ root: source, env: env ?? process.env }),
              `/icons/${icon}.svg`,
            )
          : join(source, "public", "icons", `${icon}.svg`),
      ),
    );
    if (starterCatalogEntries(source, { env }).includes(product.entry)) {
      const [pack, slug] = product.entry.split("/");
      const text = catalogEntryText(await packText(pack), slug);
      if (text === null)
        throw new Error(`Starter product entry ${product.entry} has no text`);
      files.set(`${base}/entry.yaml`, text);
    }
  }
  return files;
}

/** The story design the release seed makes the tenant's default (DG-323), by its file. */
export const STARTER_DEFAULT_STORY_DESIGN =
  "workspace/templates/corporate.story-template.yaml";

/**
 * DG-323: the shipped designs as release content, generated from their data files
 * (src/themes/corporate/): `designs/themes/<name>.yaml`, `designs/document-designs/<name>.yaml`
 * and `designs/defaults.yaml`, the names the seed makes the tenant's first defaults (the
 * theme, the default document design, and the story design `STARTER_DEFAULT_STORY_DESIGN`
 * names). The server reads them (starter-seed.mjs `readStarterDesigns`) and never imports
 * the data files, so the brand values live only there and in the seeded content. A Map from
 * staged path to text.
 */
export async function starterDesignContent(from = root, { env } = {}) {
  const header = (source) =>
    `# Generated by the managed build from ${source} (DG-323); edit that file, not this one.\n`;
  const files = new Map();
  files.set(
    `designs/themes/${CORPORATE_THEME_NAME}.yaml`,
    header("src/themes/corporate/corporate-theme.mjs") +
      stringifyYaml(CORPORATE_THEME),
  );
  for (const design of SHIPPED_DOCUMENT_DESIGNS)
    files.set(
      `designs/document-designs/${design.design}.yaml`,
      header("src/themes/corporate/document-designs.mjs") +
        stringifyYaml(design),
    );
  // The story design default names the shipped story design, when the release ships it.
  let story = null;
  const storyKey = STARTER_DEFAULT_STORY_DESIGN.slice("workspace/".length);
  const storySource = (await starterContentSources(from, { env })).find(
    ({ key }) => key === storyKey,
  );
  if (storySource) {
    story = parseYaml(await readFile(storySource.file, "utf8"));
    if (typeof story?.template !== "string")
      throw new Error(`${STARTER_DEFAULT_STORY_DESIGN} names no story design`);
  }
  files.set(
    "designs/defaults.yaml",
    header("scripts/build-managed.mjs starterDesignContent") +
      stringifyYaml({
        theme: CORPORATE_THEME_NAME,
        "document-design": DEFAULT_DOCUMENT_DESIGN,
        ...(story ? { "story-template": story.template } : {}),
      }),
  );
  return files;
}

/**
 * Writes the starter content root to `outDir` (replacing it): the starter Examples, Templates
 * and Components (`starterContentFiles`) as `<group>/...`, the starter projects
 * (`starterProjectFiles`), the starter products (`starterProductFiles`) and the shipped designs
 * (`starterDesignContent`, DG-323). The runtime image stages it as `starter-content/`; `pnpm dev`
 * stages the same tree for its own server. Returns the staged paths, sorted.
 */
export async function stageStarterContent({ outDir, from = root, env } = {}) {
  if (!outDir) throw new Error("Starter content output directory is required");
  const output = resolve(outDir);
  const source = resolve(from);
  // It is replaced: never the filesystem root, the source root or a folder holding it, and
  // inside the source root only below `.managed/` (the build's own output).
  if (dirname(output) === output || isWithin(output, source))
    throw new Error("Starter content output must not contain the source root");
  if (isWithin(source, output) && !isWithin(join(source, ".managed"), output))
    throw new Error("Starter content output must be outside the sources");
  await rm(output, { recursive: true, force: true });
  const staged = [];
  for (const { key: path, file } of await starterContentSources(source, {
    env,
  })) {
    await mkdir(dirname(join(output, path)), { recursive: true });
    await cp(file, join(output, path));
    staged.push(path);
  }
  for (const project of STARTER_PROJECTS)
    for (const [path, content] of await starterProjectContent(
      source,
      project,
    )) {
      await mkdir(dirname(join(output, path)), { recursive: true });
      await writeFile(join(output, path), content);
      staged.push(path);
    }
  for (const [path, content] of await starterProductContent(source, {
    env,
  })) {
    await mkdir(dirname(join(output, path)), { recursive: true });
    await writeFile(join(output, path), content);
    staged.push(path);
  }
  for (const [path, content] of await starterDesignContent(source, { env })) {
    await mkdir(dirname(join(output, path)), { recursive: true });
    await writeFile(join(output, path), content);
    staged.push(path);
  }
  return staged.sort();
}

/**
 * Modules under server/managed/ that exist only for `pnpm dev:managed` and are never
 * staged: the development identity provider (test sign-in). No runtime module may
 * import one; the staged import graph would then fail as a missing import.
 */
export const DEVELOPMENT_ONLY_MODULES = Object.freeze([
  "server/managed/dev-identity.mjs",
]);

/**
 * Modules under server/managed/ that exist only for the nightly backup
 * (scripts/backup-managed.mjs, scripts/backup-nightly.mjs) and are never staged
 * into the runtime image: the backup export, which reads every person's
 * documents with the backup database credential, and its store. Staging fails
 * when a runtime module imports one of them.
 */
export const BACKUP_ONLY_MODULES = Object.freeze([
  "server/managed/backup-content-details.mjs",
  "server/managed/backup-export-services.mjs",
  "server/managed/backup-review-history.mjs",
  "server/managed/backup-rows.mjs",
  "server/managed/backup-store.mjs",
  "server/managed/table-rows-dump.mjs",
]);
const EXCLUDED_MODULES = new Set([
  ...DEVELOPMENT_ONLY_MODULES,
  ...BACKUP_ONLY_MODULES,
]);

const importPattern =
  /(?:^|[;\s}])(?:import|export)\s[^;]*?(?<![.\w$"'])from\s*["']([^"']+)["']|(?:^|[;\s}])import\s*["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/g;

/**
 * A whole-line comment: `//`, a JSDoc continuation `*`, or a `/*` that does not close on its
 * line. Bundled packages keep example code such as ` *   import {unified} from 'unified'` in
 * their doc comments; it is not an import.
 */
const commentLine = /^\s*(?:\/\/|\*|\/\*(?!.*\*\/))/;

/** Static and literal dynamic import specifiers of one ES module source. */
export function importSpecifiers(source) {
  const code = source
    .split("\n")
    .map((line) => (commentLine.test(line) ? "" : line))
    .join("\n");
  return [...code.matchAll(importPattern)].map(
    (match) => match[1] ?? match[2] ?? match[3],
  );
}

/** Package name of a bare specifier (`ajv/dist/2020.js` -> `ajv`). */
const packageOf = (specifier) =>
  specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/");

/** True when `path` equals `parent` or lies inside it. */
export function isWithin(parent, path) {
  const inside = relativePath(parent, path);
  return (
    inside === "" ||
    (inside !== ".." && !inside.startsWith(".." + sep) && !isAbsolute(inside))
  );
}

/**
 * Walks relative imports from the given entry modules inside `base`. Returns
 * every reached file and the bare packages they import; a relative import
 * that leaves `base` or does not exist is an error, so a staged tree is
 * proven self-contained. `artifacts` names generated build outputs (relative
 * to `base`) that a source checkout may not contain yet: they are reported,
 * not read. Production staging passes none, so every import must exist.
 */
export async function runtimeImportGraph(
  base,
  entries,
  { artifacts = [] } = {},
) {
  const files = new Set();
  const packages = new Set();
  const reachedArtifacts = new Set();
  const pending = entries.map((entry) => resolve(base, entry));
  while (pending.length) {
    const file = pending.pop();
    if (files.has(file)) continue;
    const inside = relativePath(base, file);
    if (!isWithin(base, file))
      throw new Error(`Managed runtime import leaves the runtime: ${inside}`);
    if (artifacts.includes(inside)) {
      reachedArtifacts.add(inside);
      continue;
    }
    try {
      if (!(await stat(file)).isFile()) throw new Error();
    } catch {
      throw new Error(`Managed runtime import is missing: ${inside}`);
    }
    files.add(file);
    if (!/\.m?js$/.test(file)) continue;
    for (const specifier of importSpecifiers(await readFile(file, "utf8"))) {
      if (specifier.startsWith("node:") || builtinModules.includes(specifier))
        continue;
      if (specifier.startsWith("."))
        pending.push(resolve(dirname(file), specifier));
      else packages.add(packageOf(specifier));
    }
  }
  return {
    files: [...files].map((file) => relativePath(base, file)).sort(),
    packages: [...packages].sort(),
    artifacts: [...reachedArtifacts].sort(),
  };
}

/**
 * The private content engine is one self-contained module. Runtime staging
 * walks its imports, so the managed build applies the same walk at once: an
 * engine that names a module it does not carry (or an undeclared package)
 * fails `pnpm build:managed`, not only the image build.
 */
export async function checkEngineImports(base) {
  const graph = await runtimeImportGraph(base, [".managed/content-engine.mjs"]);
  const unexpected = graph.packages.filter(
    (name) => !RUNTIME_DEPENDENCIES.includes(name),
  );
  if (unexpected.length)
    throw new Error(
      `Content engine imports undeclared packages: ${unexpected.join(", ")}`,
    );
  return graph;
}

/**
 * Node-style lookup that never leaves `boundary` (the real source root): a
 * nested checkout must not pick up a parent checkout's node_modules, and a
 * package whose real location lies outside the root is refused.
 */
async function packageDirectory(name, fromDirectory, boundary) {
  for (let dir = fromDirectory; isWithin(boundary, dir); dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", name);
    try {
      await stat(join(candidate, "package.json"));
    } catch {
      if (dir === boundary) break;
      continue;
    }
    const real = await realpath(candidate);
    if (!isWithin(boundary, real))
      throw new Error(
        `Managed runtime dependency resolves outside the source root: ${name}`,
      );
    return real;
  }
  return null;
}

/**
 * The only package versions the runtime may carry twice (DG-399). Each entry
 * names one exact `package` (name@version) that one exact `consumer`
 * (name@version, itself staged at the top level) resolves in the installed
 * tree, while the rest of the closure resolves another version of the same
 * name. The closure stages that copy nested under the consumer, at
 * `node_modules/<consumer>/node_modules/<package name>`, which is where Node
 * resolves it from the consumer and from nowhere else. @better-auth/sso and
 * samlify 2.15.1 use @xmldom/xmldom 0.9.12 and xpath 0.0.35; samlify's
 * signature checker xml-crypto 6.4.0 and its decrypter
 * @authenio/xml-encryption 6.0.2 declare @xmldom/xmldom ^0.8 and xpath
 * ^0.0.33. Every other duplicate still fails the build: a new pair is a
 * reviewed change to this list, never an override of what a package loads.
 */
export const RUNTIME_NESTED_PACKAGES = Object.freeze([
  Object.freeze({
    consumer: "@authenio/xml-encryption@6.0.2",
    package: "@xmldom/xmldom@0.8.15",
  }),
  Object.freeze({
    consumer: "xml-crypto@6.4.0",
    package: "@xmldom/xmldom@0.8.15",
  }),
  Object.freeze({ consumer: "xml-crypto@6.4.0", package: "xpath@0.0.33" }),
]);

/** Staged directories a package at `path` searches for `name`, in Node's order. */
function stagedLookup(path, name) {
  const candidates = [];
  for (let dir = path; dir;) {
    candidates.push(`${dir}/node_modules/${name}`);
    const at = dir.lastIndexOf("/node_modules/");
    dir = at === -1 ? "" : dir.slice(0, at);
  }
  candidates.push(`node_modules/${name}`);
  return candidates;
}

/**
 * Production closure of `names` resolved with Node's lookup rules from the
 * installed tree (pnpm's isolated layout included). Optional dependencies and
 * required peers are included only when installed. A peer its package marks
 * optional (`peerDependenciesMeta`) is never followed: the package works
 * without it, and an installed one is there for another consumer (DG-397:
 * better-auth's optional peers react, vue, next, svelte, drizzle and the
 * rest are client or framework integrations the server never loads; pg, the
 * one it does load, is a runtime dependency of its own). A browser-only
 * package (RUNTIME_BROWSER_ONLY_PACKAGES) is never followed either.
 *
 * Each entry carries `path`, its staged location relative to the runtime
 * root: `node_modules/<name>` for the flat layout. Two versions of one
 * package name cannot be flattened safely, so they fail the build, except a
 * pair listed in `nested` (RUNTIME_NESTED_PACKAGES): that version is staged
 * at `<consumer path>/node_modules/<name>` (DG-399). The closure records, for
 * every staged package, the directory each of its dependencies resolves to in
 * the installed tree, and fails unless Node's lookup in the staged layout
 * reaches exactly that directory, so no package loads a different version
 * from the image than from the install.
 */
export async function runtimePackageClosure(
  names,
  { from = root, nested = RUNTIME_NESTED_PACKAGES } = {},
) {
  const boundary = await realpath(resolve(from));
  const allowed = new Set(
    nested.map((pair) => `${pair.consumer}>${pair.package}`),
  );
  const closure = new Map();
  const edges = [];
  const pending = names.map((name) => ({
    name,
    from: boundary,
    required: true,
    consumer: null,
  }));
  while (pending.length) {
    const { name, from: origin, required, consumer } = pending.shift();
    if (RUNTIME_BROWSER_ONLY_PACKAGES.includes(name)) continue;
    const directory = await packageDirectory(name, origin, boundary);
    if (!directory) {
      if (required)
        throw new Error(`Managed runtime dependency is not installed: ${name}`);
      continue;
    }
    if (consumer) edges.push({ consumer, name, directory });
    const manifest = JSON.parse(
      await readFile(join(directory, "package.json"), "utf8"),
    );
    const isNested =
      consumer !== null &&
      allowed.has(
        `${consumer.name}@${consumer.version}>${name}@${manifest.version}`,
      );
    if (isNested && consumer.path !== `node_modules/${consumer.name}`)
      throw new Error(
        `Managed runtime cannot nest ${name}@${manifest.version} under the nested package ${consumer.name}@${consumer.version}`,
      );
    const path = isNested
      ? `${consumer.path}/node_modules/${name}`
      : `node_modules/${name}`;
    const known = closure.get(path);
    if (known) {
      if (known.directory !== directory)
        throw new Error(
          `Managed runtime has conflicting versions of ${name}: ${known.version} and ${manifest.version}`,
        );
      continue;
    }
    const entry = { name, version: manifest.version, directory, path };
    closure.set(path, entry);
    for (const dependency of Object.keys(manifest.dependencies ?? {}))
      pending.push({
        name: dependency,
        from: directory,
        required: true,
        consumer: entry,
      });
    for (const dependency of Object.keys({
      ...manifest.optionalDependencies,
      ...manifest.peerDependencies,
    }))
      if (
        manifest.optionalDependencies?.[dependency] !== undefined ||
        manifest.peerDependenciesMeta?.[dependency]?.optional !== true
      )
        pending.push({
          name: dependency,
          from: directory,
          required: false,
          consumer: entry,
        });
  }
  // Node's lookup in the staged layout must reach what the install resolves.
  for (const { consumer, name, directory } of edges) {
    const staged = stagedLookup(consumer.path, name)
      .map((path) => closure.get(path))
      .find(Boolean);
    if (staged?.directory !== directory)
      throw new Error(
        `Managed runtime would load another version of ${name} for ${consumer.name}@${consumer.version}`,
      );
  }
  return [...closure.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path),
  );
}

/**
 * Copy a runtime package closure into `output` at each entry's `path`. A
 * package copy never carries its own nested installs (runtimePackageFile);
 * the nested versions the closure allows are separate entries, copied here.
 */
export async function stageRuntimePackages(packages, output) {
  for (const { directory, path } of packages)
    await cp(directory, join(output, ...path.split("/")), {
      recursive: true,
      dereference: true,
      filter: (file) => runtimePackageFile(relativePath(directory, file)),
    });
}

/**
 * Package files the runtime receives: everything a published package ships
 * except nested installs, dotfiles (repository and CI metadata) and its
 * root-level test or benchmark directories, none of which Node loads.
 */
export function runtimePackageFile(path) {
  const segments = path.split(/[\\/]/).filter(Boolean);
  return (
    !segments.includes("node_modules") &&
    !segments.some((segment) => segment.startsWith(".")) &&
    !/^(?:tests?|spec|benchmarks?|__tests__)$/.test(segments[0] ?? "")
  );
}

/** Real path of `path`, resolving its nearest existing ancestor. */
async function realpathLenient(path) {
  const rest = [];
  for (let current = resolve(path); ; current = dirname(current)) {
    try {
      return join(await realpath(current), ...rest.reverse());
    } catch {
      if (dirname(current) === current) return resolve(path);
      rest.push(relativePath(dirname(current), current));
    }
  }
}

/**
 * Refuses a staging output that would make the recursive delete dangerous:
 * the filesystem root, the home directory or anything containing it, and
 * any path that equals, contains or lies inside the source root (compared
 * both as given and with symlinks resolved).
 */
export async function assertSafeRuntimeOutput(outDir, from = root) {
  const outputs = [resolve(outDir), await realpathLenient(outDir)];
  const sources = [resolve(from), await realpathLenient(from)];
  const homes = [resolve(homedir()), await realpathLenient(homedir())];
  for (const output of outputs) {
    if (dirname(output) === output)
      throw new Error("Managed runtime output must not be the filesystem root");
    for (const home of homes)
      if (isWithin(output, home))
        throw new Error(
          "Managed runtime output must not be or contain the home directory",
        );
    for (const source of sources)
      if (isWithin(source, output) || isWithin(output, source))
        throw new Error(
          "Managed runtime output must be outside the source root",
        );
  }
}

/**
 * A staged runtime module must not import a backup-only module, statically or
 * through a literal dynamic import. (Development-only imports already fail the
 * staged graph as missing modules.)
 */
async function refuseBackupImports(source, file) {
  const text = await readFile(join(source, file), "utf8");
  for (const specifier of importSpecifiers(text)) {
    if (!specifier.startsWith(".")) continue;
    const target = relativePath(
      source,
      resolve(dirname(join(source, file)), specifier),
    )
      .split(sep)
      .join("/");
    if (BACKUP_ONLY_MODULES.includes(target))
      throw new Error(
        `Managed runtime module imports a backup-only module: ${file} -> ${target}`,
      );
  }
}

/**
 * Assembles the complete runtime tree for the container image in `outDir`:
 * the managed build, the private content engine, the managed server modules
 * and migrations, the pure catalog hierarchy helper, the API contract, the
 * starter content (`stageStarterContent`) and a flat node_modules with
 * only the runtime dependency closure. Nothing else from the repository
 * (sources, tests, docs, other workspace/catalog data, package manager files,
 * dev dependencies, DEVELOPMENT_ONLY_MODULES or BACKUP_ONLY_MODULES) is copied.
 */
/**
 * DG-295: pure `src/spec/` modules the managed server imports (shared with the browser and MCP
 * so the surfaces cannot disagree). Each is staged only when a staged server module imports
 * it, and may import only other shared modules and (DG-335) RUNTIME_DEPENDENCIES packages.
 */
export const SHARED_SPEC_RUNTIME = Object.freeze([
  "src/spec/story-reachability.mjs",
  // DG-596: the formula language (grammar, checker, labels) and the document and story values
  // and calculations server/managed/story-compile.mjs draws.
  "src/spec/formula/tokens.mjs",
  "src/spec/formula/parse.mjs",
  "src/spec/formula/functions.mjs",
  "src/spec/formula/check.mjs",
  "src/spec/formula/labels.mjs",
  "src/spec/formula/convert-chart.mjs",
  "src/spec/formula/values.mjs",
  "src/spec/formula/excel-rules.mjs",
  "src/spec/formula/engine-adapter.mjs",
  "src/spec/formula/evaluate.mjs",
  "src/spec/formula/to-sql.mjs",
  "src/spec/formula/index.mjs",
  "src/spec/document-formulas.mjs",
  // DG-596 (M7): the whiteboard calculations the MCP formula warnings check.
  "src/spec/whiteboard-formulas.mjs",
  // DG-366: the element pairing rules (imports nothing).
  "src/spec/story-pairing.mjs",
  // DG-367: the stage settings, whose transition names the story resolution sends (imports
  // nothing).
  "src/spec/story-stage.mjs",
  // DG-321: the version grammar (imports nothing).
  "src/spec/semver.mjs",
  // DG-320: pure data the theme schema reads (base-theme-data.mjs is staged as the active
  // pack's data, see stagedModuleText).
  "src/themes/extension-defaults.mjs",
  "src/themes/base-theme-data.mjs",
  // DG-321 D2: theme resolution and the content-root emitter server/managed/design-resolution.mjs
  // and the story design follow rule use; they import only the three files above and the follow
  // word server/managed/story-compile.mjs reads too (imports nothing).
  "src/spec/design-follow.mjs",
  "src/spec/theme-resolution.mjs",
  // DG-610: the brand line and the counted colours brand-mode.mjs reads (imports base-theme-data).
  "src/spec/brand-rules.mjs",
  "src/spec/theme-css.mjs",
  // DG-326: the contrast measure the impact report and the Design area share (imports nothing).
  "src/spec/colour-contrast.mjs",
  // DG-358: the backup colours the hosted drawing build passes the toolkit, read from the pack's
  // theme: the helper, the content theme it reads and the toolkit's palette data (imports nothing).
  "src/themes/drawing-palette.mjs",
  "src/themes/content-root.mjs",
  "src/themes/corporate/corporate-theme.mjs",
  "src/illustration/kit/file-palette.mjs",
  // DG-335: the Artwork splice the hosted MCP design facade shares with the Artwork editor, and
  // the design splice it imports; they import the runtime dependency yaml, each other and the
  // picture rules below only.
  "src/spec/artwork-splice.mjs",
  "src/spec/design-splice.mjs",
  // DG-608: the theme editor's role edit (imports the design splice) and colour field (imports
  // nothing) the hosted MCP design facade's draft colours share with the editor.
  "src/design/theme-edit.mjs",
  "src/design/theme-colour.mjs",
  // DG-551: the picture formats, kinds and limits a theme holds (imports nothing).
  "src/spec/theme-artwork-rules.mjs",
  // DG-549: the font rules (imports nothing) and the typeface splice the hosted MCP design facade
  // uses (imports yaml, the design splice and the font rules).
  "src/spec/theme-font-rules.mjs",
  "src/spec/typeface-splice.mjs",
  // DG-549 part 2: the private typeface names theme-css.mjs emits (imports nothing).
  "src/spec/theme-typefaces.mjs",
  // DG-550: the diagram look a theme carries, which the theme schema, theme validation and
  // theme resolution read (imports nothing).
  "src/spec/theme-diagram-look.mjs",
  // DG-227: the story a document builds (the story facade's verb from-document); imports the
  // runtime dependency yaml only.
  "src/spec/story-starters/document-story.mjs",
  // DG-476: the figure display grammar (style and hero drawing) server/managed/document-references.mjs
  // reads for a figure embed's override (imports nothing).
  "src/illustration/figure/display.mjs",
  // DG-533: the whiteboard source format every whiteboard save is checked with, and its JSON
  // Schema; they import the design splice above and the runtime dependency yaml only.
  "src/spec/whiteboard-source.mjs",
  "src/spec/whiteboard-schema.mjs",
  // DG-538: where a layout's cells are, which the whiteboard source reads (imports nothing).
  "src/spec/whiteboard-layout.mjs",
  // DG-538: the layout commands of the MCP whiteboard facade.
  "src/spec/whiteboard-layout-edit.mjs",
  // DG-536: text as sticky notes, which the editor and the MCP whiteboard operations share
  // (imports nothing).
  "src/spec/whiteboard-stickies.mjs",
  // DG-541: bringing back objects of an earlier revision, which the editor and the MCP
  // whiteboard facade share.
  "src/spec/whiteboard-restore.mjs",
  // DG-541: what changed between two versions of a whiteboard, which the version comparison
  // (server/managed/revision-digest.mjs) and the browser share.
  "src/spec/whiteboard-changes.mjs",
  // DG-533: the board starters the MCP whiteboard facade's verb create offers (imports nothing).
  "src/spec/whiteboard-starters.mjs",
  // DG-534: the browser editor's edit commands and selection rules the MCP whiteboard facade runs;
  // they import the whiteboard source above and the runtime dependency yaml only.
  "src/spec/whiteboard-edit.mjs",
  "src/spec/whiteboard-geometry.mjs",
  "src/spec/whiteboard-steps.mjs",
  // DG-542: copying a scope of a board, and a whole-board copy's placements of its own cloned
  // charts (server/managed/content-services.mjs); imports the edit commands, the geometry, the
  // whiteboard source and the runtime dependency yaml only.
  "src/spec/whiteboard-remap.mjs",
  // DG-567: combining a stale whiteboard proposal with the published board
  // (server/managed/whiteboard-combine-services.mjs); imports the edit commands, the geometry
  // and the whiteboard source only.
  "src/spec/whiteboard-combine.mjs",
  // DG-542: what a whiteboard export draws (server/managed/whiteboard-exports.mjs); imports
  // the steps module only.
  "src/spec/whiteboard-export.mjs",
  // DG-540: the scope of a document's ::whiteboard, which server/managed/document-references.mjs
  // reads and the reference index stores (imports nothing).
  "src/spec/whiteboard-embed-scope.mjs",
  // DG-534: a board text's IDs, shared by the server and the browser's save loop.
  "src/spec/whiteboard-ids.mjs",
  // DG-545: the line style rules the whiteboard source reads, and the arrangement rules and edits
  // the MCP whiteboard operations share with the editor; they import whiteboard modules only.
  "src/spec/whiteboard-line-style.mjs",
  "src/spec/whiteboard-arrange.mjs",
  "src/spec/whiteboard-precision-edit.mjs",
  // DG-535: the ink outline, the Smart assist fitting and the ink commands the MCP whiteboard
  // operations share with the editor; they import whiteboard modules only.
  "src/spec/whiteboard-ink.mjs",
  "src/spec/whiteboard-assist.mjs",
  "src/spec/whiteboard-ink-edit.mjs",
  // DG-554: the chart source format every chart save is checked with, its constants (the
  // source imports them and the runtime dependency yaml only), and the starters the MCP chart
  // facade's verb create offers. DG-562: the key-figure card reader, constants and starters
  // they import in turn (each other and yaml only).
  "src/spec/chart-source.mjs",
  // DG-559: the computed column; the source imports it, and it imports the constants.
  // DG-596: the adapter draws chart formulas with the formula language (it imports
  // @formulajs/formulajs, listed above) and reads DG-559 formulas with the old language.
  "src/spec/chart-formula.mjs",
  "src/spec/chart-formula-dg559.mjs",
  "src/spec/chart-schema.mjs",
  // DG-564: the table form's columns; the source, the JSON Schema and the edits import it, and it
  // imports the constants only.
  "src/spec/chart-table.mjs",
  "src/spec/chart-table-rows.mjs",
  // DG-566: the filled map's settings, which the source, the JSON Schema and the edits import
  // (constants only).
  "src/spec/chart-map.mjs",
  // DG-565: the driver tree's fields and arithmetic, which the source, the JSON Schema and the
  // checks import (constants only).
  "src/spec/chart-tree.mjs",
  // DG-565 part D: the links of a flow or network, which the source and the checks import.
  "src/spec/chart-links.mjs",
  "src/spec/chart-starters.mjs",
  "src/spec/chart-card-source.mjs",
  "src/spec/chart-card-schema.mjs",
  "src/spec/chart-card-starters.mjs",
  // DG-554: the chart format's JSON Schema the MCP chart facade's verb contract answers
  // (imports the chart and card constants only).
  "src/spec/chart-json-schema.mjs",
  // DG-584: the table format every table save is checked with and its constants (the source
  // imports them and the runtime dependency yaml only), and its JSON Schema (the constants
  // only).
  "src/spec/table-source.mjs",
  "src/spec/table-schema.mjs",
  // DG-590: the form format, whose rules server/managed/form-answers.mjs checks an answer
  // with (imports the table source, its constants and yaml only).
  "src/spec/form-source.mjs",
  // DG-583: the formula columns of a table, which the source checks every save with and the
  // rows API works out every read with (imports the formula language above only).
  "src/spec/table-formula.mjs",
  // DG-593: what of a person's id a table column can show, which a copy for Public is taken by
  // (imports the formula language above only).
  "src/spec/table-person-origin.mjs",
  // DG-585: a table definition's change (MCP table define; the table page's column card and
  // views); imports the table source, its formulas, the formula language above and yaml only.
  "src/spec/table-define.mjs",
  "src/spec/delimited.mjs",
  "src/spec/table-start.mjs",
  "src/spec/table-templates.mjs",
  "src/spec/table-workbook.mjs",
  "src/spec/table-json-schema.mjs",
  // DG-592: the workbook reader (imports itself only) and the plan of an Excel or CSV import
  // server/managed/table-import-plan.mjs works out in its worker thread (the reader, the table
  // format and the formula language above only).
  "src/spec/xlsx/ranges.mjs",
  "src/spec/xlsx/formula-text.mjs",
  "src/spec/xlsx/zip.mjs",
  "src/spec/xlsx/xml.mjs",
  "src/spec/xlsx/formats.mjs",
  "src/spec/xlsx/styles.mjs",
  "src/spec/xlsx/limits.mjs",
  "src/spec/xlsx/package.mjs",
  "src/spec/xlsx/drawings.mjs",
  "src/spec/xlsx/sheet.mjs",
  "src/spec/xlsx/read-workbook.mjs",
  "src/spec/table-import/rules.mjs",
  "src/spec/table-import/columns.mjs",
  "src/spec/table-import/regions.mjs",
  "src/spec/table-import/index.mjs",
  "src/spec/table-import/csv.mjs",
  "src/spec/table-import/excel-formula.mjs",
  "src/spec/table-import/excel-expression.mjs",
  "src/spec/table-import/formulas.mjs",
  "src/spec/table-import/compare.mjs",
  // DG-562: the chart editor's pure edits the MCP chart facade's operations apply, and the
  // resolved values they read (each other, the chart modules above and yaml only).
  "src/spec/chart-language.mjs",
  "src/spec/chart-values.mjs",
  // DG-557: stacks as shares of 100 %, which the values read.
  "src/spec/chart-shares.mjs",
  "src/spec/chart-card-values.mjs",
  "src/chart/chart-edit.mjs",
  // DG-559: what each column is used for; the edits and the operations read it.
  "src/chart/chart-encoding.mjs",
  // DG-560: the chart's data as CSV text, for the MCP chart facade's verb read.
  "src/chart/chart-frame.mjs",
  "src/chart/chart-card-edit.mjs",
  "src/chart/chart-arrange.mjs",
  "src/chart/chart-linked.mjs",
  "src/chart/chart-sizes.mjs",
  "src/chart/chart-text.mjs",
  "src/chart/chart-design-options.mjs",
  // DG-561: the chart checks a chart's publication is refused by (chart-publish-checks.mjs) and
  // the MCP chart facade answers, and the pure drawing models they read (each other, the chart
  // modules above and colour-contrast only).
  "src/chart/chart-checks.mjs",
  "src/chart/chart-colour-vision.mjs",
  "src/chart/chart-scale.mjs",
  "src/chart/chart-sheet-model.mjs",
  "src/chart/chart-table-model.mjs",
  "src/chart/chart-value-scale.mjs",
  "src/chart/chart-map-model.mjs",
  // DG-565: the driver tree's drawing model, which the sheet model imports.
  "src/chart/chart-tree-model.mjs",
  // DG-565 part D: the flow and network drawing model, which the sheet model imports.
  "src/chart/chart-links-model.mjs",
]);

/**
 * The text a runtime or ops tree holds for the repository file `file`: its source, except the
 * core module whose content the build provides (src/themes/base-theme-data.mjs), which holds
 * the active organization pack's theme data and imports nothing (docs/organization-pack.md,
 * "Theme"). So no staged tree contains pack/ or reads it.
 */
export async function stagedModuleText(source, file) {
  if (file === BASE_THEME_DATA_MODULE)
    return baseThemeDataSource(loadOrganizationPack({ root: source }));
  return readFile(join(source, file));
}

/** Writes `file` of the `source` tree into `output` as stagedModuleText gives it. */
async function stageModule(source, output, file) {
  await mkdir(dirname(join(output, file)), { recursive: true });
  await writeFile(join(output, file), await stagedModuleText(source, file));
}

/**
 * The SHARED_SPEC_RUNTIME files the `modules` import, with the files they import in turn, each
 * with the text a runtime tree holds for it (stagedModuleText), by file, sorted. `read` gives a
 * module's text (the staging reads its own copy; the image smoke reads the repository's, which
 * the staging copies unchanged). A shared module may import only other SHARED_SPEC_RUNTIME
 * files, by relative path (DG-321 D2: theme resolution imports the version grammar and the base
 * theme data), and (DG-335) a RUNTIME_DEPENDENCIES package, which the image carries anyway (the
 * Artwork splice imports yaml). Any other import, a node built-in or any other package among
 * them, is refused.
 */
export async function sharedSpecRuntimeFiles({
  from = root,
  modules,
  read = (module) => readFile(join(resolve(from), module), "utf8"),
}) {
  const source = resolve(from);
  const wanted = new Set();
  const texts = new Map();
  for (const module of modules)
    for (const specifier of importSpecifiers(await read(module))) {
      if (!specifier.startsWith(".")) continue;
      const file = relativePath(
        source,
        resolve(source, dirname(module), specifier),
      );
      if (SHARED_SPEC_RUNTIME.includes(file)) wanted.add(file);
    }
  // `wanted` grows while it is walked: a Set iterates the entries added during the loop.
  for (const file of wanted) {
    const text = String(await stagedModuleText(source, file));
    for (const specifier of importSpecifiers(text)) {
      if (
        !specifier.startsWith(".") &&
        !specifier.startsWith("node:") &&
        !builtinModules.includes(specifier) &&
        RUNTIME_DEPENDENCIES.includes(packageOf(specifier))
      )
        continue;
      const target = specifier.startsWith(".")
        ? relativePath(source, resolve(source, dirname(file), specifier))
        : null;
      if (!target || !SHARED_SPEC_RUNTIME.includes(target))
        throw new Error(`Shared spec module ${file} imports a module.`);
      wanted.add(target);
    }
    texts.set(file, text);
  }
  return new Map([...texts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * Stages the shared spec modules the staged `modules` import (sharedSpecRuntimeFiles, read from
 * the staged copies) and returns their paths, sorted.
 */
export async function stageSharedSpecRuntime({ from = root, outDir, modules }) {
  const output = resolve(outDir);
  const files = await sharedSpecRuntimeFiles({
    from,
    modules,
    read: (module) => readFile(join(output, module), "utf8"),
  });
  for (const [file, text] of files) {
    await mkdir(dirname(join(output, file)), { recursive: true });
    await writeFile(join(output, file), text);
  }
  return [...files.keys()];
}

/** Whether the runtime image stages the repository file `file` from server/managed/. */
function isRuntimeServerFile(file) {
  return (
    (/^server\/managed\/(?:[a-z0-9-]+\/)*[a-z0-9-]+\.mjs$/.test(file) &&
      !EXCLUDED_MODULES.has(file)) ||
    /^server\/managed\/migrations\/\d{3}-[a-z0-9-]+\.sql$/.test(file)
  );
}

/**
 * DG-447: the server/managed modules the runtime image stages from the `from` tree, sorted. The
 * image smoke reads the shared spec modules they import (sharedSpecRuntimeFiles) as files the
 * image's src/ tree holds on purpose.
 */
export async function runtimeServerModules(from = root) {
  const source = resolve(from);
  const modules = [];
  for (const entry of await readdir(join(source, "server/managed"), {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) continue;
    const file = relativePath(source, join(entry.parentPath, entry.name));
    if (file.endsWith(".mjs") && isRuntimeServerFile(file)) modules.push(file);
  }
  return modules.sort();
}

/**
 * DG-306: the entries of the reviewed pure illustration runtime: the recipe toolkit and (DG-472)
 * the figure model build, both run by server/managed/illustration-build-services.mjs.
 */
export const ILLUSTRATION_RUNTIME_ENTRIES = Object.freeze([
  "src/illustration/authoring/index.mjs",
  "src/illustration/figure/build.mjs",
]);

/** DG-306: stage only the reviewed pure toolkit's reachable module closure. */
export async function stageIllustrationRuntime({ from = root, outDir } = {}) {
  const source = resolve(from);
  const output = resolve(outDir);
  const graph = await runtimeImportGraph(source, [
    ...ILLUSTRATION_RUNTIME_ENTRIES,
  ]);
  if (
    graph.packages.length ||
    graph.files.some(
      (file) =>
        !/^src\/illustration\/(?:authoring|kit|figure)\/[a-z0-9-]+\.mjs$/.test(
          file,
        ),
    )
  )
    throw new Error("Illustration toolkit leaves its pure runtime closure.");
  for (const file of graph.files) {
    const imports = importSpecifiers(
      await readFile(join(source, file), "utf8"),
    );
    if (imports.some((specifier) => !specifier.startsWith(".")))
      throw new Error("Illustration toolkit imports a runtime capability.");
  }
  for (const file of graph.files) {
    await mkdir(dirname(join(output, file)), { recursive: true });
    await cp(join(source, file), join(output, file));
  }
  return graph.files;
}

/** Normalize only copied runtime artifacts; never follow links or change owners. */
async function normalizeRuntimeModes(output) {
  const entries = [];
  const walk = async (path) => {
    const info = await lstat(path);
    if (info.isSymbolicLink())
      throw new Error(`Managed runtime artifact contains a symlink: ${path}`);
    if (!info.isDirectory() && !info.isFile())
      throw new Error(
        `Managed runtime artifact is not a file or directory: ${path}`,
      );
    if (info.isFile() && info.nlink !== 1)
      throw new Error(`Managed runtime artifact contains a hard link: ${path}`);
    entries.push([
      path,
      info.isDirectory() || info.mode & 0o111 ? 0o755 : 0o644,
    ]);
    if (info.isDirectory())
      for (const name of (await readdir(path)).sort())
        await walk(join(path, name));
  };
  // Inspect the entire private staging tree before changing any permissions.
  await walk(output);
  for (const [path, mode] of entries) await chmod(path, mode);
}

export async function stageManagedRuntime({ outDir, from = root } = {}) {
  if (!outDir) throw new Error("Managed runtime output directory is required");
  const output = resolve(outDir);
  const source = resolve(from);
  await assertSafeRuntimeOutput(output, source);
  const manifest = JSON.parse(
    await readFile(join(source, "package.json"), "utf8"),
  );
  for (const name of RUNTIME_DEPENDENCIES)
    if (!manifest.dependencies?.[name])
      throw new Error(
        `Managed runtime dependency must be a production dependency: ${name}`,
      );
  const marker = JSON.parse(
    await readFile(join(source, "dist/.atlas-managed-build.json"), "utf8"),
  );
  if (marker?.version !== 1 || marker?.mode !== "managed")
    throw new Error("Managed runtime requires a complete pnpm build:managed");
  await rm(output, { recursive: true, force: true });
  await mkdir(output, { recursive: true });
  await cp(join(source, "dist"), join(output, "dist"), { recursive: true });
  for (const file of [
    ".managed/content-engine.mjs",
    "schema/managed-api.v1.json",
    "server/authoring-guidance.mjs",
    "server/catalog-core.mjs",
    "server/catalog-hierarchy.mjs",
    "server/compose-edits.mjs",
    "server/tables-and-keys-erd.mjs",
  ]) {
    await mkdir(dirname(join(output, file)), { recursive: true });
    await cp(join(source, file), join(output, file));
  }
  await stageStarterContent({
    from: source,
    outDir: join(output, "starter-content"),
  });
  const managed = join(source, "server/managed");
  for (const entry of await readdir(managed, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) continue;
    const file = relativePath(source, join(entry.parentPath, entry.name));
    if (!isRuntimeServerFile(file)) continue;
    if (file.endsWith(".mjs")) await refuseBackupImports(source, file);
    await mkdir(dirname(join(output, file)), { recursive: true });
    await cp(join(source, file), join(output, file));
  }
  const modules = (
    await readdir(join(output, "server/managed"), { recursive: true })
  )
    .filter((file) => file.endsWith(".mjs"))
    .map((file) => join("server/managed", file));
  if (modules.includes("server/managed/illustration-build-services.mjs"))
    await stageIllustrationRuntime({ from: source, outDir: output });
  await stageSharedSpecRuntime({ from: source, outDir: output, modules });
  const graph = await runtimeImportGraph(output, [
    ...modules,
    ".managed/content-engine.mjs",
  ]);
  const unexpected = graph.packages.filter(
    (name) => !RUNTIME_DEPENDENCIES.includes(name),
  );
  if (unexpected.length)
    throw new Error(
      `Managed runtime imports undeclared packages: ${unexpected.join(", ")}`,
    );
  const packages = await runtimePackageClosure(RUNTIME_DEPENDENCIES, {
    from: source,
  });
  await stageRuntimePackages(packages, output);
  await normalizeRuntimeModes(output);
  return {
    files: graph.files,
    packages: packages.map(({ name, version }) => `${name}@${version}`),
  };
}

/**
 * The operator CLIs of the atlas-ops image, the Dockerfile's `ops` target that
 * every Container Apps job runs (infra/azure/modules/jobs.bicep,
 * docs/managed-deployment.md). The image receives exactly these, the modules
 * and files they import (resolved, never globbed), OPS_DATA_FILES and the
 * production closure of OPS_DEPENDENCIES.
 */
export const OPS_SCRIPTS = Object.freeze([
  "scripts/admin-managed.mjs",
  "scripts/backup-managed.mjs",
  "scripts/backup-nightly.mjs",
  // DG-584: the nightly row dump of user tables outside git, and its restore.
  "scripts/backup-table-rows.mjs",
  // DG-557: started by hand; no job runs it yet.
  "scripts/convert-charts-managed.mjs",
  // DG-596 M4: the chart formula conversion (dry run on a copy of production, then --apply).
  "scripts/convert-chart-formulas.mjs",
  "scripts/db-roles-managed.mjs",
  "scripts/export-managed.mjs",
  "scripts/import-managed.mjs",
  "scripts/managed-output.mjs",
  "scripts/migrate-managed.mjs",
  // DG-80: the restore job's command and the restore it runs.
  "scripts/restore-job.mjs",
  "scripts/restore-managed.mjs",
  "scripts/restore-table-rows.mjs",
  "scripts/restore-test.mjs",
]);

/**
 * Files the CLIs read by path rather than import: the numbered migrations
 * (scripts/migrate-managed.mjs) and the grant files
 * (scripts/db-roles-managed.mjs). Each directory is copied with exactly the
 * files of its pattern; anything else in it fails the staging.
 */
export const OPS_DATA_FILES = Object.freeze([
  {
    directory: "server/managed/migrations",
    pattern: /^\d{3}-[a-z0-9-]+\.sql$/,
  },
  { directory: "infra/azure/sql", pattern: /^\d{2}-[a-z0-9-]+\.sql$/ },
]);

/** Third-party packages the operator CLIs import (the runtime's set). */
// DG-397: the operator CLIs never sign anyone in, so the identity engine
// (better-auth) and its passkey plugin stay out of the operations image.
const IDENTITY_ENGINE_PACKAGES = Object.freeze([
  "better-auth",
  "@better-auth/passkey",
  // DG-399: the single sign-on plugin.
  "@better-auth/sso",
  // DG-400: the SCIM plugin.
  "@better-auth/scim",
]);
export const OPS_DEPENDENCIES = Object.freeze(
  RUNTIME_DEPENDENCIES.filter(
    (name) => !IDENTITY_ENGINE_PACKAGES.includes(name),
  ),
);

/**
 * Where an imported file of the operator CLIs may come from: the CLIs
 * themselves, managed server modules (the backup-only ones included, the
 * development-only ones never), the pure catalog hierarchy helper, the API
 * contract and the private content engine of the same managed build.
 */
export function opsImportAllowed(file) {
  if (OPS_SCRIPTS.includes(file)) return true;
  if (DEVELOPMENT_ONLY_MODULES.includes(file)) return false;
  return (
    /^server\/managed\/(?:[a-z0-9-]+\/)*[a-z0-9-]+\.mjs$/.test(file) ||
    [
      "server/authoring-guidance.mjs",
      "server/catalog-core.mjs",
      "server/catalog-hierarchy.mjs",
      "server/compose-edits.mjs",
      "server/tables-and-keys-erd.mjs",
      "schema/managed-api.v1.json",
      ".managed/content-engine.mjs",
      // DG-321: the version grammar server/managed/story-template.mjs imports.
      "src/spec/semver.mjs",
      // DG-320: the pure theme data server/managed/theme-schema.mjs reads
      // (the import CLI validates themes as the runtime does).
      "src/themes/extension-defaults.mjs",
      "src/themes/base-theme-data.mjs",
      // DG-321 D2: theme resolution, which approvals in the import CLI reach, and the follow
      // word it and the story compiler share (imports nothing).
      "src/spec/design-follow.mjs",
      "src/spec/theme-resolution.mjs",
      // DG-610: the brand line and the counted colours brand-mode.mjs reads (imports base-theme-data).
      "src/spec/brand-rules.mjs",
      "src/spec/theme-css.mjs",
      // DG-551: the picture rules server/managed/theme-schema.mjs and the backup read (imports
      // nothing).
      "src/spec/theme-artwork-rules.mjs",
      // DG-549: the font rules server/managed/theme-schema.mjs reads (imports nothing).
      "src/spec/theme-font-rules.mjs",
      // DG-549 part 2: the private typeface names theme-css.mjs imports (imports nothing).
      "src/spec/theme-typefaces.mjs",
      // DG-550: the diagram look server/managed/theme-schema.mjs and theme resolution read
      // (imports nothing).
      "src/spec/theme-diagram-look.mjs",
      // DG-366: the element pairing the story compiler (L-010) reaches.
      // DG-596: the formula language (grammar, checker, labels) and the document and story values
      // and calculations server/managed/story-compile.mjs draws.
      "src/spec/formula/tokens.mjs",
      "src/spec/formula/parse.mjs",
      "src/spec/formula/functions.mjs",
      "src/spec/formula/check.mjs",
      "src/spec/formula/labels.mjs",
      "src/spec/formula/convert-chart.mjs",
      "src/spec/formula/values.mjs",
      "src/spec/formula/excel-rules.mjs",
      "src/spec/formula/engine-adapter.mjs",
      "src/spec/formula/evaluate.mjs",
      "src/spec/formula/to-sql.mjs",
      "src/spec/formula/index.mjs",
      "src/spec/document-formulas.mjs",
      // DG-596 (M7): the whiteboard calculations the MCP formula warnings check.
      "src/spec/whiteboard-formulas.mjs",
      "src/spec/story-pairing.mjs",
      // DG-367: the stage's transition names the story resolution reaches.
      "src/spec/story-stage.mjs",
      // DG-476: the figure display grammar (style and hero drawing) the document references read
      // for a figure embed's override; imports nothing.
      "src/illustration/figure/display.mjs",
      // DG-475: the figure model's id the story beat figure rule (server/managed/story-figure.mjs)
      // checks an illustration against; the story envelope and resolution reach it (imports
      // nothing).
      "src/illustration/figure/model.mjs",
      // DG-533: the whiteboard source format server/managed/content-compatibility.mjs checks
      // every whiteboard save with (the import CLI validates boards as the runtime does), and
      // the design splice it imports; both import the runtime dependency yaml only.
      "src/spec/whiteboard-source.mjs",
      "src/spec/design-splice.mjs",
      // DG-609: the role colours a design system import writes (server/managed/design-import.mjs
      // through mcp/design-role-colours.mjs), which the import CLI's content services reach: the
      // theme editor's role edit (imports the design splice) and colour field (imports nothing).
      "src/design/theme-edit.mjs",
      "src/design/theme-colour.mjs",
      // The Artwork splice the role edit imports (yaml, the design splice and the picture rules),
      // and the contrast check of the role colours (imports nothing).
      "src/spec/artwork-splice.mjs",
      "src/spec/colour-contrast.mjs",
      // DG-545: the line style rules the whiteboard source reads (imports nothing).
      "src/spec/whiteboard-line-style.mjs",
      // DG-534: a board text's IDs, which server/managed/whiteboard-ids.mjs reads, and the edit
      // commands, whose ID prefixes they use.
      "src/spec/whiteboard-ids.mjs",
      "src/spec/whiteboard-edit.mjs",
      // DG-541: what two versions of a board differ in (the revision digest reads it).
      "src/spec/whiteboard-changes.mjs",
      // DG-538: the cells the source checks a layout's tracks with (constants and arithmetic).
      "src/spec/whiteboard-layout.mjs",
      // DG-541: where an object is, which a board's comments are placed by after every save
      // (server/managed/comment-anchors-whiteboard.mjs); imports the cells and ink reach here.
      "src/spec/whiteboard-geometry.mjs",
      "src/spec/whiteboard-steps.mjs",
      // DG-540: the scope of a document's ::whiteboard, which server/managed/document-references.mjs
      // reads and the reference index stores (imports nothing).
      "src/spec/whiteboard-embed-scope.mjs",
      // DG-535: the ink reach the edit commands measure strokes with (imports nothing).
      "src/spec/whiteboard-ink.mjs",
      // DG-542: the remap a whiteboard copy rebinds its own charts with (yaml only).
      "src/spec/whiteboard-remap.mjs",
      // DG-542: what a whiteboard export draws (server/managed/whiteboard-exports.mjs); imports
      // the steps module only.
      "src/spec/whiteboard-export.mjs",
      // DG-584: the table format server/managed/content-compatibility.mjs checks every table
      // save with, and the constants it imports (and the runtime dependency yaml only).
      "src/spec/table-source.mjs",
      "src/spec/table-schema.mjs",
      // DG-590: the form format, which the restore of a history checks a form with (imports the
      // two files above and yaml only).
      "src/spec/form-source.mjs",
      // DG-583: the formula columns of a table, which the source checks every save with and the
      // rows API works out every read with (imports the formula language above only).
      "src/spec/table-formula.mjs",
      // DG-593: what of a person's id a table column can show, which a copy for Public is taken by
      // (imports the formula language above only).
      "src/spec/table-person-origin.mjs",
      // DG-585: a table definition's change (MCP table define; the table page's column card and
      // views); imports the table source, its formulas, the formula language above and yaml only.
      "src/spec/table-define.mjs",
      "src/spec/delimited.mjs",
      "src/spec/table-start.mjs",
      "src/spec/table-templates.mjs",
      "src/spec/table-workbook.mjs",
      // DG-554: the chart source format server/managed/content-compatibility.mjs checks every
      // chart save with, and the constants it imports (and the runtime dependency yaml only),
      // with the key-figure card reader and constants it reaches in turn (DG-562).
      "src/spec/chart-source.mjs",
      // DG-559: the computed column; the source imports it, and it imports the constants.
      // DG-596: the adapter draws chart formulas with the formula language (it imports
      // @formulajs/formulajs, listed above) and reads DG-559 formulas with the old language.
      "src/spec/chart-formula.mjs",
      "src/spec/chart-formula-dg559.mjs",
      "src/spec/chart-schema.mjs",
      // DG-564: the table form's columns, which the source imports (constants only).
      "src/spec/chart-table.mjs",
      "src/spec/chart-table-rows.mjs",
      // DG-566: the filled map's settings, which the source, the JSON Schema and the edits import
      // (constants only).
      "src/spec/chart-map.mjs",
      // DG-565: the driver tree's fields and arithmetic, which the source imports (constants only).
      "src/spec/chart-tree.mjs",
      // DG-565 part D: the links of a flow or network, which the source imports.
      "src/spec/chart-links.mjs",
      "src/spec/chart-card-source.mjs",
      "src/spec/chart-card-schema.mjs",
      // DG-558: the resolved values a chart's steps are read with.
      "src/spec/chart-values.mjs",
      // DG-557: stacks as shares of 100 %, which the values read.
      "src/spec/chart-shares.mjs",
      // DG-559: the languages a chart's numbers and dates can be written in.
      "src/spec/chart-language.mjs",
      // DG-557: the conversion of older charts, which the comment services find a converted
      // chart's new place with, and the drawing options it writes (imports two files above).
      "src/chart/chart-design-options.mjs",
    ].includes(file)
  );
}

/**
 * Assembles the operations tree for the atlas-ops image in `outDir`: the
 * operator CLIs, the import closure they reach (resolved from the source
 * tree, every file checked against `opsImportAllowed`), the migrations and
 * grant files, and a flat node_modules with the production closure of
 * OPS_DEPENDENCIES. The staged tree is then walked again from the CLIs, so a
 * missing or escaping import fails the staging. No dist, sources, tests,
 * docs, workspace or catalog data, package manager files or dev
 * dependencies are copied. Requires a complete `pnpm build:managed` (the
 * content engine must come from the same build as the runtime image).
 */
export async function stageManagedOps({ outDir, from = root } = {}) {
  if (!outDir) throw new Error("Managed ops output directory is required");
  const output = resolve(outDir);
  const source = resolve(from);
  await assertSafeRuntimeOutput(output, source);
  const manifest = JSON.parse(
    await readFile(join(source, "package.json"), "utf8"),
  );
  for (const name of OPS_DEPENDENCIES)
    if (!manifest.dependencies?.[name])
      throw new Error(
        `Managed ops dependency must be a production dependency: ${name}`,
      );
  const marker = JSON.parse(
    await readFile(join(source, "dist/.atlas-managed-build.json"), "utf8"),
  );
  if (marker?.version !== 1 || marker?.mode !== "managed")
    throw new Error("Managed ops requires a complete pnpm build:managed");
  const reached = await runtimeImportGraph(source, OPS_SCRIPTS);
  const outside = reached.files.filter((file) => !opsImportAllowed(file));
  if (outside.length)
    throw new Error(
      `Managed ops CLIs import files outside the ops allowlist: ${outside.join(", ")}`,
    );
  await rm(output, { recursive: true, force: true });
  await mkdir(output, { recursive: true });
  const copy = async (file) => {
    await mkdir(dirname(join(output, file)), { recursive: true });
    await cp(join(source, file), join(output, file));
  };
  for (const file of reached.files) await stageModule(source, output, file);
  const data = [];
  for (const { directory, pattern } of OPS_DATA_FILES) {
    const entries = await readdir(join(source, directory), {
      withFileTypes: true,
    });
    const files = entries.filter((entry) => pattern.test(entry.name));
    const stray = entries.filter(
      (entry) => !entry.isFile() || !pattern.test(entry.name),
    );
    if (stray.length || !files.length)
      throw new Error(
        `Managed ops data directory ${directory} must hold only its numbered files`,
      );
    for (const entry of files) {
      await copy(`${directory}/${entry.name}`);
      data.push(`${directory}/${entry.name}`);
    }
  }
  // Proof that the staged tree is self-contained.
  const graph = await runtimeImportGraph(output, OPS_SCRIPTS);
  const unexpected = graph.packages.filter(
    (name) => !OPS_DEPENDENCIES.includes(name),
  );
  if (unexpected.length)
    throw new Error(
      `Managed ops CLIs import undeclared packages: ${unexpected.join(", ")}`,
    );
  const packages = await runtimePackageClosure(OPS_DEPENDENCIES, {
    from: source,
  });
  await stageRuntimePackages(packages, output);
  return {
    files: graph.files,
    data: data.sort(),
    packages: packages.map(({ name, version }) => `${name}@${version}`),
  };
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  const stage = process.argv.indexOf("--stage-runtime");
  const ops = process.argv.indexOf("--stage-ops");
  if (stage !== -1) {
    const result = await stageManagedRuntime({
      outDir: process.argv[stage + 1],
    });
    console.log(JSON.stringify({ runtimePackages: result.packages }));
  } else if (ops !== -1) {
    const result = await stageManagedOps({ outDir: process.argv[ops + 1] });
    console.log(
      JSON.stringify({
        opsFiles: result.files.length + result.data.length,
        opsPackages: result.packages,
      }),
    );
  } else await buildManaged();
}
