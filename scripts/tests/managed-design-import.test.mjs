import assert from "node:assert/strict";
import test from "node:test";
import { parse } from "yaml";

import {
  MAX_IMPORT_FILE_BYTES,
  extractImport,
  extractorRefusal,
  importFile,
  importedPackageTexts,
  storablePicture,
} from "../../server/managed/design-import.mjs";
import {
  MAX_PACKAGE_CHECKS,
  checksProblems,
  packageChecks,
  sameChecks,
  validatePackage,
  withoutChecks,
} from "../../server/managed/design-packages.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

/**
 * DG-609 deliverable D1: the import mapper, the "check this" marks of a package text and the
 * file bounds of an import. The service, route and database cases live in the route, MCP and
 * folder design system suites.
 */

const MARK = (part, key, from = "slide 1") => ({ part, key, from });

function imported(overrides = {}) {
  return {
    data: {
      name: null,
      packageName: null,
      version: null,
      description: "A calm system for harbour pilots.",
      colours: [
        { role: "slide.title", light: "#123456", dark: "#abcdef" },
        { role: "no-such-role", light: "#000000" },
      ],
      type: [],
      scale: [],
      logos: { light: "harbour-logo", dark: null, others: [] },
      artwork: [],
      rules: ["Keep a clear space around the logo."],
    },
    checks: [],
    problems: [{ line: 3, message: "A row could not be read." }],
    pictures: [],
    ...overrides,
  };
}

test("the mapper writes the imported values into the Empty, from Base texts and reports the rest", () => {
  const out = importedPackageTexts({
    name: "harbour",
    label: "Harbour",
    imported: imported(),
  });
  const theme = out.members.find((m) => m.kind === "theme");
  assert.ok(theme, "the start's theme is kept");
  assert.match(theme.text, /#123456/i);
  assert.match(theme.text, /#abcdef/i);
  assert.match(
    theme.text,
    /# - Keep a clear space around the logo\./,
    "a rule is a comment line of the theme",
  );
  assert.equal(
    parse(out.text).description,
    "A calm system for harbour pilots.",
  );
  assert.equal(out.report.brought.colours > 0, true);
  assert.equal(out.report.brought.rules, 1);
  assert.ok(
    out.report.notImported.some(
      (row) => row.part === "colours" && row.key === "no-such-role",
    ),
    "an unknown role is reported",
  );
  assert.ok(
    out.report.notImported.some(
      (row) => row.part === "logos" && row.key === "harbour-logo",
    ),
    "a logo slug no stored picture holds is reported",
  );
  assert.deepEqual(out.report.problems, [
    { line: 3, message: "A row could not be read." },
  ]);
  assert.equal(out.report.checks, 0);
  assert.deepEqual(packageChecks(out.text), [], "DESIGN.md carries no mark");
  assert.deepEqual(validatePackage(parse(out.text)), []);
});

test("the request's name and label win over the file's", () => {
  const data = { ...imported().data, name: "Other", packageName: "other" };
  const out = importedPackageTexts({
    name: "harbour",
    label: "Harbour",
    imported: imported({ data }),
  });
  const manifest = parse(out.text);
  assert.equal(manifest.package, "harbour");
  assert.equal(manifest.version, "1.0.0");
});

test("an extractor's marks become the package's checks list", () => {
  const checks = [MARK("colours", "slide.title"), MARK("brand", "description")];
  const out = importedPackageTexts({
    name: "harbour",
    label: "Harbour",
    imported: imported({ checks }),
  });
  assert.deepEqual(packageChecks(out.text), checks);
  assert.equal(out.report.checks, 2);
  assert.deepEqual(validatePackage(parse(out.text)), []);
});

test("the checks list is bounded: parts, short one-line texts, no duplicates, at most 500", () => {
  assert.deepEqual(checksProblems([MARK("colours", "slide.title")]), []);
  assert.ok(checksProblems("all").length, "not a list");
  assert.ok(checksProblems([MARK("fonts", "body")]).length, "unknown part");
  assert.ok(checksProblems([MARK("colours", "")]).length, "empty key");
  assert.ok(checksProblems([MARK("colours", "a\nb")]).length, "two lines");
  assert.ok(checksProblems([MARK("colours", "x".repeat(201))]).length);
  assert.ok(
    checksProblems([{ ...MARK("colours", "a"), extra: 1 }]).length,
    "unknown field",
  );
  assert.ok(
    checksProblems([MARK("colours", "a"), MARK("colours", "a", "slide 2")])
      .length,
    "the same part and key twice",
  );
  const many = Array.from({ length: MAX_PACKAGE_CHECKS + 1 }, (_, i) =>
    MARK("colours", `role-${i}`),
  );
  assert.ok(checksProblems(many).length, "more than 500");
  assert.deepEqual(checksProblems(many.slice(0, MAX_PACKAGE_CHECKS)), []);
});

test("sameChecks compares part, key and from in any order", () => {
  const a = [MARK("colours", "x"), MARK("type", "body")];
  assert.equal(sameChecks(a, [...a].reverse()), true);
  assert.equal(sameChecks(a, a.slice(1)), false, "a dropped mark");
  assert.equal(
    sameChecks(a, [...a, MARK("scale", "Slide title")]),
    false,
    "an added mark",
  );
  assert.equal(
    sameChecks(a, [MARK("colours", "x", "slide 9"), MARK("type", "body")]),
    false,
    "a reworded from",
  );
});

const MARKED = `# The package of an imported system.
package: harbour
label: Harbour
version: 1.0.0
theme: harbour
# Values read from the deck; confirm each one.
checks:
  - part: colours
    key: slide.title
    from: slide 1
  - part: type
    key: body
    from: slide 2
`;

test("withoutChecks removes only the named marks and keeps every comment", () => {
  const one = withoutChecks(MARKED, [{ part: "colours", key: "slide.title" }]);
  assert.deepEqual(one.confirmed, [MARK("colours", "slide.title")]);
  assert.deepEqual(packageChecks(one.text), [MARK("type", "body", "slide 2")]);
  assert.match(one.text, /# The package of an imported system\./);
  assert.match(one.text, /# Values read from the deck; confirm each one\./);
  const all = withoutChecks(MARKED, "all");
  assert.equal(all.confirmed.length, 2);
  assert.equal(parse(all.text).checks, undefined, "the key goes when empty");
  assert.match(all.text, /# The package of an imported system\./);
});

test("withoutChecks refuses a mark the text does not hold and an empty list", () => {
  for (const keys of [[{ part: "colours", key: "other" }], []])
    assert.throws(
      () => withoutChecks(MARKED, keys),
      (error) => error instanceof StoreError && error.code === "invalid-input",
    );
  assert.throws(() => withoutChecks("package: harbour\n", "all"), StoreError);
});

test("an import file: the right field for its format, canonical base64, 413 past 5 MiB", () => {
  assert.equal(importFile({ format: "design-md", text: "# A\n" }), "# A\n");
  assert.throws(
    () => importFile({ format: "design-md", file: "AAAA" }),
    (e) => e.code === "invalid-input",
  );
  assert.throws(
    () => importFile({ format: "pptx", file: "not base64!" }),
    (e) => e.code === "invalid-input",
  );
  assert.deepEqual([...importFile({ format: "pdf", file: "AAEC" })], [0, 1, 2]);
  const big = Buffer.alloc(MAX_IMPORT_FILE_BYTES + 3).toString("base64");
  assert.throws(
    () => importFile({ format: "pptx", file: big }),
    (e) =>
      e.code === "invalid-upload" &&
      e.upload.status === 413 &&
      e.upload.code === "payload-too-large",
  );
});

test("a format without its reader is refused with import-format-unavailable before anything else", async () => {
  await assert.rejects(
    extractImport({ format: "pptx", file: "AAAA" }),
    (e) =>
      e instanceof StoreError &&
      e.code === "invalid-content" &&
      e.rule === "import-format-unavailable",
  );
});

test("an extractor's own failures map to 413 or 422, never a bare error", async () => {
  const tooBig = Object.assign(new Error("deck too large"), {
    code: "slides-too-large",
  });
  const damaged = Object.assign(new Error("bad zip"), { code: "package" });
  for (const [error, status] of [
    [tooBig, 413],
    [Object.assign(new Error("x"), { status: 413 }), 413],
    [damaged, 422],
  ]) {
    const extractors = {
      pptx: () => {
        throw error;
      },
    };
    await assert.rejects(
      extractImport({ format: "pptx", file: "AAAA" }, { extractors }),
      (e) => e.code === "invalid-upload" && e.upload.status === status,
    );
  }
  const bug = new TypeError("a bug");
  assert.equal(extractorRefusal(bug), bug, "a programming error stays itself");
});

test("the picture seam maps the extractors' shape to the store's", async () => {
  const bytes = Buffer.from([1, 2, 3]);
  assert.deepEqual(
    storablePicture({
      slug: "harbour-logo",
      name: "Harbour logo",
      mediaType: "image/png",
      bytes,
      use: "logo",
    }),
    {
      slug: "harbour-logo",
      label: "Harbour logo",
      format: "image/png",
      kind: "logo",
      bytes,
    },
  );
  const out = await extractImport(
    { format: "pptx", file: "AAAA" },
    {
      extractors: {
        pptx: () => ({
          data: {},
          checks: [MARK("logos", "light")],
          problems: [],
          pictures: [
            {
              slug: "a",
              name: "A",
              mediaType: "image/svg+xml",
              bytes,
              use: "x",
            },
          ],
        }),
      },
    },
  );
  assert.deepEqual(out.pictures[0].label, "A");
  assert.deepEqual(out.checks, [MARK("logos", "light")]);
});
