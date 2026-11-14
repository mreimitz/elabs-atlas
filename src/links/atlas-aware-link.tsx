/**
 * DG-283: the one link every Atlas surface draws (owner decisions 2026-10-31).
 *
 * `AtlasAwareLink` is brand-ui's `ProseLink` with the link layer around it:
 *
 * - The icon in front (`LinkIcon`): a globe for an outside link, the target's type icon for an
 *   Atlas link. Decorative, so the accessible name stays the link text. DG-311: a link that
 *   already stands beside its target's own picture (a product's logo, a gallery tile's image)
 *   passes `withoutIcon`, so the picture stays the only icon; the card and the click are the same.
 * - The click: an Atlas link (a full Atlas address or a hash route) navigates in this window on a
 *   plain click, and Ctrl/Cmd/Shift/Alt or middle click stay the browser's (a new tab). An outside
 *   link opens a new browser tab with `rel="noopener noreferrer"`. The `href` is always the full
 *   authored address.
 * - The card: hovering the link, or focusing it from the keyboard, opens a card with the target's
 *   details and two quiet buttons, Preview (the large modal) and Open (exactly a click). Escape
 *   closes it; Tab from the link moves into the buttons, Shift+Tab from the first goes back to the
 *   link and Tab from the last goes on to what follows the link.
 *
 * The card is brand-ui's `Popover`, opened by hover and focus here, not `HoverCard`: Radix
 * HoverCard takes every tabbable element in its content out of the Tab order, so its buttons could
 * not be reached from the keyboard.
 *
 * A plain link (`mailto:`, an in-page anchor such as a footnote, a same-origin file) is the
 * unchanged `ProseLink`: no icon and no card.
 *
 * `renderAtlasLinkPreview` is the brand Markdown renderer's `renderLinkPreview`: it turns the
 * renderer's `ProseLink` into this link, so a surface wires its Markdown with one prop.
 */
import {
  Button,
  Popover,
  PopoverAnchor,
  PopoverContent,
  ProseLink,
  Separator,
  mergeRefs,
  type ProseLinkProps,
} from "@elabs-ai/components-ui";
import type { LucideIcon } from "lucide-react";
import type { DocumentKind } from "../managed/guards";
import {
  Children,
  forwardRef,
  isValidElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type ForwardedRef,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { classifyLink, type ClassifiedLink } from "./classify-link";
import { AtlasLinkCard, OutsideLinkCard } from "./link-cards";
import { LinkIcon } from "./link-icon";
import { LINK_LABELS } from "./link-labels";
import { followAtlasLink, outsideLinkAttributes } from "./link-navigation";
import { OpenLinkButton } from "./link-open-button";
import { LinkPreviewDialog } from "./link-preview-dialog";

/** How long the pointer rests on a link before its card opens. */
export const CARD_OPEN_DELAY_MS = 500;
/** How long the card stays after the pointer or focus left the link and the card. */
export const CARD_CLOSE_DELAY_MS = 250;

export interface AtlasAwareLinkProps extends ProseLinkProps {
  /** Hover/focus delay before the card opens (tests pass 0). */
  cardOpenDelay?: number;
  /** Delay before the card closes once pointer and focus have left. */
  cardCloseDelay?: number;
  /**
   * DG-286: the icon a readable Atlas target shows in place of its kind's, for a link that opens
   * a part of it (a diagram's story, a document's section; the asset-kind registry's
   * `referenceIcon`). While the target is read, or when it is unavailable, the generic icon stays.
   */
  atlasIcon?: LucideIcon;
  /**
   * DG-338: the kind of a hosted document target the surface already read (a page whose resolve
   * names the asset), so the icon draws from it and the link reads nothing until its card opens.
   * `null`: the surface's read is still on its way; the generic Atlas icon shows meanwhile.
   */
  atlasKind?: DocumentKind | null;
  /** DG-311: no icon in front; the surface already shows the target's own picture beside it. */
  withoutIcon?: boolean;
}

type CardLink = Extract<ClassifiedLink, { kind: "atlas" | "outside" }>;

const TABBABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The element the Tab key reaches after `from` in document order, skipping `skip`'s content. */
function nextTabbable(from: HTMLElement, skip: HTMLElement | null) {
  const all = Array.from(
    from.ownerDocument.querySelectorAll<HTMLElement>(TABBABLE),
  ).filter((element) => !skip?.contains(element));
  const index = all.indexOf(from);
  return index >= 0 ? (all[index + 1] ?? null) : null;
}

/**
 * The icon and the link text's first word on one line: when the text wraps, the icon never
 * stays behind alone at the end of a line. The wrapper adds no text, so the accessible name is
 * the authored text exactly. Text that does not start with a word (an element) keeps the icon
 * as it is.
 */
export function IconWithText({
  icon,
  children,
}: {
  icon: ReactNode;
  children: ReactNode;
}) {
  const parts = Children.toArray(children);
  const first = parts[0];
  if (typeof first !== "string" && typeof first !== "number")
    return (
      <>
        {icon}
        {children}
      </>
    );
  const text = String(first);
  const word = /^\S*/.exec(text)?.[0] ?? "";
  return (
    <>
      <span data-slot="link-lead" className="whitespace-nowrap">
        {icon}
        {word}
      </span>
      {text.slice(word.length)}
      {parts.slice(1)}
    </>
  );
}

function LinkWithCard({
  link,
  forwardedRef,
  children,
  onClick,
  onPointerEnter,
  onPointerLeave,
  onPointerDown,
  onFocus,
  onBlur,
  onKeyDown,
  cardOpenDelay,
  cardCloseDelay,
  atlasIcon,
  atlasKind,
  withoutIcon,
  rest,
}: {
  link: CardLink;
  atlasIcon?: LucideIcon;
  atlasKind?: DocumentKind | null;
  withoutIcon?: boolean;
  forwardedRef: ForwardedRef<HTMLAnchorElement>;
  children: ReactNode;
  cardOpenDelay: number;
  cardCloseDelay: number;
  rest: Omit<
    ProseLinkProps,
    "href" | "children" | "external" | "target" | "rel"
  >;
} & Pick<
  ProseLinkProps,
  | "onClick"
  | "onPointerEnter"
  | "onPointerLeave"
  | "onPointerDown"
  | "onFocus"
  | "onBlur"
  | "onKeyDown"
>) {
  const [open, setOpen] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [name, setName] = useState("");
  const anchorRef = useRef<HTMLAnchorElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const openTimer = useRef<number | undefined>(undefined);
  const closeTimer = useRef<number | undefined>(undefined);
  /** Focus that follows a pointer press or a return from the card opens no card. */
  const quietFocus = useRef(false);

  const cancelOpen = useCallback(() => {
    window.clearTimeout(openTimer.current);
    openTimer.current = undefined;
  }, []);
  const cancelClose = useCallback(() => {
    window.clearTimeout(closeTimer.current);
    closeTimer.current = undefined;
  }, []);
  useEffect(
    () => () => {
      cancelOpen();
      cancelClose();
    },
    [cancelOpen, cancelClose],
  );

  const show = useCallback(() => {
    cancelOpen();
    cancelClose();
    setName(anchorRef.current?.textContent?.trim() || link.href);
    setOpen(true);
  }, [cancelOpen, cancelClose, link.href]);
  const scheduleOpen = useCallback(() => {
    cancelClose();
    if (open || openTimer.current !== undefined) return;
    openTimer.current = window.setTimeout(show, cardOpenDelay);
  }, [cancelClose, open, show, cardOpenDelay]);
  const close = useCallback(() => {
    cancelOpen();
    cancelClose();
    setOpen(false);
  }, [cancelOpen, cancelClose]);
  const scheduleClose = useCallback(() => {
    cancelOpen();
    if (closeTimer.current !== undefined) return;
    closeTimer.current = window.setTimeout(close, cardCloseDelay);
  }, [cancelOpen, close, cardCloseDelay]);

  /** Back to the link without opening its card again. */
  const focusLink = useCallback(() => {
    quietFocus.current = true;
    anchorRef.current?.focus();
    quietFocus.current = false;
  }, []);

  const actions = () =>
    Array.from(
      contentRef.current?.querySelectorAll<HTMLElement>(
        '[data-slot="link-card-actions"] :is(a[href], button:not([disabled]))',
      ) ?? [],
    );

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    const followed =
      link.kind === "atlas"
        ? followAtlasLink(event, link)
        : !event.defaultPrevented;
    if (followed) close();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLAnchorElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented || !open) return;
    if (event.key === "Tab" && !event.shiftKey) {
      const first = actions()[0];
      if (!first) return;
      event.preventDefault();
      cancelClose();
      first.focus();
    }
  };

  const handleContentKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return;
    const list = actions();
    const index = list.indexOf(event.target as HTMLElement);
    if (index < 0) return;
    if (event.shiftKey && index === 0) {
      event.preventDefault();
      cancelClose();
      focusLink();
    } else if (!event.shiftKey && index === list.length - 1) {
      event.preventDefault();
      const anchor = anchorRef.current;
      const next = anchor ? nextTabbable(anchor, contentRef.current) : null;
      close();
      if (next) next.focus();
      else focusLink();
    }
  };

  const leftCard = (event: FocusEvent<HTMLElement>) => {
    const to = event.relatedTarget as Node | null;
    if (
      to &&
      (contentRef.current?.contains(to) || anchorRef.current?.contains(to))
    )
      return;
    scheduleClose();
  };

  return (
    <>
      <Popover open={open} onOpenChange={(next) => (next ? show() : close())}>
        <PopoverAnchor asChild>
          <ProseLink
            {...rest}
            ref={mergeRefs(anchorRef, forwardedRef)}
            href={link.href}
            {...(link.kind === "atlas"
              ? { external: false, target: undefined, rel: undefined }
              : { external: true, ...outsideLinkAttributes })}
            data-link-kind={link.kind}
            onClick={handleClick}
            onKeyDown={handleKeyDown}
            onPointerEnter={(event: PointerEvent<HTMLAnchorElement>) => {
              onPointerEnter?.(event);
              // A tap is a click; a card on touch would only be in the way.
              if (event.pointerType !== "touch") scheduleOpen();
            }}
            onPointerLeave={(event: PointerEvent<HTMLAnchorElement>) => {
              onPointerLeave?.(event);
              if (event.pointerType !== "touch") scheduleClose();
            }}
            onPointerDown={(event: PointerEvent<HTMLAnchorElement>) => {
              onPointerDown?.(event);
              quietFocus.current = true;
              cancelOpen();
            }}
            onFocus={(event: FocusEvent<HTMLAnchorElement>) => {
              onFocus?.(event);
              const quiet = quietFocus.current;
              quietFocus.current = false;
              if (!quiet) scheduleOpen();
              else cancelClose();
            }}
            onBlur={(event: FocusEvent<HTMLAnchorElement>) => {
              onBlur?.(event);
              quietFocus.current = false;
              leftCard(event);
            }}
          >
            {withoutIcon ? (
              children
            ) : (
              <IconWithText
                icon={
                  <LinkIcon
                    link={link}
                    atlasIcon={atlasIcon}
                    atlasKind={atlasKind}
                  />
                }
              >
                {children}
              </IconWithText>
            )}
          </ProseLink>
        </PopoverAnchor>
        <PopoverContent
          ref={contentRef}
          data-slot="link-hover-card"
          data-link-kind={link.kind}
          aria-label={LINK_LABELS.card(name)}
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="w-96 max-w-[calc(100vw-1rem)] p-2"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onEscapeKeyDown={() => {
            if (contentRef.current?.contains(document.activeElement))
              focusLink();
          }}
          onFocusOutside={(event) => {
            // Shift+Tab from the first button back onto the link keeps the card.
            if (anchorRef.current?.contains(event.target as Node))
              event.preventDefault();
          }}
          onPointerEnter={cancelClose}
          onPointerLeave={(event) => {
            if (event.pointerType !== "touch") scheduleClose();
          }}
          onFocus={cancelClose}
          onBlur={leftCard}
          onKeyDown={handleContentKeyDown}
        >
          {link.kind === "atlas" ? (
            <AtlasLinkCard target={link.target} />
          ) : (
            <OutsideLinkCard link={link} />
          )}
          <Separator className="-mx-2 w-auto" />
          <div
            data-slot="link-card-actions"
            className="flex justify-end gap-1 pt-2"
          >
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-slot="link-preview"
              aria-label={LINK_LABELS.previewOf(name)}
              onClick={() => {
                close();
                setPreviewing(true);
              }}
            >
              {LINK_LABELS.preview}
            </Button>
            <OpenLinkButton
              link={link}
              label={LINK_LABELS.openOf(name)}
              onFollowed={close}
            >
              {LINK_LABELS.open}
            </OpenLinkButton>
          </div>
        </PopoverContent>
      </Popover>
      {previewing ? (
        <LinkPreviewDialog
          link={link}
          onClose={() => setPreviewing(false)}
          onClosed={focusLink}
        />
      ) : null}
    </>
  );
}

export const AtlasAwareLink = forwardRef<
  HTMLAnchorElement,
  AtlasAwareLinkProps
>(function AtlasAwareLink(
  {
    href = "",
    children,
    external,
    target,
    rel,
    onClick,
    onPointerEnter,
    onPointerLeave,
    onPointerDown,
    onFocus,
    onBlur,
    onKeyDown,
    cardOpenDelay = CARD_OPEN_DELAY_MS,
    cardCloseDelay = CARD_CLOSE_DELAY_MS,
    atlasIcon,
    atlasKind,
    withoutIcon,
    ...rest
  },
  ref,
) {
  const link = useMemo(
    () =>
      classifyLink(
        href,
        typeof window === "undefined"
          ? { href: "", origin: "", pathname: "/" }
          : window.location,
      ),
    [href],
  );
  if (link.kind === "plain")
    return (
      <ProseLink
        {...rest}
        ref={ref}
        href={href}
        // ProseLink spreads its props after its own `target`/`rel` for an http(s) address, so an
        // explicit `undefined` would remove the new tab a same-origin file link keeps.
        {...(external === undefined ? {} : { external })}
        {...(target === undefined ? {} : { target })}
        {...(rel === undefined ? {} : { rel })}
        onClick={onClick}
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
        onPointerDown={onPointerDown}
        onFocus={onFocus}
        onBlur={onBlur}
        onKeyDown={onKeyDown}
      >
        {children}
      </ProseLink>
    );
  return (
    <LinkWithCard
      link={link}
      forwardedRef={ref}
      rest={rest}
      onClick={onClick}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onPointerDown={onPointerDown}
      onFocus={onFocus}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
      cardOpenDelay={cardOpenDelay}
      cardCloseDelay={cardCloseDelay}
      atlasIcon={atlasIcon}
      atlasKind={atlasKind}
      withoutIcon={withoutIcon}
    >
      {children}
    </LinkWithCard>
  );
});

/**
 * The brand Markdown renderer's `renderLinkPreview(href, anchor)`: `anchor` is the renderer's
 * `ProseLink`; its props (href, text, attributes) become an `AtlasAwareLink`. A plain link keeps
 * the renderer's anchor.
 */
export function renderAtlasLinkPreview(
  href: string,
  anchor: ReactNode,
): ReactNode {
  if (!isValidElement<ProseLinkProps>(anchor)) return anchor;
  const props = anchor.props;
  const address = props.href ?? href;
  if (
    typeof window !== "undefined" &&
    classifyLink(address, window.location).kind === "plain"
  )
    return anchor;
  return <AtlasAwareLink {...props} href={address} />;
}
