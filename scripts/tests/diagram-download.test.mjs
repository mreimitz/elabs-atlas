/**
 * DG-58: a hosted diagram's download carries its source in the file's own metadata (SVG
 * `<metadata>`, the page's `<meta>`, PNG text chunks) and is recorded without holding the
 * download back (owner decision 2026-10-27).
 */
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { stampHtml, stampPng, stampSvg, UNCONTROLLED_COPY } = await load(
  "src/io/download-stamp.ts",
);
const { crc32 } = await load("src/io/zip.ts");
const { diagramDownload, recordDiagramDownload } = await load(
  "src/managed/diagram-download.ts",
);

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const stamp = {
  title: "Lakehouse & <friends> — Zürich",
  source: `https://atlas.test/#m/doc/${id(1)}`,
  revisionId: id(2),
  version: "Latest saved version",
  exportedAt: "2026-10-27T10:00:00.000Z",
};

/** A valid one-pixel PNG: signature, IHDR, IDAT, IEND. */
function onePixelPng() {
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "latin1");
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", header),
      chunk("IDAT", deflateSync(Buffer.from([0, 0, 0, 0, 0]))),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}

/** Every chunk of `png`: `{ type, data }`, its CRC checked. */
function chunks(png) {
  const bytes = Buffer.from(png);
  const out = [];
  for (let at = 8; at < bytes.length;) {
    const length = bytes.readUInt32BE(at);
    const typed = bytes.subarray(at + 4, at + 8 + length);
    assert.equal(bytes.readUInt32BE(at + 8 + length), crc32(typed), "CRC");
    out.push({
      type: typed.subarray(0, 4).toString("latin1"),
      data: typed.subarray(4),
    });
    at += 12 + length;
  }
  return out;
}

test("a PNG gets one text chunk per field right after IHDR; its pixels stay", () => {
  const png = onePixelPng();
  const stamped = stampPng(png, stamp);
  const before = chunks(png),
    after = chunks(stamped);
  assert.deepEqual(
    after.map((c) => c.type),
    ["IHDR", "iTXt", "tEXt", "tEXt", "tEXt", "tEXt", "tEXt", "IDAT", "IEND"],
  );
  assert.deepEqual(after[7].data, before[1].data, "IDAT unchanged");
  const text = Object.fromEntries(
    after
      .filter((c) => c.type === "tEXt")
      .map((c) => {
        const zero = c.data.indexOf(0);
        return [
          c.data.subarray(0, zero).toString("latin1"),
          c.data.subarray(zero + 1).toString("latin1"),
        ];
      }),
  );
  assert.deepEqual(text, {
    Source: stamp.source,
    "Atlas revision": stamp.revisionId,
    "Atlas version": stamp.version,
    "Creation Time": stamp.exportedAt,
    Disclaimer: UNCONTROLLED_COPY,
  });
  // The title is not Latin-1 (an em dash): UTF-8 in an iTXt chunk.
  const title = after[1].data;
  assert.equal(title.subarray(0, 6).toString("latin1"), "Title\0");
  assert.deepEqual([...title.subarray(6, 10)], [0, 0, 0, 0]);
  assert.equal(title.subarray(10).toString("utf8"), stamp.title);
  // Not a PNG: unchanged.
  const other = new Uint8Array([1, 2, 3]);
  assert.equal(stampPng(other, stamp), other);
});

test("an SVG gets a Dublin Core metadata block as its root's first child", () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect/></svg>';
  const stamped = stampSvg(svg, stamp);
  assert.ok(
    stamped.startsWith(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><metadata><rdf:RDF',
    ),
  );
  assert.ok(stamped.endsWith("</metadata><rect/></svg>"));
  for (const part of [
    "<dc:title>Lakehouse &amp; &lt;friends&gt; — Zürich</dc:title>",
    `<dc:source>${stamp.source}</dc:source>`,
    `<dc:identifier>${stamp.revisionId}</dc:identifier>`,
    "<dc:description>Latest saved version</dc:description>",
    `<dc:date>${stamp.exportedAt}</dc:date>`,
    `<dc:rights>${UNCONTROLLED_COPY}</dc:rights>`,
  ])
    assert.ok(stamped.includes(part), part);
  // What is drawn is unchanged: only the metadata block was added.
  assert.equal(stamped.replace(/<metadata>.*<\/metadata>/, ""), svg);
});

test("the interactive page gets atlas meta elements at the start of its head", () => {
  const html =
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>T</title></head><body></body></html>';
  const stamped = stampHtml(html, stamp);
  assert.ok(
    stamped.startsWith(
      '<!doctype html><html lang="en"><head><meta name="atlas:title" content="Lakehouse &amp; &lt;friends&gt; — Zürich">',
    ),
  );
  for (const [name, value] of [
    ["source", stamp.source],
    ["revision", stamp.revisionId],
    ["version", stamp.version],
    ["exported", stamp.exportedAt],
    ["notice", UNCONTROLLED_COPY],
  ])
    assert.ok(
      stamped.includes(`<meta name="atlas:${name}" content="${value}">`),
      name,
    );
  assert.equal(stamped.replace(/<meta name="atlas:[^>]*>/g, ""), html);
});

const location = { origin: "https://atlas.test", pathname: "/" };
const now = new Date("2026-10-27T10:00:00Z");
const shown = (kind, publication = null) => ({
  path: "managed/x",
  document: { id: id(1), kind, title: "Draft title" },
  head: { id: id(2) },
  publication,
  permissions: {},
  settled: true,
});

test("a download names the last saved revision, or the publication a reader is shown", () => {
  assert.deepEqual(diagramDownload(shown("diagram"), location, now), {
    documentId: id(1),
    source: { revisionId: id(2) },
    stamp: {
      title: "Draft title",
      source: `https://atlas.test/#m/doc/${id(1)}`,
      revisionId: id(2),
      version: "Latest saved version",
      exportedAt: "2026-10-27T10:00:00.000Z",
    },
  });
  const publication = {
    id: id(3),
    number: 4,
    revisionId: id(5),
    title: "Published title",
  };
  assert.deepEqual(
    diagramDownload(shown("component", publication), location, now),
    {
      documentId: id(1),
      source: { publicationId: id(3) },
      stamp: {
        title: "Published title",
        source: `https://atlas.test/#m/pub/${id(3)}`,
        revisionId: id(5),
        version: "Published version 4",
        exportedAt: "2026-10-27T10:00:00.000Z",
      },
    },
  );
  // DG-560: a chart draws from its own data, and names the same two sources.
  assert.deepEqual(diagramDownload(shown("chart"), location, now).source, {
    revisionId: id(2),
  });
  assert.deepEqual(
    diagramDownload(shown("chart", publication), location, now).source,
    { publicationId: id(3) },
  );
  // No hosted document, or one not drawn from its own pins: nothing recorded or stamped.
  assert.equal(diagramDownload(null, location, now), null);
  for (const kind of ["doc", "image", "story", "project"])
    assert.equal(diagramDownload(shown(kind), location, now), null, kind);
});

test("a download is recorded without waiting, and a failed record is dropped", async () => {
  const calls = [];
  let reject;
  const client = {
    createDownloadRecord: (...args) => {
      calls.push(args);
      return new Promise((_, no) => (reject = no));
    },
  };
  const download = diagramDownload(shown("diagram"), location, now);
  assert.equal(recordDiagramDownload(client, download, "svg"), undefined);
  assert.deepEqual(calls, [[id(1), { format: "svg", revisionId: id(2) }]]);
  let unhandled = 0;
  const count = () => unhandled++;
  process.on("unhandledRejection", count);
  reject(new Error("503"));
  await new Promise((resolve) => setTimeout(resolve, 10));
  process.off("unhandledRejection", count);
  assert.equal(unhandled, 0);
});
