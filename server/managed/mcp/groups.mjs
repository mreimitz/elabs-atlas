/**
 * Tool groups of the hosted MCP endpoint (DG-334; owner decisions
 * 2026-11-08, "new entries as facades, groups as the bridge", and
 * 2026-11-11, "tool groups are remembered per personal API key").
 *
 * Every tool belongs to exactly one group. `tools/list` offers the groups
 * stored on the request's API key (migration 086: keys that existed at
 * release list every group, newer keys start with `core`), or, when the
 * request sends an `Atlas-Tool-Groups` header, the default group plus the
 * groups it names (`all` for every group). `tools_enable` (in `core`)
 * stores a new selection on the key. The groups shape the listing only:
 * every tool still authorizes its action in its own service
 * (docs/managed-mcp.md, "Tool groups").
 */

import { StoreError } from "../store-errors.mjs";
import { withDefinitions } from "./schemas.mjs";

/** The groups, in listing order (contract `x-managed-mcp.groups.names`). */
export const TOOL_GROUPS = Object.freeze([
  "core",
  "documents",
  "diagrams",
  "catalog",
  "projects",
  "products",
  "comments",
  "admin",
  "stories",
  "whiteboards",
  "charts",
  "tables",
]);

/** The groups `tools/list` offers without the header. */
export const DEFAULT_TOOL_GROUPS = Object.freeze(["core"]);

/** The connection header that adds groups to `tools/list` (lower case). */
export const TOOL_GROUPS_HEADER = "atlas-tool-groups";

/** The header value that lists every group. */
export const ALL_TOOL_GROUPS = "all";

/** What each group holds, as `tools_enable` describes it. */
export const GROUP_PURPOSES = Object.freeze({
  core: "Start here: find, read, create and write diagrams and Markdown documents, the dialect guide, validation and proposing a change.",
  documents:
    "Folders, sharing and access, history and restore, the history timeline, compare and summary edits (history), deleted items, proposals and reviews, publications, tags, images, a document's Media folders and pictures, staged image uploads and image promotion (media), people lookup for mentions and sharing (people), the Design area, design drafts, impact reports and theme artwork (design), proposal snapshots, merge previews, reconcile and one publication (proposal), folder access previews and document owners (access), activity, view counts, Used in and your visits (activity), folders in the Trash (trash), copies, file imports and Shared with me.",
  diagrams:
    "Move, rename and trash; rendering, layout reports, compiled specs and schemas; composing from components; illustrations.",
  catalog:
    "Catalog parts and reusable components: read, search, update, publish and replace.",
  projects:
    "Project files: list, read, create, edit, stages, applications, follows and releases; a project's uses, its applications, contributors and owner (project).",
  products:
    "Product files: list, read, create, uses and every product edit; a product from a catalog entry (product).",
  comments:
    "Comment threads on documents: list, read, create, reply, resolve, reopen and reattach; accept or reject suggestions, mark read and mute (thread); a document's draft lock and takeover (lock); your own inbox: list, unread count, mark read, and your notification choices (inbox); edit or delete an entry, comment pictures and the threads that concern you (comment).",
  admin:
    "Administration (administrators only): users, administrators, orphaned folders, the publications featured on Home, and reading and changing themes and story templates; the story template schema, which any key may read.",
  stories:
    "Stories: the story contract, read, create, building one from a document, write, validate, render, a story's readiness and importing a PowerPoint template (story).",
  whiteboards:
    "Whiteboards: the board format, read (an overview, then objects in pages), link, create, validate, write and restore (whiteboard).",
  charts:
    "Charts: the chart format, read, create, validate, write and list (chart).",
  tables:
    "Tables: what a table holds (its columns, units and weaknesses), read its rows in pages and add, change or delete rows (table); workbooks, several tables made together from a template, copied cells or a CSV file, and table templates (workbook); import an Excel or CSV file as tables (spreadsheet).",
});

/**
 * The group of every tool, by name. A tool definition may carry its own
 * `group` instead (a new facade does); createMcpProtocol refuses a tool with
 * neither, so every new tool must be placed.
 */
const MEMBERS = {
  core: [
    "tools_enable",
    "session_get",
    "workspace_tree",
    "document_list",
    "diagram_read",
    "diagram_create",
    "diagram_write",
    "document_read",
    "document_create",
    "document_write",
    "find",
    "guide",
    "spec_validate",
    "proposal_submit",
  ],
  documents: [
    "personal_get",
    "public_get",
    "catalog_area_get",
    "shared_list",
    "folder_list",
    "folder_get",
    "folder_create",
    "folder_access_get",
    "folder_access_set",
    "folder_rename",
    "folder_delete",
    "asset_access_get",
    "asset_access_set",
    "asset_parts_unreadable",
    "history_list",
    "history_compare",
    "history_snapshot",
    "history_restore",
    "history",
    "media",
    "people",
    "design",
    "proposal",
    "access",
    "activity",
    "trash",
    "deleted_list",
    "deleted_get",
    "deleted_restore",
    "document_copy",
    "file_import",
    "file_import_status",
    "proposal_list",
    "proposal_get",
    "proposal_review",
    "proposal_decide",
    "proposal_approve",
    "publications_list",
    "library_list",
    "folder_publish_preview",
    "folder_publish",
    "folder_publication_list",
    "folder_publication_get",
    "folder_publication_item",
    "folder_publication_decide",
    "folder_publication_approve",
    "folder_publication_continue",
    "published_read",
    "publication_read",
    "asset_stats",
    "document_changed_since_visit",
    "tags_get",
    "tags_set",
    "tags_suggest",
    "shared_folders",
    "shared_folder_create",
    "shared_folder_update",
    "shared_folder_delete",
    "shared_item_move",
    "shared_documents",
    "image_create",
    "document_block_list",
    "document_block_get",
    "document_block_put",
    "document_block_delete",
    "document_read_flattened",
    "document_validate",
    "template_fields",
  ],
  diagrams: [
    "diagram_move",
    "diagram_rename",
    "diagram_trash",
    "authoring_capabilities",
    "layout_report",
    "diagram_render",
    "spec_compile",
    "spec_schema",
    "diagram_kinds",
    "compose_set",
    "compose_add_nodes",
    "compose_add_flows",
    "illustration_build",
    "illustration_validate",
    "illustration_preview",
  ],
  catalog: [
    "catalog_read",
    "catalog_get",
    "catalog_missing",
    "catalog_update",
    "component_status",
    "component_create",
    "component_matches",
    "component_list",
    "component_link",
    "component_publish",
    "component_replacements",
    "component_replace",
  ],
  projects: [
    "project_list",
    "project_get",
    "project_create",
    "project_set",
    "project_stage_set",
    "project_apply",
    "project_application_decide",
    "project_follow",
    "project_release_add",
    // DG-335 E3: the project facade (uses and people).
    "project",
  ],
  products: [
    "product_list",
    "product_get",
    "product_create",
    "product_uses",
    "product_set_default",
    "product_people_set",
    "product_children_set",
    "product_gallery_set",
    "product_attributes_set",
    "product_catalog_set",
    // DG-335 E3: the product facade (from a catalog entry).
    "product",
  ],
  comments: [
    "comment_list",
    "comment_read",
    "comment_create",
    "comment_reply",
    "comment_resolve",
    "comment_reopen",
    "comment_reattach",
    "lock",
    "thread",
    "inbox",
    "comment",
  ],
  admin: [
    "admin_users_list",
    "admin_user_get",
    "admin_user_suspend",
    "admin_user_unsuspend",
    "admin_user_sign_out",
    "admin_set_administrator",
    "admin_orphaned_folders",
    "admin_audit_list",
    "admin_recover_owner",
    "admin_home_featured",
    "theme_read",
    "theme_write",
    "story_template_read",
    "story_template_write",
    "story_template_schema",
  ],
  // DG-227: one facade since contract 4.0.0 (the six story_* tools are gone).
  stories: ["story"],
  // DG-533: the opt-in whiteboard facade.
  whiteboards: ["whiteboard"],
  // DG-554: the opt-in chart facade.
  charts: ["chart"],
  // DG-584: the opt-in table facade.
  // DG-587: and the workbook facade beside it.
  // DG-592: and the import of an Excel or CSV file.
  tables: ["table", "workbook", "spreadsheet"],
};

const GROUP_OF = new Map(
  Object.entries(MEMBERS).flatMap(([group, names]) =>
    names.map((name) => [name, group]),
  ),
);

/** The group of the tool named `name` (undefined: not placed). */
export const groupOf = (name) => GROUP_OF.get(name);

/**
 * The groups a connection lists, from its `Atlas-Tool-Groups` header value
 * (`undefined` when absent, `null` when repeated): a Set always holding the
 * default groups, or null for a value naming an unknown group (or a
 * repeated header). Names are comma separated, case-insensitive, spaces
 * ignored; `all` names every group; an empty value is the default.
 */
export function selectedGroups(value) {
  const selected = new Set(DEFAULT_TOOL_GROUPS);
  if (value === undefined) return selected;
  if (typeof value !== "string" || value.length > 256) return null;
  for (const part of value.split(",")) {
    const name = part.trim().toLowerCase();
    if (name === "") continue;
    if (name === ALL_TOOL_GROUPS) return new Set(TOOL_GROUPS);
    if (!TOOL_GROUPS.includes(name)) return null;
    selected.add(name);
  }
  return selected;
}

/**
 * A tool as `tools/list` serves it: name, title, description, the input
 * schema with its repeated fragments as local definitions (withDefinitions),
 * annotations and, when it has one (every facade), the output schema.
 */
export const listedDefinition = ({
  name,
  title,
  description,
  inputSchema,
  outputSchema,
  annotations,
}) => ({
  name,
  title,
  description,
  inputSchema: withDefinitions(inputSchema),
  ...(outputSchema ? { outputSchema: withDefinitions(outputSchema) } : {}),
  annotations,
});

/**
 * The groups a key's stored selection lists (migration 086): the default
 * groups plus every known group it names; an unknown name is ignored.
 */
export const storedSelection = (groups) =>
  new Set([
    ...DEFAULT_TOOL_GROUPS,
    ...(Array.isArray(groups) ? groups : []).filter((group) =>
      TOOL_GROUPS.includes(group),
    ),
  ]);

/**
 * The `tools_enable` meta tool over the final tool list `tools` (itself
 * included). Owner decision 2026-11-11: the groups are remembered on the
 * personal API key the request acts as (`toolGroups`, api-keys.mjs). Without
 * `groups` it describes every group and the key's current selection; with
 * `groups` it stores them (core always included) and names the tools they
 * list, which the client sees on its next tools/list or reconnect. A
 * listing preference only: it grants nothing.
 */
export function toolsEnableTool({ tool, tools, toolGroups }) {
  const namesOf = (group) =>
    tools
      .filter((entry) => (entry.group ?? groupOf(entry.name)) === group)
      .map((entry) => entry.name);
  const NEXT =
    "Enable every group you need in one call. This endpoint cannot announce a changed list: the new groups show after the person reconnects the Atlas connection (Claude Code: /mcp, then reconnect; Claude Desktop: restart), or when the connection sends the Atlas-Tool-Groups header, which still decides instead.";
  return tool({
    name: "tools_enable",
    whenNot: "reading or changing documents.",
    errors: ["invalid-request", "validation-failed", "session-read-only"],
    result:
      "Without `groups`: `{default, current, header, groups: [{group, purpose, tools}]}`; with `groups`: saves them on the API key and answers `{saved, groups, tools, message}`; see [Tool groups](#tool-groups)",
    operation:
      "Authentication only; saves the key's tool groups, which shape `tools/list` and grant no permission",
    example: { groups: ["diagrams"] },
    title: "Enable tool groups",
    kind: "write",
    // DG-343 (D4c): no retry key. It stores the key's group choice, not
    // workspace content, and the choice replaces the stored one: a repeat
    // stores the same groups again (idempotent), so a key adds nothing.
    idempotent: true,
    retry: false,
    description: `Choose which tool groups this API key lists. Without groups: each group with its purpose and tools, and the groups the key lists now. With groups: stores them on the key (core always stays) and names their tools. ${NEXT} Groups: ${TOOL_GROUPS.join(", ")}; "all" for every group.`,
    properties: {
      groups: {
        type: "array",
        minItems: 1,
        maxItems: TOOL_GROUPS.length + 1,
        uniqueItems: true,
        items: { enum: [...TOOL_GROUPS, ALL_TOOL_GROUPS] },
        description: "Groups the key lists from now on.",
      },
    },
    run: async ({ actor, args }) => {
      if (!toolGroups) throw new StoreError("unavailable");
      if (args.groups === undefined)
        return {
          default: [...DEFAULT_TOOL_GROUPS],
          current: await toolGroups.read({ actor }),
          header: "Atlas-Tool-Groups",
          groups: TOOL_GROUPS.map((group) => ({
            group,
            purpose: GROUP_PURPOSES[group],
            tools: namesOf(group),
          })),
        };
      const stored = await toolGroups.write({ actor, groups: args.groups });
      return {
        saved: true,
        groups: stored,
        tools: stored.flatMap(namesOf),
        message: NEXT,
      };
    },
  });
}
