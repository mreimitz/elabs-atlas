/** DG-593: a saved chart whose rows come from a table, as a browser reader gets it: no rows. */
import { ROWS_NOT_LOADED } from "../../../src/chart/chart-unloaded.ts";

export { ROWS_NOT_LOADED };

export const TABLE_CHART = JSON.stringify({
  chart: 1,
  title: "Orders on time",
  form: "bars",
  data: {
    table: {
      ref: "ws/11111111-1111-4111-8111-111111111111",
      columns: [
        { key: "region", type: "text" },
        { key: "share", type: "number" },
      ],
    },
  },
  encoding: { x: "region", y: "share" },
  text: { headline: { text: "Deliveries recovered" } },
  parts: [{ id: "chart", kind: "chart", width: "full" }],
});
