import test from "node:test";
import assert from "node:assert/strict";
import { illustrationTools } from "../../server/managed/mcp/illustration-tools.mjs";
import {
  describeAuthoringCapabilities,
  checkAuthoringRequirements,
} from "../../server/managed/mcp/authoring-capabilities.mjs";
import { BUILD_SCHEMA } from "../../src/illustration/authoring/contract.mjs";
const tools = () =>
  illustrationTools({
    tool: (x) => x,
    envelope: (x) => x,
    illustrationBuild: {},
  });
test("registered storage capabilities derive every exact supported recipe version from schema", () => {
  const caps = describeAuthoringCapabilities(tools());
  for (const branch of BUILD_SCHEMA.definitions.part.oneOf) {
    if (!branch.properties.recipe) continue;
    const { recipe, version } = branch.properties;
    for (const id of recipe.enum ?? [recipe.const]) {
      const versions = (version.enum ?? [version.const]).map(String);
      assert.deepEqual(
        caps.entries.find((e) => e.category === "recipe" && e.id === id)
          .versions,
        versions,
      );
    }
  }
  for (const version of ["1", "2"])
    assert.equal(
      checkAuthoringRequirements(caps, [
        { category: "recipe", id: "storage", version },
      ]).canProceed,
      true,
    );
  assert.equal(
    checkAuthoringRequirements(caps, [
      { category: "recipe", id: "storage", version: "3" },
    ]).canProceed,
    false,
  );
});
test("multi-version metadata is closed, nonempty, unique and mutually exclusive with singular version", () => {
  const base = tools()[0];
  for (const fields of [
    { versions: [] },
    { versions: ["1", "1"] },
    { versions: [2] },
    { versions: [""] },
    { versions: ["1"], version: "1" },
    { versions: "1" },
  ]) {
    assert.throws(
      () =>
        describeAuthoringCapabilities([
          {
            ...base,
            authoringCapabilities: [
              { category: "recipe", id: "storage", ...fields },
            ],
          },
        ]),
      /Invalid/,
    );
  }
});
