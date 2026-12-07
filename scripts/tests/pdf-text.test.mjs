import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { pdfSays, pdfText } from "./helpers/pdf-text.mjs";

// The walk's check that a story's PDF says nothing of a part the person may not read
// (chartStoryWalk) is only as good as this reading, so the file here is laid out as Chromium
// writes one: letters by glyph code, one font map each, a form inside a page, tagged figures.

/** A PDF's bytes from `[head, stream?]` by object number. */
function pdf(objects) {
  const parts = ["%PDF-1.4\n"];
  for (const [id, [head, stream]] of Object.entries(objects)) {
    if (stream === undefined) {
      parts.push(`${id} 0 obj\n<<${head}>>\nendobj\n`);
      continue;
    }
    const packed = deflateSync(Buffer.from(stream, "latin1"));
    parts.push(
      `${id} 0 obj\n<<${head} /Filter /FlateDecode /Length ${packed.length}>> stream\n`,
      packed,
      "\nendstream\nendobj\n",
    );
  }
  return Buffer.concat(
    parts.map((part) =>
      typeof part === "string" ? Buffer.from(part, "latin1") : part,
    ),
  );
}

const file = pdf({
  1: ["/Title <FEFF00530074006F00720079> /Creator (Chromium)"],
  2: ["/Type /Page /Contents 4 0 R"],
  3: ["/Type /Page /Contents 5 0 R"],
  // "On" in one-digit-pair codes, "time" from a range, across two lines.
  4: [
    "",
    "BT\n/F6 12 Tf\n1 0 0 -1 0 0 Tm\n<01> Tj\n5 0 Td <02> Tj\nET\nq\n/X8 Do\nQ",
  ],
  5: ["", "BT\n/F9 12 Tf\n<0003> Tj\nET"],
  6: ["/Type /Font /ToUnicode 7 0 R"],
  7: [
    "",
    "1 begincodespacerange\n<00> <FF>\nendcodespacerange\n2 beginbfchar\n<01> <004F>\n<02> <006E>\nendbfchar\n1 beginbfrange\n<0A> <0C> <0061>\nendbfrange",
  ],
  8: ["/Type /XObject /Subtype /Form", "BT\n/F6 9 Tf\n<0A0B0C> Tj\nET"],
  9: ["/Type /Font"],
  10: ["/Type /StructElem /S /Figure /Alt (Below \\(90 %\\))"],
  11: ["/Type /Pages /Kids [2 0 R 3 0 R]"],
});

test("a page's text holds its letters and those of the forms it paints", () => {
  const { pages } = pdfText(file);
  assert.equal(pages.length, 2);
  assert.equal(pages[0], "Onabc");
});

test("a letter without a map is not read as nothing", () => {
  assert.equal(pdfText(file).pages[1], "�");
});

test("the title and a figure's alternative text are read beside the pages", () => {
  const { rest } = pdfText(file);
  assert.deepEqual(rest.split("\n"), ["Story", "Chromium", "Below (90 %)"]);
});

test("words are found across a line's end, and only where they are", () => {
  assert.equal(pdfSays("ended theyear below", "ended the year"), true);
  assert.equal(pdfSays("ended the month", "ended the year"), false);
});
