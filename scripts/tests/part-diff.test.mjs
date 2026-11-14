/**
 * DG-146 step 7: a research bundle compared part by part (`src/managed/part-diff.ts`). Each side
 * is read with the shared parse; an entry's text is the topic's (front matter included) or a
 * part's from its marker line on; marks are added, removed or changed; the list keeps the after
 * side's reading order with each removed part after its predecessor on the before side.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { partDiff, partDiffMarks } = (
  await runnerImport(`${root}src/managed/part-diff.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const TOPIC = [
  "---",
  "kind: research",
  "type: Research Topic",
  "title: Payments research",
  "status: active",
  "---",
  "# Scope {#scope}",
  "",
  "Topic words.",
  "",
].join("\n");

/** A part's text: marker, front matter, body, ending with a blank line. */
function part(
  path,
  { title = path, body = `# ${title}\n\nWords of ${path}.\n` } = {},
) {
  return [
    `::part{path="${path}"}`,
    "---",
    `title: ${title}`,
    "description: One line.",
    "---",
    body,
  ].join("\n");
}

const NOTE = part("notes/interviews", { title: "Interviews" });
const OUTPUT = part("outputs/report", { title: "Report" });
const SOURCE = part("sources/survey", { title: "Survey" });
const bundle = (...parts) => TOPIC + parts.join("");
const BEFORE = bundle(NOTE, SOURCE);

/** Each entry as `path:mark`, in list order. */
const marks = (entries) =>
  entries.map((entry) => `${entry.path ?? "topic"}:${entry.mark ?? "-"}`);
const entryAt = (entries, path) => entries.find((entry) => entry.path === path);

test("a changed note body is changed, with only that part's texts", () => {
  const changed = NOTE.replace("Words of notes/interviews.", "New words.");
  const entries = partDiff(BEFORE, bundle(changed, SOURCE));
  assert.deepEqual(marks(entries), [
    "topic:-",
    "notes/interviews:changed",
    "sources/survey:-",
  ]);
  const note = entryAt(entries, "notes/interviews");
  assert.equal(note.before, NOTE);
  assert.equal(note.after, changed);
  assert.equal(note.title, "Interviews");
  assert.deepEqual(
    note.chapters.map((chapter) => chapter.text),
    ["Interviews"],
  );
  // An unchanged entry still carries both texts.
  assert.equal(entryAt(entries, "sources/survey").before, SOURCE);
  assert.equal(entryAt(entries, "sources/survey").after, SOURCE);
  assert.deepEqual(
    [...partDiffMarks(entries)],
    [["notes/interviews", "changed"]],
  );
});

test("a change to a part's front matter alone is changed", () => {
  const retitled = NOTE.replace("description: One line.", "description: Two.");
  const entries = partDiff(BEFORE, bundle(retitled, SOURCE));
  assert.equal(entryAt(entries, "notes/interviews").mark, "changed");
  assert.match(entryAt(entries, "notes/interviews").after, /^::part\{/);
  assert.equal(entryAt(entries, null).mark, null);
});

test("an added output is added; its before text is empty", () => {
  const entries = partDiff(BEFORE, bundle(NOTE, OUTPUT, SOURCE));
  assert.deepEqual(marks(entries), [
    "topic:-",
    "notes/interviews:-",
    "outputs/report:added",
    "sources/survey:-",
  ]);
  const output = entryAt(entries, "outputs/report");
  assert.equal(output.before, "");
  assert.equal(output.after, OUTPUT);
  assert.equal(output.title, "Report");
});

test("a removed source is removed; its after text is empty and it keeps its title", () => {
  const entries = partDiff(BEFORE, bundle(NOTE));
  assert.deepEqual(marks(entries), [
    "topic:-",
    "notes/interviews:-",
    "sources/survey:removed",
  ]);
  const source = entryAt(entries, "sources/survey");
  assert.equal(source.before, SOURCE);
  assert.equal(source.after, "");
  assert.equal(source.title, "Survey");
  assert.deepEqual(
    source.chapters.map((chapter) => chapter.text),
    ["Survey"],
  );
});

test("a renamed path is one removed and one added entry", () => {
  const renamed = NOTE.replace("notes/interviews", "notes/calls");
  const entries = partDiff(BEFORE, bundle(renamed, SOURCE));
  // The removed path follows its predecessor on the before side, the topic.
  assert.deepEqual(marks(entries), [
    "topic:-",
    "notes/interviews:removed",
    "notes/calls:added",
    "sources/survey:-",
  ]);
});

test("a changed topic is changed; its text holds the top front matter and ends at the first part", () => {
  const after = TOPIC.replace("status: active", "status: done") + NOTE + SOURCE;
  const entries = partDiff(BEFORE, after);
  assert.deepEqual(marks(entries), [
    "topic:changed",
    "notes/interviews:-",
    "sources/survey:-",
  ]);
  const topic = entryAt(entries, null);
  assert.equal(topic.before, TOPIC);
  assert.equal(topic.after, TOPIC.replace("status: active", "status: done"));
  assert.equal(topic.title, "Payments research");
});

test("a part that only moved has no mark; the list follows the after side", () => {
  const entries = partDiff(BEFORE, bundle(SOURCE, NOTE));
  assert.deepEqual(marks(entries), [
    "topic:-",
    "sources/survey:-",
    "notes/interviews:-",
  ]);
  assert.equal(partDiffMarks(entries).size, 0);
});

test("a nested path is one entry of its own, compared like any part", () => {
  const acme = part("notes/interviews/acme", { title: "Acme" });
  const before = bundle(NOTE, acme);
  const after = bundle(NOTE, acme.replace("Words of", "More words of"));
  const entries = partDiff(before, after);
  assert.deepEqual(marks(entries), [
    "topic:-",
    "notes/interviews:-",
    "notes/interviews/acme:changed",
  ]);
  // The parent's text ends where the nested part's marker starts.
  assert.equal(entryAt(entries, "notes/interviews").before, NOTE);
  assert.equal(entryAt(entries, "notes/interviews/acme").before, acme);
});

test("a removed part sits after its predecessor on the before side; added parts keep the after order", () => {
  const a = part("notes/a");
  const b = part("notes/b");
  const c = part("notes/c");
  const d = part("outputs/d");
  const e = part("sources/e");
  // Before: a, b, c, d, e. After: b and d removed, x added after a, e moved first.
  const x = part("notes/x");
  const entries = partDiff(bundle(a, b, c, d, e), bundle(e, a, x, c));
  assert.deepEqual(marks(entries), [
    "topic:-",
    "sources/e:-",
    "notes/a:-",
    "notes/b:removed",
    "notes/x:added",
    "notes/c:-",
    "outputs/d:removed",
  ]);
  // Two removed in a row chain after the first kept predecessor.
  const chained = partDiff(bundle(a, b, c, e), bundle(a, e));
  assert.deepEqual(marks(chained), [
    "topic:-",
    "notes/a:-",
    "notes/b:removed",
    "notes/c:removed",
    "sources/e:-",
  ]);
  // A first part removed follows the topic.
  assert.deepEqual(marks(partDiff(bundle(a, c), bundle(c))), [
    "topic:-",
    "notes/a:removed",
    "notes/c:-",
  ]);
});

test("neither side a bundle gives null", () => {
  const plain = "---\nkind: solution-design\ntitle: X\n---\n# Design\n";
  assert.equal(partDiff(plain, `${plain}\nMore.\n`), null);
  // Part lines that name no valid part do not make a bundle.
  const invalid = `${TOPIC}::part{path="drafts/x"}\n---\ntitle: X\n---\nBody.\n`;
  assert.equal(partDiff(invalid, `${invalid}More.\n`), null);
  assert.equal(partDiff("", ""), null);
});

test("a non-bundle before and a bundle after: every part added, the topic compared", () => {
  const entries = partDiff(TOPIC, BEFORE);
  assert.deepEqual(marks(entries), [
    "topic:-",
    "notes/interviews:added",
    "sources/survey:added",
  ]);
  assert.equal(entryAt(entries, null).before, TOPIC);
  // A topic that changed too is changed; the whole before text is its topic.
  const grown = partDiff(`${TOPIC}Draft words.\n`, BEFORE);
  assert.equal(entryAt(grown, null).mark, "changed");
  assert.equal(entryAt(grown, null).before, `${TOPIC}Draft words.\n`);
  // The other way round: every part removed, the topic's title from the before side.
  const back = partDiff(BEFORE, TOPIC);
  assert.deepEqual(marks(back), [
    "topic:-",
    "notes/interviews:removed",
    "sources/survey:removed",
  ]);
  assert.equal(entryAt(back, null).title, "Payments research");
});

/**
 * Parts separated by a blank line, as authors write them. The parse ends an entry where the next
 * marker line starts, so each separator belongs to the entry above it.
 */
const spaced = (...parts) => [TOPIC, ...parts].join("\n");

test("a part appended after the last one leaves the old last part unmarked", () => {
  const entries = partDiff(spaced(NOTE, SOURCE), spaced(NOTE, SOURCE, OUTPUT));
  assert.deepEqual(marks(entries), [
    "topic:-",
    "notes/interviews:-",
    "sources/survey:-",
    "outputs/report:added",
  ]);
  // The diff editor still gets the exact texts, the new separator included.
  const survey = entryAt(entries, "sources/survey");
  assert.equal(survey.before, SOURCE);
  assert.equal(survey.after, `${SOURCE}\n`);
});

test("removing the last part with its separator leaves the part above unmarked", () => {
  const entries = partDiff(spaced(NOTE, SOURCE, OUTPUT), spaced(NOTE, SOURCE));
  assert.deepEqual(marks(entries), [
    "topic:-",
    "notes/interviews:-",
    "sources/survey:-",
    "outputs/report:removed",
  ]);
  const survey = entryAt(entries, "sources/survey");
  assert.equal(survey.before, `${SOURCE}\n`);
  assert.equal(survey.after, SOURCE);
});

test("swapping the last two parts marks neither", () => {
  const entries = partDiff(
    spaced(NOTE, SOURCE, OUTPUT),
    spaced(NOTE, OUTPUT, SOURCE),
  );
  assert.deepEqual(marks(entries), [
    "topic:-",
    "notes/interviews:-",
    "outputs/report:-",
    "sources/survey:-",
  ]);
  assert.equal(entryAt(entries, "outputs/report").before, OUTPUT);
  assert.equal(entryAt(entries, "outputs/report").after, `${OUTPUT}\n`);
  // A blank line added inside a part, not at its end, still changes it.
  const inside = NOTE.replace("# Interviews\n", "# Interviews\n\n");
  assert.equal(
    entryAt(
      partDiff(spaced(NOTE, SOURCE), spaced(inside, SOURCE)),
      "notes/interviews",
    ).mark,
    "changed",
  );
});

test("a plain document that becomes a bundle keeps an unchanged topic unmarked", () => {
  const entries = partDiff(TOPIC, spaced(NOTE, SOURCE));
  assert.deepEqual(marks(entries), [
    "topic:-",
    "notes/interviews:added",
    "sources/survey:added",
  ]);
  assert.equal(entryAt(entries, null).before, TOPIC);
  assert.equal(entryAt(entries, null).after, `${TOPIC}\n`);
  // And back: every part removed with its separator, the topic still unmarked.
  assert.deepEqual(marks(partDiff(spaced(NOTE, SOURCE), TOPIC)), [
    "topic:-",
    "notes/interviews:removed",
    "sources/survey:removed",
  ]);
});
