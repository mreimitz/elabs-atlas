/**
 * DG-323 (RS-27 concept §3.4 and §7): the cover's `logo` zone. A document design's cover shows
 * the logo of its theme (`logos.primary`), never a logo of its own: the design modules name no
 * company. A theme without logo artwork of its own (`logos.primary` null, the shipped base's
 * default, and the corporate theme until the artwork fold adds its pictures) shows the shipped
 * base's lockup, the logo the app shell draws.
 */
import { BrandLogo as BaseLockup } from "../../../shell/brand-logo";

export function CoverLogo({
  logo = null,
  className = "h-10",
}: {
  /** The theme's `logos.primary` artwork slug; null for the shipped base's lockup. */
  logo?: string | null;
  className?: string;
}) {
  // Theme logo artwork arrives with the artwork fold; until then every theme shows the base's.
  void logo;
  return <BaseLockup className={className} />;
}
