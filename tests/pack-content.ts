/**
 * The active organization pack's starter texts (its story designs, stories and document
 * templates), for browser harnesses that show them. A harness names no pack: it asks for a file
 * of the active pack's starter `templates/` folder, and a pack that ships no such file stops the
 * harness with a message naming the pack and the file. The base starter content
 * (`workspace/templates/`) is read first, so a file the base ships works under every pack.
 */
import { pack } from "virtual:atlas-pack";

const base = import.meta.glob<string>("../workspace/templates/*.{yaml,md}", {
  query: "?raw",
  import: "default",
  eager: true,
});
const packs = import.meta.glob<string>("../pack/*/*/templates/*.{yaml,md}", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** The text of `file` in the active pack's starter templates (or the base's), or a thrown error. */
export function packStarterText(file: string): string {
  const own = Object.entries(packs).find(
    ([path]) =>
      path.startsWith(`../pack/${pack.id}/`) &&
      path.endsWith(`/templates/${file}`),
  );
  const text = own?.[1] ?? base[`../workspace/templates/${file}`];
  if (text === undefined)
    throw new Error(
      `This harness shows the starter templates/${file}; the active pack (${pack.id}) and the base starters ship none.`,
    );
  return text;
}

/** The active pack's corporate story design, the design the story harnesses draw on. */
export const packStoryDesignText = (): string =>
  packStarterText("corporate.story-template.yaml");

// The organization's own test samples (its pilot deck, the deck's compiled tree, its sectioned
// pilot stories, its marketecture theme sample, its contract with the icon set the pilot names)
// live in the active pack's checks (pack/<id>/checks/fixtures/). A harness that shows one asks
// for it by its path below that folder; a pack that ships none stops the harness with a message
// naming the pack and the file.
const checkTexts = import.meta.glob<string>(
  "../pack/*/checks/fixtures/{presentations,stories/sections,design}/*.{md,yaml}",
  { query: "?raw", import: "default", eager: true },
);
const checkData = import.meta.glob<unknown>(
  "../pack/*/checks/fixtures/presentation-contract/{corporate.mjs,*.json}",
  { import: "default", eager: true },
);
const checkModules = import.meta.glob<Record<string, unknown>>(
  "../pack/*/checks/fixtures/presentation-contract/corporate-versions.mjs",
  { eager: true },
);

function packCheckEntry<T>(entries: Record<string, T>, rel: string): T {
  const key = `../pack/${pack.id}/checks/fixtures/${rel}`;
  if (!(key in entries))
    throw new Error(
      `This harness shows the organization's sample ${rel}; the active pack (${pack.id}) ships none in its checks/fixtures/.`,
    );
  return entries[key];
}

/** The text of the active pack's test sample `rel` (`presentations/pilot-ai-analysis.md`). */
export const packCheckText = (rel: string): string =>
  packCheckEntry(checkTexts, rel);

/** The default export of the active pack's test data `rel` (`presentation-contract/pilot-tree.json`). */
export const packCheckData = <T = unknown>(rel: string): T =>
  packCheckEntry(checkData, rel) as T;

/** Every export of the active pack's test module `rel` (`presentation-contract/corporate-versions.mjs`). */
export const packCheckModule = <T = Record<string, unknown>>(rel: string): T =>
  packCheckEntry(checkModules, rel) as T;
