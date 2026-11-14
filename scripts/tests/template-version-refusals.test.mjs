import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import YAML from "yaml";
import { checkTemplateApproval } from "../../server/managed/story-templates.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";

/**
 * DG-228 D3 (owner rule: what a person reads names no id). A refused template approval
 * (`template-version-refused`, shown as the 422 sentence) explains itself in plain words:
 * versions stay, but no kind, layout, region or template name appears in a reason. The keys
 * stay in the version rules' machine `path`s and in the template text its author edits.
 */
const NAME = "house-brand";
const base = { ...(await sampleDesign()), template: NAME, version: "1.0.0" };
const manifest = (version, change = () => {}) => {
  const next = structuredClone(base);
  next.version = version;
  change(next);
  return next;
};
const withoutSection = (m) => {
  delete m.layouts.section;
  delete m.parts.section;
  for (const kind of Object.values(m.kinds ?? {}))
    kind.outline = kind.outline?.filter((layout) => layout !== "section");
};
const withoutKind = (m) => {
  delete m.kinds["customer-pitch"];
};
const withoutRegion = (m) => {
  const [layout, def] = Object.entries(m.layouts).find(
    ([, value]) => Object.keys(value.regions ?? {}).length > 1,
  );
  const region = Object.keys(def.regions).find((name) => name !== def.main);
  delete def.regions[region];
  return { layout, region };
};

/** A transaction holding the given publications ({ documentId, manifest }), each current. */
const txOf = (publications) => {
  const texts = new Map();
  const rows = publications.map(({ documentId, manifest: m }) => {
    const revisionId = randomUUID();
    texts.set(revisionId, YAML.stringify(m));
    return { documentId, revisionId, current: true };
  });
  return {
    presentationTemplates: {
      lockName: async () => {},
      publications: async () => rows,
      revisionText: async (id) =>
        texts.has(id) ? { text: texts.get(id) } : null,
    },
  };
};
const refusal = async (tx, documentId, next) => {
  try {
    await checkTemplateApproval(tx, {
      documentId,
      text: YAML.stringify(next),
    });
  } catch (error) {
    assert.equal(error.code, "template-version-refused");
    return error.reasons;
  }
  assert.fail("the approval was not refused");
};
const assertNoIds = (reasons, ids) => {
  assert.ok(reasons.length > 0);
  for (const reason of reasons)
    for (const id of ids)
      assert.equal(reason.includes(id), false, `${id} in "${reason}"`);
};

test("a removal published below major is refused in plain words, with its versions", async () => {
  const doc = randomUUID();
  const tx = txOf([{ documentId: doc, manifest: base }]);
  const region = structuredClone(base);
  const { layout, region: regionName } = withoutRegion(region);
  region.version = "1.1.0";
  for (const [next, ids, sentence] of [
    [
      manifest("1.1.0", withoutSection),
      ["section", NAME],
      "This version removes or narrows a layout.",
    ],
    [
      manifest("1.1.0", withoutKind),
      ["customer-pitch", NAME],
      "This version removes or narrows a story kind.",
    ],
    [
      region,
      [`Layout ${layout}`, ` ${layout}:`, `region ${regionName}`, NAME],
      "This version removes or narrows a region of a layout.",
    ],
  ]) {
    const reasons = await refusal(tx, doc, next);
    assertNoIds(reasons, ids);
    assert.equal(reasons.length, 1);
    assert.ok(
      reasons[0].startsWith(
        "Version 1.1.0 is a minor release after 1.0.0, but the change needs a major release. ",
      ),
      reasons[0],
    );
    assert.ok(reasons[0].includes(sentence), reasons[0]);
  }
});

test("a taken or changed template name is refused without naming either name", async () => {
  const doc = randomUUID();
  const other = randomUUID();
  const taken = await refusal(
    txOf([{ documentId: other, manifest: base }]),
    doc,
    manifest("1.0.0"),
  );
  assertNoIds(taken, [NAME]);
  assert.match(taken[0], /already publishes/);

  const renamed = await refusal(
    txOf([{ documentId: doc, manifest: base }]),
    doc,
    { ...manifest("1.1.0"), template: "other-brand" },
  );
  assertNoIds(renamed, [NAME, "other-brand"]);
  assert.match(renamed[0], /cannot rename/);
});
