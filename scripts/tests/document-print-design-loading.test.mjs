import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { loadPrintDesign } = (
  await runnerImport(
    `${root}src/managed/document-export/load-print-design.ts`,
    { root, configFile: false, logLevel: "error", plugins: [atlasPack()] },
  )
).module;

const unavailable = () => ({
  getDesignArea: async () => {
    throw new Error("design service unavailable");
  },
});
function brokenThemeClient(name) {
  return {
    getDesignArea: async () => ({
      value: {
        children: {
          items: [
            { id: "documents", slot: "design-documents" },
            { id: "themes", slot: "design-themes" },
          ],
        },
      },
    }),
    listLibrary: async ({ folderId }) => ({
      items:
        folderId === "documents"
          ? [{ id: "design", kind: "document-design" }]
          : [{ id: "unrelated-theme", kind: "theme" }],
    }),
    getPublishedDocument: async (id) => {
      if (id !== "design") throw new Error("unrelated theme unreadable");
      return {
        document: { id },
        publication: { id: "publication", createdAt: "2026-12-03T00:00:00Z" },
        snapshot: {
          root: {
            yaml: JSON.stringify({
              design: name,
              version: "1.0.0",
              family: "whitepaper",
              theme: "corporate",
              zones: {
                art: {
                  on: "cover",
                  anchor: "top-right",
                  content: { art: "existing-art" },
                },
              },
            }),
          },
        },
      };
    },
  };
}

test("plain and whitepaper retain their original rendering fallback when design reads fail", async () => {
  for (const name of ["plain", "whitepaper"]) {
    const result = await loadPrintDesign(unavailable(), name, { design: name });
    assert.equal(result.id, name);
    assert.equal(result.theme, undefined);
    if (name === "whitepaper") assert.ok(result.placements.length > 0);
  }
});

test("an unrelated unreadable theme does not remove a legacy document's published placements", async () => {
  const result = await loadPrintDesign(
    brokenThemeClient("whitepaper"),
    "whitepaper",
    null,
  );
  assert.equal(result.id, "whitepaper");
  assert.equal(result.theme, undefined);
  assert.equal(result.placements[0].art, "design/existing-art");
  assert.equal(result.placements[0].at, "top-right");
});

test("custom designs fail clearly instead of rendering a built-in substitute", async () => {
  await assert.rejects(
    loadPrintDesign(unavailable(), "brand-basic", null),
    /design “brand-basic” could not be loaded/,
  );
  await assert.rejects(
    loadPrintDesign(brokenThemeClient("brand-basic"), "brand-basic", null),
    /theme for document design “brand-basic” could not be loaded/,
  );
});
