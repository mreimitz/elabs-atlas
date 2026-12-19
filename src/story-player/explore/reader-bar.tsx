/**
 * DG-412 (RS-32 v2 README "Reading" 1, target-20, -22, -27, -28): the reader's part of the one bar
 * above the scene. Hosted, that bar is the document bar (`src/shell/top-bar.tsx`): the reader
 * publishes its facts here and the bar draws them, so the scene keeps every pixel below it and
 * the draft and save state stay in the bar, once. Where no document bar hosts the reader (a
 * harness, a test), the scene view draws the same parts in its own one bar.
 *
 * The parts, left to right: back to the story (an icon, `Esc`), the title (the host's own), the
 * section when the scene sits in one, the route and the position ("Governance essentials · Full
 * walkthrough · 4 of 9", hidden on a phone), the host's one status badge; then Presenter view (S) and Edit this scene (E) as bare icons, and More. Create
 * follow-up draft is a line of More (owner default 2026-11-22).
 */
import { useEffect, useSyncExternalStore } from "react";
import { Button, DropdownMenuItem } from "@elabs-ai/components-ui";
import { cn } from "@elabs-ai/components-ui/lib/cn";
import { ArrowLeft, Pencil, Presentation } from "lucide-react";
import { WithTooltip } from "../../shell/with-tooltip";
import { FOLLOW_UP_LABELS } from "../follow-up/follow-up-action";
import type { ReaderPlace } from "./reader-model";

export const READER_BAR_LABELS = {
  back: "Back to the story",
  /** Owner ruling 2026-11-22: Escape is the way back too (not while a menu or dialog is open). */
  backKey: "Esc",
  presenterView: "Presenter view",
  presenterKey: "S",
  editSlide: "Edit this slide",
  editDiagram: "Edit this diagram",
  editScene: "Edit this scene",
  editKey: "E",
  more: "More",
  rehearse: "Rehearse",
  followUp: FOLLOW_UP_LABELS.action,
} as const;

/** What the reader tells the bar. */
export interface ReaderBarModel {
  readonly storyId: string;
  /** A scene opened on its own (DG-360): no route, no Presenter view. */
  readonly alone: boolean;
  /** The section, the route and the position on it; null alone. */
  readonly place: ReaderPlace | null;
  /** "Edit this slide", "Edit this diagram" or "Edit this scene". */
  readonly editLabel: string;
  /** DG-229: the scene shown, whose comments the bar counts (read-only). */
  readonly sceneId?: string;
  back(): void;
  presenter?(): void;
  edit?(): void;
  /** Create follow-up draft; `disabled` while no scene is covered. */
  readonly followUp?: { readonly disabled: boolean; run(): void };
}

interface Store {
  readonly model: ReaderBarModel | null;
  readonly hosts: ReadonlyMap<string, number>;
}

let store: Store = { model: null, hosts: new Map() };
const listeners = new Set<() => void>();
const emit = (next: Store) => {
  store = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The reader shows `model` (null: it left the scene). */
export function publishReaderBar(model: ReaderBarModel | null): void {
  if (store.model !== model) emit({ ...store, model });
}

/** The reader stops showing `model` (it is cleared only if it is still the one shown). */
export function clearReaderBar(model: ReaderBarModel): void {
  if (store.model === model) emit({ ...store, model: null });
}

function addHost(storyId: string): () => void {
  const hosts = new Map(store.hosts);
  hosts.set(storyId, (hosts.get(storyId) ?? 0) + 1);
  emit({ ...store, hosts });
  return () => {
    const left = new Map(store.hosts);
    const n = (left.get(storyId) ?? 1) - 1;
    if (n > 0) left.set(storyId, n);
    else left.delete(storyId);
    emit({ ...store, hosts: left });
  };
}

/**
 * The document bar of story `storyId` hosts the reader's parts while mounted: the reader's model
 * when it reads that story, else null.
 */
export function useReaderBarHost(
  storyId: string | null,
): ReaderBarModel | null {
  useEffect(() => (storyId ? addHost(storyId) : undefined), [storyId]);
  const model = useSyncExternalStore(
    subscribe,
    () => store.model,
    () => null,
  );
  return storyId && model?.storyId === storyId ? model : null;
}

/** A document bar hosts the reader of `storyId` (the scene then draws no bar of its own). */
export function useReaderBarHosted(storyId: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => store.hosts.has(storyId),
    () => false,
  );
}

/** Back to the story: the bar's first control. */
export function ReaderBarBack({ model }: { model: ReaderBarModel }) {
  return (
    <WithTooltip
      label={READER_BAR_LABELS.back}
      shortcut={READER_BAR_LABELS.backKey}
    >
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        data-explore={model.alone ? "back-to-story" : "storyline"}
        aria-keyshortcuts="Escape"
        onClick={model.back}
      >
        <ArrowLeft aria-hidden="true" />
      </Button>
    </WithTooltip>
  );
}

/**
 * The section (owner ruling 2026-11-22: in the place, no line of its own), the route and the
 * position, after the title; hidden on a phone (target-28).
 */
export function ReaderBarPlace({
  model,
  className,
}: {
  model: ReaderBarModel;
  className?: string;
}) {
  if (!model.place) return null;
  return (
    <span
      data-explore="position"
      className={cn(
        "min-w-0 truncate text-meta text-muted-foreground max-[720px]:hidden",
        className,
      )}
    >
      {model.place.section ? (
        <>
          <span data-explore="section-title">{model.place.section}</span> ·{" "}
        </>
      ) : null}
      {model.place.route} ·{" "}
      <span data-explore="route-position">{model.place.position}</span>
    </span>
  );
}

/** Presenter view and Edit this scene, bare icons with their names and keys in the tooltip. */
export function ReaderBarActions({ model }: { model: ReaderBarModel }) {
  return (
    <>
      {model.presenter && !model.alone ? (
        <WithTooltip
          label={READER_BAR_LABELS.presenterView}
          shortcut={READER_BAR_LABELS.presenterKey}
        >
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            data-story-action="presenter-view"
            aria-keyshortcuts="S"
            onClick={model.presenter}
          >
            <Presentation aria-hidden="true" />
          </Button>
        </WithTooltip>
      ) : null}
      {model.edit ? (
        <WithTooltip
          label={model.editLabel}
          shortcut={READER_BAR_LABELS.editKey}
        >
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            data-story-action="edit-scene"
            aria-keyshortcuts="E"
            onClick={model.edit}
          >
            <Pencil aria-hidden="true" />
          </Button>
        </WithTooltip>
      ) : null}
    </>
  );
}

/** Create follow-up draft, a line of the bar's More menu. */
export function ReaderFollowUpItem({ model }: { model: ReaderBarModel }) {
  const followUp = model.followUp;
  if (!followUp) return null;
  return (
    <DropdownMenuItem
      data-story-menu="follow-up"
      disabled={followUp.disabled}
      onSelect={() => followUp.run()}
    >
      {READER_BAR_LABELS.followUp}
    </DropdownMenuItem>
  );
}
