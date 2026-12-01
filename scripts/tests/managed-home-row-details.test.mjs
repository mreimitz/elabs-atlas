/**
 * DG-502: the pure parts of the Home row details. A template update's version
 * step (`templateStep`, against the template document's previous publication)
 * and a product update's headline (`releaseHeadline`, `releaseHeadlines`, from
 * the release notes). The database reads around them are in
 * scripts/integration/managed-home-needs-since.test.mjs.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { templateStep } from "../../server/managed/home-needs-services.mjs";
import {
  HEADLINE_MAX,
  releaseHeadline,
  releaseHeadlines,
} from "../../server/managed/home-since-services.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("a template step compares the same template's previous version", () => {
  const at = (version, template = "quarterly") => ({ template, version });
  assert.deepEqual(templateStep(at("1.3.0"), at("1.2.4")), { step: "minor" });
  assert.deepEqual(templateStep(at("1.2.5"), at("1.2.4")), { step: "patch" });
  assert.deepEqual(templateStep(at("2.0.0"), at("1.9.9")), { step: "major" });
});

test("no step without a previous publication, for another template, or for a version that is not higher", () => {
  const at = (version, template = "quarterly") => ({ template, version });
  assert.deepEqual(templateStep(at("1.3.0"), null), {});
  assert.deepEqual(templateStep(null, at("1.2.0")), {});
  assert.deepEqual(templateStep(at("1.3.0"), at("1.2.0", "monthly")), {});
  assert.deepEqual(templateStep(at("1.2.0"), at("1.2.0")), {});
  assert.deepEqual(templateStep(at("1.2.0"), at("1.3.0")), {});
});

test("a headline is the note title as one plain line", () => {
  assert.equal(
    releaseHeadline("Folder shares on Home"),
    "Folder shares on Home",
  );
  assert.equal(
    releaseHeadline("  Faster\tsearch\n\nand\u0007 shares  "),
    "Faster search and shares",
  );
  for (const empty of ["", "   ", "\u0000\n", null, undefined, 7, {}])
    assert.equal(releaseHeadline(empty), null, JSON.stringify(empty));
});

test("a headline is cut to its fixed maximum in characters, not bytes", () => {
  assert.equal(HEADLINE_MAX, 120);
  const long = "é".repeat(HEADLINE_MAX + 30);
  assert.equal([...releaseHeadline(long)].length, HEADLINE_MAX);
  const exact = "a".repeat(HEADLINE_MAX);
  assert.equal(releaseHeadline(exact), exact);
  // A cut that ends on a space leaves no trailing space.
  const spaced = `${"a".repeat(HEADLINE_MAX - 1)} tail`;
  assert.equal(releaseHeadline(spaced), "a".repeat(HEADLINE_MAX - 1));
  // A character outside the basic plane counts once and is never split.
  const astral = "😀".repeat(HEADLINE_MAX + 1);
  assert.equal(releaseHeadline(astral), "😀".repeat(HEADLINE_MAX));
});

test("release headlines map each version to its first titled note", () => {
  const map = releaseHeadlines([
    { version: "2.4.0", title: "Folder shares on Home", paragraphs: [] },
    { version: "2.4.0", title: "A second note" },
    { version: "2.3.0", title: "  " },
    { version: "2.2.0" },
    { title: "No version" },
    null,
  ]);
  assert.deepEqual([...map], [["2.4.0", "Folder shares on Home"]]);
  assert.equal(releaseHeadlines(undefined).size, 0);
  assert.equal(releaseHeadlines({}).size, 0);
});

test("the composition hands the release notes to the since read", () => {
  const source = readFileSync(`${root}server/managed/composition.mjs`, "utf8");
  assert.match(
    source,
    /createHomeSince\(\{\s*\.\.\.catalogConfig,\s*releases: announcementReleases,?\s*\}\)/,
  );
});
