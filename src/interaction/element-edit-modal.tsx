/**
 * DG-286 M1 — the element edit modal: Edit…, Delete… and Edit diagram… in the canvas's
 * right-click menu, and the dialogs they open. The model (fields, staged values, the exact
 * write, the conflict check, the delete count) is `state/element-edit.ts`; this file draws it.
 *
 * - The modal is a brand-ui dialog (`DialogShell`, size `xl`), an overlay: it docks nowhere, so
 *   opening or closing it changes no pane width, camera, selection or editor scroll.
 * - Nothing is written until Save; Save is one text edit (one undo step). Cancel, the close
 *   button, Escape or a click outside with changes staged asks first (brand-ui's dismiss guard).
 * - The preview draws the element alone with the same renderer as the canvas, in the current
 *   lens, from the staged values.
 * - An element inside an expanded component opens read-only, with the existing open path.
 */
import {
  useDeferredValue,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Checkbox,
  CopyableValue,
  Dialog,
  FieldControl,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldRoot,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  TagInput,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Text,
  Textarea,
  cn,
  useDialogDismissGuard,
  type FormValue,
  type FormValues,
} from "@elabs-ai/components-ui";
import {
  Box,
  Columns3,
  Eye,
  Group,
  MoveRight,
  Rows3,
  Square,
  SquareDashed,
  StickyNote,
  Table2,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { currentCatalog } from "../catalog/catalog-bundle";
import { ReactFlowProvider } from "../compat/flow";
import { kindIcon } from "../managed/asset-kinds";
import type { PartPick } from "../managed/reference-picker/model";
import {
  identityChoice,
  referenceOfPick,
} from "../managed/reference-picker/model";
import {
  CHOOSE_REFERENCE_LABELS,
  ReferencePickerDialog,
} from "../managed/reference-picker/reference-picker-dialog";
import { CatalogChooser } from "../managed/reference-picker/catalog-chooser";
import { useDrawingSystemLabel } from "../managed/brand-switch";
import { DESIGN_PROPERTIES_LABELS } from "../managed/design-properties-labels";
import { useShownManagedDocument } from "../managed/document-store";
import { ArchMark } from "../nodes/arch-mark";
import { LiveCanvas } from "../panes/live-view";
import { ColourChoiceField } from "../shell/colour-choice-field";
import { DialogShell } from "../shell/dialog-shell";
import {
  ELEMENT_EDIT_BODY_CLASS,
  ELEMENT_EDIT_FRAME_CLASS,
  ELEMENT_EDIT_GRID_CLASS,
  ELEMENT_EDIT_HEADER_CLASS,
  ELEMENT_EDIT_PANEL_CLASS,
  ELEMENT_EDIT_PREVIEW_BESIDE_QUERY,
  ELEMENT_EDIT_TOUCH_CLASS,
  PHONE_SHEET_CLASS,
} from "../shell/dialog-sizes";
import { useLens } from "../shell/lens-store";
import { openDoc } from "../shell/mode-store";
import {
  COLOUR_KEYS,
  canonicalColour,
  parseCustomColour,
  readBrand,
} from "../spec/brand-rules.mjs";
import {
  FILL_LABEL,
  FILL_NAMES,
  fillProperty,
} from "../spec/dialect/fill-names";
import { UNSET } from "../spec/dialect/form-spec";
import { catalogNameOf } from "../spec/dialect/ids";
import { parseArchYaml } from "../spec/dialect/parse";
import type { MkChildSpec } from "../spec/dialect/types";
import { valueAt } from "../spec/dialect/write-back";
import {
  compileText,
  drawnKind,
  type CompiledDiagram,
} from "../state/compile-text";
import {
  componentDocumentPath,
  currentComponentFiles,
} from "../state/component-files";
import { createStore } from "../state/create-store";
import { currentMode } from "../state/current-mode";
import {
  authoredTextChangeable,
  diagramStore,
  useDiagram,
} from "../state/diagram-store";
import { currentDocumentCatalog } from "../state/document-catalog";
import { managedDocumentId } from "../state/managed-path";
import { editAccessStore, editRevokedReason } from "../state/edit-access";
import { useContentPaint } from "../themes/content-theme-context";
import { resolveColourValue } from "../themes/fill-ink";
import {
  ELEMENT_EDIT_LABELS as L,
  FRAGMENT_TYPE_LABELS,
  NODE_TYPE_LABELS,
  PARTICIPANT_TYPE_LABELS,
  STEP_TYPE_LABELS,
  carriesReference,
  catalogSupplies,
  deleteConsequences,
  deleteDescription,
  deleteEditTarget,
  diagramEditable,
  editableEntry,
  fieldHasDefault,
  fieldProblems,
  identityOf,
  identityRows,
  innerComponentName,
  integerProblem,
  isDirty,
  kindLabel,
  NEW_NODE_TITLE,
  newNodeDraft,
  openEditSession,
  openNewNodeSession,
  previewText,
  saveEditSession,
  saveNewNode,
  sessionState,
  stageIdentity,
  tabFields,
  tabLabel,
  takesWorkspaceReference,
  visibleTabs,
  workspaceSupplies,
  type EditField,
  type EditKind,
  type EditSite,
  type EditSession,
  type EditTab,
  type EditTarget,
  type IdentityChange,
  type IdentityRow,
  type NewNodePlan,
  type SuppliedValues,
  fillProblem,
  fillProblems,
} from "../state/element-edit";
import { VisualLiveCanvas } from "../visual/visual-live-canvas";
import { clientToSheet } from "./area-marquee";
import { compositePreview } from "./composite-state";
import { LinksField } from "./element-links-field";
import { registerContextAction } from "./context-actions";
import { contextEntry } from "../shell/diagram-tools"; // DG-164 S4
import type { ContextTarget } from "./context-targets";
import { authoredIdOf } from "./element-lookup";
import { focusCanvasElement } from "./focus-canvas";
import { ReadonlyNodeDetails } from "./readonly-node-details";
import { isPresenting } from "./presentation-mode";

// ── The store: which dialog is open ─────────────────────────────────────────────────────────

interface ElementEditState {
  /** The edit modal, on an element or the diagram. */
  open: EditTarget | null;
  /** The delete confirm opened from the menu, on an element id. */
  deleting: string | null;
  /** Add node here…: the chooser, for a node going here (concept §10.2). */
  choosingNode: NodePlace | null;
  /** Add node here…: the modal on the chosen node, not in the text until Save (§10.3). */
  newNode: { plan: NewNodePlan; supplied?: SuppliedValues } | null;
}

/** Where Add node here… puts a node: its zone and, under manual layout, its position. */
type NodePlace = Pick<NewNodePlan, "into" | "position">;

export const elementEditStore = createStore<ElementEditState>({
  open: null,
  deleting: null,
  choosingNode: null,
  newNode: null,
});

/** Open the edit modal; after the menu that asked has closed (it hands focus back first). */
export function openElementEdit(target: EditTarget): void {
  window.setTimeout(() => elementEditStore.set({ open: target }), 0);
}

/** Open the delete confirm on an element. */
export function openElementDelete(id: string): void {
  window.setTimeout(() => elementEditStore.set({ deleting: id }), 0);
}

// ── The menu ────────────────────────────────────────────────────────────────────────────────

/** Whether the modal can change this diagram here: edit mode, not presenting, the guard. */
function editableHere(): boolean {
  return (
    currentMode() === "edit" &&
    !isPresenting(window.location.hash) &&
    authoredTextChangeable() &&
    diagramEditable(diagramStore.get().compiled) &&
    editRevokedReason(diagramStore.get().path) === null
  );
}

/** The component an element inside an expanded component comes from, if it is one. */
function innerOf(id: string): { component: string; id: string } | undefined {
  const preview = compositePreview.get();
  if (preview.path !== diagramStore.get().path) return undefined;
  return preview.view?.inner?.[id];
}

/**
 * Context target kinds the modal acts on (a sequence's message, a process's lane and step are
 * their own kinds; a process phase is a node).
 */
const ELEMENT_KINDS = new Set([
  "node",
  "zone",
  "flow",
  "message",
  "lane",
  "step",
]);

const onCanvasElement = (target: ContextTarget) =>
  target.surface === undefined &&
  target.id !== undefined &&
  ELEMENT_KINDS.has(target.kind);

/** The canvas id that opened the modal or the confirm, for its authored element id. */
let opener: { id: string; canvas: string } | null = null;

/**
 * Focus back on the canvas: on the box the menu was opened on, when it stood for `id`. A
 * visual box's node is not focusable (`nodesFocusable={false}`); its button is the box's
 * one tab stop, so focus goes there, looked for over a few frames while a save re-renders.
 */
function focusBack(id: string | null): void {
  const canvas = id !== null && opener?.id === id ? opener.canvas : id;
  if (canvas === null || !canvas.startsWith("box:")) {
    focusCanvasElement(canvas);
    return;
  }
  let frames = 30;
  const attempt = () => {
    const button = document.querySelector<HTMLElement>(
      `.react-flow__node[data-id="${CSS.escape(canvas)}"] button`,
    );
    button?.focus();
    if (button && document.activeElement === button) return;
    if (--frames > 0) requestAnimationFrame(attempt);
    else focusCanvasElement(null);
  };
  attempt();
}

/** The authored id of a menu target, remembering the canvas id for focus on close. */
function targetElement(target: ContextTarget): string | undefined {
  const id = authoredIdOf(target.id!);
  if (id !== undefined) opener = { id, canvas: target.id! };
  return id;
}

const editableTarget = (target: ContextTarget) => {
  const id = authoredIdOf(target.id!);
  return (
    id !== undefined && editableEntry(diagramStore.get().compiled, id) !== null
  );
};

registerContextAction({
  ...contextEntry("edit-element"),
  group: "edit",
  when: (target) => {
    if (!onCanvasElement(target) || !editableHere()) return false;
    const id = authoredIdOf(target.id!);
    return (
      id !== undefined &&
      (editableEntry(diagramStore.get().compiled, id) !== null ||
        innerOf(id) !== undefined)
    );
  },
  run: (target) => {
    const id = targetElement(target);
    if (id !== undefined) openElementEdit({ kind: "element", id });
  },
});
registerContextAction({
  ...contextEntry("edit-diagram"),
  group: "edit",
  when: (target) =>
    target.surface === undefined && target.kind === "sheet" && editableHere(),
  run: () => openElementEdit({ kind: "diagram" }),
});
registerContextAction({
  ...contextEntry("delete-element"),
  group: "edit",
  when: (target) =>
    onCanvasElement(target) && editableHere() && editableTarget(target),
  run: (target) => {
    const id = targetElement(target);
    if (id !== undefined) openElementDelete(id);
  },
});
// DG-286 M5: last in the group, after Edit diagram… on the sheet and Delete… on a zone.
registerContextAction({
  ...contextEntry("add-node"),
  group: "edit",
  when: (target) =>
    target.surface === undefined &&
    (target.kind === "sheet" || target.kind === "zone") &&
    editableHere() &&
    drawnKind(diagramStore.get().compiled) === "architecture",
  run: (target) => {
    const place = placeOf(target);
    window.setTimeout(
      () => elementEditStore.set({ choosingNode: place, newNode: null }),
      0,
    );
  },
});

/**
 * Where Add node here… puts the node (§10.4): in the zone right-clicked (else the top level),
 * and under manual layout at the clicked point, relative to that zone.
 */
function placeOf(target: ContextTarget): NodePlace {
  const zone = target.kind === "zone" ? authoredIdOf(target.id!) : undefined;
  const into = zone ?? null;
  const manual = diagramStore.get().compiled.ast?.layout === "manual";
  const viewport = document.querySelector<HTMLElement>(
    '[data-slot="canvas-context-trigger"] .react-flow__viewport',
  );
  if (!manual || !target.at || !viewport) return { into };
  const at = clientToSheet(viewport, target.at.x, target.at.y);
  const box =
    into === null
      ? null
      : document
          .querySelector(
            `[data-slot="canvas-context-trigger"] .react-flow__node[data-id="${CSS.escape(target.id!)}"]`,
          )
          ?.getBoundingClientRect();
  const origin = box
    ? clientToSheet(viewport, box.left, box.top)
    : { x: 0, y: 0 };
  return {
    into,
    position: {
      x: Math.round(at.x - origin.x),
      y: Math.round(at.y - origin.y),
    },
  };
}

// ── Small helpers ───────────────────────────────────────────────────────────────────────────

const KIND_ICONS: Record<EditKind, LucideIcon> = {
  node: Box,
  zone: Group,
  flow: MoveRight,
  participant: UserRound,
  message: MoveRight,
  fragment: SquareDashed,
  seqNote: StickyNote,
  lane: Rows3,
  phase: Columns3,
  step: Square,
  next: MoveRight,
  treeNode: Box,
  cross: MoveRight,
  region: Group,
  tile: Box,
  caption: StickyNote,
  badge: Square,
  arrow: MoveRight,
  erdSchema: Group,
  table: Table2,
  view: Eye,
  relation: MoveRight,
  diagram: kindIcon("diagram"),
};

/** A sequence fragment's or note's words: its condition or its text, on one line. */
const firstLine = (value: unknown): string =>
  typeof value === "string" ? (value.split("\n", 1)[0] ?? "").trim() : "";

/** A sequence participant's title, by id (an inferred one reads as its id). */
function participantTitle(compiled: CompiledDiagram, id: string): string {
  const found = compiled.ast?.sequence?.participants.find((p) => p.id === id);
  return found?.title || id;
}

/** A process lane's, phase's or step's title, by id (one without reads as its id). */
function processTitle(compiled: CompiledDiagram, id: string): string {
  const process = compiled.ast?.process;
  const found = [
    ...(process?.lanes ?? []),
    ...(process?.phases ?? []),
    ...(process?.steps ?? []),
  ].find((item) => item.id === id);
  return found?.title || id;
}

/** A tree node's title, by id (one without reads as its id). */
function treeTitle(compiled: CompiledDiagram, id: string): string {
  const found = compiled.ast?.tree?.nodes.find((node) => node.id === id);
  return found?.title || id;
}

/** A marketecture region's title, tile's label, caption's text or badge's text, by id. */
function mkName(compiled: CompiledDiagram, id: string): string {
  const find = (children: readonly MkChildSpec[]): MkChildSpec | undefined => {
    for (const child of children) {
      if (child.id === id) return child;
      const inner = child.item === "region" ? find(child.children) : undefined;
      if (inner) return inner;
    }
    return undefined;
  };
  const found = find(compiled.ast?.marketecture?.regions ?? []);
  if (!found) return id;
  if (found.item === "region") return found.title || id;
  if (found.item === "tile") return found.label || id;
  if (found.item === "caption") return firstLine(found.text) || L.kind.caption;
  return found.label || id;
}

/** A data model's schema, table or view: its title, else its name, by id. */
function erdName(compiled: CompiledDiagram, id: string): string {
  const erd = compiled.ast?.erd;
  const found =
    erd?.entities.find((item) => item.id === id) ??
    erd?.schemas.find((item) => item.id === id);
  return found?.title || found?.name || id;
}

/** The written record at a sequence site's path. */
function recordAt(site: EditSite) {
  const { raw } = parseArchYaml(diagramStore.get().compiledText);
  const value = valueAt(raw, site.path);
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** What an element is called: its title, a connection's label or its two ends. */
function elementName(compiled: CompiledDiagram, id: string): string {
  const ast = compiled.ast;
  const titled =
    ast?.nodes.find((node) => node.id === id) ??
    ast?.zones.find((zone) => zone.id === id);
  if (titled) return titled.title || id;
  const entry = editableEntry(compiled, id);
  if (!entry) return id;
  if (entry.kind === "flow") {
    const flow = ast?.flows.find((item) => item.path === entry.path);
    const label = flow?.label;
    if (typeof label === "string" && label !== "") return label;
    const end = (name: string) => elementName(compiled, name.split(".")[0]!);
    return `${end(entry.from ?? "")} → ${end(entry.to ?? "")}`;
  }
  if (entry.kind === "lane" || entry.kind === "phase" || entry.kind === "step")
    return processTitle(compiled, id);
  if (entry.kind === "treeNode") return treeTitle(compiled, id);
  if (
    entry.kind === "region" ||
    entry.kind === "tile" ||
    entry.kind === "caption" ||
    entry.kind === "badge"
  )
    return mkName(compiled, id);
  if (entry.kind === "arrow") {
    const arrow = ast?.marketecture?.arrows.find((a) => a.path === entry.path);
    if (arrow?.label) return arrow.label;
    const end = (name: string) => mkName(compiled, name);
    return `${end(entry.from ?? "")} → ${end(entry.to ?? "")}`;
  }
  if (
    entry.kind === "erdSchema" ||
    entry.kind === "table" ||
    entry.kind === "view"
  )
    return erdName(compiled, id);
  if (entry.kind === "relation") {
    const relation = ast?.erd?.relations.find((r) => r.path === entry.path);
    if (relation?.label) return relation.label;
    const end = (name: string) => erdName(compiled, name.split(".")[0]!);
    return `${end(entry.from ?? "")} → ${end(entry.to ?? "")}`;
  }
  if (entry.kind === "cross") {
    const link = ast?.tree?.cross.find((item) => item.path === entry.path);
    if (link?.label) return link.label;
    const end = (name: string) => treeTitle(compiled, name);
    return `${end(entry.from ?? "")} → ${end(entry.to ?? "")}`;
  }
  if (entry.kind === "next") {
    const edge = ast?.process?.next.find((item) => item.path === entry.path);
    if (edge?.label) return edge.label;
    const end = (name: string) => processTitle(compiled, name);
    return `${end(entry.from ?? "")} → ${end(entry.to ?? "")}`;
  }
  const sequence = ast?.sequence;
  if (entry.kind === "participant") return participantTitle(compiled, id);
  if (entry.kind === "message") {
    const label = sequence?.messages.find((m) => m.path === entry.path)?.label;
    if (typeof label === "string" && label !== "") return label;
    const end = (name: string) => participantTitle(compiled, name);
    return `${end(entry.from ?? "")} → ${end(entry.to ?? "")}`;
  }
  const record = recordAt(entry);
  if (entry.kind === "fragment") {
    const title = firstLine(record?.title);
    const type = typeof record?.type === "string" ? record.type : "";
    return title || FRAGMENT_TYPE_LABELS[type] || L.kind.fragment;
  }
  if (entry.kind === "seqNote")
    return firstLine(record?.text) || L.kind.seqNote;
  return id;
}

/** Per catalog snapshot: each drawn icon key's first entry, so a chosen icon reads by name. */
const drawnByCache = new WeakMap<
  ReturnType<typeof currentCatalog>,
  Map<string, { label: string }>
>();
function drawnBy(
  catalog: ReturnType<typeof currentCatalog>,
): Map<string, { label: string }> {
  let byIcon = drawnByCache.get(catalog);
  if (!byIcon) {
    byIcon = new Map();
    for (const entry of catalog.values())
      if (entry.icon && !byIcon.has(entry.icon)) byIcon.set(entry.icon, entry);
    drawnByCache.set(catalog, byIcon);
  }
  return byIcon;
}

/**
 * An icon's name: the catalog's own name for it ("AWS Lambda"), as the icon chooser shows it,
 * whether the key is an entry's reference or the icon an entry draws with; else its key's last
 * part in words ("lucide/database" reads "Database").
 */
export function iconName(key: string): string {
  const catalog = currentCatalog();
  const entry = catalog.get(key) ?? drawnBy(catalog).get(key);
  if (entry) return entry.label;
  const last = key.split("/").pop() ?? key;
  const words = last.replace(/[-_]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}

/** What a node's catalog reference supplies (the inspector's reading), for inherited help. */
function suppliedFor(
  compiled: CompiledDiagram,
  text: string,
  id: string,
): SuppliedValues | undefined {
  const site = editableEntry(compiled, id);
  if (!site?.catalogEntry || !carriesReference(site.kind)) return undefined;
  const catalog = currentDocumentCatalog(text);
  const found = catalog.get(site.catalogEntry);
  return found ? catalogSupplies(site.kind, found, catalog) : undefined;
}

/**
 * What a part chosen as the element's new identity supplies, and its name. A hosted document's
 * catalog holds only the entries it already names, so a newly chosen entry is read from the
 * live catalog, as the identity row reads it.
 */
export function suppliedByPick(
  kind: EditKind,
  text: string,
  pick: PartPick,
): { supplied: SuppliedValues; name: string } {
  if (pick.source === "ws")
    return { supplied: workspaceSupplies(kind, pick.title), name: pick.title };
  const name = catalogNameOf(pick.ref);
  const own = currentDocumentCatalog(text);
  const catalog =
    name !== undefined && !own.has(name) && currentCatalog().has(name)
      ? currentCatalog()
      : own;
  const found = name === undefined ? undefined : catalog.get(name);
  return {
    supplied: found ? catalogSupplies(kind, found, catalog) : {},
    name: found?.label ?? pick.title,
  };
}

/** DG-285: read after a tab's name when one of its values cannot be used. */
const TAB_PROBLEM = ", a value to fix";

// DG-285 (RS-24): the preview folds above the form below an 800 px dialog (864 px viewport).
const PHONE_QUERY = `not all and ${ELEMENT_EDIT_PREVIEW_BESIDE_QUERY}`;

function subscribePhone(onChange: () => void): () => void {
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/**
 * DG-285 (N05): why this diagram can no longer be written (access revoked, the document
 * deleted), or null. The hosted editor records it when the server refuses a save for good.
 */
function useRevoked(): string | null {
  const path = useDiagram((s) => s.path);
  return useSyncExternalStore(
    editAccessStore.subscribe,
    () => editRevokedReason(path),
    () => null,
  );
}

/** Whether the preview folds above the form (a dialog narrower than 800 px). */
function usePhone(): boolean {
  return useSyncExternalStore(
    subscribePhone,
    () => window.matchMedia(PHONE_QUERY).matches,
    () => false,
  );
}

type ControlElement = ReactElement<{
  id?: string;
  "aria-describedby"?: string;
}>;

const asText = (value: FormValue | undefined): string =>
  typeof value === "string" && value !== UNSET
    ? value
    : typeof value === "number"
      ? String(value)
      : "";

// ── The host: mounted beside the canvas's menu ──────────────────────────────────────────────

export function ElementEditHost() {
  const state = useSyncExternalStore(
    elementEditStore.subscribe,
    elementEditStore.get,
  );
  const close = () => elementEditStore.set({ open: null });
  const place = state.choosingNode;
  // DG-526: the open diagram is the chooser's target, so the reference search leaves out the
  // diagram itself and every diagram that includes it (adding one as a node would be a cycle).
  const openId = managedDocumentId(useDiagram((s) => s.path));
  const chooseNode = (plan: NewNodePlan, supplied?: SuppliedValues) =>
    elementEditStore.set({ choosingNode: null, newNode: { plan, supplied } });
  return (
    <>
      {place ? (
        <ReferencePickerDialog
          open
          selfId={openId}
          onClose={() => {
            // A pick closes the chooser after it opened the modal: only a Cancel lands here.
            if (elementEditStore.get().newNode === null)
              focusCanvasElement(null);
            elementEditStore.set({ choosingNode: null });
          }}
          chooseReference={{
            title: L.addNodeTitle,
            onChoose: (pick) => {
              const { compiledText } = diagramStore.get();
              const { supplied, name } = suppliedByPick(
                "node",
                compiledText,
                pick,
              );
              chooseNode(
                { ...place, ref: referenceOfPick(pick), title: name },
                supplied,
              );
            },
            blank: {
              label: L.blankNode,
              detail: L.blankNodeDetail,
              onChoose: () =>
                chooseNode({ ...place, ref: null, title: NEW_NODE_TITLE }),
            },
          }}
        />
      ) : null}
      {state.newNode ? (
        <NewNodeDialog
          plan={state.newNode.plan}
          supplied={state.newNode.supplied}
          onClose={() => elementEditStore.set({ newNode: null })}
        />
      ) : null}
      {state.open ? (
        <ElementEditDialog
          key={state.open.kind === "diagram" ? "" : state.open.id}
          target={state.open}
          onClose={close}
        />
      ) : null}
      {state.deleting !== null ? (
        <DeleteConfirm
          id={state.deleting}
          onClose={(deleted) => {
            elementEditStore.set({ deleting: null });
            if (!deleted) focusBack(state.deleting);
          }}
        />
      ) : null}
    </>
  );
}

/** The modal, or the read-only notice for an element inside a component. */
function ElementEditDialog({
  target,
  onClose,
}: {
  target: EditTarget;
  onClose: () => void;
}) {
  const [opened] = useState(() => {
    const { compiledText, compiled } = diagramStore.get();
    const supplied =
      target.kind === "element"
        ? suppliedFor(compiled, compiledText, target.id)
        : undefined;
    return {
      session: openEditSession(compiledText, compiled, target, supplied),
      supplied,
      inner: target.kind === "element" ? innerOf(target.id) : undefined,
    };
  });
  if (opened.session)
    return (
      <EditModal
        initial={opened.session}
        supplied={opened.supplied}
        onClose={onClose}
      />
    );
  if (target.kind === "element" && opened.inner)
    return (
      <InnerReadOnly id={target.id} inner={opened.inner} onClose={onClose} />
    );
  // Nothing to edit any more (it went before the dialog drew): close at once.
  queueMicrotask(onClose);
  return null;
}

/** Add node here…: the modal on a node the text gets only on Save (§10.3, §10.4). */
function NewNodeDialog({
  plan,
  supplied,
  onClose,
}: {
  plan: NewNodePlan;
  supplied: SuppliedValues | undefined;
  onClose: () => void;
}) {
  // Kept as opened: the draft is computed from `adding`, so it must not be a new object each render.
  const [opened] = useState(() => {
    const { compiledText, compiled } = diagramStore.get();
    const found = openNewNodeSession(compiledText, compiled, plan, supplied);
    return found && { session: found.session, adding: { plan, id: found.id } };
  });
  if (!opened) {
    queueMicrotask(onClose);
    return null;
  }
  return (
    <EditModal
      initial={opened.session}
      supplied={supplied}
      adding={opened.adding}
      onClose={onClose}
    />
  );
}

const EDIT_KINDS_WITH_FILL: ReadonlySet<EditKind> = new Set([
  "node",
  "zone",
  "region",
  "tile",
]);

// ── The modal ───────────────────────────────────────────────────────────────────────────────

function EditModal({
  initial,
  supplied: openedSupplied,
  adding,
  onClose,
}: {
  initial: EditSession;
  supplied: SuppliedValues | undefined;
  /** Add node here…: the node is drawn into a draft of the text, written only on Save. */
  adding?: { plan: NewNodePlan; id: string };
  onClose: () => void;
}) {
  const [session, setSession] = useState(initial);
  /** What the staged identity supplies; a new identity replaces it (concept §7.4). */
  const [supplied, setSupplied] = useState(openedSupplied);
  /** A workspace identity chosen here: its title, which the text does not give. */
  const [identityName, setIdentityName] = useState<string | null>(null);
  const [choosingIdentity, setChoosingIdentity] = useState(false);
  const [comparing, setComparing] = useState<{
    change: IdentityChange;
    rows: IdentityRow[];
    name: string;
    /** A workspace pick's title, shown in the identity block once applied. */
    wsName: string | null;
  } | null>(null);
  const [staged, setStaged] = useState<FormValues>(initial.values);
  /** Integer fields' typed text, kept apart so a half-typed number is not staged. */
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [saveProblem, setSaveProblem] = useState<"failed" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const liveText = useDiagram((s) => s.compiledText);
  const liveCompiled = useDiagram((s) => s.compiled);
  // DG-524: the edited document, so the identity search leaves out it and what includes it.
  const editedId = managedDocumentId(useDiagram((s) => s.path));
  // A new node is edited in the live text with the node added; the store never sees the draft.
  const draft = useMemo(
    () =>
      adding
        ? newNodeDraft(liveText, liveCompiled, adding.plan, adding.id)
        : null,
    [adding, liveText, liveCompiled],
  );
  const compiledText = draft?.text ?? liveText;
  const compiled = draft?.compiled ?? liveCompiled;
  /** The node a Save added, for focus once the modal closes. */
  const added = useRef<string | null>(null);
  const lens = useLens((s) => s.target);
  const phone = usePhone();
  const revoked = useRevoked();
  // DG-610: only `brand: off` allows a custom colour. No colour control on a phone.
  const offBrand = useMemo(
    () => readBrand(parseArchYaml(compiledText).raw).state === "off",
    [compiledText],
  );
  const omit = useMemo(
    () =>
      phone ? new Set([...(session.omit ?? []), ...COLOUR_KEYS]) : session.omit,
    [phone, session.omit],
  );

  // DG-610: the design system the explanation names, read only where a colour list shows.
  const folderId = useShownManagedDocument(useDiagram((s) => s.path))?.document
    .folderId;
  const system = useDrawingSystemLabel(
    compiledText,
    "theme",
    folderId ?? "",
    !phone && !offBrand && EDIT_KINDS_WITH_FILL.has(session.kind),
  );
  const tabs = visibleTabs(session.kind, staged, omit);
  const [tab, setTab] = useState<EditTab>(tabs[0] ?? "content");
  const shownTab = tabs.includes(tab) ? tab : (tabs[0] ?? "content");

  const state = sessionState(compiledText, compiled, session);
  const dirty = isDirty(session, staged);
  const deferred = useDeferredValue(staged);
  const problems = useMemo(() => {
    const out: Record<string, string> =
      state === "current"
        ? fieldProblems(compiledText, compiled, session, deferred)
        : {};
    for (const field of tabFieldsAll(session.kind)) {
      if (field.control !== "integer") continue;
      const text = typed[field.key];
      const problem = text === undefined ? null : integerProblem(field, text);
      if (problem) out[field.key] = problem;
    }
    Object.assign(out, fillProblems(session, deferred, offBrand));
    return out;
  }, [compiledText, compiled, session, deferred, typed, state, offBrand]);
  const invalid = Object.keys(problems).length > 0;
  // DG-285: Save stays disabled while a value is wrong; the tab that holds it says so.
  const problemTabs = new Set(
    tabs.filter((which) =>
      tabFields(session.kind, which, staged, omit).some(
        (field) => problems[field.key] !== undefined,
      ),
    ),
  );

  const guard = useDialogDismissGuard({ dirty, onClose });
  const set = (key: string, value: FormValue) => {
    setSaveProblem(null);
    setStaged((current) => ({ ...current, [key]: value }));
  };
  const reload = () => {
    const { compiledText: text, compiled: now } = diagramStore.get();
    const next = openEditSession(
      text,
      now,
      session.target,
      carriesReference(session.kind)
        ? suppliedFor(now, text, session.id)
        : undefined,
    );
    if (!next) return;
    setSession(next);
    setStaged(next.values);
    setSupplied(
      carriesReference(next.kind) ? suppliedFor(now, text, next.id) : undefined,
    );
    setIdentityName(null);
    setTyped({});
    setSaveProblem(null);
  };
  // Change… and Remove stage a new identity; nothing is written until Save (§7.3, §7.4).
  const applyIdentity = (change: IdentityChange, name: string | null) => {
    const next = stageIdentity(session, staged, change);
    setSession(next.session);
    setStaged(next.staged);
    setSupplied(change.supplied);
    setIdentityName(name);
    setSaveProblem(null);
  };
  const chooseIdentity = (pick: PartPick) => {
    const { supplied: theirs, name } = suppliedByPick(
      session.kind,
      compiledText,
      pick,
    );
    const change: IdentityChange = {
      ref: referenceOfPick(pick),
      supplied: theirs,
      drop: [],
    };
    const shownName = pick.source === "ws" ? name : null;
    const rows = identityRows(session, staged, theirs);
    if (rows.length === 0) applyIdentity(change, shownName);
    else setComparing({ change, rows, name, wsName: shownName });
  };
  const removeIdentity = () => {
    const ref = staged.ref;
    // A custom element keeps the title and icon it was drawn with.
    const previous: SuppliedValues =
      supplied ??
      (typeof ref === "string" && identityOf(ref)?.form === "diagram"
        ? { title: identityName ?? elementName(compiled, session.id) }
        : {});
    applyIdentity({ ref: null, supplied: {}, drop: [], previous }, null);
  };
  const save = () => {
    // Text that can never be saved again is not written; the values stay in the form.
    if (revoked !== null) return;
    if (adding) {
      const result = saveNewNode(adding.plan, session, staged, supplied);
      if (result.kind === "saved") {
        added.current = result.id ?? null;
        onClose();
      } else setSaveProblem("failed");
      return;
    }
    const result = saveEditSession(session, staged);
    if (result.kind === "saved" || result.kind === "unchanged") onClose();
    else if (result.kind === "failed") setSaveProblem("failed");
    // A conflict or a gone element shows from the live state below.
  };

  const Icon = KIND_ICONS[session.kind];
  const title =
    session.kind === "diagram"
      ? asText(staged.title) || L.untitled
      : session.kind === "flow" ||
          session.kind === "message" ||
          session.kind === "next" ||
          session.kind === "cross" ||
          session.kind === "arrow" ||
          session.kind === "relation" ||
          session.kind === "tile"
        ? asText(staged.label) || elementName(compiled, session.id)
        : session.kind === "badge"
          ? asText(staged.badge) || elementName(compiled, session.id)
          : session.kind === "caption"
            ? firstLine(staged.text) || elementName(compiled, session.id)
            : session.kind === "seqNote"
              ? firstLine(staged.text) || elementName(compiled, session.id)
              : session.kind === "fragment"
                ? firstLine(staged.title) || elementName(compiled, session.id)
                : asText(staged.title) ||
                  (session.kind === "participant"
                    ? participantTitle(compiled, session.id)
                    : session.kind === "erdSchema" ||
                        session.kind === "table" ||
                        session.kind === "view"
                      ? elementName(compiled, session.id)
                      : session.id);
  // An annotation's kind is its type ("Annotation"), so the header names it once.
  const annotation = session.kind === "step" && staged.type === "annotation";
  const typeNames: Record<string, string> | null =
    session.kind === "node"
      ? NODE_TYPE_LABELS
      : session.kind === "participant"
        ? PARTICIPANT_TYPE_LABELS
        : session.kind === "fragment"
          ? FRAGMENT_TYPE_LABELS
          : session.kind === "step" && !annotation
            ? STEP_TYPE_LABELS
            : null;
  const typeName =
    typeNames && typeof staged.type === "string"
      ? typeNames[staged.type]
      : undefined;
  const typeLabel =
    typeName && staged.type !== "note"
      ? `${kindLabel(session)} · ${typeName}`
      : kindLabel(session);
  const blocked = state !== "current" || revoked !== null;

  const fieldsFor = (which: EditTab) =>
    tabFields(session.kind, which, staged, omit).map((field) =>
      field.control === "fill" ? (
        <FillField
          key={field.key}
          field={field}
          value={staged[field.key]}
          offBrand={offBrand}
          system={system}
          problem={
            problems[field.key] ?? fillProblem(staged[field.key], offBrand)
          }
          disabled={blocked}
          onChange={(value) => set(field.key, value)}
        />
      ) : (
        <EditFieldView
          key={field.key}
          kind={session.kind}
          field={field}
          value={staged[field.key]}
          typed={typed[field.key]}
          problem={problems[field.key]}
          inherited={session.inherited.has(field.key)}
          supplied={supplied?.[field.key]}
          disabled={
            blocked || (field.key === "legend" && session.legendCustom === true)
          }
          help={
            field.key === "legend" && session.legendCustom
              ? L.legendCustom
              : undefined
          }
          onType={(text) => setTyped((now) => ({ ...now, [field.key]: text }))}
          onChange={(value) => set(field.key, value)}
        />
      ),
    );

  const preview = (
    <ElementPreview
      session={session}
      staged={deferred}
      text={compiledText}
      compiled={compiled}
      lens={lens}
    />
  );

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (confirmDelete) return;
          guard.onOpenChange(open);
        }}
      >
        <DialogShell
          size="xl"
          data-slot="element-edit"
          data-edit-kind={session.kind}
          title={
            <span className="flex min-w-0 items-center gap-2">
              <Icon aria-hidden="true" className="size-5 shrink-0" />
              <span className="truncate">{title}</span>
            </span>
          }
          description={typeLabel}
          className={cn(
            ELEMENT_EDIT_FRAME_CLASS,
            PHONE_SHEET_CLASS,
            ELEMENT_EDIT_HEADER_CLASS,
            ELEMENT_EDIT_TOUCH_CLASS,
          )}
          bodyClassName={ELEMENT_EDIT_BODY_CLASS}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (adding) focusCanvasElement(added.current);
            else focusBack(session.kind === "diagram" ? null : session.id);
          }}
          footerStart={
            session.kind === "diagram" || adding ? undefined : (
              <Button
                type="button"
                variant="secondary"
                data-slot="element-edit-delete"
                className="self-start"
                onClick={() => setConfirmDelete(true)}
                disabled={state === "gone" || revoked !== null}
              >
                {L.delete}
              </Button>
            )
          }
          secondary={{ label: L.cancel, slot: "element-edit-cancel" }}
          primary={{
            label: L.save,
            onClick: save,
            disabled: (!dirty && !adding) || invalid || blocked,
            slot: "element-edit-save",
          }}
        >
          {revoked !== null ? (
            <Alert
              variant="destructive"
              className="mb-4 shrink-0"
              role="alert"
              data-slot="element-edit-revoked"
            >
              <AlertTitle>{revoked}</AlertTitle>
              <AlertDescription>{L.revokedBody}</AlertDescription>
            </Alert>
          ) : state === "conflict" ? (
            <Alert
              variant="warning"
              className="mb-4 shrink-0"
              data-slot="element-edit-conflict"
            >
              <AlertTitle>{L.conflictTitle}</AlertTitle>
              <AlertDescription className="flex flex-col items-start gap-2">
                {L.conflictBody}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-slot="element-edit-reload"
                  onClick={reload}
                >
                  {L.reload}
                </Button>
              </AlertDescription>
            </Alert>
          ) : state === "gone" ? (
            <Alert
              variant="destructive"
              className="mb-4 shrink-0"
              data-slot="element-edit-gone"
            >
              <AlertTitle>{L.goneTitle}</AlertTitle>
              <AlertDescription>{L.goneBody}</AlertDescription>
            </Alert>
          ) : saveProblem ? (
            <Alert
              variant="destructive"
              className="mb-4 shrink-0"
              role="alert"
              data-slot="element-edit-failed"
            >
              <AlertDescription>{L.saveFailed}</AlertDescription>
            </Alert>
          ) : null}
          <div className={ELEMENT_EDIT_GRID_CLASS}>
            {phone ? <PhonePreview>{preview}</PhonePreview> : null}
            <Tabs
              value={shownTab}
              onValueChange={(next) => setTab(next as EditTab)}
              className="flex min-w-0 flex-col gap-4 min-[864px]:min-h-0"
              data-slot="element-edit-tabs"
            >
              <TabsList
                aria-label={L.tabList}
                className="h-auto shrink-0 flex-wrap justify-start self-start"
              >
                {tabs.map((entry) => (
                  <TabsTrigger
                    key={entry}
                    value={entry}
                    data-slot={`element-edit-tab-${entry}`}
                    data-invalid={problemTabs.has(entry) || undefined}
                    className="gap-1.5"
                  >
                    {tabLabel(session.kind, entry)}
                    {problemTabs.has(entry) ? (
                      <>
                        <span
                          aria-hidden="true"
                          className="size-2 shrink-0 rounded-full bg-destructive"
                          data-slot="element-edit-tab-problem"
                        />
                        <span className="sr-only">{TAB_PROBLEM}</span>
                      </>
                    ) : null}
                  </TabsTrigger>
                ))}
              </TabsList>
              {tabs.map((entry) => (
                <TabsContent
                  key={entry}
                  value={entry}
                  className={cn(
                    "mt-0 flex flex-col gap-5 min-[864px]:p-1",
                    ELEMENT_EDIT_PANEL_CLASS,
                  )}
                  data-slot={`element-edit-panel-${entry}`}
                >
                  {entry === "reference" ? (
                    <ReferenceSummary
                      session={session}
                      staged={staged}
                      text={compiledText}
                      name={identityName}
                      disabled={blocked}
                      onChange={() => setChoosingIdentity(true)}
                      onRemove={removeIdentity}
                    />
                  ) : null}
                  {entry === "technical" ? (
                    <TechnicalFacts session={session} />
                  ) : null}
                  {fieldsFor(entry)}
                </TabsContent>
              ))}
            </Tabs>
            {phone ? null : (
              <div
                className="flex min-w-0 flex-col gap-2 min-[864px]:min-h-0"
                data-slot="element-edit-preview-column"
              >
                <Label>{L.preview}</Label>
                {preview}
              </div>
            )}
          </div>
        </DialogShell>
      </Dialog>
      {!carriesReference(session.kind) ? null : takesWorkspaceReference(
          session.kind,
          staged,
        ) ? (
        <ReferencePickerDialog
          open={choosingIdentity}
          selfId={editedId}
          onClose={() => setChoosingIdentity(false)}
          chooseReference={{ onChoose: chooseIdentity }}
        />
      ) : (
        // DG-516: an identity that names catalog entries only is chosen in the search modal.
        <CatalogChooser
          open={choosingIdentity}
          view="entries"
          title={CHOOSE_REFERENCE_LABELS.title}
          description={CHOOSE_REFERENCE_LABELS.entriesDescription}
          onClose={() => setChoosingIdentity(false)}
          onChoose={(pick) => chooseIdentity(identityChoice(pick))}
        />
      )}
      {comparing ? (
        <IdentityCompare
          rows={comparing.rows}
          name={comparing.name}
          onBack={() => setComparing(null)}
          onUse={(drop) => {
            applyIdentity({ ...comparing.change, drop }, comparing.wsName);
            setComparing(null);
          }}
        />
      ) : null}
      <Dialog open={guard.confirmOpen} onOpenChange={guard.onConfirmOpenChange}>
        <DialogShell
          size="sm"
          variant="destructive"
          data-slot="element-edit-discard"
          title={L.discardTitle}
          description={L.discardDescription}
          secondary={{ label: L.keepEditing, slot: "element-edit-keep" }}
          primary={{
            label: L.discard,
            onClick: guard.confirmDiscard,
            slot: "element-edit-discard-confirm",
          }}
        />
      </Dialog>
      {confirmDelete ? (
        <DeleteConfirm
          id={session.id}
          onClose={(deleted) => {
            setConfirmDelete(false);
            if (deleted) onClose();
          }}
        />
      ) : null}
    </>
  );
}

function tabFieldsAll(kind: EditKind): EditField[] {
  return (
    ["content", "appearance", "reference", "layout", "technical"] as const
  ).flatMap((tab) => tabFields(kind, tab, {}));
}

// ── Fields ──────────────────────────────────────────────────────────────────────────────────

function EditFieldView({
  kind,
  field,
  value,
  typed,
  problem,
  inherited,
  supplied,
  disabled,
  help,
  onType,
  onChange,
}: {
  kind: EditKind;
  field: EditField;
  value: FormValue | undefined;
  typed: string | undefined;
  problem: string | undefined;
  inherited: boolean;
  supplied: unknown;
  disabled: boolean;
  help: string | undefined;
  onType: (text: string) => void;
  onChange: (value: FormValue) => void;
}) {
  const [choosingIcon, setChoosingIcon] = useState(false);
  const shownSupplied =
    supplied === undefined
      ? undefined
      : Array.isArray(supplied)
        ? supplied.join(", ")
        : String(supplied);
  const description =
    help ??
    (inherited && shownSupplied !== undefined
      ? L.fromReference(
          field.control === "icon" ? iconName(shownSupplied) : shownSupplied,
        )
      : field.help);
  const slot = `element-edit-field-${field.key}`;

  // The icon: its picture and name, Choose icon… (the reference picker's Icons view, choose
  // only) and Remove icon. The raw key is on the Technical tab.
  if (field.control === "icon") {
    const own = asText(value);
    const shown = own || (inherited ? shownSupplied : undefined);
    const labelId = `${slot}-label`;
    const nameId = `${slot}-name`;
    const hint = `${slot}-help`;
    return (
      <div className="flex flex-col gap-1.5" data-slot={slot}>
        <Label id={labelId}>{field.label}</Label>
        <div
          className="flex flex-wrap items-center gap-2"
          role="group"
          aria-labelledby={labelId}
          aria-describedby={description ? hint : undefined}
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-background">
            <ArchMark icon={shown} size={20} aria-hidden="true" />
          </span>
          <Text
            as="span"
            id={nameId}
            className="min-w-0 flex-1 truncate"
            data-slot="element-edit-icon-name"
          >
            {own ? iconName(own) : L.notSet}
          </Text>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            aria-describedby={nameId}
            data-slot="element-edit-choose-icon"
            onClick={() => setChoosingIcon(true)}
          >
            {L.chooseIcon}
          </Button>
          {own ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              data-slot="element-edit-remove-icon"
              onClick={() => onChange("")}
            >
              {L.removeIcon}
            </Button>
          ) : null}
        </div>
        {description ? (
          <Text id={hint} variant="caption" tone="muted">
            {description}
          </Text>
        ) : null}
        {/* DG-516: the search modal's icons view (`CatalogChooser`). */}
        <CatalogChooser
          open={choosingIcon}
          view="icons"
          onClose={() => setChoosingIcon(false)}
          onChoose={(entry) => onChange(entry.icon)}
        />
      </div>
    );
  }

  // DG-286 M6a: the links list (element-links-field.tsx).
  if (field.control === "links")
    return (
      <LinksField
        field={field}
        value={value}
        disabled={disabled}
        onChange={onChange}
      />
    );

  if (field.control === "tags") {
    const id = `${slot}-input`;
    const hint = `${slot}-help`;
    return (
      <div className="flex flex-col gap-1.5" data-slot={slot}>
        <Label htmlFor={id}>{field.label}</Label>
        <TagInput
          id={id}
          aria-describedby={description ? hint : undefined}
          value={Array.isArray(value) ? value.map(String) : []}
          onValueChange={(next) => onChange(next)}
          addOnBlur
          disabled={disabled}
        />
        {description ? (
          <Text id={hint} variant="caption" tone="muted">
            {description}
          </Text>
        ) : null}
      </div>
    );
  }

  let control: ReactNode;
  switch (field.control) {
    case "textarea":
      control = (
        <Textarea
          value={asText(value)}
          rows={3}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        />
      );
      break;
    case "switch":
      control = (
        <Switch
          checked={value === true}
          disabled={disabled}
          onCheckedChange={(checked) => onChange(checked)}
        />
      );
      break;
    case "focal":
      control = (
        <Switch
          checked={value === "focal"}
          disabled={disabled}
          onCheckedChange={(checked) => onChange(checked ? "focal" : UNSET)}
        />
      );
      break;
    case "integer":
      control = (
        <Input
          inputMode="numeric"
          value={typed ?? asText(value)}
          disabled={disabled}
          onChange={(event) => {
            const text = event.target.value;
            onType(text);
            if (text.trim() === "") onChange("");
            else if (integerProblem(field, text) === null)
              onChange(Number(text));
          }}
        />
      );
      break;
    case "select": {
      const options = [...(field.options ?? [])];
      const current = typeof value === "string" ? value : UNSET;
      if (current !== UNSET && !options.some((o) => o.value === current))
        options.push({ value: current, label: current });
      const unset = !fieldHasDefault(kind, field.key);
      control = (
        <Select
          value={unset || current !== UNSET ? current : undefined}
          disabled={disabled}
          onValueChange={(next) => onChange(next)}
        >
          <FieldControl>
            <SelectTrigger className="w-full">
              <SelectValue placeholder={L.notSet} />
            </SelectTrigger>
          </FieldControl>
          <SelectContent>
            {unset ? (
              <SelectItem value={UNSET}>
                {inherited && shownSupplied !== undefined
                  ? L.fromReference(shownSupplied)
                  : L.notSet}
              </SelectItem>
            ) : null}
            {options.map((option) => (
              <SelectItem
                key={option.value}
                value={option.value}
                disabled={option.disabled}
              >
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
      break;
    }
    default:
      control = (
        <Input
          value={asText(value)}
          placeholder={inherited ? shownSupplied : undefined}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        />
      );
  }

  const inline = field.control === "switch" || field.control === "focal";
  // A select's control is its trigger; FieldControl gives it the field's id and description.
  const wrapped =
    field.control === "select" ? (
      control
    ) : (
      <FieldControl>{control as ControlElement}</FieldControl>
    );
  return (
    <FieldRoot invalid={problem !== undefined} data-slot={slot}>
      <div
        className={cn(
          "flex gap-1.5",
          inline ? "flex-row items-center justify-between" : "flex-col",
        )}
      >
        <FieldLabel>{field.label}</FieldLabel>
        {wrapped}
      </div>
      {problem ? <FieldError role="alert">{problem}</FieldError> : null}
      {description ? <FieldDescription>{description}</FieldDescription> : null}
    </FieldRoot>
  );
}

// DG-610: a colour key's list, with swatches in the colours the diagram is drawn in.
function FillField({
  field,
  value,
  offBrand,
  system,
  problem,
  disabled,
  onChange,
}: {
  field: EditField;
  value: FormValue | undefined;
  offBrand: boolean;
  system: string | null;
  problem: string | undefined;
  disabled: boolean;
  onChange: (value: FormValue) => void;
}) {
  // The list is a portal outside the canvas, so the theme's colours are resolved here, not
  // read from the custom properties around it.
  const { scheme, properties } = useContentPaint();
  const names = FILL_NAMES.map((name) => {
    // Every name of the list has its label and property.
    const property = fillProperty(name) as string;
    return {
      value: name,
      label: FILL_LABEL[name] as string,
      colour:
        resolveColourValue(properties[property], properties, scheme) ??
        `var(${property})`,
    };
  });
  const written = typeof value === "string" && value !== UNSET ? value : null;
  const custom = written === null ? null : parseCustomColour(written);
  const allow = DESIGN_PROPERTIES_LABELS.brand.allow(system);
  return (
    <ColourChoiceField
      slot={`element-edit-field-${field.key}`}
      label={field.label}
      value={written}
      names={names}
      allowCustom={offBrand}
      customColour={custom ? canonicalColour(custom) : undefined}
      unsetLabel={L.notSet}
      customLabel={L.fillCustom}
      customNote={L.fillCustomNote}
      valueLabel={L.fillValue(field.label)}
      explanation={
        offBrand
          ? undefined
          : `Only the colours of ${system ?? "the design system"}. To use others, turn on "${allow}" in Properties › Design.`
      }
      problem={problem}
      disabled={disabled}
      onChange={(next) => onChange(next ?? UNSET)}
    />
  );
}

// ── Reference & links, Technical ────────────────────────────────────────────────────────────

function ReferenceSummary({
  session,
  staged,
  text,
  name,
  disabled,
  onChange,
  onRemove,
}: {
  session: EditSession;
  staged: FormValues;
  text: string;
  /** A workspace identity chosen in this modal: its title. */
  name: string | null;
  disabled: boolean;
  onChange: () => void;
  onRemove: () => void;
}) {
  // The staged identity: the written one until Change… or Remove stages another (§7.3).
  const identity = identityOf(staged.ref);
  const catalogName =
    identity?.form === "catalog" ? catalogNameOf(identity.ref) : undefined;
  const entry =
    catalogName === undefined
      ? null
      : (currentDocumentCatalog(text).get(catalogName) ??
        currentCatalog().get(catalogName) ??
        null);
  const DiagramIcon = kindIcon("diagram");
  const heading0 =
    session.kind === "participant"
      ? L.identityHeadingParticipant
      : session.kind === "lane"
        ? L.identityHeadingLane
        : session.kind === "step"
          ? L.identityHeadingStep
          : L.identityHeading;
  const hint =
    session.kind === "participant"
      ? L.identityHintParticipant
      : session.kind === "lane"
        ? L.identityHintLane
        : session.kind === "step"
          ? L.identityHintStep
          : L.identityHint;
  let mark: ReactNode;
  let heading: string;
  let detail: string;
  if (!identity) {
    mark = <Box aria-hidden="true" className="size-5" />;
    heading = L.identityNone;
    detail = hint;
  } else if (identity.form === "diagram") {
    mark = <DiagramIcon aria-hidden="true" className="size-5" />;
    heading = name ? `${L.identityDiagram}: ${name}` : L.identityDiagram;
    detail = identity.ref;
  } else if (entry) {
    mark = <ArchMark icon={entry.icon} size={20} aria-hidden="true" />;
    heading = `${L.identityCatalog}: ${entry.label}`;
    detail = identity.ref;
  } else {
    mark = <Box aria-hidden="true" className="size-5" />;
    heading = L.identityUnknown;
    detail = identity.ref;
  }
  return (
    <section
      aria-label={heading0}
      className="flex flex-col gap-2"
      data-slot="element-edit-identity"
      data-ref={identity?.ref ?? ""}
    >
      <Text as="span" className="text-body font-medium">
        {heading0}
      </Text>
      <div className="flex items-start gap-3 rounded-md border bg-muted/30 p-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-background text-muted-foreground">
          {mark}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <Text className="font-medium break-words">{heading}</Text>
          <Text variant="caption" tone="muted" className="break-all">
            {detail}
          </Text>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-slot="element-edit-identity-change"
          disabled={disabled}
          onClick={onChange}
        >
          {L.identityChange}
        </Button>
        {identity ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            data-slot="element-edit-identity-remove"
            disabled={disabled}
            onClick={onRemove}
          >
            {L.identityRemove}
          </Button>
        ) : null}
      </div>
      <Text as="span" className="mt-3 text-body font-medium">
        {L.linksHeading}
      </Text>
    </section>
  );
}

/**
 * The comparison a new identity asks before it is staged (§7.4): each value the person wrote
 * that the new reference also supplies, ticked to keep it (the default, so nothing typed goes
 * without a choice), unticked to let the reference supply it. Back stages nothing.
 */
function IdentityCompare({
  rows,
  name,
  onBack,
  onUse,
}: {
  rows: readonly IdentityRow[];
  name: string;
  onBack: () => void;
  onUse: (drop: string[]) => void;
}) {
  const [kept, setKept] = useState<ReadonlySet<string>>(
    () => new Set(rows.map((row) => row.key)),
  );
  const shown = (row: IdentityRow, value: string) =>
    row.key === "icon" ? iconName(value) : value;
  return (
    <Dialog open onOpenChange={(open) => !open && onBack()}>
      <DialogShell
        size="md"
        data-slot="element-edit-compare"
        title={L.compareTitle(name)}
        description={L.compareDescription}
        secondary={{ label: L.compareBack, slot: "element-edit-compare-back" }}
        primary={{
          label: L.compareUse(name),
          onClick: () =>
            onUse(rows.filter((row) => !kept.has(row.key)).map((r) => r.key)),
          slot: "element-edit-compare-use",
        }}
      >
        <div
          className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)] items-start gap-x-4 gap-y-3"
          role="group"
          aria-label={L.compareTitle(name)}
        >
          <span />
          <Text variant="caption" tone="muted">
            {L.compareYours}
          </Text>
          <Text variant="caption" tone="muted">
            {L.compareFrom(name)}
          </Text>
          {rows.map((row) => {
            const id = `element-edit-compare-${row.key}`;
            return (
              <div
                key={row.key}
                className="contents"
                data-slot="element-edit-compare-row"
                data-key={row.key}
              >
                <span className="flex items-center gap-2">
                  <Checkbox
                    id={id}
                    checked={kept.has(row.key)}
                    onCheckedChange={(value) =>
                      setKept((now) => {
                        const next = new Set(now);
                        if (value === true) next.add(row.key);
                        else next.delete(row.key);
                        return next;
                      })
                    }
                  />
                  <Label htmlFor={id}>{row.label}</Label>
                </span>
                <Text className="break-words">{shown(row, row.mine)}</Text>
                <Text tone="muted" className="break-words">
                  {shown(row, row.theirs)}
                </Text>
              </div>
            );
          })}
        </div>
      </DialogShell>
    </Dialog>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <Text variant="caption" tone="muted">
        {label}
      </Text>
      <div className="min-w-0 break-all">{children}</div>
    </div>
  );
}

/** A message reference (`after`, a fragment's ends) as a person reads it. */
function messageRefText(compiled: CompiledDiagram, ref: unknown): string {
  const messages = compiled.ast?.sequence?.messages ?? [];
  const at =
    typeof ref === "number"
      ? ref - 1
      : messages.findIndex((message) => message.id === ref);
  const message = messages[at];
  if (!message) return String(ref ?? "");
  const name =
    message.label ||
    `${participantTitle(compiled, message.from)} → ${participantTitle(compiled, message.to)}`;
  return `${at + 1}. ${name}`;
}

/**
 * A process step's place: its lane and phase, and the steps an annotation explains. Shown, never
 * edited, as a message's ends are (owner, 2026-11-01).
 */
function ProcessPlace({ session }: { session: EditSession }) {
  const compiled = diagramStore.get().compiled;
  const step = compiled.ast?.process?.steps.find(
    (item) => item.path === session.path,
  );
  if (!step) return null;
  return (
    <>
      {step.lane !== undefined ? (
        <Fact label={L.laneLabel}>
          <Text>{processTitle(compiled, step.lane)}</Text>
        </Fact>
      ) : null}
      {step.phase !== undefined ? (
        <Fact label={L.phaseLabel}>
          <Text>{processTitle(compiled, step.phase)}</Text>
        </Fact>
      ) : null}
      {step.at && step.at.length > 0 ? (
        <Fact label={L.explainsLabel}>
          <Text>
            {step.at.map((link) => processTitle(compiled, link.id)).join(", ")}
          </Text>
        </Fact>
      ) : null}
    </>
  );
}

/** A sequence fragment's or note's place: shown, never edited (owner, 2026-11-01). */
function SequencePlace({ session }: { session: EditSession }) {
  const compiled = diagramStore.get().compiled;
  const written = session.written;
  if (session.kind === "fragment") {
    const from = written.from;
    const to = written.to ?? from;
    return (
      <>
        <Fact label={L.fragmentFromLabel}>
          <Text>{messageRefText(compiled, from)}</Text>
        </Fact>
        <Fact label={L.fragmentToLabel}>
          <Text>{messageRefText(compiled, to)}</Text>
        </Fact>
      </>
    );
  }
  const at = Array.isArray(written.at)
    ? written.at.map(String)
    : typeof written.at === "string"
      ? [written.at]
      : [];
  return (
    <>
      <Fact label={L.noteAtLabel}>
        <Text>{at.map((id) => participantTitle(compiled, id)).join(", ")}</Text>
      </Fact>
      <Fact label={L.noteAfterLabel}>
        <Text>
          {written.after === undefined
            ? L.noteAfterNone
            : messageRefText(compiled, written.after)}
        </Text>
      </Fact>
    </>
  );
}

function TechnicalFacts({ session }: { session: EditSession }) {
  if (session.kind === "diagram") {
    const { raw } = parseArchYaml(diagramStore.get().compiledText);
    const record = (raw ?? {}) as Record<string, unknown>;
    const kind = typeof record.kind === "string" ? record.kind : "architecture";
    return (
      <div className="flex flex-col gap-4" data-slot="element-edit-technical">
        <Fact label={L.versionLabel}>
          <Text variant="code">{String(record.diagram ?? "")}</Text>
        </Fact>
        <Fact label={L.kindLabel}>
          <Text>{kind.charAt(0).toUpperCase() + kind.slice(1)}</Text>
        </Fact>
      </div>
    );
  }
  const written = session.written;
  // A sequence message, fragment or note and a process next edge have a name only when they
  // write one (`id:`).
  const named =
    session.kind === "message" || session.kind === "next"
      ? typeof written.id === "string"
      : session.kind !== "fragment" && session.kind !== "seqNote";
  return (
    <div className="flex flex-col gap-4" data-slot="element-edit-technical">
      {named ? (
        <Fact label={L.idLabel}>
          <CopyableValue
            value={session.id}
            hint={L.copyHint}
            data-slot="element-edit-id"
          />
          <Text variant="caption" tone="muted" className="mt-1">
            {L.idHelp}
          </Text>
        </Fact>
      ) : null}
      {session.kind === "fragment" || session.kind === "seqNote" ? (
        <SequencePlace session={session} />
      ) : null}
      {session.kind === "step" ? <ProcessPlace session={session} /> : null}
      {session.kind === "flow" ||
      session.kind === "message" ||
      session.kind === "next" ||
      session.kind === "cross" ||
      session.kind === "arrow" ||
      session.kind === "relation" ? (
        <>
          <Fact label={L.fromLabel}>
            <Text variant="code">{String(written.from ?? "")}</Text>
          </Fact>
          <Fact label={L.toLabel}>
            <Text variant="code">{String(written.to ?? "")}</Text>
          </Fact>
        </>
      ) : null}
      {typeof written.ref === "string" ? (
        <Fact label={L.rawRef}>
          <Text variant="code">{written.ref}</Text>
        </Fact>
      ) : null}
      {typeof written.icon === "string" ? (
        <Fact label={L.rawIcon}>
          <Text variant="code">{written.icon}</Text>
        </Fact>
      ) : null}
    </div>
  );
}

// ── Preview ─────────────────────────────────────────────────────────────────────────────────

function ElementPreview({
  session,
  staged,
  text,
  compiled,
  lens,
}: {
  session: EditSession;
  staged: FormValues;
  text: string;
  compiled: CompiledDiagram;
  lens: "technical" | "visual";
}) {
  const drawn = useMemo(() => {
    const source = previewText(text, compiled, session, staged);
    if (source === null) return null;
    const result = compileText(source);
    return result.ast && result.graph && result.spec && result.view
      ? result
      : null;
  }, [text, compiled, session, staged]);
  const sources = useMemo(
    () => ({
      files: currentComponentFiles(),
      catalog: currentDocumentCatalog(text),
    }),
    [text],
  );
  return (
    <div
      className={cn(
        "relative min-h-0 flex-1 rounded-md border bg-canvas min-[864px]:min-h-48",
        // The diagram's title block and legend scroll inside a frame that keeps its size
        // (owner, 2026-11-01); an element's picture is fitted, so it never needs to.
        session.kind === "diagram" ? "overflow-y-auto" : "overflow-hidden",
      )}
      data-slot="element-edit-preview"
      data-lens={lens}
    >
      {drawn ? (
        <ReactFlowProvider>
          {lens === "visual" ? (
            <VisualLiveCanvas
              ast={drawn.ast!}
              sources={sources}
              headingLevel={2}
              show={session.kind === "diagram" ? "chrome" : "elements"}
            />
          ) : (
            <LiveCanvas
              compiled={drawn}
              headingLevel={2}
              picture
              show={session.kind === "diagram" ? "chrome" : "elements"}
            />
          )}
        </ReactFlowProvider>
      ) : (
        <div role="status" className="grid h-full place-items-center p-4">
          <Text tone="muted">{L.previewUnavailable}</Text>
        </div>
      )}
    </div>
  );
}

/** On a phone the preview is a strip above the tabs; a tap opens it taller. */
function PhonePreview({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-2" data-slot="element-edit-preview-strip">
      <div className="flex items-center justify-between gap-2">
        <Text as="span" className="text-body font-medium">
          {L.preview}
        </Text>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-expanded={open}
          data-slot="element-edit-preview-toggle"
          onClick={() => setOpen((now) => !now)}
        >
          {open ? L.previewHide : L.previewShow}
        </Button>
      </div>
      <div
        className={cn(
          "flex flex-col",
          // DG-285: on a short window (200% zoom) the closed preview is only its toggle, so
          // the form starts in view; an opened one is at most half the window.
          open
            ? "h-72 max-h-[50dvh]"
            : "h-28 [@media(max-height:559px)]:hidden",
        )}
        onClick={() => setOpen(true)}
      >
        {children}
      </div>
    </div>
  );
}

// ── Delete ──────────────────────────────────────────────────────────────────────────────────

function DeleteConfirm({
  id,
  onClose,
}: {
  id: string;
  onClose: (deleted: boolean) => void;
}) {
  const [facts] = useState(() => {
    const { compiled } = diagramStore.get();
    return {
      name: elementName(compiled, id),
      description: deleteDescription(
        deleteConsequences(compiled, id, diagramStore.get().compiledText),
      ),
    };
  });
  const [deleted, setDeleted] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose(deleted))}>
      <DialogShell
        size="sm"
        variant="destructive"
        data-slot="element-delete"
        title={L.deleteTitle(facts.name)}
        description={facts.description}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusBack(deleted ? null : id);
        }}
        secondary={{ label: L.cancel, slot: "element-delete-cancel" }}
        primary={{
          label: L.deleteConfirm,
          slot: "element-delete-confirm",
          onClick: () => {
            const done = deleteEditTarget(diagramStore.get().compiled, id);
            setDeleted(done);
            onClose(done);
          },
        }}
      />
    </Dialog>
  );
}

// ── Read-only: an element inside a component ────────────────────────────────────────────────

function InnerReadOnly({
  id,
  inner,
  onClose,
}: {
  id: string;
  inner: { component: string; id: string };
  onClose: () => void;
}) {
  const [facts] = useState(() => {
    const { compiled, path } = diagramStore.get();
    const preview = compositePreview.get();
    const node = preview.graph?.nodes.find((item) => item.id === id);
    return {
      node,
      name: innerComponentName(compiled, id, inner.component),
      openPath: componentDocumentPath(inner.component, path),
      title: (node?.data as { title?: unknown } | undefined)?.title ?? inner.id,
    };
  });
  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogShell
        size="md"
        variant="read-only"
        data-slot="element-edit-readonly"
        title={
          <span className="flex min-w-0 items-center gap-2">
            <Box aria-hidden="true" className="size-5 shrink-0" />
            <span className="truncate">{String(facts.title)}</span>
          </span>
        }
        description={L.readOnlyTitle(facts.name)}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusBack(id);
        }}
        closeLabel={L.close}
      >
        <div className="flex flex-col gap-4">
          {facts.node ? <ReadonlyNodeDetails node={facts.node} /> : null}
          {facts.openPath ? (
            <Button
              type="button"
              variant="outline"
              className="self-start"
              data-slot="element-edit-open-component"
              onClick={() => {
                onClose();
                openDoc(facts.openPath!, { mode: "edit" });
              }}
            >
              {L.openComponent}
            </Button>
          ) : null}
        </div>
      </DialogShell>
    </Dialog>
  );
}
