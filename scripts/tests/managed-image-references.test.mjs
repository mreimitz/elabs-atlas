import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  documentImageDestinations,
  documentImageReferences,
  documentWorkspaceImages,
} from "../../server/managed/document-assets.mjs";
import {
  directiveAccepts,
  imageAccepts,
  MAX_DOCUMENT_PINS,
  REFERENCE_MESSAGES,
} from "../../server/managed/document-pins.mjs";
import { resolveEmbeds } from "../../server/managed/document-resolution.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { parseDocumentReferences } = (
  await runnerImport(`${root}src/managed/document-embeds.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

// DG-145 step 3: Markdown images with a ws/ destination are references to an
// Image asset: the scan, the kind rules and the resolver's `images`.

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const A = id(1),
  B = id(2),
  C = id(3);
const LETTERS = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
const ws = (text) => documentWorkspaceImages(text).map((r) => r.id);

// The scan ------------------------------------------------------------------

test("ws/ images are found in prose, lists, tables and block quotes, with the ws/<id> range", () => {
  const text = [
    `Intro ![one](ws/${A}) here.`,
    "",
    `- item ![two](ws/${B})`,
    `1. ordered ![again](ws/${A} "title")`,
    "",
    "| a | b |",
    "| - | - |",
    `| ![cell](ws/${C}) | x |`,
    "",
    `> quoted ![q](<ws/${B}>)`,
  ].join("\n");
  assert.deepEqual(ws(text), [A, B, A, C, B]);
  for (const { id: found, range } of documentWorkspaceImages(text))
    assert.equal(text.slice(range[0], range[1]), `ws/${found}`);
});

test("ws/ images are skipped in code spans, fences, front matter, part heads and links", () => {
  const text = [
    "---",
    "kind: research",
    `cover: ![x](ws/${A})`,
    "---",
    `\`![code](ws/${A})\` and [link](ws/${A}) and \\![escaped](ws/${A})`,
    "```md",
    `![fenced](ws/${A})`,
    "```",
    '::part{path="notes/a"}',
    "---",
    `cover: ![head](ws/${A})`,
    "---",
    `[![badge](ws/${B})](ws/${C})`,
  ].join("\n");
  assert.deepEqual(ws(text), [B], "only the image inside the link counts");
});

test("only a canonical lowercase uuid that closes the destination is a reference", () => {
  for (const text of [
    `![u](ws/${LETTERS.toUpperCase()})`,
    `![u](ws/${LETTERS.replace("b", "B")})`,
    `![s](ws/${A.slice(0, 35)})`,
    `![f](ws/${A}#node)`,
    `![p](ws/${A}/more)`,
    `![a](<ws/${A})`,
    `![w](  ws:${A})`,
    `![d](./ws/${A})`,
  ])
    assert.deepEqual(ws(text), [], text);
  assert.deepEqual(ws(`![t](\n  ws/${A}\n)`), [A], "one line break may lead");
  assert.deepEqual(ws(`![t](<ws/${A}> "t")`), [A], "angle form");
  assert.deepEqual(ws(`![l](ws/${LETTERS})`), [LETTERS]);
});

test("the asset: results stay exactly the same beside ws/ images", () => {
  const assetsOnly = [
    `Intro ![alt](asset:${A}) and [link](asset:${B}).`,
    `\`![code](asset:${B})\` then ![two](<asset:${B}> "title")`,
  ].join("\n");
  const at = (needle, from, skip = 0) => {
    const start = mixed.indexOf(needle, from) + skip;
    return [start, start + 42];
  };
  const mixed = [
    `Intro ![alt](asset:${A}) and [link](asset:${B}).`,
    `\`![code](asset:${B})\` then ![two](<asset:${B}> "title")`,
    `![image](ws/${C}) ![second](<ws/${A}>)`,
  ].join("\n");
  assert.deepEqual(
    documentImageReferences(mixed),
    documentImageReferences(assetsOnly),
  );
  assert.deepEqual(documentImageReferences(mixed), [
    { id: A, range: at(`asset:${A}`, 0) },
    { id: B, range: at(`<asset:${B}>`, 0, 1) },
  ]);
  const both = documentImageDestinations(mixed);
  assert.deepEqual(both.assets, documentImageReferences(mixed));
  assert.deepEqual(
    both.images.map((r) => r.id),
    [C, A],
  );
  assert.deepEqual(documentImageDestinations(null), {
    assets: [],
    images: [],
  });
});

test("a 2,000,000-byte hostile document scans in bounded time", () => {
  const fill = (unit) => unit.repeat(Math.floor(2_000_000 / unit.length));
  const cases = [
    fill("!["),
    fill("![a](ws/"),
    fill(`![a](ws/${A}`),
    fill("`` x ` "),
    fill(`[![](ws/${A})`),
    `${"`".repeat(1_000_000)}${fill(`![a](ws/${A})`).slice(0, 1_000_000)}`,
  ];
  for (const text of cases) {
    assert.ok(text.length >= 1_990_000 && text.length <= 2_000_000);
    const start = performance.now();
    documentImageDestinations(text);
    const ms = performance.now() - start;
    assert.ok(ms < 2000, `${text.slice(0, 12)}... took ${ms} ms`);
  }
});

// The kind rules ------------------------------------------------------------

test("an image destination takes only an Image asset; no directive takes one", () => {
  assert.equal(imageAccepts("image"), true);
  for (const kind of ["diagram", "component", "catalog-entry", "doc", "x"])
    assert.equal(imageAccepts(kind), false, kind);
  for (const name of ["diagram", "story", "element", "include", "catalog"])
    assert.equal(directiveAccepts({ name }, "image"), false, name);
  assert.equal(
    directiveAccepts({ name: "include", fragment: { part: "documentation" } }),
    false,
  );
  assert.equal(
    REFERENCE_MESSAGES.wrongKind.image,
    "A Markdown image with a ws/ destination takes an Image asset, not this kind of item.",
  );
  assert.equal(MAX_DOCUMENT_PINS, 99);
});

// The resolver --------------------------------------------------------------

const ROOT = id(900);
function part(n, { kind = "image", text = "", status = "published" } = {}) {
  return {
    status,
    target: {
      documentId: id(n),
      kind,
      title: `Part ${n}`,
      revisionId: id(100 + n),
      publicationId: status === "draft" ? null : id(200 + n),
    },
    follows: kind === "doc",
    text,
    pins: [],
    path: [id(n)],
    assetIds: [id(300 + n)],
  };
}
const describe = async (hit) => ({
  assetId: hit.assetIds[0],
  contentType: "image/png",
  caption: hit.text,
});
const resolve = (text, parts, options = {}) => {
  const byId = new Map([...parts].map(([n, p]) => [id(n), p]));
  return resolveEmbeds({
    text,
    pins: [],
    path: [ROOT],
    lookup: async ({ documentId }) => byId.get(documentId) ?? null,
    image: options.image === undefined ? describe : options.image,
    ...(options.budgets ? { budgets: options.budgets } : {}),
  });
};

test("resolver: one entry per distinct ws/ image in order; a restricted entry has only reference and status", async () => {
  const got = await resolve(
    [
      `![a](ws/${id(1)}) ![b](ws/${id(2)}) ![c](ws/${id(3)})`,
      `![again](ws/${id(1)}) \`![code](ws/${id(4)})\` [link](ws/${id(5)})`,
      `::diagram{ref=ws/${id(3)}}`,
    ].join("\n\n"),
    [
      [1, part(1, { text: "caption one" })],
      [3, part(3, { kind: "diagram" })],
      [4, part(4)],
      [5, part(5)],
    ],
  );
  assert.deepEqual(got.images, [
    {
      reference: `ws/${id(1)}`,
      status: "published",
      target: part(1).target,
      image: {
        assetId: id(301),
        contentType: "image/png",
        caption: "caption one",
      },
    },
    { reference: `ws/${id(2)}`, status: "restricted" },
    { reference: `ws/${id(3)}`, status: "restricted" },
  ]);
  for (const entry of got.images.slice(1))
    assert.deepEqual(Object.keys(entry), ["reference", "status"]);
  // The diagram's own embed is unaffected by the image written for it.
  assert.deepEqual(
    got.embeds.map((e) => e.status),
    ["published"],
  );
});

test("resolver: without the describer nothing lists images (the save-time diagnostics)", async () => {
  const got = await resolve(`![a](ws/${id(1)})`, [[1, part(1)]], {
    image: null,
  });
  assert.equal(Object.hasOwn(got, "images"), false);
});

test("resolver: an include of a document carries its included text's images", async () => {
  const chapter = part(10, {
    kind: "doc",
    text: `# Chapter\n\n![inner](ws/${id(1)})\n`,
  });
  const got = await resolve(`::include{ref=ws/${id(10)}}`, [
    [10, chapter],
    [1, part(1, { status: "draft", text: "draft caption" })],
  ]);
  assert.deepEqual(got.images, []);
  const [entry] = got.embeds;
  assert.equal(entry.status, "published");
  assert.deepEqual(entry.images, [
    {
      reference: `ws/${id(1)}`,
      status: "draft",
      target: part(1, { status: "draft" }).target,
      image: {
        assetId: id(301),
        contentType: "image/png",
        caption: "draft caption",
      },
    },
  ]);
});

test("resolver: a descriptor past the resolved-bytes budget is over-budget with only reference and status", async () => {
  const text = `![a](ws/${id(1)}) ![b](ws/${id(2)})`;
  const got = await resolve(
    text,
    [
      [1, part(1, { text: "x".repeat(10) })],
      [2, part(2, { text: "y".repeat(100) })],
    ],
    {
      budgets: {
        includeDepth: 3,
        embeds: 60,
        resolvedBytes: Buffer.byteLength(text) + 50,
      },
    },
  );
  assert.deepEqual(
    got.images.map((e) => e.status),
    ["published", "over-budget"],
  );
  assert.deepEqual(got.images[1], {
    reference: `ws/${id(2)}`,
    status: "over-budget",
  });
});

test("resolver: at most 99 image targets per text, and a changed image counts", async () => {
  const many = Array.from({ length: 120 }, (_, i) => `![i](ws/${id(i + 1)})`);
  const got = await resolve(many.join(" "), []);
  assert.equal(got.images.length, 99);
  assert.equal(got.images.at(-1).reference, `ws/${id(99)}`);
  const changed = part(1);
  changed.target = { ...changed.target, changedSinceApproval: true };
  const one = await resolve(`![a](ws/${id(1)})`, [[1, changed]]);
  assert.equal(one.changedSinceApproval, 1);
});

// The contract and the client guard ----------------------------------------

const answer = (images) => ({
  view: "live",
  documentId: ROOT,
  revisionId: id(901),
  publicationId: null,
  changedSinceApproval: 0,
  embeds: [],
  images,
});
const readable = {
  reference: `ws/${id(1)}`,
  status: "published",
  target: part(1).target,
  image: {
    assetId: id(301),
    contentType: "image/png",
    title: "T",
    alt: "",
    caption: "C",
    credit: "K",
  },
};

test("contract and client guard: a valid answer parses; a restricted entry with any extra field is refused", () => {
  const good = answer([
    readable,
    { reference: `ws/${id(2)}`, status: "restricted" },
    { reference: `ws/${id(3)}`, status: "over-budget" },
  ]);
  assert.deepEqual(validateManagedModel("DocumentReferences", good), good);
  assert.deepEqual(parseDocumentReferences(good), good);
  // An answer without the field lists no images on the client.
  const { images: _omitted, ...older } = good;
  assert.deepEqual(parseDocumentReferences(older).images, []);
  const restricted = { reference: `ws/${id(2)}`, status: "restricted" };
  for (const extra of [
    { image: readable.image },
    { target: readable.target },
    { assetId: id(302) },
    { title: "T" },
    { caption: "C" },
    { byteLength: 10 },
    { revisionId: id(102) },
  ]) {
    const bad = answer([{ ...restricted, ...extra }]);
    assert.throws(
      () => validateManagedModel("DocumentReferences", bad),
      undefined,
      JSON.stringify(extra),
    );
    assert.throws(() => parseDocumentReferences(bad), JSON.stringify(extra));
  }
  for (const bad of [
    { ...readable, image: undefined },
    { ...readable, image: { ...readable.image, size: 3 } },
    { ...readable, image: { ...readable.image, caption: "c".repeat(2001) } },
    { ...readable, status: "cycle" },
  ]) {
    const value = answer([JSON.parse(JSON.stringify(bad))]);
    assert.throws(() => validateManagedModel("DocumentReferences", value));
    assert.throws(() => parseDocumentReferences(value));
  }
  // The client also refuses a target that is not an Image asset's (the
  // schema's ResolvedEmbedTarget names every stored kind and the include
  // provenance; the server never sends them for an image).
  for (const target of [
    { ...readable.target, kind: "diagram" },
    { ...readable.target, owner: { id: id(7), displayName: "A" } },
  ])
    assert.throws(() =>
      parseDocumentReferences(answer([{ ...readable, target }])),
    );
  const tooMany = answer(
    Array.from({ length: 100 }, (_, i) => ({
      reference: `ws/${id(i + 1)}`,
      status: "restricted",
    })),
  );
  assert.throws(() => validateManagedModel("DocumentReferences", tooMany));
  assert.throws(() => parseDocumentReferences(tooMany));
});

test("contract and client guard: an include entry's images come only with its embeds", () => {
  const include = {
    directive: 0,
    name: "include",
    reference: `ws/${id(10)}`,
    status: "published",
    target: { ...part(10, { kind: "doc" }).target },
    embeds: [],
    images: [readable],
  };
  const good = { ...answer([]), embeds: [include] };
  assert.deepEqual(validateManagedModel("DocumentReferences", good), good);
  assert.deepEqual(parseDocumentReferences(good).embeds[0].images, [readable]);
  const { embeds: _none, ...alone } = include;
  assert.throws(() =>
    parseDocumentReferences({ ...answer([]), embeds: [alone] }),
  );
});
