/**
 * DG-139 step 6: a document's attached images in the safe Markdown preview. An `image` whose
 * destination is exactly `asset:<lower-case uuid>` is drawn as one `<img>` fetched from the
 * same-origin content route of what is shown (the document's, a publication's or a proposal's);
 * every other image keeps the renderer's alt-text drawing. The built-in `image` node cannot be
 * overridden, so the transform turns only the matching nodes into `atlasAssetImage` nodes.
 * Without a known source nothing changes. The `<img>` carries `src`, `alt`, `loading` and
 * `decoding` and nothing else: no `srcset`, link, title or handler. DG-142 step 6: an included
 * part's text draws its images from that part (`includedAssetSource`), never from the host.
 * DG-145 step 5: an image whose destination is `ws/<uuid>` draws from the resolver's matching
 * `images` entry (`workspaceImageDrawing`); with no entry, or an over-budget one, it keeps the
 * renderer's alt-text drawing. DG-170: either kind of image that turns out to be a contract SVG is
 * drawn inline (`IllustrationOrImage`); until its type is known the `<img>` is hidden and carries
 * `data-illustration-pending` and that `style`.
 */
import type {
  MarkdownExtension,
  MarkdownNode,
} from "../documentation/documentation-markdown";
import type { DocumentReferences, ResolvedImage } from "./document-embeds";
import type { FramedImageNode } from "./document-embeds-extension";
import {
  assetIdOfUrl,
  assetUrlFor,
  documentAssetUrl,
  imageAssetIdOfUrl,
  publicationAssetUrl,
  type AssetSource,
} from "./document-assets";
import { DOCUMENT_EMBED_LABELS } from "./figures/embed-placeholder";
import { FramedPicture, PendingPicture } from "./figures/framed-picture";
import { ExpandablePicture } from "./figures/figure-lightbox";
import type { IllustrationSlots } from "../illustration/inline";
import type { Framing } from "./figures/framing";

/**
 * What the references say is shown: a publication's route for a publication answer, else the
 * document's own route (no revision: the server picks the right one); `null` before any answer.
 */
export function assetSourceOf(
  references: Pick<DocumentReferences, "publicationId"> | null,
): AssetSource | null {
  if (!references) return null;
  return references.publicationId
    ? { kind: "publication", publicationId: references.publicationId }
    : { kind: "document" };
}

/**
 * DG-142 step 6: where the images of an included part come from: its publication when the
 * resolver named one, else exactly its revision (the content route then authorizes the reader
 * against that revision, not the host's).
 */
export function includedAssetSource(part: {
  revisionId: string;
  publicationId: string | null;
}): AssetSource {
  return part.publicationId
    ? { kind: "publication", publicationId: part.publicationId }
    : { kind: "document", revisionId: part.revisionId };
}

/** A string key of a source, for comparing without object identity. */
export function assetSourceKey(source: AssetSource | null): string {
  if (!source) return "";
  if (source.kind === "publication") return `p:${source.publicationId}`;
  // DG-142: a named revision (an included part's) is a source of its own.
  return source.kind === "document" && source.revisionId !== undefined
    ? `d:${source.revisionId}`
    : "d";
}

/** DG-145: what the preview shows for one `ws/` image; every text is drawn as a text node. */
export type WorkspaceImageDrawing =
  | {
      kind: "picture";
      src: string;
      alt: string;
      caption?: string;
      credit?: string;
      /** The target is a draft: readers of the publication do not see it. */
      draft: boolean;
      /** The Image asset's own page (the lightbox's "Open in Atlas"). */
      href: string;
    }
  | {
      kind: "withdrawn";
      /** The last approved title of the Image asset. */
      title: string;
      note: string;
      caption?: string;
      credit?: string;
    }
  | { kind: "restricted"; note: string };

export const WORKSPACE_IMAGE_LABELS = {
  restricted: "This image is not available to you.",
  withdrawn: DOCUMENT_EMBED_LABELS.withdrawn,
  draft: DOCUMENT_EMBED_LABELS.draft,
} as const;

/**
 * The drawing of a `ws/` image from its resolver entry, or null to keep the alt-text drawing
 * (no entry, over budget, or a published image with no publication to read it from). Bytes come
 * from the publication's content route for a published image and from the revision's for a draft;
 * a withdrawn image's document is in the trash, so nothing is fetched; a restricted entry shows
 * nothing of the image. The document's own alt text wins over the descriptor's.
 */
export function workspaceImageDrawing(
  entry: ResolvedImage | undefined,
  ownAlt: string | undefined,
): WorkspaceImageDrawing | null {
  if (!entry || entry.status === "over-budget") return null;
  if (entry.status === "restricted")
    return { kind: "restricted", note: WORKSPACE_IMAGE_LABELS.restricted };
  if (!("image" in entry)) return null;
  const { image, target } = entry;
  const texts = {
    ...(image.caption ? { caption: image.caption } : {}),
    ...(image.credit ? { credit: image.credit } : {}),
  };
  if (entry.status === "withdrawn")
    return {
      kind: "withdrawn",
      title: target.title,
      note: WORKSPACE_IMAGE_LABELS.withdrawn,
      ...texts,
    };
  let src: string;
  try {
    if (entry.status === "published") {
      if (!target.publicationId) return null;
      src = publicationAssetUrl(target.publicationId, image.assetId);
    } else {
      src = documentAssetUrl(image.assetId, target.revisionId);
    }
  } catch {
    return null;
  }
  return {
    kind: "picture",
    src,
    alt: ownAlt || image.alt || "",
    ...texts,
    draft: entry.status === "draft",
    href: `#m/doc/${target.documentId}`,
  };
}

/** What `retarget` draws an image node with, passed as one object to keep its frame small. */
interface Retargeting {
  source: AssetSource | null;
  entries: ReadonlyMap<string, ResolvedImage>;
  /** The references have not answered yet. */
  unread: boolean;
}

/** One image node, drawn as an asset, a pending picture, a workspace image or itself. */
function retargetImage(
  node: MarkdownNode,
  { source, entries, unread }: Retargeting,
): MarkdownNode {
  if (source) {
    const assetId = assetIdOfUrl(node.url);
    if (assetId !== null)
      return {
        ...node,
        type: "atlasAssetImage",
        url: assetUrlFor(source, assetId),
        atlasRef: node.url,
      } as MarkdownNode;
  }
  // DG-374: before the references answer, a framed picture keeps its frame (`PendingPicture`).
  if (
    unread &&
    "atlasFraming" in node &&
    (assetIdOfUrl(node.url) !== null || imageAssetIdOfUrl(node.url) !== null)
  )
    return { ...node, type: "atlasPendingImage" };
  if (
    imageAssetIdOfUrl(node.url) !== null &&
    workspaceImageDrawing(entries.get(node.url!), node.alt)
  )
    return { ...node, type: "atlasWorkspaceImage" };
  return node;
}

/**
 * The tree with its image nodes retargeted. It recurses once per nested block, so the image
 * work stays in `retargetImage` and the frame here stays small (the Markdown depth test).
 */
function retarget(node: MarkdownNode, how: Retargeting): MarkdownNode {
  if (node.type === "image") return retargetImage(node, how);
  if (!node.children) return node;
  // A plain loop: one stack frame per nested level, as the embeds extension's walk.
  let children: MarkdownNode[] | null = null;
  const from = node.children;
  for (let i = 0; i < from.length; i += 1) {
    const next = retarget(from[i]!, how);
    if (next !== from[i] && !children) children = from.slice(0, i);
    if (children) children.push(next);
  }
  return children ? { ...node, children } : node;
}

/** Where a node starts in the text (DG-251: a picture's place among the Web figures). */
function startOf(node: MarkdownNode): number | undefined {
  return (node as { position?: { start?: { offset?: number } } }).position
    ?.start?.offset;
}

export function assetImagesExtension(
  source: AssetSource | null,
  images?: readonly ResolvedImage[] | null,
): MarkdownExtension {
  const entries = new Map<string, ResolvedImage>();
  for (const entry of images ?? []) entries.set(entry.reference, entry);
  // No source and no image entries: the references have not answered (`images` is null then).
  const unread = !source && images == null;
  if (!source && entries.size === 0 && !unread) return {};
  return {
    transform: (tree) => retarget(tree, { source, entries, unread }),
    nodes: {
      atlasPendingImage: (node, _children, key) => (
        <PendingPicture
          key={key}
          at={startOf(node)}
          src=""
          alt={node.alt ?? ""}
          framing={(node as FramedImageNode).atlasFraming}
          slots={(node as { atlasSlots?: IllustrationSlots }).atlasSlots}
          caption={(node as FramedImageNode).atlasCaption}
          title={(node as FramedImageNode).atlasTitle}
          description={(node as FramedImageNode).atlasDescription}
          sizeRef={node.url ?? undefined}
        />
      ),
      atlasAssetImage: (node, _children, key) => {
        // DG-161: a `::image` directive's framing (`FramedImageNode`).
        const framing = (node as { atlasFraming?: Framing }).atlasFraming;
        const at = startOf(node);
        if (framing)
          return (
            <FramedPicture
              key={key}
              at={at}
              src={node.url ?? ""}
              alt={node.alt ?? ""}
              framing={framing}
              slots={(node as { atlasSlots?: IllustrationSlots }).atlasSlots}
              caption={(node as FramedImageNode).atlasCaption}
              title={(node as FramedImageNode).atlasTitle}
              description={(node as FramedImageNode).atlasDescription}
              sizeRef={(node as { atlasRef?: string }).atlasRef}
            />
          );
        return (
          <ExpandablePicture
            key={key}
            at={at}
            src={node.url ?? ""}
            alt={node.alt ?? ""}
            className="h-auto max-w-full"
          />
        );
      },
      atlasWorkspaceImage: (node, _children, key) => {
        const drawing = workspaceImageDrawing(
          entries.get(node.url ?? ""),
          node.alt,
        );
        return drawing ? (
          <WorkspaceImage
            key={key}
            at={startOf(node)}
            drawing={drawing}
            framing={(node as { atlasFraming?: Framing }).atlasFraming}
            slots={(node as { atlasSlots?: IllustrationSlots }).atlasSlots}
            caption={(node as FramedImageNode).atlasCaption}
            title={(node as FramedImageNode).atlasTitle}
            description={(node as FramedImageNode).atlasDescription}
            sizeRef={node.url ?? undefined}
          />
        ) : null;
      },
    },
  };
}

function WorkspaceImage({
  at,
  drawing,
  framing,
  slots,
  caption,
  title,
  description,
  sizeRef,
}: {
  /** DG-374: the reference as written, the key of the picture's remembered size. */
  sizeRef?: string;
  /** DG-251: where the image starts in the text, which makes it a Web figure. */
  at?: number;
  drawing: WorkspaceImageDrawing;
  slots?: IllustrationSlots;
  /** DG-161: a `::image` directive's framing and caption, applied to a drawable picture. */
  framing?: Framing;
  caption?: string;
  /** DG-177: the reference's own title and description. */
  title?: string;
  description?: string;
}) {
  const note = (text: string) => (
    <span className="text-caption text-muted-foreground">{text}</span>
  );
  if (drawing.kind === "restricted")
    return (
      <span
        data-slot="workspace-image"
        data-state="restricted"
        className="my-2 flex min-w-0 flex-col gap-1 rounded-md border bg-muted px-3 py-2"
      >
        {note(drawing.note)}
      </span>
    );
  const texts = (
    <>
      {drawing.caption ? (
        <span className="text-caption break-words">{drawing.caption}</span>
      ) : null}
      {drawing.credit ? note(drawing.credit) : null}
    </>
  );
  if (drawing.kind === "withdrawn")
    return (
      <span
        data-slot="workspace-image"
        data-state="withdrawn"
        className="my-2 flex min-w-0 flex-col gap-1 rounded-md border bg-muted px-3 py-2"
      >
        {drawing.title ? (
          <span className="font-medium break-words">{drawing.title}</span>
        ) : null}
        {note(drawing.note)}
        {texts}
      </span>
    );
  if (framing)
    return (
      <FramedPicture
        at={at}
        src={drawing.src}
        alt={drawing.alt}
        href={drawing.href}
        framing={framing}
        slots={slots}
        caption={caption ?? drawing.caption}
        title={title}
        description={description}
        sizeRef={sizeRef}
      >
        {drawing.credit ? note(drawing.credit) : null}
        {drawing.draft ? note(WORKSPACE_IMAGE_LABELS.draft) : null}
      </FramedPicture>
    );
  return (
    <span
      data-slot="workspace-image"
      data-state={drawing.draft ? "draft" : "published"}
      className="my-2 flex min-w-0 flex-col gap-1"
    >
      <ExpandablePicture
        at={at}
        src={drawing.src}
        alt={drawing.alt}
        href={drawing.href}
        className="h-auto max-w-full"
      />
      {texts}
      {drawing.draft ? note(WORKSPACE_IMAGE_LABELS.draft) : null}
    </span>
  );
}
