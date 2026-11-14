import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadOrganizationPack } from "../../../server/organization-pack.mjs";
import { shippedIconFile } from "../../../server/organization-pack-plugin.mjs";
import { parseTemplate } from "../../../server/managed/story-template.mjs";
import { readTestFixture } from "./dialect-fixtures.mjs";

const root = new URL("../../../", import.meta.url);

/**
 * The core tests' own story design (tests/fixtures/design/corporate.story-template.yaml): a whole
 * design named `corporate` for the story tests to render and resolve with, whichever pack is
 * active, and with no organization pack at all (the neutral base ships no story design).
 */
export const sampleDesignFile = () =>
  fileURLToPath(
    new URL("tests/fixtures/design/corporate.story-template.yaml", root),
  );

/** The sample design, parsed (every colour a core test compares comes from here). */
export const sampleDesign = async () =>
  parsedDesign(await readFile(sampleDesignFile(), "utf8"));

/** The icon refs (`set/name`) of the sample design's own three icons. */
export const sampleBadgeIcons = () =>
  ["bulb", "coin", "stack"].map((name) => `sample-line/${name}`);

/** A sample icon's SVG text, `set/name` (tests/fixtures/story-icons/), or null when absent. */
export const sampleIcon = (ref) =>
  readFile(
    fileURLToPath(new URL(`tests/fixtures/story-icons/${ref}.svg`, root)),
    "utf8",
  );

function parsedDesign(text) {
  const { manifest, diagnostics } = parseTemplate(text);
  if (!manifest) throw new Error(JSON.stringify(diagnostics));
  return manifest;
}

/**
 * The `corporate` story design file of the default pack's starters (the pack `ATLAS_PACK` unset
 * picks): the organization's own design, for that pack's checks (pack/<id>/checks/).
 */
export const corporateTemplateFile = () =>
  join(
    loadOrganizationPack({ root: fileURLToPath(root), env: {}, log: null })
      .files["starters.folder"],
    "templates/corporate.story-template.yaml",
  );

/** The default pack's `corporate` starter manifest, parsed. */
export const corporate = async () =>
  parsedDesign(await readFile(corporateTemplateFile(), "utf8"));

/** The (single) icon set the manifest declares. */
export const iconSetOf = (manifest) => Object.keys(manifest.icons.sets)[0];

/** A catalog icon's SVG text, `set/name` as the pilot fixture writes it. */
export const catalogIcon = (ref) =>
  readFile(
    shippedIconFile(
      loadOrganizationPack({ root: fileURLToPath(root) }),
      `/icons/${ref}.svg`,
    ),
    "utf8",
  );

/**
 * The icon refs of the first three `::badge` entries of the pilot fixture (read only). The pilot
 * is the organization's own deck, a fixture of the active pack's checks; a pack without one has
 * no badges to give, and this throws naming the pack.
 */
export async function pilotBadgeIcons() {
  const text = await readTestFixture(
    "tests/fixtures/presentations/pilot-ai-analysis.md",
  );
  const refs = [...text.matchAll(/^::badge\{icon=(\S+)/gm)].map((m) => m[1]);
  if (refs.length < 3)
    throw new Error("the pilot fixture has fewer than 3 badges");
  return refs.slice(0, 3);
}
