/**
 * DG-145 step 5: types for the server's pure image scan (`server/managed/document-assets.mjs`),
 * which the editor runs on its own text so it finds the images the server will. The file has no
 * declaration of its own; it is not changed from here.
 */
declare module "*/server/managed/document-assets.mjs" {
  /** One image destination: the id and the `[start, end)` range of its `asset:<id>` / `ws/<id>` text. */
  export interface ImageDestination {
    id: string;
    range: [number, number];
  }
  export function documentImageDestinations(
    text: string,
    parsed?: unknown,
  ): { assets: ImageDestination[]; images: ImageDestination[] };
}
