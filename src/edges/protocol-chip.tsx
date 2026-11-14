import { useCanvasPreview } from "../interaction/canvas-preview-context";
import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  Badge,
  Popover,
  PopoverAnchor,
  PopoverContent,
  cn,
} from "@elabs-ai/components-ui";
import { ArchMark } from "../nodes/arch-mark";
import { drillMarkIcon } from "../interaction/drill-refs";
import { detailsCardClass } from "../interaction/details-card-body";
import {
  DETAILS_CARD_MARGIN,
  DETAILS_CARD_OFFSET,
  DETAILS_CARD_WIDE_CLASS,
  DETAILS_CARD_WIDTH,
  detailsCardSide,
} from "../interaction/details-card-class";
import {
  CARD_CLOSE_DELAY_MS,
  CARD_OPEN_DELAY_MS,
} from "../interaction/interaction-store";
import type { DataFlowEdgeData } from "./data-flow-edge-data";
import { CLUSTER_CLASS } from "./edge-label-size";
import { SECURE_GLYPH } from "./edge-style";
import {
  protocolComponentDetails,
  protocolDetails,
  protocolSecurityLabel,
} from "./protocol-details";

// The card imports the diagram store; a static import from here re-opens the compile-text
// import cycle (compile-text → registry → edges → this chip → card → diagram-store →
// compile-text). Load it on first hover or focus.
const loadCard = () => import("../interaction/details-card");
const CardBody = lazy(() => loadCard().then((m) => ({ default: m.CardBody })));

/** The first control a keyboard reaches in the card; the inert preview is skipped. */
const firstControl = (root: HTMLElement | null) =>
  [
    ...(root?.querySelectorAll<HTMLElement>(
      "button, a[href], [tabindex='0']",
    ) ?? []),
  ].find((el) => !el.closest("[inert]"));

/** Mounts with the lazy card body: reports it ready, then gone, so a focus request made before then lands. */
function FocusWhenReady({
  onReady,
  onGone,
}: {
  onReady: () => void;
  onGone: () => void;
}) {
  const latest = useRef({ onReady, onGone });
  latest.current = { onReady, onGone };
  useEffect(() => {
    latest.current.onReady();
    return () => latest.current.onGone();
  }, []);
  return null;
}

/** Shared compact protocol content and referenced details for every diagram kind. */
export function ProtocolChip({
  data,
  badge,
}: {
  data: Pick<
    DataFlowEdgeData,
    | "protocol"
    | "protocolRef"
    | "protocolCatalog"
    | "protocolComponent"
    | "secure"
  >;
  /** Make the existing padded badge itself the hover/focus boundary. */
  badge?: { className?: string; style?: CSSProperties; prefix?: ReactNode };
}) {
  const preview = useCanvasPreview();
  const entry = data.protocolCatalog;
  const component = data.protocolComponent;
  const details = component
    ? protocolComponentDetails(component, entry, data.secure)
    : entry
      ? protocolDetails(entry, data.secure)
      : undefined;
  const [opener, setOpener] = useState<"pointer" | "keyboard" | null>(null);
  const trigger = useRef<HTMLSpanElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const closedByKeyboard = useRef(false);
  const restoringFocus = useRef(false);
  const pendingFocus = useRef(false);
  const bodyReady = useRef(false);
  const titleId = useId();
  const contentId = useId();
  const cancel = () => clearTimeout(timer.current);
  useEffect(() => () => clearTimeout(timer.current), []);
  // DG-285: beside the chip where the card fits whole, else under or over it, where there is
  // more room (a phone, or a chip as wide as the card). Read
  // when the card opens; the chip is mounted by then.
  const chipBox = opener ? trigger.current?.getBoundingClientRect() : undefined;
  const side =
    chipBox && details
      ? detailsCardSide(
          chipBox,
          detailsCardClass(details) === DETAILS_CARD_WIDE_CLASS
            ? DETAILS_CARD_WIDTH.wide
            : DETAILS_CARD_WIDTH.narrow,
          { width: window.innerWidth, height: window.innerHeight },
          DETAILS_CARD_OFFSET,
        )
      : "right";
  // Every close path (including a pointer card timing out in `leave`) drops a stale request.
  useEffect(() => {
    if (opener === null) {
      pendingFocus.current = false;
    }
  }, [opener]);
  const close = () => {
    cancel();
    closedByKeyboard.current = opener === "keyboard";
    pendingFocus.current = false;
    setOpener(null);
  };
  const leave = () => {
    cancel();
    timer.current = setTimeout(() => {
      if (
        !content.current?.contains(document.activeElement) &&
        document.activeElement !== trigger.current
      )
        setOpener((current) => (current === "pointer" ? null : current));
    }, CARD_CLOSE_DELAY_MS);
  };
  const SecureGlyph =
    data.secure && data.secure !== "none"
      ? SECURE_GLYPH[data.secure]
      : undefined;
  const security = protocolSecurityLabel(data.secure);
  const contents = (
    <>
      {entry || component ? (
        <ArchMark
          icon={
            entry?.icon ??
            (component
              ? drillMarkIcon({
                  componentIcon: component.icon,
                  componentKind: component.kind,
                })
              : undefined)
          }
          resolved
          size={12}
          aria-hidden="true"
          className="size-3 text-foreground"
        />
      ) : SecureGlyph ? (
        <SecureGlyph size={12} aria-hidden="true" className="text-foreground" />
      ) : null}
      {data.protocol ? <code>{data.protocol}</code> : null}
    </>
  );
  const protocol = (
    <span
      className={CLUSTER_CLASS.protocol}
      data-slot="edge-label-cluster-protocol"
    >
      {contents}
    </span>
  );
  const framedContents = badge ? (
    <>
      {badge.prefix}
      {protocol}
    </>
  ) : (
    contents
  );
  if (!entry && !component)
    return badge ? (
      <Badge
        variant="outline"
        className={cn(CLUSTER_CLASS.pill, badge.className)}
        style={badge.style}
      >
        {framedContents}
      </Badge>
    ) : (
      protocol
    );
  const Trigger = badge ? Badge : "span";
  return (
    <Popover
      open={opener !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <PopoverAnchor asChild>
        <Trigger
          {...(badge ? { variant: "outline" as const } : {})}
          style={badge?.style}
          ref={trigger}
          role="button"
          tabIndex={0}
          aria-haspopup="dialog"
          aria-expanded={opener !== null}
          aria-controls={opener !== null ? contentId : undefined}
          aria-label={`${data.protocol || component?.title || entry?.label}, ${component ? `${component.title} component diagram preview` : `${entry!.label} catalog details`}${security ? `, ${security}` : ""}`}
          className={cn(
            badge
              ? cn(CLUSTER_CLASS.pill, badge.className)
              : CLUSTER_CLASS.protocol,
            badge
              ? "cursor-pointer focus-ring"
              : "cursor-pointer rounded-sm focus-ring",
          )}
          data-slot={badge ? "badge" : "edge-label-cluster-protocol"}
          data-protocol-trigger=""
          data-protocol-ref={data.protocolRef}
          onMouseEnter={() => {
            if (preview) return;
            void loadCard();
            cancel();
            if (!opener)
              timer.current = setTimeout(() => {
                closedByKeyboard.current = false;
                setOpener("pointer");
              }, CARD_OPEN_DELAY_MS);
          }}
          onMouseLeave={leave}
          onFocus={() => {
            if (preview || restoringFocus.current) return;
            void loadCard();
            cancel();
            setOpener("keyboard");
          }}
          onBlur={(event) => {
            if (!content.current?.contains(event.relatedTarget)) close();
          }}
          onClick={(event) => {
            event.stopPropagation();
            cancel();
            setOpener("keyboard");
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              close();
            }
            if (event.key === "Tab" && !event.shiftKey && opener) {
              const next = firstControl(content.current);
              if (next) {
                event.preventDefault();
                next.focus();
              } else if (!bodyReady.current) {
                // The lazy card body has not loaded yet: hold focus here and move it on arrival.
                event.preventDefault();
                pendingFocus.current = true;
              }
            }
            if (["Enter", " ", "ArrowDown"].includes(event.key)) {
              event.preventDefault();
              event.stopPropagation();
              cancel();
              setOpener("keyboard");
              const next = firstControl(content.current);
              if (next) next.focus();
              else if (!bodyReady.current) pendingFocus.current = true;
            }
          }}
        >
          {framedContents}
        </Trigger>
      </PopoverAnchor>
      <PopoverContent
        ref={content}
        id={contentId}
        side={side}
        sideOffset={DETAILS_CARD_OFFSET}
        align={side === "right" ? "start" : "center"}
        collisionPadding={DETAILS_CARD_MARGIN}
        updatePositionStrategy="always"
        aria-labelledby={titleId}
        data-slot="details-card"
        data-protocol-ref={data.protocolRef}
        data-diagram-export="exclude"
        className={details ? detailsCardClass(details) : undefined}
        onMouseEnter={cancel}
        onMouseLeave={leave}
        onFocusCapture={() => {
          cancel();
          setOpener("keyboard");
        }}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (
            closedByKeyboard.current &&
            (document.activeElement === document.body ||
              content.current?.contains(document.activeElement))
          ) {
            restoringFocus.current = true;
            trigger.current?.focus({ preventScroll: true });
            restoringFocus.current = false;
          }
        }}
      >
        {details ? (
          <Suspense fallback={null}>
            <CardBody
              details={details}
              titleId={titleId}
              resolvedIcon
              largePreview
            />
            <FocusWhenReady
              onGone={() => {
                bodyReady.current = false;
              }}
              onReady={() => {
                bodyReady.current = true;
                if (!pendingFocus.current) return;
                pendingFocus.current = false;
                firstControl(content.current)?.focus();
              }}
            />
          </Suspense>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
