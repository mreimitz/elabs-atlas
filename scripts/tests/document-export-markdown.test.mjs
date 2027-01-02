/**
 * DG-141 step 4: the Markdown zip export
 * (src/managed/document-export/markdown-export.ts) over DG-144's real
 * `planFlatten` and step 3's `exportFlatten`, with a reference table built
 * the way the resolver builds it, fake part readers, a fake figure drawer
 * (it writes every node label it is given into its SVG, after the same
 * customer omission DG-138's drawer applies) and a fake image fetcher. The
 * archive is opened by a real zip reader (Python's zipfile, else `unzip`).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { TABLE_CHART } from "./helpers/table-chart.mjs";
import {
  CHART_ROWS_NOTE,
  FLATTEN_NOTES,
  catalogLookup,
  digestDiagram,
  planFlatten,
} from "../../server/managed/document-flatten.mjs";
import {
  EMBED_DIRECTIVES,
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { buildMarkdownExport, coverFrontMatter, CustomerExportError } =
  await load("src/managed/document-export/markdown-export.ts");
const { safeStem, entryNamer, markdownPath, STEM_MAX_CHARS } = await load(
  "src/managed/document-export/safe-names.ts",
);
const { customerText } = await load("src/viewer/customer-omission.ts");
const { staticSvg } = await load("src/managed/document-export/figure-files.ts");
const { fetchAssetImage, IMAGE_MAX_BYTES } = await load(
  "src/managed/document-export/attached-images.ts",
);
const { FigureUnsupportedError } = await load(
  "src/managed/figures/figure-renderer.ts",
);

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ROOT = ID(2);
const SHOP = ID(3);
const SECRET = ID(5);
const GUIDE = ID(20);
const HIDDEN = ID(22);
const REFUSED = ID(23);
const PUBLICATION = ID(90);
const A1 = "aaaaaaaa-0000-4000-8000-000000000001";
const A2 = "aaaaaaaa-0000-4000-8000-000000000002";
const A3 = "aaaaaaaa-0000-4000-8000-000000000003";
const A4 = "aaaaaaaa-0000-4000-8000-000000000004";

/** Every internal sentence carries this word; a customer export holds it nowhere. */
const SENTINEL = "ZEBRA";

const SHOP_YAML = `diagram: 1
title: Shop
nodes:
  - { id: web, title: Web shop }
  - { id: db, title: Orders database }
  - id: vault
    title: ${SENTINEL} key vault
    description: ${SENTINEL} holds the signing keys.
    audience: internal
flows:
  - web -> db
  - web -> vault
story:
  steps:
    - id: st-one
      title: Orders
      text: The shop writes orders.
      targets: [web, db]
    - id: st-two
      title: ${SENTINEL} keys
      text: ${SENTINEL} the shop reads the keys.
      targets: [vault]
`;

const GUIDE_TEXT = `# Guide {#guide}

Guide intro for everyone. ![Guide photo](asset:${A3})

:::internal
${SENTINEL} guide-internal paragraph.
:::
`;

const HIDDEN_TEXT = `# Hidden\n\n${SENTINEL} hidden included document.\n`;

const ROOT_TEXT = `---
title: Stored title
audience: customer
secretKey: STOREDKEY
---
# Solution {#solution}

Intro for everyone. ![Team logo](asset:${A1})

:::internal
${SENTINEL} internal paragraph. ![Internal chart](asset:${A4})
:::

::diagram{ref="ws/${SHOP}" caption="Shop overview"}

::story{ref="ws/${SHOP}" step=st-one}

::story{ref="ws/${SHOP}"}

::diagram{ref="ws/${SHOP}" lens=visual}

::element{ref="ws/${SHOP}" node=web}

::catalog{ref="catalog/aws/compute/ec2"}

::diagram{ref="ws/${SECRET}"}

::diagram{ref="ws/${REFUSED}"}

::diagram{ref="ws/${SHOP}" internal=true}

:::diagram{ref="ws/${SHOP}" internal=true}
${SENTINEL} caption override.
:::

::include{ref="ws/${GUIDE}"}

::include{ref="ws/${HIDDEN}" internal=true}

Closing words. ![Missing](asset:${A2})
`;

const DOCS = { [GUIDE]: GUIDE_TEXT, [HIDDEN]: HIDDEN_TEXT };
const PARTS = { [SHOP]: SHOP_YAML };
const STATUS = {
  [SHOP]: "published",
  [GUIDE]: "published",
  [HIDDEN]: "published",
  [REFUSED]: "published",
  [SECRET]: "restricted",
};

const targetOf = (documentId) => ({
  documentId,
  kind: DOCS[documentId] ? "doc" : "diagram",
  title: documentId === SHOP ? "Shop" : "Doc",
  revisionId: ID(1000 + Number(documentId.slice(-3))),
  publicationId: documentId === SHOP ? ID(88) : null,
});

/** The resolver's table for `text`: one entry per ws/ embed, nested for readable includes. */
function tableFor(text, depth = 0) {
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  const embeds = [];
  parsed.directives.forEach((d, directive) => {
    if (!EMBED_DIRECTIVES.includes(d.name)) return;
    const reference = d.attributes.ref;
    if (typeof reference !== "string" || !reference.startsWith("ws/")) return;
    const documentId = reference.slice(3);
    const status = STATUS[documentId] ?? "unknown";
    const readable = status === "published";
    const entry = { directive, name: d.name, reference, status };
    if (readable) entry.target = targetOf(documentId);
    if (readable && d.name === "include" && DOCS[documentId] && depth < 3)
      entry.embeds = tableFor(DOCS[documentId], depth + 1).embeds;
    embeds.push(entry);
  });
  return { view: "live", documentId: ROOT, embeds };
}

const planOf = (text) =>
  planFlatten(text, tableFor(text), {
    readPart: async (ids) => DOCS[ids.documentId],
    documentId: ROOT,
  });

const PNG = (n) =>
  Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n, n]);

/** A drawer that writes every node label of what it may draw into its SVG. */
function fakeDrawer({ fail = null } = {}) {
  const requests = [];
  const draw = async (request) => {
    requests.push(request);
    if (fail) throw fail;
    const yaml = PARTS[request.part.documentId];
    if (typeof yaml !== "string") throw new Error("not a diagram");
    const shown = request.audience === "customer" ? customerText(yaml) : yaml;
    const digest = digestDiagram(shown);
    const labels = digest.elements
      .map((element) => `<text>${element.label}</text>`)
      .join("");
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg">${labels}<text>${request.lens}</text></svg>`,
      png: PNG(requests.length),
    };
  };
  return { draw, requests };
}

const IMAGES = {
  [A1]: {
    contentType: "image/svg+xml",
    bytes: new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg"/>',
    ),
  },
  [A3]: {
    contentType: "image/jpeg",
    bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]),
  },
  [A4]: {
    contentType: "image/webp",
    bytes: Uint8Array.from([
      0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
    ]),
  },
};

function fakeFetcher() {
  const requests = [];
  const fetchImage = async (request) => {
    requests.push(request);
    return IMAGES[request.assetId] ?? null;
  };
  return { fetchImage, requests };
}

const read = async (target) =>
  target.documentId === REFUSED ? undefined : PARTS[target.documentId];
const readCatalog = async () =>
  catalogLookup([
    {
      name: "aws/compute/ec2",
      label: "Amazon EC2",
      kind: "compute",
      description: "Virtual servers.",
    },
  ]);

const COVER = {
  title: "Solution design",
  customer: "Acme",
  date: "2026-10-17",
};

async function exportOf(audience, options = {}) {
  const plan = await planOf(options.text ?? ROOT_TEXT);
  const drawer = options.drawer ?? fakeDrawer();
  const fetcher = fakeFetcher();
  const result = await buildMarkdownExport({
    plan,
    audience,
    read,
    readCatalog,
    drawFigure: drawer.draw,
    fetchImage: fetcher.fetchImage,
    imageSource: { kind: "publication", publicationId: PUBLICATION },
    cover: options.cover ?? COVER,
    exportedAt: new Date(2026, 9, 17, 10, 0, 0),
    ...(options.budget !== undefined ? { budget: options.budget } : {}),
  });
  return { result, drawer, fetcher };
}

// ── A real zip reader ────────────────────────────────────────────────────

const READ_SCRIPT = `
import base64, json, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as archive:
    print(json.dumps({"bad": archive.testzip(), "entries": [
        {"name": i.filename, "data": base64.b64encode(archive.read(i)).decode("ascii")}
        for i in archive.infolist()]}))
`;
const canRun = (command, args) => {
  try {
    execFileSync(command, args, { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};
const PYTHON = canRun("python3", ["-I", "-c", "import zipfile"]);
const UNZIP = canRun("unzip", ["-v"]);

/** The archive's entries `{ name, bytes, text }` as a real reader reads them. */
async function openZip(blob) {
  const dir = mkdtempSync(join(tmpdir(), "atlas-md-zip-"));
  try {
    const path = join(dir, "export.zip");
    writeFileSync(path, new Uint8Array(await blob.arrayBuffer()));
    if (UNZIP)
      assert.match(
        execFileSync("unzip", ["-t", path], { encoding: "utf8" }),
        /No errors detected/,
      );
    if (PYTHON) {
      const out = JSON.parse(
        execFileSync("python3", ["-I", "-c", READ_SCRIPT, path], {
          encoding: "utf8",
        }),
      );
      assert.equal(out.bad, null);
      return out.entries.map(({ name, data }) => {
        const bytes = new Uint8Array(Buffer.from(data, "base64"));
        return { name, bytes, text: new TextDecoder().decode(bytes) };
      });
    }
    // unzip only: list the names and print every file.
    const names = execFileSync("unzip", ["-Z1", path], { encoding: "utf8" })
      .split("\n")
      .filter(Boolean);
    return names.map((name) => {
      const bytes = new Uint8Array(execFileSync("unzip", ["-p", path, name]));
      return { name, bytes, text: new TextDecoder().decode(bytes) };
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const HAS_READER = PYTHON || UNZIP;
const NO_READER =
  "No zip reader on this machine: neither python3 nor unzip runs.";

/** The relative link destinations of `markdown`'s images and links. */
const links = (markdown) =>
  [...markdown.matchAll(/!?\[[^\]]*\]\(([^)\s]+)\)/g)].map((m) => m[1]);

// ── Tests ────────────────────────────────────────────────────────────────

test("an internal export: the zip opens and holds the .md, each figure as PNG and SVG, and the images", async (t) => {
  if (!HAS_READER) return t.skip(NO_READER);
  const { result, drawer, fetcher } = await exportOf("internal");
  assert.equal(result.fileName, "solution-design.zip");
  const files = await openZip(result.blob);
  const names = files.map((file) => file.name);
  assert.deepEqual(names, result.entries);
  assert.deepEqual(names, [
    "solution-design.md",
    "figures/1-shop.png",
    "figures/1-shop.svg",
    "figures/2-shop.png",
    "figures/2-shop.svg",
    "figures/3-shop.png",
    "figures/3-shop.svg",
    "images/1-team-logo.svg",
    "images/2-internal-chart.webp",
    "images/3-guide-photo.jpg",
  ]);
  const md = files[0].text;
  assert.equal(md, result.markdown);
  // Every link resolves to a file in the zip.
  const targets = links(md);
  assert.ok(targets.length >= 6, targets.join(", "));
  for (const target of targets)
    assert.ok(names.includes(decodeURI(target)), `${target} is in the zip`);
  // The files are the drawer's and the fetcher's bytes.
  assert.deepEqual(files[1].bytes, PNG(1));
  assert.match(files[2].text, /^<svg /);
  assert.deepEqual(files[7].bytes, IMAGES[A1].bytes);
  assert.match(files[6].text, /<text>visual<\/text>/);
  // The same figure embedded four times (a whole story included) is drawn once.
  assert.equal(md.split("](figures/1-shop.png)").length - 1, 4);
  assert.ok(md.includes(`> ${SENTINEL} caption override.`));
  // The internal export keeps its internal text and asks for internal figures.
  assert.ok(md.includes(`${SENTINEL} internal paragraph.`));
  assert.ok(
    drawer.requests.every((request) => request.audience === "internal"),
  );
  assert.ok(drawer.requests.every((request) => request.theme === "light"));
  // The root's images come from the page's source, an included one from its document.
  assert.deepEqual(
    fetcher.requests.map((r) => [r.assetId, r.source.kind]),
    [
      [A1, "publication"],
      [A4, "publication"],
      [A3, "document"],
      [A2, "publication"],
    ],
  );
});

test("the .md: cover front matter only, figures with captions, a story step's figure and text, cards as text", async () => {
  const { result, drawer } = await exportOf("internal");
  const md = result.markdown;
  assert.ok(
    md.startsWith(
      '---\ntitle: "Solution design"\ncustomer: "Acme"\ndate: "2026-10-17"\n---\n\n# Solution {#solution}\n',
    ),
    md.slice(0, 200),
  );
  assert.ok(!md.includes("STOREDKEY"), "the stored front matter is gone");
  assert.ok(!md.includes("Stored title"));
  assert.ok(!md.includes("audience:"));
  // A diagram: its figure with the caption as text alternative.
  assert.ok(md.includes("![Shop overview](figures/1-shop.png)"), md);
  // A story step: its heading, its figure and its text.
  assert.match(
    md,
    /## Orders\n\n!\[Orders\]\(figures\/2-shop\.png\)\n\nStory step `st-one` of Shop\.\n\n> The shop writes orders\./,
  );
  assert.deepEqual(
    drawer.requests.map((r) => [r.lens, r.step ?? null]),
    [
      ["technical", null],
      ["technical", "st-one"],
      ["visual", null],
    ],
  );
  // A whole story: its heading, the diagram's figure and its steps.
  assert.match(
    md,
    /## Shop: story\n\n!\[Shop: story\]\(figures\/1-shop\.png\)\n\nThe story of this diagram, 2 step\(s\)\./,
  );
  // lens=visual: the visual lens.
  assert.ok(md.includes("![Shop](figures/3-shop.png)"));
  // An element and a catalog card keep their card text.
  assert.ok(md.includes("Element `web` of Shop."));
  assert.ok(md.includes("Catalog entry `catalog/aws/compute/ec2`."));
  // Includes are inlined; attached images rewritten; the missing one is the note.
  assert.ok(
    md.includes(
      "Guide intro for everyone. ![Guide photo](images/3-guide-photo.jpg)",
    ),
  );
  assert.ok(md.includes(`Closing words. ${FLATTEN_NOTES.unavailable}`));
  assert.ok(!md.includes("asset:"));
});

test("a customer export: no internal text, embed, include or node label in any file; figures drawn for customers", async (t) => {
  if (!HAS_READER) return t.skip(NO_READER);
  const { result, drawer, fetcher } = await exportOf("customer");
  const files = await openZip(result.blob);
  for (const file of files) {
    assert.ok(
      !file.text.includes(SENTINEL),
      `${file.name} holds no internal text`,
    );
    assert.ok(!file.text.includes("STOREDKEY"), file.name);
    assert.ok(!file.text.includes("Internal chart"), file.name);
    assert.ok(!file.text.includes("hidden included"), file.name);
  }
  assert.ok(drawer.requests.length > 0);
  assert.ok(
    drawer.requests.every((request) => request.audience === "customer"),
    JSON.stringify(drawer.requests),
  );
  // The internal image is never fetched; the public ones are.
  assert.ok(!fetcher.requests.some((r) => r.assetId === A4));
  assert.deepEqual(
    files.map((file) => file.name),
    [
      "solution-design.md",
      "figures/1-shop.png",
      "figures/1-shop.svg",
      "figures/2-shop.png",
      "figures/2-shop.svg",
      "figures/3-shop.png",
      "figures/3-shop.svg",
      "images/1-team-logo.svg",
      "images/2-guide-photo.jpg",
    ],
  );
  const md = files[0].text;
  assert.ok(md.includes("Intro for everyone."));
  assert.ok(md.includes("Guide intro for everyone."));
  assert.ok(
    md.includes("The story of this diagram, 1 step(s)."),
    "the internal step is gone",
  );
  assert.ok(
    md.includes("Web shop"),
    "the customer's figure label is in the SVG and card",
  );
  assert.ok(files[2].text.includes("<text>Web shop</text>"));
  for (const target of links(md))
    assert.ok(result.entries.includes(decodeURI(target)), target);
});

test("DG-593: the .md says a table chart's rows are not in it; a chart with its own rows is as before", async () => {
  const chart = ID(40);
  const written = async (yaml) => {
    const plan = await planFlatten(`::chart-asset{ref="ws/${chart}"}\n`, {
      view: "live",
      documentId: ROOT,
      revisionId: ID(1002),
      publicationId: null,
      changedSinceApproval: false,
      embeds: [
        {
          directive: 0,
          name: "chart-asset",
          reference: `ws/${chart}`,
          status: "draft",
          target: {
            documentId: chart,
            kind: "chart",
            title: "Chart",
            revisionId: ID(1040),
            publicationId: null,
          },
        },
      ],
    });
    const result = await buildMarkdownExport({
      plan,
      audience: "internal",
      read: async () => yaml,
      readCatalog,
      drawFigure: fakeDrawer().draw,
      fetchImage: fakeFetcher().fetchImage,
      imageSource: { kind: "publication", publicationId: PUBLICATION },
      cover: {},
      exportedAt: new Date(2026, 9, 17, 10, 0, 0),
    });
    return result.markdown;
  };
  const draft =
    "Draft: not published yet; shown as its latest version you may edit.";
  const table = await written(TABLE_CHART);
  assert.ok(
    table.includes(
      `## Orders on time\n\nBars chart. ${draft}\n\n${CHART_ROWS_NOTE}\n`,
    ),
    table,
  );
  const own = await written(
    "chart: 1\ntitle: Own\nform: bars\ndata:\n  columns:\n    - { key: a, type: text }\n  rows:\n    - [North]\n",
  );
  assert.ok(
    own.endsWith(
      "## Own\n\nBars chart. Draft: not published yet; shown as its latest version you may edit.\n\n| a |\n| --- |\n| North |\n",
    ),
    own,
  );
});

test("restricted and unreadable parts keep flatten's note and are listed in notes", async () => {
  const { result } = await exportOf("internal");
  const md = result.markdown;
  // SECRET (restricted) and REFUSED (read refused) are one note each, plus the image.
  assert.equal(md.split(FLATTEN_NOTES.unavailable).length - 1, 3, md);
  assert.deepEqual(
    result.notes.map((note) => [note.kind, note.what]),
    [
      ["unavailable", "part"],
      ["unavailable", "part"],
      ["unavailable", "image"],
    ],
  );
  assert.ok(
    result.notes.every((note) => note.text === FLATTEN_NOTES.unavailable),
  );
  const customer = (await exportOf("customer")).result;
  assert.deepEqual(
    customer.notes.map((note) => [note.kind, note.what]),
    [
      ["unavailable", "part"],
      ["unavailable", "part"],
      ["unavailable", "image"],
    ],
  );
});

test("a figure the drawer cannot draw keeps the default text and writes no file", async () => {
  for (const fail of [
    new FigureUnsupportedError("audience"),
    new Error("layout never settled"),
  ]) {
    for (const audience of ["internal", "customer"]) {
      const drawer = fakeDrawer({ fail });
      const { result } = await exportOf(audience, { drawer });
      assert.ok(drawer.requests.length > 0);
      assert.ok(drawer.requests.every((r) => r.audience === audience));
      assert.ok(!result.entries.some((name) => name.startsWith("figures/")));
      assert.ok(!result.markdown.includes("figures/"));
      // The default diagram text: its element list.
      assert.ok(result.markdown.includes("Elements ("), result.markdown);
      assert.ok(result.markdown.includes("Story step `st-one` of Shop."));
      if (audience === "customer")
        assert.ok(!result.markdown.includes(SENTINEL));
    }
  }
});

test("a customer export the filter refuses rejects with CustomerExportError, unchanged", async () => {
  const text = "# Report\n\n:::internal\nNever closed.\n";
  await assert.rejects(
    exportOf("customer", { text }),
    (error) =>
      error instanceof CustomerExportError &&
      error.code === "unclosed-internal",
  );
  // The internal export of the same text is fine.
  const { result } = await exportOf("internal", { text });
  assert.ok(result.markdown.includes("Never closed."));
});

test("safe names: hostile titles never escape, collide or vanish", async () => {
  const hostile = [
    "../../etc/passwd",
    "..\\..\\windows\\system32",
    "/absolute/path",
    ".hidden",
    "CON",
    "nul",
    "Lpt1",
    "🚀🔥",
    "",
    "a".repeat(500),
    "日本語のタイトル".repeat(30),
    "tab\tnew\nline\u0000nul\u202eevil",
    'quotes "and" <angle> | pipes ? * :',
    "trailing dots...",
  ];
  const name = entryNamer();
  const seen = new Set();
  for (const title of hostile) {
    const stem = safeStem(title, "document");
    assert.ok(stem.length > 0);
    assert.ok([...stem].length <= STEM_MAX_CHARS, stem);
    assert.ok(new TextEncoder().encode(stem).length <= 160, stem);
    assert.ok(!/[/\\:*?"<>|.]/.test(stem), stem);
    // eslint-disable-next-line no-control-regex -- the test looks for them.
    assert.ok(!/[\u0000-\u001f\u007f-\u009f\u202e]/.test(stem), stem);
    assert.ok(!/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem), stem);
    const entry = name("figures", stem, "png");
    assert.ok(!seen.has(entry.toLowerCase()));
    seen.add(entry.toLowerCase());
    assert.ok(!entry.split("/").includes(".."));
  }
  assert.equal(safeStem("../../etc/passwd", "document"), "etc-passwd");
  assert.equal(safeStem("CON", "document"), "con-file");
  assert.equal(safeStem("🚀🔥", "document"), "document");
  assert.equal(safeStem("", "figure"), "figure");
  assert.equal(safeStem("a".repeat(500), "document"), "a".repeat(80));
  assert.equal(safeStem("Café Übersicht", "document"), "café-übersicht");
  // Repeats get a number, ignoring case.
  const again = entryNamer();
  assert.equal(again(null, "report", "md"), "report.md");
  assert.equal(again(null, "Report", "md"), "Report-2.md");
  assert.equal(
    markdownPath("images/1-café (1).png"),
    "images/1-caf%C3%A9%20%281%29.png",
  );
  // Through the export: the zip's and the .md's names.
  for (const [title, file] of [
    ["../../etc/passwd", "etc-passwd.zip"],
    ["CON", "con-file.zip"],
    ["🚀", "document.zip"],
    ["", "document.zip"],
    ["a".repeat(500), `${"a".repeat(80)}.zip`],
  ]) {
    const { result } = await exportOf("internal", {
      cover: { title, date: "2026-10-17" },
    });
    assert.equal(result.fileName, file);
    assert.equal(result.entries[0], file.replace(/\.zip$/, ".md"));
    for (const entry of result.entries) {
      assert.ok(!entry.startsWith("/") && !entry.startsWith("."), entry);
      assert.ok(!entry.split("/").includes(".."), entry);
    }
  }
});

test("the cover front matter holds only the fields present, as quoted YAML", () => {
  assert.equal(
    coverFrontMatter({
      title: 'A "quoted"\u2028title',
      author: "  ",
      version: null,
      date: new Date(2026, 0, 5),
    }),
    '---\ntitle: "A \\"quoted\\"\\u2028title"\ndate: "2026-01-05"\n---\n',
  );
  assert.equal(coverFrontMatter({ title: "", date: "" }), "");
});

test("the cover front matter escapes the noncharacters U+FFFE and U+FFFF", () => {
  const block = coverFrontMatter({ title: "a￾b￿c", date: "" });
  assert.equal(block, '---\ntitle: "a\\ufffeb\\uffffc"\n---\n');
  assert.ok(!/[￾￿]/.test(block));
});

test('an audience that is not exactly "internal" is a customer export, for the text, every figure and the images', async (t) => {
  if (!HAS_READER) return t.skip(NO_READER);
  // The caller's value is not trusted to be one of the two literals.
  for (const audience of ["Customer", "CUSTOMER", "external", "", null]) {
    const label = JSON.stringify(audience);
    const { result, drawer, fetcher } = await exportOf(audience);
    assert.ok(drawer.requests.length > 0, label);
    assert.deepEqual(
      [...new Set(drawer.requests.map((request) => request.audience))],
      ["customer"],
      label,
    );
    assert.ok(!fetcher.requests.some((r) => r.assetId === A4), label);
    for (const file of await openZip(result.blob)) {
      assert.ok(!file.text.includes(SENTINEL), `${label}: ${file.name}`);
      assert.ok(!file.text.includes("STOREDKEY"), `${label}: ${file.name}`);
    }
  }
});

test("a figure the budget replaced by its note after drawing it is not written", async () => {
  const full = await exportOf("internal");
  const size = new TextEncoder().encode(full.result.markdown).length;
  let cut = 0;
  for (let budget = 100; budget <= size * 2; budget += 25) {
    const { result, drawer } = await exportOf("internal", { budget });
    const figures = result.entries.filter((n) => n.startsWith("figures/"));
    const linked = new Set(links(result.markdown));
    for (const name of figures) {
      const png = name.replace(/\.svg$/, ".png");
      assert.ok(linked.has(markdownPath(png)), `${budget}: ${name} is linked`);
      assert.ok(figures.includes(png.replace(/\.png$/, ".svg")), name);
    }
    // Every request the drawer saw was distinct (the export draws each once).
    if (drawer.requests.length > figures.length / 2) {
      assert.equal(result.truncated, true, String(budget));
      // A tiny budget cuts the root itself (its own note); count the slots
      // replaced by the over-budget note after they were drawn.
      if (result.markdown.includes(FLATTEN_NOTES["over-budget"])) cut += 1;
    }
  }
  assert.ok(cut > 0, "some budget replaced a drawn figure by its note");
});

test("DG-252: a gallery is written as a list of its figures, each its own block, an image item as a picture file", async () => {
  const text = `# Gallery {#gallery}

Before the gallery.
:::gallery{style=strip caption="Two views"}
::image{src=asset:${A1} alt="Team logo" caption="Our team"}
::diagram{ref="ws/${SHOP}" caption="Shop overview"}
::story{ref="ws/${SHOP}" step=st-one}
::image{src=asset:${A3}}
:::
After the gallery.
`;
  const { result, fetcher } = await exportOf("internal", { text });
  const md = result.markdown;
  assert.ok(!md.includes(":::"), md);
  assert.ok(!md.includes("::image"), md);
  assert.ok(!md.includes("gallery{"), md);
  // The caption a bold line above the figures, set apart from the text above.
  assert.ok(
    md.includes("Before the gallery.\n\n**Two views**\n\n![Team logo]"),
    md,
  );
  // An image item: a picture written as a file, its caption under it.
  assert.ok(
    md.includes(
      "![Team logo](images/1-team-logo.svg)\n\n*Our team*\n\n## Shop",
    ),
    md,
  );
  // Each figure its own block: a blank line before the next item.
  assert.ok(
    md.includes("![Shop overview](figures/1-shop.png)\n\n## Orders\n\n"),
    md,
  );
  assert.match(
    md,
    /## Orders\n\n!\[Orders\]\(figures\/2-shop\.png\)\n\nStory step `st-one` of Shop\.\n\n> The shop writes orders\.\n\nTargets: `web`, `db`\.\n\n!\[Image\]\(images\/2-image\.jpg\)/,
  );
  assert.ok(md.includes("images/2-image.jpg)\n\nAfter the gallery."), md);
  assert.deepEqual(
    fetcher.requests.map((request) => request.assetId),
    [A1, A3],
  );
  assert.deepEqual(
    result.entries.filter((name) => name.startsWith("images/")),
    ["images/1-team-logo.svg", "images/2-image.jpg"],
  );
});

const DRILL_SVG = `<svg xmlns="http://www.w3.org/2000/svg" role="img" width="10" height="10"><title>Shop</title><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml"><div class="react-flow__node" data-id="web" role="button" tabindex="0" aria-roledescription="node" aria-label="Web; opens the architecture diagram “Billing internals”. Press Enter or double-click to open it read-only."><div class="relative" data-slot="mk-tile" data-drill="${SECRET}.yaml" data-component="ws/${SECRET}" title="Expanded from ws/abc#section:intro" data-expanded-from='ws/abc#section:intro'><span>Web shop</span></div></div><img src="data:image/png;base64,AAAA" alt="logo"/></div></foreignObject></svg>`;
const REFERENCE_TEXT = [
  "ws/",
  ".yaml",
  "#section:",
  SECRET,
  "Billing internals",
  "data-drill",
  "data-component",
  "aria-",
  "tabindex",
  'role="button"',
  'title="',
];

test("a figure's SVG loses its references to other documents and its canvas-only attributes", () => {
  const out = staticSvg(DRILL_SVG);
  for (const text of REFERENCE_TEXT) assert.ok(!out.includes(text), text);
  // The root stays a titled image; what the figure shows stays as drawn.
  assert.ok(
    out.startsWith(
      '<svg xmlns="http://www.w3.org/2000/svg" role="img" width="10" height="10"><title>Shop</title>',
    ),
  );
  assert.ok(
    out.includes(
      '<div class="relative" data-slot="mk-tile"><span>Web shop</span></div>',
    ),
  );
  assert.ok(out.includes('<div class="react-flow__node" data-id="web">'));
  assert.ok(out.includes('<img src="data:image/png;base64,AAAA" alt="logo"/>'));
  // A quoted value may hold ">": the attributes after it are still seen.
  assert.equal(
    staticSvg('<svg><g class="a>b" aria-label="ws/x"/></svg>'),
    '<svg><g class="a>b"/></svg>',
  );
  // Text content is not an attribute.
  const text = '<svg><text>role="x" Web</text></svg>';
  assert.equal(staticSvg(text), text);
});

test("the zip's figure SVGs hold no reference to another document", async (t) => {
  if (!HAS_READER) return t.skip(NO_READER);
  const requests = [];
  const drawer = {
    requests,
    draw: async (request) => {
      requests.push(request);
      return { svg: DRILL_SVG, png: PNG(requests.length) };
    },
  };
  const { result } = await exportOf("internal", { drawer });
  const svgs = (await openZip(result.blob)).filter(
    (file) => file.name.startsWith("figures/") && file.name.endsWith(".svg"),
  );
  assert.ok(svgs.length > 0);
  for (const file of svgs)
    for (const text of REFERENCE_TEXT)
      assert.ok(!file.text.includes(text), `${file.name}: ${text}`);
});

test("the image fetcher: no redirect, a body capped as it is read, a body failing part way is one missing image", async (t) => {
  const real = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = real;
  });
  const calls = [];
  let respond = null;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return respond(init);
  };
  const request = { assetId: A1, source: { kind: "document" } };
  const stream = (chunks, fail = null) => {
    const state = { pulled: 0, cancelled: false };
    let i = 0;
    const body = new ReadableStream({
      pull(controller) {
        state.pulled += 1;
        if (i < chunks.length) controller.enqueue(chunks[i++]);
        else if (fail) controller.error(fail());
        else controller.close();
      },
      cancel() {
        state.cancelled = true;
      },
    });
    return { body, state };
  };
  const answer = (body, headers = {}) =>
    new Response(body, {
      status: 200,
      headers: { "content-type": "image/png", ...headers },
    });
  const start = PNG(7);

  // A small image without content-length is read; the request refuses redirects.
  let s = stream([start]);
  respond = () => answer(s.body);
  assert.equal(answer(null).headers.get("content-length"), null);
  const image = await fetchAssetImage(request);
  assert.deepEqual(image, { contentType: "image/png", bytes: start });
  assert.equal(calls[0].init.redirect, "error");
  assert.equal(calls[0].init.credentials, "same-origin");

  // Over the cap without content-length: stops reading and cancels the rest.
  const chunk = new Uint8Array(1024 * 1024);
  chunk.set(start);
  s = stream(Array.from({ length: 40 }, () => chunk));
  respond = () => answer(s.body);
  assert.equal(await fetchAssetImage(request), null);
  assert.equal(s.state.cancelled, true);
  assert.ok(s.state.pulled < 20, `read ${s.state.pulled} MiB`);

  // Exactly the cap is still an image.
  const last = new Uint8Array(IMAGE_MAX_BYTES - 15 * 1024 * 1024);
  s = stream([...Array.from({ length: 15 }, () => chunk), last]);
  respond = () => answer(s.body);
  assert.equal((await fetchAssetImage(request))?.bytes.length, IMAGE_MAX_BYTES);

  // A declared length over the cap is refused before reading.
  s = stream([start]);
  respond = () =>
    answer(s.body, { "content-length": String(IMAGE_MAX_BYTES + 1) });
  assert.equal(await fetchAssetImage(request), null);

  // A body that fails part way: that one image is missing, nothing throws.
  s = stream([start], () => new TypeError("terminated"));
  respond = () => answer(s.body);
  assert.equal(await fetchAssetImage(request), null);

  // A refused redirect (fetch rejects) is a missing image too.
  respond = () => {
    throw new TypeError("fetch failed");
  };
  assert.equal(await fetchAssetImage(request), null);

  // Aborted while reading the body: the export's abort goes on.
  const controller = new AbortController();
  s = stream([start], () => {
    controller.abort();
    return controller.signal.reason;
  });
  respond = () => answer(s.body);
  await assert.rejects(fetchAssetImage(request, controller.signal), {
    name: "AbortError",
  });
});

// ── DG-261: a project's logo ─────────────────────────────────────────────

const PROJECT = ID(40);
const OTHER_PROJECT = ID(41);
const LOGO = ID(60);
const LOGO_ASSET = "aaaaaaaa-0000-4000-8000-000000000060";
const PROJECT_FILES = {
  [PROJECT]: `name: Atlas
type: product
stage: building
summary: Architecture diagrams kept as YAML.
image: ws/${LOGO}
`,
  [OTHER_PROJECT]: "name: Plain\ntype: tool\nstage: idea\n",
};
const PROJECT_TEXT = `# Portfolio

::project{ref="ws/${PROJECT}"}

::project{ref="ws/${OTHER_PROJECT}"}

::project{ref="ws/${PROJECT}" show=name}
`;

function projectPlan(text = PROJECT_TEXT) {
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  const embeds = [];
  parsed.directives.forEach((d, directive) => {
    if (d.name !== "project") return;
    const documentId = d.attributes.ref.slice(3);
    embeds.push({
      directive,
      name: d.name,
      reference: d.attributes.ref,
      status: "published",
      target: {
        documentId,
        kind: "project",
        title: "Stored title",
        revisionId: ID(2000 + Number(documentId.slice(-3))),
        publicationId: null,
      },
    });
  });
  return planFlatten(
    text,
    { view: "live", documentId: ROOT, embeds },
    {
      documentId: ROOT,
    },
  );
}

async function projectExport(audience, resolveImage) {
  const fetched = [];
  const result = await buildMarkdownExport({
    plan: await projectPlan(),
    audience,
    read: async (target) => PROJECT_FILES[target.documentId],
    fetchImage: async (request) => {
      fetched.push(request);
      return request.assetId === LOGO_ASSET
        ? { contentType: "image/png", bytes: PNG(7) }
        : null;
    },
    ...(resolveImage ? { resolveImage } : {}),
    cover: { title: "Portfolio", date: "2026-10-26" },
    exportedAt: new Date(2026, 9, 26, 10, 0, 0),
  });
  return { result, fetched };
}

const LINE =
  "**Atlas** (product, building) — Architecture diagrams kept as YAML\\.";

test("DG-261: a project's logo is written once beside its line, for both audiences", async (t) => {
  for (const audience of ["internal", "customer"]) {
    const resolved = [];
    const source = { kind: "publication", publicationId: ID(91) };
    const { result, fetched } = await projectExport(
      audience,
      async (documentId) => {
        resolved.push(documentId);
        return { assetId: LOGO_ASSET, source };
      },
    );
    const md = result.markdown;
    const logo = result.entries.find((name) => name.startsWith("images/"));
    assert.ok(logo, result.entries.join(", "));
    assert.match(logo, /^images\/1-atlas\.png$/);
    // The logo stands just above the server's line, in its own block.
    assert.ok(md.includes(`![Atlas](${logo})\n\n${LINE}`), md);
    // A project without a logo is its line alone.
    assert.ok(md.includes("**Plain** (tool, idea)"), md);
    assert.equal(md.split("](images/").length - 1, 2, md);
    // One resolve and one fetch for the logo, however often it is embedded.
    assert.deepEqual(resolved, [LOGO]);
    assert.deepEqual(fetched, [{ assetId: LOGO_ASSET, source }]);
    assert.deepEqual(result.notes, []);
    if (!HAS_READER) {
      t.diagnostic(NO_READER);
      continue;
    }
    const files = await openZip(result.blob);
    const file = files.find((entry) => entry.name === logo);
    assert.deepEqual(file?.bytes, PNG(7));
  }
});

test("DG-261: a logo that cannot be resolved or fetched leaves the line alone, with no note", async () => {
  const cases = [
    undefined,
    async () => null,
    async () => {
      throw new Error("offline");
    },
    async () => ({
      assetId: "aaaaaaaa-0000-4000-8000-000000000099",
      source: { kind: "document" },
    }),
  ];
  for (const resolveImage of cases) {
    const { result } = await projectExport("internal", resolveImage);
    assert.ok(result.markdown.includes(`\n\n${LINE}`), result.markdown);
    assert.ok(!result.markdown.includes("images/"), result.markdown);
    assert.ok(!result.entries.some((name) => name.startsWith("images/")));
    assert.deepEqual(result.notes, []);
  }
});

// ── DG-258: a product's default icon ─────────────────────────────────────

const PRODUCT = ID(42);
const PLAIN_PRODUCT = ID(43);
const ICON = ID(61);
const ICON_ASSET = "aaaaaaaa-0000-4000-8000-000000000061";
const PRODUCT_FILES = {
  [PRODUCT]: `name: Data Gateway
summary: Moves data from private networks.
defaults:
  icon: ws/${ICON}
`,
  [PLAIN_PRODUCT]: "name: Plain product\n",
};
const PRODUCT_TEXT = `# Products

::product{ref="ws/${PRODUCT}"}

::product{ref="ws/${PLAIN_PRODUCT}"}

::product{ref="ws/${PRODUCT}" show=icon}

::product{ref="ws/${PRODUCT}" show=name}
`;

async function productExport(audience, resolveImage) {
  const parsed = parseDocumentBody(
    PRODUCT_TEXT,
    documentBodyStart(PRODUCT_TEXT),
  );
  const embeds = [];
  parsed.directives.forEach((d, directive) => {
    if (d.name !== "product") return;
    const documentId = d.attributes.ref.slice(3);
    embeds.push({
      directive,
      name: d.name,
      reference: d.attributes.ref,
      status: "published",
      target: {
        documentId,
        kind: "product",
        title: "Stored title",
        revisionId: ID(2000 + Number(documentId.slice(-3))),
        publicationId: null,
      },
    });
  });
  const fetched = [];
  const result = await buildMarkdownExport({
    plan: await planFlatten(
      PRODUCT_TEXT,
      { view: "live", documentId: ROOT, embeds },
      { documentId: ROOT },
    ),
    audience,
    read: async (target) => PRODUCT_FILES[target.documentId],
    fetchImage: async (request) => {
      fetched.push(request);
      return request.assetId === ICON_ASSET
        ? { contentType: "image/png", bytes: PNG(8) }
        : null;
    },
    ...(resolveImage ? { resolveImage } : {}),
    cover: { title: "Products", date: "2026-10-31" },
    exportedAt: new Date(2026, 9, 31, 10, 0, 0),
  });
  return { result, fetched };
}

const PRODUCT_LINE = "**Data Gateway** — Moves data from private networks\\.";

test("DG-258: a product's icon is written once beside its line, for every show form and both audiences", async (t) => {
  for (const audience of ["internal", "customer"]) {
    const resolved = [];
    const source = { kind: "publication", publicationId: ID(93) };
    const { result, fetched } = await productExport(
      audience,
      async (documentId) => {
        resolved.push(documentId);
        return { assetId: ICON_ASSET, source };
      },
    );
    const md = result.markdown;
    const icon = result.entries.find((name) => name.startsWith("images/"));
    assert.ok(icon, result.entries.join(", "));
    assert.match(icon, /^images\/1-data-gateway\.png$/);
    // The icon stands just above the server's line, in its own block, for card, icon and name.
    assert.equal(
      md.split(`![Data Gateway](${icon})\n\n${PRODUCT_LINE}`).length - 1,
      3,
      md,
    );
    // A product without an icon is its line alone.
    assert.ok(md.includes("\n\n**Plain product**"), md);
    assert.equal(md.split("](images/").length - 1, 3, md);
    assert.deepEqual(resolved, [ICON]);
    assert.deepEqual(fetched, [{ assetId: ICON_ASSET, source }]);
    assert.deepEqual(result.notes, []);
    if (!HAS_READER) {
      t.diagnostic(NO_READER);
      continue;
    }
    const files = await openZip(result.blob);
    assert.deepEqual(files.find((entry) => entry.name === icon)?.bytes, PNG(8));
  }
});

test("DG-258: an icon that cannot be resolved or fetched leaves the product line alone, with no note", async () => {
  for (const resolveImage of [undefined, async () => null]) {
    const { result } = await productExport("internal", resolveImage);
    assert.ok(result.markdown.includes(`\n\n${PRODUCT_LINE}`), result.markdown);
    assert.ok(!result.markdown.includes("images/"), result.markdown);
    assert.deepEqual(result.notes, []);
  }
});

// ── DG-155: Image assets (`ws/<id>` pictures) ─────────────────────────────

const PHOTO = ID(70);
const SECRET_IMAGE = ID(71);
const PHOTO_ASSET = "aaaaaaaa-0000-4000-8000-000000000070";
const PHOTO_SOURCE = { kind: "publication", publicationId: ID(92) };
const IMAGE_TEXT = `# Images

A photo ![Team photo](ws/${PHOTO}) of the team.

![Team photo again](<ws/${PHOTO}>)

:::gallery{caption="Views"}
::image{src="ws/${PHOTO}" alt="Gallery photo"}
:::

![Secret plan](ws/${SECRET_IMAGE})

Code stays as written: \`![Code](ws/${PHOTO})\`.
`;
const CODE_LINE = `Code stays as written: \`![Code](ws/${PHOTO})\`.`;

/** A resolver that finds the photo only, recording every document it is asked for. */
const photoResolver = (resolved) => async (documentId) => {
  resolved.push(documentId);
  return documentId === PHOTO
    ? { assetId: PHOTO_ASSET, source: PHOTO_SOURCE }
    : null;
};

async function imageExport(audience, resolveImage, text = IMAGE_TEXT) {
  const fetched = [];
  const result = await buildMarkdownExport({
    plan: await planFlatten(
      text,
      { view: "live", documentId: ROOT, embeds: [] },
      { documentId: ROOT },
    ),
    audience,
    read: async () => undefined,
    fetchImage: async (request) => {
      fetched.push(request);
      return request.assetId === PHOTO_ASSET
        ? { contentType: "image/png", bytes: PNG(9) }
        : null;
    },
    ...(resolveImage ? { resolveImage } : {}),
    cover: { title: "Images", date: "2026-10-31" },
    exportedAt: new Date(2026, 9, 31, 10, 0, 0),
  });
  return { result, fetched };
}

test("DG-155: an Image asset the person reads is written as a file beside the Markdown, every link rewritten to it", async (t) => {
  for (const audience of ["internal", "customer"]) {
    const { result } = await imageExport(audience, photoResolver([]));
    const md = result.markdown;
    const file = "images/1-team-photo.png";
    assert.ok(result.entries.includes(file), result.entries.join(", "));
    // Each picture keeps its own alt text and links the one file.
    assert.ok(md.includes(`A photo ![Team photo](${file}) of the team.`), md);
    assert.ok(md.includes(`![Team photo again](${file})`), md);
    assert.ok(md.includes(`![Gallery photo](${file})`), md);
    // No Image asset link is left, except the one written as code.
    assert.ok(md.includes(CODE_LINE), md);
    assert.equal(md.replace(CODE_LINE, "").includes("ws/"), false, md);
    if (!HAS_READER) {
      t.diagnostic(NO_READER);
      continue;
    }
    const files = await openZip(result.blob);
    assert.deepEqual(files.find((entry) => entry.name === file)?.bytes, PNG(9));
  }
});

test("DG-155: an Image asset the person may not read, or whose picture cannot be fetched, is the unavailable note", async () => {
  const { result } = await imageExport("internal", photoResolver([]));
  const md = result.markdown;
  assert.ok(
    md.includes(`\n\n${FLATTEN_NOTES.unavailable}\n\n${CODE_LINE}`),
    md,
  );
  assert.ok(!md.includes("Secret plan"), md);
  assert.deepEqual(result.notes, [
    { kind: "unavailable", text: FLATTEN_NOTES.unavailable, what: "image" },
  ]);
  assert.deepEqual(result.entries, ["images.md", "images/1-team-photo.png"]);
  // No resolver, a resolver that fails, or a picture that cannot be fetched: every use is the note.
  const cases = [
    undefined,
    async () => {
      throw new Error("offline");
    },
    async () => ({ assetId: ID(99), source: { kind: "document" } }),
  ];
  for (const resolveImage of cases) {
    const { result } = await imageExport("internal", resolveImage);
    assert.deepEqual(result.entries, ["images.md"]);
    assert.equal(result.notes.length, 4, result.markdown);
    assert.ok(
      result.notes.every((n) => n.kind === "unavailable" && n.what === "image"),
    );
    assert.equal(
      result.markdown.split(FLATTEN_NOTES.unavailable).length - 1,
      4,
      result.markdown,
    );
  }
});

test("DG-155: one Image asset used twice, or as a project's logo and in the text, is resolved, fetched and written once", async () => {
  const resolved = [];
  const { result, fetched } = await imageExport(
    "internal",
    photoResolver(resolved),
  );
  assert.deepEqual(resolved, [PHOTO, SECRET_IMAGE]);
  assert.deepEqual(fetched, [{ assetId: PHOTO_ASSET, source: PHOTO_SOURCE }]);
  assert.deepEqual(
    result.entries.filter((name) => name.startsWith("images/")),
    ["images/1-team-photo.png"],
  );
  // The same rule for any `ws/` Image asset: a logo the text also shows is one file.
  const text = `${PROJECT_TEXT}\n![Our logo](ws/${LOGO})\n`;
  const logos = [];
  const logo = await buildMarkdownExport({
    plan: await projectPlan(text),
    audience: "internal",
    read: async (target) => PROJECT_FILES[target.documentId],
    fetchImage: async (request) => {
      logos.push(request);
      return { contentType: "image/png", bytes: PNG(7) };
    },
    resolveImage: async () => ({
      assetId: LOGO_ASSET,
      source: { kind: "document" },
    }),
    cover: { title: "Portfolio", date: "2026-10-31" },
    exportedAt: new Date(2026, 9, 31, 10, 0, 0),
  });
  assert.equal(logos.length, 1);
  assert.deepEqual(
    logo.entries.filter((name) => name.startsWith("images/")),
    ["images/1-atlas.png"],
  );
  assert.ok(
    logo.markdown.includes(`![Atlas](images/1-atlas.png)\n\n${LINE}`),
    logo.markdown,
  );
  assert.ok(
    logo.markdown.includes("![Our logo](images/1-atlas.png)"),
    logo.markdown,
  );
});

// ── DG-296: a follow-up's story parts ───────────────────────────────────────

// Criterion 8: a follow-up exports with its `::scene` parts written out as live content for both
// audiences: a readable slide scene its title and words, a native scene its kind and words, and a
// scene the reader may not read the restricted placeholder with no title or words.
const TOUR = ID(70);
const TOUR_REV = ID(1070);
const TOUR_TEXT = `---
kind: customer-pitch
template: corporate
title: Platform tour
story:
  scenes:
    - type: slide
      id: s-open
    - type: diagram
      id: sc-arch
      title: "The architecture"
      ref: ws/${SHOP}
      explanation: "How the platform parts fit."
    - type: slide
      id: s-keys
  routes:
    - { title: Main, id: rt-main, default: true, stops: [s-open, sc-arch, s-keys] }
---

--- {#s-open}
# Opening

The opening words.

::notes
Secret presenter note.
::

--- {#s-keys}
# Key custody

Secret slide words.
`;
const FOLLOW_UP_TEXT = `# Follow-up: Platform tour — 2026-11-06

## Topics we covered — content stays current

### Scene 1

::scene{ref=ws/${TOUR} scene=s-open}

### Scene 2

::scene{ref=ws/${TOUR} scene=sc-arch}

### Scene 3

::scene{ref=ws/${TOUR} scene=s-keys}
`;

test("DG-296: a follow-up's ::scene parts export as live content, internal and customer", async () => {
  const target = {
    documentId: TOUR,
    kind: "story",
    title: "Platform tour",
    revisionId: TOUR_REV,
    publicationId: null,
  };
  const ok = (id, type, title, extra = {}) => ({
    id,
    status: "ok",
    type,
    title,
    documentId: TOUR,
    revisionId: TOUR_REV,
    revisionKind: "draft",
    ...extra,
  });
  const scenes = [
    [ok("s-open", "slide", "Opening")],
    [ok("sc-arch", "diagram", "The architecture", { documentId: SHOP })],
    [{ id: "s-keys", status: "restricted", fallback: "" }],
  ];
  const embeds = scenes.map((list, directive) => ({
    directive,
    name: "scene",
    reference: `ws/${TOUR}`,
    status: "draft",
    target,
    scenes: list,
  }));
  for (const audience of ["internal", "customer"]) {
    const { markdown } = await buildMarkdownExport({
      plan: await planFlatten(
        FOLLOW_UP_TEXT,
        { view: "live", documentId: ROOT, embeds },
        { documentId: ROOT },
      ),
      audience,
      read: async (part) =>
        part.documentId === TOUR && part.revisionId === TOUR_REV
          ? TOUR_TEXT
          : undefined,
      drawFigure: fakeDrawer().draw,
      fetchImage: fakeFetcher().fetchImage,
      cover: { title: "Follow-up", date: "2026-11-06" },
      exportedAt: new Date(2026, 10, 6, 10, 0, 0),
    });
    for (const words of [
      "#### Opening",
      "> The opening words.",
      "#### The architecture",
      "Diagram scene `sc-arch` of Platform tour.",
      "> How the platform parts fit.",
      "> [This part is restricted.]",
    ])
      assert.ok(
        markdown.includes(words),
        `${audience}: ${words} in:\n${markdown}`,
      );
    for (const leak of [
      "Key custody",
      "Secret slide words",
      "s-keys",
      "Secret presenter note",
      "Part not available",
    ])
      assert.ok(
        !markdown.includes(leak),
        `${audience}: ${leak} in:\n${markdown}`,
      );
  }
});
