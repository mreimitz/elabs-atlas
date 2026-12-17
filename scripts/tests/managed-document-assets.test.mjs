import assert from "node:assert/strict";
import test from "node:test";
import { Readable } from "node:stream";
import {
  documentImageDestinations,
  documentImageReferences,
  documentWorkspaceImages,
} from "../../server/managed/document-assets.mjs";
import {
  directiveSpecOf,
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";
import {
  multipartBoundary,
  parseMultipartForm,
  readBodyBytes,
} from "../../server/managed/routes/multipart.mjs";
import {
  defineRoutes,
  MAX_UPLOAD_BODY_BYTES,
} from "../../server/managed/routes/table.mjs";
import { managedRoute } from "../../server/managed/routes/index.mjs";
import {
  createDocumentImages,
  IMAGE_MESSAGES,
} from "../../server/managed/asset-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { FACTS_LIMITS } from "../../server/managed/facts.mjs";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { assetKind } from "../../server/managed/asset-kinds.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

// DG-139 step 5: the document image extractor and the upload body reader.

const A = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
const B = "1c9f7d2f-4b63-4e8f-8d52-6a3b8e0f2c41";
const ids = (text) => documentImageReferences(text).map((r) => r.id);

test("images are the asset: destinations of Markdown images, outside code", () => {
  const text = [
    "---",
    `cover: ![x](asset:${B})`,
    "---",
    `Intro ![alt](asset:${A}) and [link](asset:${B}).`,
    `\`![code](asset:${B})\` then ![two](<asset:${B}> "title")`,
    "```md",
    `![fenced](asset:${A})`,
    "```",
    `\\![escaped](asset:${B}) ![upper](asset:${A.toUpperCase()})`,
  ].join("\n");
  assert.deepEqual(ids(text), [A, B]);
  const [first] = documentImageReferences(text);
  assert.equal(
    text.slice(first.range[0], first.range[1]),
    `asset:${A}`,
    "the range is the asset:<id> text",
  );
});

test("DG-146: a part's marker and front matter are skipped; an image after a front matter holding ``` counts", () => {
  const text = [
    "---",
    "kind: research",
    "---",
    "# Topic",
    `![topic](asset:${A})`,
    '::part{path="notes/a"}',
    "---",
    "title: A",
    "```",
    `cover: ![x](asset:${B})`,
    "---",
    `After ![after](asset:${B}).`,
    '::part{path="notes/b"}',
    "---",
    `never: ![closed](asset:${A})`,
  ].join("\n");
  assert.deepEqual(ids(text), [A, B]);
  const after = documentImageReferences(text)[1];
  assert.equal(text.slice(0, after.range[0]).endsWith("After ![after]("), true);
  // The same text with the caller's parse.
  assert.deepEqual(
    documentImageReferences(
      text,
      parseDocumentBody(text, documentBodyStart(text)),
    ).map((r) => r.id),
    [A, B],
  );
  // A fence opened in a part body still hides what is fenced.
  assert.deepEqual(
    ids(
      [
        "---",
        "kind: research",
        "---",
        '::part{path="notes/a"}',
        "---",
        "---",
        "```",
        `![f](asset:${A})`,
      ].join("\n"),
    ),
    [],
  );
});

test("a fence inside a container closes with the container", () => {
  const text = [
    ":::note",
    "~~~",
    `![in fence](asset:${A})`,
    ":::",
    `![after](asset:${B})`,
  ].join("\n");
  assert.deepEqual(ids(text), [B]);
});

test("unclosed code spans are text, so an image after them counts", () => {
  assert.deepEqual(ids(`a \`\` b ![i](asset:${A}) \` c`), [A]);
});

// Readers saw no band picture: the directive attributes that name an attached
// picture are image references too (document-references.mjs: `src` of
// ::image, `image` of hero, band and a dark quote).
const C = "2d0a8e3a-5c74-4f90-9e63-7b4c9f1a3d52";
const D = "3e1b9f4b-6d85-4a01-8f74-8c5d0a2b4e63";
const E = "4f2c0a5c-7e96-4b12-9a85-9d6e1b3c5f74";

test("directive pictures: ::image src (also in a hero's body) and hero, band and dark quote image count, in document order with Markdown images", () => {
  for (const [name, key] of [
    ["image", "src"],
    ["hero", "image"],
    ["band", "image"],
    ["quote", "image"],
  ])
    assert.ok(directiveSpecOf(name).keys.includes(key), `${name} ${key}`);
  const text = [
    `:::hero{title="Open" image="asset:${A}"}`,
    "Lead text.",
    `::image{src="asset:${B}" background="true"}`,
    ":::",
    "",
    `![md](asset:${B})`,
    "",
    `:::band{tone="dark" image="asset:${C}"}`,
    `::image{src="asset:${D}" alt="Inside" background="true"}`,
    ":::",
    "",
    `:::quote{tone="dark" image=asset:${E}}`,
    "Said.",
    ":::",
    "",
    `![again](asset:${A}) ::image{src="asset:${B}"} is text here.`,
    "",
    `::image{src="asset:${B}"}`,
  ].join("\n");
  const found = documentImageReferences(text);
  // Every occurrence, in document order (the save links each id once).
  assert.deepEqual(
    found.map((r) => r.id),
    [A, B, B, C, D, E, A, B],
  );
  for (const reference of found)
    assert.equal(
      text.slice(reference.range[0], reference.range[1]),
      `asset:${reference.id}`,
      "the range is the attribute's asset:<id> value",
    );
  assert.equal(found[3].range[0], text.indexOf(`asset:${C}`));
  assert.equal(found[7].range[0], text.lastIndexOf(`asset:${B}`));
  // The caller's parse gives the same.
  assert.deepEqual(
    documentImageReferences(
      text,
      parseDocumentBody(text, documentBodyStart(text)),
    ),
    found,
  );
});

test("directive pictures: nothing in front matter, fences or a hero's data body, no ws/ value, no light quote, no other directive", () => {
  const text = [
    "---",
    `cover: '::image{src="asset:${A}"}'`,
    "---",
    "```md",
    `::image{src="asset:${A}"}`,
    `:::band{image="asset:${A}"}`,
    "```",
    `:::band{image="ws/${A}"}`,
    ":::",
    `::image{src="ws/${B}"}`,
    `:::quote{tone="light" image="asset:${A}"}`,
    ":::",
    `:::quote{image="asset:${A}"}`,
    ":::",
    `::diagram{ref="ws/${C}" src="asset:${A}"}`,
    `:::aside{image="asset:${A}"}`,
    ":::",
    `::image{src="asset:${A.toUpperCase()}"}`,
    `::image{src="asset:${A} "}`,
    // A hero's body is data but for its `::image` leaves (DG-249).
    `:::hero{title="Data"}`,
    `:::band{image="asset:${A}"}`,
    ":::",
    ":::note",
    "~~~",
    `::image{src="asset:${A}"}`,
    ":::",
    `::image{src="asset:${E}"}`,
  ].join("\n");
  assert.deepEqual(ids(text), [E]);
  assert.deepEqual(documentWorkspaceImages(text), []);
  // documentImageDestinations stays the Markdown images alone.
  assert.deepEqual(
    documentImageDestinations(`::image{src="asset:${A}"}\n`).assets,
    [],
  );
});

test("directive pictures: the save links a band picture once beside a Markdown image and reports a missing one at its asset:<id>", async () => {
  const { images, tx, actor, state } = derivation({}, [A, C]);
  const missing = D;
  const text = [
    `:::band{tone="dark" image="asset:${C}"}`,
    `![x](asset:${A})`,
    ":::",
    `![again](asset:${C})`,
    `::image{src="asset:${missing}"}`,
  ].join("\n");
  const result = await images.derive(tx, actor, state, {
    documentId: B,
    text,
    sourceBytes: 0,
    current: { assetIds: [] },
    inherited: { assetIds: [] },
    linkedEarlier: async () => [],
  });
  assert.deepEqual(result.assetIds, [C, A]);
  assert.deepEqual(
    result.diagnostics.map((d) => [d.code, text.slice(d.range[0], d.range[1])]),
    [["ref-missing", `asset:${missing}`]],
  );
  assert.equal(
    result.diagnostics[0].range[0],
    text.indexOf(`asset:${missing}`),
  );
});

test("pathological image text is linear (well under a second)", () => {
  const cases = [
    "![".repeat(200_000),
    `![a](asset:`.repeat(50_000),
    "`".repeat(1) + " x`` ".repeat(60_000),
    `[![](asset:${A})`.repeat(20_000),
  ];
  for (const text of cases) {
    const start = performance.now();
    documentImageReferences(text);
    const ms = performance.now() - start;
    assert.ok(ms < 1000, `${text.slice(0, 12)}... took ${ms} ms`);
  }
});

const CRLF = "\r\n";
const form = (boundary, parts, end = `--${boundary}--${CRLF}`) =>
  Buffer.concat([
    ...parts.flatMap(([headers, body]) => [
      Buffer.from(`--${boundary}${CRLF}${headers.join(CRLF)}${CRLF}${CRLF}`),
      Buffer.isBuffer(body) ? body : Buffer.from(body),
      Buffer.from(CRLF),
    ]),
    Buffer.from(end),
  ]);
const spec = { fields: ["expectedRevisionId", "contentType"], file: "file" };
const field = (name, value) => [
  [`Content-Disposition: form-data; name="${name}"`],
  value,
];
const good = (boundary = "b0und") =>
  form(boundary, [
    field("expectedRevisionId", A),
    field("contentType", "image/png"),
    [
      [
        'Content-Disposition: form-data; name="file"; filename="a.png"',
        "Content-Type: application/x-anything",
      ],
      Buffer.from([0, 1, 2, 13, 10, 45, 45]),
    ],
  ]);

test("multipart: exactly the named parts, the file bytes as sent", () => {
  assert.equal(
    multipartBoundary('multipart/form-data; boundary="b0und"'),
    "b0und",
  );
  const parsed = parseMultipartForm(good(), "b0und", spec);
  assert.deepEqual(parsed.fields, {
    expectedRevisionId: A,
    contentType: "image/png",
  });
  assert.deepEqual([...parsed.file], [0, 1, 2, 13, 10, 45, 45]);
});

test("multipart: every malformed body is 400 invalid-request", () => {
  const refused = (body, boundary = "b0und") =>
    assert.throws(
      () => parseMultipartForm(body, boundary, spec),
      (e) => e.status === 400 && e.code === "invalid-request",
    );
  for (const type of [
    undefined,
    "multipart/form-data",
    "multipart/mixed; boundary=x",
    "multipart/form-data; boundary=x; charset=utf-8",
    "application/json",
  ])
    assert.throws(
      () => multipartBoundary(type),
      (e) => e.status === 400,
    );
  refused(Buffer.concat([Buffer.from("preamble\r\n"), good()]));
  refused(Buffer.concat([good(), Buffer.from("trailing")]));
  refused(form("b0und", [field("expectedRevisionId", A), field("file", "x")]));
  refused(
    form("b0und", [
      field("expectedRevisionId", A),
      field("contentType", "image/png"),
      field("contentType", "image/png"),
      field("file", "x"),
    ]),
  );
  refused(
    form("b0und", [
      field("expectedRevisionId", A),
      field("contentType", "image/png"),
      field("other", "x"),
      field("file", "x"),
    ]),
  );
  refused(
    form("b0und", [
      [
        [`Content-Disposition: form-data; name="expectedRevisionId"`, "X-A: b"],
        A,
      ],
      field("contentType", "image/png"),
      field("file", "x"),
    ]),
  );
  refused(
    form("b0und", [
      field("expectedRevisionId", "x".repeat(257)),
      field("contentType", "image/png"),
      field("file", "x"),
    ]),
  );
  refused(
    form("b0und", [
      field("expectedRevisionId", Buffer.from([0xff, 0xfe])),
      field("contentType", "image/png"),
      field("file", "x"),
    ]),
  );
  refused(good().subarray(0, good().length - 12));
});

test("multipart: a pathological body is linear (well under a second)", () => {
  const boundary = "b".repeat(70);
  const near = Buffer.alloc(16 * 1024 * 1024, "\r\n--" + "b".repeat(69) + "x");
  const bodies = [
    form(boundary, [
      field("expectedRevisionId", A),
      field("contentType", "image/png"),
      field("file", near),
    ]),
    Buffer.concat([Buffer.from(`--${boundary}\r\n`), Buffer.alloc(4096, "a")]),
    Buffer.alloc(8 * 1024 * 1024, `\r\n--${boundary}\r\n`),
  ];
  for (const body of bodies) {
    const start = performance.now();
    try {
      parseMultipartForm(body, boundary, spec);
    } catch (error) {
      assert.equal(error.status, 400);
    }
    const ms = performance.now() - start;
    assert.ok(ms < 1000, `took ${ms} ms`);
  }
});

test("multipart: the streamed read stops at the cap with 413", async () => {
  const stream = Readable.from([Buffer.alloc(600), Buffer.alloc(600)]);
  await assert.rejects(readBodyBytes(stream, 1000), (e) => e.status === 413);
  const small = Readable.from([Buffer.from("abc")]);
  assert.equal((await readBodyBytes(small, 10)).toString(), "abc");
});

test("routes: only a POST upload may exceed the JSON body limit", () => {
  const handler = () => {};
  assert.throws(() =>
    defineRoutes([
      {
        name: "big",
        method: "POST",
        path: "/api/v1/x",
        maxBodyBytes: MAX_UPLOAD_BODY_BYTES,
        handler,
      },
    ]),
  );
  assert.throws(() =>
    defineRoutes([
      {
        name: "big",
        method: "PUT",
        path: "/api/v1/x",
        upload: true,
        maxBodyBytes: MAX_UPLOAD_BODY_BYTES,
        handler,
      },
    ]),
  );
  assert.throws(() =>
    defineRoutes([
      {
        name: "big",
        method: "POST",
        path: "/api/v1/x",
        upload: true,
        maxBodyBytes: MAX_UPLOAD_BODY_BYTES + 1,
        handler,
      },
    ]),
  );
  const upload = managedRoute(`/api/v1/documents/${A}/assets`, "POST");
  assert.equal(upload.maxBodyBytes, MAX_UPLOAD_BODY_BYTES);
  for (const path of [
    `/api/v1/assets/${A}/content`,
    `/api/v1/publications/${B}/assets/${A}/content`,
    `/api/v1/proposals/${B}/assets/${A}/content`,
  ]) {
    const route = managedRoute(path, "GET");
    assert.ok(route, path);
    assert.equal(route.maxBodyBytes, undefined, path);
  }
});

// DG-139 step 5 review: the save's image derivation.
// `known`: the ids some revision of the document links (every id asked by default).
const derivation = (lengths = {}, known = null, lookups = []) => ({
  images: createDocumentImages({ settings: { limits: FACTS_LIMITS } }),
  tx: {
    assetUploads: {
      listUsable: async () => [],
      byteLengths: async (list) =>
        Object.fromEntries(list.map((id) => [id, String(lengths[id] ?? 10)])),
      linkedInDocument: async (v) => {
        lookups.push(v);
        return known === null
          ? v.assetIds
          : v.assetIds.filter((id) => known.includes(id));
      },
      // DG-157: no picture is filed in this document's Media.
      filedInMedia: async () => [],
    },
  },
  actor: { id: B },
  state: { now: Date.now() },
});

test("images: ids no revision of the document links cost one lookup together, no check each", async () => {
  const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const made = [id(1), id(2), id(3)];
  const [earlierId, currentId] = [id(4), id(5)];
  const lookups = [],
    checks = [];
  const { images, tx, actor, state } = derivation({}, [earlierId], lookups);
  const text = [made[0], currentId, earlierId, made[1], made[0], made[2]]
    .map((asset) => `![x](asset:${asset})`)
    .join("\n\n");
  const derive = (documentId) =>
    images.derive(tx, actor, state, {
      documentId,
      text,
      sourceBytes: 0,
      current: { assetIds: [currentId] },
      inherited: { assetIds: [currentId] },
      linkedEarlier: async (list) => {
        checks.push(list);
        return [A];
      },
    });
  const result = await derive(B);
  assert.deepEqual(lookups, [
    { documentId: B, assetIds: [made[0], earlierId, made[1], made[2]] },
  ]);
  assert.deepEqual(checks, [[earlierId]], "only the linked id is checked");
  assert.deepEqual(result.assetIds, [currentId, earlierId]);
  assert.deepEqual(result.documentIds, [A]);
  // One diagnostic per made-up id, at its first reference, in order of use.
  assert.deepEqual(
    result.diagnostics.map((d) => [
      d.code,
      d.message,
      text.slice(d.range[0], d.range[1]),
    ]),
    // DG-331: each names the image as written and the finder call.
    made.map((asset) => [
      "ref-missing",
      `The Markdown image "asset:${asset}": ${IMAGE_MESSAGES.missing} To find one you may use, use find with kind=image.`,
      `asset:${asset}`,
    ]),
  );
  assert.equal(
    result.diagnostics[0].range[0],
    text.indexOf(`asset:${made[0]}`),
  );
  // Without a document (a new one), nothing is looked up or checked.
  const fresh = await derive(null);
  assert.equal(lookups.length, 1);
  assert.equal(checks.length, 1);
  assert.deepEqual(fresh.assetIds, [currentId]);
  assert.equal(fresh.diagnostics.length, 4);
});

test("images: an infrastructure failure of the earlier-link check is rethrown, never a diagnostic", async () => {
  const { images, tx, actor, state } = derivation();
  const input = (linkedEarlier) => ({
    documentId: B,
    text: `![x](asset:${A})`,
    sourceBytes: 0,
    current: { assetIds: [] },
    inherited: { assetIds: [] },
    linkedEarlier,
  });
  for (const failure of [
    Object.assign(new Error("canceling statement"), { code: "57014" }),
    Object.assign(new Error("lock timeout"), { code: "55P03" }),
    Object.assign(new Error("aborted"), { code: "ERR_STREAM_PREMATURE_CLOSE" }),
    new StoreError("unavailable"),
  ])
    await assert.rejects(
      images.derive(
        tx,
        actor,
        state,
        input(async () => {
          throw failure;
        }),
      ),
      (error) => error === failure,
    );
  // A refusal is still the one diagnostic.
  const refused = await images.derive(
    tx,
    actor,
    state,
    input(async () => {
      throw new StoreError("not-found");
    }),
  );
  assert.deepEqual(
    refused.diagnostics.map((d) => [d.code, d.message]),
    [
      [
        "ref-missing",
        `The Markdown image "asset:${A}": ${IMAGE_MESSAGES.missing} To find one you may use, use find with kind=image.`,
      ],
    ],
  );
  assert.deepEqual(refused.assetIds, []);
});

test("images: a copy's closure counts its source revision and each distinct image once", async () => {
  const limit = FACTS_LIMITS.maxClosureBytes;
  const half = Math.floor(limit / 2) + 1;
  const { images, tx, actor, state } = derivation({ [A]: half });
  const save = (lineage) =>
    images.derive(tx, actor, state, {
      documentId: B,
      text: `![x](asset:${A})`,
      sourceBytes: 100,
      current: { assetIds: [A] },
      inherited: { assetIds: [A] },
      linkedEarlier: async () => [],
      lineage,
    });
  // The copy's source revision links the same image: counted once.
  const copy = await save({ byteLength: 100, assetIds: [A] });
  assert.deepEqual(copy.diagnostics, []);
  assert.deepEqual(copy.assetIds, [A]);
  // The source's own bytes and images count too: past the limit up front.
  const tooLarge = await save({ byteLength: limit - half, assetIds: [] });
  assert.deepEqual(
    tooLarge.diagnostics.map((d) => [d.code, d.message]),
    [["out-of-range", IMAGE_MESSAGES.tooLarge]],
  );
  assert.deepEqual(tooLarge.assetIds, []);
});

test("policy: a copy's closure counts an image its source revision also links once", () => {
  // The copy r3's lineage source r7 links "asset"; r3 links it too.
  const decide = (byteLength) => {
    const f = fixture();
    f.facts.assets.asset.byteLength = byteLength;
    f.facts.assets.asset.owners.push({ documentId: "copy", revisionId: "r3" });
    f.facts.revisions.r3.assetIds.push("asset");
    return evaluatePolicy({
      actor: f.actors.alice,
      facts: f.facts,
      now: NOW,
      action: "document.read",
      resource: { kind: "document", id: "copy", revisionId: "r3" },
      operation: {},
    });
  };
  const limit = fixture().facts.limits.maxClosureBytes;
  // Counted once it fits; counted twice it would not.
  const once = Math.floor(limit / 2) + 100;
  assert.equal(decide(once).allowed, true, JSON.stringify(decide(once)));
  // It still counts: alone past the limit, the closure is refused.
  assert.equal(decide(limit + 1).allowed, false);
});

test("policy: a whiteboard's pictures count against their own 60 MB, apart from the closure", () => {
  const decide = (kind, ...lengths) => asked({}, kind, ...lengths);
  const asked = (ask, kind, ...lengths) => {
    const f = fixture();
    f.facts.documents.copy.kind = kind;
    f.facts.revisions.r3.assetIds = [];
    for (const [index, byteLength] of lengths.entries()) {
      const id = `picture-${index}`;
      f.facts.assets[id] = {
        ...f.facts.assets.asset,
        id,
        byteLength,
        owners: [{ documentId: "copy", revisionId: "r3" }],
      };
      f.facts.revisions.r3.assetIds.push(id);
    }
    return evaluatePolicy({
      actor: f.actors.alice,
      facts: f.facts,
      now: NOW,
      action: "document.read",
      resource: { kind: "document", id: "copy", revisionId: "r3" },
      operation: {},
      ...ask,
    });
  };
  const own = assetKind("whiteboard").ownedMediaBytes;
  assert.equal(own, 60_000_000);
  const full = decide("whiteboard", own - 5, 5);
  assert.equal(full.allowed, true, JSON.stringify(full));
  const over = decide("whiteboard", own - 5, 6);
  assert.deepEqual([over.allowed, over.code], [false, decide("doc", own).code]);
  // The bytes of a board's picture are read through its revision.
  const read = {
    action: "asset.read",
    resource: {
      kind: "asset",
      id: "picture-1",
      documentId: "copy",
      revisionId: "r3",
    },
  };
  const picture = asked(read, "whiteboard", own - 5, 5);
  assert.equal(picture.allowed, true, JSON.stringify(picture));
  // A document is held where it was.
  const closure = fixture().facts.limits.maxClosureBytes;
  assert.equal(decide("doc", closure - 1000).allowed, true);
  assert.equal(decide("doc", closure + 1).allowed, false);
});
