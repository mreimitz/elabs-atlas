/**
 * DG-256, DG-257: what the text workspace draws a `product` document with (`profile-area.ts`):
 * the product page (owner mockup 2026-10-31), loaded on first use so the document page's bundle
 * stays as it was. The page is also its Form (editing in place, `product-edit.tsx`): Edit shows
 * the page with its controls, and the Form/Source switch shows the product file beside the live
 * page on a wide screen and the file alone on a phone. The product folder's name opens this page
 * (`profile-folder.ts`); its chevron still shows what the folder holds.
 */
import { lazy } from "react";
import type { ProfileWorkspace } from "../profile/profile-area";

export const PRODUCT_PROFILE: ProfileWorkspace = Object.freeze({
  Page: lazy(() => import("./product-page")),
  sourceLabel: "Product file (YAML)",
});
