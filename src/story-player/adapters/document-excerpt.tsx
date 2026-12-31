/**
 * DG-290b: the document excerpt scene adapter (DG-290 scope 2). The section the scene's `ref`
 * names (`ws/<id>#section:<heading>`), cut by DG-142's rule and drawn by the DG-147 section
 * dialog's own path: `cutDocumentSectionPart`, the body extensions with no images, and
 * `DocumentSectionBody`, so an excerpt shows what the dialog shows for the same text, an
 * `:::internal` block with its "Internal" mark included. Above it, the attribution: the source
 * document's title.
 *
 * DG-421 (RS-36 B9): the section's embeds (`::product`, `::diagram`, an include, …) resolve as
 * they do in the document: the revision's (or the publication's) live references are read with
 * the text, re-indexed to the cut section's directives, and handed to the body extensions, so a
 * product card draws its card instead of staying the pending placeholder. A failed references
 * read leaves the embeds as placeholders and the excerpt still draws. An embed still unresolved
 * draws compact (its pending status line left out; the group's name still says it), so it never
 * pushes the rest of the section out of the frame.
 *
 * The text is the scene's fixed revision (S14): the publication's snapshot when the manifest read
 * it through one, else the revision the manifest names. A scene without a fixed revision is the
 * placeholder (`showableScene`); one whose `ref` names another document than the manifest's
 * fails to load (the static fallback).
 *
 * States: ready; empty (the section holds only its heading, or the document does not hold it):
 * the attribution and "Nothing to show here"; a failed read throws from `load`, so the runtime
 * shows the static fallback. Capture is the scroll offset, restored on Return; any other entry
 * opens at the top (`entryLatch`).
 */
import { isAbort, type ManagedClient } from "../../managed/client";
import type { DocumentReferences } from "../../managed/document-embeds";
import {
  DocumentSectionBody,
  cutDocumentSectionPart,
  documentSectionHref,
  type DocumentSectionState,
} from "../../managed/document-section-link";
import type { ConvertedChart } from "../../managed/guards";
import {
  docsSectionLink,
  type DocsSectionLink,
} from "../../spec/dialect/docs-link";
import { Text } from "@elabs-ai/components-ui";
import {
  SCENE_CAPABILITIES,
  showableScene,
  type AdapterScene,
  type SceneAdapter,
  type SceneEntryState,
  type StaticFallback,
} from "../adapter";
import { placeholderForScene } from "../placeholder-adapter";
import type { ReadableScene } from "../manifest";
import {
  MEDIA_SCENE_LABELS,
  StageSurface,
  describeScene,
  entryLatch,
  fallbackOf,
  mountScene,
  type SceneMount,
} from "./media-scene";

export type ExcerptSceneClient = Pick<
  ManagedClient,
  | "getDocument"
  | "getPublishedDocument"
  | "getRevision"
  | "getPublicationSnapshot"
  | "documentReferences"
  | "publicationReferences"
>;

export interface ExcerptSceneOptions {
  readonly entry: SceneEntryState;
  /** Defaults to the hosted client. */
  readonly client?: ExcerptSceneClient;
}

/** The capture of an excerpt: how far it was scrolled. */
export interface ExcerptCapture {
  readonly kind: "document-excerpt";
  readonly scrollTop: number;
}

const isExcerptCapture = (value: unknown): value is ExcerptCapture =>
  typeof value === "object" &&
  value !== null &&
  (value as { kind?: unknown }).kind === "document-excerpt" &&
  Number.isFinite((value as { scrollTop?: unknown }).scrollTop);

type Ready = Extract<DocumentSectionState, { status: "ready" }>;
type Loaded = Ready | { status: "missing"; title: string };

/** True when the cut section holds nothing but its own heading. */
export function sectionIsEmpty(markdown: string): boolean {
  return markdown
    .split("\n")
    .slice(1)
    .every((line) => line.trim() === "" || /^:::\s*\w*\s*$/.test(line.trim()));
}

/**
 * The dialog's own ready state, from the text of the scene's fixed revision and its references
 * (null: none read), the references' embeds re-indexed to the cut section. Images stay as the
 * dialog draws them: the references' image list is not handed on.
 */
async function stateFromText(
  title: string,
  text: string,
  link: DocsSectionLink,
  references: DocumentReferences | null,
  convertedCharts?: ConvertedChart[],
): Promise<Loaded> {
  const cut = cutDocumentSectionPart(text, link, references?.embeds ?? []);
  if (cut === null) return { status: "missing", title };
  const { bodyExtensionsOf } =
    await import("../../managed/use-document-references");
  const resolved: DocumentReferences | null = references
    ? { ...references, embeds: cut.embeds, images: undefined }
    : null;
  return {
    status: "ready",
    title,
    href: documentSectionHref(link),
    markdown: cut.markdown,
    extensions: bodyExtensionsOf(cut.markdown, resolved, { images: null }),
    ...(convertedCharts ? { convertedCharts } : {}),
  };
}

/** The references a read gives, or null when it fails; an abort rejects. */
async function referencesOf(
  read: () => Promise<DocumentReferences>,
  signal?: AbortSignal,
): Promise<DocumentReferences | null> {
  try {
    return await read();
  } catch (error) {
    if (isAbort(error) || signal?.aborted) throw error;
    return null;
  }
}

async function defaultClient(): Promise<ExcerptSceneClient> {
  const { managedClient } = await import("../../managed/store");
  return managedClient();
}

export function createDocumentExcerptAdapter(
  scene: ReadableScene,
  options: ExcerptSceneOptions,
): SceneAdapter {
  const shown = showableScene(scene);
  if (!shown) return placeholderForScene(scene);
  return createExcerptAdapter(shown, options);
}

function createExcerptAdapter(
  scene: AdapterScene,
  options: ExcerptSceneOptions,
): SceneAdapter {
  const link = docsSectionLink(options.entry.ref);
  const description = describeScene(scene);
  const latch = entryLatch();
  let loaded: Loaded | null = null;
  let mount: SceneMount | null = null;

  const scroller = () =>
    mount?.host.querySelector<HTMLElement>('[data-slot="excerpt-scroll"]') ??
    null;

  const draw = () => {
    if (!mount || !loaded) return;
    const empty =
      loaded.status === "missing" || sectionIsEmpty(loaded.markdown);
    mount.draw(
      <StageSurface
        scene={scene}
        kind="document-excerpt"
        state={empty ? "empty" : "ready"}
        description={description}
      >
        <div
          data-slot="excerpt-scroll"
          className="size-full min-h-0 overflow-auto"
        >
          <article className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-6 py-8">
            <Text
              as="p"
              variant="caption"
              tone="muted"
              data-slot="excerpt-attribution"
            >
              {MEDIA_SCENE_LABELS.excerptFrom(loaded.title)}
            </Text>
            {empty ? (
              <Text as="p" data-slot="excerpt-empty">
                {MEDIA_SCENE_LABELS.nothingHere}
              </Text>
            ) : (
              <div
                data-slot="excerpt-body"
                className="[&_[data-slot=document-embed][data-state=unresolved]_[data-slot=embed-status]]:hidden"
              >
                <DocumentSectionBody state={loaded as Ready} />
              </div>
            )}
          </article>
        </div>
      </StageSurface>,
    );
  };

  return {
    capabilities: SCENE_CAPABILITIES["document-excerpt"],

    async load(signal) {
      if (!link) throw new Error(`excerpt scene ${scene.id}: no section`);
      // The ref must name the document the manifest resolved; never read another one.
      if (link.documentId !== scene.documentId)
        throw new Error(
          `excerpt scene ${scene.id}: ref names another document`,
        );
      const client = options.client ?? (await defaultClient());
      if (scene.publicationId) {
        const read = await client.getPublicationSnapshot(
          scene.publicationId,
          signal,
        );
        // A publication of another document than the ref names is never cut.
        if (read.publication.documentId !== link.documentId)
          throw new Error(
            `excerpt scene ${scene.id}: publication is of another document`,
          );
        const publicationId = scene.publicationId;
        const references = await referencesOf(
          () => client.publicationReferences(publicationId, "live", signal),
          signal,
        );
        loaded = await stateFromText(
          read.publication.title,
          read.snapshot.root.yaml,
          link,
          references,
          read.snapshot.root.convertedCharts,
        );
      } else {
        const [revision, references] = await Promise.all([
          client.getRevision(scene.documentId, scene.revisionId, signal),
          referencesOf(
            () =>
              client.documentReferences(
                scene.documentId,
                scene.revisionId,
                "live",
                signal,
              ),
            signal,
          ),
        ]);
        loaded = await stateFromText(
          scene.title,
          revision.yaml,
          link,
          references,
          revision.convertedCharts,
        );
      }
    },

    render(container) {
      if (!loaded) throw new Error(`excerpt scene ${scene.id}: not loaded`);
      mount = mountScene(container, "excerpt-scene-root");
      draw();
    },

    focus() {
      if (latch.takeReset()) {
        const el = scroller();
        if (el) el.scrollTop = 0;
      }
      mount?.host
        .querySelector<HTMLElement>('[data-slot="scene-stage"]')
        ?.focus({ preventScroll: true });
    },

    pause() {
      latch.leave();
    },

    capture(): ExcerptCapture {
      return {
        kind: "document-excerpt",
        scrollTop: scroller()?.scrollTop ?? 0,
      };
    },

    restore(value) {
      latch.told();
      const el = scroller();
      if (el && isExcerptCapture(value)) el.scrollTop = value.scrollTop;
    },

    dispose() {
      mount?.unmount();
      mount = null;
    },

    staticFallback: (): StaticFallback | null => fallbackOf(scene),
    accessibleDescription: () => description,
  };
}
