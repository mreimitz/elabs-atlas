/**
 * DG-161: a framed picture, drawn the same in the editor, the preview, the published view and
 * the PDF: the window of its crop, its width and alignment (`framing.ts`), and its caption.
 * The picture's intrinsic ratio comes from `ratio` when the caller knows it (a drawn figure)
 * or from the loaded image otherwise, so a crop window keeps the right height.
 *
 * DG-177: its own title and description stand above it and its caption is the reference's
 * footer, as every document reference shows them (`reference-text.tsx`).
 *
 * Owner request 2026-10-19: a shape (`aspect`) gives the picture a box of that shape, as wide
 * as it would be drawn; the picture covers it or fits in it whole (`fit`). With a width or full
 * alignment the shape fills that width, so a picture can fill its column at a chosen shape.
 */
import { cn, Text } from "@elabs-ai/components-ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  figureSizeKey,
  rememberFigureSize,
  rememberedFigureSize,
} from "../document-web/figure-size-memory";
import { useWebBlock } from "../document-web/web-block-context";
import { figureMarks, useFigureNumber } from "../document-web/figure-numbers";
import { useFigureDisplay } from "./figure-display";
import {
  WebFigureCaption,
  WebFigureExpand,
  WebFigureFrame,
  WebFigurePlaceholder,
  pictureBox,
  reservedBox,
  useFigureBox,
} from "./web-figure-frame";
import {
  IllustrationOrImage,
  type IllustrationSlots,
} from "../../illustration/inline";
import {
  cardFrameProps,
  frameStyles,
  pictureFills,
  type Framing,
} from "./framing";
import { ReferenceFooter, ReferenceHeading } from "./reference-text";
import {
  FIGURE_ROOT_CLASS,
  FigureExpandControl,
  figureRootProps,
  usePagedPictureMark,
  usePictureFigure,
} from "./figure-lightbox";

type FramedPictureProps = Parameters<typeof PageFramedPicture>[0];

/**
 * DG-374: in the Web presentation (a Web block, not on paper) a picture is drawn in the Web
 * figure frame (`web-figure-frame.tsx`); everywhere else (the Pages view, the PDF, the visual
 * editor) as before.
 */
export function FramedPicture(props: FramedPictureProps) {
  const web = useWebBlock();
  const paper = useFigureDisplay().paper === true;
  return web && !paper ? (
    <WebFramedPicture {...props} />
  ) : (
    <PageFramedPicture {...props} />
  );
}

function WebFramedPicture({
  src,
  alt,
  framing,
  ratio,
  caption,
  title,
  description,
  width,
  height,
  className,
  pictureClassName,
  slots,
  at,
  href,
  children,
  sizeRef,
  pending: unread = false,
}: FramedPictureProps) {
  const web = useWebBlock();
  const display = useFigureDisplay();
  const ref = useRef<HTMLElement>(null);
  const [loaded, setLoaded] = useState<number | null>(null);
  const [natural, setNatural] = useState<{
    width: number;
    height: number;
  } | null>(width && height ? { width, height } : null);
  const figure = usePictureFigure(at, {
    src,
    alt,
    slots,
    title,
    caption,
    href,
  });
  // A top-level picture the author did not size takes its size class (its block's `size`).
  const own = Boolean(web?.size);
  // DG-374: the picture's size is remembered under the reference as written, so a repeat visit
  // reserves its drawn box before the references answer and before the picture loads.
  const sizeKey = sizeRef
    ? figureSizeKey({ ref: sizeRef, audience: display.audience })
    : null;
  const box = useFigureBox(ref, {
    directive: "image",
    natural: unread ? null : natural,
    sizeKey,
    own,
    pending: unread || (loaded === null && natural === null),
  });
  // A gallery's item takes no size class of its own: its natural size is remembered here and
  // given to the picture (its ratio holds its height until it loads) or to its placeholder.
  const known = !own && sizeKey ? rememberedFigureSize(sizeKey) : null;
  // DG-374 fix round 3: an item drawn at its own width (no crop, shape or fill) is as wide as
  // its picture, at most its cell; until the picture loads it has no width of its own (`w-auto`
  // overrides the width attribute), so the known width holds the box it will be drawn at.
  const ownWidth = !framing.crop && !framing.aspect && !pictureFills(framing);
  const intrinsic = width && height ? { width, height } : known;
  const holdWidth =
    !own && ownWidth && intrinsic && loaded === null
      ? `${intrinsic.width}px`
      : undefined;
  useEffect(() => {
    if (!own && !unread && sizeKey && natural)
      rememberFigureSize(sizeKey, natural);
  }, [own, unread, sizeKey, natural]);
  const gallery = web?.role === "gallery" ? web.block : undefined;
  const number = useFigureNumber(
    ref,
    {
      directive: "image",
      caption: caption ? "caption" : null,
      title: title ?? null,
    },
    gallery,
  );
  const styles = frameStyles(framing, ratio ?? loaded, { ownSize: true });
  const onLoad = (drawn: number | null) => {
    if (drawn) setLoaded(drawn);
    const img = ref.current?.querySelector("img");
    if (img?.naturalWidth && img.naturalHeight)
      setNatural({ width: img.naturalWidth, height: img.naturalHeight });
  };
  return (
    <figure
      ref={ref}
      data-slot="framed-picture"
      data-web-figure=""
      // A gallery's item is listed with its gallery (`GalleryBlock`).
      {...(gallery ? {} : figureMarks(number.label, caption || title))}
      data-align={own ? undefined : framing.align}
      data-cropped={framing.crop ? "true" : undefined}
      data-aspect={framing.aspect}
      data-fit={framing.aspect ? (framing.fit ?? "cover") : undefined}
      className={cn("m-0 flex min-w-0 max-w-full flex-col gap-2", className)}
    >
      <ReferenceHeading description={description} />
      <WebFigureFrame
        track={box.track}
        controls={<WebFigureExpand figure={figure} />}
        rootProps={figureRootProps(figure)}
      >
        {unread ? (
          <WebFigurePlaceholder
            style={
              own
                ? reservedBox(box, "image")
                : {
                    width: known && ownWidth ? `${known.width}px` : "100%",
                    maxWidth: "100%",
                    aspectRatio: known
                      ? `${known.width} / ${known.height}`
                      : "3 / 2",
                  }
            }
            title={title || alt || undefined}
            kind="Image"
            busy
          />
        ) : (
          <div
            data-slot="framed-picture-window"
            className={cn("max-w-full", framing.crop && "rounded-md border")}
            style={
              own
                ? box.sized || !box.reserved
                  ? pictureBox(box)
                  : reservedBox(box, "image")
                : { ...styles.box, ...styles.window }
            }
          >
            <IllustrationOrImage
              src={src}
              alt={alt}
              width={width ?? known?.width}
              height={height ?? known?.height}
              slots={slots}
              onImageLoad={onLoad}
              onRatio={onLoad}
              className={cn(
                "block h-auto max-w-full",
                !framing.crop &&
                  ((own ? box.sized || box.reserved : pictureFills(framing))
                    ? "w-full"
                    : "w-auto"),
                pictureClassName,
              )}
              style={
                own
                  ? undefined
                  : holdWidth
                    ? { ...styles.picture, width: holdWidth }
                    : styles.picture
              }
            />
          </div>
        )}
      </WebFigureFrame>
      <WebFigureCaption label={number.label}>
        {caption || title || null}
      </WebFigureCaption>
      {children}
    </figure>
  );
}

function PageFramedPicture({
  src,
  alt,
  framing,
  ratio,
  caption,
  title,
  description,
  width,
  height,
  className,
  pictureClassName,
  slots,
  at,
  href,
  children,
}: {
  src: string;
  alt: string;
  framing: Framing;
  /** The picture's intrinsic width / height when known. */
  ratio?: number | null;
  caption?: ReactNode;
  /** DG-177: the reference's own title and description, drawn above the picture. */
  title?: string;
  description?: string;
  /**
   * DG-374: the picture's reference as written (`asset:<id>`, `ws/<id>`), the key of its
   * remembered size in the Web presentation.
   */
  sizeRef?: string;
  /** DG-374: its references have not answered yet: the Web frame holds its reserved box. */
  pending?: boolean;
  width?: number;
  height?: number;
  className?: string;
  pictureClassName?: string;
  /** DG-170: `::image{label icon accent highlight}`, applied when the source is a contract SVG. */
  slots?: IllustrationSlots;
  /** DG-251: where the picture starts in the text, which makes it a Web figure. */
  at?: number;
  /** The picture's own page (the lightbox's "Open in Atlas"), when it is an Image asset. */
  href?: string | null;
  /** Drawn inside the box after the picture (a status note, a link). */
  children?: ReactNode;
}) {
  const [loaded, setLoaded] = useState<number | null>(null);
  const figure = usePictureFigure(at, {
    src,
    alt,
    slots,
    title,
    caption,
    href,
  });
  const mark = usePagedPictureMark(at, src);
  const styles = frameStyles(framing, ratio ?? loaded, { ownSize: true });
  return (
    <figure
      data-slot="framed-picture"
      data-align={framing.align}
      data-cropped={framing.crop ? "true" : undefined}
      data-aspect={framing.aspect}
      // The Pages view's static copy opens the picture from here (`paged-view.tsx`).
      data-picture-src={mark}
      data-fit={framing.aspect ? (framing.fit ?? "cover") : undefined}
      {...cardFrameProps(framing)}
      {...figureRootProps(figure)}
      className={cn(
        "m-0 flex min-w-0 max-w-full flex-col gap-2",
        framing.card && "atlas-card-frame",
        figure && FIGURE_ROOT_CLASS,
        className,
      )}
      style={styles.box}
    >
      <FigureExpandControl figure={figure} />
      <ReferenceHeading title={title} description={description} />
      <div
        data-slot="framed-picture-window"
        className={cn("max-w-full", framing.crop && "rounded-md border")}
        style={styles.window}
      >
        <IllustrationOrImage
          src={src}
          alt={alt}
          width={width}
          height={height}
          slots={slots}
          onImageLoad={setLoaded}
          onRatio={(drawn) => {
            if (drawn) setLoaded(drawn);
          }}
          className={cn(
            "block h-auto max-w-full",
            !framing.crop && !framing.card && "rounded-md",
            !framing.crop && (pictureFills(framing) ? "w-full" : "w-auto"),
            pictureClassName,
          )}
          style={styles.picture}
        />
      </div>
      <ReferenceFooter>{caption || null}</ReferenceFooter>
      {children}
    </figure>
  );
}

/**
 * DG-374: a framed `asset:` or `ws/` picture before the references answer. In the Web
 * presentation its frame, number and caption draw at once around its reserved box; everywhere
 * else it is the renderer's alt-text drawing, as before.
 */
export function PendingPicture(props: FramedPictureProps) {
  const web = useWebBlock();
  const paper = useFigureDisplay().paper === true;
  return web && !paper ? (
    <WebFramedPicture {...props} pending />
  ) : (
    <Text tone="muted">{props.alt || "Image reference"}</Text>
  );
}
