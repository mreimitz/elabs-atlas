/**
 * DG-283: the large Preview modal (brand-ui `ExpandDialog`), opened from a link card's Preview.
 *
 * - An Atlas target is drawn read-only in this page (`atlas-asset-preview.tsx`, loaded on
 *   demand), with Open in the modal's header: Open is the same as clicking the link. Following
 *   any Atlas link (Open or one inside the previewed body) changes the address and closes it.
 * - An outside page is embedded in a sandboxed frame (scripts, forms and popups, never top
 *   navigation; no referrer). When the server's fetch found that the site refuses framing
 *   (`frameable: false`), or the page has not loaded after `frameTimeoutMs`, the modal says so
 *   in the middle of its pane with one "Open in new browser tab". DG-318: when the server's
 *   fetch found the page's title, summary or picture, the pane shows them in brand-ui's
 *   `LinkPreviewCard` (with the site name) above the reason, so the reader sees what the page
 *   is; with none of them it stays the brand `StatePanel` with a globe. The fetched words are
 *   drawn as text only, and the picture is the https one the server accepted.
 *   While the page loads or is shown, the header offers the same new tab as a short "Open" (as
 *   on the card), so it is offered exactly once and the title keeps the header's width; the
 *   frame then fills the pane edge to edge.
 *
 * Escape and the close button close it (Radix `Dialog`); focus goes back to the link
 * (`onClosed`). The embedded page loads directly in the reader's browser (owner decision
 * 2026-10-31: the policy allows `https:` frames); the server only predicts framing.
 */
import { Suspense, lazy, useEffect, useState } from "react";
import {
  Dialog,
  ExpandDialog,
  LinkPreviewCard,
  StatePanel,
} from "@elabs-ai/components-ui";
import { Globe } from "lucide-react";
import type { ClassifiedLink } from "./classify-link";
import { useAtlasTarget } from "./atlas-target";
import {
  FRAME_REFERRER_POLICY,
  FRAME_SANDBOX,
  FRAME_TIMEOUT_MS,
  framingDecision,
} from "./frame-policy";
import { useLinkInfo, type LinkInfo } from "./link-info";
import { LINK_LABELS } from "./link-labels";
import { OpenLinkButton } from "./link-open-button";

const AtlasAssetPreview = lazy(() => import("./atlas-asset-preview"));

// The sandbox, referrer policy, timeout and `frameable` reading are shared with the story
// player's demo scene (`frame-policy.ts`); re-exported here for the link layer's surface.
export { FRAME_SANDBOX, FRAME_TIMEOUT_MS };

type AtlasLink = Extract<ClassifiedLink, { kind: "atlas" }>;
type OutsideLink = Extract<ClassifiedLink, { kind: "outside" }>;

function Loading() {
  return <StatePanel kind="loading" title={LINK_LABELS.previewLoading} />;
}

/** Whether the server's fetch found anything to show of the page: its title, summary or picture. */
export function hasPageDetails(info: LinkInfo | null): info is LinkInfo {
  return Boolean(info && (info.title || info.description || info.image));
}

function Refused({
  link,
  info,
  timedOut,
}: {
  link: OutsideLink;
  info: LinkInfo | null;
  timedOut: boolean;
}) {
  const reason = timedOut
    ? LINK_LABELS.framingTimedOut
    : LINK_LABELS.framingRefused;
  const openButton = (
    <OpenLinkButton link={link} variant="outline" size="default">
      {LINK_LABELS.openInNewTab}
    </OpenLinkButton>
  );
  if (hasPageDetails(info))
    return (
      <div
        data-slot="link-preview-refused"
        data-state="details"
        className="grid h-full min-h-0 place-items-center"
      >
        <div className="flex w-full max-w-lg min-w-0 flex-col items-center gap-4">
          <LinkPreviewCard
            data-slot="link-preview-site-card"
            className="w-full min-w-0"
            domain={info.siteName ?? link.domain}
            title={info.title ?? undefined}
            description={info.description ?? undefined}
            image={info.image ?? undefined}
          />
          <p className="text-center text-body text-muted-foreground">
            {reason}
          </p>
          {openButton}
        </div>
      </div>
    );
  return (
    <div
      data-slot="link-preview-refused"
      data-state="message"
      className="grid h-full min-h-0 place-items-center"
    >
      <StatePanel
        kind="empty"
        icon={<Globe aria-hidden="true" focusable="false" />}
        title={reason}
        className="w-full max-w-lg"
        actions={openButton}
      />
    </div>
  );
}

type FrameState = "loading" | "loaded" | "timed-out";

/**
 * The outside page's state: still asking the server, refused (by its headers or the load
 * timeout), or being tried in the frame.
 */
function useOutsidePreview(link: OutsideLink, frameTimeoutMs: number) {
  const result = useLinkInfo(link.url);
  const decision = framingDecision(result);
  const [frame, setFrame] = useState<FrameState>("loading");
  const trying = decision === "try";
  useEffect(() => {
    if (!trying) return;
    const timer = window.setTimeout(
      () => setFrame((state) => (state === "loaded" ? state : "timed-out")),
      frameTimeoutMs,
    );
    return () => window.clearTimeout(timer);
  }, [trying, frameTimeoutMs]);
  const refused = decision === "refused" || frame === "timed-out";
  return {
    result,
    refused,
    timedOut: decision !== "refused",
    loaded: () => setFrame("loaded"),
  };
}

function AtlasPreviewDialogBody({
  link,
  onFollowed,
  onCloseAutoFocus,
}: {
  link: AtlasLink;
  onFollowed: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const model = useAtlasTarget(link.target, false);
  const title =
    model.status === "ready" ? model.title : LINK_LABELS.previewTitle;
  // A link followed from inside the previewed body moves Atlas on: the Preview closes with it.
  useEffect(() => {
    window.addEventListener("hashchange", onFollowed);
    return () => window.removeEventListener("hashchange", onFollowed);
  }, [onFollowed]);
  return (
    <ExpandDialog
      data-slot="link-preview-dialog"
      data-link-preview="atlas"
      onCloseAutoFocus={onCloseAutoFocus}
      title={title}
      actions={
        <OpenLinkButton
          link={link}
          label={LINK_LABELS.openOf(title)}
          onFollowed={onFollowed}
        >
          {LINK_LABELS.open}
        </OpenLinkButton>
      }
    >
      <Suspense fallback={<Loading />}>
        <AtlasAssetPreview target={link.target} />
      </Suspense>
    </ExpandDialog>
  );
}

function OutsidePreviewDialogBody({
  link,
  frameTimeoutMs,
  onCloseAutoFocus,
}: {
  link: OutsideLink;
  frameTimeoutMs: number;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const { result, refused, timedOut, loaded } = useOutsidePreview(
    link,
    frameTimeoutMs,
  );
  const title =
    (result?.status === "ready" && result.info.title) || link.domain;
  return (
    <ExpandDialog
      data-slot="link-preview-dialog"
      data-link-preview="outside"
      onCloseAutoFocus={onCloseAutoFocus}
      viewClassName={refused ? undefined : "overflow-hidden p-0"}
      title={title}
      description={
        <span translate="no" className="[overflow-wrap:anywhere]">
          {link.url}
        </span>
      }
      actions={
        refused ? undefined : (
          <OpenLinkButton link={link} label={LINK_LABELS.openOf(title)}>
            {LINK_LABELS.open}
          </OpenLinkButton>
        )
      }
    >
      {result === undefined ? (
        <Loading />
      ) : refused ? (
        <Refused
          link={link}
          info={result.status === "ready" ? result.info : null}
          timedOut={timedOut}
        />
      ) : (
        <iframe
          data-slot="link-preview-frame"
          src={link.url}
          title={LINK_LABELS.frameTitle(link.domain)}
          sandbox={FRAME_SANDBOX}
          referrerPolicy={FRAME_REFERRER_POLICY}
          onLoad={loaded}
          className="size-full min-h-[min(40rem,70dvh)] bg-background"
        />
      )}
    </ExpandDialog>
  );
}

/**
 * Mounted while the modal is open (the opener renders it on Preview and drops it on `onClose`), so
 * nothing is read for a link whose Preview was never asked for.
 */
export function LinkPreviewDialog({
  link,
  onClose,
  onClosed,
  frameTimeoutMs = FRAME_TIMEOUT_MS,
}: {
  link: AtlasLink | OutsideLink;
  onClose: () => void;
  /** Once it is gone: where focus goes (the link). */
  onClosed?: () => void;
  frameTimeoutMs?: number;
}) {
  const returnFocus = (event: Event) => {
    if (!onClosed) return;
    event.preventDefault();
    onClosed();
  };
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      {link.kind === "atlas" ? (
        <AtlasPreviewDialogBody
          link={link}
          onFollowed={onClose}
          onCloseAutoFocus={returnFocus}
        />
      ) : (
        <OutsidePreviewDialogBody
          link={link}
          frameTimeoutMs={frameTimeoutMs}
          onCloseAutoFocus={returnFocus}
        />
      )}
    </Dialog>
  );
}
