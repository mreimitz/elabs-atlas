/**
 * DG-35 — compose tools: surgical edits through the inspector's write-back
 * (`spec/dialect/write-back.ts`): every line the edit does not touch stays byte-identical,
 * comments included. Each tool reads the file, edits the text, validates, and writes with
 * the mtime it read (a change in between answers "changed on disk").
 */
import { viewUrl } from "../view-url.mjs";
import * as workspace from "../../workspace-fs.mjs";
import { PATH, readDiagram } from "./workspace.mjs";
import {
  COMPOSE_EDITS,
  FLOW_FIELDS,
  NODE_FIELDS,
  VALUE_DESCRIPTION,
} from "../../compose-edits.mjs";

/**
 * Read → edit → validate → write with the read mtime. `edit` returns the new text or null.
 * `hintIds` (DG-26, 1b.10): the ids to check for a "write ref: catalog/<name>" hint after the
 * write; omitted or empty adds no `hints` key.
 *
 * DG-99: these tools address architecture zones, nodes and flows. Any other kind is refused
 * before the edit (its own vocabulary rejects or reshapes those keys), unless `anyKind`: a
 * top-level `compose_set` (title, description, layout, …) holds for every kind.
 */
async function editFile(path, ctx, edit, hintIds, { anyKind = false } = {}) {
  const file = await readDiagram(path);
  const surface = await ctx.bridge.load();
  const checked = await ctx.bridge.check(file.text); // DG-26 (1b): resolves catalog refs
  if (!checked.ast) {
    // DG-26 — a file in a newer dialect than this Atlas reads is left alone, never rewritten.
    const newer = checked.issues.find((i) => i.code === "unsupported-version");
    throw new Error(
      newer
        ? `${path} is written in a newer dialect than this Atlas reads (${newer.message}) Leave the file alone: do not change its version or rewrite it.`
        : `${path} does not parse as a diagram; fix it with diagram_write.`,
    );
  }
  const { ast } = checked;
  const kind = surface.diagramKind(ast);
  if (kind !== "architecture" && !anyKind) {
    throw new Error(
      `${path} is a ${kind} diagram; compose_* edits architecture zones, nodes and flows only ` +
        '(compose_set with target "" sets top-level keys of any kind). Nothing was written. ' +
        "Read it with diagram_read and change it with diagram_write.",
    );
  }
  const next = edit(file.text, ast, surface);
  if (next === null) {
    throw new Error(
      "This edit cannot be made exactly in the file's text; use diagram_write.",
    );
  }
  const warnings = await ctx.bridge.assertValid(next);
  const written = await workspace.write(path, next, { base: file.mtime });
  const hints =
    hintIds && hintIds.length > 0
      ? await ctx.bridge.refHints(next, hintIds)
      : [];
  return {
    ...written,
    warnings,
    view: viewUrl(ctx, written.path),
    ...(hints.length > 0 && { hints }),
  };
}

export const composeTools = [
  {
    name: "compose_set",
    description:
      "Set or remove keys on one entry, keeping every other line of the file as it is. " +
      'target: a zone or node id, "flow:<from>-><to>" for a flow, or "" for the top level ' +
      "(title, direction, …). patch: { key: value }, null removes the key. Example: " +
      '{ target: "flow:erp->gateway", patch: { step: 1, label: "CDC" } }. ' +
      'Zone, node and flow targets are for architecture diagrams; target "" works on every ' +
      "kind. Returns { path, mtime, size, warnings, hints? }: hints names a node whose icon " +
      "names a catalog item; write ref: catalog/<name> if the node is that item.",
    inputSchema: {
      type: "object",
      properties: {
        path: PATH,
        target: { type: "string" },
        patch: { type: "object", description: VALUE_DESCRIPTION },
      },
      required: ["path", "target", "patch"],
      additionalProperties: false,
    },
    handler: ({ path, target, patch }, ctx) => {
      const { edit, hintIds, anyKind } = COMPOSE_EDITS.compose_set({
        target,
        patch,
      });
      return editFile(path, ctx, edit, hintIds, { anyKind });
    },
  },
  {
    name: "compose_add_nodes",
    description:
      "Add nodes at the end of a zone's children (into: the zone id) or of the top-level " +
      "nodes list (into omitted). Architecture diagrams only; change another kind with " +
      "diagram_write. Returns { path, mtime, size, warnings, hints? }: hints " +
      "names a node whose icon names a catalog item; write ref: catalog/<name> if the node " +
      "is that item.",
    inputSchema: {
      type: "object",
      properties: {
        path: PATH,
        into: {
          type: "string",
          description: "The zone id; omit for the top level.",
        },
        nodes: {
          type: "array",
          items: {
            type: "object",
            properties: NODE_FIELDS,
            required: ["id"],
            additionalProperties: false,
          },
        },
      },
      required: ["path", "nodes"],
      additionalProperties: false,
    },
    handler: ({ path, into, nodes }, ctx) => {
      const { edit, hintIds } = COMPOSE_EDITS.compose_add_nodes({
        into,
        nodes,
      });
      return editFile(path, ctx, edit, hintIds);
    },
  },
  {
    name: "compose_add_flows",
    description:
      "Add flows at the end of the flows list, each written in its shortest form " +
      "(a -> b, a -> b: Label, or a -> b: { label, kind, … }; direction back writes a <- b, " +
      "both writes a <-> b). Architecture diagrams only; change another kind with " +
      "diagram_write. Returns { path, mtime, size, warnings }.",
    inputSchema: {
      type: "object",
      properties: {
        path: PATH,
        flows: {
          type: "array",
          items: {
            type: "object",
            properties: FLOW_FIELDS,
            required: ["from", "to"],
            additionalProperties: false,
          },
        },
      },
      required: ["path", "flows"],
      additionalProperties: false,
    },
    handler: ({ path, flows }, ctx) =>
      editFile(path, ctx, COMPOSE_EDITS.compose_add_flows({ flows }).edit),
  },
];
