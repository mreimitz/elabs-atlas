/**
 * DG-536: image files on their way onto the board, React free. Each file is a tile at its final
 * box from the moment it is measured until its picture is stored; then one command puts the image
 * object in that box (`EditorController.placeImage`) and the tile goes in the same frame. Nothing
 * of an unfinished upload is in the board's text, its history or a save.
 *
 * One object for one file: every run has its own signal, asked again after each wait, so an answer
 * that comes after Remove, after the board was left or after a newer run inserts nothing. A retry
 * sends the same file, which the server knows by its bytes.
 *
 * The board stays one that can be saved. A save counts every distinct picture of the
 * board together (`BOARD_IMAGES_MAX_BYTES`), so the sum is made with the pictures it would hold, at the
 * moment it would be: files dropped together count together, and the one that no longer fits
 * stays a tile that says so. A picture already on the board adds nothing, which only its stored ID
 * tells, so nothing is refused for the sum before the upload.
 *
 * Offline, an upload stops and waits; back online it starts again.
 *
 * A picture from a link is the server's to fetch (`fromLink`): no tile, the dialog that asked for
 * the link waits for it. It is counted and placed by the same rules.
 *
 * A file that is sent or waits is an unsaved change to the guards (`DocumentUploads`); one that
 * failed is not, the person has seen it.
 */
import {
  BOARD_IMAGES_MAX_BYTES,
  PICTURE_LABELS,
  PICTURE_MAX_BYTES,
  PictureUploadError,
  type PictureSize,
} from "../../managed/authoring/images";
import { altTextOf, isAssetContentType } from "../../managed/document-assets";
import type { DocumentUploads } from "../../state/document-uploads";
import type { Point, Rect } from "../../spec/whiteboard-source.mjs";
import type { BoardImages, StoredImages } from "./board-images";
import type { EditorController } from "./editor-controller";
import { EDITOR_LABELS } from "./editor-labels";
import { fileSize, freePoint, tileRow } from "./placement";

/** One file's tile as it is drawn. */
export interface UploadTile {
  readonly id: string;
  /** The file's name, for a screen reader. */
  readonly name: string;
  readonly box: Rect;
  readonly state: "uploading" | "waiting" | "failed";
  /** How much is sent, 0 to 1. */
  readonly progress: number;
  /** Why it failed, when there is more to say than that it did. */
  readonly detail: string | null;
  /** Whether "Try again" can help. */
  readonly retryable: boolean;
}

/** How long the status confirms what a paste placed. */
export const TOLD_MS = 3000;

interface Job {
  readonly file: File;
  readonly size: PictureSize | null;
  readonly images: BoardImages;
  /** The only file of its drop: it is selected when it arrives. */
  readonly alone: boolean;
  /** Counts the images that arrived of a paste whose result the status tells. */
  readonly told: { placed: number } | null;
  /** Stops the run in progress. */
  stop: AbortController;
}

/** Uploads sent at once: the board's own saves and pictures need connections too. */
const PARALLEL = 3;
/** The server's `MAX_DOCUMENT_IMAGES`. */
const MAX_IMAGES = 500;

/** Only a browser that says so is offline; one that does not know is not. */
const offline = () => navigator.onLine === false;

export class ImageUploads implements DocumentUploads {
  private tiles: readonly UploadTile[] = [];
  private listeners = new Set<() => void>();
  private jobs = new Map<string, Job>();
  private queue: { id: string; job: Job; stop: AbortController }[] = [];
  private active = 0;
  private made = 0;
  /** Files being measured and links being fetched, which have no tile. */
  private measuring = 0;
  private failed = 0;
  private moves = 0;
  /** Ends with the board: aborted by `close`. */
  private session: AbortController | null = null;
  /** What the server said about stored pictures, and which it was asked about. */
  private bytes = new Map<string, number>();
  private source: StoredImages["source"] = { media: [] };
  private asked = new Set<string>();

  constructor(
    private controller: EditorController,
    private images: () => BoardImages | undefined,
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  getTiles = (): readonly UploadTile[] => this.tiles;

  pending(): "sending" | "waiting" | null {
    if (this.tiles.some(({ state }) => state === "waiting")) return "waiting";
    return this.measuring > 0 ||
      this.tiles.some(({ state }) => state === "uploading")
      ? "sending"
      : null;
  }
  count(): number {
    return (
      this.measuring +
      this.tiles.filter(({ state }) => state !== "failed").length
    );
  }
  steps(): number {
    return this.moves;
  }
  failures(): number {
    return this.failed;
  }
  stop(): void {
    if (this.session) this.open();
  }

  /** The board is open for files. */
  open(): void {
    this.close();
    this.session = new AbortController();
    window.addEventListener("online", this.online);
    window.addEventListener("offline", this.offline);
  }

  /** The board was left, or may no longer be edited: every upload stops and nothing arrives. */
  close(): void {
    this.session?.abort();
    this.session = null;
    window.removeEventListener("online", this.online);
    window.removeEventListener("offline", this.offline);
    for (const { stop } of this.jobs.values()) stop.abort();
    this.jobs.clear();
    this.queue = [];
    this.measuring = 0;
    this.bytes.clear();
    this.asked.clear();
    this.show([]);
  }

  /** Whether the board takes image files. */
  get enabled(): boolean {
    return !!this.images();
  }

  /**
   * Puts `files` on the board in a row centred on `at` (null: the view's centre). With `free` the
   * row steps past anything that has its exact place. A file of another type is left out, and
   * the status says so; so it does when the board's text cannot be read, which takes none. With
   * `tell` the status says how many arrived.
   */
  async add(
    files: readonly File[],
    at: Point | null,
    free = at === null,
    tell = false,
  ): Promise<void> {
    const told = tell ? { placed: 0 } : null;
    const images = this.images();
    const { controller, session } = this;
    if (!images || !session) return;
    const taken = files.filter((file) => isAssetContentType(file.type));
    if (taken.length < files.length)
      controller.store.setStatus(PICTURE_LABELS.type);
    if (taken.length === 0) return;
    const centre = at ?? controller.viewCentre();
    const tooLarge = (file: File) => file.size > PICTURE_MAX_BYTES;
    const toMeasure = taken.filter((file) => !tooLarge(file)).length;
    this.measuring += toMeasure;
    this.moves += 1;
    const measured = await Promise.all(
      taken.map((file) =>
        tooLarge(file) ? null : images.measure(file).catch(() => null),
      ),
    );
    if (session.signal.aborted) return;
    this.measuring -= toMeasure;
    const { board } = controller.store;
    if (!board) {
      controller.store.setStatus(EDITOR_LABELS.imagesUnreadable);
      return;
    }
    const sizes = measured.map(fileSize);
    const boxes = tileRow(
      sizes,
      free
        ? freePoint(
            board,
            sizes,
            centre,
            this.tiles.map(({ box }) => box),
          )
        : centre,
    );
    const added = taken.map((file, i): UploadTile => {
      const id = `upload-${(this.made += 1)}`;
      this.jobs.set(id, {
        file,
        size: measured[i] ?? null,
        images,
        alone: taken.length === 1,
        told,
        stop: new AbortController(),
      });
      return {
        id,
        name: file.name || altTextOf(""),
        box: boxes[i]!,
        state: tooLarge(file) ? "failed" : "uploading",
        progress: 0,
        detail: tooLarge(file) ? PICTURE_LABELS.tooLarge : null,
        retryable: false,
      };
    });
    this.failed += added.filter(({ state }) => state === "failed").length;
    this.show([...this.tiles, ...added]);
    for (const { id, state } of added) if (state !== "failed") this.start(id);
  }

  /**
   * DG-536: puts the picture behind `url` on the board, centred on `at` and stepping past anything
   * that has its exact place, as the selected object. Answers null once it is there, and when
   * `stopped` or the board's end came first; else the sentence that says why not.
   */
  async fromLink(
    url: string,
    at: Point | null,
    stopped: AbortSignal,
  ): Promise<string | null> {
    const images = this.images();
    const { controller, session } = this;
    if (!images?.fromLink || !session) return null;
    const signal = AbortSignal.any([session.signal, stopped]);
    const centre = at ?? controller.viewCentre();
    this.measuring += 1;
    this.moves += 1;
    try {
      const picture = await images.fromLink(url, signal);
      const { mediaId: media, byteLength } = picture;
      await this.weigh(images, media, byteLength, signal);
      return await new Promise<string | null>((resolve, reject) => {
        const place = () =>
          controller.whenIdle(() => {
            if (signal.aborted) return resolve(null);
            if (this.unasked()) {
              this.weigh(images, media, byteLength, signal).then(place, reject);
              return;
            }
            const { board } = controller.store;
            if (!board) return resolve(EDITOR_LABELS.imagesUnreadable);
            const sizes = [fileSize(picture.size)];
            const taken = this.tiles.map(({ box }) => box);
            const [box] = tileRow(
              sizes,
              freePoint(board, sizes, centre, taken),
            );
            resolve(
              controller.placeImage(
                { media, alt: picture.alt, box: box! },
                { refuse: this.refuse, select: true },
              ),
            );
          });
        place();
      });
    } catch (error) {
      if (signal.aborted) return null;
      return error instanceof PictureUploadError
        ? error.message
        : EDITOR_LABELS.imageFailed;
    } finally {
      // `close` has set the count back already.
      if (!session.signal.aborted) {
        this.measuring -= 1;
        this.moves += 1;
      }
    }
  }

  /** "Try again": one new run of a failed tile; a second press finds it running. */
  retry(id: string): void {
    const tile = this.tiles.find((t) => t.id === id);
    if (tile?.state === "failed" && tile.retryable) this.start(id);
  }

  /** "Remove": the tile goes, and nothing of the file arrives any more. */
  remove(id: string): void {
    this.jobs.get(id)?.stop.abort();
    this.jobs.delete(id);
    this.show(this.tiles.filter((tile) => tile.id !== id));
  }

  // ── One run ──────────────────────────────────────────────────────────────

  private start(id: string): void {
    const job = this.jobs.get(id);
    if (!job) return;
    if (offline()) {
      this.patch(id, { state: "waiting", detail: null });
      return;
    }
    const stop = new AbortController();
    job.stop = stop;
    this.patch(id, { state: "uploading", progress: 0, detail: null });
    this.queue.push({ id, job, stop });
    this.pump();
  }

  private pump(): void {
    while (this.active < PARALLEL && this.queue.length > 0) {
      const { id, job, stop } = this.queue.shift()!;
      if (stop.signal.aborted) continue;
      this.active += 1;
      void this.run(id, job, stop.signal).finally(() => {
        this.active -= 1;
        this.pump();
      });
    }
  }

  private async run(id: string, job: Job, signal: AbortSignal): Promise<void> {
    try {
      const media = await job.images.upload(job.file, {
        size: job.size,
        signal,
        onProgress: (sent, total) => {
          if (!signal.aborted && total > 0)
            this.patch(id, { progress: Math.min(1, sent / total) });
        },
      });
      if (signal.aborted) return;
      await this.weigh(job.images, media, job.file.size, signal);
      this.arrive(id, job, media, signal);
    } catch (error) {
      this.fail(id, error, signal);
    }
  }

  /** Reads the stored sizes of `media` and of every picture the board shows now. */
  private async weigh(
    images: BoardImages,
    media: string,
    size: number,
    signal: AbortSignal,
  ): Promise<void> {
    const ask = [...new Set([...this.onBoard(), media])];
    const { bytes, source } = await images.stored(ask, signal);
    if (signal.aborted) return;
    for (const [id, size] of bytes) this.bytes.set(id, size);
    if (!this.bytes.has(media)) this.bytes.set(media, size);
    for (const id of ask) this.asked.add(id);
    this.source = source;
  }

  private onBoard(): string[] {
    const { board } = this.controller.store;
    return (board?.objects ?? []).flatMap((object) =>
      object.type === "image" ? [object.media] : [],
    );
  }

  /** The board took in another text meanwhile, with pictures nobody has asked about. */
  private unasked(): boolean {
    return this.onBoard().some((shown) => !this.asked.has(shown));
  }

  /** The picture is stored: it takes its tile's place, once no gesture is in progress. */
  private arrive(
    id: string,
    job: Job,
    media: string,
    signal: AbortSignal,
  ): void {
    this.controller.whenIdle(() => {
      const tile = this.tiles.find((t) => t.id === id);
      if (signal.aborted || !tile) return;
      if (this.unasked()) {
        this.weigh(job.images, media, job.file.size, signal).then(
          () => this.arrive(id, job, media, signal),
          (error: unknown) => this.fail(id, error, signal),
        );
        return;
      }
      const refused = this.controller.placeImage(
        { media, alt: altTextOf(job.file.name), box: tile.box },
        { refuse: this.refuse, select: job.alone },
      );
      if (refused === null) {
        this.remove(id);
        if (job.told)
          this.controller.store.setStatus(
            EDITOR_LABELS.imagesPlaced((job.told.placed += 1)),
            TOLD_MS,
          );
      }
      // Another image can be taken off the board, and then this one fits.
      else
        this.patch(id, { state: "failed", detail: refused, retryable: true });
    });
  }

  /** Why a save of the board with these pictures would be refused, or null. */
  private refuse = (media: ReadonlySet<string>): string | null => {
    if (media.size > MAX_IMAGES) return EDITOR_LABELS.imagesTooMany;
    let total = 0;
    for (const id of new Set([...media, ...this.source.media]))
      total += this.bytes.get(id) ?? 0;
    return total > BOARD_IMAGES_MAX_BYTES ? EDITOR_LABELS.imagesTooLarge : null;
  };

  private fail(id: string, error: unknown, signal: AbortSignal): void {
    if (signal.aborted) return;
    const known = error instanceof PictureUploadError ? error : null;
    // The connection went: the browser may say so only after the request failed.
    if (offline() && (!known || known.reason === "network")) {
      this.patch(id, { state: "waiting" });
      return;
    }
    const retryable = known?.retryable ?? true;
    this.patch(id, {
      state: "failed",
      retryable,
      // A failure that may pass needs no reason, except signing in again.
      detail:
        known && (!retryable || known.reason === "not-allowed")
          ? known.message
          : null,
    });
  }

  private online = () => {
    for (const { id, state } of this.tiles)
      if (state === "waiting") this.start(id);
  };

  private offline = () => {
    for (const { id, state } of this.tiles) {
      if (state !== "uploading") continue;
      this.jobs.get(id)?.stop.abort();
      this.patch(id, { state: "waiting" });
    }
  };

  private patch(id: string, change: Partial<UploadTile>): void {
    if (!this.tiles.some((tile) => tile.id === id)) return;
    if (change.state === "failed") this.failed += 1;
    this.show(
      this.tiles.map((tile) =>
        tile.id === id ? { ...tile, ...change } : tile,
      ),
    );
  }

  private show(tiles: readonly UploadTile[]): void {
    if (tiles.length === 0 && this.tiles.length === 0) return;
    this.tiles = tiles;
    this.moves += 1;
    for (const listener of [...this.listeners]) listener();
  }
}
