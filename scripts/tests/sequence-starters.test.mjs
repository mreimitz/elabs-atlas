// DG-92 S4b — the four sequence starters in workspace/starters/sequence/: each reads as a
// starter, compiles with zero issues, lays out without a geometry issue and fits one sheet
// (or pages only between rows).
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const opts = { root, configFile: false, logLevel: "error" };
const { module: m } = await runnerImport(
  join(root, "scripts/tests/fixtures/sequence-layout-entry.ts"),
  opts,
);
const { module: core } = await runnerImport(
  join(root, "src/workspace/starters-core.ts"),
  opts,
);
const dir = join(root, "workspace/starters/sequence");

const STARTERS = {
  blank: { label: "Blank", messages: 1 },
  "request-response": { label: "Request and response", messages: 5 },
  "https-handshake": { label: "HTTPS handshake", messages: 15 },
  "oauth-code": { label: "OAuth 2.0 with PKCE", messages: 15 },
};
const text = (id) => readFile(join(dir, `${id}.yaml`), "utf8");

test("the sequence starter folder holds exactly the four starters", async () => {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".yaml")).sort();
  assert.deepEqual(
    files,
    Object.keys(STARTERS)
      .sort()
      .map((s) => `${s}.yaml`),
  );
});

for (const [id, want] of Object.entries(STARTERS)) {
  test(`${id}: metadata, body, compile, geometry, paging`, async () => {
    const source = await text(id);
    const meta = core.starterMeta(source);
    assert.equal(meta.label, want.label);
    assert.ok(meta.summary && meta.summary.length > 10, "has a summary");

    // the body is the file minus the leading starter-label / starter-summary lines, byte for byte
    const body = core.starterBody(source, "sequence");
    const stripped = source
      .split("\n")
      .filter((line, i) => !(i < 2 && /^# starter-(label|summary):/.test(line)))
      .join("\n");
    assert.equal(body, stripped);
    assert.ok(body.startsWith('diagram: "2"\nkind: sequence\ntitle:'));
    assert.match(body, /\ndescription: /);

    // zero issues, and it really is the sequence compile path (no kind-not-implemented noise
    // is expected once S4a1 registers the kind; until then that one warning may appear)
    const { ast, issues } = m.checkText(body, m.ICON_NAMES);
    const real = issues.filter((i) => i.code !== "kind-not-implemented");
    assert.deepEqual(
      real.map((i) => `${i.code}: ${i.message}`),
      [],
    );
    const compiled = m.compileSequence(ast);
    assert.deepEqual(
      compiled.issues.map((i) => `${i.code}: ${i.message}`),
      [],
    );
    assert.equal(ast.sequence.messages.length, want.messages);

    // layout: no geometry issue, one sheet (a longer one may page only between rows)
    const layout = m.layoutSequence(
      compiled.spec,
      compiled.view,
      m.estimateMeasure,
    );
    assert.deepEqual(
      m.checkSequenceGeometry(layout).map((i) => `${i.code}: ${i.message}`),
      [],
    );
    assert.equal(layout.sheets.length, 1, "fits one sheet");
    for (const sheet of layout.sheets)
      for (const g of layout.messages)
        assert.ok(!(g.rowTop < sheet.top && g.rowBottom > sheet.top));
    assert.ok(layout.width > 0 && layout.height > 0);
  });
}

test("https-handshake: the acceptance picture", async () => {
  const { ast } = m.checkText(await text("https-handshake"), m.ICON_NAMES);
  const seq = ast.sequence;
  assert.deepEqual(seq.messages.map((x) => x.label).slice(0, 4), [
    "SYN",
    "SYN-ACK",
    "ACK",
    "ClientHello: key_share, supported_versions",
  ]);
  const labels = seq.messages.map((x) => x.label);
  for (const name of [
    "EncryptedExtensions",
    "Certificate",
    "CertificateVerify",
    "Finished",
  ])
    assert.ok(labels.includes(name), name);
  assert.deepEqual(
    [...new Set(seq.messages.map((x) => x.protocol).filter(Boolean))],
    ["TCP", "TLS 1.3", "HTTP/2"],
  );
  const alt = seq.fragments.find((f) => f.type === "alt");
  assert.ok(alt);
  assert.equal(alt.branches?.length ?? alt.else?.length, 1);

  const { spec, view } = m.compileSequence(ast);
  // only the HTTP request opens an activation bar on the server, and its response closes it
  assert.deepEqual(
    view.activations.map((a) => [
      a.participant,
      a.depth,
      a.from,
      a.to,
      a.closedBy,
    ]),
    [["server", 0, 13, 14, 14]],
  );
  assert.ok(spec.nodes.some((n) => n.type === "seq/note"));
});
