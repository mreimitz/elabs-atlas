/**
 * What the hosted MCP endpoint teaches a model about diagram YAML (DG-82):
 * a compact summary of dialect "1", the version the managed content engine
 * validates and writes, with one complete example. A remote client cannot
 * read the repository's dialect documents, and the runtime image carries no
 * dialect schema, so this static text is sent in the `initialize`
 * guide facade (verb write) and the router instructions.
 *
 * scripts/tests/managed-mcp-dialect.test.mjs keeps it true: the example
 * validates without a single diagnostic in the managed engine, every
 * enumeration equals schema/arch-diagram.v1.schema.json, every named icon
 * and pack exists, and each stated rule produces the stated code.
 */
import { EXTENSION_DEFAULTS } from "../../../src/themes/extension-defaults.mjs";
import { guidance, withPackIconPacks } from "../organization.mjs";

/** Allowed values the guide lists, as dialect "1" defines them. */
export const DIALECT_ENUMS = Object.freeze({
  owner: Object.freeze(["customer", "saas", "hosted", "partner"]),
  zoneKind: Object.freeze([
    "cloud-account",
    "region",
    "vnet",
    "subnet",
    "cluster",
    "on-prem",
    "datacenter",
    "trust-boundary",
    "generic",
  ]),
  nodeType: Object.freeze([
    "service",
    "actor",
    "datastore",
    "queue",
    "external",
    "note",
  ]),
  variant: Object.freeze(["icon", "card"]),
  tone: Object.freeze(["neutral", "info", "success", "warning", "destructive"]),
  status: Object.freeze(["ok", "degraded", "down", "planned"]),
  flowKind: Object.freeze(["data", "request", "access", "control", "network"]),
  flowStyle: Object.freeze(["solid", "dashed", "dotted"]),
  secure: Object.freeze(["tls", "vpn", "private-link", "sso", "none"]),
  direction: Object.freeze(["LR", "TB"]),
  nodeStyle: Object.freeze(["icon", "card"]),
  legend: Object.freeze(["auto", "none"]),
});

/**
 * Built-in icon packs (`<pack>/<name>` icons; valid zone providers), the organization pack's
 * vendor packs among them.
 */
export const ICON_PACKS = Object.freeze(
  withPackIconPacks([
    "aws",
    "azure",
    "gcp",
    "k8s",
    "databricks",
    "salesforce",
    "sap",
    "snowflake",
    "clickhouse",
    "microsoft",
    "oracle",
  ]),
);
/** Example pack icons (the last one the organization pack's, `dialect.exampleIcon`) and Lucide glyphs the guide names. */
export const EXAMPLE_ICONS = Object.freeze(
  [
    "aws/lambda",
    "azure/sql-database",
    guidance("dialect.exampleIcon", ""),
  ].filter(Boolean),
);
export const EXAMPLE_GLYPHS = Object.freeze([
  "server",
  "database",
  "users",
  "user",
  "globe",
  "cloud",
  "lock",
  "shield",
  "network",
  "activity",
]);

const one = (values) => values.join("|");
const { owner, zoneKind, nodeType, variant, tone, status } = DIALECT_ENUMS;

/** The rules, one line each. */
export const DIALECT_RULES = Object.freeze([
  `For architecture, start with diagram: "1" and pass schemaVersion "1" with the YAML. Atlas lays the diagram out: never write positions.`,
  `ids: a letter or _ first, then letters, digits, _ or -, not ending in -. Zones and nodes share one id space.`,
  `zones are boundaries (account, region, network, cluster, site), nested with children:. Zone keys: id, title, subtitle, description, owner (${one(owner)}; top-level zones need one, nested inherit), badge (title chip), kind (${one(zoneKind)}; default generic), provider (icon pack for the logo), icon, docs (a URL), links, status (${one(status)}), class, collapsed (true|false), direction (${one(DIALECT_ENUMS.direction)}), children.`,
  `In children:, an entry with kind, owner, provider, collapsed, direction or children is a zone, any other is a node. Never give one entry zone keys and node keys (type, variant, badges, tone, href, text).`,
  `nodes sit in the children: of the zone that holds them, or under the top-level nodes: when outside every zone (people, external systems). Node keys: id, title, subtitle, description, type (${one(nodeType)}; default service; external nodes stay outside zones; a note is a text box that takes no flows), variant (${one(variant)}), icon, badges (short texts), tone (${one(tone)}), href, text (the body of a note), docs (a URL), links, status (${one(status)}), class.`,
  `Icons: <pack>/<name> from the built-in packs ${ICON_PACKS.join(", ")} (for example ${EXAMPLE_ICONS.join(", ")}), or any Lucide glyph as lucide/<glyph> (${EXAMPLE_GLYPHS.join(", ")}, ...). An unknown icon is only a warning: the node shows its type's icon.`,
  `flows connect ids (a zone id too): a -> b, a <- b (arrowhead at a) or a <-> b (both); a label after a colon (a -> b: CDC), a mapping (a -> b: { label: Orders, kind: data }) or the object form { from: a, to: b, label: Orders }. Flow keys: label, kind (${one(DIALECT_ENUMS.flowKind)}), style (${one(DIALECT_ENUMS.flowStyle)}), secure (${one(DIALECT_ENUMS.secure)}), protocol (for example HTTPS 443), protocolRef (a catalog/<vendor>/<entry> item or a ws/<path> workspace diagram), schedule (for example hourly), step (1, 2, ... orders a walkthrough), animation, frequency, class, shareLabel (false: this flow keeps its own label where flows with the same label meeting a box on the same side would share one 'label ×N' caption).`,
  `protocolRef supplies the compact catalog icon and details on connections of every kind. Verify the exact catalog identity. Explicit protocol text wins, including ports/versions; otherwise the catalog label is displayed. Keep label, schedule and secure independent; never use flow-level ref. Missing entries are errors; usableIn restricts node placement only.`,
  `Root keys: diagram, title, description (one sentence), direction (${one(DIALECT_ENUMS.direction)}), nodeStyle (${one(DIALECT_ENUMS.nodeStyle)}), legend (${one(DIALECT_ENUMS.legend)}), zones, nodes, flows, styles ({ name: { tone, badge } }, applied with class: [name]), notes ([{ at: id, text }]).`,
  `References: ref: catalog/<pack>/<entry> and protocolRef catalog entries use catalog pins; ref: ws/<name> and protocolRef ws/<name> use a diagram pin. Known unregistered catalog references are pinned automatically; others need dependencySelections, or fail with ref-missing. On edits, omit dependencySelections to retain its immutable pins and add new catalog references; explicit selections replace all pins. Inspect components before catalog entries and custom nodes. Never invent references or pins.`,
  `Errors (for example unknown-endpoint, duplicate-id, bad-flow, not-in-enum, ref-missing) make the YAML invalid: creating a diagram or saving a shared one fails with validation-failed. Warnings (unknown-prop, unknown-icon, missing-owner) never block a save. A validation diagnostic names a code, a line and a column; the meanings field next to the diagnostics explains each code.`,
  `Node keys artifacts, replicas: see deployment.`,
]);

/**
 * DG-236: node and flow keys guide write adds to the rules. Kept out of DIALECT_RULES so the
 * client instructions (which embed those rules) stay under their 20,000-character budget.
 */
export const DEPLOYMENT_RULES = Object.freeze([
  `Deployment keys on a node (not a note): artifacts, a list of { name, version } drawn as chips inside the node (what is installed there; quote a version that reads as a number, for example "16.4"), and replicas, a whole number drawn as an xN badge in the node's top-right corner. A catalog part may supply both as defaults to a node that references it; the node's own key wins, and artifacts: [] draws none. A flow whose ends lie in different top-level zones is drawn in the link tone and one inside a zone muted; nothing is written for that.`,
]);

/**
 * DG-243: how flows move, a guide write section of its own (kept out of DIALECT_RULES for the
 * same instructions budget as DEPLOYMENT_RULES).
 */
export const MOTION_RULES = Object.freeze([
  `A flow's motion is a short beam in the accent colour travelling along its line in the flow's direction (back reverses it, both sends beams each way). animation: none (still), pulse (one beam now and then) or continuous (a steady, softly pulsing stream). Omitted: a data flow pulses and every other kind (request, access, control, network) stays still; animate only real data and information flows. frequency: slow, medium or fast; omitted, the schedule picks it (real-time or stream fast, hourly medium, nightly, daily or batch slow, anything else medium). The older animated: true means animation: continuous, false means none. Reduced motion, the pause control and still exports show no motion. Architecture flows only: any other kind reports not-for-kind.`,
]);

/**
 * DG-415 (RS-36 contract A1, A3): a zone's or node's fill and outline, a guide write section of
 * its own (kept out of DIALECT_RULES for the same instructions budget as DEPLOYMENT_RULES). The
 * names are the dialect's (`src/spec/dialect/fill-names.ts`; a test keeps them equal), the `zone-*`
 * ones read from the theme's `diagram` roles as the dialect reads them.
 */
export const FILL_NAMES = Object.freeze([
  "hero",
  "other",
  "zone",
  "pill",
  "muted",
  "accent",
  "highlight",
  "contrast",
  "paper",
  "infra",
  ...Object.keys(EXTENSION_DEFAULTS.diagram ?? {}).filter((role) =>
    role.startsWith("zone-"),
  ),
]);

export const FILL_RULES = Object.freeze([
  `fill on a zone or node (not a note): a theme fill name, ${FILL_NAMES.join(", ")}. It paints the box in that theme colour and its text in whichever of the theme's inks reads better on it; never write a colour (#hex, rgb()) without a top-level brand: off (not-in-enum). outline: solid or dashed draws a 2 px line round the box in the canvas line colour (dashed without a fill leaves the box clear). Both are optional; a box without them draws as before. Other kinds than architecture and marketecture report them not-for-kind.`,
  // DG-468 (owner decision 2026-11-29, one frame per embed).
  `style.canvas: default draws a framed ground panel, dark a dark one, none no panel (zones stand on the host surface). A document embed with frame plain or card drops the panel itself; with frame none the canvas is the only frame.`,
]);

/**
 * DG-286: what a zone's or node's links list holds, a guide write section of its own (kept out
 * of DIALECT_RULES for the same instructions budget as DEPLOYMENT_RULES).
 */
export const LINK_RULES = Object.freeze([
  `links on a zone or node: what opens from it, in the order readers see it. Each item is a target, or { to, title } with the title readers see. A target is a workspace item (ws/<id>), one section of a document (ws/<id>#section:<heading id>, or ws/<id>#part:<part path>/section:<heading id>), a diagram's story (ws/<id>#story, or ws/<id>#story:<step id> to start at one step) or a web address (https://…). Any other target is a link-target warning: it opens nothing. links is separate from docs and href, which keep their meaning.`,
]);

/** One complete diagram that validates without any diagnostic. */
export const DIALECT_EXAMPLE = `diagram: "1"
title: Order platform
direction: LR
zones:
  - id: aws
    owner: saas
    kind: cloud-account
    provider: aws
    title: AWS account
    children:
      - id: api
        icon: aws/lambda
        title: Order API
      - id: orders
        type: datastore
        icon: lucide/database
        title: Orders DB
        badges: [PII]
  - id: office
    owner: customer
    kind: on-prem
    title: Head office
    children:
      - id: erp
        icon: lucide/server
        title: ERP
        status: planned
nodes:
  - id: sales
    type: actor
    title: Sales team
flows:
  - sales -> api: HTTPS
  - api -> orders: { label: Orders, kind: data, protocol: JDBC, secure: tls }
  - erp <- api: { label: Invoices, kind: request, step: 1 }
notes:
  - at: erp
    text: Moves to the cloud next year.
`;

/**
 * One-line meanings of the diagnostic codes an author can fix. Validation
 * diagnostics carry a generic message by contract (they never echo
 * content), so spec_validate and a rejected save add these static texts for
 * the codes they list. Codes without an entry get none.
 */
export const DIAGNOSTIC_MEANINGS = Object.freeze({
  "yaml-syntax": "The text is not valid YAML at this position.",
  "yaml-duplicate-key": "A mapping repeats a key.",
  "not-a-diagram":
    'The text needs a top-level mapping that starts with diagram: "1".',
  "unsupported-version":
    'diagram: names a dialect this service does not read; write diagram: "1".',
  "deprecated-dialect":
    'Dialect "0" still reads; write diagram: "1" in new YAML.',
  "unknown-prop":
    "A key the dialect does not know at this place (often a typo or a key of another element); it is ignored.",
  "wrong-type":
    "A value has the wrong type, for example a list where text belongs.",
  "not-in-enum":
    "The value is not one of the allowed values of its key (see guide verb write).",
  "missing-prop": "A required key is missing, for example an id.",
  "out-of-range":
    "A value is outside its allowed range, for example a step below 1 or blank text.",
  "bad-id":
    "An id starts with a letter or _, then letters, digits, _ or -, and does not end with -.",
  "ambiguous-entry":
    "The entry mixes zone keys (kind, owner, provider, collapsed, direction, children) with node keys (type, variant, badges, tone, href, text); split it into a zone and a node.",
  "parent-conflict":
    "The entry is nested in one zone but names another in parent:; keep one.",
  "bad-figure":
    "The figure model or its derived still is refused at the path named (figure.parts[2].mounts.on); fix that field, or keep figure as the file's only body.",
  "bad-flow":
    'Write a flow as "a -> b", "a <- b" or "a <-> b" between ids; its mapping must not repeat from, to or direction.',
  "duplicate-id": "The id is used twice; zones and nodes share one id space.",
  "unknown-parent": "parent: names no zone.",
  "parent-not-zone": "parent: names a node; it must name a zone.",
  "parent-cycle": "Zones end up inside themselves through parent:.",
  "external-in-zone":
    "A node of type external sits inside a zone; external nodes usually go under the top-level nodes:.",
  "missing-owner":
    "A top-level zone has no owner (customer, saas, hosted or partner); it is drawn as customer.",
  "position-without-manual":
    "position: is only read with layout: manual; remove it.",
  "unknown-endpoint": "A flow end names no node or zone id.",
  "no-port":
    "A flow starts or ends at a node that takes no flows, such as a note; connect another node.",
  "duplicate-step": "Two flows use the same step number.",
  "unknown-art":
    "art: must be design/<slug>, catalog/illustration-primitives/<slug> or ws/<id>; the node or tile shows its icon instead.",
  "font-unknown":
    "A typeface file names a sha256 the tenant's font store does not hold; upload it (design verb font-add). The family is drawn with the base font until then.",
  "font-broken":
    "A stored typeface file is damaged (its header does not fit the file); upload a whole copy. The file is not used.",
  "bad-svg":
    "An illustration's svg drawing breaks the safe-SVG rules (guide verb write, kind illustration); the line and column show where the check stopped.",
  "unknown-part":
    "parts: names an id that no data-part of the drawing carries.",
  "unknown-class": "class: names no entry under styles:.",
  "unknown-icon":
    "No icon has this name; use <pack>/<name> or lucide/<glyph> (see guide verb write). The node shows its type's icon.",
  "unknown-provider": "provider: names no icon pack; the zone shows no logo.",
  "unknown-note-target": "A note's at: names no node or zone id.",
  "bad-ref":
    "ref: must be catalog/<pack>/<entry> or ws/<name>; protocolRef accepts catalog references and workspace diagrams.",
  "ref-missing":
    "Nothing matches this ref: inspect the source and pin it with a dependencySelections entry; complete the component and catalog checks before considering a custom node.",
  "ref-invalid": "The referenced diagram cannot be read as a diagram.",
  "ref-cycle": "Diagram references form a cycle.",
  "ref-depth": "Diagram references nest more than eight levels deep.",
  "inner-flow":
    "Both ends of the flow are inside the same referenced diagram; draw it in that diagram instead.",
  "catalog-source-unavailable":
    "A catalog file this reference needs is not among its selected sources, or cannot be read; the message names the file's {role, vendor}.",
  "catalog-context-unknown":
    "Atlas could not establish which catalog files Public/Catalog registers for this reference; save again.",
  "catalog-reference-missing":
    "No catalog entry has this name in the selected catalog sources; check it with find (verb catalog).",
  "catalog-hierarchy-invalid":
    "The selected catalog folder tree {role: hierarchy} is invalid; select a valid version of it.",
  "catalog-reference-ambiguous":
    "Two entries in the selected catalog sources share a name, so those catalog files conflict; select versions that do not.",
});
