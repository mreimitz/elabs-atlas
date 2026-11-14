import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { protocolConnectionFixtures } from "../fixtures/protocol-connections.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: api } = await runnerImport(
  `${root}scripts/tests/fixtures/document-catalog-entry.ts`,
  { root, configFile: false, logLevel: "error" },
);
const https = {
  name: "generic/protocols/web/https",
  aliases: ["generic/https"],
  vendor: "generic",
  label: "Pinned HTTPS",
  icon: "lucide/lock",
  tags: ["protocol"],
};
const ftp = {
  name: "generic/protocols/file-transfer/ftp",
  aliases: ["generic/ftp"],
  vendor: "generic",
  label: "Live FTP",
  icon: "lucide/file",
  tags: ["protocol"],
};
const live = api.catalogLookupOf([{ ...https, label: "Mutable HTTPS" }, ftp]);
const pinned = api.catalogLookupOf([https]);
const document = (name) =>
  protocolConnectionFixtures(`catalog/${name}`)[0].text;
const base = document(https.name);
const empty = 'diagram: "1"\nnodes: [{id: a}, {id: b}]\n';
const missing = (result) =>
  result.issues.some((issue) => issue.code === "ref-missing");
afterEach(() => api.putDocumentCatalog(null));

function preview({
  draft,
  baseTexts = [base],
  catalog = pinned,
  authorized = live,
}) {
  const state = { draft, authorized, savedText: baseTexts[0] ?? empty };
  api.putDocumentCatalog(catalog, {
    baseTexts,
    currentSavedText: () => state.savedText,
    currentDraft: () => state.draft,
    liveCatalog: () => state.authorized,
  });
  return state;
}

for (const fixture of protocolConnectionFixtures(`catalog/${ftp.name}`)) {
  test(`${fixture.kind}: a new draft protocol reference resolves while saved identities stay pinned`, () => {
    preview({ draft: fixture.text });
    const result = api.compileText(fixture.text);
    assert.equal(result.ok, true, JSON.stringify(result.issues));
    assert.equal(result.spec.edges.length, fixture.edges);
    for (const edge of result.spec.edges)
      assert.deepEqual(edge.data.protocolCatalog, ftp);
    assert.equal(
      api.currentDocumentCatalog(fixture.text).get(https.name),
      https,
    );
    assert.equal(api.pinnedDocumentCatalog(), pinned);
    assert.equal(pinned.has(ftp.name), false);
  });
  test(`${fixture.kind}: saved protocol references cannot fall back to mutable catalog metadata`, () => {
    preview({
      draft: fixture.text,
      baseTexts: [fixture.text],
      catalog: new Map(),
    });
    assert.equal(missing(api.compileText(fixture.text)), true);
  });
}

test("a newly typed alias of a pinned identity still resolves pinned metadata", () => {
  const draft = document("generic/https");
  // The snapshot need not have recorded this newly typed alias.
  preview({ draft, catalog: new Map([[https.name, https]]) });
  assert.equal(
    api.compileText(draft).spec.edges[0].data.protocolCatalog.label,
    "Pinned HTTPS",
  );
});

test("aliases cannot revive unavailable saved root or component references", () => {
  const draft = document("generic/ftp");
  for (const baseTexts of [[document(ftp.name)], [base, document(ftp.name)]]) {
    preview({ draft, baseTexts });
    assert.equal(missing(api.compileText(draft)), true);
  }
});

test("other previews and read-only/history compiles cannot borrow draft-only references", () => {
  const draft = document(ftp.name);
  const state = preview({ draft });
  assert.equal(api.compileText(draft).ok, true);
  const other = `${draft}# another preview\n`;
  assert.equal(api.currentDocumentCatalog(other), pinned);
  assert.equal(missing(api.compileText(other)), true);
  assert.equal(missing(api.compileText(draft, { catalog: pinned })), true);
  state.draft = null;
  assert.equal(api.currentDocumentCatalog(draft), pinned);
  assert.equal(missing(api.compileText(draft)), true);
});

test("an unavailable authorized catalog never falls back to bundled protocol metadata", () => {
  const draft = document(ftp.name);
  const state = preview({ draft, authorized: null });
  assert.equal(api.currentDocumentCatalog(draft), pinned);
  assert.equal(missing(api.compileText(draft)), true);
  state.authorized = live;
  assert.equal(api.compileText(draft).ok, true);
  state.authorized = null;
  assert.equal(missing(api.compileText(draft)), true);
});

test("accepted refreshed snapshots freeze the newly saved identity and reset the draft cache", () => {
  const draft = document(ftp.name);
  preview({ draft });
  assert.equal(
    api.compileText(draft).spec.edges[0].data.protocolCatalog.label,
    "Live FTP",
  );
  const savedFtp = { ...ftp, label: "Saved FTP" };
  preview({
    draft,
    baseTexts: [draft],
    catalog: api.catalogLookupOf([https, savedFtp]),
    authorized: api.catalogLookupOf([{ ...ftp, label: "New mutable head" }]),
  });
  assert.equal(
    api.compileText(draft).spec.edges[0].data.protocolCatalog.label,
    "Saved FTP",
  );
  api.putDocumentCatalog(pinned);
  assert.equal(missing(api.compileText(draft)), true);
});

test("save acknowledgement stops mutable preview resolution before its snapshot arrives", () => {
  const draft = document(ftp.name);
  const state = preview({ draft });
  assert.equal(api.compileText(draft).ok, true);
  state.savedText = draft;
  // The same draft and live lookup must not reuse the pre-acknowledgement cache.
  assert.equal(missing(api.compileText(draft)), true);
  state.authorized = api.catalogLookupOf([
    { ...ftp, label: "Changed after save" },
  ]);
  assert.equal(api.currentDocumentCatalog(draft).has(ftp.name), false);
  state.draft = document("generic/ftp");
  assert.equal(missing(api.compileText(state.draft)), true);
  // Leaving and re-entering Edit after an unavailable snapshot cannot restore live fallback.
  state.draft = null;
  assert.equal(api.currentDocumentCatalog(draft), pinned);
  state.draft = draft;
  assert.equal(missing(api.compileText(draft)), true);
});

test("typing during a save previews only references newer than the acknowledged YAML", () => {
  const smb = {
    ...ftp,
    name: "generic/protocols/file-transfer/smb",
    aliases: [],
    label: "SMB",
  };
  const saved = document(ftp.name);
  const draft = `${saved}  - b -> a: {protocolRef: catalog/${smb.name}}\n`;
  const state = preview({ draft, authorized: api.catalogLookupOf([ftp, smb]) });
  assert.equal(api.compileText(draft).ok, true);
  state.savedText = saved;
  const catalog = api.currentDocumentCatalog(draft);
  assert.equal(catalog.has(ftp.name), false);
  assert.equal(catalog.get(smb.name), smb);
  // Snapshot failure keeps the acknowledged reference unresolved, even through live updates.
  state.authorized = api.catalogLookupOf([
    { ...ftp, label: "Changed FTP" },
    { ...smb, label: "Updated SMB" },
  ]);
  assert.equal(api.currentDocumentCatalog(draft).has(ftp.name), false);
  assert.equal(
    api.currentDocumentCatalog(draft).get(smb.name).label,
    "Updated SMB",
  );
  const savedFtp = { ...ftp, label: "Authoritative saved FTP" };
  preview({
    draft,
    baseTexts: [saved],
    catalog: api.catalogLookupOf([savedFtp]),
    authorized: state.authorized,
  });
  assert.equal(api.compileText(draft).ok, true);
  assert.equal(api.currentDocumentCatalog(draft).get(ftp.name), savedFtp);
});

test("local documents retain the ordinary catalog and no managed draft state", () => {
  preview({ draft: document(ftp.name), baseTexts: [empty] });
  api.putDocumentCatalog(null);
  assert.deepEqual(api.currentDocumentCatalog(empty), api.currentCatalog());
  assert.equal(api.pinnedDocumentCatalog(), null);
});
