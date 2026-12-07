import test from "node:test";
import assert from "node:assert/strict";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { MCP_SERVER_VERSION } from "../../server/managed/mcp/protocol.mjs";
import { SHARED_ARRANGEMENT_BODY_BYTES } from "../../server/managed/routes/shared-arrangement.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import managedContract from "../../schema/managed-api.v1.json" with { type: "json" };

/**
 * DG-300: the Shared with me arrangement tools are thin wrappers over the
 * route adapter (`dependencies.sharedArrangement`): each passes exactly the
 * key's person and the route's input, maps errors as the routes, and there
 * is no tool that removes a shared item.
 */
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ETAG = `"${"a".repeat(43)}"`;
const ACTOR = Object.freeze({ id: ID(100) });

function fakeArrangement(overrides = {}) {
  const calls = [];
  const method = (name, value) => async (argument) => {
    calls.push([name, argument]);
    if (overrides[name]) return overrides[name](argument);
    return structuredClone(value);
  };
  const arrangement = {
    listFolders: method("listFolders", {
      items: [{ id: ID(70), parentId: null, name: "Mine", etag: ETAG }],
    }),
    createFolder: method("createFolder", {
      value: { id: ID(70), name: "Mine", etag: ETAG },
      etag: ETAG,
    }),
    updateFolder: method("updateFolder", {
      value: { id: ID(70), name: "Ours", etag: ETAG },
      etag: ETAG,
    }),
    deleteFolder: method("deleteFolder", {}),
    moveItem: method("moveItem", {
      area: "top",
      sharedWithEveryone: false,
    }),
  };
  return { arrangement, calls };
}
const toolsWith = (sharedArrangement) =>
  new Map(
    createManagedTools({ sharedArrangement }).map((tool) => [tool.name, tool]),
  );
const SHARED_TOOLS = [
  "shared_folders",
  "shared_folder_create",
  "shared_folder_update",
  "shared_folder_delete",
  "shared_item_move",
];

test("the arrangement tools are offered only with the adapter, and none removes an item", () => {
  assert.deepEqual(
    [...toolsWith(undefined).keys()].filter((n) => SHARED_TOOLS.includes(n)),
    [],
  );
  const tools = toolsWith(fakeArrangement().arrangement);
  for (const name of SHARED_TOOLS) assert.ok(tools.has(name), name);
  // Nothing that removes, hides or deletes a shared item: the only delete is
  // of the person's own folder.
  assert.deepEqual(
    [...tools.keys()].filter(
      (name) =>
        name.startsWith("shared_") && /remove|hide|delete|trash/.test(name),
    ),
    ["shared_folder_delete"],
  );
  assert.deepEqual(
    Object.keys(tools.get("shared_item_move").inputSchema.properties).sort(),
    // DG-343 (D4c): idempotencyKey, as on every write.
    ["area", "folderId", "idempotencyKey", "itemId", "kind"],
  );
  assert.deepEqual(
    tools.get("shared_item_move").inputSchema.properties.area.enum,
    ["top", "everyone", "folder"],
  );
  assert.equal(tools.get("shared_folders").write, false);
  for (const name of SHARED_TOOLS.slice(1))
    assert.equal(tools.get(name).write, true, name);
  assert.equal(
    tools.get("shared_folder_delete").annotations.destructiveHint,
    true,
  );
  // Bodies are bounded by the routes' limit (the DELETE route takes none).
  assert.ok(
    tools.get("shared_folder_create").maxBodyBytes >
      SHARED_ARRANGEMENT_BODY_BYTES,
  );
  assert.ok(
    tools.get("shared_folder_delete").maxBodyBytes <
      tools.get("shared_folder_create").maxBodyBytes,
  );
  // shared_list describes the placement only when the arrangement is composed.
  const list = createManagedTools({
    sharedArrangement: fakeArrangement().arrangement,
  }).find((tool) => tool.name === "shared_list");
  assert.match(list.description, /sharedPlacement/);
  assert.doesNotMatch(
    createManagedTools({}).find((tool) => tool.name === "shared_list")
      .description,
    /sharedPlacement/,
  );
});

test("each tool passes the key's person and exactly the route's input", async () => {
  const { arrangement, calls } = fakeArrangement();
  const tools = toolsWith(arrangement);
  const run = (name, args) => tools.get(name).run({ actor: ACTOR, args });

  assert.deepEqual(await run("shared_folders", {}), {
    items: [{ id: ID(70), parentId: null, name: "Mine", etag: ETAG }],
  });
  assert.deepEqual(
    await run("shared_folder_create", { name: "Mine", parentId: null }),
    { folder: { id: ID(70), name: "Mine", etag: ETAG }, etag: ETAG },
  );
  await run("shared_folder_update", {
    folderId: ID(70),
    etag: ETAG,
    name: "Ours",
  });
  await run("shared_folder_update", {
    folderId: ID(70),
    etag: ETAG,
    parentId: null,
  });
  assert.deepEqual(
    await run("shared_folder_delete", { folderId: ID(70), etag: ETAG }),
    { folderId: ID(70), deleted: true },
  );
  assert.deepEqual(
    await run("shared_item_move", {
      itemId: ID(1),
      kind: "folder",
      area: "folder",
      folderId: ID(70),
    }),
    { area: "top", sharedWithEveryone: false },
  );
  await run("shared_item_move", { itemId: ID(1), kind: "folder", area: "top" });
  assert.deepEqual(calls, [
    ["listFolders", { actor: ACTOR }],
    ["createFolder", { actor: ACTOR, input: { name: "Mine", parentId: null } }],
    [
      "updateFolder",
      {
        actor: ACTOR,
        folderId: ID(70),
        input: { name: "Ours" },
        ifMatch: ETAG,
      },
    ],
    [
      "updateFolder",
      {
        actor: ACTOR,
        folderId: ID(70),
        input: { parentId: null },
        ifMatch: ETAG,
      },
    ],
    ["deleteFolder", { actor: ACTOR, folderId: ID(70), ifMatch: ETAG }],
    [
      "moveItem",
      {
        actor: ACTOR,
        itemId: ID(1),
        input: { kind: "folder", area: "folder", folderId: ID(70) },
      },
    ],
    [
      "moveItem",
      { actor: ACTOR, itemId: ID(1), input: { kind: "folder", area: "top" } },
    ],
  ]);
});

test("refusals map as the routes': another person's folder is not-found", () => {
  const tools = toolsWith(fakeArrangement().arrangement);
  for (const name of SHARED_TOOLS) {
    const mapped = tools.get(name).mapError(new StoreError("not-found"));
    assert.equal(mapped.status, 404, name);
    assert.equal(mapped.code, "not-found", name);
  }
  const stale = tools
    .get("shared_folder_update")
    .mapError(new StoreError("precondition-failed"));
  assert.equal(stale.status, 412);
});

test("the contract lists the tools, their operations and version 4.32.0", () => {
  const mcp = managedContract["x-managed-mcp"];
  assert.equal(MCP_SERVER_VERSION, "4.45.0"); // DG-382 to 3.15.0, DG-386 to 3.16.0, DG-335 to 3.17.0, DG-358 to 3.18.0, DG-335 history to 3.19.0, DG-335 media to 3.20.0, DG-335 design to 3.21.0, DG-227 story facade to 4.0.0, DG-335 comment, proposal, access, activity and trash to 4.1.0, DG-335 E3 (project, product, media stage and promote, story readiness and import-template) to 4.2.0, DG-452 (Media changes in Public need editLive) to 4.3.0, DG-388 (file import planned under DG-453) to 4.4.0, DG-383 (approval title) to 4.5.0, DG-313 (picture descriptions) to 4.6.0, DG-388 (file import tools) to 4.7.0, DG-333 (description contract) to 4.8.0, DG-333 (the skill package through guide) to 4.9.0, DG-343 (client answers, generic retry keys) to 4.10.0, DG-371 (scene durations) to 4.11.0, DG-463 to DG-466 to 4.12.0, DG-467 to 4.13.0, DG-469 (document_write repin) to 4.14.0, DG-471 (illustration line profile) to 4.15.0, DG-477 (folder listings by title) to 4.16.0, DG-472 (figure models in the illustration build tools) to 4.17.0, DG-487 (activity verb recent) to 4.18.0, DG-488 (inbox needs and since) to 4.19.0, DG-481 (find search ranked) to 4.20.0, DG-504 (service retry keys) to 4.21.0, DG-508 (listing sharing summary) to 4.22.0, DG-506 (inherited access and General access) to 4.24.0, DG-499 (admin_audit_list) to 4.25.0, DG-502 (Home row details) to 4.26.0, DG-493 (inbox pins and set-pins) to 4.27.0, DG-515 (find reference target) to 4.28.0, DG-514 (find's timeline counted before the range, per kind) to 4.29.0, DG-494 (admin_home_featured) to 4.30.0, DG-486 (find comments) to 4.31.0
  assert.equal(mcp.serverInfo.version, MCP_SERVER_VERSION);
  const byName = new Map(mcp.tools.map((entry) => [entry.name, entry]));
  assert.deepEqual(byName.get("shared_item_move").operations, [
    "moveSharedItem",
  ]);
  assert.deepEqual(byName.get("shared_folder_delete").operations, [
    "deleteSharedArrangementFolder",
  ]);
  for (const name of SHARED_TOOLS) {
    assert.ok(byName.has(name), name);
    assert.match(byName.get(name).authorization, /not-found/);
  }
});
