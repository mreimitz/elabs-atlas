// DG-343 (D4c): the generic idempotencyKey of every hosted MCP write tool and
// facade write verb without its own. New modules are reached through dynamic
// imports so this file loads at the base and fails there on behaviour.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";
import { compileInput } from "../../server/managed/mcp/schemas.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const actor = { id: randomUUID() };
const parentId = randomUUID();
// folder_rename stands in for the generic key's plain write tool: DG-504
// milestone 3 gave folder_create the folder service's own key.
const folderId = randomUUID();
const target = { folderId, etag: '"f1"' };
const entryId = randomUUID();

const ADAPTER_NAMES = [
  "history",
  "deletions",
  "moves",
  "folderPublications",
  "admin",
  "sessions",
  "validation",
  "catalog",
  "layout",
  "components",
  "references",
  "views",
  "comments",
  "locks",
  "historyTimeline",
  "media",
  "design",
  "activity",
  "viewStats",
  "usedIn",
  "readerMarks",
  "projects",
  "products",
  "sharedArrangement",
  "images",
  "copies",
  "tags",
  "blocks",
  "reads",
  "proposals",
  "personal",
];

/** The tools over recording fakes; `calls` lists the writes that ran. */
function build({ createFolder, renameFolder, markRead } = {}) {
  const calls = {
    createFolder: [],
    renameFolder: [],
    markRead: [],
    promoteImage: [],
    release: [],
  };
  const adapters = Object.fromEntries(ADAPTER_NAMES.map((key) => [key, {}]));
  adapters.flow = {
    placeholders() {},
    fillPlaceholder() {},
    outline() {},
    blankDocument() {},
  };
  adapters.stories = { contract() {}, manifest() {}, createStory() {} };
  adapters.writes = {
    async createFolder(args) {
      calls.createFolder.push(args);
      if (createFolder) return createFolder(args);
      return {
        value: {
          id: randomUUID(),
          parentId: args.input.parentId,
          name: args.input.name,
          version: "1",
        },
      };
    },
    async renameFolder(args) {
      calls.renameFolder.push(args);
      if (renameFolder) return renameFolder(args);
      return {
        value: {
          id: args.folderId,
          parentId,
          name: args.input.name,
          version: "2",
        },
        etag: '"f2"',
      };
    },
  };
  adapters.images = {
    async promoteImage(args) {
      calls.promoteImage.push(args);
      return {
        value: { id: randomUUID(), kind: "image", version: "1" },
        etag: '"i1"',
      };
    },
  };
  adapters.locks = {
    async release(args) {
      calls.release.push(args);
    },
  };
  adapters.inbox = {
    async markRead(args) {
      calls.markRead.push(args);
      if (markRead) return markRead(args);
    },
  };
  return { calls, tools: createManagedTools(adapters) };
}

/** An in-memory `retries` store: the key's request decides replay or conflict. */
function memoryRetries({ readFolder, find } = {}) {
  const rows = new Map();
  const reads = { folders: [], documents: [], finds: 0 };
  const id = (actorId, key) => `${actorId} ${key}`;
  return {
    rows,
    reads,
    adapter: {
      async find(args) {
        reads.finds += 1;
        if (find) return find(args);
        const row = rows.get(id(args.actor.id, args.key));
        if (!row) return null;
        if (row.request !== JSON.stringify(args.request))
          throw new StoreError("conflict");
        return row.binding;
      },
      async record({ actor: who, key, request, tool, verb, value }) {
        const { answerPins } =
          await import("../../server/managed/mcp-retry-binding.mjs");
        const binding = {
          version: 1,
          tool,
          ...(verb === undefined ? {} : { verb }),
          answer: answerPins(value),
        };
        rows.set(id(who.id, key), {
          request: JSON.stringify(request),
          binding,
        });
        return binding;
      },
      async readDocument(args) {
        reads.documents.push(args.documentId);
      },
      async readFolder(args) {
        reads.folders.push(args.folderId);
        if (readFolder) return readFolder(args);
      },
    },
  };
}

async function call(protocol, name, args) {
  const response = await protocol.request(
    {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    },
    {
      actor,
      bodyBytes: 1024,
      requestId: "request",
      logger: { info() {}, error() {} },
    },
  );
  return {
    isError: response.result?.isError === true,
    value: response.result && JSON.parse(response.result.content[0].text),
    structured: response.result?.structuredContent,
  };
}

test("every write tool and facade write verb takes an optional idempotencyKey, a read verb refuses it, and tools_enable takes none and is idempotent", () => {
  const { tools } = build();
  const missing = [];
  for (const entry of tools) {
    if (entry.write === false || entry.name === "tools_enable") continue;
    const properties = entry.inputSchema.properties;
    if (!entry.facade) {
      if (!Object.hasOwn(properties, "idempotencyKey"))
        missing.push(entry.name);
      continue;
    }
    const { validate } = compileInput(entry.inputSchema);
    for (const [verb, spec] of Object.entries(entry.facade.verbs)) {
      const branch = entry.inputSchema.allOf.find(
        (item) => item.if.properties.verb.const === verb,
      );
      // Refused by the verb's branch, or by a facade that takes no key at
      // all (every write keyless: inbox).
      const refused =
        branch.then.properties.idempotencyKey === false ||
        !Object.hasOwn(properties, "idempotencyKey");
      // DG-343: a write that only records state or creates what is missing
      // takes no key, like a read.
      if (
        spec.hint === "read" ||
        spec.idempotent === true ||
        spec.retry === false
      ) {
        assert.equal(refused, true, `${entry.name} ${verb} takes a key`);
        assert.equal(
          validate({ verb, ...spec.example, idempotencyKey: randomUUID() }),
          false,
          `${entry.name} ${verb}`,
        );
      } else if (refused) missing.push(`${entry.name} ${verb}`);
    }
  }
  assert.deepEqual(missing, []);
  // The keyless writes (fix round 1 of the D4c review): each refuses a key.
  const keyless = tools.flatMap((entry) =>
    Object.entries(entry.facade?.verbs ?? {})
      .filter(([, spec]) => spec.idempotent === true || spec.retry === false)
      .map(
        ([verb, spec]) =>
          `${entry.name} ${verb} ${spec.idempotent === true ? "idempotent" : "no-key"}`,
      ),
  );
  assert.deepEqual(keyless.sort(), [
    "activity visit no-key",
    "design area idempotent",
    "design bundle-export no-key",
    "design bundle-import idempotent",
    "design folder-clear idempotent",
    "design folder-set idempotent",
    "design samples idempotent",
    "design upload-links no-key",
    "inbox mark-all-read idempotent",
    "inbox mark-read idempotent",
    "inbox set-pins idempotent",
    "inbox set-settings idempotent",
    "inbox set-watch idempotent",
    "thread mark-read idempotent",
    "thread mute idempotent",
  ]);
  const byName = (name) => tools.find((entry) => entry.name === name);
  // Every verb of inbox reads or is idempotent: the tool is idempotent and
  // takes no key at all; activity's visit counts a view, so it is not.
  assert.equal(byName("inbox").annotations.idempotentHint, true);
  assert.equal(byName("inbox").retry, undefined);
  assert.equal(
    Object.hasOwn(byName("inbox").inputSchema.properties, "idempotencyKey"),
    false,
  );
  assert.equal(byName("activity").annotations.idempotentHint, false);
  assert.equal(byName("activity").retry, undefined);
  assert.equal(byName("design").retry, "generic");
  assert.equal(byName("design").retryVerbs.includes("area"), false);
  assert.match(byName("design").description, /- area \(write, idempotent\):/);
  assert.match(
    byName("activity").description,
    /- visit \(write, no retry key\):/,
  );
  // media: the top level describes the generic key, promote's branch its own.
  const media = byName("media");
  assert.match(
    media.inputSchema.properties.idempotencyKey.description,
    /replay the first result/,
  );
  const promote = media.inputSchema.allOf.find(
    (item) => item.if.properties.verb.const === "promote",
  );
  assert.match(
    promote.then.properties.idempotencyKey.description,
    /return the same document/,
  );
  const enable = tools.find((entry) => entry.name === "tools_enable");
  assert.equal(
    Object.hasOwn(enable.inputSchema.properties, "idempotencyKey"),
    false,
  );
  assert.equal(enable.annotations.idempotentHint, true);
});

test("a repeated folder_rename with one key renames once and answers the first folder's pins; other arguments are conflict; the kept answer holds no name", async () => {
  const { tools, calls } = build();
  const retries = memoryRetries();
  const protocol = createMcpProtocol({ tools, retries: retries.adapter });
  const key = randomUUID();
  const args = { ...target, name: "Secret plans", idempotencyKey: key };
  const first = await call(protocol, "folder_rename", args);
  assert.equal(first.isError, false, JSON.stringify(first.value));
  assert.equal(first.value.idempotencyKey, key);
  assert.equal(first.value.folder.name, "Secret plans");
  // The tool never sees the key.
  assert.equal(JSON.stringify(calls.renameFolder[0]).includes(key), false);
  const again = await call(protocol, "folder_rename", args);
  assert.equal(again.isError, false, JSON.stringify(again.value));
  assert.equal(calls.renameFolder.length, 1);
  assert.deepEqual(again.value, {
    folder: { id: folderId, parentId, version: "2" },
    etag: '"f2"',
    idempotencyKey: key,
    replayed: true,
  });
  // The replay read the renamed folder again as the person.
  assert.deepEqual(retries.reads.folders, [folderId]);
  const [row] = retries.rows.values();
  assert.doesNotMatch(JSON.stringify(row.binding), /Secret plans/);
  const other = await call(protocol, "folder_rename", {
    ...args,
    name: "Other",
  });
  assert.equal(other.isError, true);
  assert.equal(other.value.code, "conflict");
  assert.equal(other.value.idempotencyKey, key);
  assert.equal(calls.renameFolder.length, 1);
});

test("a replay the person may no longer read answers that refusal, never the kept ids", async () => {
  const { tools } = build();
  let lost = false;
  const retries = memoryRetries({
    readFolder: () => {
      if (lost) throw new StoreError("not-found");
    },
  });
  const protocol = createMcpProtocol({ tools, retries: retries.adapter });
  const args = { ...target, name: "Plans", idempotencyKey: randomUUID() };
  const first = await call(protocol, "folder_rename", args);
  assert.equal(first.isError, false);
  lost = true;
  const replay = await call(protocol, "folder_rename", args);
  assert.equal(replay.isError, true);
  assert.equal(replay.value.code, "not-found");
  assert.doesNotMatch(
    JSON.stringify(replay.value),
    new RegExp(first.value.folder.id),
  );
});

test("a refused replay (the store's gate, for example the read-only grace) answers the refusal with the key", async () => {
  const { tools, calls } = build();
  const retries = memoryRetries({
    find: () => {
      throw new IdentityError("session-read-only");
    },
  });
  const protocol = createMcpProtocol({ tools, retries: retries.adapter });
  const key = randomUUID();
  const refused = await call(protocol, "folder_rename", {
    ...target,
    name: "Plans",
    idempotencyKey: key,
  });
  assert.equal(refused.isError, true);
  assert.equal(refused.value.code, "session-read-only");
  assert.equal(refused.value.idempotencyKey, key);
  assert.equal(calls.renameFolder.length, 0);
});

test("without a key one is made and answered; a failed write keeps nothing and answers its key", async () => {
  let fail = true;
  const { tools, calls } = build({
    renameFolder: (args) => {
      if (fail) throw new StoreError("unavailable");
      return {
        value: { id: args.folderId, parentId, name: args.input.name },
        etag: '"f2"',
      };
    },
  });
  const retries = memoryRetries();
  const protocol = createMcpProtocol({ tools, retries: retries.adapter });
  const failed = await call(protocol, "folder_rename", {
    ...target,
    name: "A",
  });
  assert.equal(failed.isError, true);
  assert.match(failed.value.idempotencyKey, UUID);
  assert.equal(retries.rows.size, 0);
  fail = false;
  // The failed key runs again, once.
  const retried = await call(protocol, "folder_rename", {
    ...target,
    name: "A",
    idempotencyKey: failed.value.idempotencyKey,
  });
  assert.equal(retried.isError, false, JSON.stringify(retried.value));
  assert.equal(retried.value.replayed, undefined);
  assert.equal(calls.renameFolder.length, 2);
  const made = await call(protocol, "folder_rename", { ...target, name: "B" });
  assert.match(made.value.idempotencyKey, UUID);
  assert.notEqual(made.value.idempotencyKey, failed.value.idempotencyKey);
});

test("a key the server made is kept but never looked up; a sent key is looked up", async () => {
  const { tools, calls } = build();
  const retries = memoryRetries();
  const protocol = createMcpProtocol({ tools, retries: retries.adapter });
  const made = await call(protocol, "folder_rename", { ...target, name: "A" });
  assert.equal(made.isError, false, JSON.stringify(made.value));
  assert.match(made.value.idempotencyKey, UUID);
  assert.equal(retries.reads.finds, 0);
  assert.equal(retries.rows.size, 1);
  // Its retry with that key replays the kept answer.
  const again = await call(protocol, "folder_rename", {
    ...target,
    name: "A",
    idempotencyKey: made.value.idempotencyKey,
  });
  assert.equal(again.value.replayed, true, JSON.stringify(again.value));
  assert.equal(retries.reads.finds, 1);
  assert.equal(calls.renameFolder.length, 1);
});

test("media promote keeps its own key: the caller's key reaches the image service on every call", async () => {
  const { tools, calls } = build();
  const retries = memoryRetries();
  const protocol = createMcpProtocol({ tools, retries: retries.adapter });
  const media = tools.find((entry) => entry.name === "media");
  assert.equal(media.retry, "generic");
  assert.equal(media.retryVerbs.includes("promote"), false);
  const key = randomUUID();
  const args = {
    verb: "promote",
    documentId: randomUUID(),
    assetId: randomUUID(),
    folderId: parentId,
    title: "Checkout flow",
    idempotencyKey: key,
  };
  for (let round = 0; round < 2; round += 1) {
    const answer = await call(protocol, "media", args);
    assert.equal(answer.isError, false, JSON.stringify(answer.value));
    assert.equal(answer.value.idempotencyKey, key);
  }
  assert.deepEqual(
    calls.promoteImage.map((args) => args.idempotencyKey),
    [key, key],
  );
  // The image service decides its own replay; the generic store is unused.
  assert.equal(retries.reads.finds, 0);
  assert.equal(retries.rows.size, 0);
});

test("without the retry store a sent key is unavailable and nothing runs", async () => {
  const { tools, calls } = build();
  const protocol = createMcpProtocol({ tools });
  const keyed = await call(protocol, "folder_rename", {
    ...target,
    name: "A",
    idempotencyKey: randomUUID(),
  });
  assert.equal(keyed.isError, true);
  assert.equal(keyed.value.code, "service-unavailable");
  assert.equal(calls.renameFolder.length, 0);
});

test("a facade write verb answers its key, and its replay names the verb and matches the output schema", async () => {
  const { tools, calls } = build();
  const retries = memoryRetries();
  const protocol = createMcpProtocol({ tools, retries: retries.adapter });
  const lock = tools.find((entry) => entry.name === "lock");
  const { validate } = compileInput(lock.outputSchema);
  const documentId = randomUUID();
  const args = { verb: "release", documentId, idempotencyKey: randomUUID() };
  const first = await call(protocol, "lock", args);
  assert.equal(first.isError, false, JSON.stringify(first.value));
  assert.equal(first.value.idempotencyKey, args.idempotencyKey);
  assert.equal(
    validate(first.structured),
    true,
    JSON.stringify(first.structured),
  );
  const again = await call(protocol, "lock", args);
  assert.equal(again.isError, false, JSON.stringify(again.value));
  assert.equal(calls.release.length, 1);
  assert.equal(again.value.verb, "release");
  assert.equal(again.value.replayed, true);
  assert.equal(again.value.documentId, documentId);
  assert.deepEqual(retries.reads.documents, [documentId]);
  assert.equal(
    validate(again.structured),
    true,
    JSON.stringify(again.structured),
  );
  // A read verb refuses a key, and so does a keyless write.
  for (const refusedArgs of [{ verb: "get", documentId }]) {
    const read = await call(protocol, "lock", {
      ...refusedArgs,
      idempotencyKey: randomUUID(),
    });
    assert.equal(read.isError, true);
    assert.equal(read.value.code, "invalid-request");
  }
});

test("a keyless write (inbox mark-read) refuses a key and runs, unkept, on every call", async () => {
  const { tools, calls } = build();
  const retries = memoryRetries();
  const protocol = createMcpProtocol({ tools, retries: retries.adapter });
  const keyed = await call(protocol, "inbox", {
    verb: "mark-read",
    entryId,
    idempotencyKey: randomUUID(),
  });
  assert.equal(keyed.isError, true);
  assert.equal(keyed.value.code, "invalid-request");
  for (let round = 0; round < 2; round += 1) {
    const plain = await call(protocol, "inbox", { verb: "mark-read", entryId });
    assert.equal(plain.isError, false, JSON.stringify(plain.value));
    assert.equal(plain.value.idempotencyKey, undefined);
  }
  assert.equal(calls.markRead.length, 2);
  assert.equal(retries.reads.finds, 0);
  assert.equal(retries.rows.size, 0);
});

test("the kept answer is pins only: ids, etags, versions and flags; a binding with text is refused", async () => {
  const { answerPins, validateMcpWriteBinding, MCP_WRITE_OPERATION } =
    await import("../../server/managed/mcp-retry-binding.mjs");
  const { IDEMPOTENT_RESULTS } =
    await import("../../server/managed/repositories/platform.mjs");
  assert.equal(
    IDEMPOTENT_RESULTS[MCP_WRITE_OPERATION],
    validateMcpWriteBinding,
  );
  const id = randomUUID();
  assert.deepEqual(
    answerPins({
      document: { id, title: "Board memo", version: "4", tags: ["x"] },
      etag: '"d4"',
      deleted: true,
      note: id,
      body: "text",
      count: 3,
      verb: "edit",
      idempotencyKey: id,
    }),
    { document: { id, version: "4" }, etag: '"d4"', deleted: true, note: id },
  );
  assert.deepEqual(
    validateMcpWriteBinding({
      version: 1,
      tool: "folder_create",
      answer: { id },
    }),
    { version: 1, tool: "folder_create", answer: { id } },
  );
  for (const bad of [
    { version: 1, tool: "folder_create", answer: { name: "Board memo" } },
    { version: 1, tool: "folder_create", answer: { etag: "plain" } },
    { version: 2, tool: "folder_create", answer: {} },
    { version: 1, tool: "folder_create", answer: {}, extra: true },
  ])
    assert.throws(() => validateMcpWriteBinding(bad), { code: "unavailable" });
});

// DG-504 milestone 3: folder_create (and comment_create, comment_reply and the
// story verbs create and from-document) pass the call's key to the service
// their HTTP route uses, so a key sent over HTTP replays over MCP.
test("DG-504: the service-keyed tools are marked, and serviceRetryFor picks them and the story verbs", async () => {
  const { serviceRetryFor, genericRetryFor } =
    await import("../../server/managed/mcp/retry-keys.mjs");
  const { facadeProblems } =
    await import("../../server/managed/mcp/facades.mjs");
  const { tools } = build();
  const byName = new Map(tools.map((entry) => [entry.name, entry]));
  for (const name of ["folder_create", "comment_create", "comment_reply"]) {
    assert.equal(byName.get(name).retry, "service", name);
    assert.equal(serviceRetryFor(byName.get(name), {}), true, name);
    assert.equal(genericRetryFor(byName.get(name), {}), false, name);
  }
  assert.equal(byName.get("folder_rename").retry, "generic");
  assert.equal(serviceRetryFor(byName.get("folder_rename"), {}), false);
  const story = byName.get("story");
  assert.deepEqual([...story.serviceVerbs], ["create", "from-document"]);
  for (const verb of ["create", "from-document"]) {
    assert.equal(serviceRetryFor(story, { verb }), true, verb);
    assert.equal(genericRetryFor(story, { verb }), false, verb);
  }
  assert.equal(serviceRetryFor(story, { verb: "write" }), false);
  assert.equal(genericRetryFor(story, { verb: "write" }), true);
  // DG-611: design's publish keeps its key in the publish route's service.
  const design = byName.get("design");
  assert.deepEqual([...design.serviceVerbs], ["publish"]);
  assert.equal(serviceRetryFor(design, { verb: "publish" }), true);
  assert.equal(genericRetryFor(design, { verb: "publish" }), false);
  assert.equal(serviceRetryFor(design, { verb: "write" }), false);
  // Only a plain write verb may pass its key to its service.
  assert.deepEqual(facadeProblems(story), []);
  const marked = {
    ...story,
    facade: {
      ...story.facade,
      verbs: {
        ...story.facade.verbs,
        contract: { ...story.facade.verbs.contract, retry: "service" },
      },
    },
  };
  assert.ok(
    facadeProblems(marked).some((text) =>
      /contract.*retry "service" on a verb that is not a plain write/.test(
        text,
      ),
    ),
    JSON.stringify(facadeProblems(marked)),
  );
});

test("DG-504: folder_create passes the caller's key to the folder service and answers it; the generic store keeps nothing", async () => {
  const { tools, calls } = build();
  const retries = memoryRetries();
  const protocol = createMcpProtocol({ tools, retries: retries.adapter });
  const key = randomUUID();
  for (let round = 0; round < 2; round += 1) {
    const answer = await call(protocol, "folder_create", {
      parentId,
      name: "Plans",
      idempotencyKey: key,
    });
    assert.equal(answer.isError, false, JSON.stringify(answer.value));
    assert.equal(answer.value.idempotencyKey, key);
    assert.equal(answer.value.replayed, undefined);
  }
  // The service decides the replay: it sees the key on every call.
  assert.deepEqual(
    calls.createFolder.map((args) => args.idempotencyKey),
    [key, key],
  );
  assert.equal(retries.rows.size, 0);
  // A sent key is looked up once per call where milestone 2 kept it.
  assert.equal(retries.reads.finds, 2);
  // Without a key one is made, passed on and answered, and never looked up.
  const made = await call(protocol, "folder_create", { parentId, name: "B" });
  assert.equal(made.isError, false, JSON.stringify(made.value));
  assert.match(made.value.idempotencyKey, UUID);
  assert.equal(calls.createFolder[2].idempotencyKey, made.value.idempotencyKey);
  assert.equal(retries.reads.finds, 2);
});

test("DG-504: without the retry store folder_create still passes a sent key to its service", async () => {
  const { tools, calls } = build();
  const protocol = createMcpProtocol({ tools });
  const key = randomUUID();
  const answer = await call(protocol, "folder_create", {
    parentId,
    name: "A",
    idempotencyKey: key,
  });
  assert.equal(answer.isError, false, JSON.stringify(answer.value));
  assert.equal(answer.value.idempotencyKey, key);
  assert.equal(calls.createFolder[0].idempotencyKey, key);
});

test("DG-504: a key folder_create kept generically before milestone 3 replays its pins and creates nothing", async () => {
  const { tools, calls } = build();
  const retries = memoryRetries();
  const protocol = createMcpProtocol({ tools, retries: retries.adapter });
  const key = randomUUID();
  const kept = randomUUID();
  // The row milestone 2's generic path wrote: the request is the call's
  // arguments without the key.
  await retries.adapter.record({
    actor,
    key,
    request: {
      version: 1,
      tool: "folder_create",
      arguments: { parentId, name: "Plans" },
    },
    tool: "folder_create",
    value: { folder: { id: kept, parentId, name: "Plans", version: "1" } },
  });
  const replay = await call(protocol, "folder_create", {
    parentId,
    name: "Plans",
    idempotencyKey: key,
  });
  assert.equal(replay.isError, false, JSON.stringify(replay.value));
  assert.deepEqual(replay.value, {
    folder: { id: kept, parentId, version: "1" },
    idempotencyKey: key,
    replayed: true,
  });
  assert.equal(calls.createFolder.length, 0);
  assert.deepEqual(retries.reads.folders.sort(), [kept, parentId].sort());
  // Other arguments under that old key are conflict, as before.
  const other = await call(protocol, "folder_create", {
    parentId,
    name: "Other",
    idempotencyKey: key,
  });
  assert.equal(other.isError, true);
  assert.equal(other.value.code, "conflict");
  assert.equal(calls.createFolder.length, 0);
});

test("DG-504: the folder service's refusal of a reused key is MCP conflict with the key", async () => {
  const { tools, calls } = build({
    createFolder: () => {
      throw new StoreError("idempotency-conflict");
    },
  });
  const retries = memoryRetries();
  const protocol = createMcpProtocol({ tools, retries: retries.adapter });
  const key = randomUUID();
  const answer = await call(protocol, "folder_create", {
    parentId,
    name: "Plans",
    idempotencyKey: key,
  });
  assert.equal(answer.isError, true);
  assert.equal(answer.value.code, "conflict");
  assert.equal(answer.value.idempotencyKey, key);
  assert.equal(calls.createFolder.length, 1);
});
