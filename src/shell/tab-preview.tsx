/**
 * Owner 2026-11-19: hovering an open tab shows a card with a preview of what it holds and its
 * whole name, since every tab is one width and a long title is cut short (`tab-widths.ts`).
 *
 * The preview is the one Home's and the explorer's cards draw, loaded only while the card is
 * open: a diagram's or component's compiled drawing, a Markdown document's first picture or
 * lines, an Image asset's picture, and the kind's glyph for anything else. Visual only — the
 * tab itself already carries the whole title for assistive technology.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
  Text,
} from "@elabs-ai/components-ui";
import { DiagramCardPreview } from "../home/diagram-card-preview";
import { CoverFrame, CoverPlaceholder } from "../home/landing-parts";
import { DocumentPreviewCover } from "../explorer/explorer-card-preview";
import { assetKind } from "../managed/asset-kinds";
import type { DocumentKind } from "../managed/guards";
import type { FolderListing } from "../managed/library-collections";
import {
  pictureKey,
  readManagedDocument,
  useManagedCover,
} from "../managed/use-managed-compiled";
import { passEscapeThrough } from "./layer-stack";

/** An open dialog or menu, above which the tab's card never opens. */
const OPEN_OVERLAY =
  '[role="dialog"][data-state="open"],[role="alertdialog"][data-state="open"],[role="menu"][data-state="open"]';

/** A managed tab's drawing: compiled once the card opens. */
function DrawingPreview({ id, title }: { id: string; title: string }) {
  const cover = useManagedCover(id, true);
  return (
    <DiagramCardPreview
      compact
      compiled={cover.status === "ready" ? cover.compiled : null}
      title={title}
      identity={cover.document ? pictureKey(cover.document) : `${id}:loading`}
      loading={cover.status === "loading"}
    />
  );
}

/** A managed Markdown document's or Image asset's cover: its listing is read first. */
function PagePreview({ id, kind }: { id: string; kind: DocumentKind }) {
  const [listing, setListing] = useState<FolderListing | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    readManagedDocument(id, controller.signal).then(
      (doc) => {
        if (!controller.signal.aborted) setListing(doc);
      },
      () => {},
    );
    return () => controller.abort();
  }, [id]);
  return listing ? (
    <DocumentPreviewCover listing={listing} compact />
  ) : (
    <GlyphPreview kind={kind} />
  );
}

function GlyphPreview({ kind }: { kind: DocumentKind }) {
  const { icon, label } = assetKind(kind);
  return (
    <CoverFrame compact>
      <CoverPlaceholder icon={icon} label={label} compact />
    </CoverFrame>
  );
}

/** What the card draws above the name, by the tab's kind. */
function Preview({
  documentId,
  kind,
  title,
}: {
  documentId: string;
  kind: DocumentKind;
  title: string;
}) {
  if (assetKind(kind).opensInDiagramEditor)
    return <DrawingPreview id={documentId} title={title} />;
  if (kind === "doc" || kind === "image")
    return <PagePreview id={documentId} kind={kind} />;
  return <GlyphPreview kind={kind} />;
}

export interface TabPreviewProps {
  /** The tab's whole title. */
  title: string;
  /** Under the title: where it lives (a folder trail or a file path), if anything. */
  location?: string;
  /** A managed document's id: a preview is drawn. Home and local files show the name alone. */
  documentId?: string | null;
  /** The managed document's kind, as far as it is known (a diagram until then). */
  kind?: DocumentKind;
  children: ReactNode;
}

/** The tab (`children`), with its preview card on hover or keyboard focus. */
export function TabPreview({
  title,
  location,
  documentId,
  kind = "diagram",
  children,
}: TabPreviewProps) {
  const [open, setOpen] = useState(false);
  // A press on the tab (select, close, middle click) keeps the card shut until the pointer
  // leaves: Radix's open timer, started as the pointer arrived, would open it after the click.
  const pressed = useRef(false);
  return (
    <HoverCard
      openDelay={400}
      closeDelay={80}
      open={open}
      // The card never opens over an open dialog or menu (the close confirmation, More).
      onOpenChange={(next) =>
        setOpen(
          next && !pressed.current && !document.querySelector(OPEN_OVERLAY),
        )
      }
    >
      <HoverCardTrigger
        asChild
        // Opening a document hands focus to its tab (focus.ts); only keyboard focus (or a
        // pointer resting on the tab) opens the card. A cancelled event skips Radix's handler.
        onFocus={(event) => {
          if (!event.currentTarget.matches(":focus-visible"))
            event.preventDefault();
        }}
        // A click selects or closes the tab: the card goes, and stays shut until the pointer
        // leaves.
        onPointerDown={() => {
          pressed.current = true;
          setOpen(false);
        }}
        onPointerLeave={() => {
          pressed.current = false;
        }}
      >
        {children}
      </HoverCardTrigger>
      {open
        ? createPortal(
            <div className="pointer-events-none">
              <HoverCardContent
                aria-hidden="true"
                side="bottom"
                align="start"
                sideOffset={6}
                collisionPadding={12}
                data-slot="document-tab-preview"
                onEscapeKeyDown={passEscapeThrough}
                className="pointer-events-none w-72 overflow-hidden p-0"
              >
                {documentId ? (
                  <div data-slot="document-tab-preview-cover">
                    <Preview
                      documentId={documentId}
                      kind={kind}
                      title={title}
                    />
                  </div>
                ) : null}
                <div className="flex min-w-0 flex-col gap-0.5 px-3 py-2">
                  <Text
                    as="span"
                    variant="caption"
                    data-slot="document-tab-preview-title"
                    className="font-medium break-words"
                  >
                    {title}
                  </Text>
                  {location ? (
                    <Text
                      as="span"
                      variant="meta"
                      tone="muted"
                      className="break-words"
                      translate="no"
                    >
                      {location}
                    </Text>
                  ) : null}
                </div>
              </HoverCardContent>
            </div>,
            document.body,
          )
        : null}
    </HoverCard>
  );
}
