/**
 * DG-193: the Block panel, docked beside the visual editor with the Inspector's chrome (the
 * published `InspectorPanel`, `panes/panel-chrome.ts`), as the Details panel is. The block
 * handle's Edit opens it on a block (`block-host.ts`); it shows the block's name and its
 * settings in up to three tabs, Content, Appearance and Layout, and shows only the tabs the
 * block has settings for (no tab list when that is one). The fields are the forms the blocks
 * carried inline before (`WhitepaperForm`, `DecorationForm`, `BrandBlockForm`), every one of
 * them a published `@elabs-ai/components-ui` control.
 *
 * A field changes the block's attributes (or a hero's or data table's body) in one transaction,
 * the same change a hand edit of the directive line makes, so the saved Markdown is the same.
 * No dialog, no scrim: the document stays visible and scrollable beside the panel. It is an app
 * layer (DG-186, `useLayer`): Escape closes it when nothing is open above it. Deleting the block
 * closes it; another block's Edit moves it there.
 */
import {
  Button,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  cn,
} from "@elabs-ai/components-ui";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import type { EditorState, Transaction } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { Plus } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { InspectorPanel } from "../compat/flow";
import { closeCoveringPanels } from "../comments/phone-panels";
import type { WhitepaperBlockName } from "../managed/blocks/whitepaper-blocks";
import {
  PANEL_OVERLAY_CLASS,
  PANEL_OVERLAY_WIDTH,
} from "../panes/panel-chrome";
import { overlayOpen, useLayer } from "../shell/layer-stack";
import { panelBlockPos, panelOpened, setPanelBlock } from "./block-host";
import { blockName, directiveNameOf } from "./block-names";
import { BRAND_BLOCK } from "./blocks/editor-node";
import type { DirectiveAttributes } from "./engine/schema";
import { addFeature } from "./engine/whitepaper";
import {
  BrandBlockForm,
  type BrandBlockDraft,
  type BrandBlockField,
} from "./views/brand-block-editor-view";
import { DecorationForm, type DecorationField } from "./views/decoration-view";
import {
  WHITEPAPER_FORM_LABELS,
  WhitepaperForm,
} from "./views/whitepaper-view";

export const BLOCK_PANEL_TABS = ["content", "appearance", "layout"] as const;
export type BlockPanelTab = (typeof BLOCK_PANEL_TABS)[number];

export const BLOCK_PANEL_LABELS = {
  title: "Block",
  tabs: {
    content: "Content",
    appearance: "Appearance",
    layout: "Layout",
  } satisfies Record<BlockPanelTab, string>,
  tabList: "Block settings",
  addFeature: WHITEPAPER_FORM_LABELS.addFeature,
} as const;

const L = BLOCK_PANEL_LABELS;

/** Which tab a whitepaper block's attribute is set in. */
const WHITEPAPER_TABS: Record<string, BlockPanelTab> = {
  icon: "content",
  title: "content",
  by: "content",
  role: "content",
  href: "content",
  label: "content",
  tone: "appearance",
  size: "appearance",
  // DG-249: a band's or quote's background picture.
  image: "appearance",
  columns: "layout",
  layout: "layout",
  page: "layout",
  ratio: "layout",
  divider: "layout",
  placement: "layout",
};

const DECORATION_TABS: Record<DecorationField, BlockPanelTab> = {
  piece: "content",
  at: "layout",
  size: "layout",
  bleed: "layout",
};

const BRAND_TABS: Record<BrandBlockField, BlockPanelTab> = {
  text: "content",
  body: "content",
  table: "layout",
};

const WHITEPAPER_NAMES = new Set<string>([
  "band",
  "lead",
  "features",
  "feature",
  "callout",
  "quote",
  "steps",
  "cta",
  "aside",
]);

/** What the panel shows for one block: its kind, and its fields grouped by tab. */
export type BlockPanelPlan =
  | {
      kind: "whitepaper";
      name: WhitepaperBlockName;
      tabs: Partial<Record<BlockPanelTab, string[]>>;
    }
  | {
      kind: "decoration";
      tabs: Partial<Record<BlockPanelTab, DecorationField[]>>;
    }
  | {
      kind: "brand";
      name: "hero" | "datatable";
      tabs: Partial<Record<BlockPanelTab, BrandBlockField[]>>;
    };

function grouped<K extends string>(
  keys: readonly K[],
  tabOf: (key: K) => BlockPanelTab,
): Partial<Record<BlockPanelTab, K[]>> {
  const tabs: Partial<Record<BlockPanelTab, K[]>> = {};
  for (const key of keys) (tabs[tabOf(key)] ??= []).push(key);
  return tabs;
}

/**
 * The panel's plan for the block `node`, or null for a block it does not edit. `keys` are the
 * grammar's keys for a whitepaper block (`directiveSpecOf`).
 */
export function blockPanelPlan(
  node: ProseNode,
  keys: (name: string) => readonly string[],
): BlockPanelPlan | null {
  const name = directiveNameOf(node);
  if (name === null) return null;
  if (node.type.name === BRAND_BLOCK) {
    if (name === "hero" || name === "datatable") {
      const fields: BrandBlockField[] =
        name === "hero" ? ["text", "body"] : ["text", "table", "body"];
      return {
        kind: "brand",
        name,
        tabs: grouped(fields, (f) => BRAND_TABS[f]),
      };
    }
    return null;
  }
  if (name === "decoration")
    return {
      kind: "decoration",
      tabs: grouped(
        ["piece", "at", "size", "bleed"] as DecorationField[],
        (f) => DECORATION_TABS[f],
      ),
    };
  if (!WHITEPAPER_NAMES.has(name)) return null;
  // DG-253: an aside's `internal` is set by the Internal block, not by a field.
  const tabs = grouped(
    keys(name).filter((key) => key !== "internal"),
    (key) => WHITEPAPER_TABS[key] ?? "content",
  );
  // A feature grid's Content tab adds a feature.
  if (name === "features") tabs.content ??= [];
  return { kind: "whitepaper", name: name as WhitepaperBlockName, tabs };
}

/** The tabs a plan shows, in order. */
export function blockPanelTabsOf(plan: BlockPanelPlan): BlockPanelTab[] {
  return BLOCK_PANEL_TABS.filter((tab) => plan.tabs[tab] !== undefined);
}

export interface BlockPanelProps {
  view: EditorView;
  state: EditorState;
  /** The grammar's keys of a whitepaper block. */
  keys: (name: string) => readonly string[];
  /** A phone: over the document while open, as the Inspector is. */
  overlay: boolean;
}

export function BlockPanel({ view, state, keys, overlay }: BlockPanelProps) {
  const pos = panelBlockPos(state);
  const opened = panelOpened(state);
  const node = pos === null ? null : state.doc.nodeAt(pos);
  const plan = node ? blockPanelPlan(node, keys) : null;
  const open = pos !== null && node !== null && plan !== null;
  const close = () => {
    if (panelBlockPos(view.state) !== null)
      view.dispatch(setPanelBlock(view.state, null));
  };
  useLayer(open, "block-panel", close);
  const body = useRef<HTMLDivElement>(null);

  // Opened on a phone: what covers the page closes (not when the panel was already open).
  const lastOpened = useRef(opened);
  useEffect(() => {
    const fresh = opened !== lastOpened.current;
    lastOpened.current = opened;
    if (fresh && open && overlay) closeCoveringPanels();
  }, [open, opened, overlay]);

  // Opened on a block: focus goes into the panel, once the menu Edit was chosen from has closed.
  useEffect(() => {
    if (!open) return;
    let frame = 0;
    let waited = 0;
    const focus = () => {
      if (overlayOpen() && waited++ < 30) {
        frame = requestAnimationFrame(focus);
        return;
      }
      frame = requestAnimationFrame(() =>
        body.current
          ?.querySelector<HTMLElement>(
            '[role="tab"][data-state="active"], input, textarea, button, [role="combobox"]',
          )
          ?.focus(),
      );
    };
    frame = requestAnimationFrame(focus);
    return () => cancelAnimationFrame(frame);
  }, [open, opened]);

  return (
    <aside
      data-slot="block-panel"
      data-state={open ? "open" : "closed"}
      aria-label={L.title}
      aria-hidden={open ? undefined : true}
      className={cn(
        "flex h-full min-h-0 shrink-0",
        // Open over the editor, it stands above the editor's own controls too (the block
        // handle, the selected block's toolbar), which are stacked over the text.
        overlay && "absolute inset-0",
        overlay && (open ? "z-50" : "z-10"),
        overlay && !open && "pointer-events-none",
      )}
    >
      <InspectorPanel
        open={open}
        onOpenChange={(next) => {
          if (!next) close();
        }}
        onClose={close}
        title={node ? (blockName(node) ?? L.title) : L.title}
        selectionKey={opened}
        width={overlay ? PANEL_OVERLAY_WIDTH : undefined}
        className={overlay ? PANEL_OVERLAY_CLASS : undefined}
      >
        {open ? (
          <div ref={body} data-slot="block-panel-body">
            <BlockPanelTabs
              key={opened}
              view={view}
              pos={pos}
              node={node}
              plan={plan}
            />
          </div>
        ) : (
          // The chrome is always mounted (it collapses); nothing of the forms is while closed.
          <span />
        )}
      </InspectorPanel>
    </aside>
  );
}

function BlockPanelTabs({
  view,
  pos,
  node,
  plan,
}: {
  view: EditorView;
  pos: number;
  node: ProseNode;
  plan: BlockPanelPlan;
}) {
  const offered = blockPanelTabsOf(plan);
  const [tab, setTab] = useState<BlockPanelTab>(offered[0] ?? "content");
  const shown = offered.includes(tab) ? tab : (offered[0] ?? "content");
  const fieldsOf = (which: BlockPanelTab) => (
    <BlockFields view={view} pos={pos} node={node} plan={plan} tab={which} />
  );
  if (offered.length <= 1)
    return <div className="flex flex-col gap-3 p-3">{fieldsOf(shown)}</div>;
  return (
    <Tabs
      value={shown}
      onValueChange={(next) => setTab(next as BlockPanelTab)}
      className="flex flex-col gap-3 p-3"
    >
      <TabsList aria-label={L.tabList}>
        {offered.map((which) => (
          <TabsTrigger key={which} value={which} data-block-panel-tab={which}>
            {L.tabs[which]}
          </TabsTrigger>
        ))}
      </TabsList>
      {offered.map((which) => (
        <TabsContent key={which} value={which} className="flex flex-col gap-3">
          {fieldsOf(which)}
        </TabsContent>
      ))}
    </Tabs>
  );
}

/** The block's settings as the panel changes them: its attributes, and a brand block's body. */
export interface BlockPanelValue {
  attributes: DirectiveAttributes;
  body?: string;
}

/** The one change of the document that gives the block at `pos` the settings `next`. */
export function blockPanelChange(
  state: EditorState,
  pos: number,
  next: BlockPanelValue,
): Transaction | null {
  const node = state.doc.nodeAt(pos);
  if (!node || directiveNameOf(node) === null) return null;
  return state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...next });
}

function writeBlock(view: EditorView, pos: number, next: BlockPanelValue) {
  const tr = blockPanelChange(view.state, pos, next);
  if (tr) view.dispatch(tr);
}

function BlockFields({
  view,
  pos,
  node,
  plan,
  tab,
}: {
  view: EditorView;
  pos: number;
  node: ProseNode;
  plan: BlockPanelPlan;
  tab: BlockPanelTab;
}): ReactNode {
  const attributes = (node.attrs.attributes ?? {}) as DirectiveAttributes;
  if (plan.kind === "whitepaper") {
    const keys = plan.tabs[tab] ?? [];
    return (
      <>
        {keys.length > 0 ? (
          <WhitepaperForm
            name={plan.name}
            attributes={attributes}
            readOnly={!view.editable}
            keys={keys}
            onChange={(next) => writeBlock(view, pos, { attributes: next })}
          />
        ) : null}
        {plan.name === "features" && tab === "content" ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            data-slot="block-panel-add-feature"
            disabled={!view.editable}
            onClick={() => {
              const tr = addFeature(view.state, pos);
              if (tr) view.dispatch(tr);
            }}
          >
            <Plus aria-hidden />
            {L.addFeature}
          </Button>
        ) : null}
      </>
    );
  }
  if (plan.kind === "decoration")
    return (
      <DecorationForm
        attributes={attributes}
        fields={plan.tabs[tab] ?? []}
        onChange={(next) => writeBlock(view, pos, { attributes: next })}
      />
    );
  return (
    <BrandFields
      view={view}
      pos={pos}
      node={node}
      name={plan.name}
      fields={plan.tabs[tab] ?? []}
    />
  );
}

/**
 * A hero's or data table's fields write on every keystroke; the form keeps its own draft so
 * the caret stays where it is, and takes the block's value again when something else (an
 * undo, a Source edit) changed it.
 */
function BrandFields({
  view,
  pos,
  node,
  name,
  fields,
}: {
  view: EditorView;
  pos: number;
  node: ProseNode;
  name: "hero" | "datatable";
  fields: readonly BrandBlockField[];
}) {
  const attributes = (node.attrs.attributes ?? {}) as DirectiveAttributes;
  const body = String(node.attrs.body ?? "");
  const [draft, setDraft] = useState<BrandBlockDraft>({ attributes, body });
  const written = useRef<BrandBlockDraft>({ attributes, body });
  useEffect(() => {
    if (
      written.current.attributes === attributes &&
      written.current.body === body
    )
      return;
    written.current = { attributes, body };
    setDraft({ attributes, body });
  }, [attributes, body]);
  return (
    <BrandBlockForm
      name={name}
      value={draft}
      fields={fields}
      onChange={(next) => {
        setDraft(next);
        writeBlock(view, pos, { attributes: next.attributes, body: next.body });
        const after = view.state.doc.nodeAt(pos);
        written.current = {
          attributes: (after?.attrs.attributes ?? {}) as DirectiveAttributes,
          body: String(after?.attrs.body ?? ""),
        };
      }}
    />
  );
}
