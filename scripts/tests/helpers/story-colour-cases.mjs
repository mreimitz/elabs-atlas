// DG-610 (S1): the written styles that are not exactly one accepted style of an off-brand story,
// and a digest of what the story compiler and renderer make for stories on brand. `root` is a
// checkout's root URL, so the same code digests an older checkout (the stored hashes) and this one.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { DIGEST_DESIGNS, DIGEST_STORIES } from "./story-render-digest.mjs";

const styled = (value) => `<span style="${value}">word</span>`;

/** Slide bodies that draw `#1f5f32` from an attribute right behind a word ending in `name=`. */
export const ATTRIBUTE_BEHIND_A_WORD = [
  'The attribute color=\n:::callout{color="#1f5f32"}\nWords\n:::',
  'The attribute color=\n\n:::callout{color="#1f5f32"}\nWords\n:::',
  '::stat{value="42" label=style= color="#1f5f32"}',
  ':::callout{title=style= color="#1f5f32"}\nWords\n:::',
  ':::callout{title=color= background-color="#1f5f32"}\nWords\n:::',
];

/** `[name, text]`: each text holds a `style` that neither cleaner may let through off brand. */
export const STYLE_ATTACKS = [
  ["a CSS escape in the property", styled("\\63olor: #f00")],
  ["a CSS escape in the value", styled("color: #\\66 00")],
  ["a comment in the property", styled("col/**/or: #f00")],
  ["a comment before the value", styled("color:/**/#f00")],
  ["a comment in the value", styled("color: #f/**/00")],
  ["a comment after the value", styled("color: #f00/**/")],
  ["an entity for the hash", styled("color: &#35;f00")],
  ["an entity for the colon", styled("color&colon; #f00")],
  ["an entity for the semicolon", styled("color: #f00&semi;")],
  ["rgb with a url", styled("color: rgb(url(https://example.invalid/a))")],
  ["a url as the ground", styled("background-color: url(//example.invalid)")],
  ["rgb with a variable", styled("color: rgb(var(--x))")],
  ["a variable", styled("color: var(--x)")],
  ["a design role", styled("color: var(--pr-accent)")],
  ["calc", styled("color: rgb(calc(1 + 1), 0, 0)")],
  ["nested brackets", styled("color: rgb((1), 2, 3)")],
  ["an unclosed bracket", styled("color: rgb(1, 2, 3")],
  ["a second closing bracket", styled("color: rgb(1, 2, 3))")],
  ["a semicolon in brackets", styled("color: rgb(1; 2; 3)")],
  ["a channel above 255", styled("color: rgb(256, 0, 0)")],
  ["a colour name", styled("color: red")],
  ["currentcolor", styled("color: currentcolor")],
  ["inherit", styled("color: inherit")],
  ["hsl", styled("color: hsl(1, 2%, 3%)")],
  ["!important", styled("color: #f00 !important")],
  ["!important without a space", styled("color:#f00!important")],
  ["a vendor prefix", styled("-webkit-color: #f00")],
  ["a custom property", styled("--x: #f00")],
  ["background", styled("background: #f00")],
  ["background-image", styled("background-image: url(x)")],
  ["filter", styled("filter: blur(1px)")],
  ["position next to a good colour", styled("color: #f00; position: fixed")],
  ["a good colour after a bad one", styled("colour: #0f0; color: #f00")],
  ["a repeated property", styled("color: #f00; color: #0f0")],
  ["a property in upper case", styled("COLOR: #f00")],
  ["an empty style", styled("")],
  ["only spaces", styled("   ")],
  ["only a semicolon", styled(";")],
  ["a semicolon first", styled("; color: #f00")],
  ["two semicolons at the end", styled("color: #f00;;")],
  ["no colon", styled("color #f00")],
  ["two colons", styled("color:: #f00")],
  ["no value", styled("color:")],
  ["a font size", styled("font-size: 90px")],
  ["a font size next to a good colour", styled("color: #f00; font-size: 9px")],
  ["two styles", '<span style="color: #f00" style="color: #0f0">word</span>'],
  [
    "two equal styles",
    '<span style="color: #f00" style="color: #f00">word</span>',
  ],
  [
    "a second style in upper case",
    '<span style="color: #f00" STYLE="color: #0f0">word</span>',
  ],
  [
    "a second style without a value",
    '<span style style="color: #f00">x</span>',
  ],
  ["STYLE in upper case", '<span STYLE="color: #f00">word</span>'],
  ["an unquoted style", "<span style=color:#f00>word</span>"],
  ["a single-quoted style", "<span style='color: #f00'>word</span>"],
  ["a style without a value", "<span style>word</span>"],
  ["a > in the value", styled("color: #f00>")],
  ["a > in quotes in the value", styled("color: #f00; content: '>'")],
  [
    "a quote in the value",
    '<span style="color: #f00"" onclick="x">word</span>',
  ],
  ["a quote entity", styled("color: #f00&quot; onclick=&quot;x")],
  ["a tag in the value", styled("color: #f00</span><script>x</script>")],
  ["59 characters", styled(`color: rgb(1,${" ".repeat(48)}2, 3)`)],
  ["a colour behind 300 spaces", styled(`color:${" ".repeat(300)}#f00`)],
  ["a very long value", styled(`color: #${"f".repeat(200000)}`)],
  ["20 000 declarations", styled("color: #f00;".repeat(20000))],
  ["a lone surrogate", styled("color: #f00\ud800")],
  ["a NUL", styled("color: #f00\u0000")],
  ["a NUL in the property", styled("col\u0000or: #f00")],
  ["full-width digits", styled("color: #\uff10\uff10\uff10")],
  ["a full-width colon", styled("color\uff1a #f00")],
  ["a full-width semicolon", styled("color: #f00\uff1b")],
  ["a non-breaking space", styled("color:\u00a0#f00")],
  ["a zero-width space", styled("color:\u200b#f00")],
  ["a tab", styled("color:\t#f00")],
  ["a CRLF in the value", styled("color:\r\n#f00")],
  ["a line break between declarations", styled("color: #f00;\ncolor: #0f0")],
  ["a style on an image", '<img src="asset:logo" style="color: #f00">'],
  ["a style on a line break", 'a<br style="color: #f00">b'],
  [
    "a style on an icon",
    '<span data-icon="sample-line/bulb" style="color: #f00"></span>',
  ],
  ["a style on a tag that is not allowed", '<b style="color: #f00">word</b>'],
  ["a style on a closing tag", '<span>word</span style="color: #f00">'],
];

/** `[name, text]`: a style in code. It is text, and stays text. */
export const STYLE_IN_CODE = [
  ["a code span", 'Write `<span style="color: #f00">x</span>` here'],
  ["a double code span", 'Write ``<span style="color: #f00">`x`</span>`` here'],
  ["a fence", '```\n<span style="color: #f00">x</span>\n```'],
  ["a code span in a list", '- one `<span style="color: #f00">x</span>`'],
  [
    "a code span over two lines",
    'Write `code\n<span style="color: #f00">x</span>` here',
  ],
  [
    "a code span in a table",
    '| A | B |\n| - | - |\n| `<span style="color: #f00">x</span>` | y |',
  ],
  [
    "a removed comment between two code spans",
    'A ` `<!-- -->` <span style="color: #f00">x</span> ` b',
  ],
];

/** Front matter without the `brand` line; `brand` adds lines to it. */
export const storyText = (body, brand = "") =>
  [
    "---",
    "kind: customer-pitch",
    "template: corporate",
    "title: Colours",
    'customer: "Sample"',
    ...(brand ? [brand] : []),
    "---",
    "",
    "--- {#s-a layout=title-content surface=light}",
    "# Title",
    "",
    body,
    "",
  ].join("\n");

const sha = (text) => createHash("sha256").update(text).digest("hex");

/** Every story file of the repository's starters and fixtures that the digest holds. */
export const ON_BRAND_STORIES = [
  ...DIGEST_STORIES,
  "scripts/tests/fixtures/story-v2/story.story.md",
  "tests/fixtures/presentations/lint/valid-minimal.md",
];

/**
 * `{ "<design>/<story>": hash, "<design>/styles": hash }`: the compiled story, its diagnostics and
 * every slide's markup. `styles` is every text above in a story without a brand line.
 */
export async function onBrandDigest(root) {
  const at = (path) => new URL(path, root);
  const { parseTemplate, contractFromManifest } = await import(
    at("server/managed/story-template.mjs").href
  );
  const { compilePresentation } = await import(
    at("server/managed/story-compile.mjs").href
  );
  const { renderSlide } = await import(
    at("server/managed/story-render.mjs").href
  );
  const digest = {};
  for (const [key, path] of Object.entries(DIGEST_DESIGNS)) {
    const { manifest } = parseTemplate(await readFile(at(path), "utf8"));
    const contract = contractFromManifest(manifest, {});
    const made = (source) => {
      const { tree, slides, diagnostics } = compilePresentation(
        source,
        contract,
        null,
      );
      return JSON.stringify([
        tree,
        slides,
        diagnostics,
        (tree?.slides ?? []).map((slide) => renderSlide(slide, manifest)),
      ]);
    };
    for (const story of ON_BRAND_STORIES)
      digest[`${key}/${story}`] = sha(made(await readFile(at(story), "utf8")));
    digest[`${key}/styles`] = sha(
      [...STYLE_ATTACKS, ...STYLE_IN_CODE, ["good", styled("color: #f00")]]
        .map(
          ([, text]) =>
            made(storyText(`Words ${text}`)) + made(storyText(text)),
        )
        .join("\n"),
    );
  }
  return digest;
}
