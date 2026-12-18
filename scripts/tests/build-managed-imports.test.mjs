// DG-144: the managed build's import scan ignores whole-line comments (bundled packages keep
// example imports in their doc comments) and still finds every real import.
import assert from "node:assert/strict";
import { test } from "node:test";
import { importSpecifiers } from "../build-managed.mjs";

test("example imports in comment lines are not imports", () => {
  assert.deepEqual(
    importSpecifiers(" *   import {unified} from 'unified'"),
    [],
  );
  assert.deepEqual(importSpecifiers('  // import x from "y"'), []);
  assert.deepEqual(
    importSpecifiers(
      "/**\n * @example\n *   import {unified} from 'unified'\n */\n",
    ),
    [],
  );
  assert.deepEqual(importSpecifiers("/* start\nimport a from 'b'\nend */"), [
    "b",
  ]);
});

test("real imports are still found", () => {
  assert.deepEqual(
    importSpecifiers(
      [
        'import x from "a"',
        'export * from "b"',
        'import {\n  c,\n} from "c"',
        'import "d"',
        'const m = import("e")',
        '/* c */ import f from "f"',
      ].join(";\n"),
    ),
    ["a", "b", "c", "d", "e", "f"],
  );
});

test("a quoted word ending in from is not an import", () => {
  // DG-563: an exported list of value names holds "change.from"; the scan read
  // the text up to the next quote as a package named ",\n  ".
  assert.deepEqual(
    importSpecifiers(
      'export const NAMES = [\n  "change.from",\n  "gap.text",\n  "from",\n];\n',
    ),
    [],
  );
});
