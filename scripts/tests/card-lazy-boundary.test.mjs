import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// The details card imports the diagram store. A static import of it (or of the box card) from
// the edge or capability-box modules re-opens the compile-text import cycle, which shows up in
// tests as "__vite_ssr_import_N__ before initialization". Dynamic import() is the allowed seam.
// The closing quote is anchored so `details-card-body` (a pure module) does not match.
const root = fileURLToPath(new URL("../../", import.meta.url));
const FORBIDDEN =
  /^import\s[^;]*from\s+["'][^"']*(details-card|box-details-card|diagram-store)["']/m;

const files = [
  ...readdirSync(`${root}src/edges`, { recursive: true })
    .filter((name) => /\.(ts|tsx)$/.test(name))
    .map((name) => `src/edges/${name}`),
  "src/visual/capability-box-node.tsx",
];

test("the guard pattern tells the card from its pure body", () => {
  assert.match(
    'import { CardBody } from "../interaction/details-card";',
    FORBIDDEN,
  );
  assert.match('import { s } from "../state/diagram-store";', FORBIDDEN);
  assert.doesNotMatch(
    'import { DetailsCardBody } from "../interaction/details-card-body";',
    FORBIDDEN,
  );
  assert.doesNotMatch(
    'const m = import("../interaction/details-card");',
    FORBIDDEN,
  );
});

test("edge and capability-box modules reach the details card only through a dynamic import", () => {
  assert.ok(files.length > 5);
  for (const file of files)
    assert.doesNotMatch(
      readFileSync(`${root}${file}`, "utf8"),
      FORBIDDEN,
      file,
    );
});
