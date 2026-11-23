import { MODEL_IMPORT } from "../../tables-and-keys-erd.mjs";
import { FILL_NAMES } from "./dialect-guide.mjs";
import {
  guidance,
  iconSetInText,
  illustrationIconField,
} from "../organization.mjs";

/** Static, filesystem-free discovery and minimal examples for the hosted authoring guide. */
export const HOSTED_KINDS = Object.freeze([
  {
    kind: "architecture",
    label: "Architecture",
    implemented: true,
    bestFor: "Systems, zones and the flows between them",
    sketch: "[Users] -> [API] -> [Database]",
  },
  {
    kind: "marketecture",
    label: "Marketecture",
    implemented: true,
    bestFor: "Panels, bands and tiles for an overview slide",
    sketch:
      "+ Platform ----------------+\n| [Analytics] [Integration] |\n+--------------------------+",
  },
  {
    kind: "process",
    label: "Process",
    implemented: true,
    bestFor: "Steps and decisions, optionally in swimlanes",
    sketch: "(Start) -> [Review] -> <Approved?> -> (Done)",
  },
  {
    kind: "sequence",
    label: "Sequence",
    implemented: true,
    bestFor: "Who calls whom, in order: TLS, HTTPS, OAuth",
    sketch: "User       API\n |--GET---->|\n |<--OK-----|",
  },
  {
    kind: "erd",
    label: "Data model",
    implemented: true,
    bestFor: `Tables, keys and relations, or imported from ${MODEL_IMPORT.fromApp}`,
    sketch: "[Customers: id PK] <- [Orders: customer_id FK]",
  },
  {
    kind: "tree",
    label: "Tree",
    implemented: true,
    bestFor: "Hierarchy and breakdown: capabilities, decomposition",
    sketch: "Root\n+-- Branch A\n+-- Branch B",
  },
  {
    kind: "illustration",
    label: "Illustration",
    implemented: true,
    bestFor:
      "A whitepaper figure in the brand line style: hubs, stacks, rings, or a free, animated SVG drawing",
    sketch: "  [Hub]\n /  |  \\\n[A] [B] [C]   (placed on an 8 px grid)",
  },
]);
export const KIND_GUIDES = Object.freeze({
  marketecture: {
    schemaVersion: "2",
    rules: [
      "Arrows accept protocol, protocolRef: catalog/<vendor>/<entry> or ws/<path>, and secure for protocol chips and catalog details.",
      'Start with diagram: "2" and kind: marketecture. Pass schemaVersion "2" when validating or saving.',
      "Use regions with type panel, row, column or band and children tiles with label. This is a slide-style overview, not architecture zones/flows.",
      // DG-415 (RS-36 contract A1, A3).
      `A region or tile takes fill (a theme fill name: ${FILL_NAMES.join(", ")}; its text takes whichever theme ink reads better on it) and outline (solid or dashed, a 2 px line in the canvas line colour; dashed without a fill is clear). Never write a colour (#hex, rgb(), a colour word): a literal is not-in-enum.`,
      // DG-417 (RS-36 contract A4, A6, A7).
      "Arrows: write a -> b for one head, a <-> b (or direction: both in an object arrow) for a head at each end; the default id is a->b either way. A horizontal region (row, band, or role layer, platform or foundation) with a title takes titlePlacement: cell to draw the title as its first cell, filled titleFill (a fill name, infra when omitted). The root legend: auto keys each fill and outline used, in the sheet under the regions; a map { <fill name or solid/dashed>: <label> } keys exactly those; none (the default) draws no key.",
      // DG-426.
      // DG-116.
      "A region or tile with ref: ws/<path> opens that diagram; with expand: true it is drawn read-only in a frame inside the region or tile.",
      "There is no bands, layers, rows or tiles key: write regions: with type: band (or row, column, panel) on each entry and its tiles under children:. A marketecture with no regions draws nothing and warns empty-marketecture.",
      "Check component and catalog compatibility with this kind before reuse; preserve native ids and relationships. Validate reference support rather than inventing ref fields.",
    ],
    example:
      'diagram: "2"\nkind: marketecture\ntitle: "Untitled marketecture"\ndescription: A slide-style box model. Add regions and tiles.\nregions:\n  - id: main\n    type: panel\n    title: Panel\n    children:\n      - { id: first, label: First tile, icon: lucide/box }\n',
  },
  process: {
    schemaVersion: "2",
    rules: [
      "Next connections accept protocol, protocolRef: catalog/<vendor>/<entry> or ws/<path>, and secure. On annotation steps these fields describe every at association; other steps reject them.",
      'Start with diagram: "2" and kind: process. Pass schemaVersion "2" when validating or saving.',
      "Use steps with unique ids and next connections between step ids. Start/end use type start/end; tasks omit type. Do not use architecture nodes/flows.",
      "A lane takes ref: catalog/<vendor>/<entry> for a role (it supplies the title and icon) or ref: ws/<path> to open that diagram from the lane (expand there warns expand-lane); a subprocess step takes ref: ws/<path>, and with expand: true a process expands inline while any other kind is drawn read-only in a frame inside the step. Published pages keep these references and embed the diagrams.",
      "Check component and catalog compatibility with this kind before reuse; preserve native ids and relationships. Validate reference support rather than inventing ref fields.",
    ],
    example:
      'diagram: "2"\nkind: process\ntitle: "Untitled process"\ndescription: What happens, step by step. Add steps and connect them with next.\nsteps:\n  - { id: start, type: start, title: Start }\n  - { id: task, title: Do the work }\n  - { id: done, type: end, title: Done }\nnext:\n  - start -> task\n  - task -> done\n',
  },
  sequence: {
    schemaVersion: "2",
    rules: [
      'Start with diagram: "2" and kind: sequence. Pass schemaVersion "2" when validating or saving.',
      "Use participants with unique ids and ordered messages between participant ids. The list order is the message order. Do not use architecture nodes/flows.",
      "Messages accept protocolRef: catalog/<vendor>/<entry> or ws/<path> for the protocol icon and catalog details. Explicit protocol text wins; otherwise the catalog label or the workspace diagram's title is used. Preserve the message label. usableIn restricts node placement only; retain existing dependency pins when saving.",
      // DG-116.
      "A participant with ref: ws/<path> opens that diagram; with expand: true it is drawn read-only in a frame at the participant's head, widening its column.",
      "Check component and catalog compatibility with this kind before reuse; preserve native ids and relationships. Validate reference support rather than inventing ref fields.",
    ],
    example:
      'diagram: "2"\nkind: sequence\ntitle: "Untitled sequence"\ndescription: Who talks to whom, in order. Add participants and messages.\nparticipants:\n  - { id: a, title: Participant A, type: actor }\n  - { id: b, title: Participant B }\nmessages:\n  - a -> b: Hello\n',
  },
  erd: {
    schemaVersion: "2",
    rules: [
      "Relations accept protocol, protocolRef: catalog/<vendor>/<entry> or ws/<path>, and secure independently of label, cardinality and identifying.",
      'Start with diagram: "2" and kind: erd. Pass schemaVersion "2" when validating or saving.',
      "Use entities with unique names and columns, and relations between entity.column endpoints. Column shorthand supports pk and fk. Do not use architecture nodes/flows.",
      "An entity takes ref: catalog/<vendor>/<entry> (its card and, when no title is written, its title) or ref: ws/<path> (opens that diagram from the table; with expand: true it is drawn read-only in a frame below the columns). Columns are never supplied by a reference; write them.",
      "Check component and catalog compatibility with this kind before reuse; preserve native ids and relationships. Validate reference support rather than inventing ref fields.",
    ],
    example:
      'diagram: "2"\nkind: erd\ntitle: "Untitled data model"\ndescription: Tables, their columns and how they refer to each other.\nentities:\n  - name: customers\n    columns: [id int pk, name text]\n  - name: orders\n    columns: [id int pk, customer_id int fk, ordered_at timestamp]\nrelations:\n  - orders.customer_id -> customers.id\n',
  },
  tree: {
    schemaVersion: "2",
    rules: [
      "A child node accepts protocol, protocolRef: catalog/<vendor>/<entry> or ws/<path>, and secure alongside linkLabel for its incoming connection; roots reject them. Cross links accept the same protocol fields.",
      'Start with diagram: "2" and kind: tree. Pass schemaVersion "2" when validating or saving.',
      "Use nodes with title and nested children for a hierarchy; child strings are shorthand leaf titles. Do not invent architecture flows.",
      // DG-116.
      "A node with ref: ws/<path> opens that diagram; with expand: true it is drawn read-only in a frame inside the node.",
      "Check component and catalog compatibility with this kind before reuse; preserve native ids and relationships. Validate reference support rather than inventing ref fields.",
    ],
    example:
      'diagram: "2"\nkind: tree\ntitle: "Untitled tree"\ndescription: A hierarchy, one level under the next. Add children under any node.\nnodes:\n  - title: Root\n    children:\n      - First branch\n      - Second branch\n',
  },
  // DG-174: the flat illustration; docs/dialect-v2.md section 14.
  illustration: {
    schemaVersion: "2",
    rules: [
      'Start with diagram: "2", kind: illustration and projection: flat (a 2D figure placed from elements), projection: iso (an isometric one), or a free drawing (svg, below). Pass schemaVersion "2" when validating or saving.',
      "Place every element yourself: at: [x, y] in pixels on the 8 px grid (an off-grid value is a warning naming the nearest grid point). Nothing is laid out automatically.",
      "Under projection: iso, at is a cell [col, row, level] in whole numbers: col runs down-right, row down-left, level up (cell 32 px, level 16 px; no arithmetic). Level is the height an element stands on: a prop on a slab at level 0 also takes level 0. Sizes are whole cells: [w, d] footprints, a screen [w cells, h levels], a cube one number; radius, thickness in cells, height and stack gap in levels. A leader's to is a cell; [col+k, row-k, same level] runs straight right. Depth order is computed. region is refused (use a slab); arrows run along the iso axes and need the two footprints apart, or one above the other.",
      "elements take type tile, caption, badge, region, slab, stack (layers), card, screen, cube, cylinder, disc-stack, hexagon, ring (segments), label or leader; iso adds block (a solid box: size [w, d], height, rounded), panel (an upright board: size [w cells, h levels], facing left|right, lift), pipe (path: two or more cells, each leg along one axis; no at) and cone (radius, top, height). Each type reads only its own keys. arrows join shape elements: a -> b, a <- b, a <-> b, or { from, to, label, line: solid|double|dashed|dotted, head, route }.",
      "A tile takes label and icon, or ref: catalog/<vendor>/<entry> for both, and art: design/<slug>, catalog/illustration-primitives/<slug> or ws/<id> for a drawing. Mark at most one element emphasis: subject. Colours and line weights come from the brand tokens; there is no colour or stroke key.",
      'Whitepaper line figures (DG-179): a tile with frame: none and label: "" is its icon alone filling its box (the bare line icon a whitepaper draws; 96x48 for a row of three); a card or hexagon with fill: accent, accent-2 or ink is a solid box whose text is drawn in paper, and a caption placed inside a paper card on a dark figure keeps the ink colour. A caption or label takes strong: true (bold) and small: true (the note size), and width wraps it; a leader takes width too. A ring with line: dashed is a lifecycle wheel: each segment a dashed arc ending in an arrowhead, its icon on the ring and its label beyond. ' +
        guidance(
          "illustration.iconRule",
          "Icons are {set}/<name>, an icon of the organization's illustration icon set; an icon with <use> references converts too.",
          { set: iconSetInText },
        ),
      "Figures for a document: keep the drawing compact (a 352 px wide sheet fits a column; 560 px a page width), because the document scales the whole figure to its width and small labels shrink with it. Check the figure in the document's page view, not only on the canvas.",
      "Iso face details (DG-182): block, slab, cube take details: { top, left, right } (cylinder top only), a panel a list on its front. Each detail is one preset: text [u, v, w] (lines), bars [u, v, w, h] (values), spark [u, v, w, h] (values), grille [u, v, w, h] (pitch), ports [u, v] (count, pitch, r), led [u, v] (r), screen [u, v, w, h], or icon with at [u, v] and size. u, v are whole pixels on the face; the only colour choice is accent. A detail outside its face is a warning and is drawn where written.",
      "Iso scene: a root scene: { grid, float, plinth } draws the floor grid, then the whole figure as one floating group. grid and float default to true; there is no plinth unless the file asks: plinth: true fits one under the figure, or { at, size, height } places it (its at level is its top). Under flat, scene is an error.",
      "Story steps target an element id, an arrow id, or <element>#<part> for a stack layer or ring segment.",
      "Free drawing (DG-183; drawingExample): instead of elements, write the whole figure yourself as svg: | (one <svg> with a viewBox) and document its parts in parts: { <data-part id>: { title, documentation } } (documentation is Markdown, shown on hover). svg is never combined with elements, arrows or scene. Story targets, callouts and notes then name data-part ids of the drawing; a step also lights the parts drawn inside the one it names.",
      "Drawing rules: paint with the brand colours var(--ink|ink-faint|paper|wash|shade|accent|accent-2) so the figure follows the light and dark theme (a literal colour is accepted but never changes with the theme); shapes, paths, text, groups, defs, gradients, markers and use; data-part (a letter then up to 63 letters, digits, _ or -), data-hover (lift|tint|glow|float|none) and data-role. No script, event attributes, links, images, foreignObject, external or data: URLs, or set. A refused drawing is one bad-svg error whose line and column point at the place in the YAML where the check stopped; fix it there and validate again.",
      'Motion: data-motion="draw" draws a line on at load, "flow" runs dashes along it, "pulse" pulses a light; combine as "draw flow". Your own motion: animate, animateTransform and animateMotion (with mpath to a local path) over shapes, colours, opacity and transforms; one <style> with @keyframes and rules on element names, #id, [data-part=x], descendant and :hover selectors, every animation naming a keyframe in that sheet. All motion stops for readers who ask for reduced motion and in print, so the figure must read without it.',
    ],
    drawingExample:
      'diagram: "2"\nkind: illustration\ntitle: Event pipeline\ndescription: Events flow from the sources into the processor, whose light pulses while it runs.\nsvg: |\n  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 160">\n    <g data-part="sources" data-hover="lift">\n      <rect x="16" y="40" width="112" height="80" rx="8" fill="var(--paper)" stroke="var(--ink)"/>\n      <text x="72" y="84" text-anchor="middle" font-size="14" fill="var(--ink)">Sources</text>\n    </g>\n    <path data-part="stream" data-motion="draw flow" d="M128 80 H256" stroke="var(--accent)" stroke-width="1.5" stroke-dasharray="6 6" fill="none"/>\n    <g data-part="processor" data-hover="glow">\n      <rect x="256" y="40" width="128" height="80" rx="8" fill="var(--wash)" stroke="var(--ink)"/>\n      <circle data-part="status" data-motion="pulse" cx="368" cy="56" r="5" fill="var(--accent)"/>\n      <text x="320" y="84" text-anchor="middle" font-size="14" fill="var(--ink)">Processor</text>\n    </g>\n  </svg>\nparts:\n  sources: { title: Sources, documentation: Applications emit **change events**. }\n  stream: { title: Event stream }\n  processor: { title: Processor, documentation: Filters and joins events as they arrive. }\n  status: { title: Running }\nstory:\n  steps:\n    - { title: Capture, targets: [sources, stream] }\n    - title: Process\n      targets: [processor]\n      callouts: [{ at: status, text: Pulses while events flow. }]\n',
    example:
      'diagram: "2"\nkind: illustration\nprojection: flat\ntitle: "Untitled illustration"\ndescription: A hub feeding two consumers.\nelements:\n  - { id: hub, type: tile, label: Hub,' +
      illustrationIconField("analytics", (icon) => ` icon: ${icon},`) +
      " at: [176, 0], emphasis: subject }\n  - { id: left, type: tile, label: Reports," +
      illustrationIconField("chart", (icon) => ` icon: ${icon},`) +
      " at: [0, 160] }\n  - { id: right, type: tile, label: Apps," +
      illustrationIconField("apps", (icon) => ` icon: ${icon},`) +
      " at: [352, 160] }\narrows:\n  - hub -> left\n  - hub -> right\n",
  },
});

/** Example arguments except owner-selected destination and title. Catalog YAML is not diagram YAML. */
export const CATALOG_AUTHORING_EXAMPLE = Object.freeze({
  kind: "catalog-entry",
  schemaVersion: "1",
  catalogSource: {
    format: "atlas-catalog-v1",
    role: "parts",
    vendor: "custom",
  },
  yaml: "api-service:\n  name: API service\n  icon: lucide/box\n  kind: service\n  description: A service exposing an application API.\n  aliases: [API endpoint]\n",
});

export const HOSTED_AUTHORING_RULES = [
  "Live browser: diagram tools return canvasUrl (the drawing) and viewUrl (the editor); session_get returns appBaseUrl. Open canvasUrl right after creation and before editing; keep the browser visible and inspect each save. Never guess an address or put API keys in URLs; browser sign-in is separate. No browser: check saves with diagram_render (a layout sketch, not the app's picture) and report the visual check as pending.",
  "For reuse, start with component_list (no YAML: catalog link, usableIn, published or draft, publicationId); if complete is false, also enumerate document_list (mine, shared-drafts) and library_list. Read plausible candidates in full (diagram_read or published_read) before catalog entries. Use catalog_read when offered. If a discovery tool is unavailable, report incomplete checks; never claim there are no reusable assets.",
  "Catalog search coverage: follow catalog_read nextOffset with its revision until complete; on conflict restart from offset zero and deduplicate. problemCount > 0 means some sources may be missing or invalid, and metadataTruncated means a candidate lacks full evidence. Report those limitations; never infer no match or recommend a truncated candidate without adequate evidence.",
  'Exact reference pins: for a component use {kind:"diagram", reference:"ws/<name>", source:{type:"revision", documentId, revisionId}} or source:{type:"publication", publicationId}. For a catalog entry use {kind:"catalog", reference:"catalog/<vendor>/<slug>", sources:[{descriptor:{format:"atlas-catalog-v1", role:"vendor" or "parts", vendor:"<vendor>"}, source:{type:"revision", documentId, revisionId} or {type:"publication", publicationId}}]}. Retain every required source, including hierarchy where applicable; read descriptors from source documents, never invent IDs. sources:[] is only for an entry resolved from the tenant built-in base, not an authored catalog document.',
  // DG-256: AUTHORING_RULES already says which custom concepts to propose
  // and never to publish implicitly; stated once there, the room goes to the
  // products step of the reuse order under the 20,000-character budget.
  'For selected entries, inspect existing catalog-entry documents before choosing a new source. Update an existing source with diagram_write and fresh etag/expectedRevisionId when its vendor/role is already registered; otherwise diagram_create with kind:"catalog-entry", schemaVersion:"1", a writable folderId and title, and catalogSource:{format:"atlas-catalog-v1", role:"parts", vendor:"custom"} (or the selected vendor). Parts YAML maps slugs to metadata including a known icon; vendor YAML uses role:"vendor" and can define a generic kind. The catalogAuthoringExample of guide verb write illustrates valid parts YAML. Catalog YAML has no diagram: key; create/write validates it, not the diagram validator. Handle validation failure or unavailable access without claiming a successful entry. This creates a governed catalog source, not a direct edit to the tenant-wide base catalog. Keep its exact revision/publication pins.',
  "Reconciliation: avoid workspace_tree and personal_get because first use can create the Personal area. Enumerate all document_list views and library_list pages, deduplicate document ids, inspect every accessible diagram, and report scanned, proposed, unchanged and unreadable counts. workspace_tree is bounded; continue all cursors, including empty pages with a continuation. On invalid-cursor restart discovery and deduplicate. Never infer hidden names or counts. Review is read-only; selected changes use a fresh diagram_read etag and expectedRevisionId, retaining existing dependencySelections and author overrides.",
].join("\n");
