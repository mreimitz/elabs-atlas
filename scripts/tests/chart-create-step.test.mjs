/**
 * DG-555: the Create dialog's chart step, rendered as the dialog renders it. Without data it
 * lists the reader's questions and the chosen question's forms, offers the three arrangements
 * and asks for data; with pasted data that a form can draw it opens "Fits your data", marks
 * each fitting card and says why the chosen form fits.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

let step;

before(async () => {
  step = await load("src/chart/chart-create.tsx");
});

/** The two halves of the step for one state; `pasted` is typed once, as a person pastes. */
function render(pasted = "") {
  let typed = false;
  function Probe() {
    const state = step.useChartCreate([
      { id: "t-1", title: "House bars", text: "chart: x" },
    ]);
    if (pasted && !typed) {
      typed = true;
      state.paste(pasted);
    }
    return h(
      "div",
      null,
      h(step.ChartFormFields, { step: state }),
      h(step.ChartStartFields, { step: state }),
    );
  }
  return renderToStaticMarkup(h(Probe));
}

const count = (html, needle) => html.split(needle).length - 1;

test("without data: the questions, the question's forms, three arrangements and a template", () => {
  const html = render();
  assert.ok(html.includes('data-question="change"'), "the questions list");
  assert.ok(!html.includes('data-question="fits"'), "no Fits your data entry");
  assert.ok(html.includes('data-form="line"'), "the change question's forms");
  assert.equal(count(html, 'data-slot="choice-card-mark"'), 0);
  for (const start of ["chart-only", "figures-above", "figures-and-note"])
    assert.ok(html.includes(`data-starter="${start}"`), start);
  assert.ok(html.includes('data-starter="template:t-1"'), "the house template");
  assert.ok(html.includes('data-slot="chart-create-data"'), "the data field");
});

test("with pasted data: Fits your data, marked cards and the reason", () => {
  const html = render(
    "Month,Orders,Returns\n2025-01,10,2\n2025-02,12,3\n2025-03,15,1",
  );
  assert.ok(html.includes('data-question="fits"'), "the Fits your data entry");
  assert.ok(html.includes("Fits your data ("), html);
  assert.ok(count(html, 'data-slot="choice-card-mark"') >= 1, "a marked card");
  assert.match(html, /data-part="chart-create-status"[^>]*>[^<]*fits\./);
  assert.ok(!html.includes('data-form="pie"'), "pie does not fit two series");
});
