/**
 * DG-476 M1: a host's display over a figure model's own. A document embed
 * (`::diagram{figurestyle=… figurehero=…}`) may show a figure model in another style or hero
 * drawing than its file says; the override is laid over the file's `display` (key by key,
 * `resolveDisplay`) in the copy of the text the embed compiles, so the still is derived for it.
 * The stored file never changes. A text that is no figure model is returned as it is.
 * React-free.
 */
import { isMap, parseDocument } from "yaml";
import { resolveDisplay } from "../../illustration/figure/display.mjs";
import type { FigureDisplayOverride } from "./figure-renderer";

/** `yaml` with `override` laid over its figure model's `display`; else `yaml` unchanged. */
export function withFigureDisplay(
  yaml: string,
  override: FigureDisplayOverride | undefined,
): string {
  if (!override || (!override.style && !override.hero)) return yaml;
  // A cheap guard: only an illustration with a figure body can take a display.
  if (!yaml.includes("figure")) return yaml;
  const doc = parseDocument(yaml);
  if (doc.errors.length || !isMap(doc.contents)) return yaml;
  if (doc.get("kind") !== "illustration" || !isMap(doc.get("figure")))
    return yaml;
  const own = doc.get("display");
  const file = isMap(own)
    ? { style: own.get("style"), hero: own.get("hero") }
    : undefined;
  const { style, hero } = resolveDisplay(file, override);
  // The hero drawing is the line style's choice; another style is written without it.
  doc.set(
    "display",
    doc.createNode(style === "line" ? { style, hero } : { style }),
  );
  return doc.toString();
}
