/**
 * DG-56 diagram-owner transfer: the `setDocumentOwner` client method (body, headers, response)
 * and the Access dialog's owner action (who is offered it, the sentences for each refusal).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import {
  CSRF,
  OTHER,
  TENANT,
  documentBody,
  errorBody,
  managedValidator,
  respond,
  scriptedFetch,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { createManagedClient } = await load("src/managed/client.ts");
const access = await load("src/managed/access-dialog.tsx");

const ETAG = '"etag-1"';
const person = { tenantId: TENANT, objectId: OTHER, displayName: "Bea Author" };

test("setDocumentOwner sends the SetDocumentOwner body under If-Match and the CSRF token", async () => {
  const doc = documentBody({ ownerId: OTHER });
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`PUT /api/v1/documents/${doc.id}/owner`]: () =>
      respond(200, doc, { ETag: '"etag-2"' }),
  });
  const result = await createManagedClient(fetcher).setDocumentOwner(
    doc.id,
    { type: "user", tenantId: TENANT, objectId: OTHER },
    ETAG,
  );
  assert.equal(result.etag, '"etag-2"');
  assert.equal(result.value.ownerId, OTHER);
  const put = calls.at(-1);
  const body = JSON.parse(put.body);
  const validate = managedValidator("SetDocumentOwner");
  assert.equal(validate(body), true, JSON.stringify(validate.errors));
  assert.deepEqual(body, {
    owner: { type: "user", tenantId: TENANT, objectId: OTHER },
  });
  assert.equal(put.headers.get("If-Match"), ETAG);
  assert.equal(put.headers.get("X-CSRF-Token"), CSRF);
});

test("DG-276 getDocumentOwner reads who owns a shared diagram with its ETag", async () => {
  const doc = documentBody({ ownerId: OTHER });
  const value = { documentId: doc.id, ownerId: OTHER };
  assert.equal(managedValidator("DocumentOwner")(value), true);
  const { fetcher, calls } = scriptedFetch({
    [`GET /api/v1/documents/${doc.id}/owner`]: () =>
      respond(200, value, { ETag: ETAG }),
  });
  const result = await createManagedClient(fetcher).getDocumentOwner(doc.id);
  assert.deepEqual(result, { value, etag: ETAG });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers.get("X-CSRF-Token"), null, "a plain read");
  // A body outside the contract is refused as a whole.
  const { fetcher: bad } = scriptedFetch({
    [`GET /api/v1/documents/${doc.id}/owner`]: () =>
      respond(200, { ...value, title: "x" }, { ETag: ETAG }),
  });
  await assert.rejects(createManagedClient(bad).getDocumentOwner(doc.id), {
    code: "invalid-response",
  });
});

test("DG-276 the owner's colleague search names the diagram, so its own owner may search", async () => {
  const { searchColleagues } = await load("src/managed/share-dialog.tsx");
  const doc = documentBody();
  const path = `GET /api/v1/folders/${doc.folderId}/principals?query=Bea&type=user&documentId=${doc.id}&limit=20`;
  const { fetcher, calls } = scriptedFetch({
    [path]: () => respond(200, { items: [], nextCursor: null }),
  });
  await searchColleagues(
    createManagedClient(fetcher),
    doc.folderId,
    "Bea",
    undefined,
    doc.id,
  );
  assert.equal(calls.length, 1);
});

test("The owner action is offered to folder owners of shared diagrams only", () => {
  assert.equal(access.canChangeOwner(true, true, "shared"), true);
  assert.equal(access.canChangeOwner(false, true, "shared"), false);
  assert.equal(access.canChangeOwner(true, false, "shared"), false);
  assert.equal(access.canChangeOwner(true, true, "private"), false);
});

const refuse = (status, code) => {
  const doc = documentBody();
  const { fetcher } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`PUT /api/v1/documents/${doc.id}/owner`]: () =>
      respond(status, errorBody(code)),
  });
  return access.changeDocumentOwner(
    createManagedClient(fetcher),
    doc.id,
    person,
    ETAG,
  );
};

test("A changed owner updates the dialog state", async () => {
  const doc = documentBody({ ownerId: OTHER });
  const { fetcher } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`PUT /api/v1/documents/${doc.id}/owner`]: () =>
      respond(200, doc, { ETag: '"etag-2"' }),
  });
  const outcome = await access.changeDocumentOwner(
    createManagedClient(fetcher),
    doc.id,
    person,
    ETAG,
  );
  assert.equal(outcome.kind, "changed");
  assert.equal(outcome.ownerId, OTHER);
  assert.equal(outcome.etag, '"etag-2"');
  assert.match(outcome.message, /Bea Author is now this diagram.s owner/);
});

test("Refusals are plain and never say why", async () => {
  const notFound = await refuse(404, "not-found");
  assert.equal(notFound.kind, "refused");
  assert.equal(notFound.message, "That person can’t be made owner.");
  assert.equal(notFound.reload, false);
  const stale = await refuse(412, "precondition-failed");
  assert.match(stale.message, /changed while you were choosing/);
  assert.equal(stale.reload, true);
  const readOnly = await refuse(503, "session-read-only");
  assert.equal(readOnly.reload, false);
  assert.doesNotMatch(readOnly.message, /That person/);
});

// DG-506 (owner decision 2026-12-01): the Change owner… button is gone; a listed person's role
// menu offers Make owner. Until someone is staged the owner panel shows nothing.
test("The owner panel shows nothing until a new owner is staged, and has no Change owner… button", () => {
  const markup = renderToStaticMarkup(
    h(access.ChangeOwner, {
      folderId: "f",
      staged: null,
      onStage: () => {},
    }),
  );
  assert.equal(markup, "");
  assert.doesNotMatch(markup, /Change owner…/);
  assert.doesNotMatch(
    markup,
    /Keep the current owner|Not saved yet|not shared until Done/,
  );
  assert.match(access.OWNER_LABELS.confirm("Bea"), /Bea will become/);
  assert.match(access.OWNER_LABELS.confirm("Bea"), /when you press Done/);
});

// DG-197 finding [60]: while changing the owner the dialog's footer Cancel is the only Cancel;
// the panel backs out with "Keep the current owner" and writes nothing itself. DG-276: where the
// list cannot be edited, the colleague search shows in the panel (`search`).
test("Changing the owner stages the choice and brings no Cancel of its own", () => {
  const staged = { ...person, type: "user", subjectId: null };
  for (const search of [true, false]) {
    const markup = renderToStaticMarkup(
      h(access.ChangeOwner, {
        folderId: "f",
        search,
        staged,
        onStage: () => {},
      }),
    );
    assert.doesNotMatch(markup, />Cancel</, `search ${search}`);
    assert.doesNotMatch(markup, /Confirm and save/);
    assert.match(markup, /New owner: Bea Author/);
    // DG-276: the person chosen shows with the shared avatar.
    assert.match(
      markup,
      /data-slot="owner-confirm"[\s\S]*data-slot="person-avatar"[\s\S]*New owner: Bea Author/,
    );
    // DG-506: one wording for everything staged, as on the rows.
    assert.match(markup, /New · not shared until Done/);
    assert.doesNotMatch(markup, /Not saved yet/);
    assert.match(markup, /Keep the current owner/);
    assert.match(markup, /data-slot="owner-confirm"/);
    // DG-506: a state is a muted line, not a badge; no Change owner… button.
    assert.doesNotMatch(markup, /data-slot="badge"/);
    assert.doesNotMatch(markup, /Change owner…|owner-change-open/);
  }
  const searching = renderToStaticMarkup(
    h(access.ChangeOwner, {
      folderId: "f",
      search: true,
      staged: null,
      onStage: () => {},
    }),
  );
  assert.match(searching, /data-picking/);
  assert.match(searching, /Find the new owner by name/);
  assert.doesNotMatch(searching, />Cancel</);
  assert.doesNotMatch(searching, /Change owner…/);
});
