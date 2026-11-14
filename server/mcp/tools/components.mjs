/** Same component lifecycle operations as the local UI. */
import * as components from "../../components-fs.mjs";
const path = {
  type: "string",
  description: "Full component YAML path under components/.",
};
const revision = {
  type: "string",
  description: "Revision from component_status; protects newer edits.",
};
const catalogRef = {
  type: "string",
  description: "Full catalog/vendor/folders/item reference.",
};
const tool = (name, description, properties, required, handler) => ({
  name,
  description,
  inputSchema: {
    type: "object",
    properties,
    required,
    additionalProperties: false,
  },
  handler,
});
const mutate = (action) => async (input, ctx) => {
  const result = await components[action](input, await ctx.bridge.load());
  ctx.events?.send("component", { path: input.path });
  return result;
};
export const componentTools = [
  tool(
    "component_status",
    "Read authoring Draft/Published status and whether a stable release exists.",
    { path },
    ["path"],
    ({ path }) => components.status(path),
  ),
  tool(
    "component_create",
    "Create a draft from a catalog item, inheriting name and icon. Never overwrites.",
    { path, catalogRef },
    ["path", "catalogRef"],
    mutate("create"),
  ),
  tool(
    "component_matches",
    "Review catalog matches for existing components; suggestions do not alter files.",
    {},
    [],
    async (_, ctx) => components.matches(await ctx.bridge.load()),
  ),
  tool(
    "component_link",
    "Link an existing component to a catalog item; does not publish it.",
    { path, catalogRef, revision },
    ["path", "catalogRef", "revision"],
    mutate("link"),
  ),
  tool(
    "component_publish",
    "Publish saved component content as its stable release. Call only when the user requests publication. Does not replace catalog occurrences.",
    { path, revision },
    ["path", "revision"],
    mutate("publish"),
  ),
  tool(
    "component_replacements",
    "Find eligible catalog occurrences for a published component. Present choices before replacing anything.",
    { path },
    ["path"],
    async ({ path }, ctx) =>
      components.replacements(path, await ctx.bridge.load()),
  ),
  tool(
    "component_replace",
    "Replace only user-selected catalog occurrences with a full component reference. Preserves IDs, edges and explicit overrides. Report per-file failures.",
    {
      path,
      publishedAt: { type: "number" },
      files: {
        type: "array",
        maxItems: 500,
        items: {
          type: "object",
          properties: {
            path: { type: "string" },
            revision,
            keys: { type: "array", items: { type: "string" } },
          },
          required: ["path", "revision", "keys"],
          additionalProperties: false,
        },
      },
    },
    ["path", "publishedAt", "files"],
    mutate("replace"),
  ),
];
