// DG-365: a primitive's starter comes from the design (RS-32 operations contract: "inserting a
// primitive needs a starter body per primitive from the design (a `starter` text in the design's
// primitive entry, served by story verb contract)"). The story template schema takes an optional
// `starter` on a primitive; the shipped design gives every primitive one that compiles; the
// contract and story verb contract carry it; the slide editor inserts it; a design without one still
// gets the starter src/spec/story-primitive-starter.ts derives from the definition.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import {
  contractFromManifest,
  parseTemplate,
  validateTemplate,
} from "../../server/managed/story-template.mjs";
import { storyTools } from "../../server/managed/mcp/story-tools.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFile(join(root, path), "utf8");
const server = await ssrTestServer(root);
after(() => server.close());
// Loaded inside the tests that use them, so a test of code that exists without them still runs
// (and fails for its own reason) when they are missing.
const slideActions = () =>
  server.ssrLoadModule(`${root}src/story-editor/slide-actions.ts`);
const primitiveStarters = () =>
  server.ssrLoadModule(`${root}src/spec/story-primitive-starter.ts`);
const base = await read("tests/fixtures/stories-rework/base.md");
const shippedText = await read(
  "pack/neutral/workspace/templates/corporate.story-template.yaml",
);
const shipped = parseTemplate(shippedText);
const fixtureManifest = parse(
  await read("tests/fixtures/design/corporate.story-template.yaml"),
);

test("the shipped design validates with its starters", () => {
  assert.deepEqual(shipped.diagnostics, []);
  assert.ok(shipped.manifest);
});

test("the template schema takes a primitive's starter as text, and nothing else", () => {
  const withStarter = (starter) => {
    const manifest = structuredClone(shipped.manifest);
    manifest.primitives.card.starter = starter;
    return validateTemplate(manifest).filter((d) => d.severity === "error");
  };
  assert.deepEqual(withStarter(':::card{title="Why"}\nBecause\n:::'), []);
  for (const bad of [5, "", "x".repeat(4001), ["a"]]) {
    const errors = withStarter(bad);
    assert.ok(
      errors.some((d) => d.path === "/primitives/card/starter"),
      `${JSON.stringify(bad).slice(0, 20)}: ${JSON.stringify(errors)}`,
    );
  }
});

test("every primitive of the shipped design has a neutral starter that compiles where it may sit", async () => {
  const actions = await slideActions();
  const { manifest } = shipped;
  const contract = contractFromManifest(manifest);
  const primitives = manifest.primitives;
  for (const [id, primitive] of Object.entries(primitives)) {
    const starter = primitive.starter;
    assert.equal(typeof starter, "string", `${id} has no starter`);
    assert.doesNotMatch(starter, /#[0-9A-Fa-f]{3,8}\b/, `${id}: a colour`);
    // A child-only primitive sits in the first parent a region may hold, as many times as that
    // parent needs children.
    let body = starter;
    if (!primitive.parents.includes("@region")) {
      const parent = primitive.parents.find((p) =>
        primitives[p]?.parents.includes("@region"),
      );
      assert.ok(parent, `${id} has no parent a region holds`);
      const count = Math.max(primitives[parent].children?.min ?? 1, 1);
      body = [`:::${parent}`, ...Array(count).fill(starter), ":::"].join("\n");
    }
    const insert = actions.applyEditorOperations(base, [
      {
        op: "insertSlide",
        after: "s-value",
        layout: "title-content",
        id: "s-p",
        title: "P",
      },
      { op: "appendSlot", slideId: "s-p", region: null, body },
    ]);
    assert.equal(insert.ok, true, insert.message);
    const problems = compilePresentation(insert.text, contract, null, {
      purpose: "save",
    }).diagnostics.filter((d) => d.slide === "s-p" && d.severity !== "info");
    assert.deepEqual(problems, [], `${id}:\n${body}`);
  }
});

test("the slide editor inserts the design's own starter", async () => {
  const actions = await slideActions();
  const { manifest } = shipped;
  for (const id of actions.insertablePrimitives(manifest)) {
    assert.equal(
      actions.primitiveStarter(manifest, id),
      manifest.primitives[id].starter,
      id,
    );
    assert.deepEqual(
      actions.insertOperations(base, manifest, {
        kind: "primitive",
        slideId: "s-security",
        region: null,
        primitive: id,
      }),
      [
        {
          op: "appendSlot",
          slideId: "s-security",
          region: null,
          body: manifest.primitives[id].starter,
        },
      ],
      id,
    );
  }
});

test("a design without starters gets the one derived from each primitive's definition", async () => {
  const actions = await slideActions();
  const starters = await primitiveStarters();
  assert.equal(fixtureManifest.primitives.card.starter, undefined);
  assert.equal(
    starters.primitiveStarter(fixtureManifest.primitives, "card"),
    starters.derivedStarter(fixtureManifest.primitives, "card"),
  );
  assert.equal(
    actions.primitiveStarter(fixtureManifest, "card-row"),
    [
      ":::card-row",
      ':::card{title="Title"}',
      starters.STARTER_WORDS.body,
      ":::",
      ':::card{title="Title"}',
      starters.STARTER_WORDS.body,
      ":::",
      ":::",
    ].join("\n"),
  );
  assert.equal(
    starters.primitiveStarter(fixtureManifest.primitives, "nope"),
    null,
  );
  // A blank starter is no starter.
  assert.equal(
    starters.primitiveStarter(
      { card: { form: "leaf", starter: "  " } },
      "card",
    ),
    "::card",
  );
});

test("the contract carries each primitive's starter, and story verb contract answers it", async () => {
  const contract = contractFromManifest(shipped.manifest);
  for (const primitive of contract.primitives)
    assert.equal(
      primitive.starter,
      shipped.manifest.primitives[primitive.id].starter,
      primitive.id,
    );
  const tools = storyTools({
    tool: (definition) => definition,
    reads: {},
    writes: {},
    personalRootId: null,
    stories: {
      contract: async ({ template }) => ({
        template,
        version: "1.0.0",
        publicationId: null,
        documentId: null,
        contract,
        theme: null,
      }),
      manifest: async () => null,
      createStory: async () => null,
    },
  });
  const storyContract = tools.find((t) => t.name === "story");
  const answer = await storyContract.run({
    actor: {},
    args: { verb: "contract", template: "corporate", sections: ["primitives"] },
    requestId: "r",
    state: {},
  });
  const card = answer.contract.primitives.find((p) => p.id === "card");
  assert.equal(typeof card.starter, "string");
  assert.equal(card.starter, shipped.manifest.primitives.card.starter);
});
