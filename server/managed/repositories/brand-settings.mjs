import { StoreError } from "../store-errors.mjs";
import { historySchema } from "./common.mjs";

/**
 * DG-610 (migration 170): the tenant's brand settings. One row, written on an administrator's
 * first save and then updated by version. Before migration 170 (`historySchema(tx)
 * .brandSettings`) `get` answers null, as a tenant that never saved: both settings off. Nothing
 * here decides who may do what: the brand settings service authorizes first.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = () => {
  throw new StoreError("invalid-input");
};
const uuid = (value) =>
  typeof value === "string" && UUID.test(value) ? value.toLowerCase() : bad();
const flag = (value) => (typeof value === "boolean" ? value : bad());
const iso = (value) => (value == null ? null : new Date(value).toISOString());

export function brandSettingsRepositories(tx) {
  const present = async () => (await historySchema(tx)).brandSettings;
  return {
    brandSettings: {
      /** The tenant's settings row, or null when none was ever saved (or no table yet). */
      async get({ tenantId }) {
        const id = uuid(tenantId);
        if (!(await present())) return null;
        const row = (
          await tx.query(
            "SELECT b.off_brand_public,b.folder_systems_public,b.version,b.updated_by,s.display_name AS updated_by_name,b.updated_at FROM brand_settings b LEFT JOIN subjects s ON s.id=b.updated_by WHERE b.tenant_id=$1",
            [id],
          )
        ).rows[0];
        if (!row) return null;
        return {
          offBrandPublic: row.off_brand_public === true,
          folderSystemsPublic: row.folder_systems_public === true,
          version: String(row.version),
          updatedBy: row.updated_by,
          updatedByName: row.updated_by_name,
          updatedAt: iso(row.updated_at),
        };
      },
      /**
       * Saves the settings if they are still at `expectedVersion` ("0": no row yet). False
       * when another save came first. Refuses as `unavailable` before migration 170.
       */
      async save({
        tenantId,
        expectedVersion,
        offBrandPublic,
        folderSystemsPublic,
        updatedBy,
      }) {
        tx.write();
        if (
          typeof expectedVersion !== "string" ||
          !/^(0|[1-9][0-9]{0,18})$/.test(expectedVersion)
        )
          bad();
        const values = [
          uuid(tenantId),
          flag(offBrandPublic),
          flag(folderSystemsPublic),
          uuid(updatedBy),
        ];
        if (!(await present())) throw new StoreError("unavailable");
        if (expectedVersion === "0")
          return (
            (
              await tx.query(
                "INSERT INTO brand_settings(tenant_id,off_brand_public,folder_systems_public,updated_by) VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id) DO NOTHING",
                values,
              )
            ).rowCount === 1
          );
        return (
          (
            await tx.query(
              "UPDATE brand_settings SET off_brand_public=$2,folder_systems_public=$3,updated_by=$4,version=version+1,updated_at=clock_timestamp() WHERE tenant_id=$1 AND version=$5",
              [...values, expectedVersion],
            )
          ).rowCount === 1
        );
      },
    },
  };
}
