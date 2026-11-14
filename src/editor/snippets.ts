/**
 * The editor's insert snippets for list entries (a node, a zone, a flow, a component reference,
 * and DG-96's tree node and cross link). Each writes under one root key, so a kind that rejects
 * that key (NOT_FOR_KIND: sequence, marketecture and process reject `nodes`, `zones` and `flows`)
 * is offered none of them; a snippet there would write a `not-for-kind` error at once. A kind that
 * reads a key with its own shape (DG-96: a tree's `nodes`) is offered its own snippets there, never
 * the architecture ones. React-free.
 */
import {
  NOT_FOR_KIND,
  OWN_KEYS,
  type DiagramKind,
} from "../spec/dialect/types";
import { ILLUSTRATION_ICON_SET } from "../icons/illustration-icon-set";
import { wording } from "../pack/wording";

/** The component reference snippet's example path (pack wording `editor.componentExample`). */
const COMPONENT_EXAMPLE = wording(
  "editor.componentExample",
  "components/my-component",
);

export interface EntrySnippet {
  label: string;
  /** The root list the entry belongs to. */
  path: string;
  body: string;
  /** Only in a file of this kind; absent: wherever `path` keeps its architecture shape. */
  kind?: DiagramKind;
}

export const ENTRY_SNIPPETS: readonly EntrySnippet[] = [
  {
    label: "node",
    path: "nodes",
    body: "id: ${1:node}\nref: ${2:catalog/aws/lambda}\ntitle: ${3:Node}",
  },
  {
    label: "zone",
    path: "zones",
    body: "id: ${1:zone}\nkind: ${2:cloud-account}\ntitle: ${3:Zone}\nchildren:\n  - id: ${4:node}\n    ref: ${5:catalog/aws/lambda}",
  },
  {
    label: "flow",
    path: "flows",
    body: "from: ${1:source}\nto: ${2:target}\nlabel: ${3:Data}",
  },
  {
    label: "component reference",
    path: "nodes",
    body: `id: \${1:component}\nref: ws/\${2:${COMPONENT_EXAMPLE}}\nexpand: false$0`,
  },
  // DG-96: a tree node with one child, and a dashed cross link between two nodes.
  {
    label: "tree node",
    path: "nodes",
    body: "title: ${1:Node}\nchildren:\n  - ${2:Child}",
    kind: "tree",
  },
  {
    label: "cross link",
    path: "cross",
    body: "from: ${1:node}\nto: ${2:other}\nlabel: ${3:feeds}",
    kind: "tree",
  },
  // DG-95: an entity with a key column, a relation in the map form, and a schema.
  {
    label: "entity",
    path: "entities",
    body: "name: ${1:orders}\ncolumns:\n  - ${2:id} ${3:uuid} pk$0",
    kind: "erd",
  },
  {
    label: "relation",
    path: "relations",
    body: "from: ${1:orders.customer_id}\nto: ${2:customers.id}\ncardinality: ${3:many-one}",
    kind: "erd",
  },
  {
    label: "schema",
    path: "schemas",
    body: "name: ${1:sales}\ntitle: ${2:Sales}",
    kind: "erd",
  },
  // DG-174: an illustration tile, a stack with two layers, and an arrow.
  {
    label: "illustration tile",
    path: "elements",
    body: ILLUSTRATION_ICON_SET
      ? "type: tile\nlabel: ${1:Analytics}\nicon: ${2:" +
        ILLUSTRATION_ICON_SET +
        "/analytics}\nat: [${3:0}, ${4:0}]$0"
      : "type: tile\nlabel: ${1:Analytics}\nat: [${2:0}, ${3:0}]$0",
    kind: "illustration",
  },
  {
    label: "illustration stack",
    path: "elements",
    body: "type: stack\nid: ${1:platform}\nat: [${2:0}, ${3:0}]\nlayers:\n  - id: ${4:base}\n  - id: ${5:top}$0",
    kind: "illustration",
  },
  {
    label: "illustration arrow",
    path: "arrows",
    body: "from: ${1:source}\nto: ${2:target}\nlabel: ${3:feeds}$0",
    kind: "illustration",
  },
  // DG-175: under projection: iso, a slab on a cell [col, row, level].
  {
    label: "illustration iso slab",
    path: "elements",
    body: "type: slab\nid: ${1:platform}\nat: [${2:0}, ${3:0}, ${4:0}]\nsize: [${5:4}, ${6:3}]\ntexture: true$0",
    kind: "illustration",
  },
  // DG-182: an iso block with a detail on its left face.
  {
    label: "illustration iso block",
    path: "elements",
    body: "type: block\nid: ${1:server}\nat: [${2:0}, ${3:0}, ${4:0}]\nsize: [${5:2}, ${6:2}]\nheight: ${7:2}\ndetails:\n  left:\n    - { led: [${8:8}, ${9:8}] }$0",
    kind: "illustration",
  },
];

/**
 * The entry snippets a file of `kind` may use: its own, and the architecture ones whose root key
 * the kind neither rejects (NOT_FOR_KIND) nor reads in its own shape (OWN_KEYS).
 */
export function entrySnippetsFor(kind: DiagramKind): readonly EntrySnippet[] {
  const rejected = NOT_FOR_KIND[kind];
  const own = OWN_KEYS[kind];
  return ENTRY_SNIPPETS.filter((snippet) =>
    snippet.kind !== undefined
      ? snippet.kind === kind
      : !rejected.includes(snippet.path) && !own.includes(snippet.path),
  );
}
