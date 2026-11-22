import assert from "node:assert/strict";
import test from "node:test";
import {
  contentHashOf,
  planChain,
} from "../../server/managed/import-services.mjs";

// DG-137: an imported Markdown document has no stored parent, so every
// version of its history derives its pins on its own (no parent pins). A pin
// carried from one version's derivation into the next (including a version
// later skipped) would be written without the commit's recheck.

const enc = (text) => new Uint8Array(Buffer.from(text, "utf8"));
const version = (n, text) => ({
  provenance: {
    source: "git",
    commit: n.toString(16).padStart(40, "c"),
    authorName: `Author ${n}`,
    authorEmail: `a${n}@example.com`,
    authoredAt: `2026-01-0${n}T10:00:00Z`,
    committedAt: `2026-01-0${n}T10:00:00Z`,
    originalPath: "documents/history.md",
  },
  bytes: enc(text),
});
/**
 * A source selection whose every derivation pins one target per text; a text
 * containing "broken" is invalid (a shared import skips it).
 */
const fakeSources = () => ({
  async inspect(captured, { yamlText }) {
    return { captured, yamlText };
  },
  get(handle) {
    return {
      valid: !handle.yamlText.includes("broken"),
      diagnostics: [],
      dependencies: [
        {
          reference: `ws/${handle.yamlText.length}`,
          kind: "diagram",
          documentId: "part",
          revisionId: `rev-${handle.yamlText.length}`,
          contentHash: `sha256:${"1".repeat(64)}`,
          hashMeaning: "yaml-bytes",
          authority: { type: "direct" },
        },
      ],
      documentIds: ["part"],
      inspection: { dialectVersion: null },
    };
  },
});
const item = (kind, texts) => ({
  kind,
  sourcePath: "documents/history.md",
  bytes: enc(texts.at(-1)),
  history: {
    source: "git",
    versions: texts.slice(0, -1).map((text, i) => version(i + 1, text)),
  },
});

test("every version of an imported document's history derives with no parent pins", async () => {
  const texts = ["# One\n", "# Two broken\n", "# Two broken\n", "# Current\n"];
  const calls = [];
  const derive = async (kind, text, parentPins = []) => {
    calls.push({ kind, text, parentPins });
    return { derived: text };
  };
  const chain = await planChain(
    fakeSources(),
    { shared: true },
    item("doc", texts),
    null,
    true,
    derive,
  );
  // DG-408: each version derives as it is stored, its heading with an id; a version like the
  // one before it gets that one's id back.
  const strip = (text) => text.replace(/ \{#s-[a-z0-9]{3,8}\}$/gm, "");
  assert.deepEqual(
    calls.map((c) => [c.kind, strip(c.text)]),
    texts.map((text) => ["doc", text]),
  );
  for (const call of calls)
    assert.match(call.text, /^# [^{}\n]+ \{#s-[a-z0-9]{3,8}\}\n$/);
  assert.equal(calls[2].text, calls[1].text);
  for (const call of calls)
    assert.deepEqual(call.parentPins, [], `${call.text} had parent pins`);
  assert.deepEqual(
    chain.entries.map((e) => [e.action, e.reason ?? null]),
    [
      ["import", null],
      ["skip", "invalid-for-shared-document"],
      ["skip", "invalid-for-shared-document"],
      ["import", null],
    ],
  );
  // Each written revision holds exactly what its own text derived.
  assert.deepEqual(
    chain.revisions.map((r) => r.handle.captured),
    [{ derived: calls[0].text }, { derived: calls[3].text }],
  );
  // The receipts verify the stored text; `contentHash` stays the file's.
  assert.deepEqual(
    chain.revisions.map((r) => [r.text, r.storedByteLength]),
    [calls[0], calls[3]].map((c) => [c.text, Buffer.byteLength(c.text)]),
  );
  assert.deepEqual(
    chain.revisions.map((r) => r.contentHash),
    [texts[0], texts[3]].map((text) => contentHashOf(Buffer.from(text))),
  );
});

test("an imported diagram's history inspects against the shared capture and derives nothing", async () => {
  const texts = ['diagram: "1"\n', 'diagram: "1"\ntitle: Two\n'];
  const derive = async () => assert.fail("a diagram is never derived");
  const current = { captured: "current", yamlText: texts[1] };
  const chain = await planChain(
    fakeSources(),
    "shared-capture",
    item("diagram", texts),
    current,
    true,
    derive,
  );
  assert.deepEqual(
    chain.revisions.map((r) => r.handle),
    [{ captured: "shared-capture", yamlText: texts[0] }, current],
  );
});
