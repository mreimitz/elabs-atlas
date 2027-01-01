// DG-593: a chart that reads a table, for the database suites. Saving one is
// still closed (READS_TABLE, chart-publish-checks.mjs), so its revision is
// written through the store.
import { randomUUID } from "node:crypto";
import { CONTENT_RENDERER } from "../../../server/managed/source-selection.mjs";
import { tenantId } from "../../tests/helpers/identity-harness.mjs";

/** The text of a chart over `table`: `columns` as `[key, type, formula?]`. */
export const chartText = ({ table, view, columns, encoding, form = "bars" }) =>
  JSON.stringify({
    chart: 1,
    title: "Chart of a table",
    form,
    data: {
      table: {
        ref: `ws/${table}`,
        ...(view ? { view } : {}),
        columns: columns.map(([key, type, formula]) => ({
          key,
          type,
          ...(formula ? { formula } : {}),
        })),
      },
    },
    encoding,
    parts: [{ id: "chart", kind: "chart" }],
  });

/**
 * Makes that chart in the world's Brand folder, `readers` as its contributors
 * (who may read a saved version), and answers the path of its rows.
 */
export async function chartOfTable(w, { readers = [], ...chart }) {
  const { owner } = w;
  const yaml = chartText(chart);
  const made = await w.store.transaction((tx) =>
    tx.documents.createWithRevision({
      folderId: w.brand.id,
      ownerId: owner.actor.id,
      title: "Chart of a table",
      kind: "chart",
      visibility: "shared",
      revision: {
        sourceBytes: Buffer.from(yaml),
        actorId: owner.actor.id,
        valid: true,
        schemaVersion: "1",
        rendererVersion: CONTENT_RENDERER,
      },
      audit: {
        actorId: owner.actor.id,
        action: "chart-rows.fixture",
        requestId: randomUUID(),
      },
    }),
  );
  const id = made.document?.id ?? made.id;
  if (readers.length)
    await w.store.transaction(
      async (tx) => {
        for (const who of readers)
          await tx.query(
            "INSERT INTO asset_grants (id,document_id,tenant_id,principal_type,object_id,role) VALUES ($1,$2,$3,'user',$4,'contributor')",
            [randomUUID(), id, tenantId, who.actor.objectId],
          );
        await tx.query(
          "INSERT INTO asset_access (document_id,tenant_id,version) VALUES ($1,$2,2) ON CONFLICT (document_id) DO UPDATE SET version=asset_access.version+1, updated_at=clock_timestamp()",
          [id, tenantId],
        );
      },
      { policyMutation: true },
    );
  const { rows } = await w.db.query(
    "SELECT head_revision_id AS head FROM documents WHERE id=$1",
    [id],
  );
  return {
    id,
    yaml,
    path: `/api/v1/charts/${id}/rows?revisionId=${rows[0].head}`,
  };
}
