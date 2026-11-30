// The base index with the organization pack's sets, the same one `register-packs.ts` reads.
import index from "./icon-index";
import { LUCIDE_NAMES } from "./lucide-names";

const names = new Set([
  ...Object.keys(index),
  ...LUCIDE_NAMES.map((name) => `lucide/${name}`),
]);

/**
 * Every icon name the YAML may use: DG-04's vendored index plus the reserved `lucide/*`
 * names — the set `checkArchYaml` checks `icon:` against (built the way DG-09's
 * `#spec-check` view builds it, orchestrator addition 16).
 *
 * DG-35: React-free (the index JSON and a name list, not `register-packs.ts` or
 * `lucide-map.ts`), so Node can load it (the content engine and the MCP parity tests).
 */
export const ICON_NAMES: ReadonlySet<string> = names;

/** DG-97: the names uploaded images take, `custom/<slug>` (`server/catalog-fs.mjs` CUSTOM_VENDOR). */
const UPLOADED = "custom/";

/**
 * DG-97: uploaded images join the library while the app runs — the catalog service sets them
 * in the browser, the spec bridge on the server, on every load. The given names replace the
 * previous uploads, so an image deleted by hand stops being known.
 */
export function setUploadedIconNames(uploaded: Iterable<string>): void {
  const next = new Set(
    [...uploaded].filter((name) => name.startsWith(UPLOADED)),
  );
  for (const name of names)
    if (name.startsWith(UPLOADED) && !next.has(name)) names.delete(name);
  for (const name of next) names.add(name);
}
