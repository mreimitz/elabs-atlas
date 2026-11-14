import { createElement } from "react";
import { registerServiceLogos } from "@elabs-ai/components-icons";
import { VendorMark } from "../../icons/theme-aware-mark";
import { LUCIDE_NAMES } from "../../icons/lucide-names";
import { snapshot } from "../snapshot";
export const ICON_NAMES = new Set([
  ...Object.keys(snapshot.icons),
  ...LUCIDE_NAMES.map((name) => `lucide/${name}`),
]);
/** A pinned viewer mark never consults the mutable application registry. */
export function logoDefinition(key: string, label?: string) {
  const icon = snapshot.icons[key];
  if (!icon) return undefined;
  return icon.dark
    ? {
        label: label ?? icon.label,
        render: ({
          size,
          variant,
        }: {
          size: number;
          variant: "brand" | "mono";
        }) =>
          createElement(VendorMark, {
            src: icon.src,
            dark: icon.dark!,
            size,
            variant,
            preserveColors: icon.preserveColors,
          }),
      }
    : { label: label ?? icon.label, src: icon.src };
}
export function registerIconPacks() {
  registerServiceLogos(
    Object.fromEntries(
      Object.keys(snapshot.icons).map((key) => [key, logoDefinition(key)!]),
    ),
  );
}
export const ICON_INDEX = Object.fromEntries(
  Object.entries(snapshot.icons).map(([key, icon]) => [
    key,
    { path: icon.src, label: icon.label, pack: key.split("/")[0] },
  ]),
);
