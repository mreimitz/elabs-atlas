/**
 * Browser harness pages start in the active organization pack's light theme, as each page's
 * <html> element once wrote by hand, until the harness (or its theme provider) sets the theme it
 * shows. Import it first in a harness entry module; the theme names come from the pack
 * (src/themes/app-theme.ts), so a harness names no scheme.
 */
import { DARK_THEME, LIGHT_THEME } from "../src/themes/app-theme";

if (!document.documentElement.hasAttribute("data-theme"))
  document.documentElement.dataset.theme = LIGHT_THEME;

/** The theme a harness shows for its `?theme=` parameter: `dark` or (by default) light. */
export const harnessTheme = (param: string | null): string =>
  param === "dark" ? DARK_THEME : LIGHT_THEME;

export { DARK_THEME, LIGHT_THEME };
