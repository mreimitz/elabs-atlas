import type { Edge, Node } from "../compat/flow";
import type { SizeMap } from "../layout/families";
import {
  attachTreeLayout,
  layoutTree,
  type TreeTextMeasure,
} from "../layout/families/tree";
import { decorateTreeGraph } from "../nodes/tree/tree-data";
import {
  TREE_CROSS_TYPE,
  TREE_LINK_PREFIX,
  TREE_LINK_TYPE,
  TREE_NODE_TYPE,
  type TreeCompileView,
  type TreeCrossData,
  type TreeLinkData,
  type TreeNodeData,
} from "../spec/flow-spec/tree";
import type { TreeLayout } from "../spec/flow-spec/tree-layout";

/**
 * DG-96 T1 — the `#dev/tree` gallery's scenes: nested items built into a scene exactly as the
 * scene contract (src/spec/flow-spec/tree.ts) describes the compiled one — `tree/node` nodes in
 * preorder with `TreeNodeData`, one `tree/link` per child (`link:<parent>-><child>`), `tree/cross`
 * edges in authored order, dense `order`s per type, no FlowSpec `parent`, no positions — with the
 * handle ids `toReactFlow` writes (`out:out` → `in:in`). The scene is then laid out by the real
 * family (`layoutTree`), attached (`attachTreeLayout`) and decorated (`decorateTreeGraph`), the
 * same three calls the switch-on will make. Nothing about the geometry is hand-built.
 *
 * The capability tree is the layout test's 60-node acceptance tree
 * (scripts/tests/fixtures/tree-scenes.mjs), copied here so the app never imports a test file.
 */

type Item = {
  id: string;
  title?: string;
  icon?: string;
  description?: string;
  ref?: string;
  children?: Item[];
};
type Cross = { from: string; to: string; label?: string; id?: string };

const leaf = (id: string, title: string, extra: Partial<Item> = {}): Item => ({
  id,
  title,
  ...extra,
});

/** The 60-node capability tree: a realistic analytics-platform capability decomposition, depth 0…4. */
export const CAPABILITY_TREE: Item[] = [
  {
    id: "platform",
    title: "Nova Cloud Analytics platform",
    icon: "salesforce/data-cloud",
    description: "Everything a Nova Cloud tenant offers, by capability.",
    children: [
      {
        id: "integration",
        title: "Data integration",
        icon: "lucide/database",
        description: "Moving, transforming and governing data before analysis.",
        children: [
          {
            id: "movement",
            title: "Data movement",
            children: [
              leaf("cdc", "Change data capture"),
              leaf("replication", "Replication to cloud warehouses"),
            ],
          },
          {
            id: "transformation",
            title: "Data transformation",
            children: [
              leaf("pushdown", "Pushdown SQL transformations"),
              leaf("marts", "Data marts"),
              leaf("data-flow", "Nova Data Flow"),
            ],
          },
          {
            id: "quality",
            title: "Data quality and governance",
            children: [
              leaf("trust", "Trust score"),
              leaf("lineage", "Data lineage"),
              leaf("catalog", "Data catalog"),
              leaf("marketplace", "Data products marketplace"),
            ],
          },
          leaf("app-automation", "Application automation"),
        ],
      },
      {
        id: "analytics",
        title: "Analytics",
        icon: "lucide/bar-chart",
        children: [
          {
            id: "engine",
            title: "Associative engine",
            children: [
              leaf("indexing", "In-memory indexing"),
              leaf("selections", "Green, white and grey selections"),
            ],
          },
          {
            id: "visualisation",
            title: "Visualisation",
            children: [
              leaf("sheets", "Sheets and charts"),
              leaf("mashups", "Dashboards and mashups"),
              leaf("extensions", "Custom visualisation extensions"),
            ],
          },
          {
            id: "reporting",
            title: "Reporting",
            children: [
              leaf("tabular", "Tabular reporting"),
              leaf("pixel", "Pixel-perfect reports"),
              leaf("distribution", "Scheduled distribution"),
            ],
          },
          leaf("alerting", "Alerting"),
        ],
      },
      {
        id: "ai",
        title: "AI and augmented analytics",
        icon: "lucide/sparkles",
        children: [
          {
            id: "advisor",
            title: "Insight Advisor",
            children: [
              leaf("nl-search", "Natural language search"),
              leaf("auto-analyses", "Auto-generated analyses"),
            ],
          },
          {
            id: "predict",
            title: "Nova Predict (AutoML)",
            children: [
              leaf("training", "Model training"),
              leaf("shap", "Explainability with SHAP values"),
              leaf("endpoints", "Real-time prediction endpoints"),
            ],
          },
          {
            id: "answers",
            title: "Nova Answers",
            children: [
              leaf("knowledge", "Knowledge bases from unstructured documents"),
              leaf("assistants", "Assistants"),
            ],
          },
        ],
      },
      {
        id: "services",
        title: "Platform services",
        icon: "lucide/server",
        children: [
          {
            id: "identity",
            title: "Identity and access",
            children: [
              leaf("sso", "SSO with identity providers"),
              {
                id: "spaces",
                title: "Spaces and roles",
                children: [leaf("section-access", "Section access")],
              },
            ],
          },
          leaf("tenancy", "Tenancy and regions"),
          {
            id: "monitoring",
            title: "Monitoring",
            children: [
              leaf("usage", "App usage and reload analysers"),
              leaf("entitlement", "Entitlement analyser"),
              leaf("audit", "Audit and event logs"),
            ],
          },
          {
            id: "developer",
            title: "Developer platform",
            children: [
              leaf("rest", "REST APIs"),
              leaf("embed", "Embedding with nova-embed"),
              leaf("automate", "Nova Automate"),
            ],
          },
        ],
      },
      {
        id: "deployment",
        title: "Deployment",
        icon: "lucide/cloud",
        children: [
          leaf("saas", "Nova Cloud SaaS"),
          leaf("government", "Nova Cloud Government"),
          leaf("client-managed", "Client-managed Nova Sense"),
          {
            id: "hybrid",
            title: "Hybrid with Data Gateway",
            children: [
              leaf("direct-access", "Direct Access gateway"),
              leaf("movement-gateway", "Data Movement gateway"),
            ],
          },
        ],
      },
    ],
  },
];

export const CAPABILITY_CROSS: Cross[] = [
  { from: "advisor", to: "engine", label: "queries" },
  { from: "automate", to: "app-automation", label: "same engine" },
  { from: "marketplace", to: "knowledge", label: "feeds knowledge bases" },
];

/**
 * A small forest (three roots side by side) with labelled cross links in every shape the family
 * wraps: a short label, one that wraps to several lines, one with an explicit line break, and one
 * without a label.
 */
export const FOREST: Item[] = [
  {
    id: "web",
    title: "Web shop",
    icon: "lucide/globe",
    description: "The customer-facing storefront.",
    children: [
      leaf("catalogue", "Product catalogue"),
      leaf("checkout", "Checkout", { icon: "lucide/shopping-cart" }),
      leaf("accounts", "Customer accounts"),
    ],
  },
  {
    id: "ops",
    title: "Operations",
    icon: "lucide/server-cog",
    children: [
      {
        id: "fulfilment",
        title: "Fulfilment",
        children: [leaf("picking", "Picking"), leaf("shipping", "Shipping")],
      },
      leaf("settings", "Shared settings store"),
    ],
  },
  {
    id: "insight",
    title: "Insight",
    icon: "lucide/bar-chart",
    children: [
      leaf("reports", "Sales reports"),
      leaf("audit-log", "Audit log"),
    ],
  },
];

export const FOREST_CROSS: Cross[] = [
  { from: "checkout", to: "shipping", label: "depends on" },
  {
    from: "catalogue",
    to: "settings",
    label: "reads configuration from the shared settings store",
  },
  { from: "accounts", to: "audit-log", label: "audit trail\nexport" },
  { from: "reports", to: "picking" },
];

export type TreeGalleryScene = {
  nodes: Node[];
  edges: Edge[];
  view: Pick<TreeCompileView, "direction" | "variant" | "roots" | "layout">;
};

/** Nested items and cross links → the compiled scene's React Flow objects (file header). */
export function buildTreeScene(
  items: readonly Item[],
  cross: readonly Cross[] = [],
  {
    direction = "TB",
    variant = "tidy",
  }: Partial<Pick<TreeCompileView, "direction" | "variant">> = {},
): TreeGalleryScene {
  const nodes: Node[] = [];
  const edges: Edge[] = [];
  let linkOrder = 0;
  const visit = (
    item: Item,
    parent: string | undefined,
    depth: number,
    sibling: number,
  ) => {
    const data: TreeNodeData = {
      title: item.title ?? item.id,
      ...(item.description ? { description: item.description } : {}),
      ...(item.icon ? { icon: item.icon } : {}),
      ...(item.ref ? { ref: item.ref } : {}),
      ...(parent ? { parent } : {}),
      depth,
      sibling,
      childCount: item.children?.length ?? 0,
      order: nodes.length,
    };
    nodes.push({
      id: item.id,
      type: TREE_NODE_TYPE,
      position: { x: 0, y: 0 },
      data,
    });
    if (parent) {
      const link: TreeLinkData = { order: linkOrder++ };
      edges.push({
        id: `${TREE_LINK_PREFIX}${parent}->${item.id}`,
        type: TREE_LINK_TYPE,
        source: parent,
        target: item.id,
        sourceHandle: "out:out",
        targetHandle: "in:in",
        data: link,
      });
    }
    (item.children ?? []).forEach((child, k) =>
      visit(child, item.id, depth + 1, k),
    );
  };
  items.forEach((item, k) => visit(item, undefined, 0, k));
  const used = new Map<string, number>();
  cross.forEach((c, k) => {
    const base = c.id ?? `${c.from}->${c.to}`;
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    const data: TreeCrossData = {
      ...(c.label ? { label: c.label } : {}),
      order: k,
    };
    edges.push({
      id: n === 1 ? base : `${base}#${n}`,
      type: TREE_CROSS_TYPE,
      source: c.from,
      target: c.to,
      sourceHandle: "out:out",
      targetHandle: "in:in",
      data,
    });
  });
  return {
    nodes,
    edges,
    view: {
      layout: "auto",
      direction,
      variant,
      roots: items.map((i) => i.id),
    },
  };
}

export const TREE_GALLERY_KEYS = ["tb", "lr", "radial", "forest"] as const;
export type TreeGalleryKey = (typeof TREE_GALLERY_KEYS)[number];

/** Each gallery option's scene. */
export function treeGalleryScene(key: TreeGalleryKey): TreeGalleryScene {
  switch (key) {
    case "tb":
      return buildTreeScene(CAPABILITY_TREE, CAPABILITY_CROSS);
    case "lr":
      return buildTreeScene(CAPABILITY_TREE, CAPABILITY_CROSS, {
        direction: "LR",
      });
    case "radial":
      return buildTreeScene(CAPABILITY_TREE, CAPABILITY_CROSS, {
        variant: "radial",
      });
    case "forest":
      return buildTreeScene(FOREST, FOREST_CROSS);
  }
}

export type TreeGalleryFixture = {
  nodes: Node[];
  edges: Edge[];
  tree: TreeLayout;
};

/**
 * A gallery option laid out and ready to draw. `sizes` are the cards' boxes by node id (the
 * gallery measures the real card in the browser; absent, the family estimates them, as in Node
 * tests); `measure` gives cross-label widths (the shared probe in the browser).
 */
export function buildTreeGalleryFixture(
  key: TreeGalleryKey,
  sizes?: SizeMap,
  measure?: TreeTextMeasure,
): TreeGalleryFixture {
  const scene = treeGalleryScene(key);
  const tree = layoutTree(scene, sizes, {
    direction: scene.view.direction === "LR" ? "LR" : "TB",
    variant: scene.view.variant,
    ...(measure ? { measure } : {}),
  });
  const attached = attachTreeLayout(scene, tree);
  return { ...decorateTreeGraph(attached.nodes, attached.edges), tree };
}
