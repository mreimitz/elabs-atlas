/**
 * The managed asset kinds (DG-136): one frozen registry of what the server
 * treats differently per document kind, so content inspection, size limits,
 * export paths, backup checks and placement read one table instead of their
 * own lists. Pure data: no I/O and no imports, so every module under
 * server/managed may use it.
 *
 * Fields of each entry:
 * - `id`: the kind as stored in `documents.kind` and named by the API contract.
 * - `mediaType`: the media type of a revision's exact source text.
 * - `maxBytes`: the most UTF-8 bytes one revision's source may hold.
 * - `format`: how the content is inspected. `atlas-dialect` is Atlas diagram
 *   YAML, checked by the content engine, whose catalog references are
 *   completed against the catalog; `atlas-catalog` is a catalog source,
 *   validated as a catalog candidate (DG-129); `markdown` is exact UTF-8
 *   Markdown with optional YAML front matter, checked by
 *   document-inspection.mjs without the content engine or the catalog;
 *   `image-descriptor` (DG-145) is the small YAML descriptor of an Image
 *   asset, checked by image-descriptor.mjs without the content engine;
 *   `story` (DG-221, named `presentation` before DG-287) is a story's
 *   Markdown slides, retained
 *   unvalidated until DG-222 wires story-compile.mjs against its
 *   brand template's contract;
 *   `story-template` (DG-221) is a brand template's manifest and
 *   layout parts, retained without validation until its schema exists
 *   (DG-222), so it is never publishable;
 *   `whiteboard` (DG-533) is a whiteboard's YAML source, checked on every
 *   save by src/spec/whiteboard-source.mjs `loadWhiteboard` (its capacity
 *   limits, its IDs never reused across the board's revisions);
 *   `chart` (DG-554) is a chart's YAML source, checked on every save by
 *   src/spec/chart-source.mjs `loadChart` (its capacity limits included);
 *   `table` (DG-584) is a table's definition, YAML (`table: 1`), checked on
 *   every save by src/spec/table-source.mjs `loadTable` and, against the
 *   head it replaces, by content-compatibility.mjs `tableKeyChanges` (a
 *   column's key never changes); its rows live in the row store, never in a
 *   revision;
 *   `workbook` (DG-587) is a workbook's name, purpose and shared choice
 *   lists, YAML (`workbook: 1`), checked on every save by the same
 *   `loadTable`; its tables are documents that belong to it;
 *   `form` (DG-590) is a form's YAML source (`form: 1`), checked on every
 *   save by form-source-check.mjs `checkFormSource`; its answers are rows of
 *   the table it names, never in it;
 *   `design-package` (DG-547) is a theme package's small YAML (its name,
 *   label, version, theme and member designs), checked by
 *   server/managed/design-packages.mjs `validatePackage`.
 * - `catalog`: the kind has catalog behaviour (DG-129): it holds a (role,
 *   vendor) catalog slot, a shared one needs `catalog.write`, its creation
 *   changes catalog policy and it claims its slot only in the Catalog
 *   area (DG-299: the root or any folder below it). Anywhere in its author's Personal area it is their own
 *   version of that catalog file (DG-297: no Personal Catalog folder).
 * - `dependencies`: a revision of the kind may carry dependency pins; when
 *   false, it never carries any.
 * - `references`: where a revision's pins come from. `closure`: the client
 *   names its dependency selections and linked assets, and the pins are the
 *   compiled closure (diagrams, components, catalog entries). `follow`
 *   (DG-137): the server derives one pin per distinct `ws/` reference in the
 *   content on every create and save, and a create or save that names any
 *   dependency selection or linked asset is `invalid-input`. `none`
 *   (DG-145): a revision carries no pins and keeps the linked assets it
 *   inherits (an Image asset's one image object); a save or restore that
 *   names any dependency selection or linked asset is `invalid-input`, and
 *   only the server's own create links the object (a brand template,
 *   `story-template`, is the other `none` kind). The generic create
 *   refuses every `none` kind but a whiteboard (DG-533: a board carries no
 *   pins and is created by the generic create), a chart (DG-554, the
 *   same), a table (DG-584, the same) and a workbook (DG-587, the same), and the story kind by its format (it
 *   follows its references, DG-288): a story is created only by
 *   content-services `createStory` (DG-227: POST /api/v1/stories and the
 *   MCP `story` (verb create)), a brand template by DG-222's create.
 * - `dependencySource`: the source-selection kind under which a revision of
 *   this kind may itself be pinned as a dependency (`diagram`, `catalog`,
 *   `doc`, `image`, `project`, `product`, `story`, DG-554's `chart` (a
 *   document's `::chart-asset`) or DG-539's `whiteboard` (a story's
 *   whiteboard scene)), or null when it can never be pinned.
 * - `schemaVersion`: the fixed schema version a revision of the kind carries,
 *   or null when the version is the dialect version written in the content.
 * - `compare`: how two revisions are compared (`yaml`: exact text diff plus
 *   structural YAML comparison; `text`: the exact text diff only, with
 *   `semanticStatus: "unavailable"` and no YAML parsing; `whiteboard`,
 *   DG-533: as `yaml`, read with the whiteboard read budget
 *   (safe-yaml.mjs `WHITEBOARD_READ_BUDGET`), so a board at its object
 *   limit still compares structurally; `chart`, DG-554: the same for a
 *   chart at its row limit; `table`, DG-584: the same for a definition at
 *   its column and option limits).
 * - `exportRoot` and `exportExtension`: the top-level directory and the file
 *   extension of an exported file of the kind (operator export and backup).
 * - `proposalSlots`: the area slots offered to a proposal of a new
 *   document of the kind (DG-128, DG-129; DG-298: Assets, Templates and
 *   Examples for every ordinary kind; DG-299: the Catalog root for a catalog
 *   entry; DG-323: Design › Story designs for a story design). The server's
 *   own placement rule is wider: a catalog kind goes into any folder of the
 *   Catalog area, any other kind into any Public folder outside its
 *   `refusedSlots`, at any depth below a section, and a Design section takes
 *   a proposal only of a kind that names it here (`folderProposalPlaceable`).
 * - `refusedSlots`: the area slots whose folders, and every folder below
 *   them, refuse the kind (DG-136 owner decision 2026-10-14): a document of
 *   the kind is not created, copied, moved, imported or proposed into a
 *   folder any of whose area slots (the folder's own and its ancestors') is
 *   listed. Public's light rules (DG-298, owner decision 2026-11-01):
 *   Products holds only products and Projects only projects among the
 *   profile kinds, so a product refuses every other section and a project
 *   too; Assets, Templates and Examples take any kind in any structure, and
 *   the Catalog area (DG-299, slot `catalog-root`) refuses the document,
 *   image, story and story-template kinds. No kind
 *   lists a Personal slot: a Personal area takes every kind in every folder
 *   (DG-297, owner decision 2026-11-01).
 * - `refusedOwnSlots` (DG-320): the area slots whose folder itself refuses
 *   the kind while the folders below it may take it: a theme or a document
 *   design is never placed directly in the Design root, only in its own
 *   section below it (or a Personal area). Only the folder's own slot is
 *   matched, never an ancestor's. DG-343 (owner decision 2026-11-12): the
 *   top of Public/Projects takes only a project, so every other kind
 *   refuses `public-projects` as its own slot while the project folders
 *   below it take any kind; a refusal by that slot names its rule
 *   (`OWN_SLOT_RULES`).
 * - `fragments` (DG-221): the parts of a revision another asset may address
 *   and embed (a story's `slide`, `scene`, `section` and `route`, DG-287;
 *   scenes, sections and routes need the story envelope), or null when the
 *   registry declares none; the parts of diagrams and documents keep their
 *   own rules (document-references.mjs).
 * - `flatten` (DG-221): how a flattened read gives a revision as text
 *   (`embeds-resolved`: the source with every embed resolved to text), or
 *   null when the registry declares none; document_read_flattened keeps its
 *   own rule. No reader serves a story's yet (DG-227).
 * - `ownedMedia` (DG-536): a document of the kind owns uploaded pictures (its
 *   Media): the Media operations accept it, and every create and save derives
 *   the revision's linked images from the pictures its source names. Set for
 *   a Markdown document and a whiteboard; absent means false.
 * - `ownedMediaBytes` (DG-536): the most bytes the distinct pictures of one
 *   revision of the kind may have together. They are then counted apart from
 *   the closure byte limit, which still holds for everything else. Absent
 *   means null: the kind's pictures count in the closure like its text. One
 *   picture keeps the upload limit either way.
 *
 * A new kind is one more entry; the consumers stay unchanged unless the kind
 * brings a new `format` or `compare` mode.
 */

// DG-298 (owner decision 2026-11-01): every ordinary kind is offered the
// three open Public sections; none is sorted into a section by kind any more
// (the former Diagrams, Documents and Components sections are ordinary
// folders below Assets).
const OPEN_PROPOSAL_SLOTS = [
  "public-assets",
  "public-templates",
  "public-examples",
];
// The Catalog area (DG-299: its root and every folder below it) takes only
// catalog entries; a refused slot matches the folder's own slot or any
// ancestor's, so the root's slot covers the whole tree.
const CATALOG_ONLY = ["catalog-root"];
// DG-320: a design kind lives only in its own Design section (and a
// Personal area): the Catalog, the whole Public area and the other two
// Design sections refuse it.
const DESIGN_HOME = (home) =>
  [
    "catalog-root",
    "public-root",
    "design-themes",
    "design-stories",
    "design-documents",
  ].filter((slot) => slot !== home);
// DG-320: the Design root itself takes no design kind; its sections do.
const DESIGN_ROOT_ONLY = ["design-root"];
// DG-343 (owner decision 2026-11-12): the top of Public/Projects takes only a
// project, which arrives as its whole folder; every other kind refuses it as
// its own slot, while a project folder below it takes any kind (no
// `refusedSlots` entry, which would reach the folders below).
const PROJECTS_TOP = ["public-projects"];
// DG-298: Public's light rules. A product lives only below Public/Products
// and a project only below Public/Projects; every other Public section
// refuses them (a Personal area takes both, DG-297).
const PROFILE_REFUSALS = (home) =>
  [
    "public-assets",
    "public-templates",
    "public-examples",
    "catalog-root",
    "public-projects",
    "public-products",
  ].filter((slot) => slot !== home);

const ENTRIES = [
  {
    id: "diagram",
    mediaType: "application/yaml",
    maxBytes: 2000000,
    format: "atlas-dialect",
    catalog: false,
    dependencies: true,
    references: "closure",
    dependencySource: "diagram",
    schemaVersion: null,
    compare: "yaml",
    exportRoot: "diagrams",
    exportExtension: ".yaml",
    proposalSlots: OPEN_PROPOSAL_SLOTS,
    refusedSlots: [],
    refusedOwnSlots: PROJECTS_TOP,
    fragments: null,
    flatten: null,
  },
  {
    id: "component",
    mediaType: "application/yaml",
    maxBytes: 2000000,
    format: "atlas-dialect",
    catalog: false,
    dependencies: true,
    references: "closure",
    dependencySource: "diagram",
    schemaVersion: null,
    compare: "yaml",
    exportRoot: "components",
    exportExtension: ".yaml",
    proposalSlots: OPEN_PROPOSAL_SLOTS,
    refusedSlots: [],
    refusedOwnSlots: PROJECTS_TOP,
    fragments: null,
    flatten: null,
  },
  {
    id: "catalog-entry",
    mediaType: "application/yaml",
    maxBytes: 2000000,
    format: "atlas-catalog",
    catalog: true,
    dependencies: true,
    references: "closure",
    dependencySource: "catalog",
    schemaVersion: "1",
    compare: "yaml",
    exportRoot: "catalog",
    exportExtension: ".yaml",
    proposalSlots: ["catalog-root"],
    refusedSlots: [],
    refusedOwnSlots: PROJECTS_TOP,
    fragments: null,
    flatten: null,
  },
  {
    // DG-136: a Markdown document, "Document" in the interface. It lives next
    // to diagrams anywhere but in the Catalog area (DG-298: no Public section
    // is its home by kind).
    id: "doc",
    mediaType: "text/markdown",
    maxBytes: 2000000,
    format: "markdown",
    catalog: false,
    // DG-137: its pins are derived from its ws/ references, and an
    // ::include may pin it.
    dependencies: true,
    references: "follow",
    ownedMedia: true,
    dependencySource: "doc",
    schemaVersion: "1",
    compare: "text",
    exportRoot: "documents",
    exportExtension: ".md",
    proposalSlots: OPEN_PROPOSAL_SLOTS,
    refusedSlots: CATALOG_ONLY,
    refusedOwnSlots: PROJECTS_TOP,
    fragments: null,
    flatten: null,
  },
  {
    // DG-145: an Image asset, "Image" in the interface. Its source is a small
    // YAML descriptor (image-descriptor.mjs) and every revision links exactly
    // one image object, which only the server's own create links; it pins
    // nothing, a document may pin it, and it lives where documents live.
    id: "image",
    mediaType: "application/yaml",
    maxBytes: 8000,
    format: "image-descriptor",
    catalog: false,
    dependencies: false,
    references: "none",
    dependencySource: "image",
    schemaVersion: "1",
    compare: "yaml",
    exportRoot: "images",
    exportExtension: ".yaml",
    proposalSlots: OPEN_PROPOSAL_SLOTS,
    refusedSlots: CATALOG_ONLY,
    refusedOwnSlots: PROJECTS_TOP,
    fragments: null,
    flatten: null,
  },
  {
    // DG-221 (RS-18), renamed by DG-287 (RS-26 study 9): a story, "Story"
    // in the interface (kind 'presentation' before migration 078). Its
    // source is Markdown slides on a brand template's layouts; it lives where
    // documents live. DG-288 (RS-26 study 3): its references are followed,
    // as a Markdown document's are: every save pins each item its `story:`
    // envelope names (shared sections, asset scenes; story-references.mjs).
    // Like a `none` kind it is never made by the generic create or an
    // import and takes no uploaded picture. Its body embeds use the document
    // references routes; envelope scenes/sections use its manifest. Only createStory (DG-227: POST /api/v1/stories, story (verb create)) makes one.
    id: "story",
    mediaType: "text/markdown",
    maxBytes: 2000000,
    format: "story",
    catalog: false,
    dependencies: true,
    references: "follow",
    // DG-256 (RS-22 contract §8): a product's `defaults.presentation` pins
    // one; DG-288: so does another story's shared section.
    dependencySource: "story",
    schemaVersion: "1",
    compare: "text",
    exportRoot: "stories",
    exportExtension: ".md",
    proposalSlots: OPEN_PROPOSAL_SLOTS,
    refusedSlots: CATALOG_ONLY,
    refusedOwnSlots: PROJECTS_TOP,
    fragments: ["slide", "scene", "section", "route"],
    flatten: "embeds-resolved",
  },
  {
    // DG-221 (RS-18): a brand template, "Story template" in the interface
    // (kind 'presentation-template' before migration 078): its YAML manifest
    // and layout parts as text (DG-222). A story names it in its front matter; it is never embedded.
    // DG-323: new ones are proposed into Design › Story designs, and the other two Design sections
    // refuse it. A copy someone keeps in Public/Templates stays allowed.
    id: "story-template",
    mediaType: "application/yaml",
    maxBytes: 2000000,
    format: "story-template",
    catalog: false,
    dependencies: false,
    references: "none",
    dependencySource: null,
    schemaVersion: "1",
    compare: "text",
    exportRoot: "story-templates",
    exportExtension: ".yaml",
    proposalSlots: ["design-stories"],
    refusedSlots: [...CATALOG_ONLY, "design-themes", "design-documents"],
    refusedOwnSlots: PROJECTS_TOP,
    fragments: null,
    flatten: null,
  },
  {
    // DG-320 (RS-27 concept §3.1): a theme, the brand basics: overrides of its
    // parent (`base`, the shipped theme, or one stored theme that extends it)
    // as one YAML text, validated by theme.mjs (schema/theme.v1.json). It
    // carries no pins: its artwork pictures are named by content hash
    // (`sha256:<hash>`) in the tenant's theme artwork store (DG-328,
    // theme-artwork-services.mjs; a save naming a picture the tenant does not
    // hold is refused there), not linked assets. It lives in Design › Themes
    // or a Personal area; the
    // Catalog, Public and the other Design sections refuse it. DG-327: a new
    // one (New theme, an unlinked Personal draft) is proposed into Design ›
    // Themes, its one proposal section.
    id: "theme",
    mediaType: "application/yaml",
    maxBytes: 512000,
    format: "theme",
    catalog: false,
    dependencies: false,
    references: "none",
    dependencySource: null,
    schemaVersion: "1",
    compare: "yaml",
    exportRoot: "themes",
    exportExtension: ".yaml",
    proposalSlots: ["design-themes"],
    refusedSlots: DESIGN_HOME("design-themes"),
    refusedOwnSlots: [...DESIGN_ROOT_ONLY, ...PROJECTS_TOP],
    fragments: null,
    flatten: null,
  },
  {
    // DG-320 (RS-27 concept §3.1, H8): a document design: its theme, the
    // fixed code layout (`family: plain | whitepaper | basic`), theme overrides and
    // the cover and page-art zones as one YAML text, validated by
    // document-design.mjs (schema/document-design.v1.json). It lives in
    // Design › Document designs or a Personal area. An independent Personal draft
    // is proposed into Design › Document designs, its only proposal section.
    id: "document-design",
    mediaType: "application/yaml",
    maxBytes: 512000,
    format: "document-design",
    catalog: false,
    dependencies: false,
    references: "none",
    dependencySource: null,
    schemaVersion: "1",
    compare: "yaml",
    exportRoot: "document-designs",
    exportExtension: ".yaml",
    proposalSlots: ["design-documents"],
    refusedSlots: DESIGN_HOME("design-documents"),
    refusedOwnSlots: [...DESIGN_ROOT_ONLY, ...PROJECTS_TOP],
    fragments: null,
    flatten: null,
  },
  {
    // DG-260 (RS-23 contract §1-§3): a project file, the one profile file
    // that makes its folder a project. Its source is a small YAML profile
    // (profile-descriptor.mjs with the project key table of
    // profile-kinds.mjs); its pins follow its ws/ references, and another
    // project (or a ::project directive, DG-261) may pin it. It lives only in
    // a plain folder below Public/Projects or anywhere below a Personal root
    // (DG-297), never in a fixed folder or a Personal root itself
    // (profile-placement.mjs); every other Public section refuses it here
    // (DG-298). Only createProject creates one.
    id: "project",
    mediaType: "application/yaml",
    maxBytes: 16000,
    format: "profile-descriptor",
    catalog: false,
    dependencies: true,
    references: "follow",
    dependencySource: "project",
    schemaVersion: "1",
    compare: "yaml",
    exportRoot: "projects",
    exportExtension: ".yaml",
    proposalSlots: ["public-projects"],
    refusedSlots: PROFILE_REFUSALS("public-projects"),
    fragments: null,
    flatten: null,
  },
  {
    // DG-256 (RS-22 contract §1-§5): a product file, the one profile file
    // that makes its folder a product. Its source is a small YAML descriptor
    // (profile-descriptor.mjs with the product key table of
    // profile-kinds.mjs); its pins follow its ws/ references (`defaults`,
    // `gallery`, `children`), and a parent product (its `children`) pins it.
    // It lives only in a plain folder below Public/Products or anywhere below
    // a Personal root (DG-297), never in a fixed folder or a Personal root
    // itself (profile-placement.mjs); every other Public section refuses it
    // here. Product folders nest. Only
    // createProduct creates one.
    id: "product",
    mediaType: "application/yaml",
    maxBytes: 16000,
    format: "profile-descriptor",
    catalog: false,
    dependencies: true,
    references: "follow",
    dependencySource: "product",
    schemaVersion: "1",
    compare: "yaml",
    exportRoot: "products",
    exportExtension: ".yaml",
    proposalSlots: ["public-products"],
    refusedSlots: PROFILE_REFUSALS("public-products"),
    refusedOwnSlots: PROJECTS_TOP,
    fragments: null,
    flatten: null,
  },
  {
    // DG-533 (RS-40 whiteboard concept): a whiteboard, one YAML board of
    // objects, frames, layouts, areas and steps (src/spec/whiteboard-source.mjs).
    // It carries no pins. DG-539: a story's whiteboard scene pins it as
    // `whiteboard` (migration 141). DG-537: each placement is a row
    // of the reference index with its part (migration 135), not a pin. It
    // goes where a Markdown document goes: anywhere but the Catalog area.
    id: "whiteboard",
    mediaType: "application/yaml",
    maxBytes: 2000000,
    format: "whiteboard",
    catalog: false,
    dependencies: false,
    references: "none",
    dependencySource: "whiteboard",
    schemaVersion: "1",
    compare: "whiteboard",
    // DG-536: its image objects name pictures of its own Media, 60 MB of
    // them together (the browser's `BOARD_IMAGES_MAX_BYTES`; a test keeps
    // the two equal).
    ownedMedia: true,
    ownedMediaBytes: 60_000_000,
    exportRoot: "whiteboards",
    exportExtension: ".yaml",
    proposalSlots: OPEN_PROPOSAL_SLOTS,
    refusedSlots: CATALOG_ONLY,
    refusedOwnSlots: PROJECTS_TOP,
    fragments: null,
    flatten: null,
  },
  {
    // DG-554 (RS-42 Chart Studio concept): a chart, one YAML source of data,
    // form, marks, text, parts and steps (src/spec/chart-source.mjs,
    // docs/chart-format.md). It carries no pins; `maxBytes` is the format's
    // own byte limit (`CHART_LIMITS.bytes`; a test keeps the two equal). It
    // goes where a whiteboard goes: anywhere but the Catalog area. A
    // document's `::chart-asset` pins it as `chart` (migration 134).
    id: "chart",
    mediaType: "application/yaml",
    maxBytes: 1000000,
    format: "chart",
    catalog: false,
    dependencies: false,
    references: "none",
    dependencySource: "chart",
    schemaVersion: "1",
    compare: "chart",
    exportRoot: "charts",
    exportExtension: ".yaml",
    proposalSlots: OPEN_PROPOSAL_SLOTS,
    refusedSlots: CATALOG_ONLY,
    refusedOwnSlots: PROJECTS_TOP,
    fragments: null,
    flatten: null,
  },
  {
    // DG-547 (RS-41 build plan 2026-12-06 §1): a theme package, a theme with
    // its story designs and document designs under one version number. Its
    // YAML names the members (server/managed/design-packages.mjs); each
    // publication records the member publications it froze
    // (design_package_members, migration 138). It lives next to its theme in
    // Design › Themes. The server makes every package (the package backfill;
    // the generic create refuses it); a person changes one through its draft
    // (content-services.mjs `packageDraft`) and one proposal, which publishes
    // the package and every changed member together (review-services.mjs).
    // DG-611: a design system in a folder is a package outside the Design
    // area, made in a Personal or team folder (content-services.mjs
    // `startPackage` with a folderId); `refusedSlots` already keeps it out of
    // Public and the Catalog, and the start refuses a Public folder by name
    // (rule folder-design-system-public) until DG-610 decides about Public.
    id: "design-package",
    mediaType: "application/yaml",
    maxBytes: 64000,
    format: "design-package",
    catalog: false,
    dependencies: false,
    references: "none",
    dependencySource: null,
    schemaVersion: "1",
    compare: "yaml",
    exportRoot: "design-packages",
    exportExtension: ".yaml",
    proposalSlots: ["design-themes"],
    refusedSlots: DESIGN_HOME("design-themes"),
    refusedOwnSlots: [...DESIGN_ROOT_ONLY, ...PROJECTS_TOP],
    fragments: null,
    flatten: null,
  },
  {
    // DG-584 (RS-45 contract §2, §3.1): a table's definition, one YAML source
    // of its columns, views and colour rules (src/spec/table-source.mjs,
    // docs/table-format.md). Its rows are not in it: they live in the row
    // store, and a save of the definition never touches them. It carries no
    // pins and cannot be pinned yet (a chart or document naming a table is a
    // later item). `maxBytes`: a definition at its limits (200 columns, 50
    // views, 200 options a choice) stays well below it. It goes where a chart
    // goes: anywhere but the Catalog area. DG-587: it may also belong to a
    // document, story, whiteboard or workbook (owned-charts.mjs `mayOwn`).
    id: "table",
    mediaType: "application/yaml",
    maxBytes: 1000000,
    format: "table",
    catalog: false,
    dependencies: false,
    references: "none",
    dependencySource: null,
    schemaVersion: "1",
    compare: "table",
    exportRoot: "tables",
    exportExtension: ".yaml",
    proposalSlots: OPEN_PROPOSAL_SLOTS,
    refusedSlots: CATALOG_ONLY,
    refusedOwnSlots: PROJECTS_TOP,
    fragments: null,
    flatten: null,
  },
  {
    // DG-587 (RS-45 contract §2, §3.2): a workbook's name, purpose and shared
    // choice lists, one small YAML source (src/spec/table-source.mjs). Its
    // tables are not in it: they are the tables that belong to it
    // (`documents.parent_document_id`), in the order of `documents.position`.
    id: "workbook",
    mediaType: "application/yaml",
    maxBytes: 1000000,
    format: "workbook",
    catalog: false,
    dependencies: false,
    references: "none",
    dependencySource: null,
    schemaVersion: "1",
    compare: "yaml",
    exportRoot: "workbooks",
    exportExtension: ".yaml",
    proposalSlots: OPEN_PROPOSAL_SLOTS,
    refusedSlots: CATALOG_ONLY,
    refusedOwnSlots: PROJECTS_TOP,
    fragments: null,
    flatten: null,
  },
  {
    // DG-590 (RS-45 contract §3.3): a form, one small YAML source
    // (src/spec/form-source.mjs, docs/form-format.md) that asks columns of one
    // table as questions. The table is named in the text and never pinned: a
    // reader of the form learns nothing of it (policy.mjs `formText`). A form
    // belongs to no other document. Public takes none until 590-C publishes a
    // form with its stored questions: Public publishes every save by itself.
    id: "form",
    mediaType: "application/yaml",
    maxBytes: 1000000,
    format: "form",
    catalog: false,
    dependencies: false,
    references: "none",
    dependencySource: null,
    schemaVersion: "1",
    compare: "yaml",
    exportRoot: "forms",
    exportExtension: ".yaml",
    proposalSlots: [],
    refusedSlots: ["catalog-root", "public-root"],
    refusedOwnSlots: PROJECTS_TOP,
    fragments: null,
    flatten: null,
  },
];

/** Every asset kind, in registry order. Deeply frozen. */
export const ASSET_KINDS = Object.freeze(
  ENTRIES.map((entry) =>
    Object.freeze({
      ...entry,
      proposalSlots: Object.freeze([...entry.proposalSlots]),
      refusedSlots: Object.freeze([...entry.refusedSlots]),
      refusedOwnSlots: Object.freeze([...(entry.refusedOwnSlots ?? [])]),
      fragments: entry.fragments && Object.freeze([...entry.fragments]),
      ownedMedia: entry.ownedMedia === true,
      ownedMediaBytes: entry.ownedMediaBytes ?? null,
    }),
  ),
);

/**
 * The mark the area-slot walk (`folders.areaSlots`) gives a Personal root,
 * whose own slot is empty (DG-297): a folder whose walk ends in it lies in a
 * Personal area. It is never stored as a folder's slot.
 */
export const PERSONAL_ROOT_MARK = "personal-root";

/** The asset kind ids, in registry order. */
export const ASSET_KIND_IDS = Object.freeze(ASSET_KINDS.map((k) => k.id));

const BY_ID = new Map(ASSET_KINDS.map((k) => [k.id, k]));

/**
 * The registry entry of kind `id`, or null for anything that is not a known
 * kind id (including non-strings). Callers keep their own refusal of an
 * unknown kind.
 */
export function assetKind(id) {
  return (typeof id === "string" && BY_ID.get(id)) || null;
}

/**
 * The largest source any kind accepts: the bound applied before a request's
 * kind is known (a save names no kind) and to every stored revision read.
 */
export const MAX_ASSET_SOURCE_BYTES = Math.max(
  ...ASSET_KINDS.map((k) => k.maxBytes),
);

/** DG-536: the largest `ownedMediaBytes` of any kind. */
export const MAX_OWNED_MEDIA_BYTES = Math.max(
  ...ASSET_KINDS.map((k) => k.ownedMediaBytes ?? 0),
);

/** `{ [kind]: value }` for every kind whose `field` is not null, frozen. */
export function assetKindMap(field) {
  return Object.freeze(
    Object.fromEntries(
      ASSET_KINDS.filter((k) => k[field] !== null).map((k) => [k.id, k[field]]),
    ),
  );
}

/**
 * Whether a proposal of a new document of `kind` may target a folder whose area slots are `slots`
 * (nearest first, the area root last): never a folder any `refusedSlots` entry reaches, nor one
 * whose own slot the kind's `refusedOwnSlots` names (DG-343: the top of Public/Projects takes
 * only a project); anywhere else in Public; in the Design area (DG-323) only below a section the
 * kind's `proposalSlots` names. A catalog entry has its own rule (the Catalog area), checked
 * before this one.
 */
export function folderProposalPlaceable(kind, slots) {
  const entry = assetKind(kind);
  if (slots.some((slot) => entry?.refusedSlots?.includes(slot))) return false;
  if (ownSlotRefusal([kind], slots[0])) return false;
  const root = slots.at(-1);
  if (root === "public-root") return true;
  return (
    root === "design-root" &&
    slots.some((slot) => entry?.proposalSlots?.includes(slot))
  );
}

/**
 * DG-343: the own slots (`refusedOwnSlots`) whose refusal names its rule, so
 * the caller learns which rule it met. The refusal stays `invalid-input`;
 * the rule rides on the error as `rule` (catalog-documents.mjs
 * `placementRefused`). `public-projects-only`: the top of Public/Projects
 * takes only a project (owner decision 2026-11-12).
 */
export const OWN_SLOT_RULES = Object.freeze({
  "public-projects": "public-projects-only",
});

/**
 * DG-343: the own slots whose refusal concerns only a document placed
 * directly in the folder, never the documents inside a folder moved into it:
 * a moved folder sits at the top of Public/Projects only as a project folder,
 * which the folder rules decide (profile-placement.mjs
 * `folderProfilesMovable`), and its documents keep their own folder.
 */
export const DOCUMENTS_ONLY_OWN_SLOTS = Object.freeze(["public-projects"]);

/**
 * DG-343: the own slots that exist only inside the Public area (the top of
 * Public/Projects is a fixed Public child), so a folder the caller's facts
 * prove outside Public never carries one and need not be read for them
 * (catalog-documents.mjs `kindsPlacementRefusal`, `outsidePublic`).
 */
export const PUBLIC_OWN_SLOTS = Object.freeze(["public-projects"]);

/**
 * The refusal of documents of `kinds` placed directly in a folder whose own
 * area slot is `slot`, by a kind's `refusedOwnSlots`: null when no kind
 * refuses it, else `{ rule }` with the rule `OWN_SLOT_RULES` names for the
 * slot, or null for a slot without a named rule (the Design root).
 * `folderMove` (the documents arrive inside a moved folder) leaves out the
 * `DOCUMENTS_ONLY_OWN_SLOTS`.
 */
export function ownSlotRefusal(kinds, slot, { folderMove = false } = {}) {
  if (typeof slot !== "string") return null;
  if (folderMove && DOCUMENTS_ONLY_OWN_SLOTS.includes(slot)) return null;
  if (!kinds.some((kind) => assetKind(kind)?.refusedOwnSlots.includes(slot)))
    return null;
  return {
    rule: Object.hasOwn(OWN_SLOT_RULES, slot) ? OWN_SLOT_RULES[slot] : null,
  };
}
