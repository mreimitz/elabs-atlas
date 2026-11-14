// DG-337: the stored catalog is read in one statement: its version row,
// sources and images together, not a second version read and not a
// separate images statement.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { hostedCatalogRepositories } from "../../server/managed/repositories/hosted-catalog.mjs";

const tenantId = randomUUID(),
  at = new Date("2026-11-11T10:00:00Z");

function fakeTx({ version = null, sources = [], images = [] }) {
  const statements = [];
  const tx = {
    statements,
    async query(sql, values) {
      statements.push(sql);
      assert.deepEqual(values, [tenantId]);
      if (
        sql.includes("FROM hosted_catalog_sources") &&
        sql.includes("FROM hosted_catalog_images")
      ) {
        if (version === null) return { rows: [] };
        const none = {
          role: null,
          vendor: null,
          source_text: null,
          revision: null,
          updated_at: null,
          name: null,
          media_type: null,
        };
        const rows = [
          ...sources.map((s) => ({
            version,
            batch_kind: "s",
            ...none,
            ...s,
          })),
          ...images.map((i) => ({ version, batch_kind: "i", ...none, ...i })),
        ];
        return {
          rows: rows.length ? rows : [{ version, batch_kind: null, ...none }],
        };
      }
      throw new Error(`unexpected statement: ${sql}`);
    },
  };
  return { tx, read: hostedCatalogRepositories(tx).hostedCatalog.read };
}

test("the stored catalog is its version, sources and images in one statement", async () => {
  const { tx, read } = fakeTx({
    version: "7",
    sources: [
      {
        role: "hierarchy",
        vendor: "",
        source_text: "version: 1\n",
        revision: "a",
        updated_at: at,
      },
      {
        role: "vendor",
        vendor: "acme",
        source_text: "widget: {}\n",
        revision: "b",
        updated_at: at,
      },
    ],
    images: [{ name: "logo", media_type: "image/png", revision: "c" }],
  });
  assert.deepEqual(await read({ tenantId }), {
    version: "7",
    sources: [
      {
        role: "hierarchy",
        vendor: null,
        text: "version: 1\n",
        revision: "a",
        updatedAt: at.toISOString(),
      },
      {
        role: "vendor",
        vendor: "acme",
        text: "widget: {}\n",
        revision: "b",
        updatedAt: at.toISOString(),
      },
    ],
    images: [{ name: "logo", mediaType: "image/png", revision: "c" }],
  });
  assert.equal(tx.statements.length, 1);
  assert.ok(
    !tx.statements.some((s) =>
      /^SELECT version FROM hosted_catalog_versions/.test(s),
    ),
    "no separate version statement",
  );
});

test("a catalog without sources has none; no catalog is null", async () => {
  const empty = fakeTx({ version: "1" });
  assert.deepEqual(await empty.read({ tenantId }), {
    version: "1",
    sources: [],
    images: [],
  });
  const none = fakeTx({});
  assert.equal(await none.read({ tenantId }), null);
  assert.equal(none.tx.statements.length, 1);
});
