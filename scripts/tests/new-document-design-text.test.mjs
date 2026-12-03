import assert from "node:assert/strict";
import { test } from "node:test";
import YAML from "yaml";
import {
  declaredDocumentDesignName,
  newDocumentDesignText,
  parseDocumentDesign,
} from "../../server/managed/document-design.mjs";

test("new independent document designs have valid safe manifests and plain default", () => {
  for (const family of [undefined, "plain", "whitepaper", "basic"]) {
    for (const label of [
      "Acme",
      "Acme: design",
      "'quoted'",
      "# Heading",
      "true",
    ]) {
      const text = newDocumentDesignText({ name: "acme", label, family });
      assert.deepEqual(YAML.parse(text), {
        design: "acme",
        version: "1.0.0",
        theme: "base",
        family: family ?? "plain",
        label,
      });
      assert.equal(declaredDocumentDesignName(text), "acme");
      assert.equal(parseDocumentDesign(text).diagnostics.length, 0);
    }
  }
  assert.equal(
    declaredDocumentDesignName("design: unfinished\nfamily: invalid\n"),
    "unfinished",
  );
  for (const text of ["design: [", "[]", "design: 42", "theme: other"])
    assert.equal(declaredDocumentDesignName(text), null);
});

test("document design identities use YAML semantics for quoted and flow manifests", () => {
  for (const text of [
    '"design": campaign-basic\n',
    "'design': campaign-basic\n",
    "{design: campaign-basic, family: basic}\n",
    String.raw`design: "campaign-\x62asic"`,
    String.raw`"des\u0069gn": campaign-basic`,
    "label: &identity campaign-basic\ndesign: *identity\n",
  ])
    assert.equal(declaredDocumentDesignName(text), "campaign-basic", text);
});
