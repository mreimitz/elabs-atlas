import { brandArtProps, packArt, packArtUrl } from "../pack/brand-art";
import { organizationName, organizationShortName } from "../pack/wording";

/**
 * The organization's mark from the active pack (`brand.mark`), coloured by the active sidebar
 * theme. A mark in another picture format is drawn as an image; a pack without a mark shows
 * the first letter of the organization's short name.
 */
export function BrandMark() {
  const className = "size-6 shrink-0 text-sidebar-foreground";
  const art = packArt("mark");
  const url = art ? null : packArtUrl("mark");
  if (url)
    return (
      <img
        data-slot="brand-mark"
        src={url}
        alt={organizationName}
        className={className}
      />
    );
  if (!art)
    return (
      <span
        data-slot="brand-mark"
        aria-hidden="true"
        className={`${className} grid place-items-center font-semibold`}
      >
        {organizationShortName.slice(0, 1)}
      </span>
    );
  return (
    <svg
      {...brandArtProps(art, { slot: "brand-mark", className })}
      dangerouslySetInnerHTML={{ __html: art.body }}
    />
  );
}
