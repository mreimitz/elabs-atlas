/**
 * The organization pack's SVG logo and mark (`brand.logo`, `brand.mark`), drawn inline so they
 * follow the text colour and the theme tokens. The pack is trusted build-time data
 * (docs/organization-pack.md, "Brand"); the plugin hands over the root's attributes and the
 * inner markup.
 */
import type { SVGProps } from "react";
import { brand, brandArt } from "virtual:atlas-pack";
import { organizationName } from "./wording";

type Art = { attributes: Readonly<Record<string, string>>; body: string };
type Name = "logo" | "mark";

/** A root attribute name as React's prop name: `fill-rule` is `fillRule`, `data-*` and `aria-*` stay. */
export function reactAttributeName(name: string): string {
  if (name === "class") return "className";
  if (/^(data|aria)-/.test(name)) return name;
  if (name === "xlink:href") return "xlinkHref";
  if (name === "xml:space") return "xmlSpace";
  if (name === "xmlns:xlink") return "xmlnsXlink";
  return name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

/** Props for the artwork's `<svg>` root; `slot` names it when the file names no `data-slot`. */
export function brandArtProps(
  art: Art,
  { slot, className }: { slot: string; className: string },
): SVGProps<SVGSVGElement> & Record<string, string> {
  const props: Record<string, string> = {};
  let ownSlot: string | undefined;
  for (const [name, value] of Object.entries(art.attributes)) {
    if (name === "data-slot") ownSlot = value;
    else if (name !== "class" && name !== "style")
      props[reactAttributeName(name)] = value;
  }
  return {
    ...props,
    role: "img",
    "aria-label": organizationName,
    "data-slot": ownSlot ?? slot,
    className,
  };
}

/** The pack's artwork, or null when the pack has none (or a non-SVG file) for `name`. */
export function packArt(name: Name): Art | null {
  return (brandArt as Partial<Record<Name, Art>>)[name] ?? null;
}

/** The URL of the pack's file for `name` (a picture that is not inline SVG), or null. */
export function packArtUrl(name: Name): string | null {
  return brand[name] ?? null;
}
