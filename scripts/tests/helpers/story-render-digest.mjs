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
 */
export async function renderDigest(root, designs = {}) {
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
      digest[`${key}/stylesheet`] = sha(presentationStylesheet(manifest));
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
