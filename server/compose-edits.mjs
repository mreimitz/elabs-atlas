/**
 * DG-35 / DG-112 — the compose edits, shared by local MCP (`server/mcp/tools/compose.mjs`)
 * and hosted MCP (`server/managed/mcp/compose-tools.mjs`). Pure: every function takes the
 * YAML text, its AST and a `surface` with the dialect's write-back (`setEntryKeys`,
 * `setFlowKeys`, `appendEntries`, `nodeItem`, `flowItem`, `refFileOf`): local mode passes
 * `src/server-surface.ts`, the hosted server its private content engine. Both are the same
 * `src/spec/dialect/write-back.ts`, so every line an edit does not touch stays
 * byte-identical, comments included, in both modes.
 *
 * Refusals throw `ComposeError`; each mode words the envelope (local: an Error, hosted: a
 * tool error) but keeps the message.
 */

export class ComposeError extends Error {
  constructor(message) {
    super(message);
    this.name = "ComposeError";
  }
}

export const VALUE_DESCRIPTION =
  "A string, number, true/false, a list of strings, or null to remove the key. A zone's or node's links is a list whose items are a target or { to, title }.";

export const NODE_FIELDS = Object.freeze({
  id: {
    type: "string",
    description: "Unique id: a letter, then letters, digits, _ or -.",
  },
  title: { type: "string" },
  type: {
    type: "string",
    enum: ["service", "actor", "datastore", "queue", "external", "note"],
  },
  icon: {
    type: "string",
    description:
      "vendor/name: only for a node with no catalog item (e.g. lucide/activity) or to " +
      "override the reference's icon.",
  },
  subtitle: { type: "string" },
  description: { type: "string" },
  badges: { type: "array", items: { type: "string" } },
  class: { type: "array", items: { type: "string" } },
  tone: {
    type: "string",
    enum: ["neutral", "info", "success", "warning", "destructive"],
  },
  href: { type: "string" },
  text: { type: "string", description: "Body text of a note node." },
  ref: {
    type: "string",
    description:
      "A reference this node's icon, title, subtitle, type and badges " +
      "come from, unless the node also writes them: catalog/<pack>/<entry> for a catalog " +
      "item, ws/<folder>/…/<file name> for another workspace diagram.",
  },
  expand: {
    type: "boolean",
    description:
      "A diagram ref only. Reserved: not yet drawn differently either way.",
  },
  docs: { type: "string" },
  // DG-286: what opens from the node (src/spec/dialect/element-links.ts).
  links: {
    type: "array",
    description:
      "What opens from this node, in order: ws/<id> (a workspace item), ws/<id>#section:<heading id> (a document section), ws/<id>#story or ws/<id>#story:<step id> (a diagram's story), or https://…; an item may be { to, title } with the title readers see.",
    items: {
      anyOf: [
        { type: "string" },
        {
          type: "object",
          properties: { to: { type: "string" }, title: { type: "string" } },
          required: ["to"],
          additionalProperties: false,
        },
      ],
    },
  },
  status: { type: "string", enum: ["ok", "degraded", "down", "planned"] },
});

export const FLOW_FIELDS = Object.freeze({
  from: { type: "string" },
  to: { type: "string" },
  direction: { type: "string", enum: ["forward", "back", "both"] },
  label: { type: "string" },
  kind: {
    type: "string",
    enum: ["data", "request", "access", "control", "network"],
  },
  style: { type: "string", enum: ["solid", "dashed", "dotted"] },
  secure: {
    type: "string",
    enum: ["tls", "vpn", "private-link", "sso", "none"],
  },
  protocol: { type: "string" },
  protocolRef: {
    type: "string",
    description:
      "Exact catalog/<vendor>/<entry> catalog item or ws/<path> workspace diagram as protocol identity. Supplies the compact icon and catalog details; protocol overrides its display name, including ports or versions.",
  },
  schedule: { type: "string" },
  step: { type: "integer" },
  animated: {
    type: "boolean",
    description: "Older alias of animation: true is continuous, false is none.",
  },
  animation: { type: "string", enum: ["none", "pulse", "continuous"] },
  frequency: { type: "string", enum: ["slow", "medium", "fast"] },
});

/**
 * `""` → the top level; `flow:a->b` → that flow; any other string → the zone or node id.
 * `insideRef(target, ref, file)` words the refusal of an id inside a referenced diagram.
 */
export function resolveTarget(
  ast,
  target,
  surface,
  insideRef = (id, ref, file) =>
    `${id} is inside ${ref}; edit that file (${file}).`,
) {
  if (target === "") return { kind: "top", path: "" };
  const arrow = /^flow:\s*([^\s<>-][^\s<>]*?)\s*(<->|->)\s*(\S+)\s*$/.exec(
    target,
  );
  if (arrow) {
    const [, from, , to] = arrow;
    const flow = ast.flows.find((f) => f.from === from && f.to === to);
    if (!flow) throw new ComposeError(`No flow ${from} -> ${to}.`);
    return { kind: "flow", flow };
  }
  if (target.includes(".")) {
    const head = ast.nodes.find((node) => node.id === target.split(".")[0]);
    const file = head?.ref && surface.refFileOf(head.ref);
    if (file) throw new ComposeError(insideRef(target, head.ref, file));
  }
  const entry = [...ast.zones, ...ast.nodes].find((e) => e.id === target);
  if (!entry) throw new ComposeError(`No zone or node has the id "${target}".`);
  return { kind: "entry", path: entry.path };
}

/** JSON null → the write-back's `undefined` (remove the key). */
export function toPatch(patch) {
  return Object.fromEntries(
    Object.entries(patch).map(([k, v]) => [k, v === null ? undefined : v]),
  );
}

/**
 * The three compose edits. Each answers `{ edit(text, ast, surface) → text | null,
 * hintIds, anyKind }`: `edit` returns null when the write-back cannot make the change
 * exactly; `hintIds` names the nodes to check for a "write ref: catalog/<name>" hint after
 * the write (DG-26); `anyKind` is true when the edit holds for every diagram kind (a
 * top-level `compose_set`), otherwise it addresses architecture zones, nodes and flows only.
 */
export const COMPOSE_EDITS = Object.freeze({
  compose_set: ({ target, patch }, options = {}) => ({
    edit: (text, ast, s) => {
      const t = resolveTarget(ast, target, s, options.insideRef);
      if (t.kind === "flow") return s.setFlowKeys(text, t.flow, toPatch(patch));
      // A new top-level key goes under the header (after `title:`), not after `flows:`.
      const placement = t.kind === "top" ? { after: "title" } : undefined;
      return s.setEntryKeys(text, t.path, toPatch(patch), placement);
    },
    // DG-26 — only a patch that sets an icon can turn a custom node into one worth a hint.
    hintIds:
      typeof patch.icon === "string" &&
      target !== "" &&
      !target.startsWith("flow:")
        ? [target]
        : undefined,
    anyKind: target === "",
  }),
  compose_add_nodes: ({ into, nodes }) => ({
    edit: (text, ast, s) => {
      let listPath = "nodes";
      if (into !== undefined) {
        const zone = ast.zones.find((z) => z.id === into);
        if (!zone) throw new ComposeError(`No zone has the id "${into}".`);
        listPath = `${zone.path}.children`;
      }
      return s.appendEntries(
        text,
        listPath,
        nodes.map((n) => s.nodeItem(n)),
      );
    },
    hintIds: nodes.map((n) => n.id),
    anyKind: false,
  }),
  compose_add_flows: ({ flows }) => ({
    edit: (text, _ast, s) =>
      s.appendEntries(
        text,
        "flows",
        flows.map((f) => s.flowItem(f)),
      ),
    hintIds: undefined,
    anyKind: false,
  }),
});
