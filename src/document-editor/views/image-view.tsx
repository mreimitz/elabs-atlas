/**
 * DG-158: a Markdown image inside the visual editor. Its written source may be an Atlas asset
 * reference (`asset:<uuid>`) that no browser can fetch as written; the page gives the surface a
 * resolver for those (the document's content route), and every other source is shown as is.
 * DG-161 adds the crop, width and alignment this view will apply.
 */
import { useNodeViewContext } from "@prosemirror-adapter/react";
import { cn } from "@elabs-ai/components-ui";
import { createContext, useContext } from "react";

export const ImageSrcContext = createContext<((src: string) => string) | null>(
  null,
);

export function ImageView() {
  const { node, selected } = useNodeViewContext();
  const resolve = useContext(ImageSrcContext);
  const written = String(node.attrs.src ?? "");
  const src = resolve ? resolve(written) : written;
  return (
    <img
      src={src}
      alt={String(node.attrs.alt ?? "")}
      title={node.attrs.title ? String(node.attrs.title) : undefined}
      data-written-src={written}
      draggable={false}
      className={cn(
        "inline-block h-auto max-w-full rounded-md",
        selected && "ring-2 ring-ring",
      )}
    />
  );
}
