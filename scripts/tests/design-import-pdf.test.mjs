/**
 * DG-609: a design system started from a PDF brand guide (server/managed/design-import-pdf.mjs),
 * on convert service answers built here (the shape convert-service-client.mjs checks). Pure: no
 * service, no network. Every value filled carries one check that says where it was found.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Worker } from "node:worker_threads";
import { DesignImportError } from "../../server/managed/design-import-common.mjs";
import {
  extractBrandGuide,
  MAX_LINE_CHARS,
  UNASSIGNED_ROLE_PREFIX,
} from "../../server/managed/design-import-pdf.mjs";
import {
  MAX_CONVERT_MARKDOWN_BYTES,
  MAX_CONVERT_PICTURES,
} from "../../server/managed/convert-service-client.mjs";

const pngBytes = (size, seed) => {
  const bytes = Buffer.alloc(size, seed);
  Buffer.from([0x89, 0x50, 0x4e, 0x47]).copy(bytes);
  return bytes;
};
const jpegBytes = (size, seed) => {
  const bytes = Buffer.alloc(size, seed);
  Buffer.from([0xff, 0xd8, 0xff]).copy(bytes);
  return bytes;
};

const MARKDOWN = [
  "# Example brand guide",
  "",
  "<!-- page 2 -->",
  "## Colour palette",
  "",
  "| Name | HEX | RGB |",
  "| --- | --- | --- |",
  "| Primary Green | #0A9646 | 10, 150, 70 |",
  "| Secondary Teal | #0A6482 | 10, 100, 130 |",
  "",
  "**Background**: #F0F2F4",
  "",
  "Text colour #28282C",
  "",
  "### Plum",
  "",
  "RGB 150, 90, 160",
  "",
  "### Sunset",
  "",
  "Sunset #FA0",
  "",
  "Repeated: #0a9646",
  "",
  "<!-- page 3 -->",
  "## Typography",
  "",
  "Headline font: Test Display Bold",
  "",
  "Body text: Test Sans — Regular, Medium",
  "",
  "## Logo",
  "",
  "![Primary logo](picture:logo-1)",
  "",
  "On dark grounds use the reversed logo.",
  "",
  "![Reversed logo](picture:logo-2)",
  "",
  "![Stretched logo, a misuse example](picture:logo-3)",
  "",
  "## Photography",
  "",
  "![Team photo](picture:photo-1)",
  "",
].join("\n");

function answer({ markdown = MARKDOWN, logoBytes = 64 } = {}) {
  return {
    contractVersion: 1,
    markdown,
    pictures: [
      {
        id: "logo-1",
        mediaType: "image/png",
        contentBase64: pngBytes(logoBytes, 1).toString("base64"),
        width: 20,
        height: 10,
      },
      // The client's checked answer carries bytes, not base64.
      {
        id: "logo-2",
        mediaType: "image/jpeg",
        bytes: jpegBytes(48, 2),
        width: 20,
        height: 10,
      },
      {
        id: "logo-3",
        mediaType: "image/png",
        contentBase64: pngBytes(32, 3).toString("base64"),
        width: 20,
        height: 10,
      },
      {
        id: "photo-1",
        mediaType: "image/png",
        contentBase64: pngBytes(32, 4).toString("base64"),
        width: 20,
        height: 10,
      },
    ],
    report: { pages: 4, tables: 1, figures: 4, uncertainPages: [] },
  };
}

test("pdf: HEX and RGB colours, named by their label words, roles guessed from them", () => {
  const { data } = extractBrandGuide(answer());
  assert.deepEqual(
    data.colours.map((c) => [c.role, c.label, c.light, c.dark]),
    [
      ["brand.accent", "Primary Green", "#0a9646", null],
      ["brand.accent-2", "Secondary Teal", "#0a6482", null],
      ["brand.surface", "Background", "#f0f2f4", null],
      ["brand.ink", "Text colour", "#28282c", null],
      [`${UNASSIGNED_ROLE_PREFIX}1`, "Plum", "#965aa0", null],
      [`${UNASSIGNED_ROLE_PREFIX}2`, "Sunset", "#ffaa00", null],
    ],
  );
});

test("pdf: an RGB value beside a HEX one is the same colour, not a second one", () => {
  const { data } = extractBrandGuide(answer());
  // The table's RGB column (10, 150, 70) carries no RGB word and the HEX stands beside it.
  assert.ok(
    !data.colours.some(
      (c) => c.light === "#0a9646" && c.role !== "brand.accent",
    ),
  );
  const near = extractBrandGuide({
    markdown: "## Palette\n\nOcean #0A9646\n\nRGB 10, 150, 71\n",
    pictures: [],
  });
  assert.equal(near.data.colours.length, 1);
});

test("pdf: typefaces next to font words, with their use and weights", () => {
  const { data } = extractBrandGuide(answer());
  assert.deepEqual(data.type, [
    {
      use: "Headings",
      family: "Test Display",
      weights: [{ weight: 700, style: "normal" }],
      embedding: "missing",
      licence: null,
    },
    {
      use: "Text",
      family: "Test Sans",
      weights: [
        { weight: 400, style: "normal" },
        { weight: 500, style: "normal" },
      ],
      embedding: "missing",
      licence: null,
    },
  ]);
  // Words that only look like names next to a font word are not families.
  const none = extractBrandGuide({
    markdown:
      "## Typography\n\n### Weights\n\n- Regular\n\nThe font is chosen for clarity.\n",
    pictures: [],
  });
  assert.deepEqual(none.data.type, []);
  assert.ok(none.problems.some((p) => /No typefaces/.test(p.message)));
});

test("pdf: logos near logo words, light and dark, the rest counted", () => {
  const { data, pictures, problems } = extractBrandGuide(answer());
  assert.deepEqual(data.logos.light, {
    slug: "logo-light",
    label: "Primary logo",
    format: "png",
  });
  assert.deepEqual(data.logos.dark, {
    slug: "logo-dark",
    label: "Reversed logo",
    format: "jpeg",
  });
  assert.deepEqual(
    pictures.map((p) => [p.slug, p.use, p.mediaType]),
    [
      ["logo-light", "logo-light", "image/png"],
      ["logo-dark", "logo-dark", "image/jpeg"],
    ],
  );
  assert.ok(pictures[1].bytes.equals(jpegBytes(48, 2)));
  assert.deepEqual(data.artwork, [], "the photograph is not near a logo word");
  assert.ok(
    problems.some(
      (p) =>
        p.line === null && /1 more logo picture was not taken/.test(p.message),
    ),
  );
});

test("pdf: every value carries exactly one check saying the page and section", () => {
  const { data, checks } = extractBrandGuide(answer());
  const filled = [
    ...data.colours.map((c) => `colours:${c.role}`),
    ...data.type.map((t) => `type:${t.use}`),
    ...["light", "dark"].filter((g) => data.logos[g]).map((g) => `logos:${g}`),
    ...data.artwork.map((a) => `artwork:${a.slug}`),
  ].sort();
  const marked = checks.map((c) => `${c.part}:${c.key}`).sort();
  assert.deepEqual(marked, filled);
  assert.equal(new Set(marked).size, marked.length);
  const from = (part, key) =>
    checks.find((c) => c.part === part && c.key === key).from;
  assert.equal(
    from("colours", "brand.accent"),
    'page 2, section "Colour palette"',
  );
  assert.equal(
    from("colours", `${UNASSIGNED_ROLE_PREFIX}1`),
    'page 2, section "Plum"',
  );
  assert.equal(from("type", "Headings"), 'page 3, section "Typography"');
  assert.equal(from("logos", "dark"), 'page 3, section "Logo"');
  // Without page markers, the section alone.
  const plain = extractBrandGuide({
    markdown: "## Palette\n\nOcean #0A9646\n",
    pictures: [],
  });
  assert.equal(plain.checks[0].from, 'section "Palette"');
  assert.equal(data.name, null, "brand fields are not filled");
});

test("pdf: bounds: an oversized logo, too many colours, too much text, too many pictures", () => {
  const big = extractBrandGuide(answer({ logoBytes: 600 * 1024 }));
  // The oversized logo is not taken; the next light logo candidate takes its place.
  assert.notEqual(big.data.logos.light?.label, "Primary logo");
  assert.ok(!big.pictures.some((p) => p.name === "Primary logo"));
  assert.ok(big.problems.some((p) => /Primary logo.*512 KB/.test(p.message)));

  const many = Array.from(
    { length: 60 },
    (_, i) => `Shade ${i} #${(0x100000 + i).toString(16)}`,
  ).join("\n\n");
  const capped = extractBrandGuide({
    markdown: `## Palette\n\n${many}\n`,
    pictures: [],
  });
  assert.equal(capped.data.colours.length, 48);
  assert.equal(capped.checks.length, 48);
  assert.ok(
    capped.problems.some((p) => /12 more colours were found/.test(p.message)),
  );

  const refused = (value, status, code, reason) =>
    assert.throws(
      () => extractBrandGuide(value),
      (error) =>
        error instanceof DesignImportError &&
        error.status === status &&
        error.code === code &&
        error.reason === reason,
      reason,
    );
  refused(null, 422, "validation-failed", "not-a-convert-answer");
  refused({ pictures: [] }, 422, "validation-failed", "not-a-convert-answer");
  refused(
    { markdown: "", pictures: "x" },
    422,
    "validation-failed",
    "not-a-convert-answer",
  );
  refused(
    { markdown: "x".repeat(8 * 1024 * 1024 + 1), pictures: [] },
    413,
    "request-too-large",
    "markdown-too-large",
  );
  refused(
    {
      markdown: "",
      pictures: Array.from({ length: MAX_CONVERT_PICTURES + 1 }, () => ({})),
    },
    413,
    "request-too-large",
    "too-many-pictures",
  );
});

test("pdf: the extraction is deterministic", () => {
  const strip = (r) => ({
    ...r,
    pictures: r.pictures.map((p) => ({
      ...p,
      bytes: Buffer.from(p.bytes).toString("hex"),
    })),
  });
  assert.deepEqual(
    strip(extractBrandGuide(answer())),
    strip(extractBrandGuide(answer())),
  );
});

/**
 * Reads `markdown` in a worker and answers how long the read took, in milliseconds, measured
 * there; a read still running after `limitMs` is stopped and the promise rejects, so slow
 * patterns fail the test instead of hanging it.
 */
function timedRead(markdown, limitMs, pictures = []) {
  const code = `
    const { parentPort, workerData } = require("node:worker_threads");
    import(workerData.url).then(({ extractBrandGuide }) => {
      const started = performance.now();
      extractBrandGuide({
        markdown: workerData.markdown,
        pictures: workerData.pictures,
      });
      parentPort.postMessage(performance.now() - started);
    });
  `;
  const url = new URL(
    "../../server/managed/design-import-pdf.mjs",
    import.meta.url,
  ).href;
  return new Promise((resolve, reject) => {
    const worker = new Worker(code, {
      eval: true,
      workerData: { url, markdown, pictures },
    });
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new Error(`the read was still running after ${limitMs} ms`));
    }, limitMs);
    worker.once("message", (elapsed) => {
      clearTimeout(timer);
      void worker.terminate();
      resolve(elapsed);
    });
    worker.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

test("pdf: a line of about 1 MB of spaces, tabs and digits is read in linear time", async () => {
  // Runs of spaces and tabs between colour words and digits: each almost-match made the old
  // whitespace patterns (RGB, CMYK, heading) backtrack polynomially over the run.
  const segment = `RGB${" \t".repeat(1000)}7${"\t ".repeat(1000)}1 x CMYK ${" \t".repeat(500)}9 `;
  const line = `# ${segment.repeat(Math.ceil((1024 * 1024) / segment.length))}`;
  assert.ok(line.length >= 1024 * 1024);
  assert.equal(MAX_LINE_CHARS, 4096);
  const elapsed = await timedRead(`${line}\n## Colours\n${line}\n`, 5000);
  assert.ok(
    elapsed < 200,
    `reading took ${Math.round(elapsed)} ms, more than 200 ms`,
  );
});

/** `line` and a line break, repeated to fill the largest Markdown a convert answer may carry. */
function filled(line, head = "") {
  const room = MAX_CONVERT_MARKDOWN_BYTES - Buffer.byteLength(head);
  return (
    head + `${line}\n`.repeat(Math.floor(room / Buffer.byteLength(`${line}\n`)))
  );
}

/** Reads the largest Markdown in a worker and fails when it takes more than `limitMs`. */
async function readsWithin(t, markdown, limitMs) {
  assert.ok(Buffer.byteLength(markdown) <= MAX_CONVERT_MARKDOWN_BYTES);
  assert.ok(Buffer.byteLength(markdown) > MAX_CONVERT_MARKDOWN_BYTES - 8192);
  const elapsed = await timedRead(markdown, limitMs * 5);
  t.diagnostic(`read in ${Math.round(elapsed)} ms`);
  assert.ok(
    elapsed < limitMs,
    `reading took ${Math.round(elapsed)} ms, more than ${limitMs} ms`,
  );
}

test("pdf: 8 MiB of font lines with apostrophe-joined capitals is read in linear time", async (t) => {
  // Every capital after an apostrophe started a name that ran to the line's end and backtracked.
  const line = `Headline font ${"A'".repeat((MAX_LINE_CHARS - 16) / 2)}`;
  assert.ok(line.length <= MAX_LINE_CHARS);
  await readsWithin(t, filled(line, "## Typography\n"), 2000);
});

test("pdf: 8 MiB of lines full of RGB values is read in linear time", async (t) => {
  // Each RGB value re-read the colour values of the seven lines around it.
  const line = "RGB 1 2 3 ".repeat(Math.floor(MAX_LINE_CHARS / 10));
  await readsWithin(t, filled(line, "## Colours\n"), 2000);
});

test("pdf: 8 MiB of lines full of picture references is read in linear time", async (t) => {
  // Each picture reference re-read its own line and the two above it for logo words.
  const line = "![](picture:a) ".repeat(Math.floor(MAX_LINE_CHARS / 15));
  await readsWithin(t, filled(line, "## Imagery\n"), 2000);
});

test("pdf: 8 MiB of short lines under six long headings is read in linear time", async (t) => {
  // Each line tested every heading above it for font words.
  const head = [1, 2, 3, 4, 5, 6]
    .map((level) => `${"#".repeat(level)} ${"Section ".repeat(30)}\n`)
    .join("");
  await readsWithin(t, filled("a", head), 2000);
});

test("pdf: 8 MiB of table rows under one wide header is read in linear time", async (t) => {
  // Each row tested every cell of its table's header for font words.
  const header = `|${" Column |".repeat(Math.floor((MAX_LINE_CHARS - 1) / 9))}`;
  assert.ok(header.length <= MAX_LINE_CHARS);
  await readsWithin(t, filled("|a|", `${header}\n| --- |\n`), 2000);
});

test("pdf: a very large logo picture named on many logo lines is measured, not scanned, each time", async (t) => {
  // Each logo candidate checked the whole base64 text before its length refused it.
  const pictures = [
    {
      id: "big",
      mediaType: "image/png",
      contentBase64: "A".repeat(64 * 1024 * 1024),
      width: 1,
      height: 1,
    },
  ];
  const markdown = "Logo ![Logo](picture:big)\n".repeat(60);
  const elapsed = await timedRead(markdown, 10000, pictures);
  t.diagnostic(`read in ${Math.round(elapsed)} ms`);
  assert.ok(elapsed < 500, `reading took ${Math.round(elapsed)} ms`);
});
