/**
 * The tool groups a person can tick when creating an API key (DG-383). The server's names and
 * order are `TOOL_GROUPS` in server/managed/mcp/groups.mjs; src never imports server/, so
 * scripts/tests/settings-tool-groups.test.mjs fails when a server group is missing here.
 *
 * `core` is always on, so it is not offered. React-free.
 */

export interface PickableToolGroup {
  /** The name the `Atlas-Tool-Groups` header carries. */
  name: string;
  /** What the person sees. */
  label: string;
  /** One plain sentence on what the assistant can then do. */
  purpose: string;
}

export const PICKABLE_TOOL_GROUPS: readonly PickableToolGroup[] = [
  {
    name: "documents",
    label: "Documents",
    purpose: "Folders, sharing, history, publications, images and the Trash.",
  },
  {
    name: "diagrams",
    label: "Diagrams",
    purpose: "Move, rename and render diagrams, and build from components.",
  },
  {
    name: "catalog",
    label: "Catalog",
    purpose: "Read, search, update and publish catalog parts and components.",
  },
  {
    name: "projects",
    label: "Projects",
    purpose: "Project files, their stages, applications and releases.",
  },
  {
    name: "products",
    label: "Products",
    purpose: "Product files and the changes you make to them.",
  },
  {
    name: "comments",
    label: "Comments",
    purpose: "Comment threads, your inbox and notification choices.",
  },
  {
    name: "admin",
    label: "Administration",
    purpose: "Users, themes and story templates. Only for administrators.",
  },
  {
    name: "stories",
    label: "Stories",
    purpose:
      "Read, write, check and render stories, and import a PowerPoint template.",
  },
  {
    name: "whiteboards",
    label: "Whiteboards",
    purpose: "Read, create, check and write whiteboards.",
  },
  {
    name: "charts",
    label: "Charts",
    purpose: "Read, create, check, write and list charts.",
  },
  {
    name: "tables",
    label: "Tables",
    purpose: "Read the rows of tables and add, change or delete them.",
  },
];
