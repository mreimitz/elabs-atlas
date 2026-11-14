/**
 * DG-195: the block editor's dialog, one shell for every block that is edited in a dialog (the
 * figure editor now, the chart editor next). It is the dialog shell (DG-188, size `xl`) with:
 *
 * - a source header: what the block shows, with a thumbnail, its full title (wrapping, never
 *   cut), its kind and where it lives; Open and Replace are buttons beside it;
 * - a preview column on the left (its label and actions, such as Crop, come from the caller);
 * - tabs on the right, Content, Appearance and Layout, the block panel's own names (DG-193).
 *   Only the tabs given are drawn, and one tab alone draws no tab strip;
 * - a footer with Cancel and Apply, and optionally "Apply and keep editing".
 *
 * A step (Replace) swaps the body and the footer inside the same dialog: never a second one.
 * Its Back, and Escape while it shows, return to the tabs with nothing lost.
 *
 * DG-196 (the chart editor): a caller may name its own tabs and their labels, hold the open tab
 * itself (a click on the preview opens the tab that edits it), put the preview on the right
 * (`previewSide="end"`, settings first), let both columns fill the body's height and scroll on
 * their own (`fill`), and name and disable Apply. With `dirty`, a dismissal (Escape, the close
 * button, a click outside, Cancel) asks before the changes are lost (brand-ui's dismiss guard;
 * DG-186: Escape closes the question first, then the editor).
 */
import {
  Button,
  Dialog,
  Label,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useDialogDismissGuard,
  cn,
} from "@elabs-ai/components-ui";
import { useRef, useState, type ReactNode } from "react";
import { DialogShell } from "../shell/dialog-shell";
import { classifyLink } from "../links/classify-link";
import { followAtlasLink } from "../links/link-navigation";
import { TWO_PANE_HEIGHT_CLASS } from "../shell/dialog-sizes";

export const BLOCK_EDITOR_TABS = ["content", "appearance", "layout"] as const;
export type BlockEditorTab = (typeof BLOCK_EDITOR_TABS)[number];

export const BLOCK_EDITOR_LABELS = {
  /** The block panel's names for the same tabs (`block-panel.tsx`). */
  tabs: {
    content: "Content",
    appearance: "Appearance",
    layout: "Layout",
  } satisfies Record<BlockEditorTab, string>,
  tabList: "Block settings",
  source: "Shows",
  open: "Open",
  replace: "Replace",
  preview: "How it will look",
  apply: "Apply",
  applyAndKeep: "Apply and keep editing",
  cancel: "Cancel",
  back: "Back",
  // DG-196: the question a dismissal with unsaved changes asks.
  discardTitle: "Discard your changes?",
  discardDescription:
    "What you changed since you last applied is lost. The block keeps what it had.",
  keepEditing: "Keep editing",
  discard: "Discard changes",
} as const;

const L = BLOCK_EDITOR_LABELS;

/** What the block shows, for the header. */
export interface BlockEditorSource {
  /** Its full title; the header wraps it, never cuts it. */
  title: string;
  /** What kind of thing it is ("Diagram", "Picture"). */
  kind: string;
  /** Where it lives ("Personal / Diagrams"); left out when unknown. */
  location?: string;
  /** A small picture of it, when there is one; otherwise `icon`. */
  thumbnail?: string | null;
  icon?: ReactNode;
  /** Opens it in its own place (a new tab); no Open button without it. */
  openHref?: string;
  /** Starts the Replace step; no Replace button without it. */
  onReplace?: () => void;
}

/** A step drawn in place of the tabs and the footer's actions (Replace). */
export interface BlockEditorStep {
  /** A test hook, as `data-step` on the dialog. */
  id: string;
  /** The step's line under the title, in place of the editor's. */
  description: ReactNode;
  body: ReactNode;
  /** Back to the tabs, the editor's values as they were. */
  onBack: () => void;
  /** The step's own action ("Use this"). */
  primary: {
    label: ReactNode;
    disabled?: boolean;
    onClick: () => void;
    slot?: string;
  };
  /** A hint or a refusal at the start of the footer. */
  footerStart?: ReactNode;
}

/** One tab: its id (a test hook, `<slot>-tab-<id>`), its label and what it holds. */
export interface BlockEditorTabEntry {
  id: string;
  /** The tab's name; the block panel's name for `content`, `appearance` and `layout`. */
  label?: ReactNode;
  content: ReactNode;
}

const tabLabel = (entry: BlockEditorTabEntry) =>
  entry.label ??
  (L.tabs as Record<string, string | undefined>)[entry.id] ??
  entry.id;

export function BlockEditorShell({
  slot,
  title,
  description,
  source,
  tabs,
  tab: heldTab,
  onTabChange,
  tabListLabel = L.tabList,
  preview,
  previewLabel = L.preview,
  previewActions,
  previewSide = "start",
  fill = false,
  step,
  onApply,
  applyLabel = L.apply,
  applyDisabled,
  onApplyAndKeep,
  applyAndKeepLabel = L.applyAndKeep,
  applyAndKeepDisabled,
  dirty = false,
  onClose,
  className,
  ...data
}: {
  /** The dialog's `data-slot`; every part's slot starts with it (`<slot>-tab-content`). */
  slot: string;
  title: ReactNode;
  description: ReactNode;
  source?: BlockEditorSource | null;
  /** The tabs it offers, in order; a tab left out (Appearance for a picture) is not drawn. */
  tabs: readonly BlockEditorTabEntry[];
  /** The open tab, when the caller holds it; otherwise the shell does, from the first. */
  tab?: string;
  onTabChange?: (tab: string) => void;
  /** The tab strip's accessible name. */
  tabListLabel?: string;
  preview: ReactNode;
  previewLabel?: ReactNode;
  /** Buttons beside the preview's label (Crop). */
  previewActions?: ReactNode;
  /** The preview's column: on the left (`start`, the figure editor) or the right (`end`). */
  previewSide?: "start" | "end";
  /** From the `md` width up, both columns take the body's height and scroll on their own. */
  fill?: boolean;
  step?: BlockEditorStep | null;
  onApply: () => void;
  applyLabel?: ReactNode;
  applyDisabled?: boolean;
  /** When given, "Apply and keep editing" applies without closing. */
  onApplyAndKeep?: () => void;
  applyAndKeepLabel?: ReactNode;
  applyAndKeepDisabled?: boolean;
  /** Unsaved changes: a dismissal asks before closing. */
  dirty?: boolean;
  onClose: () => void;
  className?: string;
  [data: `data-${string}`]: string | undefined;
}) {
  const [ownTab, setOwnTab] = useState<string>(tabs[0]?.id ?? "content");
  const tab = heldTab ?? ownTab;
  const setTab = (next: string) => {
    setOwnTab(next);
    onTabChange?.(next);
  };
  const shown = tabs.some((entry) => entry.id === tab)
    ? tab
    : (tabs[0]?.id ?? "content");
  const guard = useDialogDismissGuard({ dirty, onClose });
  // Where focus was when a dismissal asked; Keep editing returns it there (the question has
  // no trigger for Radix to return focus to).
  const askedFrom = useRef<HTMLElement | null>(null);
  const onOpenChange = (open: boolean) => {
    if (!open && dirty) {
      const active = document.activeElement;
      askedFrom.current = active instanceof HTMLElement ? active : null;
    }
    guard.onOpenChange(open);
  };
  const header = source ? (
    <div
      className="mt-2 flex flex-wrap items-start gap-3 rounded-md border bg-muted/30 p-2 sm:flex-nowrap"
      data-slot={`${slot}-source`}
    >
      <div
        className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-sm border bg-background text-muted-foreground"
        data-slot={`${slot}-thumbnail`}
        aria-hidden
      >
        {source.thumbnail ? (
          <img
            src={source.thumbnail}
            alt=""
            className="size-full object-contain"
            draggable={false}
          />
        ) : (
          source.icon
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="sr-only">{L.source}</span>
        <span
          className="font-medium break-words"
          data-slot={`${slot}-source-title`}
        >
          {source.title}
        </span>
        <span className="text-caption text-muted-foreground">
          <span data-slot={`${slot}-source-kind`}>{source.kind}</span>
          {source.location ? (
            <>
              {" · "}
              <span data-slot={`${slot}-source-location`}>
                {source.location}
              </span>
            </>
          ) : null}
        </span>
      </div>
      {source.openHref || source.onReplace ? (
        <div className="flex shrink-0 gap-1">
          {/* DG-283 (owner decision 2026-10-31, replacing the 2026-10-19 walk-through choice of
              a separate browser tab): the drawing itself is edited in its own document, opened
              as an Atlas tab in this window; Ctrl/Cmd-click still opens a browser tab. */}
          {source.openHref ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-slot={`${slot}-open`}
              asChild
            >
              <a
                href={source.openHref}
                onClick={(event) => {
                  // The dialog closes as its tab gives way (asking first when edited).
                  if (
                    source.openHref &&
                    followAtlasLink(
                      event,
                      classifyLink(source.openHref, window.location),
                    )
                  )
                    onOpenChange(false);
                }}
              >
                {L.open}
              </a>
            </Button>
          ) : null}
          {source.onReplace ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot={`${slot}-replace`}
              disabled={Boolean(step)}
              onClick={source.onReplace}
            >
              {L.replace}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  ) : null;
  const tabBody =
    tabs.length <= 1 ? (
      <div
        className={cn(
          "flex flex-col gap-5",
          fill && "md:min-h-0 md:flex-1 md:overflow-y-auto md:p-1",
        )}
        data-slot={`${slot}-settings`}
      >
        {tabs[0]?.content}
      </div>
    ) : (
      <Tabs
        value={shown}
        onValueChange={setTab}
        className={cn("flex flex-col gap-4", fill && "md:min-h-0 md:flex-1")}
        data-slot={`${slot}-settings`}
      >
        <TabsList aria-label={tabListLabel} className="shrink-0 self-start">
          {tabs.map((entry) => (
            <TabsTrigger
              key={entry.id}
              value={entry.id}
              data-slot={`${slot}-tab-${entry.id}`}
            >
              {tabLabel(entry)}
            </TabsTrigger>
          ))}
        </TabsList>
        {tabs.map((entry) => (
          <TabsContent
            key={entry.id}
            value={entry.id}
            className={cn(
              "mt-0 flex flex-col gap-5",
              // The panel scrolls on its own; the inset keeps its fields' focus rings whole.
              fill && "md:min-h-0 md:flex-1 md:overflow-y-auto md:p-1",
            )}
            data-slot={`${slot}-panel-${entry.id}`}
          >
            {entry.content}
          </TabsContent>
        ))}
      </Tabs>
    );
  const body = step ? (
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-slot={`${slot}-step-${step.id}`}
    >
      {step.body}
    </div>
  ) : (
    (() => {
      const previewColumn = (
        <div
          key="preview"
          className={cn(
            "flex min-w-0 flex-col gap-2",
            fill && "md:min-h-0 md:overflow-y-auto md:p-1",
          )}
          data-slot={`${slot}-preview-column`}
        >
          <div className="flex min-h-8 shrink-0 flex-wrap items-center justify-between gap-2">
            <Label>{previewLabel}</Label>
            {previewActions ? (
              <div className="flex shrink-0 flex-wrap gap-1">
                {previewActions}
              </div>
            ) : null}
          </div>
          {preview}
        </div>
      );
      const settingsColumn = (
        <div
          key="settings"
          className={cn("flex min-w-0 flex-col", fill && "md:min-h-0")}
          data-slot={`${slot}-settings-column`}
        >
          {tabBody}
        </div>
      );
      return (
        <div
          className={cn(
            "grid gap-6",
            previewSide === "end"
              ? "md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"
              : "md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]",
            fill && "md:min-h-0 md:flex-1 md:grid-rows-[minmax(0,1fr)]",
          )}
        >
          {previewSide === "end"
            ? [settingsColumn, previewColumn]
            : [previewColumn, settingsColumn]}
        </div>
      );
    })()
  );
  return (
    <>
      <Dialog open onOpenChange={onOpenChange}>
        <DialogShell
          size="xl"
          title={title}
          description={step ? step.description : description}
          headerContent={header}
          className={cn(TWO_PANE_HEIGHT_CLASS, className)}
          bodyClassName={
            step
              ? "flex min-h-0 flex-1 flex-col"
              : fill
                ? "flex flex-col md:min-h-0 md:flex-1 md:overflow-hidden"
                : undefined
          }
          data-slot={slot}
          data-step={step?.id}
          {...data}
          onEscapeKeyDown={(event) => {
            // In a step, Escape goes back to the tabs, as Back does; the editor stays open.
            if (!step) return;
            event.preventDefault();
            step.onBack();
          }}
          footerStart={step?.footerStart}
          secondary={
            step
              ? {
                  label: L.back,
                  closes: false,
                  onClick: step.onBack,
                  slot: `${slot}-back`,
                }
              : { label: L.cancel, slot: `${slot}-cancel` }
          }
          actions={
            !step && onApplyAndKeep
              ? [
                  {
                    label: applyAndKeepLabel,
                    onClick: onApplyAndKeep,
                    disabled: applyAndKeepDisabled,
                    slot: `${slot}-apply-keep`,
                  },
                ]
              : undefined
          }
          primary={
            step
              ? {
                  label: step.primary.label,
                  disabled: step.primary.disabled,
                  onClick: step.primary.onClick,
                  slot: step.primary.slot ?? `${slot}-step-primary`,
                }
              : {
                  label: applyLabel,
                  onClick: onApply,
                  disabled: applyDisabled,
                  slot: `${slot}-apply`,
                }
          }
        >
          {body}
        </DialogShell>
      </Dialog>
      {/* brand-ui's dismiss guard: the question is the editor's sibling, never inside it. */}
      <Dialog open={guard.confirmOpen} onOpenChange={guard.onConfirmOpenChange}>
        <DialogShell
          size="sm"
          variant="destructive"
          data-slot={`${slot}-discard`}
          onCloseAutoFocus={(event) => {
            const back = askedFrom.current;
            askedFrom.current = null;
            if (!back?.isConnected) return;
            event.preventDefault();
            back.focus();
          }}
          title={L.discardTitle}
          description={L.discardDescription}
          secondary={{ label: L.keepEditing, slot: `${slot}-keep-editing` }}
          primary={{
            label: L.discard,
            onClick: guard.confirmDiscard,
            slot: `${slot}-discard-confirm`,
          }}
        />
      </Dialog>
    </>
  );
}
