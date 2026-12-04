import { readFileSync } from "node:fs";

const interNotice = readFileSync(
  new URL("../src/fonts/inter-3.19/OFL.txt", import.meta.url),
  "utf8",
).trim();

/** Restore the vendored notice after Tailwind, before CSS minification and asset hashing. */
export function fontNotices() {
  return {
    postcssPlugin: "atlas-font-notices",
    OnceExit(root) {
      const css = root.toString();
      if (
        /font-family:\s*(?:"Inter v3"|'Inter v3'|Inter v3)\s*;/.test(css) &&
        !css.includes(interNotice)
      )
        root.prepend({ text: `! ${interNotice}` });
    },
  };
}
