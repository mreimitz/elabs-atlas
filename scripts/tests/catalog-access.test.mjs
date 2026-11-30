// Catalog editing visibility and the polling trigger (pure rules).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  catalogCloneSource,
  catalogCommentsModerated,
  catalogEditable,
  CATALOG_EDITOR_TEXTS,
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

test("only a platform administrator edits", () => {
  assert.equal(catalogEditable(hosted("platform-administrator")), true);
  assert.equal(catalogEditable(hosted("employee")), false);
});

test("polling runs only with a session and a visible tab", () => {
  assert.equal(
    shouldPollCatalog({ signedIn: true, visibility: "visible" }),
    true,
  );
  assert.equal(
    shouldPollCatalog({ signedIn: true, visibility: "hidden" }),
    false,
  );
  assert.equal(
    shouldPollCatalog({ signedIn: false, visibility: "visible" }),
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

test("the entry editor names 'the catalog', never a file", () => {
  assert.match(CATALOG_EDITOR_TEXTS.description, /Saved to the catalog/);
  assert.match(
    CATALOG_EDITOR_TEXTS.deleteDescription,
    /removed from the catalog/,
  );
  assert.doesNotMatch(JSON.stringify(CATALOG_EDITOR_TEXTS), /yaml/);
});

// DG-129: the catalog page's Public and Mine scopes.
const file = (role, vendor, origin, publicationId = "p-" + vendor) => ({
  role,
  vendor,
  documentId: `d-${role}-${vendor}`,
  publicationId,
  title: null,
  origin,
});

test("only the Mine view names its scope", () => {
  assert.equal(catalogScopeQuery("mine"), "?scope=mine");
  assert.equal(catalogScopeQuery("public"), "");
});

test("DG-113: without a session nothing in the catalog is editable", () => {
  assert.equal(catalogEditable(null), false);
  const own = file("vendor", "aws", "own"),
    marked = { ...file("vendor", "acme", "public"), editable: true };
  // Even with every other input saying yes: an administrator flag, a file the server marked
  // editable, the person's own file and folder tree.
  for (const scope of ["public", "mine"])
    for (const f of [own, marked, undefined]) {
      assert.equal(
        catalogEntryEditable({
          signedIn: false,
          editable: true,
          scope,
          file: f,
        }),
        false,
        `${scope} ${f?.origin}`,
      );
      assert.equal(
        catalogFoldersEditable({
          signedIn: false,
          editable: true,
          scope,
          files: [file("hierarchy", null, "own")],
        }),
        false,
        scope,
      );
    }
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

test("Mine offers Edit only on the person's own file; Public follows the session", () => {
  const own = file("vendor", "aws", "own"),
    shared = file("vendor", "aws", "shared"),
    pub = file("vendor", "aws", "public");
  for (const editable of [true, false]) {
    assert.equal(
      catalogEntryEditable({
        signedIn: false,
        editable,
        scope: "mine",
        file: own,
      }),
      false,
    );
    assert.equal(
      catalogEntryEditable({
        signedIn: true,
        editable,
        scope: "public",
        file: own,
      }),
      editable,
    );
    // An administrator's Mine view still edits only their own files (the server answers 409).
    assert.equal(
      catalogEntryEditable({
        signedIn: true,
        editable,
        scope: "mine",
        file: own,
      }),
      true,
    );
    assert.equal(
      catalogEntryEditable({
        signedIn: true,
        editable,
        scope: "mine",
        file: shared,
      }),
      false,
    );
    assert.equal(
      catalogEntryEditable({
        signedIn: true,
        editable,
        scope: "mine",
        file: pub,
      }),
      false,
    );
    assert.equal(
      catalogEntryEditable({
        signedIn: true,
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
    catalogEntryEditable({ signedIn: true, editable: false, scope, file: f });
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
        signedIn: true,
        editable: true,
        scope: "public",
        file: f,
      }),
      true,
    );
  // Without a session the flag offers nothing (DG-113).
  assert.equal(
    catalogEntryEditable({
      signedIn: false,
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
  // Without a session: only one's own file, never by a flag or an administrator session.
  assert.equal(moderated(false, true, other), false);
  assert.equal(moderated(false, false, owned), false);
  assert.equal(moderated(false, false, own), true);
});

test("Mine offers New folder only with a folder tree of one's own", () => {
  const base = { signedIn: true, editable: true, scope: "mine" };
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
