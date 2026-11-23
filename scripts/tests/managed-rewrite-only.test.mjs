// DG-315 (migration 072): before a folder proposal's approval writes a
// created revision whose text names the Public documents its Personal parts
// were published as, `assertRewriteOnly` maps every rewritten reference back
// and requires the submitted bytes exactly; anything else is refused.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { readFile } from "node:fs/promises";
// A namespace import, so tests 1 to 3 still run against a module without
// the DG-434 exports (the revert proof).
import * as copies from "../../server/managed/public-copies.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

const { assertRewriteOnly, publicRevision } = copies;
const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const engine = await server.ssrLoadModule(`${root}src/spec/dialect/ws-refs.ts`);

const PART = "3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b";
const OTHER = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const COPY = "11111111-2222-4333-8444-555555555555";
const bytes = (text) => new Uint8Array(Buffer.from(text, "utf8"));
const submitted = [
  "# Notes",
  "",
  `::diagram{ref=ws/${PART}}`,
  `See ![sketch](ws/${PART}) and ::include{ref=ws/${OTHER}#section:Intro}`,
  "",
].join("\n");
const ids = new Map([[PART, COPY]]);
const refused = (fn) =>
  assert.throws(fn, (e) => e instanceof StoreError && e.code === "unavailable");

test("accepts the text that only names the Public document instead of the part", () => {
  const { sourceBytes } = publicRevision(
    engine,
    { sourceBytes: bytes(submitted), dependencies: [] },
    [],
    { ids, pins: new Map() },
  );
  assert.ok(Buffer.from(sourceBytes).toString("utf8").includes(COPY));
  assert.doesNotThrow(() =>
    assertRewriteOnly(engine, bytes(submitted), sourceBytes, ids),
  );
});

test("refuses a rewrite that changes anything else", () => {
  const rewritten = engine.rewriteWsRefs(submitted, { [PART]: COPY }).text;
  // One more character anywhere.
  refused(() =>
    assertRewriteOnly(engine, bytes(submitted), bytes(`${rewritten} `), ids),
  );
  // A changed word.
  refused(() =>
    assertRewriteOnly(
      engine,
      bytes(submitted),
      bytes(rewritten.replace("Notes", "Nodes")),
      ids,
    ),
  );
  // A reference the plan does not rewrite, switched too.
  refused(() =>
    assertRewriteOnly(
      engine,
      bytes(submitted),
      bytes(engine.rewriteWsRefs(rewritten, { [OTHER]: COPY }).text),
      ids,
    ),
  );
  // The submitted text unchanged although the plan rewrites the part:
  // equal once mapped back, so accepted (the database then holds the
  // submitted hash); a text naming the Public document already is refused,
  // since mapping back cannot tell the two apart.
  assert.doesNotThrow(() =>
    assertRewriteOnly(engine, bytes(submitted), bytes(submitted), ids),
  );
  refused(() =>
    assertRewriteOnly(
      engine,
      bytes(`${submitted}ws/${COPY}\n`),
      bytes(engine.rewriteWsRefs(`${submitted}ws/${COPY}\n`, ids).text),
      ids,
    ),
  );
});

test("refuses two parts standing for one Public document", () => {
  const both = new Map([
    [PART, COPY],
    [OTHER, COPY],
  ]);
  refused(() =>
    assertRewriteOnly(
      engine,
      bytes(submitted),
      bytes(engine.rewriteWsRefs(submitted, both).text),
      both,
    ),
  );
});

// DG-434 (migration 097): a Markdown document approved into Public gets an id
// on each id-less heading; `assertRewriteOnly` with `headingIds` accepts
// exactly those insertions, after mapping the rewritten references back.
const markdown = [
  "---",
  "title: Notes",
  "---",
  "# Notes",
  "",
  `See ![sketch](ws/${PART}).`,
  "",
  "## Risks ##",
  "",
  "Kept {#s-abc} as text.",
  "",
  "## Known {#known}",
  "",
  "Setext",
  "------",
  "",
].join("\n");
const withIds = markdown
  .replace("# Notes\n", "# Notes {#s-aaa111}\n")
  .replace("## Risks ##", "## Risks {#s-bbb222} ##")
  .replace("Setext\n", "Setext {#s-ccc333}\n");
const headingIds = { headingIds: true };

test("accepts heading ids inserted after each id-less heading", () => {
  assert.doesNotThrow(() =>
    assertRewriteOnly(
      null,
      bytes(markdown),
      bytes(withIds),
      new Map(),
      headingIds,
    ),
  );
  // With a rewrite too: the ids and the Public document's id, nothing else.
  const rewritten = engine.rewriteWsRefs(withIds, { [PART]: COPY }).text;
  assert.ok(rewritten.includes(COPY));
  assert.doesNotThrow(() =>
    assertRewriteOnly(
      engine,
      bytes(markdown),
      bytes(rewritten),
      ids,
      headingIds,
    ),
  );
  // CRLF lines: the id goes before the carriage return.
  const crlf = markdown.replaceAll("\n", "\r\n");
  assert.doesNotThrow(() =>
    assertRewriteOnly(
      null,
      bytes(crlf),
      bytes(crlf.replace("# Notes\r\n", "# Notes {#s-aaa111}\r\n")),
      new Map(),
      headingIds,
    ),
  );
});

test("refuses heading ids without the option, and any other changed byte with them", () => {
  // Without `headingIds` (a switch of another document's references) the
  // bytes stay exact.
  refused(() =>
    assertRewriteOnly(null, bytes(markdown), bytes(withIds), new Map()),
  );
  refused(() =>
    assertRewriteOnly(
      engine,
      bytes(markdown),
      bytes(engine.rewriteWsRefs(withIds, { [PART]: COPY }).text),
      ids,
    ),
  );
  const tampered = [
    // One more character elsewhere.
    `${withIds} `,
    // A changed word in a paragraph.
    withIds.replace("Kept", "Kepp"),
    // A changed word on a line that got an id.
    withIds.replace("# Notes {#s-aaa111}", "# Nodes {#s-aaa111}"),
    // An id in a paragraph, at its end.
    withIds.replace("as text.", "as text. {#s-ddd444}"),
    // An id in the front matter.
    withIds.replace("title: Notes", "title: Notes {#s-ddd444}"),
    // An id inside the heading text, not at its end.
    withIds.replace("## Risks {#s-bbb222} ##", "## {#s-bbb222} Risks ##"),
    // A second id on a heading that had one.
    withIds.replace("## Known {#known}", "## Known {#known} {#s-ddd444}"),
    // A heading's own id changed.
    withIds.replace("{#known}", "{#s-known}"),
    // An id not of the generated shape.
    withIds.replace("{#s-aaa111}", "{#intro}"),
    withIds.replace("{#s-aaa111}", "{#s-Aaa111}"),
    // An added line, a removed line.
    `${withIds}\n`,
    withIds.replace("\n\n## Risks", "\n## Risks"),
  ];
  for (const text of tampered) {
    refused(() =>
      assertRewriteOnly(
        null,
        bytes(markdown),
        bytes(text),
        new Map(),
        headingIds,
      ),
    );
    refused(() =>
      assertRewriteOnly(
        engine,
        bytes(markdown),
        bytes(engine.rewriteWsRefs(text, { [PART]: COPY }).text),
        ids,
        headingIds,
      ),
    );
  }
  // Rewriting needs the engine.
  refused(() =>
    assertRewriteOnly(
      null,
      bytes(markdown),
      bytes(engine.rewriteWsRefs(withIds, { [PART]: COPY }).text),
      ids,
      headingIds,
    ),
  );
});

test("headingIdsInserted is the line rule of migration 097 plus a heading check", async () => {
  // Migration 097's two patterns, applied as its SQL does: the same number of
  // lines; a changed line must not end with a `{#…}` in the submitted text and
  // must give the submitted line with its first id run removed.
  const sql = await readFile(
    new URL(
      "../../server/managed/migrations/097-heading-ids-on-approval.sql",
      import.meta.url,
    ),
    "utf8",
  );
  // E'' literals: a doubled backslash is one.
  const literal = (pattern) => sql.match(pattern)[1].replaceAll("\\\\", "\\"),
    owned = literal(/s\.line ~ E'([^']+)'/),
    run = literal(/regexp_replace\(c\.line,E'([^']+)',''\)/);
  assert.equal(
    run.replace("(?=(", "(?=(?:"),
    copies.INSERTED_HEADING_ID.source.replace(
      "(s-[a-z0-9]{3,8})",
      "s-[a-z0-9]{3,8}",
    ),
  );
  const ownedId = new RegExp(owned),
    runId = new RegExp(run);
  const trigger = (submitted, created) => {
    const s = submitted.split("\n"),
      c = created.split("\n");
    return (
      s.length === c.length &&
      c.every(
        (line, i) =>
          line === s[i] ||
          (!ownedId.test(s[i]) && line.replace(runId, "") === s[i]),
      )
    );
  };
  assert.equal(trigger(markdown, withIds), true);
  assert.equal(copies.headingIdsInserted(markdown, withIds), true);
  for (const text of [
    `${withIds} `,
    withIds.replace("Kept", "Kepp"),
    withIds.replace("## Risks {#s-bbb222} ##", "## {#s-bbb222} Risks ##"),
    withIds.replace("## Known {#known}", "## Known {#known} {#s-ddd444}"),
    withIds.replace("{#s-aaa111}", "{#intro}"),
    `${withIds}\n`,
  ]) {
    assert.equal(trigger(markdown, text), false, text);
    assert.equal(copies.headingIdsInserted(markdown, text), false, text);
  }
  // What a database function cannot tell: an id run at the end of a
  // paragraph or front matter line. The service refuses it.
  for (const text of [
    withIds.replace("as text.", "as text. {#s-ddd444}"),
    withIds.replace("title: Notes", "title: Notes {#s-ddd444}"),
  ]) {
    assert.equal(trigger(markdown, text), true, text);
    assert.equal(copies.headingIdsInserted(markdown, text), false, text);
  }
});
