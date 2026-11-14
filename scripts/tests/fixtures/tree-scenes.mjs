// DG-96 P2 — tree scenes for scripts/tests/tree-layout.test.mjs, built straight from nested JS
// exactly as src/spec/flow-spec/tree.ts describes the compiled scene (the dialect compiler lands
// in parallel): `tree/node` nodes in preorder with `TreeNodeData`, one `tree/link` per child
// (`link:<parent>-><child>`), `tree/cross` edges in authored order (`<from>-><to>`, `#2` for a
// repeat), dense `order`s per type, ports `out` → `in`, no FlowSpec `parent`, no positions.

/** Deterministic PRNG (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Nested items `{ id, title?, icon?, description?, ref?, size?, children? }` and cross links
 * `{ from, to, label?, id? }` → `{ nodes, edges, view }`. `size` becomes the node's
 * DOM-measured box (`measured`), as the canvas would hand it over.
 */
export function buildTreeScene(
  items,
  cross = [],
  { direction = "TB", variant = "tidy" } = {},
) {
  const nodes = [];
  const edges = [];
  let linkOrder = 0;
  // Preorder with an explicit stack, so a very deep chain builds too.
  const visit = (item, parent, depth, sibling) => {
    const data = {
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
      type: "tree/node",
      position: { x: 0, y: 0 },
      data,
      ...(item.size ? { measured: { ...item.size } } : {}),
    });
    if (parent)
      edges.push({
        id: `link:${parent}->${item.id}`,
        type: "tree/link",
        source: parent,
        target: item.id,
        sourceHandle: "out",
        targetHandle: "in",
        data: { order: linkOrder++ },
      });
  };
  const stack = items.map((item, k) => [item, undefined, 0, k]).reverse();
  while (stack.length) {
    const [item, parent, depth, sibling] = stack.pop();
    visit(item, parent, depth, sibling);
    const kids = item.children ?? [];
    for (let k = kids.length - 1; k >= 0; k--)
      stack.push([kids[k], item.id, depth + 1, k]);
  }
  const used = new Map();
  cross.forEach((c, k) => {
    const base = c.id ?? `${c.from}->${c.to}`;
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    edges.push({
      id: n === 1 ? base : `${base}#${n}`,
      type: "tree/cross",
      source: c.from,
      target: c.to,
      sourceHandle: "out",
      targetHandle: "in",
      data: { ...(c.label ? { label: c.label } : {}), order: k },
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

const leaf = (id, title, extra = {}) => ({ id, title, ...extra });

/** The 60-node capability tree: a realistic Acme capability decomposition, depth 0…4. */
export const CAPABILITY_TREE = [
  {
    id: "platform",
    title: "Acme Cloud Analytics platform",
    icon: "lucide/layers",
    children: [
      {
        id: "integration",
        title: "Data integration",
        icon: "lucide/database",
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
              leaf("data-flow", "Acme Data Flow"),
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
        icon: "lucide/chart-bar",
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
            title: "Acme Predict (AutoML)",
            children: [
              leaf("training", "Model training"),
              leaf("shap", "Explainability with SHAP values"),
              leaf("endpoints", "Real-time prediction endpoints"),
            ],
          },
          {
            id: "answers",
            title: "Acme Answers",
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
              leaf("embed", "Embedding with acme-embed"),
              leaf("automate", "Acme Automate"),
            ],
          },
        ],
      },
      {
        id: "deployment",
        title: "Deployment",
        icon: "lucide/cloud",
        children: [
          leaf("saas", "Acme Cloud SaaS"),
          leaf("government", "Acme Cloud Government"),
          leaf("client-managed", "Client-managed Acme Sense"),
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

export const CAPABILITY_CROSS = [
  { from: "advisor", to: "engine", label: "queries" },
  { from: "automate", to: "app-automation", label: "same engine" },
  { from: "marketplace", to: "knowledge", label: "feeds knowledge bases" },
];

export const capabilityScene = (options) =>
  buildTreeScene(CAPABILITY_TREE, CAPABILITY_CROSS, options);

const WORDS = [
  "Data",
  "pipeline",
  "Customer",
  "insight",
  "governance",
  "API",
  "Model",
  "catalog",
  "reporting",
  "Identity",
  "of",
  "and",
  "a",
  "Wide-ranging",
  "capability",
  "M",
  "x",
];

/**
 * Realistic cross-link labels: short, long (wraps to three lines at `LABEL_MAX`), two lines by
 * wrapping, and two lines by an explicit line break.
 */
export const REALISTIC_LABELS = [
  "depends on",
  "reads configuration from the shared settings store",
  "feeds the knowledge bases nightly",
  "audit trail\nexport",
  // One long paragraph (about 280 characters): no whole wrap fits a small drawing's margin.
  "synchronises the customer master data with the billing system every night, reconciles any account whose balance differs by more than the agreed tolerance, and raises a ticket for the finance team when the difference is still open after the second retry window has closed",
];

/**
 * A random tree or forest: 1–3 roots, depth up to `maxDepth`, up to `maxBranch` children a node,
 * at most `maxNodes` nodes; titles of 1–8 words (some with an icon) or, on about a third of the
 * trees (every tree with `fractional`), random measured card sizes (fractional with
 * `fractional`); up to `maxCross` cross links (some labelled: `labels` cycled by cross-link index,
 * so the label set never changes the tree or which links are labelled).
 */
export function randomTree(
  seed,
  {
    maxDepth = 8,
    maxBranch = 8,
    maxNodes = 120,
    maxCross = 4,
    fractional = false,
    labels = ["depends on"],
  } = {},
) {
  const r = rng(seed);
  const int = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  const measured = fractional || r() < 0.35;
  const skew = 1 + r() * 3;
  const depthCap = int(1, maxDepth);
  let count = 0;
  const ids = [];
  const make = () => {
    const id = `n${count++}`;
    ids.push(id);
    const item = { id };
    if (measured)
      item.size = fractional
        ? // DOM-measured boxes are fractional (e.g. 40.7 × 33.3).
          {
            width: Math.round((48 + r() * 220) * 100) / 100,
            height: Math.round((28 + r() * 90) * 100) / 100,
          }
        : { width: 2 * int(30, 130), height: 2 * int(16, 60) };
    else {
      item.title = Array.from(
        { length: int(1, 8) },
        () => WORDS[int(0, WORDS.length - 1)],
      ).join(" ");
      if (r() < 0.3) item.icon = "lucide/box";
    }
    return item;
  };
  const roots = Array.from({ length: r() < 0.7 ? 1 : int(2, 3) }, make);
  const stack = roots.map((item) => ({ item, depth: 0 })).reverse();
  while (stack.length && count < maxNodes) {
    const { item, depth } = stack.pop();
    if (depth >= depthCap) continue;
    let k = Math.floor(Math.pow(r(), skew) * (maxBranch + 1));
    if (depth === 0 && k === 0) k = 1;
    k = Math.min(k, maxNodes - count);
    if (k <= 0) continue;
    item.children = Array.from({ length: k }, make);
    for (let c = item.children.length - 1; c >= 0; c--)
      stack.push({ item: item.children[c], depth: depth + 1 });
  }
  const cross = [];
  const nCross = ids.length > 1 ? int(0, maxCross) : 0;
  for (let c = 0; c < nCross; c++) {
    const from = ids[int(0, ids.length - 1)];
    let to = ids[int(0, ids.length - 1)];
    if (to === from) to = ids[(ids.indexOf(from) + 1) % ids.length];
    cross.push({
      from,
      to,
      ...(r() < 0.6 ? { label: labels[c % labels.length] } : {}),
    });
  }
  return { items: roots, cross };
}
