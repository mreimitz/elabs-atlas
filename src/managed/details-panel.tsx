/**
 * DG-190: one docked Details panel for a managed document, with the Inspector's chrome (the
 * published `InspectorPanel`, `panes/panel-chrome.ts`) and the tabs Details, Versions,
 * Published, Used in and Access. It replaces the History, Published versions and Used in sheets:
 * no scrim, and the canvas or document beside it stays visible and scrollable (a phone, as the
 * Inspector does, shows it over the content while open).
 *
 * - Every menu opens it through one store action, `openDetails(documentId, tab)`: the title
 *   menu (`document-chrome.tsx`), and the Explorer row and Home card (a later DG-190 step).
 * - It is an app layer (DG-186, `useLayer`): Escape closes it only when no dialog, menu or
 *   popover is open above it, and a dialog opened from it (Compare, Restore, Access) closes
 *   first.
 * - Its tabs load only while shown; each loader gives up after 8 seconds with "Could not load"
 *   and Retry (`timed-loader.ts`).
 *
 * DG-77 owns compare and restore: the Versions tab is its timeline, unchanged.
 */
import { useEffect, useRef, type ReactNode, type Ref } from "react";
import { KeyRound } from "lucide-react";
import {
  Badge,
  Button,
  Descriptions,
  DescriptionsItem,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Text,
  cn,
} from "@elabs-ai/components-ui";
import { InspectorPanel } from "../compat/flow/inspector-panel";
import {
  PANEL_OVERLAY_CLASS,
  PANEL_OVERLAY_WIDTH,
} from "../panes/panel-chrome";
import { overlayOpen, useLayer } from "../shell/layer-stack";
import { PUBLISH_COPY } from "../shell/copy";
import { EXPLORER_LABELS } from "../explorer/explorer-labels";
import { kindLabel } from "./asset-kinds";
import { MANAGED_FILE_LABELS } from "./document-permissions";
import { managedDocumentActions } from "./document-store";
import type { ManagedDocument } from "./guards";
import {
  detailsPanelActions,
  detailsTabsFor,
  shownTab,
  useDetailsPanel,
  type DetailsTab,
} from "./details-store";

export {
  DETAILS_TABS,
  detailsPanelActions,
  detailsPanelStore,
  detailsTabsFor,
  openDetails,
  shownTab,
  type DetailsTab,
} from "./details-store";
import { HistoryVersions } from "./history-panel";
import { ItemTagsSection } from "./item-tags";
import { PublicationsList } from "./proposals";
import { formatWhen } from "./session";
import { USED_IN_LABELS } from "./used-in";
import { UsedInSection } from "./used-in-panel";
import { PanelTitle } from "../panes/panel-title";
import { ACTIVITY_LABELS, ActivitySection } from "../stats/activity-tab";

/** The panel's words, in one place (`conventions/i18n-strings`). */
export const DETAILS_LABELS = {
  title: "Details",
  close: "Close details",
  tabs: {
    details: "Details",
    versions: "Saved versions",
    published: PUBLISH_COPY.versions,
    "used-in": USED_IN_LABELS.menu,
    activity: ACTIVITY_LABELS.tab,
    access: "Access",
  } satisfies Record<DetailsTab, string>,
  tabList: "Details sections",
  manageAccess: MANAGED_FILE_LABELS.access,
  published: "Published",
  notPublished: "Not published",
} as const;

// ── Access opened from the panel hands focus back to the panel ─────────────────────────

let accessReturn: HTMLElement | null = null;

/**
 * Where focus goes when the Access dialog closes: the panel's Manage access button when the
 * dialog was opened from there (taken once), otherwise `null` (the caller's own place).
 */
export function takeAccessReturn(): HTMLElement | null {
  const element = accessReturn;
  accessReturn = null;
  return element && element.isConnected ? element : null;
}

// ── The panel ──────────────────────────────────────────────────────────────────────────

export interface DetailsPanelProps {
  document: ManagedDocument;
  /** The Versions tab is offered (`permissions.history`, an authoring page). */
  history: boolean;
  /** The Versions tab's restore needs the page's ETag; `null` on a reader's publication. */
  etag: string | null;
  canRestore: boolean;
  subjectId: string | null;
  onRestored: () => void;
  /** A phone: over the content while open, as the Inspector is. */
  overlay: boolean;
}

export function DetailsPanel({
  document,
  history,
  etag,
  canRestore,
  subjectId,
  onRestored,
  overlay,
}: DetailsPanelProps) {
  const open = useDetailsPanel((s) => s.documentId === document.id);
  const asked = useDetailsPanel((s) => s.tab);
  const opened = useDetailsPanel((s) => s.opened);
  const offered = detailsTabsFor({
    kind: document.kind,
    history: history && etag !== null,
  });
  const tab = shownTab(asked, offered);
  const body = useRef<HTMLDivElement>(null);
  useLayer(open, "details-panel", detailsPanelActions.close);

  // Opened (or asked for another tab): focus goes to the tab, once the menu it was chosen
  // from has closed and handed focus back to its own button.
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
          ?.querySelector<HTMLElement>(`[data-details-tab="${tab}"]`)
          ?.focus(),
      );
    };
    frame = requestAnimationFrame(focus);
    return () => cancelAnimationFrame(frame);
    // `tab` is read when the panel opens or is asked again, not on every tab click.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, opened]);

  return (
    <aside
      data-slot="details-panel"
      data-state={open ? "open" : "closed"}
      aria-label={DETAILS_LABELS.title}
      aria-hidden={open ? undefined : true}
      className={cn(
        "flex h-full min-h-0 shrink-0",
        overlay && "absolute inset-0 z-10",
        overlay && !open && "pointer-events-none",
      )}
    >
      <InspectorPanel
        closeLabel={DETAILS_LABELS.close}
        open={open}
        onOpenChange={(next) => {
          if (!next) detailsPanelActions.close();
        }}
        onClose={() => detailsPanelActions.close()}
        title={<PanelTitle title={document.title} />}
        width={overlay ? PANEL_OVERLAY_WIDTH : undefined}
        className={overlay ? PANEL_OVERLAY_CLASS : undefined}
      >
        {open ? (
          <DetailsTabs
            ref={body}
            document={document}
            offered={offered}
            tab={tab}
            etag={etag}
            canRestore={canRestore}
            subjectId={subjectId}
            onRestored={onRestored}
          />
        ) : (
          // The chrome is always mounted (it collapses); nothing of the tabs is while closed.
          <span />
        )}
      </InspectorPanel>
    </aside>
  );
}

export interface DetailsTabsProps {
  document: ManagedDocument;
  offered: readonly DetailsTab[];
  tab: DetailsTab;
  /** Changes the tab; the document page's panel keeps it in the store. */
  onTab?: (tab: DetailsTab) => void;
  etag: string | null;
  canRestore: boolean;
  subjectId: string | null;
  onRestored: () => void;
  /** The Details tab's body when the host knows more than the facts (the Explorer). */
  facts?: ReactNode;
  /** Manage access, where the host has its own Access dialog (the Explorer's). */
  manageAccess?: (opener: HTMLElement) => void;
  ref?: Ref<HTMLDivElement>;
}

/**
 * The tabs of the Details panel, without its chrome: the same body in the docked panel of an
 * open document and in the Explorer's panel, for any document the host has loaded by id.
 */
export function DetailsTabs({
  document,
  offered,
  tab,
  onTab = detailsPanelActions.setTab,
  etag,
  canRestore,
  subjectId,
  onRestored,
  facts,
  manageAccess,
  ref,
}: DetailsTabsProps) {
  return (
    <div ref={ref} className="flex flex-col gap-4">
      <Tabs
        value={tab}
        onValueChange={(value) => onTab(value as DetailsTab)}
        className="flex flex-col gap-3"
      >
        <TabsList
          aria-label={DETAILS_LABELS.tabList}
          className="h-auto flex-wrap justify-start"
        >
          {offered.map((id) => (
            <TabsTrigger key={id} value={id} data-details-tab={id}>
              {DETAILS_LABELS.tabs[id]}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="details">
          {facts ?? <DocumentFacts document={document} />}
        </TabsContent>
        {offered.includes("versions") && etag !== null ? (
          <TabsContent value="versions">
            <HistoryVersions
              open={tab === "versions"}
              document={document}
              etag={etag}
              canRestore={canRestore}
              subjectId={subjectId}
              onRestored={onRestored}
            />
          </TabsContent>
        ) : null}
        <TabsContent value="published">
          <PublicationsList open={tab === "published"} document={document} />
        </TabsContent>
        {offered.includes("used-in") ? (
          <TabsContent value="used-in">
            <UsedInSection open={tab === "used-in"} documentId={document.id} />
          </TabsContent>
        ) : null}
        {offered.includes("activity") ? (
          <TabsContent value="activity">
            <ActivitySection
              open={tab === "activity"}
              documentId={document.id}
            />
          </TabsContent>
        ) : null}
        <TabsContent value="access">
          <AccessSection document={document} onManage={manageAccess} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/** The Details tab: what the document is, who owns it, when it changed, whether it is out. */
function DocumentFacts({ document }: { document: ManagedDocument }) {
  const rows: [string, string | null | undefined][] = [
    [EXPLORER_LABELS.kind, kindLabel(document.kind)],
    [EXPLORER_LABELS.owner, document.owner?.displayName],
    [
      EXPLORER_LABELS.created,
      document.createdAt ? formatWhen(document.createdAt) : null,
    ],
    [
      EXPLORER_LABELS.modified,
      document.updatedAt ? formatWhen(document.updatedAt) : null,
    ],
    [
      EXPLORER_LABELS.visibility,
      document.visibility === "private"
        ? MANAGED_FILE_LABELS.private
        : MANAGED_FILE_LABELS.shared,
    ],
  ];
  return (
    <div data-slot="details-facts" className="flex flex-col gap-3">
      <Descriptions className="gap-y-1.5 text-meta">
        {rows
          .filter((row): row is [string, string] => Boolean(row[1]))
          .map(([term, value]) => (
            <DescriptionsItem key={term} label={term}>
              {value}
            </DescriptionsItem>
          ))}
        <DescriptionsItem label={EXPLORER_LABELS.publication}>
          {document.publicationId ? (
            <Badge variant="info">{DETAILS_LABELS.published}</Badge>
          ) : (
            DETAILS_LABELS.notPublished
          )}
        </DescriptionsItem>
      </Descriptions>
      {/* DG-319: the document's tags, edited here by whoever may edit it. */}
      <ItemTagsSection
        key={document.id}
        target={{ kind: "document", id: document.id }}
        initial={document.tags}
      />
    </div>
  );
}

/** The Access tab: the existing Access dialog, opened from here (DG-197 redesigns Access). */
function AccessSection({
  document,
  onManage,
}: {
  document: ManagedDocument;
  onManage?: (opener: HTMLElement) => void;
}) {
  return (
    <div data-slot="details-access" className="flex flex-col gap-3">
      <Text variant="meta">
        {document.visibility === "private"
          ? MANAGED_FILE_LABELS.private
          : MANAGED_FILE_LABELS.shared}
      </Text>
      <Button
        variant="outline"
        className="self-start"
        onClick={(event) => {
          if (onManage) return onManage(event.currentTarget);
          accessReturn = event.currentTarget;
          managedDocumentActions.openDialog("access");
        }}
      >
        <KeyRound aria-hidden="true" />
        {DETAILS_LABELS.manageAccess}
      </Button>
    </div>
  );
}
