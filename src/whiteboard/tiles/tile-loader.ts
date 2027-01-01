/**
 * DG-537: the previews of one board, React free. The reads, the drawing and the object URLs are
 * injected (`TileLoaderDeps`), so a test drives it with fakes; `tile-provider.tsx` gives it the
 * hosted ones.
 *
 * - **One read per source.** Every tile of an asset shares one entry: its document is read once and
 *   its content once per revision, however often it is placed. Only a story has a content per
 *   placed scene, and a chart one drawing per shape of tile (`tileShape`), all from one read. At
 *   most `TILE_REQUESTS` requests run at once.
 * - **Latest and approved never mix.** An approved placement has a content of its own, held under
 *   its own key and renewed only when another version is approved. While there is none, or it may
 *   not be read, the tile is its name; the latest content never stands in for it.
 * - **The document's own state and its published version never mix.** When what this person may
 *   read changes from one to the other, nothing of the old one stays, also while the new one loads
 *   or when it fails.
 * - **A refresh tries again.** A content that failed, or an approved version that was refused, is
 *   asked for once more after each refresh; the tile stays as it is until the content is whole.
 * - **A failed read rests.** After a read that failed without a refusal (offline, 429, 500) a tile
 *   coming near waits `TILE_REST_MS` before it asks again. "Try again" and a refresh ask at once.
 * - **Only near tiles load.** A tile says when it is within a viewport of what is shown (`near`).
 *   A load no near tile waits for any more leaves the queue. A tile too small on screen to show
 *   its preview (`"small"`) needs its source's name only; a picture loads at any size.
 * - **The source's own read decides.** Nothing about a source is known before its read answers. A
 *   refused read, the first or a later one, drops everything held of the source at once (title,
 *   text, pictures; their URLs are revoked) and shows `restricted`. Only then are the board's
 *   placement states asked, and only to tell `missing` from `restricted`.
 * - **A draft goes with its author read.** Once that is refused, the draft's title, text and
 *   pictures go before the published version answers (`draftRefused`): the tile loads, then shows
 *   the published version, or `error` when its read fails. A published version held stays then.
 * - **A content read that is refused** reads the source again: access went away, or a new version
 *   replaced the one asked for. If the source still answers with that version, the preview failed.
 * - **Updates swap.** A new version loads beside the one shown and replaces it when it is whole.
 *   When it fails, the one shown stays and the next refresh tries again.
 * - **Live contents are read again** (DG-593: a chart with the rows of a table) after every read
 *   of the source. A picture whose rows cannot be read again stays and says it may be old.
 * - Nothing is kept outside this object: `reset` aborts every load and revokes every URL.
 */
import type { DocumentKind } from "../../managed/guards";
import { createLimiter } from "../../managed/use-managed-compiled";
import {
  tileKey,
  type TileBody,
  type TilePicture,
  type TileSource,
  type TileView,
} from "./tile-model";

/** DG-593: the words of `CHART_ROWS_LABELS.old`, kept here: the chart code loads with a chart. */
const CHART_ROWS_OLD = "These rows may be old: they could not be read again.";

/** Requests in flight at once, all tiles of the board together. */
export const TILE_REQUESTS = 6;
/** How old an answer may be before a tile coming near asks again. */
export const TILE_FRESH_MS = 60_000;
/** How long a tile coming near waits after a read that failed without a refusal. */
export const TILE_REST_MS = 15_000;

export type TileTheme = "light" | "dark";

/** A tile far from what is shown, near it, or near it but too small for its preview. */
export type TilePlace = "far" | "near" | "small";

/** A source as its own read answered it. */
export interface SourceRead {
  readonly asset: string;
  readonly title: string;
  readonly kind: DocumentKind;
  readonly revisionId: string;
  /** Set when the person may read the published version only. */
  readonly publicationId: string | null;
  /** The publication that is its approved version; null or absent when it has none. */
  readonly approvedId?: string | null;
}

/** What a content gives back once it is whole. */
export interface TileContent {
  readonly body: TileBody;
  /** The placed scene's own title. */
  readonly scene?: string | null;
  /** The title of the publication the content was read from; absent for the document's own state. */
  readonly title?: string;
  /** True while a part of it is missing for good (a document's picture): the tile says partial. */
  readonly partial?: boolean;
  /** Draws the same content in another theme, without a request. */
  readonly redraw?: (tools: ContentTools) => Promise<TileBody>;
  /** DG-593: it holds something that changes without a new version: read it again. */
  readonly live?: boolean;
  /** Words for a read that may work next time: a picture already shown stays instead. */
  readonly retryable?: boolean;
  /** A line shown on the content. */
  readonly note?: string;
}

/** The placed part does not exist in its source any more. */
export const GONE = "gone";

export interface ContentTools {
  readonly signal: AbortSignal;
  readonly theme: TileTheme;
  /** The shape of the tile a chart is laid out for (`tileShape`). */
  readonly shape: number;
  /** The approved version is asked for, never the latest one. */
  readonly approved: boolean;
  /** Runs one request in the board's limit. */
  request<T>(task: () => Promise<T>): Promise<T>;
  /** A picture's bytes from its own route, in the board's limit. */
  fetchPicture(address: string): Promise<TilePicture>;
  /** A drawn picture, held until its content goes. */
  hold(blob: Blob): Promise<TilePicture>;
  /** Shows what is there already, while the rest still loads. */
  show(body: TileBody, scene?: string | null, title?: string): void;
}

/** One object's state in the board's placement states answer. */
export interface PlacementState {
  readonly id: string;
  readonly access: "ok" | "restricted" | "missing";
}

export interface TileLoaderDeps<S extends SourceRead = SourceRead> {
  /**
   * The source's own read; it rejects when the source may not be read. It calls `draftRefused` as
   * soon as the author read is refused, before it asks for the published version.
   */
  read(
    asset: string,
    signal: AbortSignal,
    draftRefused: () => void,
  ): Promise<S>;
  /** True for an answer that says "not for you, or not there". */
  refused(error: unknown): boolean;
  /** The preview of a source, or of one scene of a story (`part`; null for every other kind). */
  content(
    source: S,
    part: string | null,
    tools: ContentTools,
  ): Promise<TileContent | typeof GONE>;
  /** The content route of a picture the board owns. */
  boardImage(media: string): string;
  /** The bytes of a same-origin picture; rejects for any answer that is none. */
  fetchBlob(address: string, signal: AbortSignal): Promise<Blob>;
  /** The board's placement states. */
  states(signal: AbortSignal): Promise<readonly PlacementState[]>;
  createUrl(blob: Blob): string;
  revokeUrl(url: string): void;
  /** Decodes the picture behind `url` and gives its size; rejects when it is no picture. */
  measure(url: string): Promise<{ width: number; height: number }>;
  /** Runs `task` once a picture just replaced is off the screen. */
  later(task: () => void): void;
  now(): number;
}

interface Held {
  /** The revision (and publication) it shows; "" for a picture the board owns. */
  readonly version: string;
  /** It holds an approved placement's own content. */
  readonly approved: boolean;
  readonly controller: AbortController;
  readonly urls: Set<string>;
  status: "loading" | "partial" | "ready" | "error" | "gone";
  /** The approved version was refused: the tile is its name for now. */
  refused: boolean;
  body: TileBody | null;
  scene: string | null;
  /** The title of the publication its content was read from, once it is known. */
  title: string | null;
  readonly shape: number;
  theme: TileTheme;
  redraw: TileContent["redraw"];
  redrawing: boolean;
  live: boolean;
  note: string | null;
  /** Its rows could not be read again. */
  old: boolean;
}

interface Part {
  shown: Held | null;
  /** A newer version, loading beside the one shown. */
  next: Held | null;
  /** The version whose content read was refused, so the source was read again for it. */
  rechecked: string | null;
  /** The newer version that failed to load; the next read of the source tries it again. */
  failed: string | null;
  /** The source was read since the version shown failed or was refused: it may be tried once more. */
  again: boolean;
}

/** What one near tile shows. */
interface Near {
  readonly source: TileSource;
  readonly small: boolean;
  readonly shape: number;
}

interface Entry<S> {
  readonly key: string;
  readonly asset: string | null;
  access: "unknown" | "ok" | "restricted" | "missing" | "error";
  source: S | null;
  readAt: number;
  /** When its read last failed without a refusal; null after an answer. */
  failedAt: number | null;
  /** `state.asked`: the request left the queue, so its answer may be older than a change heard now. */
  reading: {
    promise: Promise<void>;
    controller: AbortController;
    state: { asked: boolean; recheck: boolean };
  } | null;
  /** Object IDs of this source on the board, as the placement states name them. */
  readonly objects: Set<string>;
  /** A refresh came while the source was being read: that answer may be too old. */
  again: boolean;
  /** The tiles near the viewport, by object, with what each shows. */
  readonly near: Map<string, Near>;
  /** The outline asked for its name. */
  named: boolean;
  readonly parts: Map<string, Part>;
  /** Chart drawings a resized tile no longer shows; they go when its new one is there. */
  readonly outgrown: Set<string>;
  /** URLs already replaced, readable for a moment for the frame that still shows them. */
  readonly replaced: Set<string>;
}

export interface TileLoader {
  /** What a tile of `shape` shows. While a chart has no drawing in that shape, another one. */
  view(source: TileSource, shape?: number): TileView;
  /**
   * The kind of a tile's source while this person may read it, else null. Not `view().kind`: a
   * story whose placed scene is gone shows as missing and is still a readable story.
   */
  kindOf(source: TileSource): DocumentKind | null;
  /** Whether a tile's source is known to have an approved version; reading it may be refused. */
  hasApproved(source: TileSource): boolean;
  subscribe(source: TileSource, listener: () => void): () => void;
  /** Hears every change of any tile (the outline's names). */
  subscribeAll(listener: () => void): () => void;
  /** Counts up with every change. */
  version(): number;
  /** Where the tile of object `id` is now. */
  near(id: string, source: TileSource, place: TilePlace, shape?: number): void;
  /** Reads a source for its name only. */
  identify(id: string, source: TileSource): void;
  retry(source: TileSource, shape?: number): void;
  /** Reads sources again: the ones named, else every one held; `nearOnly` the ones near. */
  refresh(options?: { assets?: readonly string[]; nearOnly?: boolean }): void;
  setTheme(theme: TileTheme): void;
  reset(): void;
}

const LOADING: TileView = Object.freeze({
  status: "loading",
  kind: null,
  title: null,
  scene: null,
});
const RESTRICTED: TileView = Object.freeze({ status: "restricted" });
const MISSING: TileView = Object.freeze({ status: "missing" });

export function createTileLoader<S extends SourceRead>(
  deps: TileLoaderDeps<S>,
  initialTheme: TileTheme = "light",
): TileLoader {
  const limiter = createLimiter(TILE_REQUESTS);
  const entries = new Map<string, Entry<S>>();
  const views = new Map<string, TileView>();
  const listeners = new Map<string, Set<() => void>>();
  const all = new Set<() => void>();
  let theme = initialTheme;
  let version = 0;
  let asking: { again: boolean; controller: AbortController } | null = null;

  const entryKey = (source: TileSource) =>
    source.type === "image" ? `image ${source.media}` : `asset ${source.asset}`;
  /**
   * Whether a tile has the approved version's own content. Who reads only the published version
   * has one content for both; only a document's pictures follow the placement's choice.
   */
  const ownApproved = (entry: Entry<S>, source: TileSource) =>
    source.type === "placement" &&
    source.resolution === "approved" &&
    (!entry.source?.publicationId || entry.source.kind === "doc");
  /** Which content of its source a tile shows, once the source's kind is known. */
  const contentKey = (entry: Entry<S>, source: TileSource, shape: number) => {
    if (source.type === "image") return "";
    const kind = entry.source?.kind;
    const key =
      kind === "story"
        ? (source.part ?? "")
        : kind === "chart"
          ? `shape ${shape}`
          : "";
    return `${ownApproved(entry, source) ? "approved" : "live"} ${key}`;
  };
  /** A placement of an approved version that does not exist needs the source's name only. */
  const needsContent = (entry: Entry<S>, source: TileSource) =>
    source.type === "image" ||
    source.resolution === "live" ||
    Boolean(entry.source?.approvedId);
  /** The near tiles of `entry` whose content is shown. */
  const shownBy = (entry: Entry<S>) =>
    [...entry.near.values()].filter(
      ({ source, small }) =>
        needsContent(entry, source) &&
        (!small || source.type === "image" || entry.source?.kind === "image"),
    );
  /** Whether the version `held` stands for could not be read. */
  const unread = (held: Held | null) =>
    held !== null && (held.status === "error" || held.refused);
  /** Whether a read of the source is a reason to load `held`'s version once more. */
  const stale = (held: Held | null) => unread(held) || Boolean(held?.live);
  const versionOf = (source: S) =>
    `${source.revisionId} ${source.publicationId ?? ""}`;

  function entryOf(source: TileSource): Entry<S> {
    const key = entryKey(source);
    let entry = entries.get(key);
    if (!entry) {
      entry = {
        key,
        asset: source.type === "image" ? null : source.asset,
        access: source.type === "image" ? "ok" : "unknown",
        source: null,
        readAt: 0,
        failedAt: null,
        reading: null,
        again: false,
        objects: new Set(),
        near: new Map(),
        named: false,
        parts: new Map(),
        outgrown: new Set(),
        replaced: new Set(),
      };
      entries.set(key, entry);
    }
    return entry;
  }

  // ── What is shown ─────────────────────────────────────────────────────────────────────

  function viewOf(source: TileSource, shape: number): TileView {
    const entry = entries.get(entryKey(source));
    if (!entry) return LOADING;
    if (entry.access === "restricted") return RESTRICTED;
    if (entry.access === "missing") return MISSING;
    const named = {
      kind: entry.source?.kind ?? null,
      title: entry.source?.title ?? null,
      scene: null,
    };
    if (entry.access === "error") return { status: "error", ...named };
    if (entry.access === "unknown") return LOADING;
    if (!needsContent(entry, source))
      return { status: "ready", body: { kind: "card" }, ...named };
    let held = entry.parts.get(contentKey(entry, source, shape))?.shown;
    if (
      entry.source?.kind === "chart" &&
      (!held || held.status === "loading")
    ) {
      const approved = ownApproved(entry, source);
      held =
        [...entry.parts.values()].find(
          ({ shown }) => shown?.body && shown.approved === approved,
        )?.shown ?? held;
    }
    if (!held) return { status: "loading", ...named };
    if (held.status === "gone") return MISSING;
    const full = {
      ...named,
      title: held.title ?? named.title,
      scene: held.scene,
    };
    if (held.status === "error") return { status: "error", ...full };
    if (!held.body) return { status: "loading", ...full };
    return {
      status: held.status === "ready" ? "ready" : "partial",
      body: held.body,
      ...full,
      ...(held.old
        ? { note: CHART_ROWS_OLD }
        : held.note
          ? { note: held.note }
          : {}),
    };
  }

  function changed(entry: Entry<S>) {
    version += 1;
    for (const key of [...views.keys()])
      if (keyEntries.get(key) === entry.key) views.delete(key);
    for (const [key, set] of listeners)
      if (keyEntries.get(key) === entry.key)
        for (const listener of [...set]) listener();
    for (const listener of [...all]) listener();
  }
  /** Which entry a view's key belongs to. */
  const keyEntries = new Map<string, string>();

  // ── Held content ──────────────────────────────────────────────────────────────────────

  /** Revokes URLs no longer shown after a moment, or with everything else on a refusal. */
  function revokeLater(entry: Entry<S>, urls: readonly string[]) {
    if (urls.length === 0) return;
    for (const url of urls) entry.replaced.add(url);
    deps.later(() => {
      for (const url of urls)
        if (entry.replaced.delete(url)) deps.revokeUrl(url);
    });
  }

  function drop(entry: Entry<S>, held: Held | null, soon = false) {
    if (!held) return;
    held.controller.abort();
    const urls = [...held.urls];
    held.urls.clear();
    held.body = null;
    held.redraw = undefined;
    if (soon) urls.forEach((url) => deps.revokeUrl(url));
    else revokeLater(entry, urls);
  }

  /** Nothing stays of the approved placements' contents, or of the others'. */
  function dropVersion(entry: Entry<S>, approved: boolean) {
    for (const [key, { shown, next }] of entry.parts) {
      if (Boolean((shown ?? next)?.approved) !== approved) continue;
      drop(entry, next);
      drop(entry, shown);
      entry.parts.delete(key);
      entry.outgrown.delete(key);
    }
  }

  function dropParts(entry: Entry<S>) {
    for (const part of entry.parts.values()) {
      drop(entry, part.next, true);
      drop(entry, part.shown, true);
    }
    entry.parts.clear();
    entry.outgrown.clear();
    for (const url of entry.replaced) deps.revokeUrl(url);
    entry.replaced.clear();
  }

  function toolsFor(
    held: Held,
    inTheme: TileTheme,
    show: ContentTools["show"],
  ): ContentTools {
    const { signal } = held.controller;
    const hold = async (blob: Blob): Promise<TilePicture> => {
      signal.throwIfAborted();
      const url = deps.createUrl(blob);
      held.urls.add(url);
      const size = await deps.measure(url);
      signal.throwIfAborted();
      return { url, ...size };
    };
    const request = <T>(task: () => Promise<T>) => limiter.run(task, signal);
    return {
      signal,
      theme: inTheme,
      shape: held.shape,
      approved: held.approved,
      request,
      hold,
      fetchPicture: async (address) =>
        hold(await request(() => deps.fetchBlob(address, signal))),
      show,
    };
  }

  /** Drops the drawings of tiles that were resized, unless another near tile shows them. */
  function dropOutgrown(entry: Entry<S>) {
    for (const { source, shape } of entry.near.values())
      entry.outgrown.delete(contentKey(entry, source, shape));
    if (entry.outgrown.size === 0) return;
    for (const key of entry.outgrown) {
      const part = entry.parts.get(key);
      drop(entry, part?.next ?? null);
      drop(entry, part?.shown ?? null);
      entry.parts.delete(key);
    }
    entry.outgrown.clear();
    changed(entry);
  }

  function loadPart(entry: Entry<S>, source: TileSource, shape: number) {
    const key = contentKey(entry, source, shape);
    const approved = ownApproved(entry, source);
    const wanted = !entry.source
      ? ""
      : approved
        ? `approved ${entry.source.approvedId}`
        : versionOf(entry.source);
    if (source.type === "placement" && !entry.source) return;
    let part = entry.parts.get(key);
    if (!part) {
      part = {
        shown: null,
        next: null,
        rechecked: null,
        failed: null,
        again: false,
      };
      entry.parts.set(key, part);
    }
    const slot = part;
    if (slot.next?.version === wanted) return;
    drop(entry, slot.next);
    slot.next = null;
    const again =
      slot.again && slot.shown?.version === wanted && stale(slot.shown);
    slot.again = false;
    if (!again && (slot.shown?.version === wanted || slot.failed === wanted))
      return;
    const held: Held = {
      version: wanted,
      approved,
      controller: new AbortController(),
      urls: new Set(),
      status: "loading",
      refused: false,
      body: null,
      scene: null,
      title: null,
      shape,
      theme,
      redraw: undefined,
      redrawing: false,
      live: false,
      note: null,
      old: false,
    };
    // Beside a preview already shown, or a failure tried again, the new one waits until it is whole.
    const first = !slot.shown?.body && !again;
    if (first) {
      drop(entry, slot.shown);
      slot.shown = held;
      slot.next = null;
    } else slot.next = held;
    const { signal } = held.controller;
    const tools = toolsFor(held, held.theme, (body, scene, title) => {
      if (signal.aborted || slot.shown !== held) return;
      held.body = body;
      held.status = "partial";
      held.scene = scene ?? null;
      held.title = title ?? null;
      changed(entry);
    });
    const load: Promise<TileContent | typeof GONE> =
      source.type === "image"
        ? Promise.resolve()
            .then(() => tools.fetchPicture(deps.boardImage(source.media)))
            .then((picture) => ({ body: { kind: "picture", picture } }))
        : deps.content(
            entry.source as S,
            entry.source?.kind === "story" ? source.part : null,
            tools,
          );
    /** The version asked for cannot be read: an approved placement is its name then. */
    const noVersion: TileContent = { body: { kind: "card" } };
    const arrived = (answer: TileContent | typeof GONE) => {
      if (signal.aborted) return;
      // A scene made after the approval is not gone: it has no approved version.
      const content = answer === GONE && approved ? noVersion : answer;
      if (
        content !== GONE &&
        content.retryable &&
        slot.next === held &&
        slot.shown?.body?.kind === "picture"
      ) {
        slot.next = null;
        slot.shown.old = true;
        drop(entry, held);
        changed(entry);
        return;
      }
      if (content === GONE) held.status = "gone";
      else {
        held.body = content.body;
        held.scene = content.scene ?? null;
        held.title = content.title ?? null;
        held.status = content.partial ? "partial" : "ready";
        held.redraw = content.redraw;
        held.live = Boolean(content.live);
        held.note = content.note ?? null;
      }
      if (slot.next === held) {
        const old = slot.shown;
        slot.shown = held;
        slot.next = null;
        changed(entry);
        drop(entry, old);
      } else changed(entry);
      dropOutgrown(entry);
      redraw(entry, held);
    };
    load.then(arrived, (error: unknown) => {
      if (signal.aborted) return;
      const fail = () => {
        if (signal.aborted) return;
        // Refused again, the name already shown stays.
        if (approved && deps.refused(error) && !slot.shown?.refused) {
          held.refused = true;
          return arrived(noVersion);
        }
        if (slot.next === held) {
          // The version shown stays; the next refresh tries the new one again.
          slot.next = null;
          slot.failed = wanted;
          drop(entry, held);
          return;
        }
        held.status = "error";
        held.body = null;
        changed(entry);
      };
      if (
        source.type === "placement" &&
        deps.refused(error) &&
        slot.rechecked !== wanted
      ) {
        slot.rechecked = wanted;
        void read(entry, true).then(fail);
      } else fail();
    });
  }

  /** Draws a held picture again when the page's theme is not the one it was drawn in. */
  function redraw(entry: Entry<S>, held: Held) {
    if (!held.redraw || held.redrawing || held.theme === theme) return;
    const target = theme;
    held.redrawing = true;
    const before = [...held.urls];
    const tools = toolsFor(held, target, () => undefined);
    held.redraw(tools).then(
      (body) => {
        held.redrawing = false;
        if (held.controller.signal.aborted) return;
        held.body = body;
        held.theme = target;
        changed(entry);
        for (const url of before) held.urls.delete(url);
        revokeLater(entry, before);
        redraw(entry, held);
      },
      () => {
        // The picture shown stays.
        held.redrawing = false;
        held.theme = target;
      },
    );
  }

  /** Loads what the near tiles of `entry` show and is not there in its present version. */
  function ensure(entry: Entry<S>) {
    if (entry.access !== "ok") return;
    for (const { source, shape } of shownBy(entry))
      loadPart(entry, source, shape);
  }

  // ── The source's own read ─────────────────────────────────────────────────────────────

  /** `recheck`: it only tells whether a refused content means lost access, and tries none again. */
  function read(entry: Entry<S>, recheck = false): Promise<void> {
    const asset = entry.asset;
    if (asset === null) return Promise.resolve();
    if (entry.reading) return entry.reading.promise;
    entry.again = false;
    const controller = new AbortController();
    const { signal } = controller;
    // The limiter may start the request at once, before `entry.reading` is set.
    const state = { asked: false, recheck };
    /** Nothing of a draft stays, whatever becomes of the published version's read. */
    const draftRefused = () => {
      if (signal.aborted || entry.source?.publicationId !== null) return;
      dropParts(entry);
      entry.source = null;
      entry.access = "unknown";
      // If the tile leaves before the answer, its return asks at once; after a failed answer it
      // asks after the rest, not once the draft's read would have grown old.
      entry.failedAt = null;
      entry.readAt = 0;
      changed(entry);
    };
    const promise = limiter
      .run(() => {
        state.asked = true;
        return deps.read(asset, signal, draftRefused);
      }, signal)
      .then(
        (source) => {
          if (signal.aborted) return;
          entry.reading = null;
          const before = entry.source;
          const same =
            before !== null &&
            entry.access === "ok" &&
            before.title === source.title &&
            before.kind === source.kind &&
            (before.approvedId ?? null) === (source.approvedId ?? null) &&
            versionOf(before) === versionOf(source);
          // Only the published version may be read now: nothing of the draft stays.
          if (before?.publicationId === null && source.publicationId !== null)
            dropParts(entry);
          // The document's own state may be read now: the published version never stands in for it.
          if (before && before.publicationId !== null && !source.publicationId)
            dropVersion(entry, false);
          if (!source.approvedId) dropVersion(entry, true);
          // An unchanged source stays the same object: what was read with it is still known by it.
          entry.source = same ? before : source;
          entry.access = "ok";
          entry.readAt = deps.now();
          entry.failedAt = null;
          if (!state.recheck)
            for (const part of entry.parts.values()) {
              part.failed = null;
              part.again = stale(part.shown);
            }
          if (!same) changed(entry);
          ensure(entry);
          if (entry.again) void read(entry);
        },
        (error: unknown) => {
          if (signal.aborted) return;
          entry.reading = null;
          if (deps.refused(error)) {
            dropParts(entry);
            entry.source = null;
            entry.readAt = deps.now();
            entry.failedAt = null;
            if (entry.access !== "restricted" && entry.access !== "missing") {
              entry.access = "restricted";
              changed(entry);
            }
            askStates();
          } else {
            entry.failedAt = deps.now();
            if (entry.source === null && entry.access === "unknown") {
              entry.access = "error";
              changed(entry);
            }
          }
          if (entry.again) void read(entry);
        },
      );
    entry.reading = { promise, controller, state };
    return promise;
  }

  /** Tells `missing` from `restricted` for every refused source, with one request at a time. */
  function askStates() {
    if (asking) {
      asking.again = true;
      return;
    }
    const controller = new AbortController();
    const run = { again: false, controller };
    asking = run;
    limiter
      .run(() => deps.states(controller.signal), controller.signal)
      .catch(() => null)
      .then((states) => {
        if (controller.signal.aborted) return;
        asking = null;
        const byId = new Map(states?.map((state) => [state.id, state.access]));
        for (const entry of entries.values()) {
          if (entry.access !== "restricted" && entry.access !== "missing")
            continue;
          const said = [...entry.objects]
            .map((id) => byId.get(id))
            .filter((access) => access !== undefined);
          if (said.length === 0) continue;
          const next = said.every((access) => access === "missing")
            ? "missing"
            : "restricted";
          if (next === entry.access) continue;
          entry.access = next;
          changed(entry);
        }
        if (run.again) askStates();
      });
  }

  /** A load no near tile waits for leaves the queue; what is already there stays. */
  function leave(entry: Entry<S>) {
    if (
      entry.near.size === 0 &&
      !entry.named &&
      entry.reading &&
      entry.source === null
    ) {
      entry.reading.controller.abort();
      entry.reading = null;
    }
    const wanted = new Set(
      shownBy(entry).map(({ source, shape }) =>
        contentKey(entry, source, shape),
      ),
    );
    for (const [key, part] of entry.parts) {
      if (wanted.has(key)) continue;
      if (part.next) {
        drop(entry, part.next);
        part.next = null;
      }
      if (part.shown?.status === "loading") {
        drop(entry, part.shown);
        entry.parts.delete(key);
      }
    }
  }

  /** Whether a tile coming near asks the source (again). */
  const due = (entry: Entry<S>) =>
    entry.asset !== null &&
    (entry.access === "unknown" ||
      deps.now() - entry.readAt >= TILE_FRESH_MS) &&
    (entry.failedAt === null || deps.now() - entry.failedAt >= TILE_REST_MS);

  return {
    view(source, shape = 0) {
      const key = `${tileKey(source)} ${shape}`;
      let view = views.get(key);
      if (!view) {
        view = viewOf(source, shape);
        views.set(key, view);
        keyEntries.set(key, entryKey(source));
      }
      return view;
    },
    // A refused read drops the source, so nothing is said of one that may not be read.
    kindOf: (source) => entries.get(entryKey(source))?.source?.kind ?? null,
    hasApproved: (source) =>
      Boolean(entries.get(entryKey(source))?.source?.approvedId),
    subscribe(source, listener) {
      const key = tileKey(source);
      keyEntries.set(key, entryKey(source));
      const set = listeners.get(key) ?? new Set();
      listeners.set(key, set);
      set.add(listener);
      return () => {
        set.delete(listener);
        if (set.size === 0 && listeners.get(key) === set) listeners.delete(key);
      };
    },
    subscribeAll(listener) {
      all.add(listener);
      return () => all.delete(listener);
    },
    version: () => version,
    near(id, source, place, shape = 0) {
      const entry = entryOf(source);
      if (place === "far") {
        if (entry.near.delete(id)) leave(entry);
        return;
      }
      entry.objects.add(id);
      const before = entry.near.get(id);
      entry.near.set(id, { source, small: place === "small", shape });
      const reshaped =
        before !== undefined &&
        before.shape !== shape &&
        entry.source?.kind === "chart";
      if (reshaped)
        entry.outgrown.add(contentKey(entry, before.source, before.shape));
      if (place === "small" || reshaped) leave(entry);
      if (due(entry)) void read(entry);
      ensure(entry);
      // The new shape may be there already, drawn for another tile.
      if (
        reshaped &&
        entry.parts.get(contentKey(entry, source, shape))?.shown?.body
      )
        dropOutgrown(entry);
    },
    identify(id, source) {
      if (source.type === "image") return;
      const entry = entryOf(source);
      entry.objects.add(id);
      entry.named = true;
      if (entry.access === "unknown") void read(entry);
    },
    retry(source, shape = 0) {
      const entry = entryOf(source);
      if (entry.access === "error") {
        entry.access = "unknown";
        // If the tile leaves before the answer, its return asks at once.
        entry.failedAt = null;
        changed(entry);
        void read(entry);
        return;
      }
      const key = contentKey(entry, source, shape);
      const part = entry.parts.get(key);
      if (part?.shown?.status !== "error") return;
      drop(entry, part.next);
      drop(entry, part.shown);
      entry.parts.delete(key);
      changed(entry);
      loadPart(entry, source, shape);
      changed(entry);
    },
    refresh({ assets, nearOnly = false } = {}) {
      const wanted = assets ? new Set(assets) : null;
      for (const entry of entries.values()) {
        if (entry.asset === null) continue;
        if (wanted && !wanted.has(entry.asset)) continue;
        if (nearOnly && entry.near.size === 0) continue;
        // A read still waiting for its turn answers after the change; one already asked may not.
        const queued = entry.reading?.state;
        if (queued?.asked) entry.again = true;
        else if (queued) queued.recheck = false;
        else if (entry.access !== "unknown") void read(entry);
      }
    },
    setTheme(next) {
      if (next === theme) return;
      theme = next;
      for (const entry of entries.values())
        for (const part of entry.parts.values())
          for (const held of [part.shown, part.next])
            if (held) redraw(entry, held);
    },
    reset() {
      asking?.controller.abort();
      asking = null;
      for (const entry of entries.values()) {
        entry.reading?.controller.abort();
        entry.reading = null;
        dropParts(entry);
        entry.source = null;
        entry.access = entry.asset === null ? "ok" : "unknown";
        changed(entry);
      }
      entries.clear();
      views.clear();
    },
  };
}
