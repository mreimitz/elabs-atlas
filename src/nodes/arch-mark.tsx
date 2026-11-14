import { forwardRef, type HTMLAttributes } from "react";
import { ServiceLogo } from "@elabs-ai/components-icons";
import { cn } from "@elabs-ai/components-ui";
import {
  libraryImage,
  resolveIcon,
  useIconLibraryVersion,
} from "../icons/icon-library";
import { logoDefinition } from "../icons/register-packs";
import { parseIconName } from "../icons/icon-name";
import { ArtMark } from "../illustration/inline";
import { LUCIDE_ICONS, LucideByName } from "../icons/lucide-map";

export interface ArchMarkProps extends HTMLAttributes<HTMLSpanElement> {
  /** A `vendor/name` icon name. Unset → the generic `lucide/box` glyph. */
  icon?: string;
  /** The caller already resolved a pinned catalog entry; ignore mutable replacements. */
  resolved?: boolean;
  /** Pixel size of the square mark. @default 40 */
  size?: number;
  /** `ServiceLogo`'s look for a vendored mark; a Lucide glyph is always `currentColor`. */
  variant?: "brand" | "mono";
  /** A `design/<slug>` or `ws/<id>` illustration drawn instead of the icon (DG-172). */
  art?: string;
  /** The diagram element id, for the illustration runtime to attach to. */
  elementId?: string;
}

const FALLBACK_GLYPH = "box";

const isLucideName = (name: string) =>
  Object.prototype.hasOwnProperty.call(LUCIDE_ICONS, name);

/**
 * A node's mark from its icon NAME (plan D4): `lucide/<name>` → the Lucide glyph
 * (`LucideByName`, drawn in `currentColor`, so a `data-flow-tone-part="mark"` on this
 * element tints it); any other `vendor/name` → the vendored `ServiceLogo` (its monogram
 * fallback covers an unknown name). The mark is decorative (the node's title names it),
 * so `ServiceLogo` gets `decorative` and Lucide glyphs are `aria-hidden` by default.
 *
 * DG-97: the name is resolved first — a replaced logo draws its replacement, an uploaded image
 * (`custom/<slug>`) its registered mark — and the mark re-renders when the library changes.
 *
 * P4: library gap — flow's `FlowNodeBaseData.icon` is a `ReactNode`, so JSON node data
 * cannot name its mark; the library has no name-to-mark resolver spanning `ServiceLogo`
 * and Lucide. This component is that resolver, app-side.
 */
export const ArchMark = forwardRef<HTMLSpanElement, ArchMarkProps>(
  function ArchMark(
    {
      icon,
      resolved = false,
      size = 40,
      variant = "brand",
      art,
      elementId,
      className,
      ...props
    },
    ref,
  ) {
    useIconLibraryVersion();
    const drawn = icon && !resolved ? resolveIcon(icon) : icon;
    const parsed = drawn ? parseIconName(drawn) : null;
    let mark;
    if (!drawn) {
      mark = <LucideByName name={FALLBACK_GLYPH} size={size} />;
    } else if (parsed?.vendor === "lucide") {
      mark = (
        <LucideByName
          name={isLucideName(parsed.name) ? parsed.name : FALLBACK_GLYPH}
          size={size}
        />
      );
    } else {
      const image = resolved ? libraryImage(drawn) : undefined;
      const original = resolved
        ? image
          ? { src: image.path, label: image.label }
          : logoDefinition(drawn)
        : undefined;
      mark = (
        <ServiceLogo
          decorative
          name={drawn}
          size={size}
          variant={variant}
          logos={original ? { [drawn]: original } : undefined}
        />
      );
    }
    if (art) {
      mark = (
        <ArtMark art={art} size={size} elementId={elementId} fallback={mark} />
      );
    }
    return (
      <span
        ref={ref}
        className={cn(
          "inline-flex shrink-0 items-center justify-center",
          className,
        )}
        data-slot="arch-mark"
        {...props}
      >
        {mark}
      </span>
    );
  },
);
