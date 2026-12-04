import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import tailwindcss from "@tailwindcss/vite";
import { fontNotices } from "../../server/font-notices.mjs";
import { stringify } from "yaml";
import {
  parseTemplate,
  validateTemplate,
} from "../../server/managed/story-template.mjs";
import { SHIPPED_FONTS } from "../../src/design/theme-edit.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("opt-in compatibility fonts survive the self-contained export CSS build", async () => {
  const entry = await readFile(`${root}src/index.css`, "utf8");
  assert.match(entry, /@import "\.\/fonts\/inter-3\.19\/fonts\.css";/);
  const result = await build({
    configFile: false,
    root,
    publicDir: false,
    logLevel: "silent",
    build: {
      write: false,
      minify: true,
      assetsInlineLimit: Infinity,
      rollupOptions: { input: `${root}src/fonts/inter-3.19/fonts.css` },
    },
  });
  const css = result.output.find((entry) =>
    entry.fileName.endsWith(".css"),
  ).source;
  const faces = [...css.matchAll(/@font-face\s*{([^}]*)}/g)].map((m) => m[1]);
  assert.equal(faces.length, 2);
  for (const face of faces) {
    assert.match(face, /font-family:["']?Inter v3["']?/);
    assert.match(face, /font-weight:100 900/);
    assert.match(face, /url\(["']?data:font\/woff2;base64,/);
    assert.doesNotMatch(face, /https?:|local\(/);
  }
  assert.match(faces[0], /font-style:normal/);
  assert.match(faces[1], /font-style:italic/);
  assert.match(css, /Copyright \(c\) 2016-2020 The Inter Project Authors/);
  assert.match(css, /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.doesNotMatch(css, /:root|--font-sans|font-family:["']Inter["']/);
});

test("the registered compatibility family is valid in an authored story template", async () => {
  const css = await readFile(`${root}src/fonts/inter-3.19/fonts.css`, "utf8");
  const families = new Set(
    [...css.matchAll(/font-family:\s*"([^"]+)"/g)].map((match) => match[1]),
  );
  assert.equal(families.size, 1);
  const [family] = families;
  const base = await sampleDesign();
  const authored = { ...base, fonts: { ...base.fonts, family } };
  const parsed = parseTemplate(stringify(authored));
  assert.deepEqual(
    { direct: validateTemplate(authored), parsed: parsed.diagnostics },
    { direct: [], parsed: [] },
  );
  assert.equal(parsed.manifest.fonts.family, family);
  assert.ok(SHIPPED_FONTS.includes(family));
});

test("the full font notice survives the hosted and viewer CSS processing pipeline", async () => {
  const notice = (
    await readFile(`${root}src/fonts/inter-3.19/OFL.txt`, "utf8")
  ).trim();
  const result = await build({
    configFile: false,
    root,
    publicDir: false,
    logLevel: "silent",
    plugins: [tailwindcss()],
    css: { postcss: { plugins: [fontNotices()] } },
    build: {
      write: false,
      minify: true,
      assetsInlineLimit: Infinity,
      rollupOptions: {
        input: `${root}scripts/tests/fixtures/compatibility-fonts.css`,
      },
    },
  });
  const css = result.output.find((entry) =>
    entry.fileName.endsWith(".css"),
  ).source;
  assert.ok(css.includes(notice), "the complete unmodified font license ships");
  assert.equal((css.match(/@font-face\s*{/g) ?? []).length, 2);
});
