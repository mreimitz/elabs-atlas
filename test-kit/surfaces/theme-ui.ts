// The pack test kit's Vite façade "theme-ui" (test-kit/surfaces/vite.mjs,
// docs/organization-pack.md, "Vite façades"): the app theme, drawing palette, illustration tokens,
// comment ink, brand logo and mark, wording. Load it with `(await testServer()).load("theme-ui")`. The
// export list is part of the kit contract under KIT_VERSION: add a name deliberately, never remove
// or rename one.
export { INK_TOKENS, INK_WASH, inkWash } from "../../src/comments/marks/ink";
export {
  BRAND_LIGHT,
  BRAND_PROFILE,
} from "../../src/illustration/authoring/profiles-v1.mjs";
export { printTokens } from "../../src/illustration/inline/print-tokens";
export {
  resolveIllustrationTokens,
  resolvePrintTokens,
} from "../../src/illustration/inline/tokens";
export { THEMES } from "../../src/illustration/kit/file-palette.mjs";
export {
  fillWording,
  organizationName,
  organizationShortName,
  organizationWebsite,
  productName,
  wording,
} from "../../src/pack/wording";
export { BrandLogo } from "../../src/shell/brand-logo";
export { BrandMark } from "../../src/shell/brand-mark";
export {
  DARK_THEME,
  LIGHT_THEME,
  THEME_PREFERENCE_STORAGE_KEY,
  THEME_STORAGE_KEY,
  appThemes,
  markScheme,
  schemeAttributes,
  schemeOf,
} from "../../src/themes/app-theme";
export {
  drawingPalette,
  drawingPalettes,
} from "../../src/themes/drawing-palette.mjs";
