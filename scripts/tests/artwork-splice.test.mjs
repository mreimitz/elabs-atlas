/**
 * DG-328: the theme artwork splice (src/spec/artwork-splice.mjs). Every case compares the whole
 * output byte for byte, so a change outside the intended span (comments, quoting, order, line
 * endings) fails.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ADDED_ARTWORK_DEFAULTS,
  addArtworkPiece,
  artworkSlug,
  readArtworkPiece,
  replaceArtworkImage,
  retireArtworkPiece,
  unretireArtworkPiece,
} from "../../src/spec/artwork-splice.mjs";
import { designSlugFromName } from "../../server/managed/design-change-services.mjs";
import { parse } from "yaml";
import { mergeThemeLayers } from "../../src/spec/theme-resolution.mjs";

const A = `sha256:${"a".repeat(64)}`;
const B = `sha256:${"b".repeat(64)}`;
const C = `sha256:${"c".repeat(64)}`;

const BASE = [
  "# Corporate theme — hand edited",
  "name: Corporate",
  "logos:",
  "  primary: logo.svg # the wide mark",
  "artwork:",
  "  # Waves sit behind the title",
  "  waves:",
  `    image: '${A}' # keep quoted`,
  "    format: svg",
  "    label: Waves",
  "  dots: null # retired from the parent",
  "slide:",
  "  title: { size: 40 }",
  "",
].join("\n");

const expectDiff = (before, result, from, removed, inserted) => {
  assert.equal(result.ok, true, result.detail);
  assert.equal(
    result.text,
    before.slice(0, from) + inserted + before.slice(from + removed.length),
  );
  assert.equal(before.slice(from, from + removed.length), removed);
};

test("artworkSlug lowercases the name's words and joins them with hyphens, as the server does", () => {
  for (const name of [
    "Blue Waves",
    "  Örtlich — Grün  ",
    "Logo_2 (Final)",
    "x".repeat(90),
    `${"ab-".repeat(30)}c`,
    "???",
    "",
  ])
    assert.equal(artworkSlug(name), designSlugFromName(name), name);
  assert.equal(artworkSlug("Blue Waves"), "blue-waves");
  assert.equal(artworkSlug("???"), null);
});

test("add writes one new piece with the add defaults and leaves every other byte", () => {
  const result = addArtworkPiece(BASE, {
    name: "Blue Waves",
    image: B,
    format: "png",
    read: null,
  });
  const inserted = [
    "  blue-waves:",
    `    image: ${B}`,
    "    format: png",
    "    label: Blue Waves",
    "    family: background",
    "    anchor: top-right",
    "    bleed: false",
    "    size: 0.4",
    "    tone: light",
    "",
  ].join("\n");
  const at = BASE.indexOf("slide:");
  expectDiff(BASE, result, at, "", inserted);
  assert.equal(result.slug, "blue-waves");
  assert.deepEqual(result.span, { from: at, to: at + inserted.length });
  assert.deepEqual(readArtworkPiece(result.text, "blue-waves").value, {
    image: B,
    format: "png",
    label: "Blue Waves",
    ...ADDED_ARTWORK_DEFAULTS,
  });
});

test("DG-551: a kind is written after the format, and a replace writes one only when given", () => {
  const added = addArtworkPiece(BASE, {
    name: "Skyline",
    image: B,
    format: "jpeg",
    kind: "background",
    read: null,
  });
  assert.equal(added.ok, true, added.detail);
  assert.ok(
    added.text.includes(
      `  skyline:\n    image: ${B}\n    format: jpeg\n    kind: background\n    label: Skyline\n`,
    ),
  );
  const read = readArtworkPiece(BASE, "waves").value;
  const replaced = replaceArtworkImage(BASE, {
    slug: "waves",
    image: C,
    format: "webp",
    kind: "photo",
    read,
  });
  assert.equal(replaced.ok, true, replaced.detail);
  assert.deepEqual(readArtworkPiece(replaced.text, "waves").value, {
    ...read,
    image: C,
    format: "webp",
    kind: "photo",
  });
  for (const wrong of [
    { format: "gif" },
    { kind: "wallpaper" },
    { kind: null },
  ])
    for (const refused of [
      addArtworkPiece(BASE, {
        name: "Skyline",
        image: B,
        format: "jpeg",
        read: null,
        ...wrong,
      }),
      replaceArtworkImage(BASE, {
        slug: "waves",
        image: C,
        format: "jpeg",
        read,
        ...wrong,
      }),
    ])
      assert.equal(refused.reason, "invalid", JSON.stringify(wrong));
});

test("add creates the artwork group after logos when the theme has none", () => {
  const text = "name: T\nlogos:\n  primary: a.svg\nslide:\n  x: 1\n";
  const result = addArtworkPiece(text, {
    name: "Mark",
    image: A,
    format: "svg",
    read: undefined,
  });
  assert.equal(result.ok, true, result.detail);
  assert.equal(
    result.text,
    [
      "name: T",
      "logos:",
      "  primary: a.svg",
      "artwork:",
      "  mark:",
      `    image: ${A}`,
      "    format: svg",
      "    label: Mark",
      "    family: background",
      "    anchor: top-right",
      "    bleed: false",
      "    size: 0.4",
      "    tone: light",
      "slide:",
      "  x: 1",
      "",
    ].join("\n"),
  );
});

test("add refuses a colliding slug: a piece, a retired piece, an inherited one", () => {
  for (const [name, inUse] of [
    ["Waves", []],
    ["DOTS", []],
    ["Grid", ["grid"]],
  ]) {
    const result = addArtworkPiece(BASE, {
      name,
      image: B,
      format: "svg",
      read: null,
      inUse,
    });
    assert.equal(result.ok, false, name);
    assert.equal(result.reason, "taken", name);
  }
  assert.equal(
    addArtworkPiece(BASE, { name: "!!", image: B, format: "svg", read: null })
      .reason,
    "invalid",
  );
  assert.equal(
    addArtworkPiece(BASE, {
      name: "New",
      image: "sha256:xyz",
      format: "svg",
      read: null,
    }).reason,
    "invalid",
  );
  assert.equal(
    addArtworkPiece(BASE, { name: "New", image: B, format: "gif", read: null })
      .reason,
    "invalid",
  );
  assert.equal(
    addArtworkPiece(BASE, { name: "New", image: B, format: "svg" }).reason,
    "invalid",
  );
});

test("replace changes only the image and format values; the quote style and comment stay", () => {
  const read = readArtworkPiece(BASE, "waves").value;
  const result = replaceArtworkImage(BASE, {
    slug: "waves",
    image: C,
    format: "png",
    read,
  });
  assert.equal(result.ok, true, result.detail);
  assert.equal(
    result.text,
    BASE.replace(`'${A}' # keep quoted`, `'${C}' # keep quoted`).replace(
      "    format: svg",
      "    format: png",
    ),
  );
  assert.equal(
    replaceArtworkImage(BASE, {
      slug: "waves",
      image: C,
      format: "png",
      read: { ...read, label: "Other" },
    }).reason,
    "changed",
  );
  assert.equal(
    replaceArtworkImage(BASE, {
      slug: "dots",
      image: C,
      format: "png",
      read: null,
    }).reason,
    "invalid",
  );
});

test("retire turns a piece into null and keeps the comment before it", () => {
  const read = readArtworkPiece(BASE, "waves").value;
  const result = retireArtworkPiece(BASE, { slug: "waves", read });
  const removed = [
    "",
    `    image: '${A}' # keep quoted`,
    "    format: svg",
    "    label: Waves",
  ].join("\n");
  expectDiff(BASE, result, BASE.indexOf("  waves:") + 8, removed, " null");
  assert.equal(readArtworkPiece(result.text, "waves").value, null);
  assert.equal(
    retireArtworkPiece(BASE, { slug: "waves", read: null }).reason,
    "changed",
  );
});

test("retire writes slug: null for an inherited piece the text does not hold", () => {
  const result = retireArtworkPiece(BASE, { slug: "grid", read: undefined });
  const at = BASE.indexOf("slide:");
  expectDiff(BASE, result, at, "", "  grid: null\n");
  const plain = "name: T\n";
  assert.equal(
    retireArtworkPiece(plain, { slug: "grid", read: null }).text,
    "name: T\nartwork:\n  grid: null\n",
  );
});

test("retire of an already retired piece changes nothing", () => {
  const result = retireArtworkPiece(BASE, { slug: "dots", read: null });
  assert.equal(result.ok, true);
  assert.equal(result.text, BASE);
});

test("un-retire without a piece removes the null entry so the slug inherits again", () => {
  const result = unretireArtworkPiece(BASE, { slug: "dots", read: null });
  expectDiff(
    BASE,
    result,
    BASE.indexOf("  dots:"),
    "  dots: null # retired from the parent\n",
    "",
  );
});

test("un-retire with a piece restores the mapping in place of null; the comment stays", () => {
  const retired = retireArtworkPiece(BASE, {
    slug: "waves",
    read: readArtworkPiece(BASE, "waves").value,
  }).text;
  const result = unretireArtworkPiece(retired, {
    slug: "waves",
    read: null,
    piece: { image: A, format: "svg", label: "Waves" },
  });
  assert.equal(result.ok, true, result.detail);
  // Retiring dropped the piece's own lines (their quoting and comment); every other byte is the
  // original text.
  assert.equal(result.text, BASE.replace(`'${A}' # keep quoted`, A));
  const dots = unretireArtworkPiece(BASE, {
    slug: "dots",
    read: null,
    piece: { image: B, format: "png", label: "Dots: blue" },
  });
  assert.equal(
    dots.text,
    BASE.replace(
      "  dots: null # retired from the parent",
      [
        "  dots:",
        `    image: ${B}`,
        "    format: png",
        '    label: "Dots: blue" # retired from the parent',
      ].join("\n"),
    ),
  );
  assert.equal(
    unretireArtworkPiece(BASE, { slug: "waves", read: null }).reason,
    "changed",
  );
});

test("un-retire inside a flow mapping writes a flow piece", () => {
  const text = "name: T\nartwork: { a: null, b: null }\n";
  const result = unretireArtworkPiece(text, {
    slug: "a",
    read: null,
    piece: { image: A, format: "svg" },
  });
  assert.equal(result.ok, true, result.detail);
  assert.equal(
    result.text,
    `name: T\nartwork: { a: { image: ${A}, format: svg }, b: null }\n`,
  );
});

test("CRLF text keeps its line endings", () => {
  const crlf = BASE.replace(/\n/g, "\r\n");
  const added = addArtworkPiece(crlf, {
    name: "New",
    image: B,
    format: "svg",
    read: null,
  });
  assert.equal(added.ok, true, added.detail);
  assert.equal(added.text.replace(/\r\n/g, "").includes("\n"), false);
  const back = unretireArtworkPiece(crlf, {
    slug: "dots",
    read: null,
    piece: { image: B, format: "svg" },
  });
  assert.equal(back.ok, true, back.detail);
  assert.equal(back.text.replace(/\r\n/g, "").includes("\n"), false);
});

test("text that does not parse, or artwork that is no mapping, is refused untouched", () => {
  assert.equal(
    retireArtworkPiece("a: [", { slug: "x", read: null }).reason,
    "invalid",
  );
  assert.equal(
    addArtworkPiece("artwork: [1]\n", {
      name: "X",
      image: A,
      format: "svg",
      read: null,
    }).reason,
    "source-only",
  );
});

test("a splice that would change more than its target is refused untouched (the final parse check)", () => {
  // The piece redefines the anchor `after` aliases; retiring the piece removes that definition,
  // so `after` would silently fall back to `first`'s value. Only the final parse check sees it.
  const text = `name: T\nfirst: &tone light\nartwork:\n  logo:\n    image: ${A}\n    format: svg\n    tone: &tone dark\nafter: *tone\n`;
  const read = readArtworkPiece(text, "logo");
  assert.equal(read.ok, true);
  const result = retireArtworkPiece(text, { slug: "logo", read: read.value });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "source-only");
  assert.equal(result.detail, "the splice would change more than its target");
  assert.equal("text" in result, false);
});

test("a retired inherited piece resolves to null, so the theme stack draws nothing for it", () => {
  const parent = parse(BASE);
  const child = "name: Child\n";
  const retired = retireArtworkPiece(child, { slug: "waves", read: null });
  assert.equal(retired.ok, true, retired.detail);
  const before = mergeThemeLayers([
    { origin: "child", layer: parse(child) },
    { origin: "parent", layer: parent },
  ]);
  assert.equal(before.artwork.waves.image, A);
  const after = mergeThemeLayers([
    { origin: "child", layer: parse(retired.text) },
    { origin: "parent", layer: parent },
  ]);
  assert.equal(after.artwork.waves, null);
  assert.equal(after.origin.artwork.waves, "child");
  const back = unretireArtworkPiece(retired.text, {
    slug: "waves",
    read: null,
  });
  assert.equal(back.text, child);
  assert.equal(
    mergeThemeLayers([
      { origin: "child", layer: parse(back.text) },
      { origin: "parent", layer: parent },
    ]).artwork.waves.image,
    A,
  );
});
