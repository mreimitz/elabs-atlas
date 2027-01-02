import { createHash } from "node:crypto";
import { ASSET_KINDS } from "../asset-kinds.mjs";
import { HOSTED_KINDS } from "./kind-guide.mjs";
import { MCP_BODY_BYTES } from "./transport.mjs";
import { inputObject } from "./schemas.mjs";

// DG-343 (client answers, generic retry keys) to 4.10.0, DG-371 (scene durations) to 4.11.0,
// DG-463 to DG-466 (story_template_schema) to 4.12.0, DG-467 and DG-468 (diagram embed frames,
// canvas none, one frame per embed) to 4.13.0, DG-469 (document_write repin) to 4.14.0,
// DG-471 (illustration_build line profile atlas-line/1, hero and dense) to 4.15.0, DG-477 (a
// folder's document_list and library_list pages A to Z by title) to 4.16.0, DG-472
// (illustration_build, _validate and _preview take an atlas-figure/1 model) to 4.17.0, DG-487
// (activity verb recent with kind and by) to 4.18.0, DG-488 (inbox verbs needs and since, the
// Home reads) to 4.19.0, DG-481 (find search ranked, with each item's match, facts and
// evidence, a stage and a hint) to 4.20.0, DG-504 (folder_create, comment_create, comment_reply
// and story's creates pass their idempotencyKey to the service the HTTP route keys) to 4.21.0, DG-508 (workspace_tree, personal_get,
// folder_list, folder_get and document_list carry each item's sharing summary) to 4.22.0,
// DG-507 (admin_users_list and admin_user_get carry the stored sign-in address) to 4.23.0,
// DG-506 (folder_access_get and asset_access_get list inherited and generalAccess;
// folder_access_set takes generalAccess) to 4.24.0,
// DG-499 (admin_audit_list, the audit record export) to 4.25.0,
// DG-502 (the inbox since read's folder-shared rows, a project-update's stage and
// a product-update's headline; the needs read's template step) to 4.26.0,
// DG-493 (inbox verbs pins and set-pins, the person's own pins on Home) to 4.27.0,
// DG-515 (find's reference target) to 4.28.0,
// DG-514 (find's timeline counted before the range, per kind) to 4.29.0,
// DG-494 (admin_home_featured, the Home featured publications) to 4.30.0,
// DG-486 (find's comment hits, `comments: true`) to 4.31.0,
// DG-525 (refusal rule and folder-publication blocker title-too-long) to 4.32.0.
// 4.33.0: independent document-design drafts and the Basic document family.
// 4.34.0: optional native document print roles, sidebar tones and authored contents.
// 4.35.0: DG-533 (the whiteboard facade); 4.36.0: DG-554 (the chart facade);
// 4.37.0: DG-554 (chart contract parts schema and starter, the card starters in create).
// 4.38.0: DG-554 (::chart-asset places a saved chart in a Markdown document).
// 4.39.0: DG-554 (::chart-asset places a saved chart on a story's slide).
// 4.40.0: DG-561, DG-562 (combined charts, more frame texts, a description, two starters).
// 4.41.0: DG-534 (whiteboard write's typed operations and refs, read's select, and
// returnedFromRevisionIds on write and validate).
// 4.42.0: DG-562 (chart write by operations; sizes, column and a step's focus in the chart format).
// 4.43.0: DG-546 (design verbs read and write for every design draft and section design
// owners; find takes the design kinds; proposal_approve refuses a design).
// 4.44.0: DG-571 (the Basic family's document design print roles).
// 4.45.0: folder_publish (at once) and folder_publication_approve leave a new or changed
// story design to a person; folder_publish_preview answers needsPerson.
// 4.46.0: DG-537 (whiteboard write's `place`, and a placement's access state in read).
// 4.47.0: DG-536 (a whiteboard's pictures: media for whiteboards, whiteboard write's `image`,
// reviewBasePublicationId on write and validate).
// 4.48.0: DG-537 (whiteboard write's `resolution`: on `place`, and checked on `update`).
// 4.49.0: DG-558 (a chart step's series and period; the story scene type chart).
// 4.50.0: DG-559 (chart write's data operations; a column's unit, format and formula).
// 4.51.0: DG-545 (shared whiteboard precision operations and their previews).
// 4.52.0: DG-560 (chart read's `as`: "csv"; the chart verb render).
// 4.53.0: DG-560 (a chart's picture link opens with the API key; the render summary says so).
// 4.54.0: DG-574 (chart create's parentDocumentId; chart verbs local-copy and move-to-library).
// 4.55.0: charts and whiteboards in the shared tools (chart write's reviewBasePublicationId; activity recent by kind chart or whiteboard).
// 4.56.0: DG-556 (chart write's marks, emphasis and window operations; the chart format's window and textAt).
// 4.57.0: DG-535 (whiteboard operations ink and erase; whiteboard write saves a new review base).
// 4.58.0: DG-547 (theme packages in the design and proposal tools).
// 4.59.0: DG-557 (donut and key-figure charts are drawn; a chart design's shares).
// 4.60.0: DG-538 (whiteboard operations layout and cell, cell on place and image, keepContent on remove).
// 4.61.0: DG-557 (chart design orientation, diverging and axes.y.zero; text only, no argument).
// 4.62.0: DG-548 (a design starts empty or as a copy: newStoryDesign, newPackage, asNew).
// 4.63.0: DG-557 (the chart form scale and its starter; waterfall direction and order, missing values of lines).
// 4.66.0: DG-541 (whiteboard verbs restore and link with fromRevisionId and ids; part on activity used-in).
// 4.67.0: DG-539 (whiteboard read answers each step's caption and camera; a story scene of type whiteboard).
// 4.68.0: DG-552 (design verbs preview and samples: a draft on real work, the documents it is tried out on).
// 4.69.0: DG-552 V4 (preview lists the picture addresses a personal API key now opens; owner 2026-12-18).
// 4.70.0: DG-540 (::whiteboard in documents: find writes its line, document_read answers each board embed's scope, view, resolved revision and access).
// 4.71.0: DG-549 (design verbs font-list, font-add and font-retire: a theme's own font files).
// 4.72.0: DG-570 (find and folder listings leave approved design drafts out; trash refuses a draft under an open proposal).
// 4.73.0: DG-542 (whiteboard verb copy: a board into the caller's Personal area with its pictures and own charts).
// 4.74.0: DG-581 (a document design zone takes on: closing, the closing band; design tools accept, return and preview it).
// 4.75.0: DG-557 (history entries that Atlas wrote itself: converted).
// 4.77.0: DG-542 (whiteboard verbs render and export: a PNG of a scope or an ordered PDF as a 5-minute private link).
// 4.65.0: DG-551 (design verbs upload-links, bundle-import and bundle-export; packageDraftId on draft; JPEG and WebP artwork with a kind).
// 4.64.0: DG-536 (whiteboard operation stickies, crop on image; 60 MB of pictures on a board).
// 4.78.0: DG-563 (chart panels, targets and two-colour fill; operation setPanels; headlineSuggestions on read).
// 4.79.0: DG-326 (a document publication answers approved: the document design and theme package versions its approval recorded).
// 4.80.0: DG-564 (the chart form table-with-small-charts, its starter and the chart key table; operation setTable).
// 4.81.0: DG-566 (the chart key map of a filled map and operation setMap; contract lists filled-map as later until border layers ship).
// 5.0.0: DG-596 (breaking: chart addColumn and setColumn refuse an old chart formula, old-formula-syntax with the converted formula in suggestion; the chart contract's formulaFunctions lists the formula language's names; guide verb formulas; :calc warnings in document, story and whiteboard answers; whiteboard insert's name).
// 5.2.0: DG-566 (border layers ship; contract lists filled-map as buildable with its starter).
// 5.4.0: DG-326 (a package proposal's packageMembers and design impact's members carry title, each design document's title).
// 5.5.0: DG-584 (tables: kind table in diagram_create and the document tools, document_copy rows, the table tool describe/read/write, find rows, comment_create part row, guide topic tables).
// 5.6.0: DG-565 (charts: the form driver-tree, the chart key tree, chart write operation setTree, the diagnostic bad-tree and the check tree-adds-up).
// 5.7.0: DG-565 part B (charts: the emphasis rule largest-driver, the placeholders driver.name, driver.effect and driver.top, the diagnostic rule-needs-tree).
// 5.8.0: DG-542 (whiteboard copy with ids: a frame or some objects onto a board, by the paste's rules).
// 5.10.0: DG-565 part C (charts: the walkthrough step key open, which names the driver-tree items a step opens; setStep and addStep take it).
// 5.11.0: DG-475 (stories: a story step drives an illustration's live figure; slides embed a figure by reference).
// 5.12.0: DG-565 part D (charts: the forms flow, tree and network drawn, their starters, the check links-drawn).
// 5.14.0: DG-476 (illustrations: style and hero on illustration_build, illustration_validate and illustration_preview with a figure; the answer's display, styleDrawn and note).
// 5.15.0: DG-491 (inbox verb setup: Home's setup facts; hiding the list stays out of MCP).
// 5.16.0: DG-227 (story verbs template-panel, template-migration, publication-contract, proposal-contract, template-review and review-stories: DG-228's template version operations).
// 5.17.0: DG-543 (whiteboard read of a board retired by a merge answers the board it went into, with mergedFrom).
// 5.18.0: DG-229 slice 1 (comment_create, comment_reattach and comment_list take the story anchors slide, scene and connection, rect with a slide, and element on a slide; refusal comment-on-source).
// 5.19.0: DG-150 slice 2 (inbox settings and set-settings carry email (off, each, daily) and emailAvailable).
// 5.20.0: DG-343 2c (guide verb write kind story serves its operations as part "operations").
// 5.21.0: DG-594 (tables: the table verbs history, a row's changes, and restore, a cell, a row or the table at a moment, with dryRun answering what changes).
// 5.22.0: DG-343 2a (diagram_render takes picture, width and theme: a saved diagram drawn by the render service, answered as a short-lived link for the person's signed-in browser).
// 5.23.0: DG-294 S3 (story verb used-by: getStoryConsumers, the stories that use a story's shared sections; the planned list is empty).
// 5.24.0: DG-567 (exclusion whiteboard-combine; proposal reconcile of a whiteboard refused with rule whiteboard-combine).
// 5.25.0: DG-613 S4 (find verb parts gives a story's scenes and routes another story may show live their link; the story guide inserts one with insertSectionInstance).
// 5.26.0: DG-603 (design read part overview: a design system overview, or the list of them).
// 5.27.0: DG-622 (story setSceneEntry open: a demo scene opens in a new tab).
// 5.28.0: DG-604 (design read parts colours and type: a design system's Colours and Type parts).
// 5.29.0: DG-626 (an insertSectionInstance source may say its kind, section, scene or route; story verb write fills it from a readable link of another story, so the preview names a scene or route of another story).
// 5.30.0: DG-585 (people verb table: the people a person cell can name, searchTablePeople).
// 5.31.0: DG-605 (design read parts artwork and logos; artwork carries usage, author and colours).
// 5.32.0: DG-615 S5 (table verb erase: rows for good with their changes, link entries and comments, dryRun answering counts, erasure-off while switched off).
// 5.33.0: DG-606 (design read parts slides, documents and diagrams).
// 5.34.0: DG-623 (design read parts slides and documents count usage: slides per layout, stories and documents per design, theme per story design).
// 5.35.0: DG-583 (formula columns: the table verbs define, a column added or changed with a formula written with labels and a dryRun sample, and query, count, sum and groups; read and describe answer unsortableColumns and formulas; hidden-source and too-large-to-sort).
// 5.36.0: DG-557 slice B0: document_block_put refuses kind chart, a new chart is a chart asset placed with ::chart-asset.
// 5.37.0: DG-585 (table verbs read and query answer people, the names of the person ids in a page's person cells or a person groupBy's groups).
// 5.38.0: DG-585 (table define: add, change, remove and hide columns and views; a removed column's key is never used again; read answers a view's group and hidden).
// 5.39.0: DG-615 milestone 3 (table verbs my-answers and erase-my-answers: your own form answers, erased for good with dryRun counts, not-own-answer, erasure-off while switched off).
// 5.40.0: DG-611 (design publish, folder-get, folder-set, folder-clear and draft folderId; DG-611-c folder-get counts, draft basedOn and asNew folderId, design system usage.chosen, folder_list and document_list design).
// 5.41.0: DG-607 (design read parts usage and design-md).
// 5.42.0: DG-608 (design verb draft takes colours by role; verb impact takes documentId, a draft's counts before it is proposed).
// 5.43.0: DG-609 (design verb import: a design system from DESIGN.md, PowerPoint or PDF; read without part answers a package's checks; confirming stays in the browser).
// 5.44.0: DG-585 (table define: addColumn takes after, the column the new one goes right after).
// 5.44.0 (placeholder; the lander sets the real number): DG-585 parity (table write add.position is the decimal string read answers, a plain number still taken).
// 5.45.0: DG-585 (table write: set takes after, a row id or null for the top, and moves the row in the table's own order; cells optional when after is given). Placeholder: the real number is set at landing.
// 5.46.0: DG-628, design export formats css, tokens-json, brand-pack and import tokens-json
// 5.47.0: DG-629 (a copied design system draft records its source: design verb draft and read answer copiedFromPublicationId, and draft colours with asNew report was against it).
// 5.48.0: DG-585 "is me" (table read and query filters take "@me" on a person column with is or is-not: the person calling; API contract 1.142.0).
// 5.49.0: DG-585 (table define: moveColumn {key, after} and setColumn width, the grid's column order and widths saved for everyone).
// 5.50.0 (API contract 1.144.0): DG-585 gap G1 (table verb read takes ids, just those rows, alone, at most 100).
// 5.51.0 (API contract 1.145.0): table write op undelete (deleted rows back by id with the same ids, cells and positions, all or none, not-deleted with a reason per refused id).
// 5.52.0 (API contract 1.147.0): DG-610 (design verb brand-settings reads the workspace brand settings; changing them stays in the browser, owner decision 2026-12-20).
// 5.53.0 (API contract 1.148.0): DG-589 (table verb changes: what changed since a read and who is in the table; describe answers here and rowsRight).
// 5.56.0 (API contract 1.151.0): DG-588 (proposal_submit takes rows, sourceAnswers and dryRun for a table into Public, proposal_get answers table, define takes setRights, describe answers hiddenInPublic and fixedSince).
// 5.57.0 (API contract 1.152.0): DG-588 (a workbook goes to Public as one: proposal_submit's dryRun, rows and sourceAnswers take it, and proposal_get's table counts its tables).
// 5.58.0 (API contract 1.154.0): DG-557 (document_read and document_read_flattened answer an earlier version of a converted document with its charts converted).
// 5.59.0 (API contract 1.155.0): DG-591 (document_copy rows "with" and workbook save-template rows "examples" refuse rows-copy-not-allowed when the person may read the rows but not download the table).
// 5.60.0 (API contract 1.156.0): DG-610 (the brand rules hold for folder publications, moves into Public and a Public folder's design system; rules public-move-refused and public-move-trashed).
// 5.61.0 (API contract 1.157.0): DG-611 (document_read, diagram_read and story read answer document.design with its source).
// 5.62.0 (API contract 1.158.0): DG-593 (folder_publish_preview and folder_publish answer the blocker holds-tables for charts that have or read a table, and for what shows such a chart).
// 5.63.0 (API contract 1.159.0): DG-610 (a brand refusal of one asset carries brandRefusal: the asset, its design system, the setting and its colour values).
// 5.64.0 (API contract 1.160.0): DG-652 (design verb import: a PowerPoint also brings its slide layouts; the report counts them as brought.layouts).
// 5.65.0 (API contract 1.161.0): DG-557 (story verb create takes templateDocumentId; a document made from a template gets its own copies of the template's charts).
// 5.66.0 (API contract 1.162.0): DG-593 (diagram_move preview carries opensDrafts when a move opens the mover's own unpublished drafts to others).
// 5.67.0 (API contract 1.163.0): DG-610 (proposal_submit takes redraw; proposal_get, proposal_review and proposal_merge answer the design the Public copy is redrawn with; proposal_merge answers publishedTextDigest and proposal_approve takes it).
// 5.68.0 (API contract 1.164.0): DG-590, DG-593 (my answers say how long a deleted one is kept, publish plans carry notes).
// 5.69.0 (API contract 1.165.0): DG-591 (download plans, the download switch and the erased count).
// 5.70.0 (API contract 1.166.0): DG-593 (a copied table's day on the publish plan).
// 5.71.0 (API contract 1.167.0): DG-557, DG-592 (the charts an approval publishes; table imports sent in parts).
// 5.72.0 (API contract 1.168.0): DG-593 (a Person column that changes type writes names, never ids).
// 5.73.0 (API contract 1.170.0): DG-593 (a folder publication's blocker says when publishing the file on its own is refused too; the chart tool reads the rows of a chart's table).
// 5.74.0 (API contract 1.171.0): DG-590, DG-593, DG-610 (the server stores forms, a chart save says when it stayed a draft, a diagram may say brand: off).
// 5.75.0 (API contract 1.172.0): DG-610 (custom colours only off brand, in diagrams and stories).
// 5.76.0 (API contract 1.173.0): DG-590, DG-592, DG-610 (form answers in a table, the tool spreadsheet, colours for a box).
// 5.77.0 (API contract 1.174.0): DG-592 and DG-593 (every table of a large import, a question before a table charts read is trashed).
export const MCP_CONTRACT_VERSION = "5.77.0";
export const AUTHORING_CAPABILITIES_VERSION = "1.0.0";
const categories = ["tool", "kind", "schema", "recipe", "profile", "playback"];
const identifier = { type: "string", minLength: 1, maxLength: 128 };
export const CAPABILITY_REQUIREMENT_SCHEMA = inputObject(
  {
    category: { type: "string", enum: categories },
    id: identifier,
    version: identifier,
  },
  ["category", "id", "version"],
);
const knownUnavailable = new Set([
  "tool:illustration_build",
  "schema:diagram",
  ...HOSTED_KINDS.map(({ kind }) => `kind:${kind}`),
  ...["doc", "component", "catalog-entry", "project", "product"].flatMap(
    (kind) => [`kind:${kind}`, `schema:${kind}`],
  ),
  "kind:story",
  "recipe:illustration",
  "profile:illustration-builder",
  "playback:illustration-steps",
  "playback:story-scenes",
]);
const hash = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** Exact versions only: a missing or newer version never implies compatibility. */
export function checkAuthoringRequirements(capabilities, requirements = []) {
  const checks = requirements.map(({ category, id, version }) => {
    const entry = capabilities.entries.find(
      (item) => item.category === category && item.id === id,
    );
    const status = entry
      ? entry.versions.includes(version)
        ? "supported"
        : "mismatch"
      : knownUnavailable.has(`${category}:${id}`)
        ? "unavailable"
        : "unknown";
    return {
      category,
      id,
      version,
      status,
      supportedVersions: entry?.versions ?? [],
      ...(status === "supported"
        ? {}
        : {
            advice: entry
              ? "Use a listed supported version, or upgrade the server and rediscover before mutation."
              : "Do not mutate for this requirement. Rediscover after upgrading to an implementation that advertises it.",
          }),
    };
  });
  return {
    canProceed:
      capabilities.contractVersion === AUTHORING_CAPABILITIES_VERSION &&
      checks.every(({ status }) => status === "supported"),
    checks,
  };
}

/** Public implementation metadata only; never inspect an actor, resource or permission. */
export function describeAuthoringCapabilities(tools) {
  const entries = [];
  const names = new Set();
  const add = (category, id, versions, operations) => {
    const existing = entries.find(
      (entry) => entry.category === category && entry.id === id,
    );
    if (existing) {
      if (
        JSON.stringify([...existing.versions].sort()) !==
        JSON.stringify([...versions].sort())
      )
        throw new Error("Conflicting authoring capability versions.");
      existing.operations = [
        ...new Set([...existing.operations, ...operations]),
      ].sort();
      return;
    }
    entries.push({
      category,
      id,
      versions,
      operations: [...new Set(operations)].sort(),
    });
  };
  for (const tool of tools) {
    if (typeof tool.run !== "function" || names.has(tool.name))
      throw new Error(
        "Authoring capabilities require unique registered handlers.",
      );
    names.add(tool.name);
    add("tool", tool.name, [MCP_CONTRACT_VERSION], [tool.name]);
  }
  const has = (...required) => required.every((name) => names.has(name));
  const schemaKinds =
    tools.find(({ name }) => name === "spec_schema")?.inputSchema.properties
      .kind.enum ?? [];
  if (has("spec_schema", "spec_validate")) {
    add("schema", "diagram", ["1", "2"], ["spec_schema", "spec_validate"]);
    for (const { kind } of HOSTED_KINDS.filter(
      ({ implemented }) => implemented,
    ))
      if (schemaKinds.includes(kind))
        add("kind", kind, kind === "architecture" ? ["1", "2"] : ["2"], [
          "spec_schema",
          "spec_validate",
        ]);
  }
  for (const [id, operations] of [
    ["doc", ["document_create", "document_write", "document_validate"]],
    ["component", ["component_create"]],
    ["catalog-entry", ["catalog_update"]],
    ["project", ["project_create", "project_set"]],
    ["product", ["product_create"]],
  ]) {
    if (!has(...operations)) continue;
    const asset = ASSET_KINDS.find((item) => item.id === id);
    const versions = asset.schemaVersion ? [asset.schemaVersion] : ["1"];
    add("kind", id, versions, operations);
    add("schema", id, versions, operations);
  }
  // Extension seam: attach reviewed, versioned metadata to the actual handler.
  // No external registry or feature flag can advertise an absent operation.
  for (const tool of tools) {
    for (const extension of tool.authoringCapabilities ?? []) {
      const versions = extension?.versions ?? [extension?.version];
      const validIdentifier = (value) =>
        typeof value === "string" && value.length > 0 && value.length <= 128;
      if (
        !extension ||
        Object.keys(extension).some(
          (key) => !["category", "id", "version", "versions"].includes(key),
        ) ||
        !categories.includes(extension.category) ||
        extension.category === "tool" ||
        !validIdentifier(extension.id) ||
        Object.hasOwn(extension, "version") ===
          Object.hasOwn(extension, "versions") ||
        !Array.isArray(versions) ||
        versions.length === 0 ||
        versions.length > 64 ||
        !versions.every(validIdentifier) ||
        new Set(versions).size !== versions.length
      )
        throw new Error("Invalid authoring capability extension.");
      add(extension.category, extension.id, [...versions].sort(), [tool.name]);
    }
  }
  entries.sort((a, b) =>
    `${a.category}:${a.id}`.localeCompare(`${b.category}:${b.id}`),
  );
  return {
    contractVersion: AUTHORING_CAPABILITIES_VERSION,
    toolContractVersion: MCP_CONTRACT_VERSION,
    authorization: "per-call",
    compatibility: {
      policy: "exact-listed-versions",
      minimum: "1.0.0",
      maximum: "1.0.0",
    },
    entries,
    operations: tools
      .map(({ name, write, maxBodyBytes, cost, inputSchema }) => ({
        name,
        version: MCP_CONTRACT_VERSION,
        write: write === true,
        maxBodyBytes,
        cost,
        inputSchemaHash: hash(inputSchema),
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    limits: {
      requestBytes: MCP_BODY_BYTES,
      // DG-313: image_create's picture limits, when it is offered.
      ...imageCreateLimits(tools),
    },
    assetLimits: ASSET_KINDS.filter(
      ({ id }) =>
        entries.some((entry) => entry.category === "kind" && entry.id === id) ||
        (id === "diagram" && has("spec_validate", "spec_schema")),
    ).map(({ id, maxBytes }) => ({ kind: id, sourceBytes: maxBytes })),
    unavailable: [...knownUnavailable].filter(
      (key) =>
        !entries.some((entry) => `${entry.category}:${entry.id}` === key),
    ),
    guide: { tool: "guide", version: MCP_CONTRACT_VERSION },
  };
}

/** image_create's limits (image-tools.mjs), or nothing without the tool. */
function imageCreateLimits(tools) {
  const limits = tools.find(({ name }) => name === "image_create")?.limits;
  return limits
    ? { imageCreate: { ...limits, contentTypes: [...limits.contentTypes] } }
    : {};
}

/** Older server: only carry its exact listed input schemas; infer no versions/features. */
export function legacyAuthoringCapabilities(listedTools = []) {
  return {
    contractVersion: null,
    authorization: "per-call",
    entries: [],
    operations: listedTools
      .filter(
        (tool) =>
          typeof tool?.name === "string" && tool.inputSchema?.type === "object",
      )
      .map(({ name, inputSchema }) => ({
        name,
        inputSchema: structuredClone(inputSchema),
      })),
    canProceed: false,
    advice:
      "Versioned authoring is unverified. Read the listed guidance and schema tools if present; validate against those exact schemas. Upgrade for workflows requiring versioned capabilities. Never infer recipes or playback from tool names.",
  };
}

export function authoringCapabilitiesTool({ tool, tools }) {
  return tool({
    name: "authoring_capabilities",
    whenNot: "a kind's rules; use guide.",
    errors: ["invalid-request"],
    result:
      "Versioned implementation metadata, exact compatibility checks and limits; see [contract](authoring-capabilities.md)",
    operation: "Static; authentication only, no permission grant",
    example: {},
    title: "Authoring capabilities",
    description:
      "Discover this deployment's implemented authoring operations, exact compatible versions and limits before mutation. This is not a permission grant. Unknown, unavailable or mismatched requirements must stop the client before mutation. Read guide for authoring instructions.",
    properties: {
      contractVersion: {
        type: "string",
        minLength: 1,
        maxLength: 128,
        description: "Required capability contract version; currently 1.0.0.",
      },
      required: {
        type: "array",
        maxItems: 64,
        items: CAPABILITY_REQUIREMENT_SCHEMA,
        description:
          "Exact versions required before mutation; every requirement must be supported.",
      },
    },
    run: ({ args }) => {
      const capabilities = describeAuthoringCapabilities(tools);
      const compatibility = checkAuthoringRequirements(
        capabilities,
        args.required,
      );
      if (
        args.contractVersion !== undefined &&
        args.contractVersion !== AUTHORING_CAPABILITIES_VERSION
      )
        return {
          ...capabilities,
          ...compatibility,
          canProceed: false,
          contractStatus: "mismatch",
          advice:
            "Use capability contract 1.0.0 or upgrade the server before mutation.",
        };
      return { ...capabilities, ...compatibility, contractStatus: "supported" };
    },
  });
}
