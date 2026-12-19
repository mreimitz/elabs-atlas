/**
 * DG-580: the chart forms the Create window offers: those a person can make and then see. A form
 * appears on the day the chart sheet draws it.
 */
import { sheetDrawMode } from "../../chart/chart-sheet-model.mjs";
import { CHART_FORMS } from "../../spec/chart-schema.mjs";

export const OFFERED_CHART_FORMS = CHART_FORMS.filter(
  (form) => form.buildable && sheetDrawMode(form.id) !== "none",
);
