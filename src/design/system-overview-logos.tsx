/**
 * DG-605: the overview's Logos block: the light and the dark logo side by side, each on its own
 * ground, and a link to the Logos page (`design-system-page.tsx` draws it from the system's Logos
 * part).
 */
import { Card, cn } from "@elabs-ai/components-ui";

/** One logo of the block: a slot of the system's Logos part. */
export interface OverviewLogo {
  id: string;
  label: string;
  url: string;
}

export function SystemOverviewLogos({
  light,
  dark,
  href,
  linkLabel = "All logos",
}: {
  /**
   * The Logos part's slots (`DesignSystem.logos.light` and `.dark`): the server fills both with
   * one logo that serves any ground, so the block shows what the Logos page and Health say.
   */
  light: OverviewLogo | null;
  dark: OverviewLogo | null;
  /** The Logos page, `#m/design/<system>/logos`. */
  href: string;
  linkLabel?: string;
}) {
  const shown = [
    ["light", light],
    ["dark", dark],
  ] as const;
  return (
    <Card className="gap-3 p-4" data-block="Logos">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-subtitle">Logos</h2>
        <a href={href} className="focus-ring rounded-sm text-caption underline">
          {linkLabel}
        </a>
      </div>
      {light || dark ? (
        <ul className="grid grid-cols-2 gap-3">
          {shown.map(([ground, logo]) => (
            <li
              key={ground}
              data-ground={ground}
              className={cn(
                "flex h-20 items-center justify-center rounded-md border border-border p-2",
                ground === "dark" ? "bg-foreground" : "bg-background",
              )}
            >
              {logo ? (
                <img
                  src={logo.url}
                  alt={logo.label}
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                <span
                  className={cn(
                    "text-caption",
                    ground === "dark"
                      ? "text-background"
                      : "text-muted-foreground",
                  )}
                >
                  No {ground} logo
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-caption text-muted-foreground">No logos yet.</p>
      )}
    </Card>
  );
}
