import { cn } from "@elabs-ai/components-ui";
import { brandArtProps, packArt, packArtUrl } from "../pack/brand-art";
import { organizationName } from "../pack/wording";

/**
 * The organization's full logo from the active pack (`brand.logo`), drawn inline so the theme's
 * brand-mark tokens and the text colour apply. A logo in another picture format is drawn as an
 * image; a pack without a logo shows the organization's name as text.
 */
export function BrandLogo({ className }: { className?: string }) {
  const classes = cn("h-7 w-auto shrink-0 text-foreground", className);
  const art = packArt("logo");
  const url = art ? null : packArtUrl("logo");
  if (url)
    return (
      <img
        data-slot="brand-logo"
        src={url}
        alt={organizationName}
        className={classes}
      />
    );
  if (!art)
    return (
      <span
        data-slot="brand-logo"
        className={cn(classes, "font-semibold leading-7")}
      >
        {organizationName}
      </span>
    );
  return (
    <svg
      {...brandArtProps(art, { slot: "brand-logo", className: classes })}
      dangerouslySetInnerHTML={{ __html: art.body }}
    />
  );
}
