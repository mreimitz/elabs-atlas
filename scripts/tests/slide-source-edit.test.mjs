// DG-225 deliverable a: the slide editor's span-scoped source edits (src/story/slide-source-edit.ts).
// Every expectation is the exact bytes of the edited source, built from the fixture by replacing
// the one intended line, so a test cannot pass on "something changed".
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import { readTestFixture } from "./helpers/dialect-fixtures.mjs";
import {
  insertBox,
  nudge,
  readBoxGeometry,
  readNotes,
  readSlotText,
  setBoxGeometry,
  setLayout,
  setNotes,
  setSlotText,
} from "../../src/story/slide-source-edit.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");
/** Replaces exactly one whole line of `text` (asserting it is there once). */
function swapLine(text, line, next) {
  const lines = text.split("\n");
  const at = lines.flatMap((l, i) => (l === line ? [i] : []));
  assert.equal(
    at.length,
    1,
    `${JSON.stringify(line)} occurs ${at.length} times`,
  );
  lines[at[0]] = next;
  return lines.join("\n");
}

async function fixtures() {
  const out = [];
  async function walk(dir) {
    for (const entry of await readdir(join(root, dir), { withFileTypes: true }))
      if (entry.isDirectory()) await walk(join(dir, entry.name));
      else if (entry.name.endsWith(".md") && entry.name !== "README.md")
        out.push(join(dir, entry.name));
  }
  await walk("tests/fixtures/presentations");
  await walk("tests/fixtures/stories");
  await walk("tests/fixtures/story-player");
  return out.sort();
}

function boxesOf(slide) {
  const out = [];
  const walk = (nodes) => {
    for (const node of nodes)
      if (node.type === "directive") {
        if (node.name === "box" && node.id) out.push(node.id);
        walk(node.children);
      }
  };
  for (const region of slide.regions) walk(region.nodes);
  return [...new Set(out)];
}

test("a no-op edit returns the identical bytes for every fixture", async () => {
  const files = await fixtures();
  assert.ok(files.length >= 60, `only ${files.length} fixtures found`);
  let edits = 0;
  for (const file of files) {
    const original = await read(file);
    for (const text of [original, original.replace(/\n/g, "\r\n")])
      edits += assertNoOpEdits(text, file);
  }
  assert.ok(edits >= 500, `only ${edits} no-op edits ran`);
});

/**
 * Every edit of `text` that writes back what is there (each slot, the notes, the layout, each
 * box's geometry and a zero nudge) returns `text` byte for byte; returns how many ran.
 */
function assertNoOpEdits(text, file) {
  let edits = 0;
  {
    {
      const parsed = parsePresentation(text);
      const ids = parsed.slides.map((s) => s.attributes.id).filter(Boolean);
      const unique = ids.filter(
        (id) => ids.indexOf(id) === ids.lastIndexOf(id),
      );
      for (const slideId of unique) {
        const slide = parsed.slides.find((s) => s.attributes.id === slideId);
        const results = [];
        const slots = ["title", "subtitle", { region: null }];
        for (const region of slide.regions)
          if (region.name) slots.push({ region: region.name });
        for (const slot of slots) {
          const current = readSlotText(text, slideId, slot);
          if (current.ok)
            results.push(setSlotText(text, slideId, slot, current.value));
        }
        const notes = readNotes(text, slideId);
        if (notes.ok) results.push(setNotes(text, slideId, notes.value));
        const layout = slide.attributes.attributes.find(
          (a) => a.key === "layout",
        );
        if (layout) results.push(setLayout(text, slideId, layout.value));
        for (const box of boxesOf(slide)) {
          const geometry = readBoxGeometry(text, slideId, box);
          if (!geometry.ok) continue;
          results.push(setBoxGeometry(text, slideId, box, geometry.geometry));
          results.push(nudge(text, slideId, box, 0, 0));
        }
        for (const result of results)
          if (result.ok) {
            edits++;
            assert.equal(result.changed, null, `${file} ${slideId}`);
            assert.equal(result.text, text, `${file} ${slideId}`);
          }
      }
    }
  }
  return edits;
}

// DG-225 (binding design): "never a re-serialisation; idempotence test on the pilot". The pilot
// is the active pack's (pack/<id>/checks/fixtures/presentations/), so the walk above, over the
// base folders, does not reach it.
test("the pilot saves byte for byte, and one edit of each kind changes only its own line", async () => {
  const pilot = await readTestFixture(
    "tests/fixtures/presentations/pilot-ai-analysis.md",
  );
  const slides = parsePresentation(pilot).slides;
  assert.ok(slides.length >= 10, `${slides.length} pilot slides`);
  for (const text of [pilot, pilot.replace(/\n/g, "\r\n")])
    assert.ok(assertNoOpEdits(text, "pilot") >= 40);

  const edited = (result) => {
    assert.equal(result.ok, true, result.message);
    assert.notEqual(result.changed, null);
    return result.text;
  };
  const headerOf = (id) =>
    pilot.split("\n").find((l) => l.startsWith(`--- {#${id} `));

  // Slot: the title, and a named region's one-line body.
  const title = readSlotText(pilot, "s-missing", "title");
  assert.equal(title.ok, true);
  assert.equal(
    edited(setSlotText(pilot, "s-missing", "title", `${title.value} now`)),
    swapLine(pilot, `# ${title.value}`, `# ${title.value} now`),
  );
  const date = readSlotText(pilot, "s-cover", { region: "date" });
  assert.equal(date.ok, true);
  assert.equal(
    edited(setSlotText(pilot, "s-cover", { region: "date" }, "Q3 2026")),
    swapLine(pilot, date.value.trim(), "Q3 2026"),
  );

  // Notes: one line of the slide's notes.
  const notes = readNotes(pilot, "s-missing");
  assert.equal(notes.ok, true);
  const [first, ...rest] = notes.value.split("\n");
  assert.equal(
    edited(
      setNotes(pilot, "s-missing", [`${first} Again.`, ...rest].join("\n")),
    ),
    swapLine(pilot, first, `${first} Again.`),
  );

  // layout=: the slide header alone.
  const header = headerOf("s-missing");
  assert.equal(
    edited(setLayout(pilot, "s-missing", "title-content")),
    swapLine(pilot, header, header.replace("title-2-content", "title-content")),
  );

  // Box: the pilot has none, so one is placed on a pilot scene first; a drop then rewrites only
  // that box's line.
  const boxed = edited(
    insertBox(
      pilot,
      "s-layer",
      null,
      { id: "b-probe", x: 4, y: 8, w: 36, h: 40 },
      "Probe",
    ),
  );
  const line = boxed.split("\n").find((l) => l.startsWith(":::box{#b-probe "));
  assert.equal(
    edited(setBoxGeometry(boxed, "s-layer", "b-probe", { x: 10 })),
    swapLine(boxed, line, line.replace("x=4", "x=10")),
  );
});

test("clearing a heading that carries an id is refused and keeps the bytes", () => {
  const text = "--- {#s-a}\n# Old {#h-keep}\n";
  const result = setSlotText(text, "s-a", "title", "");
  assert.equal(result.ok, false);
  assert.equal(result.reason, "invalid-value");
  assert.match(result.message, /needs text/);
  // Without an id, clearing still works.
  assert.equal(setSlotText("--- {#s-a}\n# Old\n", "s-a", "title", "").ok, true);
});

test("code fences inside regions hide --- and ::slot lines from the region scan", () => {
  const text = [
    "--- {#s-a layout=two}",
    "# T",
    "::slot{name=left}",
    "```",
    "---",
    "::slot{name=right}",
    "```",
    "tail",
    "::slot{name=right}",
    "Right body",
    "",
  ].join("\n");
  assert.deepEqual(readSlotText(text, "s-a", { region: "left" }), {
    ok: true,
    value: "```\n---\n::slot{name=right}\n```\ntail",
  });
  assert.deepEqual(readSlotText(text, "s-a", { region: "right" }), {
    ok: true,
    value: "Right body",
  });
  const written = setSlotText(text, "s-a", { region: "right" }, "New");
  assert.equal(written.text, text.replace("Right body", "New"));
  const left = setSlotText(text, "s-a", { region: "left" }, "```\n---\n```");
  assert.equal(
    left.text,
    text.replace("```\n---\n::slot{name=right}\n```\ntail", "```\n---\n```"),
  );
});

test("duplicate boxes, empty slide ids and fenced headings are refused or accepted precisely", () => {
  const twin =
    "--- {#s-a layout=freeform}\n:::box{#b-1 x=1 y=1 w=5 h=5}\n:::\n:::box{#b-1 x=2 y=2 w=5 h=5}\n:::\n";
  const dup = setBoxGeometry(twin, "s-a", "b-1", { x: 3 });
  assert.equal(dup.ok, false);
  assert.equal(dup.reason, "duplicate-box");
  // A slide without an id is not addressable by null or "".
  const noId = "---\n# T\n";
  for (const id of [null, "", undefined]) {
    const result = setSlotText(noId, id, "title", "x");
    assert.equal(result.ok, false);
    assert.equal(result.reason, "unknown-slide");
  }
  // A fenced # line in the default region of a title-less slide is plain code.
  const fenced = setSlotText(
    "--- {#s-a}\nbody\n",
    "s-a",
    { region: null },
    "```sh\n# comment\n```",
  );
  assert.equal(fenced.ok, true);
  assert.equal(fenced.text, "--- {#s-a}\n```sh\n# comment\n```\n");
  const bare = setSlotText(
    "--- {#s-a}\nbody\n",
    "s-a",
    { region: null },
    "# Title",
  );
  assert.equal(bare.ok, false);
});

test("a nudge never moves a box against its arrow, even when the box overflows", () => {
  const text =
    "--- {#s-a layout=freeform}\n:::box{#b-1 x=75 y=10 w=30 h=10}\n:::\n";
  const right = nudge(text, "s-a", "b-1", 1, 0);
  assert.equal(right.ok, true);
  assert.equal(right.text, text);
  assert.equal(right.changed, null);
  // Towards the inside it still moves (clamped into the region), and y is independent.
  assert.equal(
    nudge(text, "s-a", "b-1", -1, 2).text,
    text.replace("x=75 y=10", "x=70 y=12"),
  );
});
