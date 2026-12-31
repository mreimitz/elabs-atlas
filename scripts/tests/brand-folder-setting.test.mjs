/**
 * DG-610: naming a design system for a folder in the Public tree
 * (docs/managed-platform-contract.md, "Brand mode and Public"): one from outside the Design area
 * is refused at the moment of setting while the workspace does not allow it; removing always
 * works. Real folder design services over a transaction double (brand-public-fixtures.mjs).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createFolderDesignSystemServices } from "../../server/managed/folder-design-system-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  TENANT,
  answers,
  brandWorld,
  idOf,
  outcome,
} from "./brand-public-fixtures.mjs";

const PUBLIC = idOf("public-team"),
  // The fixture's own document, read by everyone in the team tree.
  PACKAGE = idOf("shared");

/** The folder design services for dana, who owns the folders; `at` is the package's folder. */
function settingWorld({ at = "team", below, ...options } = {}) {
  const named = new Map(),
    area = idOf(at);
  const w = brandWorld({
    ...options,
    edit(facts) {
      Object.assign(facts.documents[PACKAGE], {
        kind: "design-package",
        folderId: area,
      });
      if (below)
        facts.folders[below] = {
          ...facts.folders[PUBLIC],
          id: below,
          parentId: PUBLIC,
        };
      if (below) {
        facts.grants[below] = facts.grants[PUBLIC];
        facts.personalAreas[below] = null;
      }
      // An official system lies in a section below the Design root.
      if (at === "sibling") facts.folders[area].slot = "design-root";
      options.edit?.(facts);
    },
    members: {
      subjects: {
        get: async (id) => ({
          id,
          tenantId: TENANT,
          objectId: idOf("entra-erin"),
          suspendedAt: null,
          atlasAdministrator: true,
        }),
      },
      query: async (sql) => {
        assert.match(sql, /^SELECT folder_id,title FROM documents/);
        return { rows: [{ folder_id: area, title: "Team look" }] };
      },
      folderDesignSystems: {
        get: async (id) => named.get(id) ?? null,
        nearest: async () => new Map(),
        set: async ({ folderId, packageId }) =>
          named.set(folderId, { packageId, setBy: "dana", setAt: "now" }),
        clear: async ({ folderId }) => named.delete(folderId),
      },
    },
  });
  const services = createFolderDesignSystemServices(w.config);
  const request = (folderId) => ({
    actor: w.actor,
    folderId,
    requestId: randomUUID(),
  });
  return {
    ...w,
    named,
    set: (folderId = PUBLIC, packageId = PACKAGE) =>
      outcome(() =>
        services.set({ ...request(folderId), input: { packageId } }),
      ),
    clear: (folderId = PUBLIC) =>
      outcome(() => services.clear(request(folderId))),
  };
}
function assertRefused(w, { error }) {
  assert.ok(error instanceof StoreError, error?.stack ?? "set");
  assert.equal(error.code, "invalid-input", error.stack);
  assert.equal(error.rule, "folder-design-system-public");
  // It is about no asset.
  assert.equal(error.brandRefusal, undefined);
  assert.ok(!w.calls.includes("folderDesignSystems.set"));
  assert.equal(w.named.size, 0);
}

test("a team's design system is refused for a Public folder and one below it, with nothing written; HTTP and MCP say why", async () => {
  const below = randomUUID();
  const w = settingWorld({ below });
  for (const folderId of [PUBLIC, below]) {
    const done = await w.set(folderId);
    assertRefused(w, done);
    for (const body of answers(done.error)) {
      assert.equal(body.code, "invalid-request");
      assert.equal(body.rule, "folder-design-system-public");
      assert.match(body.error, /folder's own design system in Public/);
    }
  }
});

test("it is set with the setting on, outside Public, and when it is an official one", async () => {
  for (const [options, folderId] of [
    [{ settings: { folderSystemsPublic: true } }, PUBLIC],
    [{}, idOf("team")],
    [{ at: "sibling" }, PUBLIC],
  ]) {
    const w = settingWorld(options);
    const { value, error } = await w.set(folderId);
    assert.equal(value?.own?.packageId, PACKAGE, error?.stack);
    assert.equal(w.named.get(folderId).packageId, PACKAGE);
  }
});

test("a setting made before stays, and is removed while the workspace does not allow it", async () => {
  const w = settingWorld({ settings: { folderSystemsPublic: true } });
  assert.ok((await w.set()).value);
  w.brand.folderSystemsPublic = false;
  assert.equal(w.named.size, 1);
  const { value, error } = await w.clear();
  assert.equal(value?.own, null, error?.stack);
  assert.equal(w.named.size, 0);
});

test("the right to manage the folder and to read the system are asked first; an administrator is not exempt", async () => {
  const w = settingWorld({ who: "bob" });
  const { error } = await w.set();
  assert.equal(error?.code, "not-found", error?.stack);
  assert.equal(error.rule, undefined);
  // An unreadable system answers as an unknown one: no rule.
  const unread = await settingWorld({ at: "restricted" }).set();
  assert.equal(unread.error?.code, "invalid-input", unread.error?.stack);
  assert.equal(unread.error.rule, undefined);
  const erin = idOf("erin");
  const administrator = settingWorld({
    who: erin,
    edit(facts) {
      // She reads the team's folder and administers Public.
      facts.grants[idOf("team")].push({
        principal: {
          tenantId: TENANT,
          type: "user",
          objectId: idOf("entra-erin"),
        },
        role: "contributor",
      });
    },
  });
  assertRefused(administrator, await administrator.set());
});
