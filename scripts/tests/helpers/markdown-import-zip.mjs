import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { zip } from "./presentation-deck.mjs";

/** DG-201: the Markdown import fixture bundle (an OKF-shaped folder tree). */
export const OKF_FIXTURE = fileURLToPath(
  new URL("../fixtures/markdown-import/okf/", import.meta.url),
);

/** Every file under `dir`, as `{ name, data }` with `/`-separated relative names, sorted. */
export function filesOf(dir) {
  const out = [];
  const walk = (at) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name);
      if (entry.isDirectory()) walk(path);
      else
        out.push({
          name: relative(dir, path).split(sep).join("/"),
          data: readFileSync(path),
        });
    }
  };
  walk(dir);
  return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** A ZIP of `entries` (`{ name, data }`), as a browser's upload would hold them. */
export function zipOf(entries) {
  return zip(entries);
}
