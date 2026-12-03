import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  createDesignIndex,
  resolveTheme,
} from "../../src/spec/theme-resolution.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { documentThemeArtSources } = (
  await runnerImport(
    `${root}src/managed/document-export/theme-art-sources.ts`,
    { root, configFile: false, logLevel: "error" },
  )
).module;

test("printing a theme keeps retired artwork null and resolves its other pictures", () => {
  const hash = "a".repeat(64);
  const { effective } = resolveTheme(
    {
      kind: "theme",
      data: {
        theme: "print-art-test",
        version: "1.0.0",
        artwork: {
          retired: null,
          active: { image: `sha256:${hash}`, format: "png" },
        },
      },
    },
    createDesignIndex({ themes: [] }),
  );
  assert.equal(effective.artwork.retired, null);
  const sources = documentThemeArtSources(effective);
  assert.equal(sources["design/retired"], null);
  assert.equal(
    sources["design/active"],
    `/api/v1/theme-artwork?image=sha256%3A${hash}`,
  );
  assert.equal(Object.hasOwn(sources, "design/not-defined"), false);
});
