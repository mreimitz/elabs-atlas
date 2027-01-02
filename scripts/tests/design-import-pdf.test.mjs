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

/*
 * The timed cases hold no limit in milliseconds, which a loaded or slow machine breaks with the
 * product unchanged. Most read two inputs of one size, in one worker, in turn, and compare the
 * best time of each: the `hostile` one, whose shape made a read slow before its fix, and a
 * `plain` one without that shape. Both slow down alike with the machine, so their ratio stays; it
 * grows many times over only when the shape costs extra work again. The measured ratios stand
 * beside each case's limit, which lies between the two. Two of one size say nothing of growth with
 * the whole text: one case compares a quarter of the largest text with all of it. Work that times
 * barely show is counted instead.
 */
const ROUNDS = 5;
/** Only against a hang: all rounds of both inputs, on a heavily loaded machine. */
const HANG_MS = 60_000;
/** The size of a compared text: large enough that the reads take far longer than the timer's grain. */
const COMPARED_BYTES = 2 * 1024 * 1024;

/**
 * Runs `body` in a worker that has `extractBrandGuide` and `data`, and answers what it posts; a
 * worker still running after `HANG_MS` is stopped and the promise rejects.
 */
function inWorker(body, data) {
  const code = `
    const { parentPort, workerData } = require("node:worker_threads");
    import(workerData.url).then(({ extractBrandGuide }) => {${body}});
  `;
  const url = new URL(
    "../../server/managed/design-import-pdf.mjs",
    import.meta.url,
  ).href;
  return new Promise((resolve, reject) => {
    const worker = new Worker(code, {
      eval: true,
      workerData: { url, ...data },
    });
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new Error(`the reads were still running after ${HANG_MS} ms`));
    }, HANG_MS);
    worker.once("message", (answered) => {
      clearTimeout(timer);
      void worker.terminate();
      resolve(answered);
    });
    worker.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

/** The best time, in milliseconds, of `rounds` reads of each input, taken in turn in one worker. */
const bestReads = (inputs, rounds = ROUNDS) =>
  inWorker(
    `
      const best = workerData.inputs.map(() => Infinity);
      for (let round = 0; round < workerData.rounds; round += 1)
        workerData.inputs.forEach((input, i) => {
          const started = performance.now();
          extractBrandGuide(input);
          best[i] = Math.min(best[i], performance.now() - started);
        });
      parentPort.postMessage(best);
    `,
    { inputs, rounds },
  );

/** Fails when reading `hostile` takes `limit` times as long as reading `plain`, or longer. */
async function readsAlike(t, hostile, plain, limit) {
  const [slow, base] = await bestReads([hostile, plain]);
  const ratio = slow / base;
  const measured = `${slow.toFixed(1)} ms against ${base.toFixed(1)} ms, ${ratio.toFixed(2)} times`;
  t.diagnostic(measured);
  assert.ok(ratio < limit, `${measured}, the limit is ${limit} times`);
}

/** A guide of short, ever different lines of every kind a read looks at, of about `bytes`. */
function mixedGuide(bytes) {
  const parts = [];
  for (let i = 0, size = 0; size < bytes - 512; i += 1) {
    const hex = (i % 0x1000000).toString(16).padStart(6, "0");
    const part = [
      `## Colours ${i}`,
      `Primary ${i} #${hex} RGB ${i % 256} ${(i >> 8) % 256} 7`,
      `Headline font Family${i} Sans`,
      `Logo ![Logo ${i}](picture:p${i})`,
      `| Name ${i} | Colour |`,
      "| --- | --- |",
      `| Accent ${i} | #${hex} |`,
      `Words of the guide, number ${i}.`,
      "",
    ].join("\n");
    parts.push(part);
    size += part.length;
  }
  return { markdown: parts.join(""), pictures: [] };
}

test("pdf: the largest text takes about four times as long as a quarter of it", async (t) => {
  const quarter = mixedGuide(MAX_CONVERT_MARKDOWN_BYTES / 4);
  const whole = mixedGuide(MAX_CONVERT_MARKDOWN_BYTES);
  const size = Buffer.byteLength(whole.markdown);
  assert.ok(size <= MAX_CONVERT_MARKDOWN_BYTES, `${size} bytes`);
  assert.ok(size > MAX_CONVERT_MARKDOWN_BYTES - 1024, `${size} bytes`);
  const [all, part] = await bestReads([whole, quarter], 3);
  const measured = `${all.toFixed(1)} ms against ${part.toFixed(1)} ms, ${(all / part).toFixed(2)} times`;
  t.diagnostic(measured);
  // About 4 times; about 16 times when a line costs work for each line before it.
  assert.ok(all / part < 8, measured);
});

/** `line` and a line break, repeated after `head` to about `COMPARED_BYTES`. */
function filled(line, head = "") {
  const room = COMPARED_BYTES - Buffer.byteLength(head);
  const text = `${line}\n`.repeat(
    Math.floor(room / Buffer.byteLength(line + "\n")),
  );
  return { markdown: head + text, pictures: [] };
}

/** `unit` repeated to a line of at most `length` characters after `start`. */
const lineOf = (unit, length, start = "") =>
  start + unit.repeat(Math.floor((length - start.length) / unit.length));

/** The line length the cost of a long line is compared against: a sixteenth of the longest. */
const SHORT_LINE_CHARS = MAX_LINE_CHARS / 16;

test("pdf: lines of about 1 MB of spaces, tabs and digits cost no more than lines without such runs", async (t) => {
  // Runs of spaces and tabs between colour words and digits: each almost-match made the old
  // whitespace patterns (RGB, CMYK, heading) backtrack polynomially over the run.
  const segment = `RGB${" \t".repeat(1000)}7${"\t ".repeat(1000)}1 x CMYK ${" \t".repeat(500)}9 `;
  const line = `# ${segment.repeat(Math.ceil((1024 * 1024) / segment.length))}`;
  assert.ok(line.length >= 1024 * 1024);
  assert.equal(MAX_LINE_CHARS, 4096);
  const plainLine = `# ${"x".repeat(line.length - 2)}`;
  const guide = (l) => ({
    markdown: `${l}\n## Colours\n${l}\n`.repeat(3),
    pictures: [],
  });
  // About 1.2 times; about 4.3 times without the collapsing and cutting.
  await readsAlike(t, guide(line), guide(plainLine), 2.5);
});

test("pdf: font lines with apostrophe-joined capitals cost no more per byte when they are long", async (t) => {
  // Every capital after an apostrophe started a name that ran to the line's end and backtracked.
  const text = (length) =>
    filled(lineOf("A'", length, "Headline font "), "## Typography\n");
  // About 0.4 times; about 14 times with the fix taken out.
  await readsAlike(t, text(MAX_LINE_CHARS), text(SHORT_LINE_CHARS), 3);
});

test("pdf: lines full of RGB values cost no more per byte when they are long", async (t) => {
  // Each RGB value re-read the colour values of the seven lines around it.
  const text = (length) => filled(lineOf("RGB 1 2 3 ", length), "## Colours\n");
  // About 0.9 times; about 26 times (on 12 KiB) with the fix taken out.
  await readsAlike(t, text(MAX_LINE_CHARS), text(SHORT_LINE_CHARS), 3);
});

test("pdf: lines full of picture references cost no more per byte when they are long", async (t) => {
  // Each picture reference re-read its own line and the two above it for logo words.
  const text = (length) =>
    filled(lineOf("![](picture:a) ", length), "## Imagery\n");
  // About 0.8 times; about 11 times with the fix taken out.
  await readsAlike(t, text(MAX_LINE_CHARS), text(SHORT_LINE_CHARS), 3);
});

/**
 * How many characters a read of `markdown` hands to `RegExp.prototype.test`, counted in a worker
 * of its own, so the count is the same on every machine.
 */
const testedChars = (markdown) =>
  inWorker(
    `
      const test = RegExp.prototype.test;
      let chars = 0;
      RegExp.prototype.test = function (text) {
        chars += String(text).length;
        return test.call(this, text);
      };
      extractBrandGuide({ markdown: workerData.markdown, pictures: [] });
      parentPort.postMessage(chars);
    `,
    { markdown },
  );

test("pdf: six long headings are tested for font words once, not again on every line under them", async (t) => {
  // Each line tested every heading above it for font words. One test of a heading costs about
  // as much as the rest of a short line's read, so times barely show it: the work is counted.
  const guide = (heading) =>
    [1, 2, 3, 4, 5, 6]
      .map((level) => `${"#".repeat(level)} ${heading}\n`)
      .join("") + "a\n".repeat(10_000);
  const long = await testedChars(guide("Section ".repeat(30)));
  const short = await testedChars(guide("Section"));
  const measured = `${long} characters tested against ${short}`;
  t.diagnostic(measured);
  assert.ok(short > 10_000, measured);
  assert.ok(
    long > short,
    `the headings are not seen by the count: ${measured}`,
  );
  // About 1.25 times; about 25 times with the headings tested on every line.
  assert.ok(long < short * 2, measured);
});

test("pdf: table rows cost no more under a wide header than under a narrow one", async (t) => {
  // Each row tested every cell of its table's header for font words.
  const header = lineOf(" Column |", MAX_LINE_CHARS, "|");
  const table = (cells) => filled("|a|", `${cells}\n| --- |\n`);
  // About 0.9 times; about 40 times with the header tested on every row.
  await readsAlike(t, table(header), table("| Column |"), 3);
});

test("pdf: a very large logo picture named on many logo lines is measured, not scanned, each time", async (t) => {
  // Each logo candidate checked the whole base64 text before its length refused it. Both
  // pictures are over the size a logo may have; only their length differs.
  const guide = (size) => ({
    markdown:
      "Logo ![Logo](picture:big)\n".repeat(60) + "plain words\n".repeat(20_000),
    pictures: [
      {
        id: "big",
        mediaType: "image/png",
        contentBase64: "A".repeat(size),
        width: 1,
        height: 1,
      },
    ],
  });
  // About 1 time; about 50 times with the base64 text scanned before its length is checked.
  await readsAlike(t, guide(64 * 1024 * 1024), guide(1024 * 1024), 5);
});
