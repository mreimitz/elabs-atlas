import {
  BUILD_SCHEMA,
  TOOLKIT_VERSION,
} from "../../../src/illustration/authoring/index.mjs";
import { ILLUSTRATION_BUILD_LIMITS } from "../illustration-build-services.mjs";

/** Hosted authoring is computation only. Saving stays in diagram_create/write. */
export function illustrationTools({ tool, envelope, illustrationBuild }) {
  const { $schema: _schema, $id: _id, definitions, ...recipe } = BUILD_SCHEMA;
  // Tool schemas are self-contained and ref-free. Expand only the permitted
  // assembly depth; the pure validator still enforces total cost and counts.
  const partAt = (depth) => ({
    oneOf: definitions.part.oneOf
      .filter(
        (branch) =>
          depth < ILLUSTRATION_BUILD_LIMITS.assemblyDepth ||
          !branch.properties.children,
      )
      .map((branch) => {
        const copy = structuredClone(branch);
        if (copy.properties.children)
          copy.properties.children.items = partAt(depth + 1);
        return copy;
      }),
  });
  const input = structuredClone(recipe);
  input.description =
    "A closed, versioned illustration recipe. Data only; no references, code, files or URLs are resolved.";
  input.properties.parts.items = partAt(1);
  const inputSchema = {
    type: "object",
    additionalProperties: false,
    properties: { input },
    required: ["input"],
  };
  const capabilities = [
    { category: "schema", id: "atlas-illustration-build", version: "1" },
    { category: "profile", id: "atlas-legacy", version: "1" },
    { category: "profile", id: "atlas-brand", version: "1" },
    { category: "profile", id: "atlas-line", version: "1" },
    ...definitions.part.oneOf.flatMap(({ properties }) => {
      if (!properties.recipe) return [];
      const ids = properties.recipe.enum ?? [properties.recipe.const];
      const versions = (
        properties.version.enum ?? [properties.version.const]
      ).map(String);
      return ids.map((id) => ({ category: "recipe", id, versions }));
    }),
  ];
  // DG-333: each tool's reference (tool-reference.mjs); one example input
  // serves all three.
  const example = {
    input: {
      schemaVersion: "atlas-illustration-build/1",
      toolkitVersion: "1.0.0",
      themeProfile: "atlas-legacy/1",
      title: "Test",
      source: "Test fixture",
      parts: [{ id: "cpu", recipe: "processor", version: 1, at: [0, 0, 0] }],
    },
  };
  const reference = {
    illustration_build: {
      whenNot: "only checking; use illustration_validate.",
      errors: ["invalid-request", "request-too-large", "forbidden"],
      result:
        "Inline SVG, sidecar, normalized input and diagnostics; no saved artifact. themeProfile atlas-line/1 (the line look) alone takes hero and dense",
      operation:
        "Bounded builder; session authorization before and after computation",
    },
    illustration_validate: {
      whenNot: "the drawing; use illustration_build.",
      errors: ["invalid-request", "request-too-large", "forbidden"],
      result: "Recipe validity and diagnostics",
      operation: "Same builder authorization",
    },
    illustration_preview: {
      whenNot: "saving; use diagram_create or diagram_write.",
      errors: ["invalid-request", "request-too-large", "forbidden"],
      result: "Inline SVG and sidecar; no retained preview or public URL",
      operation: "Same builder authorization",
    },
  };
  return [
    [
      "build",
      "Build illustration",
      "Return deterministic SVG, sidecar, normalizedInput and diagnostics from allowlisted recipes.",
    ],
    [
      "validate",
      "Validate illustration recipe",
      "Build and check the recipe without returning the drawing; return valid and diagnostics.",
    ],
    [
      "preview",
      "Preview illustration",
      "Return the authorized SVG and sidecar inline with preview.delivery inline and retained false. No public URL, token or retained preview exists.",
    ],
  ].map(([method, title, description]) =>
    tool({
      name: "illustration_" + method,
      ...reference["illustration_" + method],
      example,
      title,
      description:
        description +
        " Toolkit " +
        TOOLKIT_VERSION +
        ". Input is declarative data only: no code, network, files or stored references. Does not create a document or revision. Save successful SVG as kind illustration YAML through existing diagram_create or diagram_write, with their permission, etag and expectedRevisionId rules.",
      inputSchema,
      maxBodyBytes: envelope(ILLUSTRATION_BUILD_LIMITS.inputBytes),
      kind: "read",
      cancelOnDisconnect: true,
      cost: 4,
      authoringCapabilities: capabilities,
      run: ({ actor, args, signal }) =>
        illustrationBuild[method]({ actor, input: args.input, signal }),
    }),
  );
}
