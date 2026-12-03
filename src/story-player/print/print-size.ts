import type { TemplateManifest } from "../../../server/managed/story-template.mjs";

/** The existing sheet width, in CSS pixels, when a template names no physical print size. */
export const PRINT_PAGE_WIDTH = 960;

/** All sheets in a route use its first slide's size; CSS uses 96 pixels per inch. */
export function storyPrintSize(template?: TemplateManifest): {
  width: number;
  height: number;
} {
  if (template?.printSize)
    return {
      width: (template.printSize.width * 96) / 72,
      height: (template.printSize.height * 96) / 72,
    };
  const canvas = template?.canvas as
    { width: number; height: number } | undefined;
  return {
    width: PRINT_PAGE_WIDTH,
    height: Math.round(
      PRINT_PAGE_WIDTH * (canvas ? canvas.height / canvas.width : 9 / 16),
    ),
  };
}
