/**
 * RS-15 / DG-170: draws a contract SVG inline, so the page's palette reaches it.
 *
 * - `InlineIllustration` takes the SVG text. It sanitises it (`sanitise.ts`), applies the
 *   `::image` slots, and builds the drawing node by node (`build-dom.ts`) inside its own `<svg>`;
 *   the seven tokens are custom properties on that root and nowhere else.
 * - `IllustrationOrImage` takes a URL. A plain SVG or a raster keeps the `<img>`; a contract SVG is
 *   swapped for the inline drawing once its text is read. The `<img>` is drawn hidden meanwhile,
 *   so layout does not jump; `data-illustration-pending` marks that window for the print wait.
 * DG-173: on screen the drawing plays its declared hover, keyboard stepping and story parts
 * (`../runtime`; its stylesheet is loaded by the app and viewer entries); in print it draws
 * the rest state. `onSvg` still hands out the live root.
 * DG-183: `figure` reads the text as a drawing inside an illustration file (the shared contract's
 * figure rules: its own SMIL animation and scoped stylesheet; no contract marker needed). On
 * screen the motion runtime (`../runtime/motion.ts`) plays `data-motion` and stops every motion
 * under reduced motion and in print; the print path draws the tree without its animation.
 * `parts` gives a part's title and documentation: hovering or stepping to it shows them in a
 * card, and its title is what is announced.
 * DG-474: `covered` says a live figure is drawn over this still (`../live/`): the still runtime
 * lets go (the live figure is the one focus stop and speaks for the parts), the drawing leaves
 * the accessibility tree, and the card follows `coveredPart`, the live figure's active part,
 * anchored on the still's part. The drawing itself is untouched: it shows again as it was.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  useSyncExternalStore,
} from "react";
import { artUrl } from "./art-source";
import { useDesignOverrides } from "../../catalog/design-overrides";
import { useContentArtwork } from "../../catalog/content-artwork";
import { buildChildren, rootAttributes } from "./build-dom";
import { iconArtUrl, iconTreeFromText } from "./icon-art";
import { IllustrationPartCard, type IllustrationPartInfo } from "./part-card";
import {
  hasMotion,
  ratioOf,
  sanitiseIllustration,
  scopeIds,
  stillTree,
  type IllustrationSlots,
  type SvgElement,
} from "./sanitise";
import { applySlots } from "./slots";
import { partLabel } from "../runtime/attach";
import { attachIllustrationMotion } from "../runtime/motion";
import { IllustrationStoryContext } from "../runtime/story-context";
import { useIllustrationRuntime } from "../runtime/use-illustration-runtime";
import {
  drawingProfile,
  resolveIllustrationTokens,
  resolvePrintTokens,
  tokenStyle,
  type IllustrationTokens,
} from "./tokens";
import { useContentTheme } from "../../themes/content-theme-context";

/** The id of the document design being printed; null on screen. */
export const IllustrationPrintContext = createContext<string | null>(null);

// ------------------------------------------------------------------ fetching

const textCache = new Map<string, Promise<string | null>>();

/** The text at `url` when it is an SVG, else null (a raster, an error). Cached by URL. */
export function fetchSvgText(url: string): Promise<string | null> {
  const hit = textCache.get(url);
  if (hit) return hit;
  const pending = (async () => {
    try {
      const response = await fetch(url, { credentials: "same-origin" });
      const type = response.headers.get("content-type") ?? "";
      if (!response.ok || !/svg/i.test(type)) {
        void response.body?.cancel();
        return null;
      }
      return await response.text();
    } catch {
      return null;
    }
  })();
  textCache.set(url, pending);
  void pending.then((text) => {
    if (text === null) textCache.delete(url);
  });
  return pending;
}

/** Whether the URL certainly is not an SVG, so no fetch is needed. */
export function isRasterUrl(src: string): boolean {
  if (src.startsWith("data:")) return !/^data:image\/svg/i.test(src);
  if (src.startsWith("blob:")) return false;
  return /\.(png|jpe?g|gif|webp|avif|bmp|ico)(?:[?#].*)?$/i.test(src);
}

function useSvgText(url: string | null): string | null | undefined {
  const [state, setState] = useState<{
    url: string | null;
    text: string | null | undefined;
  }>({ url, text: undefined });
  useEffect(() => {
    if (!url) return;
    let live = true;
    void fetchSvgText(url).then((text) => {
      if (live) setState({ url, text });
    });
    return () => {
      live = false;
    };
  }, [url]);
  if (!url) return null;
  return state.url === url ? state.text : undefined;
}

/** Whether the page's theme (`data-theme` on the root element) is a dark one. */
function subscribeTheme(notify: () => void): () => void {
  if (
    typeof MutationObserver === "undefined" ||
    typeof document === "undefined"
  )
    return () => undefined;
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  return () => observer.disconnect();
}
const themeIsDark = () =>
  typeof document !== "undefined" &&
  /dark/i.test(document.documentElement.getAttribute("data-theme") ?? "");
function useDarkTheme(): boolean {
  return useSyncExternalStore(subscribeTheme, themeIsDark, () => false);
}

/** The sanitised icon drawing for the `icon` slot, or null until it is read. */
function useIconTree(name: string | undefined): SvgElement | null {
  const text = useSvgText(iconArtUrl(name));
  return useMemo(() => (text ? iconTreeFromText(text) : null), [text]);
}

// ------------------------------------------------------------------ inline drawing

export interface InlineIllustrationProps {
  growth?: import("../kind/stack-geometry").StackGrowth;
  /** The SVG text of a contract asset. A plain SVG draws nothing (`fallback`). */
  svg: string;
  slots?: IllustrationSlots;
  /** Accessible name; without it the drawing is decorative. */
  title?: string;
  /** A print design id (`plain`, `whitepaper`) to resolve the tokens for print. */
  design?: string;
  /** The diagram element this drawing stands for (`data-element-id`); the story runtime keys on it. */
  elementId?: string;
  className?: string;
  style?: CSSProperties;
  /** Called with the live root once built, and with null when it goes. */
  onSvg?: (svg: SVGSVGElement | null) => void;
  /** Called with width / height when the drawing is known. */
  onRatio?: (ratio: number | null) => void;
  /** Drawn when the text is not a contract SVG. */
  fallback?: ReactNode;
  /**
   * DG-183: a drawing inside an illustration file. The text must pass the shared SVG contract in
   * figure mode (else `fallback`); it may animate (SMIL, its scoped stylesheet).
   */
  figure?: boolean;
  /** DG-183: title and documentation (Markdown) per `data-part` id, shown in the part's card. */
  parts?: Readonly<Record<string, IllustrationPartInfo>>;
  /** DG-474: a live figure is drawn over this still: no still runtime, no accessible drawing. */
  covered?: boolean;
  /** DG-474: while `covered`, the live figure's active part id; its card shows. */
  coveredPart?: string | null;
  /** DG-474: called after the drawing's tokens are applied, and again when they change. */
  onTokens?: (tokens: IllustrationTokens, dark: boolean) => void;
}

/** How long a part's card stays after the pointer leaves the part (to reach the card). */
const CARD_GRACE_MS = 150;

export function InlineIllustration({
  growth,
  svg,
  slots,
  title,
  design,
  elementId,
  className,
  style,
  onSvg,
  onRatio,
  fallback = null,
  figure = false,
  parts,
  covered = false,
  coveredPart = null,
  onTokens,
}: InlineIllustrationProps) {
  const ref = useRef<SVGSVGElement>(null);
  const prefix = `ill${useId().replace(/[^A-Za-z0-9_-]/g, "")}-`;
  const dark = useDarkTheme();
  const printDesign = useContext(IllustrationPrintContext);
  const printId = design ?? printDesign;
  const iconTree = useIconTree(slots?.icon);

  const base = useMemo(
    () => sanitiseIllustration(svg, { figure }),
    [svg, figure],
  );
  const printing = printId !== null;
  const tree = useMemo(() => {
    if (!base) return null;
    const scoped = scopeIds(applySlots(base, slots, iconTree), prefix);
    // DG-183: print draws the rest state: no SMIL, no stylesheet.
    return printing ? stillTree(scoped) : scoped;
  }, [base, slots, iconTree, prefix, printing]);
  const ratio = tree ? ratioOf(tree) : null;
  // DG-471: a line figure is known by its tones (its file names its profile only in its sidecar).
  const profile = useMemo(() => drawingProfile(base), [base]);
  const contentTheme = useContentTheme();
  const tokens = useMemo(
    () =>
      printId !== null
        ? resolvePrintTokens(printId, profile, contentTheme)
        : resolveIllustrationTokens(dark, profile, contentTheme),
    [printId, dark, profile, contentTheme],
  );

  const onTokensRef = useRef(onTokens);
  onTokensRef.current = onTokens;
  useEffect(() => {
    onTokensRef.current?.(tokens, dark);
  }, [tokens, dark]);

  const onSvgRef = useRef(onSvg);
  onSvgRef.current = onSvg;
  const [live, setLive] = useState<SVGSVGElement | null>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || !tree) return;
    const attrs = rootAttributes(tree);
    for (const [name, value] of Object.entries(attrs))
      root.setAttribute(name, value);
    root.replaceChildren(...buildChildren(root.ownerDocument, tree));
    onSvgRef.current?.(root);
    setLive(root);
    return () => {
      for (const name of Object.keys(attrs)) root.removeAttribute(name);
      root.replaceChildren();
      onSvgRef.current?.(null);
      setLive(null);
    };
  }, [tree]);

  // DG-183: declared motion on screen only; the runtime stops it under reduced motion and print.
  // A layout effect, so the first frame already shows the draw-on's start, not the whole drawing.
  const moving = !printing && hasMotion(tree);
  useLayoutEffect(() => {
    if (!moving || !live || !tree) return;
    const motion = attachIllustrationMotion(live);
    return () => motion.dispose();
  }, [moving, live, tree]);

  // DG-173: hover, keyboard and story parts on screen; print keeps the rest state.
  // DG-474: under a live figure the still runtime lets go; the live figure has the keyboard.
  const interactive = printId === null && !covered && hasParts(tree);
  const [spoken, setSpoken] = useState("");
  const announce = useCallback((text: string) => setSpoken(text), []);
  // DG-183: the part's card and its announced title.
  const partsRef = useRef(parts);
  partsRef.current = parts;
  const infoOf = useCallback(
    (part: Element): IllustrationPartInfo | undefined => {
      const id = part.getAttribute("data-part");
      const info =
        id && partsRef.current && Object.hasOwn(partsRef.current, id)
          ? partsRef.current[id]
          : undefined;
      return info && (info.title?.trim() || info.documentation?.trim())
        ? info
        : undefined;
    },
    [],
  );
  const label = useCallback(
    (part: Element) => infoOf(part)?.title?.trim() || undefined,
    [infoOf],
  );
  const [card, setCard] = useState<Element | null>(null);
  const overCard = useRef(false);
  const activePart = useRef<Element | null>(null);
  const hide = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearHide = useCallback(() => {
    if (hide.current !== null) clearTimeout(hide.current);
    hide.current = null;
  }, []);
  /** The card follows the runtime's active part; it stays a moment so the pointer can reach it. */
  const onActive = useCallback(
    (part: Element | null) => {
      activePart.current = part;
      clearHide();
      if (part) setCard(part);
      else
        hide.current = setTimeout(() => {
          hide.current = null;
          if (!overCard.current && !activePart.current) setCard(null);
        }, CARD_GRACE_MS);
    },
    [clearHide],
  );
  useEffect(() => clearHide, [clearHide]);
  const runtime = useIllustrationRuntime(interactive ? live : null, {
    interactive,
    announce,
    label,
    onActive,
    growth,
  });
  // DG-474: under a live figure the card follows its active part, on the still's part.
  const liveCard =
    covered && coveredPart && live
      ? ([...live.querySelectorAll("[data-part]")].find(
          (part) => part.getAttribute("data-part") === coveredPart,
        ) ?? null)
      : null;
  const [dismissed, setDismissed] = useState<Element | null>(null);
  useEffect(() => setDismissed(null), [coveredPart]);
  const shownCard = covered ? (liveCard !== dismissed ? liveCard : null) : card;
  const cardInfo =
    (interactive || covered) && shownCard?.isConnected
      ? infoOf(shownCard)
      : undefined;
  const cardTitleId = useId();
  const storyParts = useContext(IllustrationStoryContext);
  const heldParts = elementId ? storyParts?.get(elementId) : undefined;
  useEffect(() => {
    runtime.highlight(heldParts ?? []);
    // Icon/slot resolution rebuilds the children while keeping the SVG root. DG-474: the
    // runtime attaches again when a live figure stops covering the still (`interactive`).
  }, [runtime, live, heldParts, tree, interactive]);

  const onRatioRef = useRef(onRatio);
  onRatioRef.current = onRatio;
  useEffect(() => {
    onRatioRef.current?.(ratio);
  }, [ratio]);

  if (!tree) return <>{fallback}</>;
  const declared = Number.parseFloat(tree.attrs.width ?? "");
  const drawing = (
    <svg
      ref={ref}
      xmlns="http://www.w3.org/2000/svg"
      data-atlas-illustration=""
      data-element-id={elementId}
      role={title && !interactive && !covered ? "img" : undefined}
      aria-label={covered ? undefined : title || undefined}
      aria-hidden={(title || interactive) && !covered ? undefined : true}
      focusable={interactive ? undefined : "false"}
      className={className}
      style={{
        display: "block",
        width: "100%",
        height: "auto",
        maxWidth: declared > 0 ? `${declared}px` : undefined,
        aspectRatio: ratio ? String(ratio) : undefined,
        ...tokenStyle(tokens, slots?.accent),
        ...style,
      }}
    />
  );
  // One shape whatever the state, so the drawing's root survives a live figure coming and going.
  return (
    <>
      {drawing}
      {interactive ? (
        <span aria-live="polite" className="sr-only">
          {spoken}
        </span>
      ) : null}
      {shownCard && cardInfo ? (
        <IllustrationPartCard
          part={shownCard}
          info={cardInfo}
          label={partLabel(shownCard)}
          titleId={cardTitleId}
          onPointerEnter={() => {
            overCard.current = true;
            clearHide();
          }}
          onPointerLeave={() => {
            overCard.current = false;
            onActive(activePart.current);
          }}
          onDismiss={() => {
            overCard.current = false;
            clearHide();
            if (covered) setDismissed(shownCard);
            else setCard(null);
          }}
        />
      ) : null}
    </>
  );
}

/** Whether the drawing has a part the runtime can play or step to. */
function hasParts(tree: SvgElement | null): boolean {
  if (!tree) return false;
  const stack: SvgElement[] = [tree];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.attrs["data-part"] !== undefined) return true;
    for (const child of node.children)
      if (typeof child !== "string") stack.push(child);
  }
  return false;
}

// ------------------------------------------------------------------ url or image

export interface IllustrationOrImageProps {
  src: string;
  alt: string;
  slots?: IllustrationSlots;
  width?: number;
  height?: number;
  className?: string;
  style?: CSSProperties;
  /** `<img loading>` for the picture path. */
  loading?: "lazy" | "eager";
  /** `<img onLoad>` for the picture path. */
  onImageLoad?: (ratio: number) => void;
  /** Width / height of the inline drawing, when that path is taken. */
  onRatio?: (ratio: number | null) => void;
  onSvg?: (svg: SVGSVGElement | null) => void;
}

/**
 * A picture from a URL: a contract SVG is drawn inline, anything else (a raster, a plain SVG, a
 * failed read) stays an `<img>`.
 */
export function IllustrationOrImage({
  src,
  alt,
  slots,
  width,
  height,
  className,
  style,
  loading,
  onImageLoad,
  onRatio,
  onSvg,
}: IllustrationOrImageProps) {
  const skip = isRasterUrl(src);
  const text = useSvgText(skip ? null : src);
  const contract = useMemo(
    () => (text ? sanitiseIllustration(text) !== null : false),
    [text],
  );
  if (text && contract) {
    return (
      <InlineIllustration
        svg={text}
        slots={slots}
        title={alt}
        className={className}
        style={style}
        onRatio={onRatio}
        onSvg={onSvg}
      />
    );
  }
  const undecided = !skip && text === undefined;
  return (
    <img
      src={src}
      alt={alt}
      width={width}
      height={height}
      loading={loading}
      decoding="async"
      data-illustration-pending={undecided ? "" : undefined}
      onLoad={(event) => {
        const img = event.currentTarget;
        if (img.naturalWidth && img.naturalHeight)
          onImageLoad?.(img.naturalWidth / img.naturalHeight);
      }}
      className={className}
      style={undecided ? { ...style, visibility: "hidden" } : style}
    />
  );
}

// ------------------------------------------------------------------ art marks

/**
 * DG-172: the drawing an `art:` reference names, at `size` pixels square, or `fallback` while it
 * loads, when it is malformed, or when it is not a contract drawing (and in the offline viewer,
 * which cannot fetch it). `elementId` is the tile or node it stands for.
 */
export function ArtMark({
  art,
  size,
  fallback,
  className,
  elementId,
  onSvg,
}: {
  art: string;
  size: number;
  fallback: ReactNode;
  className?: string;
  elementId?: string;
  onSvg?: (svg: SVGSVGElement | null) => void;
}) {
  // DG-178: a design piece's picture follows the tenant's changes (replaced, added, retired).
  useDesignOverrides();
  // DG-569: through the content's own design artwork first.
  const own = useContentArtwork();
  const text = useSvgText(artUrl(art, own));
  const ok = useMemo(
    () => (text ? sanitiseIllustration(text) !== null : false),
    [text],
  );
  if (!text || !ok) return <>{fallback}</>;
  return (
    <InlineIllustration
      svg={text}
      className={className}
      elementId={elementId}
      onSvg={onSvg}
      style={{ width: size, height: size }}
      fallback={fallback}
    />
  );
}
