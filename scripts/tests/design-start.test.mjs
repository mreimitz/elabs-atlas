/**
 * DG-548: the texts of an empty theme package and of a package or design copied under a new name.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  copiedDesignText,
  copiedNames,
  copiedPackageTexts,
  newPackageTexts,
  tooLongName,
} from "../../server/managed/design-start.mjs";
import { parsePackage } from "../../server/managed/design-packages.mjs";
import { parseDocumentDesign } from "../../server/managed/document-design.mjs";
import { buildPreview } from "../../server/managed/story-preview.mjs";
import { parseTemplate } from "../../server/managed/story-template.mjs";
import { newStoryDesignText } from "../../server/managed/story-template-start.mjs";
import { parseTheme } from "../../server/managed/theme.mjs";

const PARSE = {
  theme: (text) => parseTheme(text, { lookup: () => null }),
  "story-template": parseTemplate,
  "document-design": parseDocumentDesign,
};

test("an empty package names a valid theme, story design and document design on it", () => {
  const { text, members } = newPackageTexts({
    name: "acme",
    label: "Acme: 2027",
  });
  const { manifest, diagnostics } = parsePackage(text);
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(manifest, {
    package: "acme",
    label: "Acme: 2027",
    version: "1.0.0",
    theme: "acme",
    "theme-version": "1.0.0",
    "story-designs": { acme: "1.0.0" },
    "document-designs": { acme: "1.0.0" },
  });
  assert.deepEqual(
    members.map((m) => m.kind),
    ["theme", "story-template", "document-design"],
  );
  const parsed = members.map((m) => PARSE[m.kind](m.text));
  for (const p of parsed) assert.deepEqual(p.diagnostics, []);
  assert.equal(parsed[0].manifest.extends, "base");
  assert.equal(parsed[1].manifest.theme, "acme");
  assert.equal(parsed[2].manifest.theme, "acme");
});

test("an empty story design draws a slide of every layout without a finding", () => {
  const { manifest } = parseTemplate(
    newStoryDesignText({ name: "acme", label: "Acme" }),
  );
  const { slides, diagnostics } = buildPreview(manifest);
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(
    new Set(slides.filter((s) => s.kind === "layout").map((s) => s.layout)),
    new Set(Object.keys(manifest.layouts)),
  );
  for (const slide of slides) assert.doesNotMatch(slide.html, /design\//);
});

const NOTES = `# Ours, do not lose this line.
design: "house-notes" # the name
version: 2.3.1
theme: house
theme-version: 3.1.0   # pinned
family: plain
label: 'Notes'
overrides:
  document: { heading-2: "#112233" } # kept
`;

test("a design copied under a new name keeps every other line as written", () => {
  const text = copiedDesignText("document-design", NOTES, {
    name: "acme-notes",
    label: "Acme: notes",
  });
  assert.equal(
    text,
    NOTES.replace('"house-notes"', "acme-notes")
      .replace("2.3.1", "1.0.0")
      .replace("'Notes'", '"Acme: notes"'),
  );
});

test("a copied design follows its copied theme and drops the old version's pin", () => {
  const text = copiedDesignText("document-design", NOTES, {
    name: "acme-notes",
    label: "Acme",
    theme: { from: "house", to: "acme" },
  });
  const { manifest, diagnostics } = parseDocumentDesign(text);
  assert.deepEqual(diagnostics, []);
  assert.equal(manifest.theme, "acme");
  assert.equal(Object.hasOwn(manifest, "theme-version"), false);
  assert.match(text, /# Ours, do not lose this line\./);
  assert.match(text, /# kept/);
  // Another theme than the copied one stays, with its pin.
  const other = copiedDesignText("document-design", NOTES, {
    name: "acme-notes",
    label: "Acme",
    theme: { from: "corporate", to: "acme" },
  });
  assert.match(other, /theme: house\ntheme-version: 3\.1\.0/);
});

test("a label is added where a design has none, and an alias or a block is replaced", () => {
  const bare = copiedDesignText(
    "theme",
    "theme: a\nversion: 1.2.0\nextends: base\n",
    {
      name: "b",
      label: "Bee",
    },
  );
  assert.equal(parseTheme(bare, { lookup: () => null }).manifest.label, "Bee");
  const alias = copiedDesignText(
    "document-design",
    "label: &n house\ndesign: *n\nversion: 1.2.0\ntheme: base\nfamily: plain\n",
    { name: "acme", label: "Acme" },
  );
  const { manifest } = parseDocumentDesign(alias);
  assert.deepEqual([manifest.design, manifest.label], ["acme", "Acme"]);
  const block = copiedDesignText(
    "theme",
    "theme: a\nlabel: >-\n  folded\n  label\nversion: 1.2.0\nextends: base\n",
    { name: "b", label: "Bee" },
  );
  assert.equal(parseTheme(block, { lookup: () => null }).manifest.label, "Bee");
  assert.equal(copiedDesignText("theme", "theme: [", { name: "b" }), null);
});

test("the designs of a copied package take names of their own", () => {
  const members = [
    { kind: "theme", name: "corporate" },
    { kind: "story-template", name: "house" },
    { kind: "document-design", name: "house" },
    { kind: "document-design", name: "house-notes" },
    { kind: "document-design", name: "notes" },
    { kind: "document-design", name: "whitepaper" },
  ];
  const names = copiedNames(members, { was: "house", name: "acme" });
  assert.deepEqual(
    names.map((n) => [n.kind, n.was, n.name]),
    [
      ["theme", "corporate", "acme"],
      ["story-template", "house", "acme"],
      ["document-design", "house", "acme"],
      ["document-design", "house-notes", "acme-notes"],
      ["document-design", "notes", "acme-notes-2"],
      ["document-design", "whitepaper", "acme-whitepaper"],
    ],
  );
  assert.equal(tooLongName(names), null);
  assert.equal(
    tooLongName(
      copiedNames([{ kind: "story-template", name: "x".repeat(60) }], {
        was: "house",
        name: "acme",
      }),
    ),
    `acme-${"x".repeat(60)}`,
  );
});

test("a copied package names its copied designs at their first version", () => {
  const manifest = {
    package: "house",
    label: "House",
    description: "Ours",
    version: "4.2.0",
    theme: "house",
    "theme-version": "3.1.0",
    "story-designs": { house: "2.0.0" },
    "document-designs": { "house-notes": "2.3.1" },
  };
  const texts = new Map([
    [
      "theme\u0000house",
      "theme: house\nversion: 3.1.0\nextends: base\nlabel: House\n",
    ],
    [
      "story-template\u0000house",
      newStoryDesignText({
        name: "house",
        label: "House slides",
        theme: "house",
      }),
    ],
    ["document-design\u0000house-notes", NOTES],
  ]);
  const copy = copiedPackageTexts(manifest, texts, {
    name: "acme",
    label: "Acme",
  });
  assert.deepEqual(copy.failed, []);
  assert.deepEqual(parsePackage(copy.text).manifest, {
    package: "acme",
    label: "Acme",
    description: "Ours",
    version: "1.0.0",
    theme: "acme",
    "theme-version": "1.0.0",
    "story-designs": { acme: "1.0.0" },
    "document-designs": { "acme-notes": "1.0.0" },
  });
  assert.deepEqual(
    copy.members.map((m) => [m.name, m.title]),
    [
      ["acme", "Acme (theme)"],
      ["acme", "Acme (story design)"],
      ["acme-notes", "Notes (Acme)"],
    ],
  );
  for (const m of copy.members) {
    const { manifest: made, diagnostics } = PARSE[m.kind](m.text);
    assert.deepEqual(diagnostics, [], m.kind);
    assert.equal(made.version, "1.0.0");
    if (m.kind !== "theme") assert.equal(made.theme, "acme");
  }
  texts.delete("document-design\u0000house-notes");
  assert.deepEqual(
    copiedPackageTexts(manifest, texts, { name: "acme", label: "Acme" }).failed,
    ["house-notes"],
  );
});
