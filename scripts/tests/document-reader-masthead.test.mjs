/**
 * DG-373 (RS-33 contract 3 §2 and §3 "Reading time"): the masthead's rules against the RS-33
 * fixtures, every case: when the hero draws a picture (`masthead/hero-picture.cases.json`), the
 * references chip (`masthead/references-chip.cases.json`) and the reading time
 * (`outline/reading-time.cases.json`). The fixtures are the definition of done; they are generated
 * by `scripts/spikes/rs33/fixtures/gen.mjs` and never edited here.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;
const cases = (name) =>
  JSON.parse(
    readFileSync(`${root}tests/fixtures/document-reader/${name}`, "utf8"),
  );

const { heroPicture, HERO_PICTURE_MIN } = await load(
  "src/managed/document-web/hero-picture.ts",
);
const { referencesChip } = await load(
  "src/managed/document-web/references-chip.ts",
);
const { readingMinutes, minutesLeft, bodyWords } = await load(
  "src/managed/document-web/reading-time.ts",
);

test("heroPicture: every case of masthead/hero-picture.cases.json", () => {
  const all = cases("masthead/hero-picture.cases.json");
  assert.ok(all.length >= 8);
  for (const c of all) assert.deepEqual(heroPicture(c.art), c.expected, c.name);
  // The box is the wide track (608 + 40 + 280) at 16:7, at 1.5x.
  assert.deepEqual({ ...HERO_PICTURE_MIN }, { width: 1392, height: 609 });
});

test("referencesChip: every case of masthead/references-chip.cases.json", () => {
  const all = cases("masthead/references-chip.cases.json");
  assert.ok(all.length >= 6);
  for (const c of all)
    assert.deepEqual(referencesChip(c.embeds), c.expected, c.name);
});

test("readingMinutes and minutesLeft: every case of outline/reading-time.cases.json", () => {
  const all = cases("outline/reading-time.cases.json");
  assert.ok(all.length >= 8);
  for (const c of all) {
    const name = `${c.words} words at ${c.progress}`;
    assert.equal(readingMinutes(c.words), c.minutes, name);
    assert.equal(minutesLeft(c.words, c.progress), c.left, name);
  }
});

test("bodyWords: the body's own words, without front matter, code, directive syntax or guidance", () => {
  const text = [
    "---",
    "title: Front matter words are not counted",
    "kind: solution-design",
    "---",
    "# One two",
    "",
    "Three four five.",
    "",
    "```js",
    "const not = counted;",
    "```",
    "",
    ":::band{tone=dark}",
    ":::lead",
    "Six seven.",
    ":::",
    ":::",
    "",
    ":::guidance",
    "Hidden guidance words.",
    ":::",
    "",
    '::diagram{ref="ws/00000000-0000-4000-8000-000000000001" title="Not words"}',
    "",
    "<!-- a comment -->",
    "- eight",
    "- `nine`",
    "",
  ].join("\n");
  assert.equal(bodyWords(text), 9);
  assert.equal(bodyWords(""), 0);
});

test("reading time counts an included document's words (contract 3 §3)", async () => {
  const { countedIncludes, includedWords } = await load(
    "src/managed/document-web/include-words.ts",
  );
  const part = { documentId: "d-2", revisionId: "r-2", publicationId: null };
  const include = {
    offset: 0,
    directive: "include",
    state: "published",
    part,
    attributes: {},
  };
  const own = "---\ntitle: T\n---\n::include{ref=ws/d-2}\n\nShort body.\n";
  const included = `---\ntitle: Included\n---\n${"word ".repeat(460)}\n`;
  // Only a resolved whole include with a part is read; an embed is not an include.
  assert.deepEqual(
    countedIncludes([include, { ...include, directive: "diagram" }]),
    [include],
  );
  const added = includedWords([include], (p) =>
    p === part ? included : undefined,
  );
  assert.equal(added, 460);
  assert.ok(
    readingMinutes(bodyWords(own) + added) > readingMinutes(bodyWords(own)),
    "the minutes rise with the included words",
  );
  // An include not read yet adds nothing (yet).
  assert.equal(
    includedWords([include], () => undefined),
    0,
  );
});

test("the masthead's text starts on the body's line and its picture stays inside the 400 px cap, never cropped", () => {
  const css = readFileSync(
    `${root}src/managed/document-web/web-masthead.css`,
    "utf8",
  ).replace(/\/\*[\s\S]*?\*\//g, "");
  const masthead =
    '.atlas-web-hero[data-position="main"][data-variant="masthead"]';
  // Wide track: a masthead with a picture is two columns, the picture beside the text.
  assert.match(
    css,
    /@container atlas-web \(width >= 40rem\) \{\s*\[data-presentation="web"\]\s*\.atlas-web-hero\[data-position="main"\]\[data-variant="masthead"\]:has\(\s*> \[data-part="picture"\]\s*\) \{[^}]*grid-template-columns:/,
  );
  const rule = (selector) => {
    const at = css.indexOf(selector);
    assert.ok(at >= 0, selector);
    return css.slice(at, css.indexOf("}", at));
  };
  // Its text starts on the body's start line: the hero's base rule centres its items, so the
  // masthead's column stretches them across the track instead (walk: 16 px and 65 px inside).
  const base = rule(`[data-presentation="web"]\n  ${masthead} {`);
  assert.match(base, /display: flex;/);
  assert.match(base, /align-items: stretch;/);
  const box = rule(`${masthead}\n  [data-part="picture"] {`);
  assert.match(box, /max-block-size: 16rem/);
  const image = rule(`${masthead}\n  [data-part="picture"]\n  img {`);
  assert.match(image, /max-height: 16rem/);
  assert.match(image, /height: auto/);
  assert.match(image, /object-fit: contain/);
  // Never stretched or cropped into a box of another shape.
  assert.doesNotMatch(css, /object-fit:\s*(?:cover|fill)/);
  assert.doesNotMatch(box, /aspect-ratio/);
});

test("Copy Markdown builds the export's flattened text and writes no export record (owner decision 2026-11-21)", async () => {
  const { buildMarkdownCopy } = await load(
    "src/managed/document-web/copy-markdown.ts",
  );
  const part = (n, status) => ({
    directive: n,
    name: status === "published" ? "diagram" : "include",
    reference: `ws/00000000-0000-4000-8000-0000000000${10 + n}`,
    status,
    ...(status === "published"
      ? {
          target: {
            documentId: `00000000-0000-4000-8000-0000000000${10 + n}`,
            kind: "diagram",
            title: "Part",
            revisionId: `00000000-0000-4000-8000-0000000000${20 + n}`,
            publicationId: `00000000-0000-4000-8000-0000000000${30 + n}`,
          },
        }
      : {}),
  });
  const run = async (embeds, confirm = true) => {
    const log = [];
    const deps = {
      async readReferences() {
        log.push("read-references");
        return { embeds, changedSinceApproval: 0 };
      },
      async createRecord() {
        log.push("record");
        return { id: "r" };
      },
      async confirmRestricted() {
        log.push("warning");
        return confirm;
      },
      stillShown: () => true,
      async buildMarkdown(input) {
        log.push(`build-markdown ${input.audience}`);
        return {
          blob: new Blob(["zip"]),
          fileName: "design.zip",
          markdown: "# Flat\n",
        };
      },
      saveBlob() {
        log.push("save");
      },
      async print() {
        log.push("print");
      },
    };
    const copied = await buildMarkdownCopy(
      {
        documentId: "00000000-0000-4000-8000-000000000001",
        name: "Design",
        ownerName: null,
        view: { revisionId: "r-1", partsView: "live" },
        references: { embeds, changedSinceApproval: 0 },
        text: "---\naudience: internal\n---\n# Body\n",
      },
      deps,
    );
    return { ...copied, log };
  };
  const plain = await run([part(1, "published")]);
  assert.equal(plain.outcome.kind, "saved", JSON.stringify(plain));
  assert.equal(plain.markdown, "# Flat\n");
  // The export's own builder, at the document's audience; no record, no file.
  assert.deepEqual(plain.log, ["build-markdown internal"]);
  // A restricted part still asks first, as the export does; declined, nothing is copied.
  const restricted = await run([part(1, "restricted")]);
  assert.deepEqual(restricted.log, ["warning", "build-markdown internal"]);
  assert.equal(restricted.markdown, "# Flat\n");
  const declined = await run([part(1, "restricted")], false);
  assert.equal(declined.outcome.kind, "cancelled");
  assert.equal(declined.markdown, null);
  assert.ok(!declined.log.includes("record"));
});
