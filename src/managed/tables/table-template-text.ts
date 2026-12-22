/** DG-587: a saved template read back: its tables as the map draws them, and whether it has rows. */
import { tablesOnMap, type TableOnMap } from "../../spec/table-start.mjs";
import { templateParts } from "../../spec/table-workbook.mjs";

/** Whether the template's tables bring example rows. */
export const templateHasRows = (
  tables: readonly { key: string; title: string; yaml: string }[],
): boolean => tablesOnMap(tables).some(({ rows }) => rows > 0);

/** The tables of a template, under their keys; null when `yaml` is no template. */
export function templateTables(
  yaml: string | null | undefined,
): TableOnMap[] | null {
  const parts = templateParts(yaml);
  return parts ? tablesOnMap(parts.tables) : null;
}
