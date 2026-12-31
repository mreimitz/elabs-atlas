/**
 * DG-289: what the story page reads for its scenes, through the authorized document routes only
 * (DG-288 scope 5): the manifest names each scene's document and fixed revision (S14), and
 * these reads fetch exactly that revision (or the publication it was read through).
 *
 * - Entry states: the manifest carries no `ref`, `src`, `alt` and the like (they are the
 *   envelope's, docs/story-envelope.md §4), so the page reads each story document that owns a
 *   non-slide scene once and compiles its envelope (`compileStory`) before the runtime starts.
 *   An adapter's factory takes its entry synchronously, hence the read up front.
 * - Canvas scenes (diagram, illustration): the asset's revision text and its managed path.
 * - Slide scenes: the story's text compiled against its template's contract
 *   (`GET /api/v1/story-contract`), the template manifest read through the contract's
 *   publication, and the deck slide the scene names. Embeds are drawn by the caller's
 *   `drawEmbeds` (the hosted figure pipeline); without it
 *   an embed keeps the renderer's neutral placeholder.
 *
 * Every read is cached per document revision for the page's life; nothing here writes.
 */
import type { ContentThemeInput } from "../../themes/content-root.mjs";
import type { TemplateManifest } from "../../../server/managed/story-template.mjs";
import type { PresentationTreeNode } from "../../../server/managed/story-compile.mjs";
import { compilePresentation } from "../../../server/managed/story-compile.mjs";
import { publicationDay } from "../../managed/publication-today";
import { slideIconRefs } from "../../../server/managed/story-render.mjs";
import {
  waitingScreenSource,
  waitingScreenDocument,
} from "../../../server/managed/story-waiting.mjs";
import {
  compileStory,
  storyFrontMatter,
  type Story,
} from "../../../server/managed/story-envelope.mjs";
import {
  defaultDesignName,
  type DesignReader,
} from "../../managed/design-default";
import { templateOf } from "../../managed/template-preview-model";
import { storyIconText } from "../../managed/story-icon-text";
import { storyArtworkUrl } from "../../managed/story-artwork";
import { managedPath } from "../../state/managed-path";
import type { SceneEntryState } from "../adapter";
import type { LoadedCanvasScene } from "../adapters/canvas-scene";
import {
  isPlaceholder,
  type ReadableScene,
  type StoryManifest,
} from "../manifest";
import type { LoadedSlide } from "../slide/slide-adapter";
import type { LiveEmbedMount } from "../slide/slide-live-embed";
import type { DocumentReferences } from "../../managed/document-embeds";
import type { ManagedClient } from "../../managed/client";
import type { ConvertedChart } from "../../managed/guards";
import type { ManifestView } from "./manifest-client";
import { StoryVersionChangedError } from "./story-version";
import {
  parsePresentation,
  type PresentationSourceSlide,
} from "../../../server/managed/story-source.mjs";
import { deckSlides } from "../slide/slide-deck";
import {
  isDrawnEmbed,
  PlacedReadError,
  type EmbedNode,
} from "../slide/slide-embeds";
import { slideBeats, slideNodes } from "../slide/slide-steps";
import { setDesignName } from "../compare/template-pin";

/** The reads the sources need: a subset of the managed client (`src/managed/client.ts`). */
export interface SceneSourceClient {
  documentReferences?: ManagedClient["documentReferences"];
  publicationReferences?: ManagedClient["publicationReferences"];
  /** DG-329: the default design of a story that names none; absent: there is none to read. */
  getDesignArea?: DesignReader["getDesignArea"];
  getPublishedDocument?: DesignReader["getPublishedDocument"];
  getRevision(
    documentId: string,
    revisionId: string,
    signal?: AbortSignal,
  ): Promise<{ yaml: string; convertedCharts?: ConvertedChart[] }>;
  getPublicationSnapshot(
    publicationId: string,
    signal?: AbortSignal,
  ): Promise<{
    publication: { documentId: string; createdAt?: string };
    snapshot: { root: { yaml: string; convertedCharts?: ConvertedChart[] } };
  }>;
}

/** The slide renderer's `embed` option over a drawn deck (DG-224b `drawSlideEmbeds`). */
export type DrawSlideEmbeds = (
  slides: readonly PresentationTreeNode[],
  signal?: AbortSignal,
  contentTheme?: ContentThemeInput | null,
  source?: {
    documentId: string;
    revisionId: string;
    publicationId?: string;
    view: ManifestView;
    references: DocumentReferences | null;
    /** DG-557: the converted charts of the story's own text (`converted-charts.tsx`). */
    convertedCharts?: ReadonlyMap<string, string>;
  },
) => Promise<{
  embed(node: PresentationTreeNode): string | null;
  release(): void;
  storySteps?(node: PresentationTreeNode): number;
  /** DG-475: mounts the real canvas of a live diagram embed (Present only); absent: none. */
  live?: LiveEmbedMount;
}>;

export interface PresenterStructure {
  story: Story | null;
  slides: readonly PresentationSourceSlide[];
  /** DG-360: the story's own description (front matter `description`), or null. */
  description?: string | null;
  /** DG-360: the authored cover scene id (front matter `cover`), or null. */
  cover?: string | null;
}

/** DG-360: the front matter's cover scene id, or null when it names none. */
export function storyCoverOf(data: unknown): string | null {
  const value =
    data && typeof data === "object"
      ? (data as { cover?: unknown }).cover
      : undefined;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** DG-360: the front matter's description, one trimmed paragraph, or null when it has none. */
export function storyDescriptionOf(data: unknown): string | null {
  const value =
    data && typeof data === "object"
      ? (data as { description?: unknown }).description
      : undefined;
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text ? [...text].slice(0, 600).join("") : null;
}

export interface SceneSources {
  /** Reads every entry state the manifest's non-slide scenes need; call once before mounting. */
  prepare(manifest: StoryManifest, signal?: AbortSignal): Promise<void>;
  /** The scene's entry state (empty for a slide or an unread envelope). */
  entry(scene: ReadableScene): SceneEntryState;
  canvas(
    scene: ReadableScene,
    signal?: AbortSignal,
  ): Promise<LoadedCanvasScene>;
  slide(scene: ReadableScene, signal?: AbortSignal): Promise<LoadedSlide>;
  /** Fresh authorized reads of the session-pinned waiting screen; null uses the built-in screen. */
  readWaitingScreen(
    manifest: StoryManifest,
    signal?: AbortSignal,
  ): Promise<LoadedSlide | null>;
  /** Root section grouping from the same authorized, fixed revision used by slide scenes. */
  structure?(signal?: AbortSignal): Promise<PresenterStructure | null>;
  /** Fresh authorization and fixed embedded-reference identities for a mode handoff. */
  prepareForPresentation?(manifest: StoryManifest): Promise<SceneSources>;
  referenceIdentity?(): Promise<string>;
}

/** DG-552: a story design as it would be once published, resolved by the server. */
export interface SourceDesign {
  readonly name: string;
  readonly manifest: TemplateManifest;
  readonly contract: Record<string, unknown>;
  readonly theme: ContentThemeInput;
}

export interface HostedSourceOptions {
  readonly client: SceneSourceClient;
  readonly drawEmbeds?: DrawSlideEmbeds;
  /** The successful manifest read: live follows current parts, pinned/approved use saved pins. */
  readonly view?: ManifestView;
  /**
   * DG-575: the sources of a printed page. References are read only for a slide that places
   * something (a render grant names only those stories), and a failed read of them rejects the
   * slide. A 403 or 404 still prints placeholders: the person may read the slide, not its parts.
   */
  readonly print?: boolean;
  /**
   * DG-552: draws the story itself in this design, whichever it names, and a story it shares a
   * section of when that one names the design without a pin, as it will once this is published.
   */
  readonly design?: SourceDesign;
  /** Defaults to the page's `fetch` (the contract route and icon files). */
  readonly fetch?: typeof fetch;
}

/**
 * A refused read of a route the sources call with `fetch` (the story contract): it carries the
 * HTTP status as the managed client's `ManagedApiError` does, so a caller can tell a lost access
 * (403, 404) from a failure.
 */
export class SceneSourceError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "SceneSourceError";
  }
}

/** The element id of a runtime key: the last segment of `in-a/in-b/s-x`. */
export const elementId = (key: string) => key.slice(key.lastIndexOf("/") + 1);

interface Readable {
  readonly documentId: string;
  readonly revisionId: string;
  readonly publicationId?: string;
}

interface StoryContractBody {
  readonly publicationId?: string;
  readonly contract?: Record<string, unknown>;
  /** DG-321 D2: the template's resolved theme (`presentResolution`); null when it has none. */
  readonly theme?: { readonly effective?: ContentThemeInput } | null;
}

/** Settles with `read`, or rejects at once when `signal` aborts; `read` itself keeps going. */
function raceAbort<T>(read: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    read.then(
      (value) => {
        signal.removeEventListener("abort", abort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", abort);
        reject(error);
      },
    );
  });
}

/** Only identity and access fields participate; presentation copy/owner names do not. */
function referenceIdentity(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(referenceIdentity);
  if (!value || typeof value !== "object") return value;
  const keys = new Set([
    "status",
    "id",
    "directive",
    "name",
    "reference",
    "documentId",
    "revisionId",
    "publicationId",
    "assetId",
    "target",
    "embeds",
    "images",
    "scenes",
    "image",
    "override",
    "basisRevisionId",
    "basisPublicationId",
  ]);
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => keys.has(key))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, child]) => [key, referenceIdentity(child)]),
  );
}

export function createHostedSceneSources(
  options: HostedSourceOptions,
): SceneSources {
  const run =
    options.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const texts = new Map<string, Promise<string>>();
  const view = options.view ?? "publication-live";
  const references = new Map<string, Promise<DocumentReferences | null>>();
  let sessionSignal: AbortSignal | undefined;
  /** Resolve once at session opening, then keep those identities (S14), not older save pins. */
  const embedReferences = (at: Readable, signal?: AbortSignal) => {
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (!options.drawEmbeds) return Promise.resolve(null);
    const key = `${at.documentId}@${at.revisionId}@${at.publicationId ?? ""}`;
    let read = references.get(key);
    if (!read) {
      const pinned =
        view === "revision-pinned" || view === "publication-approved";
      // The session owns this read; an individual slide's cancellation must not cancel another.
      // Its callers still race their abort signal, as the shared text reads below do.
      read = Promise.resolve()
        .then(() =>
          at.publicationId
            ? options.client.publicationReferences?.(
                at.publicationId,
                pinned ? "approved" : "live",
                sessionSignal,
              )
            : options.client.documentReferences?.(
                at.documentId,
                at.revisionId,
                pinned ? "pinned" : "live",
                sessionSignal,
              ),
        )
        .then((answer) => answer ?? null)
        .catch((error: unknown) => {
          const status = (error as { status?: unknown } | null)?.status;
          if (options.print && status !== 403 && status !== 404)
            throw new PlacedReadError(error);
          return null; // On screen a failed reference read keeps embeds neutral, never fails the slide.
        });
      references.set(key, read);
    }
    return signal ? raceAbort(read, signal) : read;
  };
  const entries = new Map<string, SceneEntryState>();
  const contracts = new Map<string, Promise<StoryContractBody>>();
  const defaultStoryDesign = async () => {
    const { getDesignArea, getPublishedDocument } = options.client;
    return getDesignArea && getPublishedDocument
      ? defaultDesignName(options.client as DesignReader, "story-template")
      : null;
  };
  const templates = new Map<string, Promise<TemplateManifest>>();
  const icons = new Map<string, Promise<string | null>>();
  let current: StoryManifest | null = null;

  /**
   * The text of one fixed revision, read through its publication when it was. The fetch is
   * shared and carries no caller's signal (one scene's abort must not fail another's load); each
   * caller's own signal is raced against it.
   */
  // DG-596: the day each publication read here was published (its slides' `TODAY()`).
  const publishedDays = new Map<string, number>();
  // DG-557: the converted charts that came with each text read here, under the text's own key.
  const convertedCharts = new Map<string, ReadonlyMap<string, string>>();
  const textKey = (at: Readable) =>
    `${at.documentId}@${at.revisionId}@${at.publicationId ?? ""}`;
  const keepCharts = (key: string, list: ConvertedChart[] | undefined) => {
    if (list)
      convertedCharts.set(
        key,
        new Map(list.map((chart) => [chart.reference, chart.yaml])),
      );
  };
  const text = (at: Readable, signal?: AbortSignal): Promise<string> => {
    // An already aborted caller starts no shared read that nobody would wait for.
    if (signal?.aborted) return Promise.reject(signal.reason);
    const key = textKey(at);
    let read = texts.get(key);
    if (!read) {
      read = at.publicationId
        ? options.client.getPublicationSnapshot(at.publicationId).then((r) => {
            if (r.publication.documentId !== at.documentId)
              throw new Error("publication is of another document");
            const day = publicationDay(r.publication.createdAt);
            if (at.publicationId && day !== undefined)
              publishedDays.set(at.publicationId, day);
            keepCharts(key, r.snapshot.root.convertedCharts);
            return r.snapshot.root.yaml;
          })
        : options.client.getRevision(at.documentId, at.revisionId).then((r) => {
            keepCharts(key, r.convertedCharts);
            return r.yaml;
          });
      read.catch(() => texts.delete(key));
      texts.set(key, read);
    }
    return signal ? raceAbort(read, signal) : read;
  };

  const contract = (
    template: string,
    version: string | null,
    packageVersion: string | null = null,
  ) => {
    const key = `${template}@${version ?? ""}@${packageVersion ?? ""}`;
    let read = contracts.get(key);
    if (!read) {
      const query = new URLSearchParams({ template });
      if (version) query.set("version", version);
      // DG-547: a story pinning its theme package version reads that version's contract.
      if (packageVersion) query.set("packageVersion", packageVersion);
      read = run(`/api/v1/story-contract?${query}`, {
        cache: "no-store",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      }).then(async (response) => {
        if (!response.ok)
          throw new SceneSourceError(
            response.status,
            `story contract ${template}: ${response.status}`,
          );
        return (await response.json()) as StoryContractBody;
      });
      read.catch(() => contracts.delete(key));
      contracts.set(key, read);
    }
    return read;
  };

  const templateOfPublication = (publicationId: string) => {
    let read = templates.get(publicationId);
    if (!read) {
      read = options.client.getPublicationSnapshot(publicationId).then((r) => {
        const parsed = templateOf(r.snapshot.root.yaml);
        if (!parsed.manifest) throw new Error("template does not parse");
        return parsed.manifest;
      });
      read.catch(() => templates.delete(publicationId));
      templates.set(publicationId, read);
    }
    return read;
  };

  /** `source` as it is drawn in the design of these sources; null: it keeps its own. */
  const redesigned = (documentId: string, source: string): string | null => {
    const { design } = options;
    if (!design) return null;
    if (documentId === current?.story)
      return setDesignName(source, "template", design.name);
    const front = storyFrontMatter(source)?.document.toJS() as
      Record<string, unknown> | undefined;
    return front?.template === design.name &&
      front["template-version"] === undefined &&
      front["package-version"] === undefined
      ? source
      : null;
  };

  /**
   * DG-324 (owner decision H12): the theme of the story that owns a scene, what its template's
   * contract resolved. A story without a template, or one that cannot be read, draws on the
   * corporate default; the scene itself still loads.
   */
  const storyTheme = async (
    owner: Readable,
    signal?: AbortSignal,
  ): Promise<ContentThemeInput | null> => {
    try {
      const source = await text(owner, signal);
      if (redesigned(owner.documentId, source) !== null)
        return options.design!.theme;
      const front = storyFrontMatter(source)?.document.toJS() as
        Record<string, unknown> | undefined;
      const name =
        typeof front?.template === "string"
          ? front.template
          : await defaultStoryDesign();
      if (!name) return null;
      const pinned = front?.["template-version"];
      const packagePinned = front?.["package-version"];
      const body = await contract(
        name,
        pinned === undefined ? null : String(pinned),
        packagePinned === undefined ? null : String(packagePinned),
      );
      return body.theme?.effective ?? null;
    } catch {
      return null;
    }
  };

  /** One icon file's text, read once per file. */
  const iconFile = (url: string) => {
    let read = icons.get(url);
    if (!read) {
      read = run(url).then(
        (r) => (r.ok ? r.text() : null),
        () => null,
      );
      icons.set(url, read);
    }
    return read;
  };
  /** A slide icon's SVG text under its design (DG-357: base line icons included). */
  const icon = (ref: string, template: TemplateManifest) =>
    storyIconText(ref, template, iconFile);

  const sourceIdentity = async () =>
    JSON.stringify(
      (
        await Promise.all(
          [...references].map(
            async ([key, read]) =>
              [key, referenceIdentity(await read)] as const,
          ),
        )
      ).sort(([a], [b]) => a.localeCompare(b)),
    );

  return {
    referenceIdentity: sourceIdentity,
    async prepareForPresentation(manifest) {
      const fresh = createHostedSceneSources(options);
      // No old reader AbortSignal survives the handoff. Resolve with a fresh authorization,
      // compare against what was displayed, and consume this exact prepared cache in Present.
      await fresh.prepare(manifest);
      if ((await sourceIdentity()) !== (await fresh.referenceIdentity!()))
        throw new StoryVersionChangedError(
          "A referenced part changed since you opened this story. Refresh the story before presenting.",
        );
      return fresh;
    },
    async prepare(manifest, signal) {
      current = manifest;
      sessionSignal = signal;
      const owners = new Map<string, Readable>();
      const slideOwners = new Map<string, Readable>();
      for (const scene of manifest.scenes) {
        if (isPlaceholder(scene)) continue;
        if (scene.type === "slide") {
          slideOwners.set(
            `${scene.documentId}@${scene.revisionId}@${scene.publicationId ?? ""}`,
            scene,
          );
          continue;
        }
        // An asset scene's document is the asset; its entry is in the story that owns it,
        // which is the root story or the shared section's source story.
        const owner = ownerOf(manifest, scene);
        owners.set(`${owner.documentId}@${owner.revisionId}`, owner);
      }
      await Promise.all([
        ...(options.print
          ? []
          : [...slideOwners.values()].map((owner) =>
              embedReferences(owner, signal),
            )),
        ...[...owners.values()].map(async (owner) => {
          try {
            const { story } = compileStory(await text(owner, signal), []);
            for (const scene of story?.scenes ?? [])
              if (scene.id)
                entries.set(`${owner.documentId}#${scene.id}`, scene.entry);
          } catch {
            // An unreadable owner leaves its scenes without an entry; their adapters fail to
            // load and the runtime shows the authored fallback (UI states, Failure).
          }
        }),
      ]);
    },

    async structure(signal) {
      if (!current?.revisionId) return null;
      const source = await text(
        {
          documentId: current.story,
          revisionId: current.revisionId,
          ...(current.publicationId
            ? { publicationId: current.publicationId }
            : {}),
        },
        signal,
      );
      const presentation = parsePresentation(source);
      const parsed = presentation.slides;
      const readable = new Set(
        current.scenes
          .filter(
            (scene) =>
              !isPlaceholder(scene) &&
              scene.type === "slide" &&
              scene.documentId === current!.story &&
              scene.revisionId === current!.revisionId &&
              !scene.id.includes("/"),
          )
          .map((scene) => scene.id),
      );
      return {
        story: compileStory(source, parsed).story,
        description: storyDescriptionOf(presentation.frontMatter?.data),
        cover: storyCoverOf(presentation.frontMatter?.data),
        slides: parsed
          .filter((slide) => readable.has(slide.attributes.id ?? ""))
          .map((slide) => ({ ...slide, notes: null })),
      };
    },

    entry(scene) {
      if (scene.type === "slide" || !current) return {};
      const owner = ownerOf(current, scene);
      return entries.get(`${owner.documentId}#${elementId(scene.id)}`) ?? {};
    },

    async canvas(scene, signal) {
      return {
        source: await text(scene, signal),
        path: managedPath(scene.documentId),
        contentTheme: current
          ? await storyTheme(ownerOf(current, scene), signal)
          : null,
        ...(options.print
          ? { placed: "none" as const }
          : view === "revision-pinned" || view === "publication-approved"
            ? { placed: "approved" as const }
            : {}),
      };
    },

    async readWaitingScreen(manifest, signal) {
      const pointer = manifest.waitingScreen;
      if (!pointer) return null;
      try {
        if (signal?.aborted) throw signal.reason;
        // No cache: every explicit reauthorization checks this exact publication again.
        const response = await run(
          `/api/v1/template-publications/${encodeURIComponent(pointer.template.publicationId)}/contract`,
          {
            cache: "no-store",
            credentials: "same-origin",
            headers: { Accept: "application/json" },
            signal,
          },
        );
        if (!response.ok) return null;
        const body = (await response.json()) as StoryContractBody;
        if (
          !body.contract ||
          body.publicationId !== pointer.template.publicationId
        )
          return null;
        const snapshot = await options.client.getPublicationSnapshot(
          pointer.template.publicationId,
          signal,
        );
        const parsed = templateOf(snapshot.snapshot.root.yaml);
        if (
          !parsed.manifest ||
          parsed.manifest.template !== pointer.template.name ||
          parsed.manifest.version !== pointer.template.version
        )
          return null;
        const template = parsed.manifest;
        let value: unknown = template.waitingScreen;
        if (pointer.origin === "story") {
          if (!manifest.revisionId) return null;
          const root = manifest.publicationId
            ? await options.client
                .getPublicationSnapshot(manifest.publicationId, signal)
                .then((r) =>
                  r.publication.documentId === manifest.story
                    ? r.snapshot.root.yaml
                    : "",
                )
            : await options.client
                .getRevision(manifest.story, manifest.revisionId, signal)
                .then((r) => r.yaml);
          value = parsePresentation(root).frontMatter?.data?.waitingScreen;
        }
        const source = waitingScreenSource(value);
        if (!source) return null;
        const compiled = compilePresentation(
          waitingScreenDocument(source, body.contract),
          body.contract,
          null,
        );
        if (compiled.diagnostics.some((d) => d.severity === "error"))
          return null;
        const deck = deckSlides(compiled.tree, template);
        if (deck.length !== 1) return null;
        const slide = deck[0]!;
        const svg = new Map<string, string>();
        const refs = slideIconRefs(slide.slide);
        await Promise.all(
          refs.map(async (ref) => {
            const got = await icon(ref, template);
            if (got) svg.set(ref, got);
          }),
        );
        if (signal?.aborted) throw signal.reason;
        return {
          slide: {
            ...slide,
            number: null,
            transition: "none",
            autoAnimate: false,
            slide: { ...slide.slide, uncounted: true },
          },
          template,
          contentTheme: body.theme?.effective ?? null,
          options: {
            resolve: (ref: string) =>
              storyArtworkUrl(ref, body.theme?.effective),
            icon: (ref: string) => svg.get(ref) ?? null,
          },
        };
      } catch (error) {
        if (signal?.aborted) throw error;
        return null;
      }
    },

    async slide(scene, signal) {
      const stored = await text(scene, signal);
      const inDesign = redesigned(scene.documentId, stored);
      const source = inDesign ?? stored;
      const front = storyFrontMatter(source)?.document.toJS() as
        Record<string, unknown> | undefined;
      const named = typeof front?.template === "string" ? front.template : null;
      // DG-329: a story that names no design draws with the tenant's default.
      const name = named ?? (await defaultStoryDesign());
      if (!name) throw new Error("story names no template");
      const pinned = front?.["template-version"];
      const packagePinned = front?.["package-version"];
      const design = inDesign === null ? null : options.design!;
      const body: StoryContractBody = design
        ? { contract: design.contract, theme: { effective: design.theme } }
        : await contract(
            name,
            pinned === undefined ? null : String(pinned),
            packagePinned === undefined ? null : String(packagePinned),
          );
      if (!body.contract || !(design || body.publicationId))
        throw new Error("template contract unavailable");
      const today = scene.publicationId
        ? publishedDays.get(scene.publicationId)
        : undefined;
      const compiled = compilePresentation(source, body.contract, null, {
        defaultTemplate: named === null,
        // DG-596: a publication's slides read `TODAY()` as the day it was published.
        ...(today === undefined ? {} : { today }),
      });
      const template = design
        ? design.manifest
        : await templateOfPublication(body.publicationId!);
      // DG-367 (L-413): a hidden slide is a backup scene a connection enters; it loads.
      const deck = deckSlides(compiled.tree ?? {}, template, {
        keepHidden: true,
      });
      const slide = deck.find((d) => d.id === elementId(scene.id));
      if (!slide) throw new Error("slide not in its story");
      // DG-418: free-HTML icon spans too, or they draw as missing.
      const refs = slideIconRefs(slide.slide);
      const svg = new Map<string, string>();
      await Promise.all(
        refs.map(async (ref) => {
          const read = await icon(ref, template);
          if (read) svg.set(ref, read);
        }),
      );
      const contentTheme = body.theme?.effective ?? null;
      const places =
        !options.print ||
        slideNodes(slide.slide).some((node) => isDrawnEmbed(node as EmbedNode));
      const embeds = options.drawEmbeds
        ? await options.drawEmbeds([slide.slide], signal, contentTheme, {
            ...scene,
            view,
            references: places ? await embedReferences(scene, signal) : null,
            convertedCharts: convertedCharts.get(textKey(scene)),
          })
        : null;
      if (signal?.aborted) {
        embeds?.release();
        throw signal.reason;
      }
      return {
        slide: embeds?.storySteps
          ? {
              ...slide,
              beats: slideBeats(slide.slide, { storySteps: embeds.storySteps }),
            }
          : slide,
        release: embeds?.release,
        ...(embeds?.live ? { live: embeds.live } : {}),
        template,
        contentTheme,
        options: {
          resolve: (ref: string) => storyArtworkUrl(ref, contentTheme),
          icon: (ref: string) => svg.get(ref) ?? null,
          ...(embeds ? { embed: embeds.embed } : {}),
        },
      };
    },
  };
}

/**
 * The story document that owns a scene: the innermost shared section's source story, else the
 * root story. Asset scenes name their asset as `documentId`, so the owner comes from the key.
 */
function ownerOf(manifest: StoryManifest, scene: ReadableScene): Readable {
  const slash = scene.id.lastIndexOf("/");
  if (slash > 0) {
    const instance = scene.id.slice(0, slash);
    const section = manifest.sections.find((s) => s.id === instance);
    if (section && !isPlaceholder(section))
      return {
        documentId: section.documentId,
        revisionId: section.revisionId,
        ...(section.publicationId
          ? { publicationId: section.publicationId }
          : {}),
      };
  }
  return {
    documentId: manifest.story,
    revisionId: manifest.revisionId ?? "",
    ...(manifest.publicationId
      ? { publicationId: manifest.publicationId }
      : {}),
  };
}
