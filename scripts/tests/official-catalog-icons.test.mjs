import test from "node:test";
import assert from "node:assert/strict";
import {
  officialGenericIcons as officialGenericIconsOf,
  replaceGenericIcons,
} from "../../server/managed/official-catalog-icons.mjs";

// DG-347: the curated collection's conventions are pack data (release.curation). These cases prove
// the mechanism with a made-up organization's conventions (Qbit: id prefix `qbit-`, icon set
// `qbit-generic`, retired folder `generic/qbit-icons`), so they hold under every pack; the same
// cases on the active pack's own curation are a pack check (pack/<id>/checks/<this file name>).
const curation = {
  vendor: "generic",
  version: 2,
  idPrefix: "qbit-",
  iconSet: "qbit-generic",
  retiredFolder: "generic/qbit-icons",
  baseline: { parts: {}, folders: {}, entries: {} },
};
const officialGenericIcons = (release) =>
  officialGenericIconsOf({ curation, ...release });

const icons = new Map([
  ["user", "qbit-generic/person"],
  ["cloud", "qbit-generic/cloud"],
]);

test("icon aliases are replaced locally; shared anchors fail without changing custom entries", () => {
  const source =
    "custom: {icon: &old lucide/user}\nuser:\n  icon: *old # keep anchor owner\n";
  assert.equal(
    replaceGenericIcons(source, icons),
    source.replace("*old", "qbit-generic/person"),
  );
  for (const text of [
    "user:\n  icon: &old lucide/user\ncustom: {icon: *old}\n",
    "user: &shared\n  icon: lucide/user\ncustom: *shared\n",
    "custom: &shared {icon: lucide/user}\nuser: *shared\n",
  ])
    assert.throws(() => replaceGenericIcons(text, icons), {
      code: "invalid-input",
    });
});

test("official icon upgrade changes only known Generic icon tokens", () => {
  const source =
    '# custom\nuser:\n  name: "My user"\n  icon: custom/my-user # preserved\n  description: |\n    Business text.\ncloud: {icon: lucide/cloud, tags: [custom]}\ncustom: {icon: custom/logo}\n';
  const next = replaceGenericIcons(source, icons);
  assert.equal(
    next,
    source
      .replace("custom/my-user", "qbit-generic/person")
      .replace("lucide/cloud", "qbit-generic/cloud"),
  );
  assert.equal(replaceGenericIcons(next, icons), next);
});

test("official icon upgrade adds removed icon fields without adding deleted entries", () => {
  assert.equal(
    replaceGenericIcons("user:\n  name: Custom\n", icons),
    "user:\n  icon: qbit-generic/person\n  name: Custom\n",
  );
  assert.equal(
    replaceGenericIcons("user: {}\n", icons),
    "user: {icon: qbit-generic/person}\n",
  );
  assert.equal(
    replaceGenericIcons("user: {name: Custom}\n", icons),
    "user: {icon: qbit-generic/person, name: Custom}\n",
  );
  assert.equal(
    replaceGenericIcons("custom: {icon: custom/logo}\n", icons),
    "custom: {icon: custom/logo}\n",
  );
});

test("official upgrade mapping excludes non-Generic release sources and non-official refs", () => {
  assert.equal(
    officialGenericIcons({
      parts: { other: "user: {icon: qbit-generic/person}" },
    }),
    null,
  );
  assert.equal(
    officialGenericIcons({ parts: { generic: "user: {icon: lucide/user}" } }),
    null,
  );
  assert.deepEqual(
    officialGenericIcons({
      parts: {
        generic:
          "user: {icon: qbit-generic/person}\ncloud: {icon: custom/cloud}",
      },
    }),
    new Map([["user", "qbit-generic/person"]]),
  );
  for (const text of ["user: [", "[]", "user: {icon: {nested: invalid}}"])
    assert.throws(() => replaceGenericIcons(text, icons), {
      code: "invalid-input",
    });
});
