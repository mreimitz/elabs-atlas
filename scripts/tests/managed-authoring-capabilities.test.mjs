import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";
import { MCP_BODY_BYTES } from "../../server/managed/mcp/transport.mjs";
import { compileInput } from "../../server/managed/mcp/schemas.mjs";
import { BUILD_SCHEMA } from "../../src/illustration/authoring/contract.mjs";
import { HOSTED_KINDS } from "../../server/managed/mcp/kind-guide.mjs";
import {
  describeAuthoringCapabilities,
  checkAuthoringRequirements,
  legacyAuthoringCapabilities,
} from "../../server/managed/mcp/authoring-capabilities.mjs";
import { packFixturesPath } from "./helpers/dialect-fixtures.mjs";
const full = () =>
  createManagedTools(
    Object.fromEntries(
      [
        "reads",
        "writes",
        "history",
        "deletions",
        "personal",
        "proposals",
        "moves",
        "folderPublications",
        "admin",
        "sessions",
        "validation",
        "catalog",
        "layout",
        "flow",
        "components",
        "references",
        "views",
        "comments",
        "locks",
        "inbox",
        "historyTimeline",
        // DG-335: the media facade (the people facade needs comments, writes and reads).
        "media",
        // DG-335: the design facade.
        "design",
        // DG-335 E2a: the activity facade (the trash facade needs deletions).
        "activity",
        "viewStats",
        "usedIn",
        "readerMarks",
        "projects",
        "products",
        "sharedArrangement",
        "images",
        "copies",
        "stories",
        "tags",
        "blocks",
        // DG-584: the table tool (it needs the row services' five methods).
        "tableRows",
      ].map((key) => [
        key,
        key === "tableRows"
          ? {
              list() {},
              query() {},
              add() {},
              change() {},
              remove() {},
              hiddenColumns() {},
            }
          : key === "writes"
            ? {
                // DG-587: the workbook tool needs these seven.
                createWorkbook() {},
                addTables() {},
                workbookAroundTable() {},
                tableStandAlone() {},
                describeTables() {},
                saveTableTemplate() {},
                ownTableTemplates() {},
              }
            : key === "flow"
              ? {
                  placeholders() {},
                  fillPlaceholder() {},
                  outline() {},
                  blankDocument() {},
                }
              : key === "stories"
                ? { contract() {}, manifest() {}, createStory() {} }
                : {},
      ]),
    ),
  );
const call = async (
  tools,
  name,
  args = {},
  actor = { id: "private-actor" },
) => {
  const response = await createMcpProtocol({ tools }).request(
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
    response,
    value: response.result && JSON.parse(response.result.content[0].text),
  };
};

test("actual registry, schemas, guides, versions and limits remain in sync", async () => {
  const tools = full();
  const { response, value } = await call(tools, "authoring_capabilities");
  assert.equal(response.result.isError, undefined);
  assert.equal(value.canProceed, true);
  const responseSchema = JSON.parse(
    await readFile(
      new URL("../../schema/authoring-capabilities.v1.json", import.meta.url),
    ),
  );
  const validateResponse = compileInput(responseSchema).validate;
  assert.equal(
    validateResponse(value),
    true,
    JSON.stringify(validateResponse.errors),
  );
  assert.deepEqual(
    value.operations.map(({ name }) => name).sort(),
    tools.map(({ name }) => name).sort(),
  );
  for (const operation of value.operations) {
    const tool = tools.find(({ name }) => name === operation.name);
    assert.equal(typeof tool.run, "function");
    assert.equal(operation.maxBodyBytes, tool.maxBodyBytes);
    assert.equal(operation.cost, tool.cost);
    assert.equal(
      operation.inputSchemaHash,
      createHash("sha256")
        .update(JSON.stringify(tool.inputSchema))
        .digest("hex"),
    );
  }
  for (const entry of value.entries)
    assert.ok(
      entry.operations.every((name) =>
        tools.some((tool) => tool.name === name),
      ),
    );
  for (const { kind } of HOSTED_KINDS)
    assert.ok(
      value.entries.some(
        (entry) => entry.category === "kind" && entry.id === kind,
      ),
    );
  assert.ok(value.entries.some((entry) => entry.id === "doc"));
  // DG-334: tools_enable is listed as a write (it saves the key's groups).
  assert.equal(
    value.operations.find(({ name }) => name === "tools_enable")?.write,
    true,
  );
  // DG-313: image_create's picture limits, only with the tool.
  assert.deepEqual(value.limits.imageCreate, {
    dataBytes: 3 * 1024 * 1024,
    urlBytes: 12_000_000,
    urlTimeoutMs: 8000,
    urlRedirects: 3,
    contentTypes: ["image/png", "image/jpeg", "image/webp", "image/svg+xml"],
  });
  assert.equal(
    value.entries.some((entry) =>
      ["recipe", "profile", "playback"].includes(entry.category),
    ),
    false,
  );
  assert.ok(value.unavailable.includes("tool:illustration_build"));
  assert.ok(
    !value.entries.some(
      (entry) =>
        entry.category === "kind" &&
        ["image", "presentation", "story"].includes(entry.id),
    ),
  );
  assert.doesNotMatch(
    JSON.stringify(value),
    /private-actor|documentId|folderId/,
  );
  // DG-353: the tools' input schemas list the active pack's starters and kinds, so the expected
  // capabilities are the active pack's: `pack/<id>/checks/fixtures/` when the pack keeps them,
  // else the base's (the neutral pack's). After an intended change, rewrite the active pack's file
  // with ATLAS_WRITE_CAPABILITIES_SNAPSHOT=1 and review its diff.
  const packSnapshot = packFixturesPath("authoring-capabilities.v1.json");
  const snapshotUrl = existsSync(packSnapshot)
    ? pathToFileURL(packSnapshot)
    : new URL("./fixtures/authoring-capabilities.v1.json", import.meta.url);
  const guides = {};
  for (const name of [
    "kind-guide",
    "dialect-guide",
    "document-guide",
    "project-guide",
    "product-guide",
    "whiteboard-guide",
  ]) {
    const source = await readFile(
      new URL(`../../server/managed/mcp/${name}.mjs`, import.meta.url),
    );
    guides[name] = createHash("sha256").update(source).digest("hex");
  }
  const actual = {
    entries: value.entries,
    operations: value.operations,
    guides,
  };
  if (process.env.ATLAS_WRITE_CAPABILITIES_SNAPSHOT === "1")
    await writeFile(snapshotUrl, `${JSON.stringify(actual, null, 2)}\n`);
  assert.deepEqual(actual, JSON.parse(await readFile(snapshotUrl)));
});

test("disabled adapters remove capabilities and requirements fail closed", async () => {
  const tools = createManagedTools({});
  const requirements = [
    { category: "schema", id: "diagram", version: "2" },
    { category: "tool", id: "illustration_build", version: "1" },
    { category: "recipe", id: "made-up", version: "1" },
    { category: "tool", id: "guide", version: "999" },
  ];
  const { value } = await call(tools, "authoring_capabilities", {
    required: requirements,
  });
  assert.equal(value.canProceed, false);
  assert.deepEqual(
    value.checks.map(({ status }) => status),
    ["unavailable", "unavailable", "unknown", "mismatch"],
  );
  assert.ok(value.checks.every(({ advice }) => /mutat/.test(advice)));
  assert.equal(
    value.entries.some(({ category }) => category === "kind"),
    false,
  );
  assert.deepEqual(value.limits, { requestBytes: MCP_BODY_BYTES });
  const mismatch = await call(full(), "authoring_capabilities", {
    contractVersion: "2.0.0",
  });
  assert.equal(mismatch.value.canProceed, false);
  assert.equal(mismatch.value.contractStatus, "mismatch");
  const compatible = await call(full(), "authoring_capabilities", {
    required: [{ category: "schema", id: "diagram", version: "2" }],
  });
  assert.equal(compatible.value.canProceed, true);
});

test("discovery never calls resource services; authorization still refuses execution", async () => {
  let calls = 0;
  const tools = createManagedTools({
    reads: {
      getFolder() {
        calls++;
        throw new Error("secret-resource");
      },
    },
  });
  const folder = tools.find(({ name }) => name === "folder_get");
  folder.gate = () => {
    calls++;
    throw new Error("secret-permission");
  };
  const first = await call(tools, "authoring_capabilities");
  const second = await call(
    tools,
    "authoring_capabilities",
    {},
    { id: "other-actor" },
  );
  assert.deepEqual(first.value, second.value);
  assert.equal(calls, 0);
  const refused = await call(tools, "folder_get", {
    folderId: "00000000-0000-4000-8000-000000000001",
  });
  assert.equal(refused.response.result.isError, true);
  assert.equal(calls, 1);
  assert.doesNotMatch(
    JSON.stringify(refused),
    /secret-permission|secret-resource/,
  );
});

test("requirements are bounded, strict and mutation-free", async () => {
  const tools = full();
  for (const args of [
    {
      required: Array(65).fill({
        category: "schema",
        id: "diagram",
        version: "2",
      }),
    },
    { required: [{ category: "schema", id: "diagram" }] },
    { required: [{ category: "future", id: "x", version: "1" }] },
    { extra: true },
  ])
    assert.equal(
      (await call(tools, "authoring_capabilities", args)).response.result
        .isError,
      true,
    );
  const schema = tools.find(
    ({ name }) => name === "authoring_capabilities",
  ).inputSchema;
  assert.equal(compileInput(schema).validate({ required: [] }), true);
});

test("older-server fallback preserves exact schemas but grants no versioned support", () => {
  const tools = full().filter(({ name }) => name !== "authoring_capabilities");
  const fallback = legacyAuthoringCapabilities(tools);
  assert.equal(fallback.canProceed, false);
  assert.equal(fallback.contractVersion, null);
  assert.equal(checkAuthoringRequirements(fallback).canProceed, false);
  assert.deepEqual(fallback.entries, []);
  assert.deepEqual(
    fallback.operations.find(({ name }) => name === "spec_schema").inputSchema,
    tools.find(({ name }) => name === "spec_schema").inputSchema,
  );
  assert.equal(
    checkAuthoringRequirements(fallback, [
      { category: "schema", id: "diagram", version: "2" },
    ]).canProceed,
    false,
  );
  assert.deepEqual(legacyAuthoringCapabilities().operations, []);
});

test("extension metadata requires an actual registered handler and leaks no arbitrary data", () => {
  const tools = full();
  const builder = {
    ...tools.find(({ name }) => name === "guide"),
    name: "illustration_build",
    authoringCapabilities: [
      { category: "recipe", id: "test-recipe", version: "1.0.0" },
    ],
  };
  const extended = describeAuthoringCapabilities([...tools, builder]);
  assert.deepEqual(
    extended.entries.find(({ category }) => category === "recipe").operations,
    ["illustration_build"],
  );
  assert.ok(!extended.unavailable.includes("tool:illustration_build"));
  assert.throws(() =>
    describeAuthoringCapabilities([...tools, { ...builder, run: undefined }]),
  );
  assert.throws(() =>
    describeAuthoringCapabilities([
      ...tools,
      {
        ...builder,
        authoringCapabilities: [
          { ...builder.authoringCapabilities[0], documentId: "secret" },
        ],
      },
    ]),
  );
  assert.throws(() => describeAuthoringCapabilities([...tools, tools[0]]));
});

test("identical extension declarations merge handlers; conflicting versions fail", () => {
  const tools = full();
  const base = tools.find(({ name }) => name === "guide");
  const extension = { category: "recipe", id: "shared-recipe", version: "1" };
  const handlers = [
    "illustration_validate",
    "illustration_build",
    "illustration_preview",
  ].map((name) => ({ ...base, name, authoringCapabilities: [extension] }));
  const metadata = describeAuthoringCapabilities([...tools, ...handlers]);
  assert.deepEqual(
    metadata.entries.find(({ id }) => id === "shared-recipe").operations,
    ["illustration_build", "illustration_preview", "illustration_validate"],
  );
  handlers[0] = {
    ...handlers[0],
    authoringCapabilities: [{ ...extension, version: "2" }],
  };
  assert.throws(
    () => describeAuthoringCapabilities([...tools, ...handlers]),
    /Conflicting/,
  );
});

test("real builder factory is discovered only behind the enabled service gate", async () => {
  for (const options of [
    {},
    { sessions: {} },
    { sessions: { read() {} }, illustrationBuild: null },
  ]) {
    const tools = createManagedTools(options);
    assert.ok(!tools.some(({ name }) => name.startsWith("illustration_")));
    const { value } = await call(tools, "authoring_capabilities");
    assert.equal(value.canProceed, true);
    assert.ok(
      !value.entries.some(({ category }) =>
        ["recipe", "profile"].includes(category),
      ),
    );
  }
  let authorized = 0;
  const tools = createManagedTools({
    sessions: {
      read() {
        authorized++;
      },
    },
  });
  const { value } = await call(tools, "authoring_capabilities");
  assert.equal(value.canProceed, true);
  assert.equal(
    authorized,
    0,
    "discovery does not run the builder or authorize resources",
  );
  for (const entry of value.entries.filter(({ category }) =>
    ["recipe", "profile"].includes(category),
  ))
    assert.deepEqual(entry.operations, [
      "illustration_build",
      "illustration_preview",
      "illustration_validate",
    ]);
  const advertisedProfiles = value.entries
    .filter(({ category }) => category === "profile")
    .flatMap(({ id, versions }) =>
      versions.map((version) => `${id}/${version}`),
    )
    .sort();
  assert.deepEqual(
    advertisedProfiles,
    [...BUILD_SCHEMA.properties.themeProfile.enum].sort(),
  );
  for (const name of [
    "illustration_build",
    "illustration_preview",
    "illustration_validate",
  ]) {
    const acceptedProfiles = tools.find((tool) => tool.name === name)
      .inputSchema.properties.input.properties.themeProfile.enum;
    assert.deepEqual(advertisedProfiles, [...acceptedProfiles].sort(), name);
  }
  assert.equal(
    checkAuthoringRequirements(value, [
      { category: "profile", id: "atlas-brand", version: "1" },
    ]).canProceed,
    true,
  );
  assert.equal(
    checkAuthoringRequirements(value, [
      { category: "profile", id: "atlas-brand", version: "2" },
    ]).canProceed,
    false,
  );
  // DG-471 (tool contract 4.15.0): the line look is advertised and accepted by every build tool.
  assert.ok(advertisedProfiles.includes("atlas-line/1"));
  assert.equal(
    checkAuthoringRequirements(value, [
      { category: "profile", id: "atlas-line", version: "1" },
    ]).canProceed,
    true,
  );
  assert.ok(!value.unavailable.includes("tool:illustration_build"));
  assert.ok(!value.entries.some(({ category }) => category === "playback"));
});
