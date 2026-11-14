/**
 * DG-254 (RS-20 contract §9): editing one section of a document. A section edit never changes a
 * character outside its slice (over a document with includes, a container, nested headings and
 * research bundle parts), never changes the front matter, and finds its slice again from the
 * heading ids after every write-back, also when the text before it has moved.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module } = await runnerImport(`${root}src/managed/section-edit.ts`, {
  configFile: false,
  root,
});
const {
  openSection,
  sectionChange,
  sectionSpan,
  sectionText,
  writeSection,
  sectionTrail,
} = module;
const { module: includes } = await runnerImport(
  `${root}server/managed/document-includes.mjs`,
  { configFile: false, root },
);
const { sectionRange } = includes;
const { module: references } = await runnerImport(
  `${root}server/managed/document-references.mjs`,
  { configFile: false, root },
);
const { addHeadingIds } = references;
const { module: webMenu } = await runnerImport(
  `${root}src/managed/document-web/web-menu.ts`,
  { configFile: false, root },
);
const { deriveWebMenu } = webMenu;

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
let counter = 0;
/** Every heading's id, as a save gives them (`addHeadingIds`), with ids a test can read. */
const ids = (text) =>
  addHeadingIds(text, {
    randomId: (length) =>
      (++counter).toString(36).padStart(length, "0").slice(-length),
  }).text;

const DOCUMENT = [
  "---",
  "title: Sections",
  "summary: One document",
  "---",
  "# Intro",
  "",
  "Intro text.",
  "",
  "## Detail {#detail}",
  "",
  "Detail text.",
  "",
  `::include{ref=ws/${uuid(1)}}`,
  "",
  "### Deep",
  "",
  "Deep text.",
  "",
  ":::internal",
  "## Inside {#inside}",
  "",
  "Inside text.",
  "",
  "# Inside top {#inside-top}",
  ":::",
  "",
  "## Other {#other}",
  "",
  `::include{ref=ws/${uuid(2)}}`,
  "",
  "# Last {#last}",
  "",
  "Last text.",
  "",
].join("\n");

/** Asserts that `after` is `before` with only `before.slice(start, end)` replaced by `slice`. */
function onlySliceChanged(before, span, after, slice) {
  assert.equal(after.slice(0, span.start), before.slice(0, span.start));
  assert.equal(
    after.slice(after.length - (before.length - span.end)),
    before.slice(span.end),
  );
  assert.equal(
    after.slice(span.start, after.length - (before.length - span.end)),
    slice,
  );
}

test("opening a section adds the missing heading ids and cuts the slice by DG-142's section rule", () => {
  const opened = openSection(DOCUMENT, { id: "detail" }, ids);
  assert.ok(opened);
  // Every heading has an id now; nothing else changed.
  assert.equal(opened.text.replace(/ \{#s-[a-z0-9]{3}\}/g, ""), DOCUMENT);
  assert.match(opened.text, /# Intro \{#s-[a-z0-9]{3}\}/);
  assert.match(opened.text, /### Deep \{#s-[a-z0-9]{3}\}/);
  assert.deepEqual(opened.anchor, { id: "detail", until: "other" });
  const range = sectionRange(opened.text, "detail");
  assert.deepEqual(sectionSpan(opened.text, opened.anchor), {
    start: range.start,
    end: range.end,
  });
  // The slice holds the include, the nested heading and the container, and stops at Other.
  const slice = sectionText(opened.text, opened.anchor);
  assert.ok(slice.startsWith("## Detail {#detail}\n"));
  assert.ok(slice.includes(`::include{ref=ws/${uuid(1)}}`));
  assert.ok(slice.includes(":::internal"));
  assert.ok(!slice.includes("## Other"));
  // By where its line starts, too; the last section runs to the end of the text.
  const last = openSection(
    DOCUMENT,
    { offset: DOCUMENT.indexOf("# Last") },
    ids,
  );
  assert.deepEqual(last.anchor, { id: "last", until: null });
  assert.ok(sectionText(last.text, last.anchor).endsWith("Last text.\n"));
  // Inside a container the section ends at the container's closing line.
  const inside = openSection(DOCUMENT, { id: "inside-top" }, ids);
  assert.equal(
    sectionText(inside.text, inside.anchor),
    "# Inside top {#inside-top}\n",
  );
  // No such heading: no section.
  assert.equal(openSection(DOCUMENT, { id: "missing" }, ids), null);
  assert.equal(openSection(DOCUMENT, { offset: 3 }, ids), null);
});

test("a section edit never changes text outside its slice", () => {
  const opened = openSection(DOCUMENT, { id: "detail" }, ids);
  const before = opened.text;
  const span = sectionSpan(before, opened.anchor);
  for (const slice of [
    "## Detail {#detail}\n\nNew detail.\n",
    // A heading typed inside the slice at the section's own level stays inside it.
    "## Detail {#detail}\n\nText.\n\n## Typed sibling\n\nMore.\n\n# Typed top\n",
    // A last line without its line break gets the section's own break back.
    "## Detail {#detail}\n\nNo break at the end",
    // Includes and containers are changed only inside the slice.
    `## Detail {#detail}\n\n::include{ref=ws/${uuid(9)}}\n\n:::internal\nHidden.\n:::\n`,
  ]) {
    const written = writeSection(before, opened.anchor, slice);
    assert.equal(written.kind, "written");
    const expected = slice.endsWith("\n") ? slice : `${slice}\n`;
    onlySliceChanged(before, span, written.text, expected);
    assert.deepEqual(written.anchor, opened.anchor);
    assert.equal(sectionText(written.text, written.anchor), expected);
  }
  // A section at the end of the text keeps the slice as typed.
  const last = openSection(DOCUMENT, { id: "last" }, ids);
  const lastSpan = sectionSpan(last.text, last.anchor);
  const written = writeSection(last.text, last.anchor, "# Last {#last}\n\nEnd");
  onlySliceChanged(last.text, lastSpan, written.text, "# Last {#last}\n\nEnd");
  // A section in a container: the closing line and everything after it stay.
  const inside = openSection(DOCUMENT, { id: "inside" }, ids);
  const insideSpan = sectionSpan(inside.text, inside.anchor);
  const changed = writeSection(
    inside.text,
    inside.anchor,
    "## Inside {#inside}\n\nChanged.\n",
  );
  onlySliceChanged(
    inside.text,
    insideSpan,
    changed.text,
    "## Inside {#inside}\n\nChanged.\n",
  );
});

test("a section edit keeps CRLF line endings at its end", () => {
  const crlf = DOCUMENT.replace(/\n/g, "\r\n");
  const opened = openSection(crlf, { id: "detail" }, ids);
  const span = sectionSpan(opened.text, opened.anchor);
  const written = writeSection(
    opened.text,
    opened.anchor,
    "## Detail {#detail}\r\n\r\nShort",
  );
  onlySliceChanged(
    opened.text,
    span,
    written.text,
    "## Detail {#detail}\r\n\r\nShort\r\n",
  );
});

test("research bundle parts end a section", () => {
  const bundle = [
    "---",
    "kind: research",
    "title: Bundle",
    "---",
    "# Topic {#topic}",
    "",
    "Topic text.",
    "",
    '::part{path="notes/b"}',
    "---",
    "title: B",
    "---",
    "# B {#b}",
    "",
    "B text.",
    "",
  ].join("\n");
  const opened = openSection(bundle, { id: "topic" }, ids);
  assert.deepEqual(opened.anchor, { id: "topic", until: null });
  assert.equal(
    sectionText(opened.text, opened.anchor),
    "# Topic {#topic}\n\nTopic text.\n\n",
  );
  const span = sectionSpan(opened.text, opened.anchor);
  const written = writeSection(
    opened.text,
    opened.anchor,
    "# Topic {#topic}\n\nChanged.\n\n",
  );
  onlySliceChanged(
    opened.text,
    span,
    written.text,
    "# Topic {#topic}\n\nChanged.\n\n",
  );
});

test("the front matter cannot change through a section edit", () => {
  const opened = openSection(
    DOCUMENT,
    { offset: DOCUMENT.indexOf("# Intro") },
    ids,
  );
  // The slice starts after the front matter, which a slice's own `---` lines never reach.
  assert.ok(sectionText(opened.text, opened.anchor).startsWith("# Intro"));
  const frontEnd = opened.text.indexOf("# Intro");
  for (const slice of [
    "---\ntitle: Changed\n---\n# Intro\n",
    "...\n# Intro\n",
  ]) {
    const written = writeSection(opened.text, opened.anchor, slice);
    assert.equal(written.kind, "written");
    assert.equal(
      written.text.slice(0, frontEnd),
      opened.text.slice(0, frontEnd),
    );
  }
  // A text without front matter: a slice at the top that would become front matter is refused.
  const bare = "# Top {#top}\n\nText.\n\n# Next {#next}\n";
  const top = openSection(bare, { id: "top" }, ids);
  const refused = writeSection(
    bare,
    top.anchor,
    "---\ntitle: Sneaked\n---\n# Top {#top}\n",
  );
  assert.deepEqual(refused, { kind: "front-matter" });
  // An unclosed `---` at the top would make the whole text front matter: refused too.
  assert.deepEqual(writeSection(bare, top.anchor, "---\n# Top {#top}\n"), {
    kind: "front-matter",
  });
});

test("repeated edits find the slice again from the ids, also after the text before it moved", () => {
  const opened = openSection(DOCUMENT, { id: "other" }, ids);
  let text = opened.text;
  let anchor = opened.anchor;
  for (let round = 1; round <= 4; round++) {
    // The text before the section moves between edits: another save adds and removes lines,
    // as a save that gives an earlier heading its id does.
    text = text.replace(
      "Intro text.\n",
      `Intro text.\n${"Moved line.\n".repeat(round)}`,
    );
    const span = sectionSpan(text, anchor);
    assert.ok(text.slice(span.start).startsWith("## Other {#other}\n"));
    const slice = `## Other {#other}\n\nRound ${round}.\n\n`;
    const written = writeSection(text, anchor, slice);
    assert.equal(written.kind, "written");
    onlySliceChanged(text, span, written.text, slice);
    assert.equal(sectionText(written.text, written.anchor), slice);
    text = written.text;
    anchor = written.anchor;
  }
  assert.equal((text.match(/Round \d/g) ?? []).length, 1);
  assert.ok(text.includes("# Last {#last}\n\nLast text.\n"));
});

test("a retyped heading id moves the anchor; a slice without its heading leaves section editing", () => {
  const opened = openSection(DOCUMENT, { id: "other" }, ids);
  const renamed = writeSection(
    opened.text,
    opened.anchor,
    "## Other {#renamed}\n\nText.\n\n",
  );
  assert.deepEqual(renamed.anchor, { id: "renamed", until: "last" });
  // Text typed above the heading: written once, then edit the whole document.
  const above = writeSection(
    opened.text,
    opened.anchor,
    "Above.\n\n## Other {#other}\n\n",
  );
  assert.equal(above.kind, "written");
  assert.equal(above.anchor, null);
  // The heading removed: written once, no anchor.
  const gone = writeSection(opened.text, opened.anchor, "Just text.\n\n");
  assert.equal(gone.anchor, null);
  assert.ok(gone.text.includes("Just text.\n\n# Last {#last}"));
  // The closing heading's id gone from the text: the ids no longer find the section.
  const lost = opened.text.replace("# Last {#last}", "# Last");
  assert.deepEqual(writeSection(lost, opened.anchor, "x\n"), { kind: "lost" });
});

test("the breadcrumb names the document, the holding chapter and the section", () => {
  const opened = openSection(DOCUMENT, { id: "detail" }, ids);
  const trail = sectionTrail(opened.text, opened.anchor, "Sections");
  assert.deepEqual(
    trail.map((crumb) => crumb.title),
    ["Sections", "Intro", "Detail"],
  );
  assert.equal(trail[0].id, null);
  assert.equal(trail[2].id, "detail");
  const chapter = openSection(DOCUMENT, { id: "last" }, ids);
  assert.deepEqual(
    sectionTrail(chapter.text, chapter.anchor, "Sections").map((c) => c.title),
    ["Sections", "Last"],
  );
});

test("the breadcrumb starts below a document's title heading", () => {
  const text = "# Guide {#guide}\n\n## Start {#start}\n\n### Step {#step}\n";
  const opened = openSection(text, { id: "step" }, ids);
  assert.deepEqual(
    sectionTrail(opened.text, opened.anchor, "Guide", 2).map((c) => c.title),
    ["Guide", "Start", "Step"],
  );
});

test("the section menu's chapter offsets open their chapters", () => {
  const text = [
    "---",
    "title: Guide",
    "---",
    "# Guide",
    "",
    "## Start",
    "",
    "Start text.",
    "",
    "### Step",
    "",
    "   ## Indented {#indented}",
    "",
    "Indented text.",
    "",
  ].join("\n");
  const menu = deriveWebMenu(text, () => null);
  assert.deepEqual(
    menu.groups.map((group) => group.title),
    ["Start", "Indented"],
  );
  // The menu's offset is where the heading starts, also when its line is indented.
  for (const group of menu.groups) {
    const opened = openSection(text, { offset: group.offset }, ids);
    assert.ok(opened, group.title);
    assert.ok(
      sectionText(opened.text, opened.anchor)
        .trimStart()
        .startsWith(`## ${group.title}`),
      group.title,
    );
  }
  const start = openSection(text, { offset: menu.groups[0].offset }, ids);
  assert.equal(start.anchor.until, "indented");
  // Ids that would change which headings the text has never open a section.
  assert.equal(
    openSection(text, { offset: menu.groups[0].offset }, (plain) =>
      plain.replace("### Step", "Step"),
    ),
    null,
  );
});

test("an editor change outside the slice is told apart from one inside it", () => {
  const opened = openSection(DOCUMENT, { id: "detail" }, ids);
  const before = opened.text;
  const span = sectionSpan(before, opened.anchor);
  const typed = `${before.slice(0, span.end - 1)} More.\n${before.slice(span.end)}`;
  assert.deepEqual(sectionChange(before, opened.anchor, typed), {
    kind: "inside",
    anchor: opened.anchor,
  });
  // A change above or below the slice, also one that keeps the length.
  for (const after of [
    before.replace("Intro text.", "Intro TEXT."),
    before.replace("Last text.", "Last TEXT."),
    before.replace("title: Sections", "title: Changed!"),
  ])
    assert.deepEqual(sectionChange(before, opened.anchor, after), {
      kind: "outside",
    });
  // The slice's last line break deleted: the line after the slice would join its last line.
  const inside = openSection(DOCUMENT, { id: "inside-top" }, ids);
  const insideSpan = sectionSpan(inside.text, inside.anchor);
  const joined =
    inside.text.slice(0, insideSpan.end - 1) +
    inside.text.slice(insideSpan.end);
  assert.deepEqual(sectionChange(inside.text, inside.anchor, joined), {
    kind: "outside",
  });
  // A slice that would become front matter in a text without one.
  const bare = "# Top {#top}\n\nText.\n\n# Next {#next}\n";
  const top = openSection(bare, { id: "top" }, ids);
  assert.deepEqual(
    sectionChange(bare, top.anchor, `---\ntitle: x\n---\n${bare}`),
    { kind: "outside" },
  );
  // The heading retyped inside the slice: the anchor follows it.
  const retyped = before.replace("## Detail {#detail}", "## Detail {#moved}");
  assert.deepEqual(sectionChange(before, opened.anchor, retyped), {
    kind: "inside",
    anchor: { id: "moved", until: "other" },
  });
  // Ids that no longer find the section.
  assert.deepEqual(
    sectionChange(
      before.replace("{#other}", ""),
      opened.anchor,
      before.replace("{#other}", "x"),
    ),
    { kind: "lost" },
  );
});
