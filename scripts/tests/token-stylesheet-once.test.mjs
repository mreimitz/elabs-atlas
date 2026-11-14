/**
 * The published token stylesheet loads once, first, from `src/index.css`. Its `themes.css` opens
 * with a `:root` fallback block of the same specificity as the pack's light and dark
 * `[data-theme="…"]` blocks, so whichever copy loads last decides every token. A module under
 * `src/` importing it again lands after `src/index.css` and takes the whole application to the
 * fallback in both schemes, dark mode included.
 *
 * Run: node --test scripts/tests/token-stylesheet-once.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
/** A static import, with or without a binding, a dynamic import, a require. Not a comment's name. */
const IMPORT =
  /(?:^\s*import\s+(?:[^"'`;]*?\sfrom\s+)?|\bimport\(\s*|\brequire\(\s*)["'`]@elabs-ai\/components-tokens\/styles\.css["'`]/m;
const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/;

/** Every file under `folder`, as paths from the repository root. */
function files(folder) {
  return readdirSync(join(root, folder), { withFileTypes: true }).flatMap(
    (entry) => {
      const path = `${folder}/${entry.name}`;
      return entry.isDirectory() ? files(path) : [path];
    },
  );
}

test("the scan catches every way a module loads the stylesheet, and no mention of it", () => {
  const sheet = "@elabs-ai/components-tokens/styles.css";
  for (const planted of [
    `import "${sheet}";`,
    `  import '${sheet}';`,
    `import sheet from "${sheet}";`,
    `await import("${sheet}");`,
    `const load = () => import('${sheet}');`,
    `const load = () => import(\n  "${sheet}",\n);`,
    `const load = () => import(\`${sheet}\`);`,
    `require("${sheet}");`,
  ])
    assert.match(planted, IMPORT, planted);
  for (const fine of [
    `// The published \`${sheet}\` loads once.`,
    ` * \`${sheet}\` is not imported here.`,
    `import "@elabs-ai/components-tokens";`,
    `import { ThemeProvider } from "@elabs-ai/components-tokens";`,
    `import css from "${sheet}?inline";`,
  ])
    assert.doesNotMatch(fine, IMPORT, fine);
});

test("no module under src imports the token stylesheet, only src/index.css does", () => {
  const code = files("src").filter((path) => CODE.test(path));
  assert.ok(code.includes("src/main.tsx"), "the scan reads the application");
  assert.deepEqual(
    code.filter((path) => IMPORT.test(readFileSync(join(root, path), "utf8"))),
    [],
  );
  assert.match(
    readFileSync(join(root, "src/index.css"), "utf8"),
    /^@import "@elabs-ai\/components-tokens\/styles\.css";/m,
  );
});
