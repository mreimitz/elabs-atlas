/**
 * DG-145 step 4: the picture side of an Image asset's page, and of one version of it in History
 * and a publication. It draws the version's one linked image object with the descriptor's title,
 * caption and credit as plain text (`image-asset-page.ts` decides what is shown). Read-only: the
 * descriptor is edited in the text editor beside it. DG-218: on the asset's own page the picture
 * carries its comments (`comments/image-comments.tsx`).
 */
import { useEffect, useMemo, useState } from "react";
import { StatePanel, Text } from "@elabs-ai/components-ui";
import { CommentablePicture } from "../comments/image-comments";
import { isAbort, managedErrorMessage } from "./client";
import {
  IMAGE_PAGE_LABELS,
  heldImages,
  imagePicturePlan,
  linkedImage,
  type ImagePicturePlan,
  type PictureSource,
  type PictureState,
} from "./image-asset-page";
import { managedClient } from "./store";

/**
 * The image object the shown version links, loaded once for each version. A source that comes
 * with its snapshot's image objects (a review's) answers at once and requests nothing.
 */
export function useLinkedImage(source: PictureSource): PictureState {
  const [state, setState] = useState<PictureState>({ kind: "loading" });
  const held = heldImages(source);
  const key =
    held !== null
      ? null
      : source.kind === "revision"
        ? `r:${source.documentId}:${source.revisionId}`
        : source.kind === "publication"
          ? `p:${source.publicationId}`
          : null;
  const heldState = useMemo<PictureState | null>(
    () => (held === null ? null : { kind: "ready", image: linkedImage(held) }),
    [held],
  );
  useEffect(() => {
    if (key === null || source.kind === "proposal") return;
    const controller = new AbortController();
    setState({ kind: "loading" });
    const loading =
      source.kind === "revision"
        ? managedClient().revisionImages(
            source.documentId,
            source.revisionId,
            controller.signal,
          )
        : managedClient().publicationImages(
            source.publicationId,
            controller.signal,
          );
    loading.then(
      (assets) => {
        if (!controller.signal.aborted)
          setState({ kind: "ready", image: linkedImage(assets) });
      },
      (error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return;
        setState({ kind: "failed", message: managedErrorMessage(error) });
      },
    );
    return () => controller.abort();
    // `key` stands for the fields of `source` that identify the version.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return heldState ?? state;
}

export function ImageAssetPicture({
  text,
  source,
}: {
  /** The descriptor text shown (the edited text, or a version's saved text). */
  text: string;
  source: PictureSource;
}) {
  const state = useLinkedImage(source);
  const plan = useMemo(
    () => imagePicturePlan(text, source, state),
    [text, source, state],
  );
  return <ImagePlanView plan={plan} />;
}

/** What `imagePicturePlan` decided, drawn. */
export function ImagePlanView({ plan }: { plan: ImagePicturePlan }) {
  if (plan.kind === "loading")
    return <StatePanel kind="loading" title={IMAGE_PAGE_LABELS.loading} />;
  if (plan.kind === "failed")
    return (
      <StatePanel kind="error" title={IMAGE_PAGE_LABELS.failed(plan.message)} />
    );
  if (plan.kind === "missing")
    return <StatePanel kind="empty" title={IMAGE_PAGE_LABELS.missing} />;
  return (
    <figure
      data-slot="image-asset-picture"
      className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-6 py-6"
    >
      {plan.title ? (
        <Text className="font-medium" data-slot="image-asset-title">
          {plan.title}
        </Text>
      ) : null}
      {/* DG-218: on the Image asset's own page, its comments (nothing in a review or version). */}
      <CommentablePicture label={plan.alt}>
        <img
          src={plan.src}
          alt={plan.alt}
          loading="lazy"
          className="max-h-[70vh] w-full rounded-md border border-border bg-muted object-contain"
        />
      </CommentablePicture>
      {plan.caption || plan.credit ? (
        <figcaption className="flex flex-col gap-1">
          {plan.caption ? (
            <Text
              data-slot="image-asset-caption"
              className="whitespace-pre-line"
            >
              {plan.caption}
            </Text>
          ) : null}
          {plan.credit ? (
            <Text variant="meta" tone="muted" data-slot="image-asset-credit">
              {IMAGE_PAGE_LABELS.credit(plan.credit)}
            </Text>
          ) : null}
        </figcaption>
      ) : null}
    </figure>
  );
}

/**
 * DG-145: an Image asset's submitted or published version in a review: its picture, from the
 * snapshot the review holds (`source`), beside its descriptor's exact text. The changes tab
 * compares the descriptor text.
 */
export function ImageReviewSnapshot({
  title,
  text,
  source,
}: {
  title: string;
  text: string;
  source: PictureSource;
}) {
  return (
    <div
      data-slot="image-asset-review"
      className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:items-start"
    >
      <div className="min-w-0 flex-1">
        <ImageAssetPicture text={text} source={source} />
      </div>
      <div className="min-w-0 lg:w-[28rem] lg:shrink-0">
        <ImageDescriptorText title={title} text={text} />
      </div>
    </div>
  );
}

/** An Image asset's descriptor as its exact text (in a review, beside the picture). */
export function ImageDescriptorText({
  title,
  text,
}: {
  title: string;
  text: string;
}) {
  return (
    <pre
      tabIndex={0}
      aria-label={title}
      data-slot="image-asset-descriptor"
      className="m-4 min-w-0 overflow-auto rounded-md border border-border p-3 font-mono text-meta whitespace-pre-wrap focus-ring"
    >
      {text}
    </pre>
  );
}
