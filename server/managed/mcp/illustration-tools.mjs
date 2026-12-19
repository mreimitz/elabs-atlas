import {
  BUILD_SCHEMA,
  TOOLKIT_VERSION,
} from "../../../src/illustration/authoring/index.mjs";
import { FIGURE_BUILD_TITLE_MAX } from "../../../src/illustration/figure/build.mjs";
import {
  FIGURE_HEROES,
  FIGURE_STYLES,
  SHADER_STYLES,
} from "../../../src/illustration/figure/display.mjs";
import { FIGURE_MODEL } from "../../../src/illustration/figure/model.mjs";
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
  // DG-472 (tool contract 4.17.0): a figure model is a sibling argument, add-only. `input` keeps
  // its schema; exactly one of `input` and `figure` is given, and `title` only with `figure`
  // (the file's root title beside its `figure` body). The model is checked by the builder, so a
  // refused model is a `bad-figure` diagnostic with its path, not a schema error.
  const inputSchema = {
    type: "object",
    additionalProperties: false,
    properties: {
      input,
      figure: {
        type: "object",
        description: `A figure model (${FIGURE_MODEL}): the body an illustration file holds under figure (dialect v2 section 16). Data only; checked by the builder, which answers a refused model with bad-figure diagnostics.`,
      },
      title: {
        type: "string",
        maxLength: FIGURE_BUILD_TITLE_MAX,
        description:
          "With figure only: the file's title, which names the still (aria-label and title; its first 160 characters).",
      },
      // DG-476 (lead call 2026-12-19): the file's display, add-only. No enum: the builder checks
      // the value, so a wrong one is a bad-figure diagnostic at `style` or `hero`, as validate
      // reports a wrong model.
      style: {
        type: "string",
        description: `With figure only: the figure style (${FIGURE_STYLES.join(", ")}; default line). line and accent are drawn here; ${SHADER_STYLES.join(", ")} are drawn by the browser, so the answer is their line still with styleDrawn false and a note. Save the answer's display as the file's root display.`,
      },
      hero: {
        type: "string",
        description: `With figure only: the line style's hero drawing (${FIGURE_HEROES.join(", ")}; default ${FIGURE_HEROES[0]}).`,
      },
    },
    // Neither alone is required in every call (as file_import's data or url); oneOf says which.
    required: [],
    oneOf: [
      { type: "object", properties: { input: true }, required: ["input"] },
      { type: "object", properties: { figure: true }, required: ["figure"] },
    ],
    dependentRequired: {
      title: ["figure"],
      style: ["figure"],
      hero: ["figure"],
    },
  };
  const capabilities = [
    { category: "schema", id: "atlas-illustration-build", version: "1" },
    { category: "profile", id: "atlas-legacy", version: "1" },
    { category: "profile", id: "atlas-brand", version: "1" },
    { category: "profile", id: "atlas-line", version: "1" },
    { category: "schema", id: "atlas-figure", version: "1" },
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
  // DG-472: `input` (a recipe) or `figure` (a model), exactly one; `title` with `figure` only.
  // DG-476: `style` and `hero`, the file's display, with `figure` only.
  const args =
    "`input` or `figure` (exactly one), `title`, `style`, `hero` (only with figure)";
  const reference = {
    illustration_build: {
      arguments: args,
      whenNot: "only checking; use illustration_validate.",
      errors: ["invalid-request", "request-too-large", "forbidden"],
      result:
        "Inline SVG, sidecar, normalized input and diagnostics; no saved artifact. themeProfile atlas-line/1 (the line look) alone takes hero and dense. With figure: the still (svg, sidecar), frames keyed assembly-25, assembly-50, assembly-75 and click, omitted (frames not drawn, or left out from the last to keep the result within its size) and diagnostics (bad-figure with the model path); with style or hero: display (save as the file's root display), styleDrawn and, for dots, pencil or walls, a note (the answer is their line still); nothing stored",
      operation:
        "Bounded builder; session authorization before and after computation",
    },
    illustration_validate: {
      arguments: args,
      whenNot: "the drawing; use illustration_build.",
      errors: ["invalid-request", "request-too-large", "forbidden"],
      result:
        "Recipe or figure validity and diagnostics (a refused figure: bad-figure with the model path; an unknown style or hero: bad-figure at style or hero)",
      operation: "Same builder authorization",
    },
    illustration_preview: {
      arguments: args,
      whenNot: "saving; use diagram_create or diagram_write.",
      errors: ["invalid-request", "request-too-large", "forbidden"],
      result:
        "Inline SVG and sidecar (with figure: also the named frames, and with style or hero: display, styleDrawn and a note for a shader style); no retained preview or public URL",
      operation: "Same builder authorization",
    },
  };
  return [
    [
      "build",
      "Build illustration",
      "Return deterministic SVG, sidecar, normalizedInput and diagnostics from allowlisted recipes, or a figure model's still and named frames.",
    ],
    [
      "validate",
      "Validate illustration recipe",
      "Build and check the recipe or a figure model without returning the drawing; return valid and diagnostics.",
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
        ". Input is declarative data only: no code, network, files or stored references. Does not create a document or revision. Save successful SVG as kind illustration YAML through existing diagram_create or diagram_write, with their permission, etag and expectedRevisionId rules." +
        " Or give figure (an " +
        FIGURE_MODEL +
        " model) and optional title instead of input: the result is the derived still and the named frames assembly-25, assembly-50, assembly-75 and click, inline only. Save a figure as an illustration file whose figure key holds the model (never the still) through the same diagram tools." +
        " With figure, style and hero choose its display (" +
        FIGURE_STYLES.join(", ") +
        "): line and accent are drawn in it; a shader style answers its line still with styleDrawn false. Save the answer's display as the file's root display.",
      inputSchema,
      maxBodyBytes: envelope(ILLUSTRATION_BUILD_LIMITS.inputBytes),
      kind: "read",
      cancelOnDisconnect: true,
      cost: 4,
      authoringCapabilities: capabilities,
      run: ({ actor, args, signal }) =>
        Object.hasOwn(args, "figure")
          ? illustrationBuild[method]({
              actor,
              figure: args.figure,
              ...(Object.hasOwn(args, "title") ? { title: args.title } : {}),
              ...(Object.hasOwn(args, "style") ? { style: args.style } : {}),
              ...(Object.hasOwn(args, "hero") ? { hero: args.hero } : {}),
              signal,
            })
          : illustrationBuild[method]({ actor, input: args.input, signal }),
    }),
  );
}
