/**
 * DG-286 M6b (acceptance check 15): one icon registry. Every asset kind's icon comes from
 * `src/managed/asset-kinds.ts` (`kindIcon`), and so does every reference that is no asset kind
 * (`referenceIcon`: a story, a section, a web address, a diagram element, an Atlas item not yet
 * read). The reference picker, the document editor's media cards, the link layer's generic
 * icon and the element modal's links list read it; none keeps a map of its own.
 *
 * - Source guard: no file but the registry keys an icon map by a document or reference kind,
 *   and the maps the adopters used to keep are gone by name.
 * - Behaviour: each adopter's icon is the registry's, kind by kind; the reference icons are not
 *   any asset kind's.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { server } from "./helpers/links-dom.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const registry = await load("managed/asset-kinds.ts");
const { kindIcon, referenceIcon, ASSET_KIND_IDS, REFERENCE_KIND_IDS } =
  registry;

const REGISTRY = "src/managed/asset-kinds.ts";

function sources(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sources(path, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}

test("no file but the registry keys an icon map by a document or reference kind", () => {
  const ICON_MAP =
    /Record<\s*(?:DocumentKind|ReferenceKind|ReferenceOnlyKind)\s*,\s*(?:LucideIcon|ReactNode|ComponentType)/;
  const offenders = sources(join(root, "src"))
    .map((path) => relative(root, path).split("\\").join("/"))
    .filter((path) => path !== REGISTRY)
    .filter((path) => ICON_MAP.test(readFileSync(join(root, path), "utf8")));
  assert.deepEqual(offenders, []);
  // The maps the adopters kept before, by name.
  const banned = {
    "src/managed/reference-picker/reference-picker-dialog.tsx": [
      "DETAIL_ICON",
      "function resultIcon",
    ],
    "src/document-editor/media-editor.tsx": ["KIND_ICONS"],
    "src/interaction/element-links-field.tsx": ["function markOf"],
  };
  for (const [path, names] of Object.entries(banned)) {
    const text = readFileSync(join(root, path), "utf8");
    for (const name of names)
      assert.ok(!text.includes(name), `${path} keeps ${name}`);
  }
});

test("the reference icons are the registry's, and none is an asset kind's", () => {
  assert.deepEqual([...REFERENCE_KIND_IDS].sort(), [
    "atlas",
    "element",
    "section",
    "story",
    "web",
  ]);
  const assetIcons = new Set(ASSET_KIND_IDS.map((kind) => kindIcon(kind)));
  for (const kind of REFERENCE_KIND_IDS) {
    assert.equal(typeof referenceIcon(kind), "object", kind);
    assert.ok(
      !assetIcons.has(referenceIcon(kind)),
      `${kind} is not an asset icon`,
    );
  }
  assert.equal(
    new Set(REFERENCE_KIND_IDS.map((kind) => referenceIcon(kind))).size,
    REFERENCE_KIND_IDS.length,
    "each reference kind has its own icon",
  );
});

test("the picker, the media cards, the link layer and the links list draw the registry's icons", async () => {
  const { pickIcon } = await load(
    "managed/reference-picker/reference-picker-dialog.tsx",
  );
  for (const kind of ASSET_KIND_IDS) {
    assert.equal(pickIcon({ source: "workspace", kind }), kindIcon(kind), kind);
    assert.equal(
      pickIcon({ source: "catalog", kind }),
      kindIcon("catalog-entry"),
      `a catalog part (${kind})`,
    );
  }

  const { referenceKindIcon } = await load("document-editor/media-editor.tsx");
  assert.equal(referenceKindIcon("image"), kindIcon("image"));
  assert.equal(referenceKindIcon("diagram"), kindIcon("diagram"));
  assert.equal(referenceKindIcon("diagram", true), kindIcon("component"));
  assert.equal(referenceKindIcon("catalog"), kindIcon("catalog-entry"));
  assert.equal(referenceKindIcon("include"), kindIcon("doc"));
  assert.equal(referenceKindIcon("story"), referenceIcon("story"));
  assert.equal(referenceKindIcon("element"), referenceIcon("element"));

  const { ATLAS_LINK_ICON } = await load("links/atlas-target.ts");
  assert.equal(ATLAS_LINK_ICON, referenceIcon("atlas"));

  const { linkIcon } = await load("interaction/element-link-items.tsx");
  const id = "00000000-0000-4000-8000-000000008600";
  assert.equal(
    linkIcon({ kind: "web", url: "https://a.example/" }),
    referenceIcon("web"),
  );
  assert.equal(linkIcon({ kind: "story", id }), referenceIcon("story"));
  assert.equal(
    linkIcon({ kind: "section", id, section: "setup" }),
    referenceIcon("section"),
  );
  assert.equal(
    linkIcon({ kind: "asset", id }, undefined),
    referenceIcon("atlas"),
  );
  for (const kind of ASSET_KIND_IDS)
    assert.equal(linkIcon({ kind: "asset", id }, kind), kindIcon(kind), kind);
});
