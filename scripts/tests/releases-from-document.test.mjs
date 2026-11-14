/**
 * A project's releases document read as a timeline (RS-23 contract §6, DG-262): the contract's
 * fixtures parse to exactly their expected releases, and *Add release* writes the next version
 * and today's date at the top of the timeline without touching anything else.
 */
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const fixtures = `${root}scripts/tests/fixtures/release-notes`;
const { releasesFromDocument, nextReleaseVersion, insertRelease, releaseDay } =
  (
    await runnerImport(`${root}src/settings/releases-from-document.ts`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const names = (await readdir(fixtures))
  .filter((name) => name.endsWith(".md"))
  .sort();

test("the contract has its three release-notes fixtures", () => {
  assert.deepEqual(names, ["01-typical.md", "02-irregular.md", "03-empty.md"]);
});

for (const name of names)
  test(`releasesFromDocument reads ${name} as its expected releases`, async () => {
    const markdown = await readFile(`${fixtures}/${name}`, "utf8");
    const expected = JSON.parse(
      await readFile(
        `${fixtures}/${name.replace(/\.md$/, ".expected.json")}`,
        "utf8",
      ),
    );
    assert.deepEqual(releasesFromDocument(markdown), expected);
  });

test("a heading inside a code fence is no release, and a wrapped bullet stays one change", () => {
  const releases = releasesFromDocument(
    [
      "## v1.0.0 — 2026-01-02",
      "",
      "First paragraph.",
      "",
      "Second paragraph.",
      "",
      "- **New:** Cards that",
      "  wrap onto a second line",
      "- **fixed** lower-case type",
      "",
      "```md",
      "## v9.9.9 — 2026-01-01",
      "```",
    ].join("\n"),
  );
  assert.equal(releases.length, 1);
  assert.deepEqual(releases[0].changes, [
    { type: "new", text: "Cards that wrap onto a second line" },
    { type: "fixed", text: "lower-case type" },
  ]);
  assert.match(releases[0].note, /^First paragraph\.\n\nSecond paragraph\./);
  assert.equal(releases[0].heading, undefined);
});

test("an impossible day is no date, so the heading text is kept", () => {
  const [entry] = releasesFromDocument("## v1.2 — 2026-02-31\n\n- x\n");
  assert.equal(entry.version, "v1.2");
  assert.equal(entry.date, null);
  assert.equal(entry.heading, "v1.2 — 2026-02-31");
});

test("nextReleaseVersion increments the newest version's final number", () => {
  assert.equal(nextReleaseVersion([]), "v0.1.0");
  assert.equal(nextReleaseVersion([{ version: null }]), "v0.1.0");
  assert.equal(
    nextReleaseVersion([{ version: "v0.9.2" }, { version: "v0.9.1" }]),
    "v0.9.3",
  );
  assert.equal(
    nextReleaseVersion([{ version: null }, { version: "2.0" }]),
    "2.1",
  );
  assert.equal(nextReleaseVersion([{ version: "v1.9" }]), "v1.10");
  assert.equal(nextReleaseVersion([{ version: "v2.0-rc1" }]), "v2.0-rc2");
});

test("releaseDay is the viewer's own calendar day", () => {
  assert.equal(releaseDay(new Date(2026, 9, 7, 23, 30)), "2026-10-07");
});

test("insertRelease puts the next release above the newest one and keeps the rest", async () => {
  const markdown = await readFile(`${fixtures}/01-typical.md`, "utf8");
  const today = new Date(2026, 9, 27, 9);
  const added = insertRelease(markdown, today);
  assert.equal(added.version, "v0.9.3");
  assert.equal(added.heading, "## v0.9.3 — 2026-10-27");
  assert.equal(
    added.markdown,
    markdown.replace(
      "## v0.9.2 — 2026-10-24",
      "## v0.9.3 — 2026-10-27\n\n- \n\n## v0.9.2 — 2026-10-24",
    ),
  );
  const [first, second] = releasesFromDocument(added.markdown);
  assert.deepEqual(first, {
    version: "v0.9.3",
    date: "2026-10-27",
    note: "",
    changes: [],
  });
  assert.equal(second.version, "v0.9.2");
});

test("insertRelease starts an empty releases document at v0.1.0, after its front matter", async () => {
  const markdown = await readFile(`${fixtures}/03-empty.md`, "utf8");
  const added = insertRelease(markdown, new Date(2026, 0, 5));
  assert.equal(
    added.markdown,
    "---\nkind: release-notes\ntitle: Empty\n---\n\n## v0.1.0 — 2026-01-05\n\n- \n",
  );
  assert.equal(
    insertRelease("", new Date(2026, 0, 5)).markdown,
    "## v0.1.0 — 2026-01-05\n\n- \n",
  );
  assert.equal(
    insertRelease("Intro text.\n", new Date(2026, 0, 5)).markdown,
    "Intro text.\n\n## v0.1.0 — 2026-01-05\n\n- \n",
  );
});
