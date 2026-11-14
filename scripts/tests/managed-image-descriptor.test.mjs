import test from "node:test";
import assert from "node:assert/strict";
import {
  IMAGE_DESCRIPTOR_MAX_BYTES,
  IMAGE_DESCRIPTOR_TEXT_LIMITS,
  imageLinkDiagnostics,
  inspectImageDescriptor,
} from "../../server/managed/image-descriptor.mjs";
import { assetKind } from "../../server/managed/asset-kinds.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";

const HASH = `sha256:${"a".repeat(64)}`;
const OTHER = `sha256:${"b".repeat(64)}`;
const codes = (result) => result.diagnostics.map((d) => d.code);
const quoted = (text) => JSON.stringify(text);

test("a descriptor with every field at its limit is valid", () => {
  const fields = Object.entries(IMAGE_DESCRIPTOR_TEXT_LIMITS)
    .map(([key, limit]) => `${key}: ${quoted("x".repeat(limit))}`)
    .join("\n");
  const result = inspectImageDescriptor(`asset: ${HASH}\n${fields}\n`);
  assert.deepEqual(result, {
    valid: true,
    diagnostics: [],
    asset: HASH,
    fields: Object.fromEntries(
      Object.entries(IMAGE_DESCRIPTOR_TEXT_LIMITS).map(([key, limit]) => [
        key,
        "x".repeat(limit),
      ]),
    ),
  });
  assert.deepEqual(inspectImageDescriptor(`asset: "${HASH}"`), {
    valid: true,
    diagnostics: [],
    asset: HASH,
    fields: {},
  });
});

test("the limits are the registry's and the item's", () => {
  assert.equal(IMAGE_DESCRIPTOR_MAX_BYTES, 8000);
  assert.equal(assetKind("image").maxBytes, 8000);
  assert.deepEqual(IMAGE_DESCRIPTOR_TEXT_LIMITS, {
    title: 500,
    alt: 1000,
    caption: 2000,
    credit: 500,
  });
});

test("a missing asset is missing-field", () => {
  const result = inspectImageDescriptor("title: A picture\n");
  assert.equal(result.valid, false);
  assert.deepEqual(codes(result), ["missing-field"]);
  assert.equal(result.asset, null);
});

test("a malformed asset hash is refused", () => {
  for (const asset of [
    "sha256:abc",
    `sha256:${"A".repeat(64)}`,
    `sha1:${"a".repeat(64)}`,
    `sha256:${"a".repeat(65)}`,
    ` ${HASH}`,
    `${HASH}\\n`,
    "",
  ]) {
    const result = inspectImageDescriptor(`asset: ${quoted(asset)}`);
    assert.equal(result.valid, false, asset);
    assert.deepEqual(codes(result), ["bad-ref"], asset);
    assert.equal(result.asset, null);
  }
  for (const asset of ["1", "true", "null", "[a]", "{a: b}"]) {
    const result = inspectImageDescriptor(`asset: ${asset}`);
    assert.equal(result.valid, false, asset);
    assert.equal(result.asset, null);
  }
  assert.deepEqual(codes(inspectImageDescriptor("asset: 12")), [
    "wrong-field-type",
  ]);
});

test("an unknown key is unknown-prop, once however many there are", () => {
  const result = inspectImageDescriptor(
    `asset: ${HASH}\nsrc: https://example.com/a.png\nwidth: 4\n`,
  );
  assert.equal(result.valid, false);
  assert.deepEqual(codes(result), ["unknown-prop"]);
  assert.equal(result.asset, HASH);
  // No user text reaches a message.
  assert.ok(!result.diagnostics[0].message.includes("example.com"));
});

test("each text field is refused one character over its limit", () => {
  for (const [key, limit] of Object.entries(IMAGE_DESCRIPTOR_TEXT_LIMITS)) {
    const at = inspectImageDescriptor(
      `asset: ${HASH}\n${key}: ${quoted("é".repeat(limit))}`,
    );
    assert.equal(at.valid, true, `${key} at ${limit}`);
    const over = inspectImageDescriptor(
      `asset: ${HASH}\n${key}: ${quoted("é".repeat(limit + 1))}`,
    );
    assert.equal(over.valid, false, `${key} over ${limit}`);
    assert.deepEqual(codes(over), ["out-of-range"]);
    // DG-314: only well-formed text reaches a reader.
    assert.deepEqual(at.fields, { [key]: "é".repeat(limit) });
    assert.deepEqual(over.fields, {});
  }
  // Characters are code points: a surrogate pair counts once.
  const emoji = "\u{1F5BC}".repeat(IMAGE_DESCRIPTOR_TEXT_LIMITS.title);
  assert.equal(
    inspectImageDescriptor(`asset: ${HASH}\ntitle: ${quoted(emoji)}`).valid,
    true,
  );
});

test("a non-string text field is wrong-field-type", () => {
  for (const value of ["12", "true", "null", "[a, b]", "{a: b}", "1.5"]) {
    const result = inspectImageDescriptor(`asset: ${HASH}\ncaption: ${value}`);
    assert.equal(result.valid, false, value);
    assert.deepEqual(codes(result), ["wrong-field-type"], value);
    assert.equal(result.asset, HASH);
    assert.deepEqual(result.fields, {}, value);
  }
});

test("a descriptor that is not a mapping is wrong-type", () => {
  for (const text of ["", "# nothing\n", "- a\n- b\n", "just text", "42"]) {
    const result = inspectImageDescriptor(text);
    assert.equal(result.valid, false, text);
    assert.deepEqual(codes(result), ["wrong-type"], text);
  }
});

test("oversize or non-UTF-8 text is content-unreadable", () => {
  const padding = "x".repeat(IMAGE_DESCRIPTOR_MAX_BYTES);
  const over = inspectImageDescriptor(`asset: ${HASH}\n# ${padding}`);
  assert.deepEqual(codes(over), ["content-unreadable"]);
  // 8,000 bytes exactly is read; one more byte is not (a multi-byte character).
  const exact = `asset: ${HASH}\n#`;
  const fill = "x".repeat(
    IMAGE_DESCRIPTOR_MAX_BYTES - Buffer.byteLength(exact),
  );
  assert.equal(inspectImageDescriptor(exact + fill).valid, true);
  assert.deepEqual(codes(inspectImageDescriptor(exact + fill.slice(1) + "é")), [
    "content-unreadable",
  ]);
  assert.deepEqual(codes(inspectImageDescriptor(`asset: ${HASH}\n#\uD800`)), [
    "content-unreadable",
  ]);
  for (const notText of [null, undefined, 12, {}, Buffer.from("asset: x")])
    assert.deepEqual(codes(inspectImageDescriptor(notText)), [
      "content-unreadable",
    ]);
});

test("YAML that does not parse, aliases and duplicate keys are yaml-syntax", () => {
  for (const text of [
    "asset: [unclosed",
    "asset: 'open",
    `asset: ${HASH}\nasset: ${HASH}\n`,
    `base: &a ${HASH}\nasset: *a\n`,
    "\tasset: x",
  ]) {
    const result = inspectImageDescriptor(text);
    assert.equal(result.valid, false, text);
    assert.deepEqual(codes(result), ["yaml-syntax"], text);
  }
});

test("hostile input finishes fast and never throws", () => {
  const hostile = [
    "[".repeat(4000) + "]".repeat(4000),
    "{a: ".repeat(1500) + "}".repeat(1500),
    Array.from({ length: 450 }, (_, i) => `k${i}: &a${i} v`).join("\n"),
    "a: &x [*x, *x, *x]\n",
    // Billion laughs, nine levels of nine aliases each.
    Array.from(
      { length: 9 },
      (_, i) =>
        `l${i + 1}: &l${i + 1} [${Array(9)
          .fill(i ? `*l${i}` : '"lol"')
          .join(", ")}]`,
    ).join("\n"),
    "- ".repeat(3990),
    Array.from({ length: 1500 }, (_, i) => `${i}:`).join("\n"),
  ];
  for (const text of hostile) {
    assert.ok(Buffer.byteLength(text) <= IMAGE_DESCRIPTOR_MAX_BYTES);
    const started = performance.now();
    const result = inspectImageDescriptor(text);
    const elapsed = performance.now() - started;
    assert.equal(result.valid, false);
    assert.ok(result.diagnostics.length <= 6);
    assert.ok(elapsed < 1000, `${elapsed} ms`);
  }
});

test("every diagnostic has the dialect inspection's shape", () => {
  const result = inspectImageDescriptor(
    "asset: nope\ntitle: 5\nother: 1\ncaption: " + quoted("x".repeat(2001)),
  );
  assert.deepEqual(codes(result).sort(), [
    "bad-ref",
    "out-of-range",
    "unknown-prop",
    "wrong-field-type",
  ]);
  for (const d of result.diagnostics)
    assert.deepEqual(Object.keys(d).sort(), [
      "code",
      "message",
      "path",
      "severity",
      "stage",
    ]);
  assert.ok(result.diagnostics.every((d) => d.stage === "dialect"));
});

test("the link check refuses another hash and anything but one object", () => {
  assert.deepEqual(imageLinkDiagnostics(HASH, [HASH]), []);
  // A missing or malformed hash is the descriptor's own diagnostic.
  assert.deepEqual(imageLinkDiagnostics(null, [HASH]), []);
  for (const [asset, linked] of [
    [HASH, [OTHER]],
    [HASH, []],
    [HASH, [HASH, OTHER]],
    [null, []],
    [HASH, null],
  ]) {
    const found = imageLinkDiagnostics(asset, linked);
    assert.equal(found.length, 1);
    assert.deepEqual(Object.keys(found[0]).sort(), [
      "code",
      "message",
      "severity",
      "stage",
    ]);
    assert.equal(found[0].severity, "error");
    assert.equal(found[0].stage, "dependency");
    assert.equal(found[0].code, "ref-invalid");
  }
});

test("content inspection reads an image without the content engine", async () => {
  const content = createContentCompatibility({
    loadEngine: () => {
      throw new Error("the engine is not loaded for an image");
    },
  });
  const valid = await content.inspectContent({
    kind: "image",
    yamlText: `asset: ${HASH}\ncaption: A picture\n`,
  });
  assert.equal(valid.kind, "image");
  assert.equal(valid.ok, true);
  assert.equal(valid.canPublish, true);
  assert.equal(valid.status, "valid");
  assert.deepEqual(valid.issues, []);
  assert.deepEqual(valid.dependencyManifest.entries, []);
  const invalid = await content.inspectContent({
    kind: "image",
    yamlText: "caption: no asset\n",
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.status, "invalid");
  assert.deepEqual(
    invalid.issues.map((d) => d.code),
    ["missing-field"],
  );
  await assert.rejects(
    content.inspectContent({
      kind: "image",
      yamlText: `asset: ${HASH}`,
      dependencies: [{}],
    }),
    TypeError,
  );
});
