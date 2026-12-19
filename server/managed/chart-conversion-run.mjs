import { refusalCode } from "./chart-conversion.mjs";
import { StoreError } from "./store-errors.mjs";

/**
 * DG-557: the conversion of every older chart on a server, one document at a
 * time, each in a transaction of its own (chart-conversion-services.mjs). The
 * preview takes the same decisions in read-only transactions and changes
 * nothing. A run that stopped half way is started again: what is converted
 * has no older chart left to convert, so it is not touched a second time.
 *
 * The report goes to an operator's job log, so it names documents by id and
 * reasons by code, never a title, a name or chart content.
 */

const bump = (map, key, by = 1) => {
  map[key] = (map[key] ?? 0) + by;
};
const codes = (chart) => [
  ...new Set(chart.refusals.map((r) => refusalCode(r.reason))),
];

/**
 * Why each chart of a conversion's answer is still an older one: the codes
 * (`refusalCode`) it was refused for, `not-placed` (a chart block the text does not show,
 * which stays a block), or `document` when its document was left alone.
 */
export function chartsLeft({ status, charts }) {
  const skipped = status === "skipped";
  return charts.flatMap((chart) => {
    const reasons =
      chart.asset === null
        ? codes(chart)
        : chart.placements.length === 0
          ? ["not-placed"]
          : skipped
            ? ["document"]
            : [];
    return reasons.length
      ? [{ chart: chart.index, line: chart.startLine, reasons }]
      : [];
  });
}

/**
 * Converts (`apply`) or previews every document that may hold an older chart,
 * with the services of `createChartConversionServices`. `report(entry)`
 * hears of every document that is converted, left alone, partly refused or
 * failed, as it happens: `{ documentId, kind, status, reason, converted,
 * left }`, and `publishedCheck`, the code, when only looking at its published
 * version failed. `pageSize` is how many documents one transaction looks at:
 * few, because changes to rights wait for it. Answers the totals:
 *
 *   documents       with an older chart in their draft
 *   converted       { documents, charts } (what would be, in a preview)
 *   skipped         documents left alone, by reason (`CONVERSION_SKIPS`)
 *   refused         charts that cannot be converted, by reason
 *   failed          documents whose conversion, or the look at their published
 *                   version, failed unexpectedly, by code
 *   left            { documents, charts } that still hold an older chart
 *   publishedOld    documents whose published version still holds one: the
 *                   conversion publishes nothing
 *   stopped         `busy` when the run stopped because another run held the
 *                   conversion lock (a document answered `busy`); absent when
 *                   it went through every document
 */
export async function runChartConversion({
  conversion,
  apply = false,
  report = () => {},
  pageSize = 20,
}) {
  const totals = {
    documents: 0,
    converted: { documents: 0, charts: 0 },
    skipped: {},
    refused: {},
    failed: {},
    left: { documents: 0, charts: 0 },
    publishedOld: 0,
  };
  const one = async (id) => {
    const seen = await conversion.previewDocument(id);
    return apply && seen.status === "would-convert"
      ? conversion.convertDocument(id)
      : seen;
  };
  /** `work`'s answer, `{ code }` when it failed, null when the document is gone. */
  const attempt = async (work) => {
    try {
      return { value: await work() };
    } catch (error) {
      const code = error instanceof StoreError ? error.code : "unexpected";
      // Purged since the page was read.
      if (code === "not-found") return null;
      // The database is gone: every other document would fail the same way.
      if (code === "store-unavailable") throw error;
      bump(totals.failed, code);
      return { code };
    }
  };
  const tell = (document, entry) =>
    report({ documentId: document.id, kind: document.kind, ...entry });

  let after = null;
  do {
    const page = await conversion.candidates({ after, limit: pageSize });
    for (const document of page.documents) {
      const done = await attempt(() => one(document.id));
      if (done === null) continue;
      // Another run converts now (another replica, or the operator's
      // command next to the daily job): it does the rest.
      if (done.value?.status === "busy") return { ...totals, stopped: "busy" };
      if (done.code) {
        totals.documents++;
        tell(document, {
          status: "failed",
          reason: done.code,
          converted: 0,
          left: [],
        });
        continue;
      }
      let unread = {};
      if (document.published) {
        const old = await attempt(() =>
          conversion.publishedOldCharts(document.id),
        );
        if (old?.value > 0) totals.publishedOld++;
        if (old?.code) unread = { publishedCheck: old.code };
      }
      const { status, reason, charts } = done.value;
      if (!charts.length && status !== "skipped") {
        if (unread.publishedCheck)
          tell(document, { status, reason, converted: 0, left: [], ...unread });
        continue;
      }
      totals.documents++;
      const left = chartsLeft(done.value);
      const converted = ["converted", "would-convert"].includes(status)
        ? charts.length - left.length
        : 0;
      if (converted) {
        totals.converted.documents++;
        totals.converted.charts += converted;
      }
      if (status === "skipped") bump(totals.skipped, reason);
      for (const chart of left)
        for (const code of chart.reasons)
          if (code !== "document") bump(totals.refused, code);
      if (left.length) {
        totals.left.documents++;
        totals.left.charts += left.length;
      }
      tell(document, { status, reason, converted, left, ...unread });
    }
    after = page.next;
  } while (after !== null);
  return totals;
}
