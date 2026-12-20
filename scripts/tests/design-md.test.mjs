// DG-607: a design system as DESIGN.md (server/managed/design-md.mjs): the writer's exact bytes,
// the round trip through the importer's parser (DG-609 reuses it), and the parser's tolerance.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  DESIGN_MD_FILENAME,
  DESIGN_MD_FORMAT,
  DESIGN_MD_MEDIA_TYPE,
  designMdData,
  designMdOf,
  MAX_DESIGN_MD_PROBLEMS,
  MAX_DESIGN_MD_ROWS,
  parseDesignMd,
  renderDesignMd,
} from "../../server/managed/design-md.mjs";

const FIXTURE = new URL("./fixtures/design-md/harbour.md", import.meta.url);

/** A `DesignSystem` body (design-systems.mjs `systemDetail`) with only the parts the file reads. */
const harbour = () => ({
  id: "11111111-1111-4111-8111-111111111111",
  name: "harbour",
  label: "Harbour",
  description: "Calm blues for the harbour teams.\nSecond line | with a pipe.",
  version: "1.2.0",
  colours: {
    families: [
      {
        id: "surfaces",
        groups: [
          {
            id: "surfaces",
            rows: [
              {
                role: "surface",
                label: "Surface",
                light: { value: "#FFFFFF", hex: "#ffffff" },
                dark: { value: "#0b1d2a", hex: "#0B1D2A" },
              },
              {
                role: "accent",
                label: "Accent *bold* _x_",
                light: { hex: "#1a6fb0" },
                dark: { hex: "#5aa9e6" },
              },
              // A repeated role is written once.
              { role: "accent", label: "Again", light: { hex: "#000000" } },
              {
                role: "ink",
                label: "Ink",
                light: { hex: "#102030" },
                dark: null,
              },
            ],
          },
        ],
      },
    ],
  },
  type: {
    families: [
      {
        role: "display",
        label: "Headings",
        family: "Harbour Sans",
        weights: [
          { weight: 700, name: "Bold", style: "normal" },
          { weight: 400, name: "Italic", style: "italic" },
        ],
        embedded: true,
        system: false,
        licence: "SIL Open Font License 1.1",
      },
      {
        role: "body",
        label: "Text",
        family: "system-ui",
        weights: [{ weight: 400, style: "normal" }],
        embedded: false,
        system: true,
        licence: null,
      },
      {
        role: "mono",
        label: "Code",
        family: "Port Mono",
        weights: [],
        embedded: false,
        system: false,
        licence: null,
      },
    ],
    scale: [
      {
        id: "title",
        label: "Title",
        surface: "slides",
        size: 40,
        leading: 48,
        unit: "px",
        weight: 700,
        family: "Harbour Sans",
      },
      {
        id: "body",
        label: "Body",
        surface: "documents",
        size: 10.5,
        leading: null,
        unit: "pt",
        weight: null,
        family: null,
      },
      // A size the parser could not read back exactly is left out.
      {
        id: "tiny",
        label: "Tiny",
        surface: "diagrams",
        size: 1e-7,
        unit: "px",
      },
    ],
  },
  logos: {
    light: { id: "logo-main", label: "Main logo", format: "svg" },
    dark: { id: "logo-white", label: "White logo", format: "png" },
    others: [{ id: "logo-mark", label: "Mark", format: "jpg" }],
    clearSpace: {
      ratio: 0.5,
      of: "height",
      text: "Half the logo's height on every side.",
    },
    sizes: [
      { id: "small", label: "Small", width: 96 },
      { id: "large", label: "Large", width: 240 },
    ],
    minWidth: 64,
  },
  artwork: {
    total: 2,
    kinds: [
      {
        kind: "pattern",
        label: "Patterns",
        count: 2,
        pieces: [
          {
            id: "waves",
            label: "Waves",
            kind: "pattern",
            format: "svg",
            description:
              "Behind title slides. <b>Never</b> behind text & tables.",
          },
          {
            id: "grid",
            label: "# 1. Grid",
            kind: "pattern",
            format: "webp",
            description: null,
          },
        ],
      },
    ],
  },
  contrast: [
    {
      role: "ink",
      on: "surface",
      kind: "text",
      scheme: "light",
      ratio: 15.2,
      threshold: 4.5,
      passes: true,
    },
    {
      role: "accent",
      on: "surface",
      kind: "graphic",
      scheme: "dark",
      ratio: 2.44,
      threshold: 3,
      passes: false,
    },
    {
      role: "accent",
      on: "surface",
      kind: "large",
      scheme: "light",
      ratio: 5.1,
      threshold: 3,
      passes: true,
    },
  ],
});

/** The parse without its problems list. */
const fields = (parsed) => {
  const { problems, ...data } = parsed;
  return data;
};

test("the export constants name one format, one file and the Markdown media type", () => {
  assert.equal(DESIGN_MD_FORMAT, "design-md");
  assert.equal(DESIGN_MD_FILENAME, "DESIGN.md");
  assert.equal(DESIGN_MD_MEDIA_TYPE, "text/markdown; charset=utf-8");
});

test("the writer's output is the fixture byte for byte", async () => {
  const expected = await readFile(FIXTURE, "utf8");
  assert.equal(designMdOf(harbour()), expected);
});

test("the data carries brand, colours in both modes, type, logos, artwork and rules", () => {
  const data = designMdData(harbour());
  assert.equal(data.name, "Harbour");
  assert.equal(data.packageName, "harbour");
  assert.equal(data.version, "1.2.0");
  assert.equal(
    data.description,
    "Calm blues for the harbour teams. Second line | with a pipe.",
  );
  assert.deepEqual(data.colours, [
    { role: "surface", label: "Surface", light: "#ffffff", dark: "#0b1d2a" },
    {
      role: "accent",
      label: "Accent *bold* _x_",
      light: "#1a6fb0",
      dark: "#5aa9e6",
    },
    { role: "ink", label: "Ink", light: "#102030", dark: null },
  ]);
  assert.deepEqual(
    data.type.map((t) => [t.family, t.embedding, t.weights.length]),
    [
      ["Harbour Sans", "embedded", 2],
      ["system-ui", "system", 1],
      ["Port Mono", "missing", 0],
    ],
  );
  assert.deepEqual(
    data.scale.map((s) => s.label),
    ["Title", "Body"],
  );
  assert.deepEqual(data.logos.light, {
    slug: "logo-main",
    label: "Main logo",
    format: "svg",
  });
  assert.deepEqual(data.logos.dark, {
    slug: "logo-white",
    label: "White logo",
    format: "png",
  });
  assert.deepEqual(data.logos.others, [
    { slug: "logo-mark", label: "Mark", format: "jpeg" },
  ]);
  assert.deepEqual(
    data.artwork.map((a) => a.slug),
    ["waves", "grid"],
  );
  assert.deepEqual(data.rules, [
    "Minimum contrast against the colour drawn behind: text 4.5:1, large text 3:1, graphics 3:1.",
    "Below threshold: Accent *bold* _x_ on Surface is 2.4:1 in dark mode (needs 3:1).",
    "Logo clear space: Half the logo's height on every side.",
    "Logo sizes: Small 96 px, Large 240 px.",
    "Logo minimum width: 64 px.",
    "Typeface embedding: Port Mono is named but not embedded; readers without it see a fallback.",
  ]);
});

test("the importer's parser reads the written file back to the same data, with no problems", () => {
  const data = designMdData(harbour());
  const parsed = parseDesignMd(renderDesignMd(data));
  assert.deepEqual(parsed.problems, []);
  assert.deepEqual(fields(parsed), data);
});

test("the parser reads the fixture file to the writer's data", async () => {
  const parsed = parseDesignMd(await readFile(FIXTURE, "utf8"));
  assert.deepEqual(parsed.problems, []);
  assert.deepEqual(fields(parsed), designMdData(harbour()));
});

test("authored text is escaped: it adds no table cell, heading, list item or markup", () => {
  const body = harbour();
  body.label = "# Evil | name";
  body.colours.families[0].groups[0].rows[0].label = "a | b | c";
  body.artwork.kinds[0].pieces[0].description =
    "[link](javascript:x) <script>x</script> `code`";
  const text = designMdOf(body);
  assert.match(text, /^# \\# Evil \\\| name \(version 1\.2\.0\)\n/);
  assert.ok(
    text.includes("| surface | a \\| b \\| c | \\#ffffff | \\#0b1d2a |"),
  );
  assert.ok(!text.includes("<script>"));
  assert.ok(text.includes("\\[link\\](javascript:x)"));
  const parsed = parseDesignMd(text);
  assert.deepEqual(parsed.problems, []);
  assert.equal(parsed.name, "# Evil | name");
  assert.equal(parsed.colours[0].label, "a | b | c");
  assert.equal(
    parsed.artwork[0].description,
    "[link](javascript:x) <script>x</script> `code`",
  );
  assert.deepEqual(fields(parsed), designMdData(body));
});

test("a value that starts like a list or a numbered item reads back as itself", () => {
  const body = harbour();
  body.label = "- 1. + = Not a list";
  body.description = "1. First";
  body.version = "2.0";
  const data = designMdData(body);
  const text = renderDesignMd(data);
  assert.ok(text.includes("- Name: \\- 1. + = Not a list"));
  assert.ok(text.includes("- Description: 1\\. First"));
  assert.ok(text.includes("- Version: 2.0"));
  assert.deepEqual(fields(parseDesignMd(text)), data);
});

test("the writer is deterministic, uses LF and ends in exactly one newline", () => {
  const first = designMdOf(harbour());
  assert.equal(designMdOf(harbour()), first);
  assert.ok(!first.includes("\r"));
  assert.ok(first.endsWith("\n"));
  assert.ok(!first.endsWith("\n\n"));
});

test("an empty body writes every section with None. and reads back without throwing", () => {
  const text = designMdOf({});
  assert.match(text, /^# Design system\n/);
  for (const heading of [
    "## Brand",
    "## Colours",
    "## Typography",
    "## Logos",
    "## Artwork",
    "## Rules",
  ])
    assert.ok(
      text.includes(`${heading}\n\nNone.`) || heading === "## Brand",
      heading,
    );
  assert.ok(!text.includes("### Type scale"));
  const parsed = parseDesignMd(text);
  assert.deepEqual(parsed.problems, []);
  assert.equal(parsed.name, "Design system");
  assert.deepEqual(parsed.colours, []);
  assert.deepEqual(parsed.rules, []);
  // A missing or malformed body is never an error for the writer.
  assert.equal(typeof designMdOf(null), "string");
  assert.equal(
    typeof designMdOf({
      colours: "x",
      type: 3,
      logos: [],
      artwork: { kinds: "y" },
    }),
    "string",
  );
});

test("CRLF, a byte order mark, trailing spaces and extra blank lines read the same", async () => {
  const expected = fields(parseDesignMd(await readFile(FIXTURE, "utf8")));
  const lf = await readFile(FIXTURE, "utf8");
  const messy = `\uFEFF${lf
    .replace(/\n## /g, "\n\n\n## ")
    .split("\n")
    .map((line) => `${line}   `)
    .join("\r\n")}`;
  const parsed = parseDesignMd(messy);
  assert.deepEqual(parsed.problems, []);
  assert.deepEqual(fields(parsed), expected);
  assert.deepEqual(fields(parseDesignMd(lf.replace(/\n/g, "\r"))), expected);
});

test("a missing section is empty, and the rest is still read", async () => {
  const lf = await readFile(FIXTURE, "utf8");
  const withoutColours = lf.replace(
    /## Colours\n[\s\S]*?(?=## Typography)/,
    "",
  );
  const parsed = parseDesignMd(withoutColours);
  assert.deepEqual(parsed.problems, []);
  assert.deepEqual(parsed.colours, []);
  assert.equal(parsed.name, "Harbour");
  assert.equal(parsed.type.length, 3);
  assert.equal(parsed.artwork.length, 2);
});

test("a hand-written file: other headings, columns in another order, HEX shorthand", () => {
  const parsed = parseDesignMd(
    [
      "# Coast (version 3.1)",
      "",
      "## Colors",
      "",
      "| Name | Dark | Light | Role |",
      "|:---|---:|:---:|---|",
      "| Paper | #000 | #FFF | paper |",
      "",
      "## Fonts",
      "",
      "| Family | Use | Weights |",
      "| --- | --- | --- |",
      "| Coast Serif | Headings | 400, 700 italic |",
      "",
      "## Guidelines",
      "",
      "* Keep it calm.",
      "  Wrapped onto a second line.",
      "1. Numbered rule.",
    ].join("\n"),
  );
  assert.deepEqual(parsed.problems, []);
  assert.equal(parsed.name, "Coast");
  assert.equal(parsed.version, "3.1");
  assert.deepEqual(parsed.colours, [
    { role: "paper", label: "Paper", light: "#ffffff", dark: "#000000" },
  ]);
  assert.deepEqual(parsed.type, [
    {
      use: "Headings",
      family: "Coast Serif",
      weights: [
        { weight: 400, style: "normal" },
        { weight: 700, style: "italic" },
      ],
      embedding: "missing",
      licence: null,
    },
  ]);
  assert.deepEqual(parsed.rules, [
    "Keep it calm. Wrapped onto a second line.",
    "Numbered rule.",
  ]);
});

test("values it cannot read become problems, never a throw", () => {
  const parsed = parseDesignMd(
    [
      "## Colours",
      "",
      "| Role | Light | Dark |",
      "| --- | --- | --- |",
      "| ink | not-a-colour | #123456 |",
      "| ink | #000000 | #000000 |",
      "|  | #000000 | |",
      "",
      "## Typography",
      "",
      "| Family | Weights |",
      "| --- | --- |",
      "| Sans | 400, heavy, 2000 |",
      "",
      "### Type scale",
      "",
      "| Step | Size | Leading | Weight |",
      "| --- | --- | --- | --- |",
      "| Huge | big | | |",
      "| Body | 16 px | tall | 9999 |",
      "",
      "## Logos",
      "",
      "| Ground | Slug | Format |",
      "| --- | --- | --- |",
      "| light | a | gif |",
      "| light | b | svg |",
      "",
      "## Artwork",
      "",
      "| Name | Kind |",
      "| --- | --- |",
      "| Waves | pattern |",
      "",
      "| no delimiter row |",
    ].join("\n"),
  );
  assert.deepEqual(parsed.colours, [
    { role: "ink", label: "ink", light: null, dark: "#123456" },
  ]);
  assert.deepEqual(parsed.type[0].weights, [{ weight: 400, style: "normal" }]);
  assert.deepEqual(parsed.scale, [
    {
      label: "Body",
      surface: null,
      size: 16,
      leading: null,
      unit: "px",
      weight: null,
      family: null,
    },
  ]);
  assert.deepEqual(parsed.logos.light, { slug: "a", label: "a", format: null });
  assert.deepEqual(parsed.logos.others, [
    { slug: "b", label: "b", format: "svg" },
  ]);
  assert.deepEqual(parsed.artwork, []);
  const messages = parsed.problems.map((p) => p.message).join("\n");
  for (const words of [
    "no HEX value for light mode",
    "listed twice",
    "has no role",
    "weight heavy",
    "weight 2000",
    "needs a step and a size",
    "leading tall",
    "weight 9999",
    "format gif",
    "More than one logo for light grounds",
    "no Slug column",
    "--- row",
    "No name",
  ])
    assert.ok(messages.includes(words), words);
  assert.ok(
    parsed.problems.every((p) => p.line === null || Number.isInteger(p.line)),
  );
});

test("input that is not text, or is huge, is a problem and never a throw", () => {
  for (const input of [undefined, null, 42, {}, ["# x"]]) {
    const parsed = parseDesignMd(input);
    assert.equal(parsed.name, null);
    assert.deepEqual(parsed.problems, [
      { line: null, message: "DESIGN.md must be text." },
    ]);
  }
  const huge = parseDesignMd(`# Big\n${"x".repeat(1_000_001)}`);
  assert.equal(huge.name, "Big");
  assert.ok(huge.problems.some((p) => /longer than/.test(p.message)));
});

test("the parser caps rows and problems", () => {
  const rows = Array.from(
    { length: MAX_DESIGN_MD_ROWS + 5 },
    (_, i) => `| r${i} | #000000 |`,
  );
  const parsed = parseDesignMd(
    ["# Many", "## Colours", "| Role | Light |", "| --- | --- |", ...rows].join(
      "\n",
    ),
  );
  assert.equal(parsed.colours.length, MAX_DESIGN_MD_ROWS);
  assert.equal(parsed.problems.length, 1);
  const bad = Array.from(
    { length: MAX_DESIGN_MD_PROBLEMS + 20 },
    (_, i) => `| r${i} | not a colour |`,
  );
  const noisy = parseDesignMd(
    ["# Noisy", "## Colours", "| Role | Light |", "| --- | --- |", ...bad].join(
      "\n",
    ),
  );
  assert.equal(noisy.problems.length, MAX_DESIGN_MD_PROBLEMS);
});

test("a heading with a long run of inner spaces parses in linear time, with the right text", () => {
  // Six runs of 100k spaces keep the document near 600k characters, under the parser's size cap.
  const spaces = " ".repeat(100_000);
  const started = performance.now();
  const parsed = parseDesignMd(
    [
      `# a${spaces}b`,
      `## Colours${spaces}#`,
      "| Role | Light |",
      "| --- | --- |",
      "| ink | #000000 |",
      "## Rules",
      `-${spaces}x${spaces}\u2028`,
      "## Brand",
      `- Version:${spaces}1.0${spaces}`,
    ].join("\n"),
  );
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 1000, `parsed in ${Math.round(elapsed)} ms`);
  assert.ok(!parsed.problems.some((p) => /longer than/.test(p.message)));
  assert.equal(parsed.name, "a b");
  assert.equal(parsed.version, "1.0");
  assert.deepEqual(parsed.colours, [
    { role: "ink", label: "ink", light: "#000000", dark: null },
  ]);
  assert.deepEqual(parsed.rules, ["x"]);
  // A title ending in a long run of spaces before its version reads in linear time too.
  const titled = parseDesignMd(`# a${spaces}(version 2.1)`);
  assert.equal(titled.name, "a");
  assert.equal(titled.version, "2.1");
});

test("a closing run of # ends a heading only after whitespace", () => {
  const nameOf = (line) => parseDesignMd(line).name;
  assert.equal(nameOf("# Title #"), "Title");
  assert.equal(nameOf("# Title ###   "), "Title");
  assert.equal(nameOf("# C#"), "C#");
  assert.equal(nameOf("# C\\#"), "C#");
  assert.equal(nameOf("# #"), null);
  assert.equal(nameOf("#"), null);
  assert.equal(nameOf("####### Seven"), null);
  assert.equal(nameOf("#Tight"), null);
  // A section heading with a closing run is still that section.
  const parsed = parseDesignMd(
    [
      "# Coast",
      "## Colours ##",
      "| Role | Light |",
      "| --- | --- |",
      "| ink | #000 |",
    ].join("\n"),
  );
  assert.deepEqual(
    parsed.colours.map((c) => c.role),
    ["ink"],
  );
});
