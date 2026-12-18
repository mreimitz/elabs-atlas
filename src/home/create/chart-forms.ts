/**
 * DG-580: the chart forms the Create window offers: those a person can make and then see. A form
 * appears on the day the chart sheet draws it.
 */
import { sheetDrawMode } from "../../chart/chart-sheet-model.mjs";
import { MAP_BORDERS_SHIPPED, MAP_FORM } from "../../spec/chart-map.mjs";
import { CHART_FORMS } from "../../spec/chart-schema.mjs";

/** Until Atlas serves border layers, a filled map has nothing to draw (DG-566). */
const WITHOUT_BORDERS = MAP_BORDERS_SHIPPED ? null : MAP_FORM;

export const OFFERED_CHART_FORMS = CHART_FORMS.filter(
  (form) =>
    form.buildable &&
    form.id !== WITHOUT_BORDERS &&
    sheetDrawMode(form.id) !== "none",
);
