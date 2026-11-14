// Catalog editing visibility and the hosted polling trigger (pure rules).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  catalogCloneSource,
  catalogCommentsModerated,
  catalogEditable,
  catalogEditorTexts,
  catalogEntryEditable,
  catalogFileOf,
  catalogFoldersEditable,
  catalogProbeNeedsLoad,
  catalogRevisionChanged,
  catalogScopeQuery,
  shouldPollCatalog,
} from "../../src/catalog/catalog-access.ts";

const hosted = (deploymentRole) => ({
  version: 2,
  mode: "managed",
  deploymentRole,
});

test("editing is offered in local mode and with no known session", () => {
  assert.equal(catalogEditable({ version: 1, mode: "local" }), true);
  assert.equal(catalogEditable(null), true);
});

test("hosted: only a platform administrator edits", () => {
  assert.equal(catalogEditable(hosted("platform-administrator")), true);
  assert.equal(catalogEditable(hosted("employee")), false);
});

test("polling runs only on a hosted host with a visible tab", () => {
  assert.equal(
    shouldPollCatalog({ hosted: true, visibility: "visible" }),
    true,
  );
  assert.equal(
    shouldPollCatalog({ hosted: true, visibility: "hidden" }),
    false,
  );
  assert.equal(
    shouldPollCatalog({ hosted: false, visibility: "visible" }),
    false,
  );
});

test("a poll reloads only when the revision changed", () => {
  assert.equal(catalogRevisionChanged("a", "a"), false);
  assert.equal(catalogRevisionChanged("a", "b"), true);
  assert.equal(catalogRevisionChanged("", "b"), true);
});

test("the poll fetches the full catalog only when the probed revision differs", () => {
  // Nothing known yet: load once, then compare.
  assert.equal(catalogProbeNeedsLoad(null, "3"), true);
  assert.equal(catalogProbeNeedsLoad("3", "3"), false);
  assert.equal(catalogProbeNeedsLoad("3", "4"), true);
});

test("the entry editor names the file locally and 'the catalog' when hosted", () => {
  const local = catalogEditorTexts("catalog/acme.yaml", false);
  assert.match(local.description, /written to catalog\/acme\.yaml/);
  assert.match(local.deleteDescription, /removed from catalog\/acme\.yaml/);
  const hosted = catalogEditorTexts("catalog/acme.yaml", true);
  assert.match(hosted.description, /Saved to the catalog/);
  assert.match(hosted.deleteDescription, /removed from the catalog/);
  assert.doesNotMatch(JSON.stringify(hosted), /yaml/);
});

// DG-129: the hosted catalog page's Public and Mine scopes.
const file = (role, vendor, origin, publicationId = "p-" + vendor) => ({
  role,
  vendor,
  documentId: `d-${role}-${vendor}`,
  publicationId,
  title: null,
  origin,
});

test("only a hosted Mine view names its scope", () => {
  assert.equal(catalogScopeQuery("mine", true), "?scope=mine");
  assert.equal(catalogScopeQuery("public", true), "");
  assert.equal(catalogScopeQuery("mine", false), "");
});

test("an entry's file is its vendor's parts file for a part, else its icons file", () => {
  const files = [
    file("vendor", "aws", "public"),
    file("parts", "aws", "own"),
    file("hierarchy", null, "public"),
  ];
  assert.equal(catalogFileOf(files, { vendor: "aws" }).role, "vendor");
  assert.equal(
    catalogFileOf(files, { vendor: "aws", part: { of: "x" } }).role,
    "parts",
  );
  assert.equal(catalogFileOf(files, { vendor: "acme" }), undefined);
});

test("Mine offers Edit only on the person's own file; Public and local follow the session", () => {
  const own = file("vendor", "aws", "own"),
    shared = file("vendor", "aws", "shared"),
    pub = file("vendor", "aws", "public");
  for (const editable of [true, false]) {
    assert.equal(
      catalogEntryEditable({
        hosted: false,
        editable,
        scope: "mine",
        file: own,
      }),
      editable,
    );
    assert.equal(
      catalogEntryEditable({
        hosted: true,
        editable,
        scope: "public",
        file: own,
      }),
      editable,
    );
    // An administrator's Mine view still edits only their own files (the server answers 409).
    assert.equal(
      catalogEntryEditable({
        hosted: true,
        editable,
        scope: "mine",
        file: own,
      }),
      true,
    );
    assert.equal(
      catalogEntryEditable({
        hosted: true,
        editable,
        scope: "mine",
        file: shared,
      }),
      false,
    );
    assert.equal(
      catalogEntryEditable({
        hosted: true,
        editable,
        scope: "mine",
        file: pub,
      }),
      false,
    );
    assert.equal(
      catalogEntryEditable({
        hosted: true,
        editable,
        scope: "mine",
        file: undefined,
      }),
      false,
    );
  }
});

test("DG-299: the Public view offers Edit per file the server marks editable, and only there", () => {
  const owned = { ...file("vendor", "acme", "public"), editable: true },
    other = { ...file("vendor", "beta", "public"), editable: false },
    unmarked = file("vendor", "gamma", "public");
  // A Catalog folder owner (no administrator): Edit on the file they curate, on no other.
  const curator = (f, scope = "public") =>
    catalogEntryEditable({ hosted: true, editable: false, scope, file: f });
  assert.equal(curator(owned), true);
  assert.equal(curator(other), false);
  assert.equal(curator(unmarked), false);
  assert.equal(curator(undefined), false);
  // The Mine view still offers only the person's own files.
  assert.equal(curator(owned, "mine"), false);
  // An administrator edits every Public file whatever the flag says.
  for (const f of [owned, other, unmarked, undefined])
    assert.equal(
      catalogEntryEditable({
        hosted: true,
        editable: true,
        scope: "public",
        file: f,
      }),
      true,
    );
  // Local mode ignores the flag: the checkout's owner edits.
  assert.equal(
    catalogEntryEditable({
      hosted: false,
      editable: false,
      scope: "public",
      file: owned,
    }),
    false,
  );
});

test("DG-299: comment moderation follows the own file, the administrator, or the file's editable", () => {
  const owned = { ...file("vendor", "acme", "public"), editable: true },
    other = { ...file("vendor", "beta", "public"), editable: false },
    own = file("vendor", "mine", "own");
  const moderated = (managed, administrator, f) =>
    catalogCommentsModerated({ managed, administrator, file: f });
  assert.equal(moderated(true, false, owned), true);
  assert.equal(moderated(true, false, other), false);
  assert.equal(moderated(true, false, undefined), false);
  assert.equal(moderated(true, true, other), true);
  assert.equal(moderated(true, false, own), true);
  // Local mode: only one's own file, never by a flag or an administrator session.
  assert.equal(moderated(false, true, other), false);
  assert.equal(moderated(false, false, owned), false);
  assert.equal(moderated(false, false, own), true);
});

test("Mine offers New folder only with a folder tree of one's own", () => {
  const base = { hosted: true, editable: true, scope: "mine" };
  assert.equal(
    catalogFoldersEditable({
      ...base,
      files: [file("hierarchy", null, "public")],
    }),
    false,
  );
  assert.equal(
    catalogFoldersEditable({
      ...base,
      files: [file("hierarchy", null, "own")],
    }),
    true,
  );
  assert.equal(
    catalogFoldersEditable({
      ...base,
      scope: "public",
      editable: false,
      files: [],
    }),
    false,
  );
});

test("Clone to Personal copies a published file that is not one's own, in Mine only", () => {
  const pub = file("vendor", "aws", "public", "pub-1");
  assert.equal(
    catalogCloneSource({ hosted: true, scope: "mine", file: pub }),
    "pub-1",
  );
  assert.equal(
    catalogCloneSource({
      hosted: true,
      scope: "mine",
      file: file("parts", "aws", "shared", "pub-2"),
    }),
    "pub-2",
  );
  assert.equal(
    catalogCloneSource({ hosted: true, scope: "public", file: pub }),
    null,
  );
  assert.equal(
    catalogCloneSource({ hosted: false, scope: "mine", file: pub }),
    null,
  );
  assert.equal(
    catalogCloneSource({
      hosted: true,
      scope: "mine",
      file: file("vendor", "aws", "own"),
    }),
    null,
  );
  // A shared draft never published has nothing to copy.
  assert.equal(
    catalogCloneSource({
      hosted: true,
      scope: "mine",
      file: file("vendor", "aws", "shared", null),
    }),
    null,
  );
  assert.equal(
    catalogCloneSource({ hosted: true, scope: "mine", file: undefined }),
    null,
  );
});
