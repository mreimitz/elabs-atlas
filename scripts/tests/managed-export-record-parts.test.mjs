/**
 * DG-141 step 1: the canonical part set of a document export, and DG-145's
 * `ws/` Image asset parts in it. Pure: no database, no server (the migration
 * check is read as text).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  EXPORT_PART_NAMES,
  MAX_EXPORT_PARTS,
  exportPartList,
  exportPartSet,
  samePartSet,
} from "../../server/managed/export-record-parts.mjs";
import { exportRecordInput } from "../../server/managed/export-records.mjs";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const published = (name, n, extra = {}) => ({
  directive: n,
  name,
  reference: `ws/${id(n)}`,
  status: "published",
  target: {
    documentId: id(n),
    kind: "diagram",
    title: "T",
    revisionId: id(100 + n),
    publicationId: id(200 + n),
  },
  ...extra,
});
const draft = (name, n) => ({
  directive: n,
  name,
  reference: `ws/${id(n)}`,
  status: "draft",
  target: {
    documentId: id(n),
    kind: "diagram",
    title: "T",
    revisionId: id(100 + n),
    publicationId: null,
  },
});
const restricted = (name, n) => ({
  directive: n,
  name,
  reference: `ws/${id(n)}`,
  status: "restricted",
});
// DG-145 `ResolvedImage`: readable images carry a target and the image
// object; restricted and over-budget carry only the reference and status.
const image = (status, n) =>
  status === "restricted" || status === "over-budget"
    ? { reference: `ws/${id(n)}`, status }
    : {
        reference: `ws/${id(n)}`,
        status,
        target: {
          documentId: id(n),
          kind: "image",
          title: "Picture",
          revisionId: id(100 + n),
          publicationId: status === "draft" ? null : id(200 + n),
        },
        image: { assetId: id(300 + n), contentType: "image/png", alt: "A" },
      };
const row = (depth, name, status, n, publication = true) =>
  n === null
    ? {
        depth,
        name,
        status,
        documentId: null,
        revisionId: null,
        publicationId: null,
      }
    : {
        depth,
        name,
        status,
        documentId: id(n),
        revisionId: id(100 + n),
        publicationId: publication ? id(200 + n) : null,
      };

test("pre-order with nested include parts, ids only for readable parts", () => {
  const embeds = [
    published("diagram", 1),
    published("include", 2, {
      embeds: [
        draft("story", 3),
        restricted("diagram", 4),
        published("include", 5, { embeds: [published("element", 6)] }),
      ],
    }),
    { directive: 7, name: "include", reference: "ws/x", status: "cycle" },
    { directive: 8, name: "diagram", reference: "ws/y", status: "over-budget" },
    { directive: 9, name: "include", reference: "ws/z", status: "too-deep" },
  ];
  const parts = exportPartSet({ embeds }, { audience: "internal" });
  assert.deepEqual(parts, [
    row(0, "diagram", "published", 1),
    row(0, "include", "published", 2),
    row(1, "story", "draft", 3, false),
    row(1, "diagram", "restricted", null),
    row(1, "include", "published", 5),
    row(2, "element", "published", 6),
    row(0, "include", "cycle", null),
    row(0, "diagram", "over-budget", null),
    row(0, "include", "too-deep", null),
  ]);
  // The same set for a customer when nothing is marked internal.
  assert.deepEqual(exportPartSet({ embeds }, { audience: "customer" }), parts);
  // A restricted part never carries the reference or any id.
  assert.ok(!JSON.stringify(parts[3]).includes(id(4)));
});

test("both audiences record the same set; an `internal` field changes nothing", () => {
  const embeds = [
    published("diagram", 1, { internal: true }),
    published("include", 2, {
      internal: true,
      embeds: [published("diagram", 3)],
    }),
    published("include", 4, {
      embeds: [published("story", 5, { internal: true }), draft("diagram", 6)],
    }),
  ];
  const expected = [
    row(0, "diagram", "published", 1),
    row(0, "include", "published", 2),
    row(1, "diagram", "published", 3),
    row(0, "include", "published", 4),
    row(1, "story", "published", 5),
    row(1, "diagram", "draft", 6, false),
  ];
  assert.deepEqual(
    exportPartSet({ embeds }, { audience: "customer" }),
    expected,
  );
  assert.deepEqual(
    exportPartSet({ embeds }, { audience: "internal" }),
    expected,
  );
});

test("malformed input and unknown audiences are refused", () => {
  assert.throws(() => exportPartSet({ embeds: [] }, {}), TypeError);
  assert.throws(
    () => exportPartSet({ embeds: [] }, { audience: "public" }),
    TypeError,
  );
  // DG-145: the whole references answer, never its bare embeds list.
  assert.throws(() => exportPartSet([], { audience: "internal" }), TypeError);
  assert.throws(() => exportPartSet({}, { audience: "internal" }), TypeError);
  assert.throws(
    () =>
      exportPartSet(
        { embeds: [{ name: "diagram", status: "published" }] },
        {
          audience: "internal",
        },
      ),
    TypeError,
  );
  assert.throws(
    () =>
      exportPartSet(
        { embeds: [{ name: "image", status: "restricted" }] },
        {
          audience: "internal",
        },
      ),
    TypeError,
  );
  assert.throws(
    () =>
      exportPartSet(
        { embeds: [{ name: "diagram", status: "gone" }] },
        {
          audience: "internal",
        },
      ),
    TypeError,
  );
  assert.throws(
    () =>
      exportPartSet(
        { embeds: [{ ...published("include", 1), embeds: {} }] },
        {
          audience: "internal",
        },
      ),
    TypeError,
  );
  assert.throws(
    () =>
      exportPartSet(
        {
          embeds: [
            {
              ...published("diagram", 1),
              target: {
                ...published("diagram", 1).target,
                publicationId: null,
              },
            },
          ],
        },
        { audience: "internal" },
      ),
    TypeError,
  );
  const many = Array.from({ length: MAX_EXPORT_PARTS + 1 }, (_, i) =>
    restricted("diagram", i),
  );
  assert.throws(
    () => exportPartSet({ embeds: many }, { audience: "internal" }),
    RangeError,
  );
  assert.equal(
    exportPartSet({ embeds: many.slice(1) }, { audience: "internal" }).length,
    MAX_EXPORT_PARTS,
  );
});

test("a client part list is checked strictly and compares with the server's set", () => {
  const server = exportPartSet(
    {
      embeds: [
        published("include", 2, { embeds: [draft("story", 3)] }),
        restricted("diagram", 4),
      ],
    },
    { audience: "internal" },
  );
  const sent = JSON.parse(JSON.stringify(server));
  assert.ok(samePartSet(exportPartList(sent), server));
  // Upper-case ids normalize to the server's form.
  sent[0].documentId = sent[0].documentId.toUpperCase();
  assert.ok(samePartSet(exportPartList(sent), server));
  // Different order, a missing part, a changed status: different sets.
  assert.ok(!samePartSet(exportPartList([...sent].reverse()), server));
  assert.ok(!samePartSet(exportPartList(sent.slice(1)), server));
  assert.ok(
    !samePartSet(
      exportPartList([{ ...sent[0], status: "withdrawn" }, ...sent.slice(1)]),
      server,
    ),
  );
  for (const bad of [
    {},
    [{ ...sent[0], extra: 1 }],
    [{ ...sent[2], documentId: id(4) }],
    [{ ...sent[1], publicationId: id(9) }],
    [{ ...sent[0], depth: -1 }],
    [{ ...sent[0], depth: 1.5 }],
    [{ ...sent[0], revisionId: "nope" }],
    [
      Object.fromEntries(
        Object.entries(sent[0]).filter(([key]) => key !== "publicationId"),
      ),
    ],
    Array.from({ length: MAX_EXPORT_PARTS + 1 }, () => sent[2]),
  ])
    assert.throws(() => exportPartList(bad), TypeError);
});

test("DG-145: each text's `ws/` images follow its embeds, at its depth", () => {
  const references = {
    embeds: [
      published("diagram", 1),
      published("include", 2, {
        embeds: [
          draft("story", 3),
          published("include", 5, {
            embeds: [published("element", 6)],
            images: [image("published", 7)],
          }),
        ],
        images: [image("draft", 8), image("restricted", 9)],
      }),
      // A cut include (no stretch drawn) has an empty images list.
      published("include", 10, { embeds: [], images: [] }),
      {
        directive: 11,
        name: "diagram",
        reference: "ws/y",
        status: "over-budget",
      },
    ],
    images: [
      image("published", 12),
      image("restricted", 13),
      image("over-budget", 14),
      image("withdrawn", 15),
    ],
  };
  const parts = exportPartSet(references, { audience: "internal" });
  assert.deepEqual(parts, [
    row(0, "diagram", "published", 1),
    row(0, "include", "published", 2),
    row(1, "story", "draft", 3, false),
    row(1, "include", "published", 5),
    row(2, "element", "published", 6),
    row(2, "image", "published", 7),
    row(1, "image", "draft", 8, false),
    row(1, "image", "restricted", null),
    row(0, "include", "published", 10),
    row(0, "diagram", "over-budget", null),
    row(0, "image", "published", 12),
    row(0, "image", "restricted", null),
    row(0, "image", "over-budget", null),
    row(0, "image", "withdrawn", 15),
  ]);
  assert.deepEqual(exportPartSet(references, { audience: "customer" }), parts);
  // A restricted image says nothing about its target.
  assert.ok(!JSON.stringify(parts[7]).includes(id(9)));
  assert.ok(!JSON.stringify(parts[11]).includes(id(13)));
  // The client's copy of the set passes the strict list check and matches.
  const sent = exportPartList(JSON.parse(JSON.stringify(parts)));
  assert.ok(samePartSet(sent, parts));
  // The document's images alone are exactly the last four parts, and the
  // same parts with the images first are a different set.
  assert.ok(
    samePartSet(
      exportPartSet(
        { embeds: [], images: references.images },
        { audience: "internal" },
      ),
      parts.slice(10),
    ),
  );
  assert.ok(!samePartSet([...parts.slice(10), ...parts.slice(0, 10)], parts));
  // An answer without `images` (as the browser parser reads it) lists none.
  assert.deepEqual(
    exportPartSet(
      { embeds: [published("diagram", 1)] },
      { audience: "internal" },
    ),
    [row(0, "diagram", "published", 1)],
  );
});

test("DG-145: malformed images are refused and images count towards the cap", () => {
  const internal = { audience: "internal" };
  for (const references of [
    { embeds: [], images: {} },
    { embeds: [], images: [null] },
    { embeds: [], images: [[image("published", 1)]] },
    { embeds: [], images: [{ reference: "ws/x", status: "cycle" }] },
    { embeds: [], images: [{ reference: "ws/x", status: "too-deep" }] },
    { embeds: [], images: [{ reference: "ws/x", status: "gone" }] },
    { embeds: [], images: [{ reference: "ws/x", status: "published" }] },
    {
      embeds: [],
      images: [{ ...image("published", 1), target: { documentId: id(1) } }],
    },
    // An include's images come only with its nested embeds.
    { embeds: [{ ...published("include", 2), images: [image("draft", 3)] }] },
    {
      embeds: [published("include", 2, { embeds: [], images: "none" })],
    },
    // An embed is never named image; an image is a part only from `images`.
    { embeds: [{ ...image("published", 1), name: "image" }] },
  ])
    assert.throws(() => exportPartSet(references, internal), TypeError);
  const embeds = Array.from({ length: MAX_EXPORT_PARTS - 1 }, (_, i) =>
    restricted("diagram", i),
  );
  assert.equal(
    exportPartSet({ embeds, images: [image("restricted", 1)] }, internal)
      .length,
    MAX_EXPORT_PARTS,
  );
  assert.throws(
    () =>
      exportPartSet(
        { embeds, images: [image("restricted", 1), image("restricted", 2)] },
        internal,
      ),
    RangeError,
  );
  // Images nested in an include count as well.
  assert.throws(
    () =>
      exportPartSet(
        {
          embeds: [
            ...embeds.slice(1),
            published("include", 2, {
              embeds: [],
              images: [image("restricted", 3), image("restricted", 4)],
            }),
          ],
        },
        internal,
      ),
    RangeError,
  );
});

test("DG-145: a client list may hold image parts, never as a cycle or too deep", () => {
  const ok = [
    row(0, "image", "published", 1),
    row(1, "image", "draft", 2, false),
    row(0, "image", "withdrawn", 3),
    row(0, "image", "restricted", null),
    row(0, "image", "over-budget", null),
  ];
  assert.deepEqual(exportPartList(JSON.parse(JSON.stringify(ok))), ok);
  for (const bad of [
    [row(0, "image", "cycle", null)],
    [row(0, "image", "too-deep", null)],
    [{ ...row(0, "image", "restricted", null), documentId: id(1) }],
    [{ ...row(0, "image", "draft", 2, false), publicationId: id(9) }],
    [row(0, "picture", "published", 1)],
  ])
    assert.throws(() => exportPartList(bad), TypeError);
});

// DG-261: a ::project embed is a part like any other embed.
test("DG-261: a ::project embed is recorded as a part named project, in any status", () => {
  const project = (status, n) => ({
    ...(status === "published" ? published("project", n) : {}),
    ...(status === "draft" ? draft("project", n) : {}),
    ...(status === "restricted" ? restricted("project", n) : {}),
  });
  const embeds = [
    project("published", 1),
    project("draft", 2),
    project("restricted", 3),
    { directive: 4, name: "project", reference: "ws/x", status: "over-budget" },
  ];
  embeds[0].target.kind = "project";
  embeds[1].target.kind = "project";
  assert.ok(EXPORT_PART_NAMES.includes("project"));
  const parts = exportPartSet({ embeds }, { audience: "customer" });
  assert.deepEqual(parts, [
    row(0, "project", "published", 1),
    row(0, "project", "draft", 2, false),
    row(0, "project", "restricted", null),
    row(0, "project", "over-budget", null),
  ]);
  assert.deepEqual(exportPartList(parts), parts);
  // Only the embed names and image: a misspelt name is still refused.
  assert.throws(
    () =>
      exportPartSet(
        { embeds: [published("projects", 1)] },
        { audience: "internal" },
      ),
    TypeError,
  );
});

// DG-258: a ::product embed is a part like any other embed.
test("DG-258: a ::product embed is recorded as a part named product, in any status", () => {
  const product = (status, n) => ({
    ...(status === "published" ? published("product", n) : {}),
    ...(status === "draft" ? draft("product", n) : {}),
    ...(status === "restricted" ? restricted("product", n) : {}),
  });
  const embeds = [
    product("published", 1),
    product("draft", 2),
    product("restricted", 3),
    { directive: 4, name: "product", reference: "ws/x", status: "over-budget" },
  ];
  embeds[0].target.kind = "product";
  embeds[1].target.kind = "product";
  assert.ok(EXPORT_PART_NAMES.includes("product"));
  const parts = exportPartSet({ embeds }, { audience: "customer" });
  assert.deepEqual(parts, [
    row(0, "product", "published", 1),
    row(0, "product", "draft", 2, false),
    row(0, "product", "restricted", null),
    row(0, "product", "over-budget", null),
  ]);
  assert.deepEqual(exportPartList(parts), parts);
  assert.throws(
    () =>
      exportPartSet(
        { embeds: [published("products", 1)] },
        { audience: "internal" },
      ),
    TypeError,
  );
});

test("DG-145: the export_parts name check of migration 030 is EXPORT_PART_NAMES", () => {
  const read = (file) =>
    readFileSync(
      new URL(`../../server/managed/migrations/${file}`, import.meta.url),
      "utf8",
    );
  const list = (text) =>
    text
      .split(",")
      .map((v) => v.trim().replace(/^'|'$/g, ""))
      .sort();
  // 029 created the check inline with the five embed names.
  const inline = read("029-document-export-records.sql").match(
    /\n {2}name text NOT NULL CHECK \(name IN \(([^)]*)\)\)/,
  );
  assert.ok(inline);
  assert.deepEqual(list(inline[1]), [
    "catalog",
    "diagram",
    "element",
    "include",
    "story",
  ]);
  // 030 drops it by PostgreSQL's generated name and adds it back with image.
  const sql030 = read("030-image-asset.sql");
  assert.match(
    sql030,
    /ALTER TABLE public\.export_parts DROP CONSTRAINT export_parts_name_check;/,
  );
  const added = [
    ...sql030.matchAll(
      /ADD CONSTRAINT export_parts_name_check CHECK \(name IN \(([^)]*)\)\)/g,
    ),
  ];
  assert.equal(added.length, 1);
  // DG-261: 048 added project, DG-256: 057 product; 030 has every other
  // name.
  assert.deepEqual(
    list(added[0][1]),
    EXPORT_PART_NAMES.filter(
      (name) =>
        !["project", "product", "chart-asset", "whiteboard"].includes(name),
    ).sort(),
  );
  // No other export_parts check changes.
  assert.equal(sql030.match(/ALTER TABLE public\.export_parts/g)?.length, 2);
  // 048 drops it again and adds it back with project, 057 with product,
  // DG-554's 134 with chart-asset, and DG-540's 146 with whiteboard:
  // EXPORT_PART_NAMES.
  for (const [file, names] of [
    [
      "048-project-kind.sql",
      EXPORT_PART_NAMES.filter(
        (name) => !["product", "chart-asset", "whiteboard"].includes(name),
      ),
    ],
    [
      "057-product-kind.sql",
      EXPORT_PART_NAMES.filter(
        (name) => !["chart-asset", "whiteboard"].includes(name),
      ),
    ],
    [
      "134-chart-pins.sql",
      EXPORT_PART_NAMES.filter((name) => name !== "whiteboard"),
    ],
    ["146-document-board-scopes.sql", EXPORT_PART_NAMES],
  ]) {
    const sql = read(file);
    assert.match(
      sql,
      /ALTER TABLE public\.export_parts\s+DROP CONSTRAINT export_parts_name_check[;,]/,
    );
    const again = [
      ...sql.matchAll(
        /ADD CONSTRAINT export_parts_name_check CHECK \(name IN \(([^)]*)\)\)/g,
      ),
    ];
    assert.equal(again.length, 1, file);
    assert.deepEqual(list(again[0][1]), [...names].sort(), file);
  }
});

test("DG-560: a PDF with a source alone is one drawing's; with more it is a document's", () => {
  const body = {
    acknowledgeUngoverned: true,
    format: "pdf",
    revisionId: id(1),
  };
  assert.deepEqual(exportRecordInput(body), {
    format: "pdf",
    audience: "internal",
    picture: true,
    kind: "revision",
    revisionId: id(1),
    publicationId: null,
    partsView: "pinned",
    parts: [],
  });
  assert.equal(
    exportRecordInput({ ...body, audience: "internal", parts: [] }).picture,
    false,
  );
  for (const refused of [
    { ...body, audience: "internal" },
    { ...body, parts: [] },
    { ...body, partsView: "pinned" },
    { ...body, publicationId: id(1) },
    { ...body, acknowledgeUngoverned: false },
    { ...body, format: "docx" },
  ])
    assert.throws(
      () => exportRecordInput(refused),
      (error) => error.code === "invalid-input",
    );
});
