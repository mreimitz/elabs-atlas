/**
 * DG-324: nothing a marketecture or an inline illustration paints with is a colour literal. A
 * value lives in a theme (src/themes/), or in an asset file's own palette
 * (src/illustration/kit/file-palette.mjs); src/style/profiles/ and src/illustration/inline/ only
 * name roles and application variables. The scan is the whole text of every file in those folders,
 * comments included, so a colour cannot hide behind a comment that later becomes code.
 *
 * A CSS colour name counts where it stands as a whole value (`fill: white`, `stroke="navy"`,
 * `var(--x, red)`), the only place a browser reads it as a colour. In prose and as a word an author
 * chooses (`accent === "green"`, `["green", "teal"]`, `--atlas-brand-navy`) it paints nothing.
 *
 * Run: node --test scripts/tests/theme-no-literal-render.test.mjs
 */
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
/** The active pack's drawing style profiles (`dialect.profiles`), repository-relative. */
const PACK_PROFILES = Object.entries(loadOrganizationPack({ root }).files)
  .filter(([field]) => field.startsWith("dialect.profiles."))
  .map(([, file]) => relative(root, file).split("\\").join("/"));
const FOLDERS = [
  "src/style/profiles",
  ...new Set(PACK_PROFILES.map((file) => dirname(file))),
  "src/illustration/inline",
];
const LITERAL =
  /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(\s*[0-9.]/g;

/** The 148 CSS named colours (`transparent` and `currentColor` carry no colour of their own). */
const NAMED = `
  aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue
  blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk
  crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki
  darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen
  darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue
  dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite
  gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki
  lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan
  lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen
  lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen
  magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen
  mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream
  mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid
  palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum
  powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown
  seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen
  steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen
`
  .trim()
  .split(/\s+/)
  .join("|");
const QUOTE = "[\"'`]?";
/** After `:`, a single `=` or a `var()` fallback; up to the value's end. */
const NAMED_VALUE = new RegExp(
  `(?:(?<![=!<>])[:=]\\s*${QUOTE}|\\bvar\\(--[\\w-]+,\\s*)(${NAMED})${QUOTE}(?=\\s*(?:[;,)}\\]>/]|#|$))`,
  "gi",
);

/** Every colour literal under `folders` of `base`, as `path:line: literal`. */
function scan(base, folders = FOLDERS) {
  const found = [];
  const walk = (folder) => {
    for (const entry of readdirSync(join(base, folder), {
      withFileTypes: true,
    })) {
      const path = `${folder}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile())
        readFileSync(join(base, path), "utf8")
          .split("\n")
          .forEach((line, index) => {
            for (const [literal] of line.matchAll(LITERAL))
              found.push(`${path}:${index + 1}: ${literal}`);
            for (const [, name] of line.matchAll(NAMED_VALUE))
              found.push(`${path}:${index + 1}: ${name}`);
          });
    }
  };
  for (const folder of folders) walk(folder);
  return found;
}

test("the tree has no colour literal in the profiles or the inline illustration code", () => {
  assert.deepEqual(scan(root), []);

  // The scan reads the files it is meant to guard.
  for (const file of PACK_PROFILES)
    assert.ok(
      readdirSync(join(root, dirname(file))).includes(basename(file)),
      file,
    );
  assert.ok(
    readdirSync(join(root, "src/style/profiles")).includes("marketecture.yaml"),
  );
  assert.ok(
    readdirSync(join(root, "src/illustration/inline")).includes("tokens.ts"),
  );

  const base = mkdtempSync(join(tmpdir(), "theme-no-literal-"));
  try {
    for (const folder of FOLDERS)
      mkdirSync(join(base, folder), { recursive: true });
    assert.deepEqual(scan(base), [], "an empty tree has none");
    // A role name or a variable is not a literal.
    writeFileSync(
      join(base, "src/style/profiles/fine.yaml"),
      "fill: var(--atlas-brand-diagram-ground)\nmix: color-mix(in srgb, var(--a) 70%, var(--b))\n",
    );
    assert.deepEqual(scan(base), []);
    // A colour's name as a word paints nothing.
    writeFileSync(
      join(base, "src/illustration/inline/words.ts"),
      [
        'if (accent === "green") return tokens.accent;',
        'export const CHOICES = ["green", "teal", "navy"] as const;',
        'const NAVY = "var(--atlas-brand-navy, var(--atlas-brand-diagram-ground))";',
        "// The white ground: a red flag when the tan of it goes.",
        "note: a white box on the ground",
        "fill: currentColor",
        "stroke: transparent",
      ].join("\n"),
    );
    assert.deepEqual(scan(base), []);
    // A named colour as a value, in any of the forms a browser reads, fails it.
    writeFileSync(
      join(base, "src/style/profiles/named.yaml"),
      'fill: white\nstroke: "Navy" # the frame\n',
    );
    writeFileSync(
      join(base, "src/illustration/inline/named.tsx"),
      'const a = "var(--x, red)";\nconst b = <rect fill="rebeccapurple" />;\nconst c = { color: "tan", top: 0 };\n.d { color: black; }\n',
    );
    assert.deepEqual(scan(base), [
      "src/style/profiles/named.yaml:1: white",
      "src/style/profiles/named.yaml:2: Navy",
      "src/illustration/inline/named.tsx:1: red",
      "src/illustration/inline/named.tsx:2: rebeccapurple",
      "src/illustration/inline/named.tsx:3: tan",
      "src/illustration/inline/named.tsx:4: black",
    ]);
    rmSync(join(base, "src/style/profiles/named.yaml"));
    rmSync(join(base, "src/illustration/inline/named.tsx"));
    // A planted literal in either folder, in any form, fails it.
    writeFileSync(
      join(base, "src/style/profiles/planted.yaml"),
      "ground:\n  fill: #0E2340\n",
    );
    writeFileSync(
      join(base, "src/illustration/inline/planted.ts"),
      'const a = "var(--x, #abc)";\nconst b = "oklch(0.5 0.1 150)";\nconst c = "rgb(1 2 3)";\n',
    );
    assert.deepEqual(scan(base), [
      "src/style/profiles/planted.yaml:2: #0E2340",
      "src/illustration/inline/planted.ts:1: #abc",
      "src/illustration/inline/planted.ts:2: oklch(0",
      "src/illustration/inline/planted.ts:3: rgb(1",
    ]);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
