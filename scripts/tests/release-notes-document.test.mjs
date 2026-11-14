/**
 * DG-263: Atlas's release notes (`RELEASE_NOTES`) written as the Atlas project's releases
 * document read back by the releases grammar (RS-23 contract §6) exactly: every note is one
 * release with its version and date, its text as the note, and every change in order.
 */
import assert from "node:assert/strict";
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
const [
  { RELEASE_NOTES },
  { releasesFromDocument, releaseDocumentBody },
  { releaseNotesDocument, releaseNoteParagraphs, NEXT_RELEASE_HEADING },
] = await Promise.all([
  load("src/settings/release-notes.ts"),
  load("src/settings/releases-from-document.ts"),
  load("src/settings/release-notes-document.ts"),
]);

const expected = (note) => ({
  version: note.version ?? null,
  date: note.date,
  note: releaseNoteParagraphs(note).join("\n\n"),
  changes: note.changes.map(({ type, text }) => ({ type, text })),
  ...(note.version
    ? {}
    : { heading: `${NEXT_RELEASE_HEADING} — ${note.date}` }),
});

test("every release note reads back with its version, date, text and every change in order", () => {
  assert.ok(RELEASE_NOTES.length > 0);
  const markdown = releaseNotesDocument(RELEASE_NOTES, "Atlas releases");
  const releases = releasesFromDocument(markdown);
  assert.equal(releases.length, RELEASE_NOTES.length);
  RELEASE_NOTES.forEach((note, index) => {
    assert.deepEqual(
      releases[index],
      expected(note),
      note.version ?? note.date,
    );
    assert.equal(releases[index].changes.length, note.changes.length);
  });
});

test("the document is a release-notes document whose first heading is the newest release", () => {
  const markdown = releaseNotesDocument(RELEASE_NOTES, "Atlas releases");
  assert.ok(
    markdown.startsWith(
      '---\nkind: release-notes\ntitle: "Atlas releases"\n---\n',
    ),
  );
  // `/release` drafts the newest note before the release has a name: then it is "Next release".
  const newest = RELEASE_NOTES[0];
  const heading = newest.version
    ? newest.version.replaceAll(".", "\\.")
    : NEXT_RELEASE_HEADING;
  assert.match(
    releaseDocumentBody(markdown),
    new RegExp(`^\\n## ${heading} — ${newest.date}\\n`),
  );
  // Nothing reworded: every title, summary, notice and change text appears as written.
  for (const note of RELEASE_NOTES)
    for (const text of [
      note.title,
      note.summary,
      note.important?.title,
      note.important?.detail,
      ...note.changes.map((change) => change.text),
    ].filter(Boolean))
      assert.ok(markdown.includes(text), text);
});

test("a note without a version yet is a 'Next release' heading: a release without a version, with its date", () => {
  const notes = [
    {
      date: "2026-10-27",
      title: "Drafted before the release ran",
      summary: "A second paragraph.",
      important: { title: "Read this", detail: "Before you start." },
      changes: [
        { type: "new", text: "A new thing" },
        { type: "fixed", text: "A fixed thing" },
        { type: "improved", text: "An improved thing" },
      ],
    },
    {
      date: "2026-10-26",
      version: "v1.2.3",
      title: "Released",
      changes: [],
    },
  ];
  const markdown = releaseNotesDocument(notes, 'Quote " and colon: title');
  assert.ok(markdown.includes('title: "Quote \\" and colon: title"'));
  assert.deepEqual(releasesFromDocument(markdown), notes.map(expected));
  assert.equal(releasesFromDocument(markdown)[0].version, null);
  assert.equal(releasesFromDocument(markdown)[0].date, "2026-10-27");
});

test("DG-309: a note's fixed feedback is one paragraph of titles, as the About tab's fold names it", () => {
  const notes = [
    {
      date: "2026-11-01",
      version: "1.261101.120000",
      title: "Fixes",
      changes: [{ type: "fixed", text: "A fixed thing" }],
      fixedFeedback: [
        {
          feedbackId: "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30",
          issue: 12,
          kind: "bug",
          title: "Save button does nothing",
        },
        {
          feedbackId: "1c9f6c1e-3a52-4d7e-9c41-5f2a7d9e1b31",
          kind: "feature",
          title: "Dark theme for the editor",
        },
      ],
    },
  ];
  const markdown = releaseNotesDocument(notes, "Atlas releases");
  assert.ok(
    markdown.includes(
      "\n\nFixed from your feedback: Save button does nothing; Dark theme for the editor\n\n- **Fixed** A fixed thing\n",
    ),
  );
  // No ids or issue numbers in the document; the changes are unchanged.
  assert.doesNotMatch(markdown, /0b8f6c1e|#12\b/);
  assert.deepEqual(releasesFromDocument(markdown), notes.map(expected));
  assert.equal(releasesFromDocument(markdown)[0].changes.length, 1);
});
