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
import { cn } from "@elabs-ai/components-ui";
import { useState, type ReactNode } from "react";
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

export function FramedPicture({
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
