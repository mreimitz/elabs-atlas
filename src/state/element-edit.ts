/**
 * DG-286 M1 — the element edit modal's model. React-free.
 *
 * The modal stages values and writes nothing until Save. Save is one text edit through
 * `editActions.applyEdit` (one undo step) that changes only the keys whose values changed, with
 * DG-14's exact write-back (`setEntryKeys`, `setFlowKeys`), so comments and key order survive.
 * The fields come from the dialect definitions (`definitions.ts`, through `form-spec.ts`); this
 * module adds what the people using them see: a tab, a plain label, plain help and option names.
 *
 * Before writing, Save compares the element's written keys with the snapshot taken when the
 * modal opened: if anything else changed them (the YAML editor, a collaborator, an agent), the
 * save does not write and the modal says so.
 */
import { stringify } from "yaml";
import type { FormValue, FormValues } from "@elabs-ai/components-ui";
import type { AnyComponentDefinition } from "../compat/definition";
import {
  ARROW_DEF,
  BADGE_DEF,
  CAPTION_DEF,
  CROSS_DEF,
  FLOW_DEF,
  FRAGMENT_DEF,
  LANE_DEF,
  MESSAGE_DEF,
  NEXT_DEF,
  NODE_DEF,
  PARTICIPANT_DEF,
  PHASE_DEF,
  ERD_ENTITY_DEF,
  ERD_RELATION_DEF,
  ERD_SCHEMA_DEF,
  REGION_DEF,
  ROOT_DEF,
  SEQ_NOTE_DEF,
  STEP_DEF,
  TILE_DEF,
  TREE_NODE_DEF,
  ZONE_DEF,
} from "../spec/dialect/definitions";
import {
  entryFormPatch,
  entryFormSpec,
  entryFormValues,
  UNSET,
  type AtlasFormSpec,
} from "../spec/dialect/form-spec";
import { COLOUR_KEYS, parseCustomColour } from "../spec/brand-rules.mjs";
import { FILL_NAMES } from "../spec/dialect/fill-names";
import { takesTitleCell } from "../spec/dialect/normalize-marketecture";
import {
  applyErdDelete,
  planErdDelete,
  setErdEntryKeys,
  setRelationKeys,
} from "../spec/dialect/erd-element-edit";
import {
  suppliedBy,
  type CatalogLookup,
  type CatalogRefEntry,
} from "../spec/dialect/catalog-refs";
import { endHead, refForm } from "../spec/dialect/ids";
import {
  applyMkDelete,
  planMkDelete,
  setMkEntryKeys,
} from "../spec/dialect/marketecture-element-edit";
import { parseArchYaml } from "../spec/dialect/parse";
import {
  linkItem,
  readLinks,
  type ElementLink,
} from "../spec/dialect/element-links";
import {
  applyProcessDelete,
  planProcessDelete,
  type ProcessDelete,
} from "../spec/dialect/process-element-edit";
import {
  applySequenceDelete,
  arrowKind,
  messageArrow,
  planSequenceDelete,
  setMessageKeys,
  type SequenceDelete,
} from "../spec/dialect/sequence-element-edit";
import {
  applyTreeDelete,
  planTreeDelete,
  setTreeNodeKeys,
} from "../spec/dialect/tree-element-edit";
import {
  ERD_CARDINALITIES,
  NOT_FOR_KIND,
  STEP_TYPE_KEYS,
  type ErdEndSpec,
  type MkChildSpec,
} from "../spec/dialect/types";
import {
  appendEntries,
  setEntryKeys,
  setFlowKeys,
  valueAt,
  type EntryPatch,
  type WriteValue,
} from "../spec/dialect/write-back";
import { nodeItem } from "../spec/dialect/entry-text";
import { dialectLabel, styleSpelling } from "../spec/dialect/aliases"; // DG-354
import { slugBase, uniqueId } from "../spec/dialect/kind-shared";
import { compileText, drawnKind, type CompiledDiagram } from "./compile-text";
import { diagramActions, editActions } from "./diagram-store";
import { entryOf, pathsToDelete } from "./entries";
import { historyActions } from "./history";

// ── Kinds, tabs and copy ────────────────────────────────────────────────────────────────────

/**
 * What the modal edits: an architecture node, zone or connection (M1); a sequence participant,
 * message, fragment or note, a process lane, phase, step or next edge, a tree node or cross
 * link, a marketecture region, tile, caption, badge or arrow, a data model's schema, table, view
 * or relation (M3); or the diagram itself.
 */
export type ElementKind =
  | "node"
  | "zone"
  | "flow"
  | "participant"
  | "message"
  | "fragment"
  | "seqNote"
  | "lane"
  | "phase"
  | "step"
  | "next"
  | "treeNode"
  | "cross"
  | "region"
  | "tile"
  | "caption"
  | "badge"
  | "arrow"
  | "erdSchema"
  | "table"
  | "view"
  | "relation";
export type EditKind = ElementKind | "diagram";
export type EditTab =
  "content" | "appearance" | "reference" | "layout" | "technical";

/** The tabs, in the order the modal draws them. */
export const EDIT_TABS: readonly EditTab[] = [
  "content",
  "appearance",
  "reference",
  "layout",
  "technical",
];

/** Every visible string of the modal, in one place (`conventions/i18n-strings`). */
export const ELEMENT_EDIT_LABELS = {
  // DG-610: the fill colour control.
  fillCustom: "Custom colour",
  fillCustomNote: "Stays the same in dark mode.",
  fillValue: (label: string) => `${label}, colour value`,
  fillEmpty: "(empty)",
  fillUnreadable: "This is not a colour Atlas reads. Write it like #1f5f32.",
  fillNotWritten:
    'No colour is written here. In the source a colour needs quotes, like "#1f5f32".',
  fillOnBrand:
    "The diagram is on brand, so this colour is not used. Choose a name from the list: with this colour the diagram cannot be shared or published.",
  // DG-164 S4: the right-click entries are named by the diagram tool table (`shell/diagram-tools.ts`).
  addNodeTitle: "Add a node",
  blankNode: "Blank node",
  blankNodeDetail: "A custom node you name and draw yourself",
  kind: {
    node: "Node",
    note: "Note",
    zone: "Zone",
    flow: "Connection",
    participant: "Participant",
    message: "Message",
    fragment: "Fragment",
    seqNote: "Note",
    lane: "Lane",
    phase: "Phase",
    step: "Step",
    annotation: "Annotation",
    next: "Connection",
    treeNode: "Node",
    cross: "Cross link",
    region: "Region",
    tile: "Tile",
    caption: "Caption",
    badge: "Badge",
    arrow: "Arrow",
    erdSchema: "Schema",
    table: "Table",
    view: "View",
    relation: "Relation",
    diagram: "Diagram",
  },
  tabs: {
    content: "Content",
    appearance: "Appearance",
    reference: "Reference & links",
    layout: "Layout & visibility",
    technical: "Technical",
  } satisfies Record<EditTab, string>,
  diagramLayoutTab: "Layout",
  tabList: "Element settings",
  preview: "Preview",
  previewShow: "Show preview",
  previewHide: "Hide preview",
  previewUnavailable: "The preview cannot be drawn with these values.",
  save: "Save changes",
  cancel: "Cancel",
  delete: "Delete…",
  untitled: "Untitled",
  notSet: "Not set",
  fromReference: (value: string) => `From the reference: ${value}`,
  identityHeading: "What this node is",
  identityNone: "A custom element: it uses no catalog component or diagram.",
  identityCatalog: "Catalog component",
  identityDiagram: "Another diagram",
  identityUnknown: "Not found in the catalog",
  identityHint: "Use a catalog component or another diagram as this node.",
  identityHeadingParticipant: "What this participant is",
  identityHintParticipant:
    "Use a catalog component or another diagram as this participant.",
  identityHeadingLane: "What this lane is",
  identityHintLane: "Use a catalog role or another diagram as this lane.",
  identityHeadingStep: "What this step is",
  identityHintStep: "Use a catalog component or another diagram as this step.",
  identityChange: "Change…",
  identityRemove: "Remove",
  compareTitle: (name: string) => `Change reference to ${name}?`,
  compareDescription:
    "Ticked values stay as you wrote them. Unticked ones are removed, so the new reference supplies them.",
  compareYours: "Yours",
  compareFrom: (name: string) => `From ${name}`,
  compareBack: "Back",
  compareUse: (name: string) => `Use ${name}`,
  linksHeading: "Links",
  // DG-286 M6a: the links list (concept §7.3).
  linksNone: "No links yet.",
  addLink: "Add link…",
  addLinkTitle: "Add a link",
  linkAddress: "Web address",
  linkAddressHelp:
    "An https:// address, or a link to a document section copied in Atlas.",
  linkAddressAdd: "Add",
  linkAddressProblem:
    "Enter an https:// address or an Atlas link (ws/…); this one opens nothing.",
  linkOpens: "Opens",
  linkWholeDiagram: "The diagram",
  linkStory: "Its story",
  linkMoveUp: (title: string) => `Move ${title} up`,
  linkMoveDown: (title: string) => `Move ${title} down`,
  linkRemove: (title: string) => `Remove ${title}`,
  idLabel: "Internal name",
  idHelp:
    "Arrows, story steps and links point at this name. It cannot be changed here.",
  rawRef: "Reference path",
  rawIcon: "Icon key",
  chooseIcon: "Choose icon…",
  removeIcon: "Remove icon",
  fromLabel: "From",
  toLabel: "To",
  fragmentFromLabel: "First message",
  fragmentToLabel: "Last message",
  noteAtLabel: "Participants",
  noteAfterLabel: "After message",
  noteAfterNone: "Above the first message",
  laneLabel: "Lane",
  phaseLabel: "Phase",
  explainsLabel: "Explains",
  versionLabel: "File format version",
  kindLabel: "Diagram kind",
  copyHint: "Copy",
  invalid: "This value cannot be used here.",
  wholeNumber: (min: number, max?: number) =>
    max === undefined
      ? `Enter a whole number from ${min}.`
      : `Enter a whole number from ${min} to ${max}.`,
  legendCustom:
    "This diagram lists its own legend parts. Change them in the YAML.",
  discardTitle: "Discard your changes?",
  discardDescription:
    "What you changed in this dialog is lost. The diagram keeps what it had.",
  keepEditing: "Keep editing",
  discard: "Discard changes",
  conflictTitle: "This element changed while you were editing",
  conflictBody:
    "Someone or something else changed it. Reload to take the new values; your changes here are replaced.",
  reload: "Reload",
  goneTitle: "This element no longer exists",
  goneBody: "It was removed while you were editing. Nothing can be saved.",
  revokedBody:
    "What you entered stays in this dialog until you close it. Nothing more can be written to this diagram.",
  saveFailed:
    "These changes could not be written exactly, so nothing was changed.",
  readOnlyTitle: (component: string) =>
    `This belongs to the component ${component}. Open the component to edit it.`,
  openComponent: "Open component",
  close: "Close",
  deleteTitle: (label: string) => `Delete ${label}?`,
  deleteConfirm: "Delete",
  undoHint: "You can undo this.",
} as const;

const L = ELEMENT_EDIT_LABELS;

export type FieldControl =
  | "text"
  | "textarea"
  | "select"
  | "switch"
  | "tags"
  | "integer"
  | "icon"
  | "focal"
  // DG-286 M6a: the element's `links` list (staged as `encodeLinks`).
  | "links"
  | "fill";

export interface FieldOption {
  value: string;
  label: string;
  /** Listed, as every definition value is, but not chosen here. */
  disabled?: boolean;
}

/** One field of the modal: a definition key with its tab, control and plain copy. */
export interface EditField {
  /** The definition key (`style.technical` and `style.visual`: the root `style` map's keys). */
  key: string;
  tab: EditTab;
  label: string;
  help?: string;
  control: FieldControl;
  /** A select's options; their values are exactly the definition's. */
  options?: readonly FieldOption[];
  /** Shown only while this holds for the staged values. */
  visible?: (values: FormValues) => boolean;
  /** An integer's bounds. */
  min?: number;
  max?: number;
}

const options = (labels: Record<string, string>): FieldOption[] =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));

export const NODE_TYPE_LABELS: Record<string, string> = {
  service: "Service",
  actor: "Person or actor",
  datastore: "Data store",
  queue: "Queue",
  external: "External system",
  note: "Note",
};
const TONE_LABELS = {
  neutral: "Neutral",
  info: "Info",
  success: "Success",
  warning: "Warning",
  destructive: "Critical",
};
const STATUS_LABELS = {
  ok: "Running",
  degraded: "Degraded",
  down: "Down",
  planned: "Planned",
};
const AUDIENCE_LABELS = { internal: "Internal only", customer: "Everyone" };
const LAYOUT_ROLE_LABELS = {
  auto: "Automatic",
  source: "Source",
  process: "Processing",
  consumer: "Consumer",
  support: "Supporting service",
};
const STATUS_HELP = "Show the component's current operating state.";
const AUDIENCE_HELP =
  "Internal elements are omitted from customer exports, together with everything inside them and every connection to them.";
const FOCAL_HELP =
  "Highlight this element as a focal point. Use one or two per diagram.";
const LAYOUT_ROLE_HELP = "Choose how this element takes part in the layout.";
const CLASS_HELP = "Names of style classes defined in this diagram.";
const DOCS_HELP =
  "A web address of the product's documentation, or a section of a document in Atlas.";
const LINKS_FIELD: EditField = {
  key: "links",
  tab: "reference",
  label: "Links",
  help: "What opens from this element, in the order readers see it.",
  control: "links",
};

// DG-610: the theme fill of a box, or off brand a custom colour; the last list of Appearance.
const FILL_EDIT: EditField = {
  key: "fill",
  tab: "appearance",
  label: "Fill",
  control: "fill",
};
/** Whether a region draws a title cell (DG-417), from its staged values. */
function titleCellDrawn(values: FormValues): boolean {
  const { title, titlePlacement, type, role, direction } = values;
  return (
    titlePlacement === "cell" &&
    takesTitleCell(type, role, direction) &&
    typeof title === "string" &&
    title.trim() !== ""
  );
}

const NODE_FIELDS: readonly EditField[] = [
  { key: "title", tab: "content", label: "Title", control: "text" },
  {
    key: "subtitle",
    tab: "content",
    label: "Subtitle",
    help: "A second line under the title.",
    control: "text",
  },
  {
    key: "description",
    tab: "content",
    label: "Description",
    help: "Longer text, shown on the element's details card.",
    control: "textarea",
  },
  {
    key: "type",
    tab: "content",
    label: "Type",
    control: "select",
    options: options(NODE_TYPE_LABELS),
  },
  {
    key: "text",
    tab: "content",
    label: "Note text",
    control: "textarea",
    visible: (values) => values.type === "note",
  },
  {
    key: "replicas",
    tab: "content",
    label: "Replicas",
    help: "How many copies run. Shown as a small count on the node.",
    control: "integer",
    min: 1,
    max: 999,
  },
  {
    key: "icon",
    tab: "appearance",
    label: "Icon",
    help: "The picture this element is drawn with. Its exact key is on the Technical tab.",
    control: "icon",
  },
  {
    key: "variant",
    tab: "appearance",
    label: "Look",
    help: "Draw this node as an icon or as a card. Not set: the diagram's choice.",
    control: "select",
    options: options({ icon: "Icon", card: "Card" }),
  },
  {
    key: "tone",
    tab: "appearance",
    label: "Tone",
    control: "select",
    options: options(TONE_LABELS),
  },
  {
    key: "badges",
    tab: "appearance",
    label: "Badges",
    help: "Short words shown on the node. Press Enter after each.",
    control: "tags",
  },
  {
    key: "art",
    tab: "appearance",
    label: "Drawing",
    help: "A drawing shown instead of the icon. The icon stays as the fallback.",
    control: "text",
  },
  {
    key: "emphasis",
    tab: "appearance",
    label: "Focal point",
    help: FOCAL_HELP,
    control: "focal",
  },
  {
    key: "class",
    tab: "appearance",
    label: "Style classes",
    help: CLASS_HELP,
    control: "tags",
  },
  LINKS_FIELD, // DG-286 M6a
  {
    key: "docs",
    tab: "reference",
    label: "Documentation",
    help: DOCS_HELP,
    control: "text",
  },
  {
    key: "href",
    tab: "reference",
    label: "Web link",
    help: "Where the node leads when a reader opens it.",
    control: "text",
  },
  {
    key: "layoutRole",
    tab: "layout",
    label: "Layout role",
    help: LAYOUT_ROLE_HELP,
    control: "select",
    options: options(LAYOUT_ROLE_LABELS),
  },
  {
    key: "status",
    tab: "layout",
    label: "Status",
    help: STATUS_HELP,
    control: "select",
    options: options(STATUS_LABELS),
  },
  {
    key: "audience",
    tab: "layout",
    label: "Who sees it",
    help: AUDIENCE_HELP,
    control: "select",
    options: options(AUDIENCE_LABELS),
  },
  FILL_EDIT,
];

const ZONE_FIELDS: readonly EditField[] = [
  { key: "title", tab: "content", label: "Title", control: "text" },
  {
    key: "subtitle",
    tab: "content",
    label: "Subtitle",
    help: "A second line under the title.",
    control: "text",
  },
  {
    key: "description",
    tab: "content",
    label: "Description",
    control: "textarea",
  },
  {
    key: "kind",
    tab: "content",
    label: "Kind",
    control: "select",
    options: options({
      "cloud-account": "Cloud account",
      region: "Region",
      vnet: "Virtual network",
      subnet: "Subnet",
      cluster: "Cluster",
      "on-prem": "On-premises",
      datacenter: "Data center",
      "trust-boundary": "Trust boundary",
      generic: "General",
    }),
  },
  {
    key: "owner",
    tab: "content",
    label: "Owner",
    help: "Who runs what is inside this zone.",
    control: "select",
    options: options({
      customer: "Customer",
      saas: "SaaS vendor",
      hosted: "Hosted",
      partner: "Partner",
    }),
  },
  {
    key: "badge",
    tab: "content",
    label: "Label chip",
    help: "Short text after the title, for example Customer managed.",
    control: "text",
  },
  {
    key: "provider",
    tab: "appearance",
    label: "Provider",
    help: "The vendor whose mark the zone shows, for example aws or azure.",
    control: "text",
  },
  {
    key: "icon",
    tab: "appearance",
    label: "Icon",
    help: "The picture this element is drawn with. Its exact key is on the Technical tab.",
    control: "icon",
  },
  {
    key: "emphasis",
    tab: "appearance",
    label: "Focal point",
    help: FOCAL_HELP,
    control: "focal",
  },
  {
    key: "class",
    tab: "appearance",
    label: "Style classes",
    help: CLASS_HELP,
    control: "tags",
  },
  LINKS_FIELD, // DG-286 M6a
  {
    key: "docs",
    tab: "reference",
    label: "Documentation",
    help: DOCS_HELP,
    control: "text",
  },
  {
    key: "arrangement",
    tab: "layout",
    label: "Arrangement",
    help: "How the elements inside are placed. Not set: worked out from the connections.",
    control: "select",
    options: options({
      sequence: "One after another",
      parallel: "Side by side",
    }),
  },
  {
    key: "align",
    tab: "layout",
    label: "Alignment",
    help: "Where the elements inside sit across the flow. Needs an arrangement.",
    control: "select",
    options: options({ start: "Start", center: "Center" }),
  },
  {
    key: "flow",
    tab: "layout",
    label: "Flow inside",
    help: "Run the elements inside along the parent's direction or across it.",
    control: "select",
    options: options({
      along: "Along the parent",
      across: "Across the parent",
    }),
  },
  {
    key: "notes",
    tab: "layout",
    label: "Notes",
    help: "Where notes on the elements inside are drawn.",
    control: "select",
    options: options({ inside: "Inside the zone", margin: "In the margin" }),
  },
  {
    key: "peers",
    tab: "layout",
    label: "Zones inside",
    help: "How the zones inside compare in size.",
    control: "select",
    options: options({
      equal: "Same size",
      compare: "Same size, steps lined up",
      free: "Each its own size",
    }),
  },
  {
    key: "layoutRole",
    tab: "layout",
    label: "Layout role",
    help: LAYOUT_ROLE_HELP,
    control: "select",
    options: options({ ...LAYOUT_ROLE_LABELS, crosscut: "Cross-cutting bar" }),
  },
  {
    key: "crosscut",
    tab: "layout",
    label: "Bar side",
    help: "Which side of the parent's content the bar sits on.",
    control: "select",
    options: options({
      before: "Before the content",
      after: "After the content",
    }),
    visible: (values) => values.layoutRole === "crosscut",
  },
  {
    key: "role",
    tab: "layout",
    label: "Visual lane",
    help: "The lane this zone takes in the visual view.",
    control: "select",
    options: options({
      sources: "Sources",
      "customer-managed": "Customer managed",
      "customer-vpc": "Customer network",
      "vendor-cloud": "Vendor cloud",
      targets: "Targets",
    }),
  },
  {
    key: "collapsed",
    tab: "layout",
    label: "Folded",
    help: "Draw the zone as one box with its contents hidden.",
    control: "switch",
  },
  {
    key: "status",
    tab: "layout",
    label: "Status",
    help: STATUS_HELP,
    control: "select",
    options: options(STATUS_LABELS),
  },
  {
    key: "audience",
    tab: "layout",
    label: "Who sees it",
    help: AUDIENCE_HELP,
    control: "select",
    options: options(AUDIENCE_LABELS),
  },
  FILL_EDIT,
];

const FLOW_FIELDS: readonly EditField[] = [
  { key: "label", tab: "content", label: "Label", control: "text" },
  {
    key: "kind",
    tab: "content",
    label: "Kind",
    control: "select",
    options: options({
      data: "Data",
      request: "Request",
      access: "Access",
      control: "Control",
      network: "Network",
    }),
  },
  {
    key: "protocol",
    tab: "content",
    label: "Protocol",
    help: "Shown as a small badge, for example HTTPS 443 or JDBC.",
    control: "text",
  },
  {
    key: "secure",
    tab: "content",
    label: "Security",
    control: "select",
    options: options({
      tls: "TLS",
      vpn: "VPN",
      "private-link": "Private link",
      sso: "Single sign-on",
      none: "Not secured",
    }),
  },
  {
    key: "schedule",
    tab: "content",
    label: "Schedule",
    help: "When data moves, for example real-time or nightly.",
    control: "text",
    visible: (values) => values.kind === "data",
  },
  {
    key: "step",
    tab: "content",
    label: "Step number",
    help: "The connection's place in a numbered sequence.",
    control: "integer",
    min: 1,
  },
  {
    key: "style",
    tab: "appearance",
    label: "Line",
    control: "select",
    options: options({ solid: "Solid", dashed: "Dashed", dotted: "Dotted" }),
  },
  {
    key: "animation",
    tab: "appearance",
    label: "Motion",
    help: "Not set: data connections pulse, all others stay still.",
    control: "select",
    options: options({
      none: "Still",
      pulse: "Pulse",
      continuous: "Continuous",
    }),
  },
  {
    key: "frequency",
    tab: "appearance",
    label: "Motion speed",
    control: "select",
    options: options({ slow: "Slow", medium: "Medium", fast: "Fast" }),
  },
  {
    key: "labelMode",
    tab: "appearance",
    label: "Label text",
    control: "select",
    options: options({
      inline: "Whole text",
      short: "Shortened",
      numbered: "Numbered",
    }),
  },
  {
    key: "labelPlacement",
    tab: "appearance",
    label: "Label position",
    control: "select",
    options: options({
      center: "Centered",
      beside: "Beside the line",
      turn: "At a bend",
    }),
  },
  {
    key: "emphasis",
    tab: "appearance",
    label: "Focal point",
    help: FOCAL_HELP,
    control: "focal",
  },
  {
    key: "class",
    tab: "appearance",
    label: "Style classes",
    help: CLASS_HELP,
    control: "tags",
  },
  {
    key: "layoutRole",
    tab: "layout",
    label: "Layout weight",
    help: "A main connection keeps the strongest pull; a secondary one gives way.",
    control: "select",
    options: options({ primary: "Main", secondary: "Secondary" }),
  },
  {
    key: "protocolRef",
    tab: "technical",
    label: "Protocol reference",
    help: "A catalog item or diagram whose icon and name the protocol badge shows.",
    control: "text",
  },
];

// DG-286 M3 — a sequence diagram's elements. A message's and a fragment's ends and a note's
// place are shown on the Technical tab, never edited (owner, 2026-11-01).

export const PARTICIPANT_TYPE_LABELS: Record<string, string> = {
  actor: "Person or actor",
  system: "System",
  service: "Service",
  boundary: "Boundary",
  control: "Control",
  database: "Database",
};

const PARTICIPANT_FIELDS: readonly EditField[] = [
  { key: "title", tab: "content", label: "Title", control: "text" },
  {
    key: "type",
    tab: "content",
    label: "Type",
    help: "The figure drawn on the participant's header.",
    control: "select",
    options: options(PARTICIPANT_TYPE_LABELS),
  },
  {
    key: "icon",
    tab: "appearance",
    label: "Icon",
    help: "The picture this element is drawn with. Its exact key is on the Technical tab.",
    control: "icon",
  },
];

const SECURITY_LABELS = {
  tls: "TLS",
  vpn: "VPN",
  "private-link": "Private link",
  sso: "Single sign-on",
  none: "Not secured",
};

const MESSAGE_FIELDS: readonly EditField[] = [
  { key: "label", tab: "content", label: "Label", control: "text" },
  {
    key: "kind",
    tab: "content",
    label: "Kind",
    help: "Not set: a call, or a message to itself when it starts and ends at one participant.",
    control: "select",
    options: options({
      sync: "Call",
      async: "Message without waiting",
      return: "Reply",
      self: "To itself",
      create: "Creates the participant",
      destroy: "Ends the participant",
    }),
  },
  {
    key: "protocol",
    tab: "content",
    label: "Protocol",
    help: "Shown as a small badge, for example HTTPS 443 or TLS 1.3.",
    control: "text",
  },
  {
    key: "security",
    tab: "content",
    label: "Security",
    control: "select",
    options: options(SECURITY_LABELS),
  },
  {
    key: "step",
    tab: "content",
    label: "Step number",
    help: "The message's place in a numbered sequence.",
    control: "integer",
    min: 1,
  },
  {
    key: "protocolRef",
    tab: "technical",
    label: "Protocol reference",
    help: "A catalog item or diagram whose icon and name the protocol badge shows.",
    control: "text",
  },
];

export const FRAGMENT_TYPE_LABELS: Record<string, string> = {
  alt: "Alternatives",
  opt: "Optional",
  loop: "Repeated",
  par: "In parallel",
  break: "Stops here",
  critical: "Critical",
};

const FRAGMENT_FIELDS: readonly EditField[] = [
  {
    key: "type",
    tab: "content",
    label: "Type",
    control: "select",
    options: options(FRAGMENT_TYPE_LABELS),
  },
  {
    key: "title",
    tab: "content",
    label: "Condition",
    help: "Shown beside the type, for example ticket valid.",
    control: "text",
  },
];

const SEQ_NOTE_FIELDS: readonly EditField[] = [
  { key: "text", tab: "content", label: "Text", control: "textarea" },
  {
    key: "side",
    tab: "content",
    label: "Side",
    help: "Where the note sits beside its participant. A note on two participants is always over both.",
    control: "select",
    options: options({ over: "Over", left: "Left", right: "Right" }),
  },
];

// DG-286 M3 — a process diagram's elements. A step's lane and phase, an annotation's steps and a
// next edge's ends are shown on the Technical tab, never edited (as a message's ends, owner
// 2026-11-01). A step does not become an annotation here, nor an annotation a step: next edges
// may not end at an annotation, and an annotation's `at` means nothing on another type.

const LANE_FIELDS: readonly EditField[] = [
  { key: "title", tab: "content", label: "Title", control: "text" },
  {
    key: "icon",
    tab: "appearance",
    label: "Icon",
    help: "The picture this element is drawn with. Its exact key is on the Technical tab.",
    control: "icon",
  },
];

const PHASE_FIELDS: readonly EditField[] = [
  { key: "title", tab: "content", label: "Title", control: "text" },
];

export const STEP_TYPE_LABELS: Record<string, string> = {
  start: "Start",
  end: "End",
  task: "Task",
  decision: "Decision",
  gateway: "Gateway",
  document: "Document",
  data: "Data",
  event: "Event",
  annotation: "Annotation",
  subprocess: "Subprocess",
};

const isAnnotation = (values: FormValues) => values.type === "annotation";

const STEP_FIELDS: readonly EditField[] = [
  { key: "title", tab: "content", label: "Title", control: "text" },
  {
    key: "type",
    tab: "content",
    label: "Type",
    help: "The shape the step is drawn with.",
    control: "select",
    // A step does not become an annotation here: next edges may not end at one, and its `at`
    // is not edited (an annotation's own type field is hidden).
    options: options(STEP_TYPE_LABELS).map((option) =>
      option.value === "annotation" ? { ...option, disabled: true } : option,
    ),
    visible: (values) => !isAnnotation(values),
  },
  {
    key: "description",
    tab: "content",
    label: "Description",
    help: "Longer text, shown on the step's details card.",
    control: "textarea",
  },
  {
    key: "gateway",
    tab: "content",
    label: "Branches taken",
    control: "select",
    options: options({ exclusive: "One branch", parallel: "Every branch" }),
    visible: (values) => values.type === "gateway",
  },
  {
    key: "protocol",
    tab: "content",
    label: "Protocol",
    help: "Shown as a small badge, for example HTTPS 443 or JDBC.",
    control: "text",
    visible: isAnnotation,
  },
  {
    key: "secure",
    tab: "content",
    label: "Security",
    control: "select",
    options: options(SECURITY_LABELS),
    visible: isAnnotation,
  },
  {
    key: "icon",
    tab: "appearance",
    label: "Icon",
    help: "The picture this element is drawn with. Its exact key is on the Technical tab.",
    control: "icon",
  },
  {
    key: "expand",
    tab: "layout",
    label: "Draw its steps here",
    help: "Draw the referenced process's steps inside this one. Needs another process as its reference.",
    control: "switch",
    visible: (values) => values.type === "subprocess",
  },
  {
    key: "protocolRef",
    tab: "technical",
    label: "Protocol reference",
    help: "A catalog item or diagram whose icon and name the protocol badge shows.",
    control: "text",
    visible: isAnnotation,
  },
];

const NEXT_FIELDS: readonly EditField[] = [
  {
    key: "label",
    tab: "content",
    label: "Label",
    help: "Text where the branch starts, for example Yes or No.",
    control: "text",
  },
  {
    key: "condition",
    tab: "content",
    label: "Condition",
    help: "When this branch is taken, for example amount over 10k.",
    control: "text",
  },
  {
    key: "default",
    tab: "content",
    label: "Taken otherwise",
    help: "The branch taken when no other condition holds. One per step.",
    control: "switch",
  },
  {
    key: "protocol",
    tab: "content",
    label: "Protocol",
    help: "Shown as a small badge, for example HTTPS 443 or JDBC.",
    control: "text",
  },
  {
    key: "secure",
    tab: "content",
    label: "Security",
    control: "select",
    options: options(SECURITY_LABELS),
  },
  {
    key: "step",
    tab: "content",
    label: "Step number",
    help: "The connection's place in a numbered sequence.",
    control: "integer",
    min: 1,
  },
  {
    key: "protocolRef",
    tab: "technical",
    label: "Protocol reference",
    help: "A catalog item or diagram whose icon and name the protocol badge shows.",
    control: "text",
  },
];

// DG-286 M3 — a tree diagram's nodes and cross links. A node's place (its parent, its children)
// and a cross link's ends are the tree's shape: shown, never edited here. A root has no line
// from a parent, so it offers no label for one (`EditSite.omit`).

const TREE_NODE_FIELDS: readonly EditField[] = [
  { key: "title", tab: "content", label: "Title", control: "text" },
  {
    key: "description",
    tab: "content",
    label: "Description",
    help: "Shown under the title, at most two lines; the full text on hover or focus.",
    control: "textarea",
  },
  {
    key: "linkLabel",
    tab: "content",
    label: "Label on the line from its parent",
    help: "A short text or symbol on the line that joins this node to its parent.",
    control: "text",
  },
  {
    key: "icon",
    tab: "appearance",
    label: "Icon",
    help: "The picture this element is drawn with. Its exact key is on the Technical tab.",
    control: "icon",
  },
];

const CROSS_FIELDS: readonly EditField[] = [
  {
    key: "label",
    tab: "content",
    label: "Label",
    help: "Text on the dashed link, for example feeds.",
    control: "text",
  },
];

// DG-286 M3 — a marketecture's entries and arrows. An entry's place (its region, its order, its
// weight) is the canvas's to change (`layout: manual`), and an arrow's ends are shown, never
// edited here. A grid's columns and a row's chevrons are offered only where the type takes them.

const REGION_TYPE_LABELS = {
  panel: "Panel",
  band: "Band",
  column: "Column",
  row: "Row",
  grid: "Grid",
  stack: "Stack",
  hub: "Hub",
};
const REGION_ROLE_LABELS = {
  layer: "Layer",
  pillar: "Pillar",
  platform: "Platform",
  foundation: "Foundation",
  hub: "Hub",
  aside: "Aside",
};

const REGION_FIELDS: readonly EditField[] = [
  { key: "title", tab: "content", label: "Title", control: "text" },
  {
    key: "type",
    tab: "content",
    label: "Type",
    help: "How the region holds what is inside it: framed, a strip, a column, side by side, in a grid, stacked or around its middle.",
    control: "select",
    options: options(REGION_TYPE_LABELS),
  },
  {
    key: "role",
    tab: "content",
    label: "Role",
    help: "What the region means on the slide. It sets layout defaults and never changes the type.",
    control: "select",
    options: options(REGION_ROLE_LABELS),
  },
  {
    key: "icon",
    tab: "appearance",
    label: "Icon",
    help: "The picture this element is drawn with. Its exact key is on the Technical tab.",
    control: "icon",
  },
  {
    key: "columns",
    tab: "layout",
    label: "Columns",
    help: "The number of equal columns. Without one, a grid has 3.",
    control: "integer",
    min: 1,
    max: 12,
    visible: (values) => values.type === "grid",
  },
  {
    key: "connector",
    tab: "layout",
    label: "Between the elements",
    help: "Draw a chevron in every gap, for a process row.",
    control: "select",
    options: options({ chevron: "Chevron" }),
    visible: (values) => values.type === "row" && values.direction !== "column",
  },
  FILL_EDIT,
  {
    key: "titleFill",
    tab: "appearance",
    label: "Title fill",
    control: "fill",
    visible: titleCellDrawn,
  },
];

const TILE_FIELDS: readonly EditField[] = [
  { key: "label", tab: "content", label: "Label", control: "text" },
  {
    key: "caption",
    tab: "content",
    label: "Caption",
    help: "A sentence under the label.",
    control: "textarea",
  },
  {
    key: "badges",
    tab: "content",
    label: "Badges",
    help: "Small pills on the tile.",
    control: "tags",
  },
  {
    key: "size",
    tab: "appearance",
    label: "Size",
    control: "select",
    options: options({
      chip: "Chip (a one-line pill)",
      tile: "Tile (icon above the label)",
      card: "Card",
      bullet: "Bullet (a list line)",
    }),
  },
  {
    key: "emphasis",
    tab: "appearance",
    label: "Emphasis",
    help: "Hero marks the tile the slide is about. A size chosen above wins.",
    control: "select",
    options: options({ hero: "Hero", normal: "Normal", muted: "Muted" }),
  },
  {
    key: "icon",
    tab: "appearance",
    label: "Icon",
    help: "The picture this element is drawn with. Its exact key is on the Technical tab.",
    control: "icon",
  },
  FILL_EDIT,
];

const CAPTION_FIELDS: readonly EditField[] = [
  {
    key: "text",
    tab: "content",
    label: "Text",
    help: "Free text inside the region.",
    control: "textarea",
  },
];

const BADGE_FIELDS: readonly EditField[] = [
  { key: "badge", tab: "content", label: "Text", control: "text" },
];

const ARROW_FIELDS: readonly EditField[] = [
  { key: "label", tab: "content", label: "Label", control: "text" },
  {
    key: "protocol",
    tab: "content",
    label: "Protocol",
    help: "Shown as a small badge, for example HTTPS 443 or JDBC.",
    control: "text",
  },
  {
    key: "secure",
    tab: "content",
    label: "Security",
    control: "select",
    options: options(SECURITY_LABELS),
  },
  {
    key: "route",
    tab: "layout",
    label: "Route",
    control: "select",
    options: options({
      auto: "Automatic",
      straight: "Straight",
      elbow: "One bend",
    }),
  },
];

// DG-286 M3 — a data model's schemas, tables, views and relations. A name is what relation ends
// and `schema:` name, a table's schema is its place, and a relation's ends are its columns: shown,
// never edited here. Columns and model hints stay in the YAML.

const ERD_SCHEMA_FIELDS: readonly EditField[] = [
  {
    key: "title",
    tab: "content",
    label: "Title",
    help: "The header text. Not set shows the name.",
    control: "text",
  },
  {
    key: "description",
    tab: "content",
    label: "Description",
    help: "Shown when the pointer rests on the schema.",
    control: "textarea",
  },
];

const ERD_ENTITY_FIELDS: readonly EditField[] = [
  {
    key: "title",
    tab: "content",
    label: "Title",
    help: "The header text. Not set shows the name.",
    control: "text",
  },
  {
    key: "description",
    tab: "content",
    label: "Description",
    help: "Shown on the details card and when the pointer rests on it.",
    control: "textarea",
  },
  {
    key: "rows",
    tab: "content",
    label: "Rows",
    help: "About how many rows it holds, to show its scale.",
    control: "integer",
    min: 0,
  },
];

const CARDINALITY_WORDS: Record<string, string> = {
  one: "one",
  many: "many",
  "zero-one": "zero or one",
  "zero-many": "zero or many",
};

/** The sixteen cardinality pairs, in the definition's order, in plain words. */
const CARDINALITY_OPTIONS: FieldOption[] = ERD_CARDINALITIES.flatMap((from) =>
  ERD_CARDINALITIES.map((to) => {
    const words = `${CARDINALITY_WORDS[from]} to ${CARDINALITY_WORDS[to]}`;
    return {
      value: `${from}-${to}`,
      label: `${words[0]!.toUpperCase()}${words.slice(1)}`,
    };
  }),
);

const RELATION_FIELDS: readonly EditField[] = [
  {
    key: "label",
    tab: "content",
    label: "Label",
    help: "Text at the middle of the line.",
    control: "text",
  },
  {
    key: "cardinality",
    tab: "content",
    label: "Cardinality",
    help: "How many rows on each end: the first table's, then the second's. Not set draws many to one.",
    control: "select",
    options: CARDINALITY_OPTIONS,
  },
  {
    key: "identifying",
    tab: "content",
    label: "Identifying",
    help: "The first table's rows cannot exist without the second's. Drawn as a heavier line.",
    control: "switch",
  },
  {
    key: "description",
    tab: "content",
    label: "Description",
    help: "Shown when the pointer rests on the line.",
    control: "textarea",
  },
];

const DIAGRAM_FIELDS: readonly EditField[] = [
  { key: "title", tab: "content", label: "Title", control: "text" },
  {
    key: "description",
    tab: "content",
    label: "Description",
    help: "One sentence under the title.",
    control: "textarea",
  },
  {
    key: "nodeStyle",
    tab: "appearance",
    label: "Node look",
    control: "select",
    options: options({ icon: "Icon", card: "Card" }),
  },
  {
    key: "legend",
    tab: "appearance",
    label: "Legend",
    control: "select",
    options: options({ auto: "Show automatically", none: "Hide" }),
  },
  {
    key: "style.technical",
    tab: "appearance",
    label: "Technical drawing style",
    control: "select",
    options: options({
      inherit: "Workspace default",
      [styleSpelling("atlas-clean")]: "Atlas clean",
    }),
  },
  {
    key: "style.visual",
    tab: "appearance",
    label: "Visual drawing style",
    control: "select",
    options: options({
      inherit: "Workspace default",
      // DG-354: the profile as the pack stores it, in the pack's words.
      [styleSpelling("marketecture")]: dialectLabel("marketecture"),
    }),
  },
  {
    key: "direction",
    tab: "layout",
    label: "Direction",
    control: "select",
    options: options({ LR: "Left to right", TB: "Top to bottom" }),
  },
  {
    key: "layout",
    tab: "layout",
    label: "Layout",
    help: "Automatic places everything from the connections; manual keeps each element where it was put.",
    control: "select",
    options: options({ auto: "Automatic", manual: "Manual" }),
  },
];

/** The modal's fields of one kind. */
export const EDIT_FIELDS: Readonly<Record<EditKind, readonly EditField[]>> = {
  node: NODE_FIELDS,
  zone: ZONE_FIELDS,
  flow: FLOW_FIELDS,
  participant: PARTICIPANT_FIELDS,
  message: MESSAGE_FIELDS,
  fragment: FRAGMENT_FIELDS,
  seqNote: SEQ_NOTE_FIELDS,
  lane: LANE_FIELDS,
  phase: PHASE_FIELDS,
  step: STEP_FIELDS,
  next: NEXT_FIELDS,
  treeNode: TREE_NODE_FIELDS,
  cross: CROSS_FIELDS,
  region: REGION_FIELDS,
  tile: TILE_FIELDS,
  caption: CAPTION_FIELDS,
  badge: BADGE_FIELDS,
  arrow: ARROW_FIELDS,
  erdSchema: ERD_SCHEMA_FIELDS,
  table: ERD_ENTITY_FIELDS,
  view: ERD_ENTITY_FIELDS,
  relation: RELATION_FIELDS,
  diagram: DIAGRAM_FIELDS,
};

/** The definition each kind's fields come from. */
export const EDIT_DEFS: Readonly<Record<EditKind, AnyComponentDefinition>> = {
  node: NODE_DEF,
  zone: ZONE_DEF,
  flow: FLOW_DEF,
  participant: PARTICIPANT_DEF,
  message: MESSAGE_DEF,
  fragment: FRAGMENT_DEF,
  seqNote: SEQ_NOTE_DEF,
  lane: LANE_DEF,
  phase: PHASE_DEF,
  step: STEP_DEF,
  next: NEXT_DEF,
  treeNode: TREE_NODE_DEF,
  cross: CROSS_DEF,
  region: REGION_DEF,
  tile: TILE_DEF,
  caption: CAPTION_DEF,
  badge: BADGE_DEF,
  arrow: ARROW_DEF,
  erdSchema: ERD_SCHEMA_DEF,
  table: ERD_ENTITY_DEF,
  view: ERD_ENTITY_DEF,
  relation: ERD_RELATION_DEF,
  diagram: ROOT_DEF,
};

/** The root keys Edit diagram… reads and writes as plain values. */
const ROOT_SIMPLE = [
  "title",
  "description",
  "direction",
  "layout",
  "nodeStyle",
] as const;
const STYLE_KEYS = ["technical", "visual"] as const;

/** The form spec of each kind: every simple definition field, as the inspector builds it. */
const SPECS: Readonly<Record<EditKind, AtlasFormSpec>> = {
  node: entryFormSpec(NODE_DEF, specOptions()),
  zone: entryFormSpec(ZONE_DEF, specOptions()),
  flow: entryFormSpec(FLOW_DEF, specOptions()),
  participant: entryFormSpec(PARTICIPANT_DEF, specOptions()),
  message: entryFormSpec(MESSAGE_DEF, specOptions()),
  fragment: entryFormSpec(FRAGMENT_DEF, specOptions()),
  seqNote: entryFormSpec(SEQ_NOTE_DEF, specOptions()),
  lane: entryFormSpec(LANE_DEF, specOptions()),
  phase: entryFormSpec(PHASE_DEF, specOptions()),
  step: entryFormSpec(STEP_DEF, specOptions()),
  next: entryFormSpec(NEXT_DEF, specOptions()),
  treeNode: entryFormSpec(TREE_NODE_DEF, specOptions()),
  cross: entryFormSpec(CROSS_DEF, specOptions()),
  region: entryFormSpec(REGION_DEF, specOptions()),
  tile: entryFormSpec(TILE_DEF, specOptions()),
  caption: entryFormSpec(CAPTION_DEF, specOptions()),
  badge: entryFormSpec(BADGE_DEF, specOptions()),
  arrow: entryFormSpec(ARROW_DEF, specOptions()),
  erdSchema: entryFormSpec(ERD_SCHEMA_DEF, specOptions()),
  table: entryFormSpec(ERD_ENTITY_DEF, specOptions()),
  view: entryFormSpec(ERD_ENTITY_DEF, specOptions()),
  relation: entryFormSpec(ERD_RELATION_DEF, specOptions()),
  diagram: entryFormSpec(ROOT_DEF, specOptions()),
};

function specOptions() {
  return {
    omit: [],
    readOnly: [],
    advancedLabel: "",
    unsetLabel: L.notSet,
  };
}

// ── The session: what the modal opened on ───────────────────────────────────────────────────

export type EditTarget = { kind: "element"; id: string } | { kind: "diagram" };

export interface EditSession {
  target: EditTarget;
  kind: EditKind;
  /** The element id (or `""` for the diagram). */
  id: string;
  /** The dialect path the modal opened on (`""` for the diagram). */
  path: string;
  /** The keys the text writes for the element, as the modal opened. */
  written: Readonly<Record<string, unknown>>;
  /** The staged values the modal opened with. */
  values: FormValues;
  /** The written keys, serialised: Save refuses when the text no longer gives this. */
  fingerprint: string;
  /** Keys a catalog reference supplies and the element does not write. */
  inherited: ReadonlySet<string>;
  /** Keys a catalog reference supplies a value for, written or not (`entryFormPatch`). */
  referenceSupplied: ReadonlySet<string>;
  /** Root `legend` is a list of parts: shown, not edited. */
  legendCustom?: boolean;
  /** Edit diagram…: the root keys the drawn kind rejects, never offered (`NOT_FOR_KIND`). */
  omit?: ReadonlySet<string>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * The element a canvas id stands for, where the modal can edit it: its kind, its dialect path,
 * and what a connection's short forms and a reference need. One shape for every diagram kind.
 */
export interface EditSite {
  kind: ElementKind;
  id: string;
  path: string;
  /** A connection's or message's form: `- a -> b`, `- a -> b: …` or a map. */
  form?: "string" | "shorthand" | "object";
  /** A connection's or message's ends, as written. */
  from?: string;
  to?: string;
  /** With `ref`: the keys the element does not write (what the reference supplies). */
  unwritten?: readonly string[];
  /** The catalog entry a resolved catalog reference names. */
  catalogEntry?: string;
  /** Fields this element does not offer (a tree root: no line from a parent to label). */
  omit?: readonly string[];
}

const CONNECTIONS: ReadonlySet<ElementKind> = new Set([
  "flow",
  "message",
  "next",
  "cross",
  "arrow",
  "relation",
]);

/** Whether a kind is a connection: its ends are the arrow's, shown and never written here. */
export const isConnection = (kind: EditKind): boolean =>
  CONNECTIONS.has(kind as ElementKind);

/** Whether a kind's element can carry a catalog or diagram reference (`ref`). */
export const carriesReference = (kind: EditKind): boolean =>
  kind === "node" ||
  kind === "participant" ||
  kind === "lane" ||
  kind === "step" ||
  kind === "treeNode" ||
  kind === "region" ||
  kind === "tile";

/** Keys never written through the modal's own record view (a fragment's nested fragments). */
const NOT_OWN: Readonly<Partial<Record<ElementKind, readonly string[]>>> = {
  fragment: ["fragments"],
  treeNode: ["children"],
  region: ["children"],
};

/** The keys written in the text for an element (a connection's short forms included). */
export function writtenKeys(
  site: EditSite,
  raw: unknown,
): Record<string, unknown> {
  const value = valueAt(raw, site.path);
  if (!isConnection(site.kind)) {
    // A tree node written as its title alone (`- Billing`).
    if (site.kind === "treeNode" && value !== null && !isRecord(value))
      return Array.isArray(value) ? {} : { title: value };
    // A marketecture tile written as its label alone (`- Web`).
    if (site.kind === "tile" && typeof value === "string")
      return { label: value };
    if (!isRecord(value)) return {};
    const out = { ...value };
    for (const key of NOT_OWN[site.kind] ?? []) delete out[key];
    return out;
  }
  const ends = { from: site.from, to: site.to };
  if (site.form === "object")
    return { ...(isRecord(value) ? value : {}), ...ends };
  // A message's short-form arrow writes its kind (`->>` async, `-->` return).
  const kind =
    site.kind === "message"
      ? arrowKind(
          messageArrow(raw, { path: site.path, form: site.form ?? "object" }),
        )
      : undefined;
  const arrow = kind === undefined ? {} : { kind };
  const inner = isRecord(value) ? Object.values(value)[0] : undefined;
  if (isRecord(inner)) return { ...inner, ...arrow, ...ends };
  // A relation's shorthand value is its cardinality (`- a.x -> b.y: one-many`).
  const scalar = site.kind === "relation" ? "cardinality" : "label";
  return typeof inner === "string"
    ? { [scalar]: inner, ...arrow, ...ends }
    : { ...arrow, ...ends };
}

/** The root keys Edit diagram… edits, as written. */
function rootWritten(raw: unknown): Record<string, unknown> {
  if (!isRecord(raw)) return {};
  const out: Record<string, unknown> = {};
  for (const key of [...ROOT_SIMPLE, "legend", "style"]) {
    if (key in raw) out[key] = raw[key];
  }
  return out;
}

/** The kinds whose elements the modal edits (M3 adds them kind by kind). */
const EDITABLE_KINDS = new Set([
  "architecture",
  "sequence",
  "process",
  "tree",
  "marketecture",
  "erd",
]);

/** An architecture element: DG-14's `entryOf` (a note is not edited here). */
function architectureSite(compiled: CompiledDiagram, id: string) {
  const entry = entryOf(compiled, id);
  if (!entry || entry.kind === "note") return null;
  const site: EditSite = { kind: entry.kind, id, path: entry.path };
  if (entry.kind === "node") {
    if (entry.node.unwritten) site.unwritten = entry.node.unwritten;
    if (entry.node.catalogEntry) site.catalogEntry = entry.node.catalogEntry;
  }
  if (entry.kind === "flow") {
    site.form = entry.flow.form;
    site.from = entry.flow.from;
    site.to = entry.flow.to;
  }
  return site;
}

/**
 * A sequence element: the canvas id's dialect path (`origin`), then the parsed element at it.
 * A participant only a message names (no `participants:` entry) has no entry to write.
 */
function sequenceSite(compiled: CompiledDiagram, id: string) {
  const sequence = compiled.ast?.sequence;
  const path = originPath(compiled, id);
  if (!sequence || path === undefined) return null;
  if (path.startsWith("participants[")) {
    const own = sequence.participants.find(
      (p) => p.path === path && p.inferred !== true,
    );
    if (!own) return null;
    const site: EditSite = { kind: "participant", id, path };
    if (own.unwritten) site.unwritten = own.unwritten;
    if (own.catalogEntry) site.catalogEntry = own.catalogEntry;
    return site;
  }
  if (path.startsWith("messages[")) {
    const message = sequence.messages.find((m) => m.path === path);
    return message
      ? {
          kind: "message" as const,
          id,
          path,
          form: message.form,
          from: message.from,
          to: message.to,
        }
      : null;
  }
  if (path.startsWith("fragments["))
    return { kind: "fragment" as const, id, path };
  if (path.startsWith("notes[")) return { kind: "seqNote" as const, id, path };
  return null;
}

/**
 * A process element: the canvas id's dialect path (`origin`), then the parsed element at it. A
 * step imported by an expanded subprocess has no `origin` (it is the other file's), and an
 * annotation's dotted line is its annotation's (`steps[4].at`): neither is edited here.
 */
function processSite(compiled: CompiledDiagram, id: string): EditSite | null {
  const process = compiled.ast?.process;
  const path = originPath(compiled, id);
  if (!process || path === undefined) return null;
  const lane = process.lanes.find((item) => item.path === path);
  if (lane) {
    const site: EditSite = { kind: "lane", id, path };
    if (lane.unwritten) site.unwritten = lane.unwritten;
    if (lane.catalogEntry) site.catalogEntry = lane.catalogEntry;
    return site;
  }
  if (process.phases.some((item) => item.path === path))
    return { kind: "phase", id, path };
  const step = process.steps.find((item) => item.path === path);
  if (step) {
    const site: EditSite = { kind: "step", id, path };
    if (step.unwritten) site.unwritten = step.unwritten;
    if (step.catalogEntry) site.catalogEntry = step.catalogEntry;
    return site;
  }
  const edge = process.next.find((item) => item.path === path);
  return edge
    ? { kind: "next", id, path, form: edge.form, from: edge.from, to: edge.to }
    : null;
}

/**
 * A tree element: a card is a node (its `origin` the node's path); a line is a cross link (its
 * `origin` a `cross` entry) or a parent link, whose `origin` is its child's path and which is
 * the tree's shape, not an element of its own: not edited here.
 */
function treeSite(compiled: CompiledDiagram, id: string): EditSite | null {
  const tree = compiled.ast?.tree;
  const path = originPath(compiled, id);
  if (!tree || !compiled.spec || path === undefined) return null;
  if (compiled.spec.nodes.some((node) => node.id === id)) {
    const node = tree.nodes.find((item) => item.path === path);
    if (!node || node.hidden !== undefined) return null;
    const site: EditSite = { kind: "treeNode", id, path };
    if (node.unwritten) site.unwritten = node.unwritten;
    if (node.catalogEntry) site.catalogEntry = node.catalogEntry;
    if (node.parent === undefined) site.omit = ["linkLabel"];
    return site;
  }
  const link = tree.cross.find((item) => item.path === path);
  return link
    ? { kind: "cross", id, path, form: link.form, from: link.from, to: link.to }
    : null;
}

/**
 * A marketecture element: a region, tile, caption or badge (its `origin` the entry's path), or an
 * arrow (an `arrows` entry). The slide's own root region has no path: not edited here.
 */
function marketectureSite(
  compiled: CompiledDiagram,
  id: string,
): EditSite | null {
  const marketecture = compiled.ast?.marketecture;
  const path = originPath(compiled, id);
  if (!marketecture || path === undefined) return null;
  const arrow = marketecture.arrows.find((item) => item.path === path);
  if (arrow)
    return {
      kind: "arrow",
      id,
      path,
      form: arrow.form,
      from: arrow.from,
      to: arrow.to,
    };
  const find = (children: readonly MkChildSpec[]): MkChildSpec | undefined => {
    for (const child of children) {
      if (child.path === path) return child;
      const inner = child.item === "region" ? find(child.children) : undefined;
      if (inner) return inner;
    }
    return undefined;
  };
  const found = find(marketecture.regions);
  if (!found) return null;
  const site: EditSite = { kind: found.item, id, path };
  if (found.item === "region" || found.item === "tile") {
    if (found.unwritten) site.unwritten = found.unwritten;
    if (found.catalogEntry) site.catalogEntry = found.catalogEntry;
  }
  return site;
}

/** A relation end as written: `entity.column`, or the entity alone. */
const endText = (end: ErdEndSpec) =>
  end.column === undefined ? end.entity : `${end.entity}.${end.column}`;

/**
 * A data-model element: a schema frame, a table or view card (its `origin` the `schemas`,
 * `entities` or `views` entry), or a relation line (a `relations` entry).
 */
function erdSite(compiled: CompiledDiagram, id: string): EditSite | null {
  const erd = compiled.ast?.erd;
  const path = originPath(compiled, id);
  if (!erd || path === undefined) return null;
  const relation = erd.relations.find((item) => item.path === path);
  if (relation)
    return {
      kind: "relation",
      id,
      path,
      form: relation.form,
      from: endText(relation.from),
      to: endText(relation.to),
    };
  if (erd.schemas.some((item) => item.path === path))
    return { kind: "erdSchema", id, path };
  const entity = erd.entities.find((item) => item.path === path);
  if (!entity) return null;
  const site: EditSite = { kind: entity.entityType, id, path };
  if (entity.unwritten) site.unwritten = entity.unwritten;
  if (entity.catalogEntry) site.catalogEntry = entity.catalogEntry;
  return site;
}

/** The dialect path a canvas id is drawn from (a kind's own scene, `compiled.origin`). */
function originPath(compiled: CompiledDiagram, id: string): string | undefined {
  const { spec, origin } = compiled;
  if (!spec) return undefined;
  const nodeIndex = spec.nodes.findIndex((node) => node.id === id);
  if (nodeIndex !== -1) return origin[`nodes[${nodeIndex}]`];
  const edgeIndex = spec.edges.findIndex((edge) => edge.id === id);
  return edgeIndex !== -1 ? origin[`edges[${edgeIndex}]`] : undefined;
}

/** The element a target names in `compiled`, when the modal can edit it. */
export function editableEntry(
  compiled: CompiledDiagram,
  id: string,
): EditSite | null {
  const kind = drawnKind(compiled);
  if (kind === "architecture") return architectureSite(compiled, id);
  if (kind === "sequence") return sequenceSite(compiled, id);
  if (kind === "process") return processSite(compiled, id);
  if (kind === "tree") return treeSite(compiled, id);
  if (kind === "marketecture") return marketectureSite(compiled, id);
  if (kind === "erd") return erdSite(compiled, id);
  return null;
}

/** Whether the modal can open on this diagram at all (the kinds built so far). */
export function diagramEditable(compiled: CompiledDiagram): boolean {
  return compiled.ast !== null && EDITABLE_KINDS.has(drawnKind(compiled));
}

/** The current written keys of the target, serialised; `null` when it is gone. */
export function targetFingerprint(
  text: string,
  compiled: CompiledDiagram,
  target: EditTarget,
): string | null {
  const { raw } = parseArchYaml(text);
  if (raw === undefined) return null;
  if (target.kind === "diagram") return JSON.stringify(rootWritten(raw));
  const entry = editableEntry(compiled, target.id);
  return entry ? JSON.stringify([entry.kind, writtenKeys(entry, raw)]) : null;
}

/** What a catalog reference supplies for an element (the inspector's `suppliedBy`). */
export type SuppliedValues = Readonly<Record<string, unknown>>;

/**
 * Open the modal on `target`: its written keys, the values the fields start with, and the
 * fingerprint Save compares against. `null` when the target is not editable here.
 */
export function openEditSession(
  text: string,
  compiled: CompiledDiagram,
  target: EditTarget,
  supplied?: SuppliedValues,
): EditSession | null {
  const { raw } = parseArchYaml(text);
  if (raw === undefined) return null;
  if (target.kind === "diagram") {
    if (!diagramEditable(compiled)) return null;
    const written = rootWritten(raw);
    const values = entryFormValues(SPECS.diagram, ROOT_DEF, written);
    const omit = new Set<string>(NOT_FOR_KIND[drawnKind(compiled)] ?? []);
    const picked: FormValues = {};
    for (const key of ROOT_SIMPLE) {
      if (omit.has(key)) continue;
      const value = values[key];
      if (value !== undefined) picked[key] = value;
    }
    const legend = written.legend;
    const legendCustom = Array.isArray(legend);
    picked.legend = typeof legend === "string" ? legend : "auto";
    const style = isRecord(written.style) ? written.style : {};
    for (const key of STYLE_KEYS) {
      const value = style[key];
      picked[`style.${key}`] = typeof value === "string" ? value : "inherit";
    }
    return {
      target,
      kind: "diagram",
      id: "",
      path: "",
      written,
      values: picked,
      fingerprint: JSON.stringify(written),
      inherited: new Set(),
      referenceSupplied: new Set(),
      legendCustom,
      omit,
    };
  }
  const entry = editableEntry(compiled, target.id);
  if (!entry) return null;
  const written = writtenKeys(entry, raw);
  const unwritten = entry.unwritten ?? [];
  const inherited = new Set<string>(
    unwritten.filter((key) => supplied?.[key] !== undefined),
  );
  const referenceSupplied = new Set<string>(
    Object.keys(supplied ?? {}).filter((key) => supplied?.[key] !== undefined),
  );
  const values = entryFormValues(
    SPECS[entry.kind],
    EDIT_DEFS[entry.kind],
    written,
    inherited,
  );
  // A tree node's title is a string, number or boolean as written (§11.1): the form spec has
  // no field for that union, so the field starts with its text.
  const title = written.title;
  if (
    entry.kind === "treeNode" &&
    (typeof title === "string" ||
      typeof title === "number" ||
      typeof title === "boolean")
  )
    values.title = String(title);
  // The reference is staged as a value too (no field shows it): Change… and Remove stage a new
  // one, and the patch writes it (concept §7.3).
  if (carriesReference(entry.kind) && typeof written.ref === "string")
    values.ref = written.ref;
  // DG-610: a colour key that holds no text (`fill: #1f5f32` unquoted reads as nothing) is
  // staged as what it reads as, so it is never shown as "Not set".
  for (const key of COLOUR_KEYS) {
    if (!fieldKeys(entry.kind).has(key) || !(key in written)) continue;
    const value = written[key];
    if (typeof value === "string" && value !== "") continue;
    values[key] =
      value === null || value === "" ? L.fillEmpty : JSON.stringify(value);
  }
  // DG-286 M6a: the links list is staged as text (a form value holds no objects).
  if (fieldKeys(entry.kind).has("links")) {
    const links = readLinks(written.links);
    if (links !== undefined) values.links = encodeLinks(links);
  }
  return {
    target,
    kind: entry.kind,
    id: entry.id,
    path: entry.path,
    written,
    values,
    fingerprint: JSON.stringify([entry.kind, written]),
    inherited,
    referenceSupplied,
    ...(entry.omit ? { omit: new Set(entry.omit) } : {}),
  };
}

// ── Staged values → patch → text ────────────────────────────────────────────────────────────

/** Whether a staged value differs from the value the modal opened with. */
function differs(a: FormValue | undefined, b: FormValue | undefined): boolean {
  const empty = (v: FormValue | undefined) =>
    v === undefined ||
    v === "" ||
    v === UNSET ||
    (Array.isArray(v) && v.length === 0);
  if (Array.isArray(a) && Array.isArray(b))
    return a.length !== b.length || a.some((item, i) => item !== b[i]);
  if (empty(a) && empty(b)) return false;
  return a !== b;
}

/** Whether anything is staged that differs from what the modal opened with. */
export function isDirty(session: EditSession, staged: FormValues): boolean {
  return Object.keys({ ...session.values, ...staged }).some((key) =>
    differs(session.values[key], staged[key]),
  );
}

/** The keys a field may write: only the modal's fields, never anything else. */
function fieldKeys(kind: EditKind): Set<string> {
  return new Set(EDIT_FIELDS[kind].map((field) => field.key));
}

/** The element's patch: only keys whose staged value changed (DG-14's form semantics). */
export function elementPatch(
  session: EditSession,
  staged: FormValues,
): EntryPatch {
  if (session.kind === "diagram") return {};
  const allowed = fieldKeys(session.kind);
  if (carriesReference(session.kind)) allowed.add("ref");
  // DG-610: a title fill no cell shows is left as it is written.
  if (session.kind === "region" && !titleCellDrawn(staged))
    allowed.delete("titleFill");
  const after: FormValues = {};
  for (const [key, value] of Object.entries(staged)) {
    if (allowed.has(key)) after[key] = value;
  }
  const before: FormValues = {};
  for (const key of Object.keys(after)) {
    const value = session.values[key];
    if (value !== undefined) before[key] = value;
  }
  const patch = withLinks(
    entryFormPatch(
      EDIT_DEFS[session.kind],
      before,
      after,
      session.referenceSupplied,
    ),
  );
  if (session.kind === "step" && "type" in patch) {
    // A key that belongs to one step type is refused on another (`bad-step`), and its field is
    // hidden there: a new type drops what only the old one read.
    const type = patch.type ?? "task";
    const out: Record<string, WriteValue | undefined> = { ...patch };
    // A value staged for it before the change is not written either.
    for (const [key, owner] of Object.entries(STEP_TYPE_KEYS)) {
      if (owner === type) continue;
      if (key in session.written) out[key] = undefined;
      else delete out[key];
    }
    return out;
  }
  if (session.kind === "region" && "type" in patch) {
    // Columns belong to a grid and chevrons to a row (`bad-region` on another type): a new
    // type drops the one it does not take, written or staged.
    const type = patch.type;
    const out: Record<string, WriteValue | undefined> = { ...patch };
    for (const [key, owner] of [
      ["columns", "grid"],
      ["connector", "row"],
    ] as const) {
      if (owner === type) continue;
      if (key in session.written) out[key] = undefined;
      else delete out[key];
    }
    return out;
  }
  return patch;
}

// ── Links (DG-286 M6a) ──────────────────────────────────────────────────────────────────────

/** The links as staged form values: one JSON text per link, in order. */
export function encodeLinks(links: readonly ElementLink[]): string[] {
  return links.map((link) =>
    JSON.stringify(
      link.title === undefined
        ? { to: link.to }
        : { to: link.to, title: link.title },
    ),
  );
}

/** The staged links (`encodeLinks`); an item that is not one is skipped. */
export function stagedLinks(value: FormValue | undefined): ElementLink[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    try {
      return readLinks([JSON.parse(String(item)) as unknown]) ?? [];
    } catch {
      return [];
    }
  });
}

/** A patch's staged links as the file writes them (a plain target when there is no title). */
function withLinks(patch: EntryPatch): EntryPatch {
  const links = patch.links;
  if (!Array.isArray(links)) return patch;
  return {
    ...patch,
    links: stagedLinks(links as string[]).map(linkItem),
  };
}

/** Edit diagram…'s writes: the root keys and the root `style` map's keys that changed. */
export function diagramPatch(
  session: EditSession,
  staged: FormValues,
): { root: EntryPatch; style: EntryPatch } {
  const root: Record<string, WriteValue | undefined> = {};
  const style: Record<string, WriteValue | undefined> = {};
  const before: FormValues = {};
  const after: FormValues = {};
  for (const key of ROOT_SIMPLE) {
    if (staged[key] === undefined) continue;
    after[key] = staged[key];
    const value = session.values[key];
    if (value !== undefined) before[key] = value;
  }
  Object.assign(root, entryFormPatch(ROOT_DEF, before, after));
  if (
    !session.legendCustom &&
    staged.legend !== undefined &&
    differs(session.values.legend, staged.legend)
  ) {
    root.legend = String(staged.legend);
  }
  for (const key of STYLE_KEYS) {
    const name = `style.${key}`;
    if (staged[name] === undefined) continue;
    if (!differs(session.values[name], staged[name])) continue;
    style[key] = staged[name] === "inherit" ? undefined : String(staged[name]);
  }
  return { root, style };
}

/** A token no diagram contains: the stand-in value for a new root `style` map. */
const STYLE_PLACEHOLDER = "atlas-dg286-style-placeholder";

/** Where Edit diagram… puts a new root key: after the title, else the kind, else the version. */
function rootAnchor(raw: Record<string, unknown>): string {
  if ("title" in raw) return "title";
  if ("kind" in raw) return "kind";
  return "diagram";
}

/** Apply Edit diagram…'s writes to `text`; `null` when one cannot be exact. */
function writeDiagram(
  text: string,
  session: EditSession,
  staged: FormValues,
): string | null {
  const { raw } = parseArchYaml(text);
  if (!isRecord(raw)) return null;
  const { root, style } = diagramPatch(session, staged);
  const rootPatch: Record<string, WriteValue | undefined> = { ...root };
  const styleKeys = Object.entries(style);
  const current = isRecord(raw.style) ? raw.style : null;
  const kept = STYLE_KEYS.filter(
    (key) =>
      (current?.[key] !== undefined && !(key in style)) ||
      style[key] !== undefined,
  );
  let styleMap: string | null = null;
  let styleInPlace = false;
  if (styleKeys.length > 0) {
    if (kept.length === 0) {
      // Every style key goes: the map goes with it (an empty `style:` is not a map).
      if (current) rootPatch.style = undefined;
    } else if (current) {
      styleInPlace = true;
    } else {
      // No `style:` yet: the key goes in with the other new root keys, with a placeholder the
      // flow map then replaces (write-back writes no maps).
      const added = styleKeys.filter(([, value]) => value !== undefined);
      styleMap = `{ ${added.map(([key, value]) => `${key}: ${String(value)}`).join(", ")} }`;
      rootPatch.style = STYLE_PLACEHOLDER;
    }
  }
  let next: string | null = text;
  if (Object.keys(rootPatch).length > 0) {
    next = setEntryKeys(next, "", rootPatch, { after: rootAnchor(raw) });
    if (next === null) return null;
  }
  if (styleMap !== null) {
    if (next.split(STYLE_PLACEHOLDER).length !== 2) return null;
    next = next.replace(STYLE_PLACEHOLDER, styleMap);
  }
  if (styleInPlace) next = setEntryKeys(next, "style", style);
  return next;
}

/** The text with the staged values written; `null` when a write cannot be exact. */
export function stagedText(
  text: string,
  compiled: CompiledDiagram,
  session: EditSession,
  staged: FormValues,
): string | null {
  if (session.kind === "diagram") return writeDiagram(text, session, staged);
  const entry = editableEntry(compiled, session.id);
  if (!entry) return null;
  const patch = elementPatch(session, staged);
  if (Object.keys(patch).length === 0) return text;
  const next = writeEntry(text, entry, patch);
  if (next === null || "id" in session.written) return next;
  if (DERIVED_IDS.has(entry.kind)) {
    // A process derives an unwritten id from the ref, the title or the type (docs/dialect-v2.md
    // §9.5): a save that would change it writes the current one, so every reference keeps
    // pointing at the element (concept §89).
    if (processIdAt(next, entry.path) === session.id) return next;
    return writeEntry(text, entry, { ...patch, id: session.id });
  }
  // A tree node, region or tile derives an unwritten id from its ref (docs/dialect-v2.md §8.5,
  // §11): a new reference writes the current id, for the same reason.
  if (!("ref" in patch)) return next;
  if (editableEntry(compileText(next), session.id)?.path === entry.path)
    return next;
  return writeEntry(text, entry, { ...patch, id: session.id });
}

/** One element's patch written in place, by its kind's writer; `null` when it cannot be exact. */
function writeEntry(
  text: string,
  entry: EditSite,
  patch: EntryPatch,
): string | null {
  if (entry.kind === "message")
    return setMessageKeys(
      text,
      { path: entry.path, form: entry.form ?? "object" },
      patch,
    );
  if (entry.kind === "treeNode")
    return setTreeNodeKeys(text, entry.path, patch);
  if (
    entry.kind === "region" ||
    entry.kind === "tile" ||
    entry.kind === "caption" ||
    entry.kind === "badge"
  )
    return setMkEntryKeys(text, entry.path, patch);
  if (
    entry.kind === "erdSchema" ||
    entry.kind === "table" ||
    entry.kind === "view"
  )
    return setErdEntryKeys(text, entry.path, patch);
  if (entry.kind === "relation")
    return setRelationKeys(
      text,
      { path: entry.path, form: entry.form ?? "object" },
      patch,
    );
  if (
    entry.kind === "flow" ||
    entry.kind === "next" ||
    entry.kind === "cross" ||
    entry.kind === "arrow"
  )
    return setFlowKeys(
      text,
      { path: entry.path, form: entry.form ?? "object" },
      patch,
    );
  return setEntryKeys(text, entry.path, patch);
}

/** The kinds whose unwritten id follows from what the modal edits. */
const DERIVED_IDS: ReadonlySet<EditKind> = new Set(["lane", "phase", "step"]);

/** The id the process entry at `path` has in `text`. */
function processIdAt(text: string, path: string): string | undefined {
  const process = compileText(text).ast?.process;
  if (!process) return undefined;
  return [...process.lanes, ...process.phases, ...process.steps].find(
    (item) => item.path === path,
  )?.id;
}

export type SaveResult =
  | { kind: "saved" }
  | { kind: "unchanged" }
  | { kind: "conflict" }
  | { kind: "gone" }
  | { kind: "failed" };

/**
 * The modal's Save: one `applyEdit` (one undo step, `historyActions.transaction` keeps it apart
 * from typing just before or after), as an explicit save, so it passes the lens and story part
 * of the guard. It writes nothing when the element changed since the modal opened.
 */
export function saveEditSession(
  session: EditSession,
  staged: FormValues,
): SaveResult {
  let result: SaveResult = { kind: "failed" };
  historyActions.transaction(() =>
    editActions.applyEdit(
      (text, compiled) => {
        const now = targetFingerprint(text, compiled, session.target);
        if (now === null) {
          result = { kind: "gone" };
          return null;
        }
        if (now !== session.fingerprint) {
          result = { kind: "conflict" };
          return null;
        }
        const next = stagedText(text, compiled, session, staged);
        if (next === null) {
          result = { kind: "failed" };
          return null;
        }
        result = next === text ? { kind: "unchanged" } : { kind: "saved" };
        return next;
      },
      { explicitSave: true },
    ),
  );
  return result;
}

/** Whether the element changed (or went) since the modal opened. */
export function sessionState(
  text: string,
  compiled: CompiledDiagram,
  session: EditSession,
): "current" | "conflict" | "gone" {
  const now = targetFingerprint(text, compiled, session.target);
  if (now === null) return "gone";
  return now === session.fingerprint ? "current" : "conflict";
}

// ── Validation ──────────────────────────────────────────────────────────────────────────────

/** An integer field's staged text, checked against its bounds. */
export function integerProblem(
  field: Pick<EditField, "min" | "max">,
  input: string,
): string | null {
  if (input.trim() === "") return null;
  const value = Number(input);
  const min = field.min ?? 1;
  if (
    !/^\s*-?\d+\s*$/.test(input) ||
    !Number.isInteger(value) ||
    value < min ||
    (field.max !== undefined && value > field.max)
  )
    return L.wholeNumber(min, field.max);
  return null;
}

/**
 * The fields whose staged value the dialect refuses: an error the candidate text has at the
 * field's key that the current text does not. Plain copy only, never the validator's wording.
 */
export function fieldProblems(
  text: string,
  compiled: CompiledDiagram,
  session: EditSession,
  staged: FormValues,
  compile: (text: string) => CompiledDiagram = compileText,
): Record<string, string> {
  const candidate = stagedText(text, compiled, session, staged);
  if (candidate === null || candidate === text) return {};
  const after = compile(candidate);
  const key = (issue: { path: string; code: string; message: string }) =>
    `${issue.path}\u0000${issue.code}\u0000${issue.message}`;
  const before = new Set(
    compiled.issues.filter((i) => i.severity === "error").map(key),
  );
  // The entry's path in the candidate: the same, since only its own keys changed.
  const prefix = session.path === "" ? "" : `${session.path}.`;
  const keys = new Set(EDIT_FIELDS[session.kind].map((f) => f.key));
  const out: Record<string, string> = {};
  for (const issue of after.issues) {
    if (issue.severity !== "error" || before.has(key(issue))) continue;
    if (!issue.path.startsWith(prefix)) continue;
    const rest = issue.path.slice(prefix.length);
    const name = rest.split(/[.[]/, 1)[0] ?? "";
    const field =
      session.kind === "diagram" && name === "style"
        ? rest.startsWith("style.visual")
          ? "style.visual"
          : "style.technical"
        : name;
    if (keys.has(field)) out[field] = L.invalid;
  }
  return out;
}

/** DG-610: why a colour key's value is not drawn, or undefined when it is. */
export function fillProblem(
  value: FormValue | undefined,
  offBrand: boolean,
): string | undefined {
  if (typeof value !== "string" || value === UNSET) return undefined;
  if ((FILL_NAMES as readonly string[]).includes(value)) return undefined;
  if (value === L.fillEmpty) return L.fillNotWritten;
  if (!parseCustomColour(value)) return L.fillUnreadable;
  return offBrand ? undefined : L.fillOnBrand;
}

/** The colour keys whose newly staged value is refused: these block Save. */
export function fillProblems(
  session: EditSession,
  staged: FormValues,
  offBrand: boolean,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (session.kind === "diagram") return out;
  for (const key of COLOUR_KEYS) {
    if (!fieldKeys(session.kind).has(key)) continue;
    if (key === "titleFill" && !titleCellDrawn(staged)) continue;
    // As written, not `differs`: an emptied custom field is not "Not set".
    if (staged[key] === session.values[key]) continue;
    const problem = fillProblem(staged[key], offBrand);
    if (problem) out[key] = problem;
  }
  return out;
}

// ── Tabs ────────────────────────────────────────────────────────────────────────────────────

/** The fields of one tab the element shows now, less the keys `omit` names. */
export function tabFields(
  kind: EditKind,
  tab: EditTab,
  staged: FormValues,
  omit?: ReadonlySet<string>,
): EditField[] {
  return EDIT_FIELDS[kind].filter(
    (field) =>
      field.tab === tab &&
      !omit?.has(field.key) &&
      (field.visible?.(staged) ?? true),
  );
}

/**
 * The tabs this element shows: a tab with nothing for the element is left out. Technical always
 * shows (the internal name, the connection's ends, or the file's version and kind); Reference &
 * links shows for an element that can carry a reference or links.
 */
export function visibleTabs(
  kind: EditKind,
  staged: FormValues,
  omit?: ReadonlySet<string>,
): EditTab[] {
  return EDIT_TABS.filter((tab) => {
    if (tab === "technical") return true;
    if (tab === "reference" && carriesReference(kind)) return true;
    return tabFields(kind, tab, staged, omit).length > 0;
  });
}

/** A tab's name for this kind (Edit diagram… calls its layout tab "Layout"). */
export function tabLabel(kind: EditKind, tab: EditTab): string {
  return kind === "diagram" && tab === "layout"
    ? L.diagramLayoutTab
    : L.tabs[tab];
}

// ── Identity, header, read-only inner elements ─────────────────────────────────────────────

/** The modal header's type: "Node", "Note", "Zone", "Connection", "Step", … or "Diagram". */
export function kindLabel(session: Pick<EditSession, "kind" | "values">) {
  if (session.kind === "node" && session.values.type === "note")
    return L.kind.note;
  if (session.kind === "step" && session.values.type === "annotation")
    return L.kind.annotation;
  return L.kind[session.kind];
}

/** What a node's `ref` names: a catalog component, another diagram, or nothing. */
export function identityOf(
  ref: unknown,
): { form: "catalog" | "diagram"; ref: string } | null {
  if (typeof ref !== "string" || ref === "") return null;
  const form = refForm(ref);
  return form ? { form, ref } : null;
}

// ── Identity: Change… and Remove (concept §7.3, §7.4) ──────────────────────────────────────

/**
 * What a catalog entry supplies to an element of `kind` that does not write the key, as the
 * compiler narrows it: a lane, step or tree node takes the title and icon; a region or tile its
 * short tile name (else its name) and icon, a tile also its caption; a participant the title and
 * icon, and its type when the entry is an actor or a datastore (docs/dialect-v2.md §7, §8.2, §9,
 * §11); a node all of `suppliedBy`.
 */
export function catalogSupplies(
  kind: EditKind,
  entry: CatalogRefEntry,
  catalog: CatalogLookup,
): SuppliedValues {
  const all = suppliedBy(entry, catalog) as unknown as SuppliedValues;
  const pick = (keys: readonly string[]) => {
    const out: Record<string, unknown> = {};
    for (const key of keys) if (all[key] !== undefined) out[key] = all[key];
    return out;
  };
  if (kind === "lane" || kind === "step" || kind === "treeNode")
    return pick(["title", "icon"]);
  if (kind === "region" || kind === "tile") {
    const out: Record<string, unknown> = {
      [kind === "region" ? "title" : "label"]: entry.tile?.short ?? entry.label,
    };
    if (entry.icon) out.icon = entry.icon;
    if (kind === "tile" && entry.tile?.caption !== undefined)
      out.caption = entry.tile.caption;
    return out;
  }
  if (kind !== "participant") return all;
  const out = pick(["title", "icon"]);
  if (all.type === "actor") out.type = "actor";
  if (all.type === "datastore") out.type = "database";
  return out;
}

/**
 * What a workspace diagram or component supplies to an element of `kind`: an architecture node
 * takes its title (and, once it is read, its icon and description; docs/dialect-v1.md §2.4).
 * Every other kind's `ws/` ref is a drill-in that supplies nothing (docs/dialect-v2.md §7, §8.10).
 */
export function workspaceSupplies(
  kind: EditKind,
  title: string,
): SuppliedValues {
  return kind === "node" && title !== "" ? { title } : {};
}

/** Whether an element of `kind` may name a workspace diagram (a step only as a subprocess). */
export function takesWorkspaceReference(
  kind: EditKind,
  staged: FormValues,
): boolean {
  if (kind === "step") return staged.type === "subprocess";
  return carriesReference(kind);
}

/** One row of the comparison: a value the person wrote that the new reference also supplies. */
export interface IdentityRow {
  key: string;
  label: string;
  /** The person's value, as text (an icon is its key, a list joined). */
  mine: string;
  /** The new reference's value, as text. */
  theirs: string;
}

const shownValue = (value: unknown): string =>
  Array.isArray(value)
    ? value.map(String).join(", ")
    : value === undefined || value === null || value === UNSET
      ? ""
      : String(value);

/**
 * The comparison a new identity asks (§7.4): the modal's fields, in their order, whose staged
 * value the person wrote and the new reference also supplies, with a different value. None:
 * the change applies directly.
 */
export function identityRows(
  session: EditSession,
  staged: FormValues,
  supplied: SuppliedValues,
): IdentityRow[] {
  if (session.kind === "diagram") return [];
  const rows: IdentityRow[] = [];
  for (const field of EDIT_FIELDS[session.kind]) {
    const mine = shownValue(staged[field.key]);
    const theirs = shownValue(supplied[field.key]);
    if (mine === "" || theirs === "" || mine === theirs) continue;
    rows.push({ key: field.key, label: field.label, mine, theirs });
  }
  return rows;
}

/** A new identity, staged: the reference (`null`: the element becomes custom). */
export interface IdentityChange {
  ref: string | null;
  /** What the new reference supplies (nothing for `null`). */
  supplied: SuppliedValues;
  /** The comparison's unticked keys: the person's value goes, so the reference supplies it. */
  drop: readonly string[];
  /**
   * Remove: what the old reference supplied. The title (or label) and icon the element showed
   * are staged as its own values, so it looks the same once custom.
   */
  previous?: SuppliedValues;
}

/** The keys a custom element keeps from the reference it leaves: what it was drawn with. */
const KEPT_ON_REMOVE = ["title", "label", "icon"] as const;

/**
 * Stage a new identity (still only staged until Save, §7.4): the `ref` value, the unticked
 * keys removed, and the session's reading of what the reference supplies, so the fields show
 * the new reference's values as inherited and an emptied field is not written as empty for a
 * reference that no longer supplies it.
 */
export function stageIdentity(
  session: EditSession,
  staged: FormValues,
  change: IdentityChange,
): { session: EditSession; staged: FormValues } {
  const next: FormValues = { ...staged, ref: change.ref ?? UNSET };
  for (const key of change.drop) next[key] = UNSET;
  if (change.ref === null && change.previous) {
    const fields = fieldKeys(session.kind);
    for (const key of KEPT_ON_REMOVE) {
      const value = change.previous[key];
      if (
        fields.has(key) &&
        typeof value === "string" &&
        value !== "" &&
        shownValue(next[key]) === ""
      )
        next[key] = value;
    }
  }
  const supplies = Object.keys(change.supplied).filter(
    (key) => change.supplied[key] !== undefined,
  );
  return {
    session: {
      ...session,
      inherited: new Set(
        supplies.filter((key) => shownValue(next[key]) === ""),
      ),
      referenceSupplied: new Set(supplies),
    },
    staged: next,
  };
}

// ── DG-286 M5: Add node here… (concept §10) ──────────────────────────────────────────────────

/** Where Add node here… puts the node, and what it is. */
export interface NewNodePlan {
  /** The zone the node goes into; `null`: the top level. */
  into: string | null;
  /** Under `layout: manual`, the clicked point, relative to `into` (integers). */
  position?: { x: number; y: number };
  /** The chosen identity; `null` for a blank node. */
  ref: string | null;
  /** The name the id starts from; a blank node is written with it as its title. */
  title: string;
}

/** A blank node's first title. */
export const NEW_NODE_TITLE = "New node";

/** A new node's id: its title's slug (`node` when empty), not taken by a node or a zone. */
export function newNodeId(compiled: CompiledDiagram, title: string): string {
  const ast = compiled.ast;
  const taken = new Set<string>([
    ...(ast?.nodes.map((node) => node.id) ?? []),
    ...(ast?.zones.map((zone) => zone.id) ?? []),
  ]);
  return uniqueId(slugBase(title, "node", "node"), taken, "-");
}

/** The text with the planned node appended to its zone's children (or `nodes:`) as `id`. */
export function insertNewNode(
  text: string,
  compiled: CompiledDiagram,
  plan: NewNodePlan,
  id: string,
): string | null {
  const ast = compiled.ast;
  if (!ast || drawnKind(compiled) !== "architecture") return null;
  let listPath = "nodes";
  if (plan.into !== null) {
    const zone = ast.zones.find((one) => one.id === plan.into);
    if (!zone) return null;
    listPath = `${zone.path}.children`;
  }
  let item = nodeItem(
    plan.ref === null ? { id, title: plan.title } : { id, ref: plan.ref },
  );
  if (plan.position && ast.layout === "manual")
    item += `  position: { x: ${Math.round(plan.position.x)}, y: ${Math.round(plan.position.y)} }\n`;
  return appendEntries(text, listPath, [item]);
}

/** The text and compile the modal edits a new node in: the live text with the node added. */
export interface NewNodeDraft {
  text: string;
  compiled: CompiledDiagram;
}

export function newNodeDraft(
  text: string,
  compiled: CompiledDiagram,
  plan: NewNodePlan,
  id: string,
): NewNodeDraft | null {
  const next = insertNewNode(text, compiled, plan, id);
  return next === null ? null : { text: next, compiled: compileText(next) };
}

/**
 * Open the modal on a node not yet in the text: a session on the draft, pre-filled from the
 * choice (§10.3). `null` when the node cannot go there.
 */
export function openNewNodeSession(
  text: string,
  compiled: CompiledDiagram,
  plan: NewNodePlan,
  supplied?: SuppliedValues,
): { id: string; session: EditSession } | null {
  const id = newNodeId(compiled, plan.title);
  const draft = newNodeDraft(text, compiled, plan, id);
  if (!draft) return null;
  const session = openEditSession(
    draft.text,
    draft.compiled,
    { kind: "element", id },
    supplied,
  );
  return session ? { id, session } : null;
}

/** The title a new node is saved under, for its id: the staged one, else what it started as. */
function newNodeTitle(
  plan: NewNodePlan,
  staged: FormValues,
  supplied?: SuppliedValues,
): string {
  const own = shownValue(staged.title);
  if (own !== "") return own;
  const theirs = supplied?.title;
  return typeof theirs === "string" && theirs !== "" ? theirs : plan.title;
}

/**
 * Save a new node (§10.4): one undo step that adds it, under an id derived from its final
 * title and unique in the text as it is now, with the staged values. Cancel never calls this,
 * so it adds nothing.
 */
export function saveNewNode(
  plan: NewNodePlan,
  session: EditSession,
  staged: FormValues,
  supplied?: SuppliedValues,
): SaveResult & { id?: string } {
  let result: SaveResult & { id?: string } = { kind: "failed" };
  historyActions.transaction(() =>
    editActions.applyEdit(
      (text, compiled) => {
        const id = newNodeId(compiled, newNodeTitle(plan, staged, supplied));
        const draft = newNodeDraft(text, compiled, plan, id);
        const site = draft && editableEntry(draft.compiled, id);
        if (!draft || !site) {
          result = { kind: "gone" };
          return null;
        }
        const placed: EditSession = {
          ...session,
          target: { kind: "element", id },
          id,
          path: site.path,
        };
        const next = stagedText(draft.text, draft.compiled, placed, staged);
        if (next === null) return null;
        result = { kind: "saved", id };
        return next;
      },
      { explicitSave: true },
    ),
  );
  return result;
}

/** The component an element inside an expanded component belongs to: its instance's title. */
export function innerComponentName(
  compiled: CompiledDiagram,
  id: string,
  componentPath: string,
): string {
  const graph = compiled.graph;
  let best: { id: string; title: string } | null = null;
  for (const node of graph?.nodes ?? []) {
    if (!id.startsWith(`${node.id}.`)) continue;
    if (best && best.id.length >= node.id.length) continue;
    const title = (node.data as { title?: unknown } | undefined)?.title;
    best = { id: node.id, title: typeof title === "string" ? title : node.id };
  }
  if (best) return best.title;
  const base = componentPath.split("/").at(-1) ?? componentPath;
  return base.replace(/\.ya?ml$/i, "");
}

// ── Delete ──────────────────────────────────────────────────────────────────────────────────

export interface DeleteConsequences {
  /** Elements inside a deleted zone (nested or by `parent:`). */
  nested: number;
  /** Connections that touch what is deleted. */
  connections: number;
  /** Notes anchored to what is deleted. */
  notes: number;
  /** A sequence: messages to or from a deleted participant. */
  messages?: number;
  /** A sequence: fragments left with no message. */
  fragments?: number;
  /** A process: annotations left with no step to explain. */
  annotations?: number;
}

/** What a sequence delete of the element at `site` names. */
function sequenceTarget(site: EditSite): SequenceDelete | null {
  if (site.kind === "participant") return { participant: site.id };
  if (site.kind === "message") return { messages: [site.path] };
  if (site.kind === "fragment") return { fragment: site.path };
  if (site.kind === "seqNote") return { note: site.path };
  return null;
}

/** A sequence delete's plan, made on `text` (the compiled sequence is the same text's). */
function sequencePlan(text: string, compiled: CompiledDiagram, site: EditSite) {
  const sequence = compiled.ast?.sequence;
  const target = sequenceTarget(site);
  return sequence && target ? planSequenceDelete(text, sequence, target) : null;
}

/** What a process delete of the element at `site` names. */
function processTarget(site: EditSite): ProcessDelete | null {
  if (site.kind === "lane") return { lane: site.id };
  if (site.kind === "phase") return { phase: site.id };
  if (site.kind === "step") return { step: site.path };
  if (site.kind === "next") return { next: site.path };
  return null;
}

function processPlan(compiled: CompiledDiagram, site: EditSite) {
  const process = compiled.ast?.process;
  const target = processTarget(site);
  return process && target ? planProcessDelete(process, target) : null;
}

/** A tree delete's plan: a node with its subtree, or a cross link alone. */
function treePlan(compiled: CompiledDiagram, site: EditSite) {
  const ast = compiled.ast;
  if (!ast?.tree || (site.kind !== "treeNode" && site.kind !== "cross"))
    return null;
  return planTreeDelete(ast.tree, ast.notes, site.path);
}

/** A marketecture delete's plan: an entry with what is inside it, or an arrow alone. */
function marketecturePlan(compiled: CompiledDiagram, site: EditSite) {
  const ast = compiled.ast;
  if (!ast?.marketecture) return null;
  return planMkDelete(ast.marketecture, ast.notes, site.path);
}

/** A data-model delete's plan: a schema with its tables, a table, view or relation. */
function erdPlan(compiled: CompiledDiagram, site: EditSite) {
  const ast = compiled.ast;
  if (!ast?.erd) return null;
  return planErdDelete(ast.erd, ast.notes, site.path);
}

/** What else a delete of `id` removes, counted from the paths DG-14's delete removes. */
export function deleteConsequences(
  compiled: CompiledDiagram,
  id: string,
  text?: string,
): DeleteConsequences {
  const none = { nested: 0, connections: 0, notes: 0 };
  const entry = editableEntry(compiled, id);
  const ast = compiled.ast;
  if (!entry || !ast) return none;
  if (drawnKind(compiled) === "erd") {
    const plan = erdPlan(compiled, entry);
    return plan
      ? {
          nested: plan.entities.length,
          connections: plan.relations.length,
          notes: plan.notes.length,
        }
      : none;
  }
  if (drawnKind(compiled) === "marketecture") {
    const plan = marketecturePlan(compiled, entry);
    return plan
      ? {
          nested: plan.nested,
          connections: plan.arrows.length,
          notes: plan.notes.length,
        }
      : none;
  }
  if (drawnKind(compiled) === "tree") {
    const plan = treePlan(compiled, entry);
    return plan
      ? {
          nested: plan.nested,
          connections: plan.cross.length,
          notes: plan.notes.length,
        }
      : none;
  }
  if (drawnKind(compiled) === "process") {
    const plan = processPlan(compiled, entry);
    if (!plan) return none;
    const out: DeleteConsequences = {
      nested: plan.steps,
      connections: plan.next,
      notes: 0,
    };
    if (plan.annotations > 0) out.annotations = plan.annotations;
    return out;
  }
  if (ast.sequence) {
    const plan =
      text === undefined ? null : sequencePlan(text, compiled, entry);
    if (!plan) return none;
    // A fragment's own nested fragments are "inside it"; any other fragment the delete takes
    // is one left with no message.
    const nested = entry.kind === "fragment" ? plan.fragments : 0;
    const out: DeleteConsequences = {
      nested,
      connections: 0,
      notes: plan.notes,
    };
    if (plan.messages > 0) out.messages = plan.messages;
    if (entry.kind !== "fragment" && plan.fragments > 0)
      out.fragments = plan.fragments;
    return out;
  }
  if (entry.kind === "flow") return none;
  const paths = new Set(pathsToDelete(compiled, [id], []));
  const inside = (path: string) =>
    path !== entry.path &&
    (paths.has(path) || path.startsWith(`${entry.path}.`));
  return {
    nested: [...ast.zones, ...ast.nodes].filter((item) => inside(item.path))
      .length,
    connections: ast.flows.filter((flow) => paths.has(flow.path)).length,
    notes: ast.notes.filter((note) => paths.has(note.path)).length,
  };
}

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** The delete confirm's sentence about what goes with the element. */
export function deleteDescription(consequences: DeleteConsequences): string {
  const parts: string[] = [];
  if (consequences.nested > 0)
    parts.push(
      count(consequences.nested, "element inside it", "elements inside it"),
    );
  if (consequences.connections > 0)
    parts.push(
      count(consequences.connections, "connection to it", "connections to it"),
    );
  const messages = consequences.messages ?? 0;
  if (messages > 0)
    parts.push(
      count(messages, "message to or from it", "messages to or from it"),
    );
  if (consequences.notes > 0)
    parts.push(count(consequences.notes, "note on it", "notes on it"));
  const annotations = consequences.annotations ?? 0;
  if (annotations > 0)
    parts.push(count(annotations, "annotation on it", "annotations on it"));
  const fragments = consequences.fragments ?? 0;
  if (fragments > 0)
    parts.push(
      count(
        fragments,
        "fragment with no message left",
        "fragments with no message left",
      ),
    );
  if (parts.length === 0) return L.undoHint;
  const total =
    consequences.nested +
    consequences.connections +
    consequences.notes +
    messages +
    fragments +
    annotations;
  const list =
    parts.length === 1
      ? parts[0]!
      : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)!}`;
  return `${list} ${total === 1 ? "is" : "are"} deleted too. ${L.undoHint}`;
}

/** Delete the element and what goes with it: one text edit, one undo step. */
export function deleteEditTarget(
  compiled: CompiledDiagram,
  id: string,
): boolean {
  const entry = editableEntry(compiled, id);
  if (!entry) return false;
  // The confirm is an explicit choice, as Save is: it passes the lens and story part of the guard.
  const explicit = { explicitSave: true };
  if (drawnKind(compiled) === "erd") {
    // A data model plans its own delete (a schema takes its tables), as a marketecture does.
    const done = historyActions.transaction(() =>
      editActions.applyEdit((text, now) => {
        const site = editableEntry(now, id);
        const plan = site ? erdPlan(now, site) : null;
        return plan ? applyErdDelete(text, plan) : null;
      }, explicit),
    );
    if (done) diagramActions.select(null, "canvas");
    return done;
  }
  if (drawnKind(compiled) === "marketecture") {
    // A marketecture plans its own delete (a region takes what is inside it), as a tree does.
    const done = historyActions.transaction(() =>
      editActions.applyEdit((text, now) => {
        const site = editableEntry(now, id);
        const plan = site ? marketecturePlan(now, site) : null;
        return plan ? applyMkDelete(text, plan) : null;
      }, explicit),
    );
    if (done) diagramActions.select(null, "canvas");
    return done;
  }
  if (drawnKind(compiled) === "tree") {
    // A tree plans its own delete (a node takes its subtree), as a process does.
    const done = historyActions.transaction(() =>
      editActions.applyEdit((text, now) => {
        const site = editableEntry(now, id);
        const plan = site ? treePlan(now, site) : null;
        return plan ? applyTreeDelete(text, plan) : null;
      }, explicit),
    );
    if (done) diagramActions.select(null, "canvas");
    return done;
  }
  if (drawnKind(compiled) === "process") {
    // A process plans its own delete, as a sequence does.
    const done = historyActions.transaction(() =>
      editActions.applyEdit((text, now) => {
        const site = editableEntry(now, id);
        const plan = site ? processPlan(now, site) : null;
        return plan ? applyProcessDelete(text, plan) : null;
      }, explicit),
    );
    if (done) diagramActions.select(null, "canvas");
    return done;
  }
  if (compiled.ast?.sequence) {
    // DG-14's canvas delete removes architecture entries only: a sequence plans its own.
    const done = historyActions.transaction(() =>
      editActions.applyEdit((text, now) => {
        const site = editableEntry(now, id);
        const plan = site ? sequencePlan(text, now, site) : null;
        return plan ? applySequenceDelete(text, plan) : null;
      }, explicit),
    );
    if (done) diagramActions.select(null, "canvas");
    return done;
  }
  return historyActions.transaction(() =>
    entry.kind === "flow"
      ? editActions.deleteElements([], [id], explicit)
      : editActions.deleteElements([id], [], explicit),
  );
}

// ── Preview ─────────────────────────────────────────────────────────────────────────────────

/** Keys the element-alone preview leaves out: they name other elements or fixed places. */
const PREVIEW_OMIT = new Set([
  "parent",
  "position",
  "size",
  "children",
  "supports",
  "stage",
  "stages",
  "peers",
  "crosscut",
  "expand",
]);

function applyPatch(
  record: Readonly<Record<string, unknown>>,
  patch: EntryPatch,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (!PREVIEW_OMIT.has(key)) out[key] = value;
  }
  for (const [key, value] of Object.entries(patch)) {
    if (PREVIEW_OMIT.has(key)) continue;
    if (value === undefined) delete out[key];
    else out[key] = value;
  }
  if (out.layoutRole === "crosscut") delete out.layoutRole;
  return out;
}

/** A process step's keys the step-alone preview also leaves out: its cell and its targets. */
const STEP_PREVIEW_OMIT = ["lane", "phase", "at"] as const;

const titleOf = (compiled: CompiledDiagram, id: string): string => {
  const ast = compiled.ast;
  const found =
    ast?.nodes.find((node) => node.id === id) ??
    ast?.zones.find((zone) => zone.id === id);
  return found?.title || id;
};

/**
 * The preview's own small diagram: the element alone with the staged values, drawn by the same
 * renderer as the canvas. A connection gets two stand-ins named after its ends; a zone up to
 * three stand-ins for what is inside it. Edit diagram… previews the whole staged text.
 */
export function previewText(
  text: string,
  compiled: CompiledDiagram,
  session: EditSession,
  staged: FormValues,
): string | null {
  if (
    session.kind === "diagram" ||
    session.kind === "fragment" ||
    session.kind === "seqNote" ||
    session.kind === "lane" ||
    session.kind === "phase" ||
    session.kind === "cross" ||
    session.kind === "region" ||
    session.kind === "arrow" ||
    session.kind === "erdSchema" ||
    session.kind === "relation"
  )
    return stagedText(text, compiled, session, staged);
  const { raw } = parseArchYaml(text);
  if (!isRecord(raw)) return null;
  const root: Record<string, unknown> = {};
  for (const key of [
    "diagram",
    "kind",
    "direction",
    "nodeStyle",
    "theme",
    "style",
    "styles",
    // DG-610: without it a custom colour is not drawn.
    "brand",
  ]) {
    if (key in raw) root[key] = raw[key];
  }
  root.legend = "none";
  const element = applyPatch(session.written, elementPatch(session, staged));
  if (
    session.kind === "tile" ||
    session.kind === "caption" ||
    session.kind === "badge"
  ) {
    // The entry alone in a plain row, at its own size (no sheet to fill), its place left out.
    for (const key of ["weight", "slot", "span"]) delete element[key];
    if ("items" in raw) root.items = raw.items;
    root.sheet = "free";
    root.regions = [
      { type: "row", children: [{ ...element, id: session.id }] },
    ];
    return stringify(root);
  }
  if (session.kind === "table" || session.kind === "view") {
    // The table or view alone with its columns, outside any schema.
    delete element.schema;
    root[session.kind === "table" ? "entities" : "views"] = [
      { ...element, id: session.id },
    ];
    return stringify(root);
  }
  if (session.kind === "treeNode") {
    // The node alone, as a root: a root has no line from a parent to label.
    delete element.linkLabel;
    root.nodes = [{ ...element, id: session.id }];
  } else if (session.kind === "step") {
    for (const key of STEP_PREVIEW_OMIT) delete element[key];
    root.steps = [{ ...element, id: session.id }];
  } else if (session.kind === "next") {
    const from = String(session.written.from ?? "");
    const to = String(session.written.to ?? "");
    const ends = from === to ? [from] : [from, to];
    const steps = compiled.ast?.process?.steps ?? [];
    root.steps = ends.map((id) => {
      const step = steps.find((item) => item.id === id);
      return {
        id,
        ...(step && step.type !== "task" ? { type: step.type } : {}),
        ...(step?.title ? { title: step.title } : {}),
      };
    });
    root.next = [{ ...element, from, to }];
  } else if (session.kind === "participant") {
    root.participants = [{ ...element, id: session.id }];
  } else if (session.kind === "message") {
    const from = String(session.written.from ?? "");
    const to = String(session.written.to ?? "");
    const ends = from === to ? [from] : [from, to];
    const participants = compiled.ast?.sequence?.participants ?? [];
    root.participants = ends.map((id) => ({
      id,
      title: participants.find((p) => p.id === id)?.title || id,
    }));
    root.messages = [{ ...element, from, to }];
  } else if (session.kind === "node") {
    root.nodes = [{ ...element, id: session.id }];
  } else if (session.kind === "zone") {
    const children = [
      ...(compiled.ast?.nodes ?? []),
      ...(compiled.ast?.zones ?? []),
    ]
      .filter((item) => item.parent === session.id)
      .slice(0, 3)
      .map((item) => ({
        id: item.id,
        title: item.title || item.id,
      }));
    root.zones = [
      {
        ...element,
        id: session.id,
        collapsed: false,
        ...(children.length > 0 ? { children } : {}),
      },
    ];
  } else {
    const from = endHead(String(session.written.from ?? ""));
    const to = endHead(String(session.written.to ?? ""));
    const ends = from === to ? [from] : [from, to];
    root.nodes = ends.map((id) => ({ id, title: titleOf(compiled, id) }));
    const flow: Record<string, unknown> = { ...element, from, to };
    delete flow.direction;
    root.flows = [flow];
  }
  return stringify(root);
}

// ── Defaults ────────────────────────────────────────────────────────────────────────────────

/** Whether a field has a definition default, so its select offers no "Not set". */
export function fieldHasDefault(kind: EditKind, key: string): boolean {
  if (kind === "diagram" && (key === "legend" || key.startsWith("style.")))
    return true;
  const def = EDIT_DEFS[kind];
  const own = (def.fields as Record<string, { default?: unknown } | undefined>)[
    key
  ];
  if (own) return own.default !== undefined;
  for (const group of def.groups) {
    const field = (
      group.fields as Record<string, { default?: unknown } | undefined>
    )[key];
    if (field) return field.default !== undefined;
  }
  return false;
}
