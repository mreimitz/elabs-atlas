import { useCanvasPreview } from "./canvas-preview-context";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Badge,
  Button,
  Heading,
  Text,
  StatusBadge,
  cn,
  type CustomStatus,
} from "@elabs-ai/components-ui";
import {
  CircleCheck,
  CircleDashed,
  CircleX,
  ExternalLink,
  TriangleAlert,
} from "lucide-react";
import {
  DocumentationReaderAction,
  type DocumentationTarget,
} from "../documentation/documentation-reader";
import { ArchMark } from "../nodes/arch-mark";
import { isLayerLink, SurfaceLink, surfaceLinkKind } from "./surface-link";
import { ElementLinksSection } from "./element-link-items";
import type { ArchNodeStatus } from "../nodes/arch-node-data";
import type { NodeDetails } from "./node-details";

// DG-183: the classes live in a leaf module, so an inline illustration's part card can share
// them without importing this body (which reaches the illustration module through ArchMark).
import {
  DETAILS_CARD_CLASS,
  DETAILS_CARD_WIDE_CLASS,
} from "./details-card-class";
export { DETAILS_CARD_CLASS, DETAILS_CARD_WIDE_CLASS };

export const detailsCardClass = (details: NodeDetails) =>
  details.componentPath ? DETAILS_CARD_WIDE_CLASS : DETAILS_CARD_CLASS;

/** The card's strings, in one place (`conventions/i18n-strings`). */
const CARD_LABELS = {
  docs: "Open docs",
  catalog: "View in catalog",
  diagram: "Open diagram",
  unverified: "Link not checked yet",
  more: "More",
  less: "Less",
  newTab: "(opens in a new tab)",
} as const;

const STATUS_BADGE: Record<ArchNodeStatus, CustomStatus> = {
  ok: { label: "Healthy", tone: "success", icon: CircleCheck },
  degraded: { label: "Degraded", tone: "warning", icon: TriangleAlert },
  down: { label: "Down", tone: "destructive", icon: CircleX },
  planned: { label: "Planned", tone: "neutral", icon: CircleDashed },
};

/** The clamp each length gets; a literal per class, so Tailwind sees both. */
const CLAMP = { 1: "line-clamp-1", 3: "line-clamp-3" } as const;

function CardDescription({
  text,
  lines = 3,
}: {
  text: string;
  /** DG-285: a referenced diagram's purpose is one line; every other card keeps three. */
  lines?: keyof typeof CLAMP;
}) {
  const [expanded, setExpanded] = useState(false);
  const [long, setLong] = useState(false);
  const body = useRef<HTMLParagraphElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const element = body.current;
    if (!element) return;
    const measure = () => {
      const lineHeight = Number.parseFloat(
        getComputedStyle(element).lineHeight,
      );
      const overflowing = element.scrollHeight > lineHeight * lines + 1;
      // A live catalog update may remove More while it owns keyboard focus.
      if (!overflowing && document.activeElement === toggle.current) {
        element.focus({ preventScroll: true });
      }
      setLong(overflowing);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text, lines]);
  return (
    <div
      className="flex flex-col items-start gap-1"
      data-slot="details-card-description"
    >
      <Text
        ref={body}
        tabIndex={-1}
        id={id}
        className={cn(
          "break-words whitespace-pre-line focus-ring",
          !expanded && CLAMP[lines],
        )}
      >
        {text}
      </Text>
      {long ? (
        <Button
          ref={toggle}
          variant="link"
          size="sm"
          className="px-0"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? CARD_LABELS.less : CARD_LABELS.more}
        </Button>
      ) : null}
    </div>
  );
}

/** Shared presentation, independent of authoring state and diagram compilation. */
export function DetailsCardBody({
  details,
  titleId,
  documentationTarget,
  catalogHref,
  preview,
  diagramLink,
  usedIn,
  docsSection,
  resolvedIcon = false,
  hint,
  descriptionOverride,
  reference,
}: {
  details: NodeDetails;
  titleId: string;
  documentationTarget?: DocumentationTarget;
  catalogHref?: string;
  preview?: ReactNode;
  diagramLink?: ReactNode;
  /** Hosted "Used in" lines of a workspace component (DG-143). */
  usedIn?: ReactNode;
  /**
   * DG-147: the hosted action that opens the section the node's own `docs` links to
   * (`details.docsSection`), drawn where "Open docs" is. Never in an embedded preview.
   */
  docsSection?: ReactNode;
  resolvedIcon?: boolean;
  hint?: string;
  /**
   * DG-138 step 7: shown in place of the description (a document's override of an element's
   * description, already drawn as safe Markdown). Absent: the description as always.
   */
  descriptionOverride?: ReactNode;
  /**
   * DG-285: a referenced diagram's popup (RS-24, "Referenced-diagram popup"). The header adds
   * where the diagram lives, the fitted preview comes before a one-line purpose, and the
   * diagram's actions and its technical details close the card. Absent: the card as always.
   */
  reference?: {
    scope?: ReactNode;
    actions?: ReactNode;
    technical?: ReactNode;
  };
}) {
  const previewOnly = useCanvasPreview();
  const description =
    descriptionOverride !== undefined ? (
      <div
        className="flex min-w-0 flex-col gap-2"
        data-slot="details-card-description"
      >
        {descriptionOverride}
      </div>
    ) : details.description ? (
      <CardDescription text={details.description} lines={reference ? 1 : 3} />
    ) : null;
  return (
    <>
      <div
        data-slot="details-card-header"
        className="flex items-start gap-3 border-b border-border pb-3"
      >
        <ArchMark icon={details.icon} size={24} resolved={resolvedIcon} />
        <div className="flex min-w-0 flex-col">
          <Text variant="eyebrow" tone="muted" as="span">
            {details.eyebrow}
          </Text>
          <Heading
            level={2}
            size="subtitle"
            id={titleId}
            className="break-words"
          >
            {details.name}
          </Heading>
          {details.product || details.subtitle ? (
            <Text variant="meta" tone="muted" as="span" className="break-words">
              {details.product ?? details.subtitle}
            </Text>
          ) : null}
          {reference?.scope}
        </div>
      </div>
      {details.componentState === "draft" ? (
        <Badge variant="outline" className="self-start">
          Draft component
        </Badge>
      ) : null}
      {reference ? preview : description}
      {reference ? description : null}
      {!previewOnly && (details.documentation || documentationTarget) ? (
        <div className="self-start">
          <DocumentationReaderAction
            title={details.name}
            documentation={details.documentation}
            target={documentationTarget}
          />
        </div>
      ) : null}
      {reference ? null : preview}
      {details.status ? (
        <StatusBadge
          status={STATUS_BADGE[details.status]}
          size="sm"
          className="self-start"
        />
      ) : null}
      {details.badges.length ? (
        <div className="flex flex-wrap gap-1">
          {details.badges.map((badge) => (
            <Badge key={badge} variant="outline">
              {badge}
            </Badge>
          ))}
        </div>
      ) : null}
      {details.docs && !previewOnly ? (
        <div className="flex flex-col items-start">
          {isLayerLink(details.docs) ? (
            // DG-283: an Atlas address opens its Atlas tab in this window; an outside one a
            // browser tab. Both carry the link layer's icon and card. The published view keeps
            // the button below (`isLayerLink` is false there).
            <SurfaceLink href={details.docs} className="text-meta">
              {CARD_LABELS.docs}
              {surfaceLinkKind(details.docs) === "atlas" ? null : (
                <span className="sr-only">{CARD_LABELS.newTab}</span>
              )}
            </SurfaceLink>
          ) : (
            <Button asChild variant="link" size="sm" className="px-0">
              <a href={details.docs} target="_blank" rel="noopener noreferrer">
                <ExternalLink aria-hidden="true" />
                {CARD_LABELS.docs}
                <span className="sr-only">{CARD_LABELS.newTab}</span>
              </a>
            </Button>
          )}
          {details.docsUnverified ? (
            <Text variant="meta" tone="muted">
              {CARD_LABELS.unverified}
            </Text>
          ) : null}
        </div>
      ) : null}
      {docsSection && !previewOnly ? (
        <div className="flex flex-col items-start">{docsSection}</div>
      ) : null}
      {/* DG-286: the node's links (§8.2), under its docs; never in an embedded preview. */}
      {details.links?.length && !previewOnly ? (
        <ElementLinksSection links={details.links} />
      ) : null}
      {catalogHref ? (
        <Button asChild variant="link" size="sm" className="self-start px-0">
          <a href={catalogHref}>{CARD_LABELS.catalog}</a>
        </Button>
      ) : null}
      {diagramLink}
      {hint ? (
        <Text variant="meta" tone="muted" data-slot="details-card-hint">
          {hint}
        </Text>
      ) : null}
      {usedIn}
      {reference?.actions}
      {reference?.technical}
    </>
  );
}
