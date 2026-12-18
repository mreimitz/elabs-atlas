/**
 * DG-547 (theme package, commit 1): every reader of a design pin (`template-version:` on a
 * story, `design-version:` on a document) also reads the theme package pin
 * (`package-version:`). A reader that ignored it would resolve a package-pinned story or
 * document as though it followed the latest version.
 *
 * Two halves:
 * - a scan of `server/` and `src/`: a file that reads either legacy pin key reads
 *   `package-version` too, unless it only writes the legacy key (listed below, with why);
 * - the shared server and spec readers (`presentationFront`, `contentLinks`) return the package
 *   pin (the browser readers import extensionless modules Node cannot load, so the scan covers
 *   them).
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { presentationFront } from "../../server/managed/story-templates.mjs";
import { contentLinks } from "../../src/spec/theme-resolution.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

/**
 * Files that mention a legacy pin key without reading it from a story or document, so they
 * need no `package-version` read. Each says why. The writers a person's pin goes through
 * (`setFrontmatter`, a story built from a document) write `package-version:` and left this list.
 */
const NOT_READERS = new Map([
  [
    "server/managed/story-waiting.mjs",
    "names the version of the manifest in hand in a generated document nobody stores; a draft manifest is in no package version, so a package pin could not name it",
  ],
  [
    "server/managed/story-preview.mjs",
    "names the version of the manifest in hand in a generated preview source nobody stores; a draft manifest is in no package version, so a package pin could not name it",
  ],
]);

/** The readers the build plan names; each must read the package pin (directly or through
 * `presentationFront`, which does). */
const NAMED_READERS = [
  "server/managed/story-compile.mjs",
  "server/managed/story-resolution.mjs",
  "server/managed/source-selection.mjs",
  "server/managed/content-compatibility.mjs",
  "server/managed/story-templates.mjs",
  "src/spec/theme-resolution.mjs",
  "src/story-player/page/scene-sources.ts",
  "src/story-editor/template-load.ts",
  "src/managed/story-front-matter.ts",
];

/** A property read of a legacy pin key: `x["template-version"]`, `frontValue(t, "design-version")`. */
const LEGACY_READ =
  /\[\s*["'](?:template|design)-version["']\s*\]|frontValue\([^)]*["'](?:template|design)-version["']|\$\{key\}-version/;
const PACKAGE_READ = /["']package-version["']/;
/** Reads the pin through `presentationFront`, or (content-compatibility) hands the compiler the
 * package version the caller resolved, so story-compile checks the pin. */
const DELEGATES = /\bpresentationFront\s*\(|\bwithPackage\s*\(/;

function sources(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sources(path));
    else if (/\.(m?js|tsx?)$/.test(name) && !/\.test\.|\.d\.m?ts$/.test(name))
      out.push(path);
  }
  return out;
}

const scanned = [
  ...sources(join(root, "server")),
  ...sources(join(root, "src")),
].map((path) => ({
  file: relative(root, path),
  text: readFileSync(path, "utf8"),
}));

test("every file reading a legacy design pin also reads package-version", () => {
  const readers = scanned.filter(({ text }) => LEGACY_READ.test(text));
  assert.ok(readers.length >= 5, "the scan finds the pin readers");
  const ignoring = readers
    .filter(({ file }) => !NOT_READERS.has(file))
    .filter(({ text }) => !PACKAGE_READ.test(text))
    .map(({ file }) => file);
  assert.deepEqual(
    ignoring,
    [],
    "these read a legacy pin but ignore package-version",
  );
});

test("the files listed as writers still mention the legacy key (the list stays current)", () => {
  for (const file of NOT_READERS.keys()) {
    const found = scanned.find((s) => s.file === file);
    assert.ok(found, `${file} exists`);
    assert.match(found.text, /(?:template|design)-version/, file);
  }
});

test("every reader the build plan names reads package-version or delegates to one that does", () => {
  for (const file of NAMED_READERS) {
    const found = scanned.find((s) => s.file === file);
    assert.ok(found, `${file} exists`);
    assert.ok(
      PACKAGE_READ.test(found.text) || DELEGATES.test(found.text),
      `${file} ignores package-version`,
    );
  }
});

test("a document's design is read through its package by the pages and by the editor", () => {
  const text = (file) => scanned.find((s) => s.file === file).text;
  assert.match(
    text("src/managed/document-export/load-print-design.ts"),
    /loadDocumentDesign\(client, name, frontMatter, approval\)/,
  );
  const editor = text("src/managed/retired-artwork.ts");
  assert.match(
    editor,
    /\.loadDocumentDesign\(client, name, frontMatter, approval\)/,
  );
  // The editor reads again when either pin or the approval it reads (DG-326) changes.
  const key = editor.match(/const key = active\s*\?([\s\S]*?): null;/)[1];
  for (const pin of ["design-version", "package-version"])
    assert.ok(key.includes(`frontMatter?.["${pin}"]`), pin);
  assert.ok(key.includes("approvalKey"), "approval");
  // `loadPublishedDocumentDesign` and `loadDocumentTheme` know the design's own version only.
  assert.deepEqual(
    scanned
      .filter(({ text: source }) =>
        /\b(?:loadPublishedDocumentDesign|loadDocumentTheme)\(/.test(source),
      )
      .map(({ file }) => file),
    ["src/managed/document-export/designs/zones.ts"],
  );
});

const story = (extra) =>
  `---\nkind: deck\ntemplate: theme-a-deck\n${extra}title: T\n---\n# One\n`;

test("presentationFront returns the package pin, and a package pin alone pins", () => {
  assert.deepEqual(presentationFront(story("package-version: 2.1.0\n")), {
    name: "theme-a-deck",
    version: null,
    packageVersion: "2.1.0",
    pinned: true,
  });
  assert.deepEqual(presentationFront(story("template-version: 1.0.0\n")), {
    name: "theme-a-deck",
    version: "1.0.0",
    packageVersion: null,
    pinned: true,
  });
  assert.equal(presentationFront(story("")).pinned, false);
});

test("contentLinks carries the package pin for stories and documents", () => {
  const s = contentLinks("story", {
    template: "theme-a-deck",
    "package-version": "2.1.0",
  });
  assert.equal(s.design.name, "theme-a-deck");
  assert.equal(s.design.packagePin, "2.1.0");
  const d = contentLinks("document", {
    design: "theme-a-memo",
    "package-version": "3.0.0",
  });
  assert.equal(d.design.packagePin, "3.0.0");
  const legacy = contentLinks("document", {
    design: "theme-a-memo",
    "design-version": "1.2.0",
  });
  assert.equal(legacy.design.pin, "1.2.0");
  assert.equal(legacy.design.packagePin ?? null, null);
});
