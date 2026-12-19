/**
 * DG-226 milestone 5 (owner decision 2026-11-07): a story revision's scenes as pictures, in the
 * Versions tab and in the compare review's Visual tab.
 *
 * - `StoryRevisionScenes`: one revision's default route, scene by scene in route order, each the
 *   thumbnail service's picture of exactly that revision (the expanded history entry).
 * - `StoryCompareScenes`: two revisions' scenes side by side per scene key (left the older,
 *   right the newer), each changed row marked as the compare marks a diagram's elements (the
 *   outline and the legend's badge colours: added green, changed amber, removed red dashed), and
 *   stepped through with J and K like every other compare.
 *
 * A tile asks for its picture only when it comes near the viewport (`usePreviewVisible`), through
 * the page's one queue (two renders at once, `story-thumbnails.ts`); it shows a skeleton while the
 * picture is made, the picture when it comes (a scene the reader may not read is the server's
 * own placeholder picture), and the studio's sketch card (`CardSchematic` of the scene's
 * `card-preview.ts` face) when the service has no picture for it. The picture's URL is revoked
 * when the tile goes.
 */
import { ChevronDown, ChevronRight } from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  AspectRatio,
  Badge,
  Button,
  Card,
  CardMedia,
  Skeleton,
  Text,
  cn,
} from "@elabs-ai/components-ui";
import { isAbort, managedErrorMessage } from "../managed/client";
import type { ManagedRevision } from "../managed/guards";
import { formatWhen } from "../managed/session";
import { managedClient } from "../managed/store";
import type { CommentThreadSummary } from "../comments/model";
import { COMPARE_BADGE, COMPARE_MARK_CLASS } from "./compare/compare-marks";
import {
  pairScenes,
  routeScenes,
  type RouteScene,
  type SceneChange,
  type ScenePair,
} from "./story-scenes";
import { SceneComments } from "./scene-comments";
import { elementSlides, threadsByTile } from "./story-scene-comments";
import { useStoryThreads } from "./use-story-threads";
import { StorySceneLightbox } from "./story-scene-lightbox";
import { SceneMedia, SketchNote, sceneShown } from "./story-scene-media";
import { useSceneThumbnail } from "./use-scene-thumbnail";

export const STORY_SCENE_LABELS = {
  scenes: "Scenes on the main route",
  scenesOf: (when: string) => `Scenes on the main route, version of ${when}`,
  loading: "Loading the scenes of this version…",
  failed: (message: string) =>
    `The scenes of this version could not be loaded (${message}).`,
  none: "This version has no scenes on its main route.",
  scene: (index: number, title: string) => `${index}. ${title}`,
  absent: "Not in this version",
  showAll: (count: number) => `Show all (${count})`,
  showFewer: "Show fewer",
  unchangedRun: (count: number) => `${count} unchanged scenes`,
  hideRun: (count: number) => `Hide ${count} unchanged scenes`,
  unchanged:
    "No scene on the main route changed. The other tabs list every change.",
  change: {
    added: "Added",
    changed: "Changed",
    removed: "Removed",
  } satisfies Record<SceneChange, string>,
  rowLabel: (change: string, title: string) => `${change}: ${title}`,
  openFull: "Open both versions at full size (Enter)",
  previousVersion: "Previous",
  thisVersion: "This version",
  changedScenesOf: (when: string) =>
    `Changed scenes, version of ${when} beside its previous version`,
} as const;

const L = STORY_SCENE_LABELS;

/** The history's narrow tiles and the compare's wider ones (the server snaps them up). */
const HISTORY_WIDTH = 320;
const COMPARE_WIDTH = 480;
/** An expanded history entry shows this many scenes before "Show all", so its changes stay near. */
export const HISTORY_SCENES_SHOWN = 6;

/** One scene: its picture (or skeleton, or sketch card) over its number and title. */
function SceneTile({
  documentId,
  revisionId,
  scene,
  width,
  change,
  current = false,
  threads,
}: {
  documentId: string;
  revisionId: string;
  scene: RouteScene;
  width: number;
  /** DG-229: the comments on this scene (shown on one tile of a compare row, never two). */
  threads?: readonly CommentThreadSummary[];
  /** In compare: the row's mark, outlined on the tile. */
  change?: SceneChange | null;
  /** In compare: the row J and K stopped on; its outline is drawn thicker. */
  current?: boolean;
}) {
  const { ref, state } = useSceneThumbnail(
    documentId,
    revisionId,
    scene.key,
    width,
  );
  const shown = sceneShown(state);
  return (
    <Card
      data-slot="story-scene-tile"
      data-scene={scene.key}
      data-thumbnail={shown}
      data-compare-mark={change ?? undefined}
      data-compare-current={change && current ? "" : undefined}
      // h-full: the cards in one grid row end together, whatever their titles' length.
      className="relative flex h-full min-w-0 flex-col"
    >
      <CardMedia
        ref={ref}
        ground="none"
        className={cn(
          "block min-h-0 overflow-hidden rounded-t-lg border-b border-border p-0",
          // The skeleton is muted itself; behind it the card's own ground keeps it visible.
          shown === "loading" ? "bg-card" : "bg-muted",
        )}
      >
        <AspectRatio ratio={16 / 9}>
          <SceneMedia state={state} preview={scene.face.preview} />
        </AspectRatio>
      </CardMedia>
      <div className="flex min-w-0 flex-col px-2.5 py-1.5">
        <Text
          variant="meta"
          className="line-clamp-2 break-words"
          data-slot="story-scene-title"
          title={scene.face.title}
        >
          {L.scene(scene.index + 1, scene.face.title)}
        </Text>
        <Text variant="meta" tone="muted" className="truncate">
          {scene.face.typeName}
        </Text>
        <SketchNote state={state} />
      </div>
      {threads ? <SceneComments threads={threads} /> : null}
    </Card>
  );
}

/** A revision, read once (the history entry). */
function useRevision(
  documentId: string,
  revisionId: string | null,
):
  | { status: "loading" }
  | { status: "ready"; revision: ManagedRevision }
  | { status: "failed"; message: string } {
  const [loaded, setLoaded] = useState<
    | { status: "loading" }
    | { status: "ready"; revision: ManagedRevision }
    | { status: "failed"; message: string }
  >({ status: "loading" });
  useEffect(() => {
    if (revisionId === null) return;
    const controller = new AbortController();
    setLoaded({ status: "loading" });
    managedClient()
      .getRevision(documentId, revisionId, controller.signal)
      .then(
        (revision) => {
          if (!controller.signal.aborted)
            setLoaded({ status: "ready", revision });
        },
        (error: unknown) => {
          if (controller.signal.aborted || isAbort(error)) return;
          setLoaded({ status: "failed", message: managedErrorMessage(error) });
        },
      );
    return () => controller.abort();
  }, [documentId, revisionId]);
  return loaded;
}

/** The Versions tab: one revision's scenes in route order, as pictures. */
export function StoryRevisionScenes({
  documentId,
  revisionId,
  when,
}: {
  documentId: string;
  revisionId: string;
  /** The version's time, for the region's name. */
  when: string;
}) {
  const loaded = useRevision(documentId, revisionId);
  const revision = loaded.status === "ready" ? loaded.revision : null;
  const scenes = useMemo(
    () => (revision ? routeScenes(revision.yaml) : []),
    [revision],
  );
  const allThreads = useStoryThreads(documentId);
  const byTile = useMemo(
    () => threadsByTile(allThreads, elementSlides(revision?.yaml ?? "")),
    [allThreads, revision],
  );
  // The version before this one, for the changed scenes side by side (older | newer).
  const previous = useRevision(documentId, revision?.parentRevisionId ?? null);
  const [all, setAll] = useState(false);
  // One hidden tile is not worth a button: up to seven scenes all show.
  const long = scenes.length > HISTORY_SCENES_SHOWN + 1;
  const shown = all || !long ? scenes : scenes.slice(0, HISTORY_SCENES_SHOWN);
  return (
    <>
      <section
        data-slot="story-revision-scenes"
        data-status={loaded.status}
        aria-label={L.scenesOf(when)}
        className="flex min-w-0 flex-col gap-2"
      >
        <Text variant="meta" tone="muted">
          {L.scenes}
        </Text>
        {loaded.status === "loading" ? (
          <div
            role="status"
            aria-label={L.loading}
            className="grid grid-cols-2 gap-2"
          >
            {[0, 1].map((i) => (
              <Skeleton key={i} className="aspect-video rounded-lg" />
            ))}
          </div>
        ) : loaded.status === "failed" ? (
          <Text variant="meta" tone="muted" role="status">
            {L.failed(loaded.message)}
          </Text>
        ) : scenes.length === 0 ? (
          <Text variant="meta" tone="muted">
            {L.none}
          </Text>
        ) : (
          <>
            <ol className="grid grid-cols-2 gap-2">
              {shown.map((scene) => (
                <li key={scene.key} className="min-w-0">
                  <SceneTile
                    documentId={documentId}
                    revisionId={revisionId}
                    scene={scene}
                    width={HISTORY_WIDTH}
                    threads={byTile.get(scene.key)}
                  />
                </li>
              ))}
            </ol>
            {long ? (
              // One toggle, as the product page's sub-product list: it stays where it is, so
              // focus stays on it, and it takes the list back.
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="self-start"
                data-slot="story-scenes-show-all"
                aria-expanded={all}
                onClick={() => setAll((open) => !open)}
              >
                {all ? L.showFewer : L.showAll(scenes.length)}
              </Button>
            ) : null}
          </>
        )}
      </section>
      {revision &&
      revision.parentRevisionId !== null &&
      previous.status === "ready" ? (
        // Outside the region above: its tiles are that version's own scenes, these the changes.
        <StoryCompareScenes
          documentId={documentId}
          before={previous.revision}
          after={revision}
          names={{ left: L.previousVersion, right: L.thisVersion }}
          current={-1}
          changedOnly
          width={HISTORY_WIDTH}
          label={L.changedScenesOf(when)}
        />
      ) : null}
    </>
  );
}

function AbsentTile() {
  return (
    <div
      data-slot="story-scene-absent"
      className="grid aspect-video place-items-center rounded-lg border border-dashed border-border px-2 text-center"
    >
      <Text variant="meta" tone="muted">
        {L.absent}
      </Text>
    </div>
  );
}

/**
 * The compare's rows: a changed pair, an unchanged pair on its own, or a run of two or more
 * unchanged pairs folded into one row.
 */
type CompareRow =
  | { kind: "pair"; pair: ScenePair }
  | { kind: "fold"; key: string; pairs: ScenePair[] };

function compareRows(pairs: readonly ScenePair[]): CompareRow[] {
  const rows: CompareRow[] = [];
  for (const pair of pairs) {
    const last = rows.at(-1);
    if (pair.change) rows.push({ kind: "pair", pair });
    else if (last?.kind === "fold") last.pairs.push(pair);
    else rows.push({ kind: "fold", key: pair.key, pairs: [pair] });
  }
  return rows.map((row) =>
    row.kind === "fold" && row.pairs.length === 1
      ? { kind: "pair", pair: row.pairs[0]! }
      : row,
  );
}

/**
 * The compare's Visual tab for a story: the scenes side by side per key. A run of two or more
 * unchanged scenes is one row ("2 unchanged scenes") that opens on click and keeps its button at
 * its top to fold again ("Hide 2 unchanged scenes"); J and K step through the changed rows only,
 * and the one they stopped on has its tiles' outline drawn thicker.
 */
export function StoryCompareScenes({
  documentId,
  before,
  after,
  names,
  current,
  onCurrent,
  changedOnly = false,
  width = COMPARE_WIDTH,
  label = L.scenes,
}: {
  documentId: string;
  before: ManagedRevision;
  after: ManagedRevision;
  /** The two columns' names ("Left", "Right"). */
  names: { left: string; right: string };
  /** The changed row J and K stopped on (an index among the changed rows). */
  current: number;
  /** The full-size view stepped to another changed row (DG-387); the review follows it. */
  onCurrent?: (index: number) => void;
  /** DG-229: only the changed scenes, no folded unchanged runs (a history entry's view). */
  changedOnly?: boolean;
  /** The tiles' picture width (the history's are narrower than the compare's). */
  width?: number;
  /** The region's name. */
  label?: string;
}) {
  const pairs = useMemo(
    () => pairScenes(routeScenes(before.yaml), routeScenes(after.yaml)),
    [before.yaml, after.yaml],
  );
  const rows = useMemo(
    () =>
      changedOnly
        ? pairs
            .filter((pair) => pair.change !== null)
            .map((pair): CompareRow => ({ kind: "pair", pair }))
        : compareRows(pairs),
    [pairs, changedOnly],
  );
  // DG-229: each scene's comments, on the newer tile (the older when the scene was removed).
  const allThreads = useStoryThreads(documentId);
  const byTile = useMemo(() => {
    const slides = elementSlides(before.yaml);
    for (const [id, slide] of elementSlides(after.yaml)) slides.set(id, slide);
    return threadsByTile(allThreads, slides);
  }, [allThreads, before.yaml, after.yaml]);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const changedPairs = useMemo(
    () => pairs.filter((pair) => pair.change !== null),
    [pairs],
  );
  // DG-387: the changed pair shown at full size, an index into `changedPairs`.
  const [full, setFull] = useState<number | null>(null);
  const section = useRef<HTMLElement>(null);
  const show = (index: number) => {
    setFull(index);
    onCurrent?.(index);
  };
  // The pair focus goes back to. The dialog holds focus until it has closed, so the return
  // happens in its close-focus step, not when Escape or the close button asks to close.
  const returnTo = useRef<string | null>(null);
  const close = () => {
    returnTo.current = full === null ? null : (changedPairs[full]?.key ?? null);
    setFull(null);
  };
  const closed = () => {
    const key = returnTo.current;
    returnTo.current = null;
    if (key === null) return;
    const row = section.current?.querySelector<HTMLElement>(
      `[data-slot="story-scene-pair"][data-scene="${CSS.escape(key)}"]`,
    );
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  if (changedOnly && changedPairs.length === 0) return null;
  let changed = -1;
  const heading = (name: string, revision: ManagedRevision) => (
    <h4 className="font-medium">
      {name}
      <span className="ms-2 font-normal text-muted-foreground">
        {formatWhen(revision.createdAt)}
      </span>
    </h4>
  );
  const pairRow = (pair: ScenePair) => {
    const index = pair.change ? ++changed : -1;
    const isCurrent = pair.change !== null && current === index;
    const title = (pair.after ?? pair.before)!.face.title;
    return (
      <li
        key={pair.key}
        data-slot="story-scene-pair"
        data-scene={pair.key}
        data-change={pair.change ?? "none"}
        {...(pair.change
          ? {
              "data-change-item": "",
              "data-current": isCurrent,
              tabIndex: 0,
              "aria-label": L.rowLabel(L.change[pair.change], title),
              "aria-haspopup": "dialog" as const,
              title: L.openFull,
              onClick: () => show(index),
              onKeyDown: (event: KeyboardEvent<HTMLLIElement>) => {
                if (
                  event.key !== "Enter" ||
                  event.target !== event.currentTarget
                )
                  return;
                event.preventDefault();
                show(index);
              },
            }
          : {})}
        className={cn(
          "focus-ring flex min-w-0 flex-col gap-1.5 rounded-md",
          pair.change && "cursor-zoom-in",
        )}
      >
        {pair.change ? (
          <Badge
            variant={COMPARE_BADGE[pair.change]}
            className="self-start"
            data-slot="story-scene-change"
          >
            {L.change[pair.change]}
          </Badge>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          {pair.before ? (
            <SceneTile
              documentId={documentId}
              revisionId={before.id}
              scene={pair.before}
              width={width}
              threads={pair.after ? undefined : byTile.get(pair.key)}
              change={pair.change === "added" ? null : pair.change}
              current={isCurrent}
            />
          ) : (
            <AbsentTile />
          )}
          {pair.after ? (
            <SceneTile
              documentId={documentId}
              revisionId={after.id}
              scene={pair.after}
              width={width}
              threads={byTile.get(pair.key)}
              change={pair.change === "removed" ? null : pair.change}
              current={isCurrent}
            />
          ) : (
            <AbsentTile />
          )}
        </div>
      </li>
    );
  };
  return (
    <section
      ref={section}
      data-slot="story-compare-scenes"
      aria-label={label}
      className={cn("flex min-w-0 flex-col gap-3", COMPARE_MARK_CLASS)}
    >
      <div className="grid grid-cols-2 gap-3">
        {heading(names.left, before)}
        {heading(names.right, after)}
      </div>
      {pairs.every((pair) => pair.change === null) ? (
        <Text tone="muted">{pairs.length === 0 ? L.none : L.unchanged}</Text>
      ) : null}
      <ol className="flex flex-col gap-3">
        {rows.flatMap((row) =>
          row.kind === "pair"
            ? [pairRow(row.pair)]
            : [
                <li
                  key={`fold:${row.key}`}
                  data-slot="story-scene-fold"
                  data-scenes={row.pairs.map((pair) => pair.key).join(" ")}
                  data-open={opened.has(row.key)}
                >
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-expanded={opened.has(row.key)}
                    onClick={() =>
                      setOpened((was) => {
                        const next = new Set(was);
                        if (!next.delete(row.key)) next.add(row.key);
                        return next;
                      })
                    }
                  >
                    {opened.has(row.key) ? (
                      <ChevronDown aria-hidden="true" />
                    ) : (
                      <ChevronRight aria-hidden="true" />
                    )}
                    {opened.has(row.key)
                      ? L.hideRun(row.pairs.length)
                      : L.unchangedRun(row.pairs.length)}
                  </Button>
                </li>,
                ...(opened.has(row.key) ? row.pairs.map(pairRow) : []),
              ],
        )}
      </ol>
      <StorySceneLightbox
        documentId={documentId}
        before={before}
        after={after}
        names={names}
        pairs={changedPairs}
        index={full}
        changeNames={L.change}
        onIndex={show}
        onClose={close}
        onClosed={closed}
      />
    </section>
  );
}
