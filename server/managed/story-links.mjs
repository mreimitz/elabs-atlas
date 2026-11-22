/**
 * DG-370: the scene links a story's slides name, read from the parse alone (story-source.mjs),
 * so the manifest's producer (story-resolution.mjs) can list each as a derived go-to connection
 * without compiling the slides against a design (RS-32 operations contract, linkElement: "the
 * session manifest lists it as a derived go-to connection so the storyline can draw it").
 *
 * It reads what the compiler reads (story-compile.mjs `linkOf` and the `[words](#scene)` scan of
 * `compileText`): a directive's `link="#scene"` when the directive has an id, and a Markdown
 * link `[words](#scene)` in a text block that is neither fenced code nor HTML, code spans
 * blanked first. Web addresses are not connections and are not returned. Whether the target
 * exists is the caller's question (the compiler's L-402). The parity test
 * (scripts/tests/story-links.test.mjs) holds this reading to the compiler's `links`.
 *
 * Pure and client-safe: no Node APIs, no I/O.
 *
 * Exports
 * - `sceneLinksOf(slides)` `[{ slide, element, scene, words? }]` in source order: `slide` the
 *   slide's id, `element` the linked directive's id (null for words), `scene` the target id.
 */
import { PRESENTATION_ID } from "./story-source.mjs";

// The compiler's pattern (story-compile.mjs SCENE_LINK): not an image, not an empty target.
const SCENE_LINK = /(?<!!)\[[^\]\n]*\]\(#([^\s)]+)\)/g;

/** Every scene link of the parsed slides (`parsePresentation(text).slides`). */
export function sceneLinksOf(slides) {
  const out = [];
  for (const slide of Array.isArray(slides) ? slides : []) {
    const id = slide?.attributes?.id;
    if (typeof id !== "string" || !PRESENTATION_ID.test(id)) continue;
    for (const region of slide.regions ?? []) walk(region.nodes, id, out);
  }
  return out;
}

function walk(nodes, slide, out) {
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (node?.type === "text") {
      if (node.fenced) continue;
      const source = (node.lines ?? []).map((l) => l.text).join("\n");
      if (/^\s*<[A-Za-z/!]/.test(source)) continue;
      const scan = source.replace(/`[^`\n]*`/g, (code) =>
        " ".repeat(code.length),
      );
      for (const match of scan.matchAll(SCENE_LINK))
        out.push({ slide, element: null, scene: match[1], words: true });
      continue;
    }
    if (node?.type !== "directive") continue;
    if (node.id !== null && node.id !== undefined) {
      const link = (node.attributes ?? []).find((a) => a.key === "link");
      const value = typeof link?.value === "string" ? link.value : "";
      if (value.startsWith("#") && PRESENTATION_ID.test(value.slice(1)))
        out.push({ slide, element: node.id, scene: value.slice(1) });
    }
    walk(node.children, slide, out);
  }
}
