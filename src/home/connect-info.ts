/**
 * DG-23 — the MCP server name the hosted connect snippets register, and the prompts the server
 * serves (`mcp/prompts/*.md`; tests compare them). DG-113 removed the local endpoint and its
 * "Connect an LLM" help, which these strings used to feed. React-free.
 */

import { packText } from "../themes/base-theme-data.mjs";

/**
 * The icon packs the fill-catalog prompt offers: the core's, with the organization pack's
 * vendor icon packs after `k8s` (as `promptPackText` in server/authoring-guidance.mjs).
 */
const ICON_PACKS = (() => {
  const core = [
    "aws",
    "azure",
    "gcp",
    "k8s",
    "snowflake",
    "databricks",
    "clickhouse",
    "salesforce",
    "sap",
    "microsoft",
    "oracle",
  ];
  const at = core.indexOf("k8s") + 1;
  return [...core.slice(0, at), ...packText.iconPacks, ...core.slice(at)];
})();
const ICON_PACK_LIST = `${ICON_PACKS.slice(0, -1).join(", ")} or ${ICON_PACKS.at(-1)}`;

/** The server name every snippet registers. */
export const ATLAS_MCP_NAME = "atlas";

export interface AtlasPromptArgument {
  name: string;
  description: string;
  required: boolean;
}

export interface AtlasPrompt {
  /** The MCP prompt name (`prompts/get`). */
  name: string;
  /** One line: what it does (`mcp/prompts/<name>.md` frontmatter). */
  description: string;
  arguments: readonly AtlasPromptArgument[];
}

/**
 * The prompts DG-35's server actually lists (`mcp/prompts/*.md`, read from their frontmatter).
 * `write-story` is DG-31's and is not served yet — it is not listed here until it exists.
 */
export const ATLAS_PROMPTS: readonly AtlasPrompt[] = [
  {
    name: "author-diagram",
    description:
      "Draw a diagram in Atlas from a prose description — choose the kind, validate, write, look in the open tab, fix.",
    arguments: [
      {
        name: "description",
        description:
          "What to draw, in plain words (systems and flows, a call sequence, steps and decisions, an overview, a breakdown).",
        required: true,
      },
      {
        name: "kind",
        description:
          "architecture, sequence, marketecture, process, tree, erd or illustration. Optional; if empty, the session suggests one.",
        required: false,
      },
      {
        name: "path",
        description:
          'Workspace path for the new file, e.g. "acme/landscape.yaml". Optional.',
        required: false,
      },
    ],
  },
  {
    name: "fill-catalog",
    description:
      "Write names, descriptions and docs links for one vendor's catalog entries.",
    arguments: [
      {
        name: "vendor",
        description:
          // As mcp/prompts/fill-catalog.md's `{{pack:iconPackList}}` renders it.
          `An icon pack: ${ICON_PACK_LIST}.`,
        required: true,
      },
    ],
  },
];
