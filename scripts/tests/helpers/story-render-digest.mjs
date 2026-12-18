// DG-429 (RS-37, "Additive"): a digest of what the story renderer makes for the existing story
// fixtures, so a change that adds design keys can prove that stories and designs without them
// render byte for byte as before. `root` is a checkout's root URL, so the same code digests an
// older checkout (to take the stored snapshot) and this one (to compare with it).
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

/** Story files rendered with each design, relative to the root. */
export const DIGEST_STORIES = [
  "pack/neutral/workspace/templates/linear-deck.story.md",
  "pack/neutral/workspace/templates/walkthrough-with-detours.story.md",
  "pack/neutral/workspace/templates/demo-story.story.md",
  "tests/fixtures/stories/minimal-mixed.md",
  "tests/fixtures/story-player/box-slide.md",
  "tests/fixtures/story-player/slide-probe.md",
  "tests/fixtures/story-player/stage-scenes.md",
];

/** Designs: the core tests' sample design (stylesheet and slides) and the neutral design (slides). */
export const DIGEST_DESIGNS = {
  sample: "tests/fixtures/design/corporate.story-template.yaml",
  neutral: "pack/neutral/workspace/templates/corporate.story-template.yaml",
};

const sha = (text) => createHash("sha256").update(text).digest("hex");

/**
 * `{ "<design>/stylesheet": hash, "<design>/<story>#<n>": hash }` for every slide the renderer
 * makes. `designs` maps a design key to its YAML text (defaults to the files at `root`).
 * `stylesheet` maps the sample stylesheet before it is hashed: a later change that only adds
 * rules passes one that removes them, and so proves every earlier rule kept its text and order.
 */
export async function renderDigest(
  root,
  designs = {},
  { stylesheet = (css) => css } = {},
) {
  const at = (path) => new URL(path, root);
  const { parseTemplate, contractFromManifest } = await import(
    at("server/managed/story-template.mjs").href
  );
  const { compilePresentation } = await import(
    at("server/managed/story-compile.mjs").href
  );
  const { renderSlide, presentationStylesheet } = await import(
    at("server/managed/story-render.mjs").href
  );
  const digest = {};
  for (const [key, path] of Object.entries(DIGEST_DESIGNS)) {
    const text = designs[key] ?? (await readFile(at(path), "utf8"));
    const { manifest } = parseTemplate(text);
    if (!manifest) throw new Error(`${path} does not parse`);
    // The neutral design gains a layout in DG-429, so only the sample design's stylesheet is pinned.
    if (key === "sample")
      digest[`${key}/stylesheet`] = sha(
        stylesheet(presentationStylesheet(manifest)),
      );
    const contract = contractFromManifest(manifest, {});
    for (const story of DIGEST_STORIES) {
      const source = await readFile(at(story), "utf8");
      const result = compilePresentation(source, contract, null);
      const slides = result.tree?.slides ?? [];
      slides.forEach((slide, n) => {
        digest[`${key}/${story}#${n}`] = sha(renderSlide(slide, manifest));
      });
    }
  }
  return digest;
}

/**
 * DG-430 (RS-37 P2-P4): the stylesheet without the rules DG-430 adds to every design (the arrow
 * labels, the layout and weight utilities, the legend), one rule per line as the vocabulary
 * prints them. What remains must be the stylesheet as it was before.
 */
const DG430_RULE =
  /^ {2}\.(?:u-arrow-[a-z-]+(?:::?has\(> \[data-arrow-label\]\)| > \[data-arrow-label\])|u-fill|u-stretch(?: > \*)?|u-middle|u-col\.u-middle|u-span-[234]|u-regular|u-light|u-legend(?: > \[data-legend-entry\]| \[data-legend-swatch\])?) \{.*\}$/;
export const withoutDg430Rules = (css) =>
  css
    .split("\n")
    .filter((line) => !DG430_RULE.test(line))
    .join("\n");

/**
 * DG-464: the stylesheet without the rules DG-464 adds after every rule before (a stretched
 * column sharing its height, and `u-middle` on a panel set out as a column). With them removed,
 * what remains must be the stylesheet as DG-430 left it.
 */
const DG464_RULE =
  /^ {2}(?:\.u-col\.u-stretch > \*|\.pr-[a-z0-9-]+\.u-middle:not\(\.u-row(?:, \.u-grid-\d+)*\)) \{.*\}$/;
export const withoutDg464Rules = (css) =>
  css
    .split("\n")
    .filter((line) => !DG464_RULE.test(line))
    .join("\n");

/**
 * DG-549 part 2: the slide's font before DG-549. A story theme with its own font files draws the
 * body through `--atlas-typeface-body` on the stage, so `.pr-slide` now puts that property, with
 * the template's stack as its fallback, before the same stack:
 * `font-family: var(--atlas-typeface-body, "Inter", sans-serif), "Inter", sans-serif;`. Without the
 * property (every theme without font files) it computes to the template's stack, as before. With
 * that one declaration set back, what remains must be the stylesheet as DG-464 left it.
 */
export const withoutDg549Typeface = (css) => {
  const back = css.replace(
    /font-family: var\(--atlas-typeface-body, ([^()]+)\), \1;/g,
    "font-family: $1;",
  );
  if (back === css)
    throw new Error("no DG-549 typeface declaration to set back");
  return back;
};
