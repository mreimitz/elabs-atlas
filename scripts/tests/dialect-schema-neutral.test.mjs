// DG-352 — the base dialect schemas (schema/arch-diagram.v0|v1|v2.schema.json) name no
// organization: no pack id, organization name or icon set of any pack other than the neutral one.
// A pack's own wording lives in its spelled schemas (pack/<id>/schema/, docs/organization-pack.md).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const SCHEMAS = ["v0", "v1", "v2"].map(
  (v) => `schema/arch-diagram.${v}.schema.json`,
);
const escape = (word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The words that name each non-neutral pack: its id, organization names and icon sets. */
const packWords = () =>
  readdirSync(join(root, "pack"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== "neutral")
    .flatMap((entry) => {
      let manifest;
      try {
        manifest = JSON.parse(
          readFileSync(join(root, "pack", entry.name, "pack.json"), "utf8"),
        );
      } catch {
        return [];
      }
      return [
        manifest.id,
        manifest.organization?.name,
        manifest.organization?.shortName,
        ...(manifest.icons?.sets ?? []).map((set) => set.name),
      ].filter(Boolean);
    });

test("the base dialect schemas name no organization pack", () => {
  const words = [...new Set(packWords())];
  for (const file of SCHEMAS) {
    const text = readFileSync(join(root, file), "utf8");
    for (const word of words)
      assert.doesNotMatch(
        text,
        new RegExp(`\\b${escape(word)}\\b`, "i"),
        `${file} names ${word}`,
      );
  }
});
