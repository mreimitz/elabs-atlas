/** Repeated switching retains each camera and the actual rendered graph; measure frame
 * timing over ten round trips instead of drawing conclusions from a four-frame reversal. */
/* global document, performance, requestAnimationFrame, window */
import assert from "node:assert/strict";
import process from "node:process";
import console from "node:console";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
const url = process.env.DIAGRAM_URL ?? "http://localhost:5472";
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${url}/#d/examples/lakehouse-aws.yaml`);
  await page
    .locator('[data-lens-pane="technical"] .react-flow__node')
    .first()
    .waitFor();
  await page.waitForFunction(() =>
    document.querySelector('[data-visual-ready="true"]'),
  );
  const metrics = await page.evaluate(async () => {
    const resource = (path) =>
      performance
        .getEntriesByType("resource")
        .findLast((entry) => entry.name.includes(path)).name;
    const { lensActions, lensStore } = await import(
      resource("/src/shell/lens-store.ts")
    );
    const { diagramStore } = await import(
      resource("/src/state/diagram-store.ts")
    );
    const initialText = diagramStore.get().text;
    const snapshot = () =>
      [
        ...document.querySelectorAll("[data-lens-pane] .react-flow__viewport"),
      ].map((pane) => ({
        camera: pane.style.transform,
        nodes: [...pane.querySelectorAll(".react-flow__node")].map((node) => [
          node.dataset.id,
          node.style.transform,
          node.style.width,
          node.style.height,
        ]),
        routes: [...pane.querySelectorAll(".react-flow__edge path")].map(
          (path) => path.getAttribute("d"),
        ),
      }));
    const switchTo = (target) => {
      lensActions.setLens(target);
      const frameTimes = [];
      let last;
      return new Promise((resolve) => {
        const check = (time) => {
          const state = lensStore.get();
          if (state.position > 0 && state.position < 1 && last !== undefined)
            frameTimes.push(time - last);
          last = time;
          if (!state.animating && state.lens === target) resolve(frameTimes);
          else requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      });
    };
    await switchTo("visual");
    await switchTo("technical");
    const before = snapshot();
    const times = [];
    const rounds = [];
    for (let i = 0; i < 10; i++) {
      times.push(
        ...(await switchTo("visual")),
        ...(await switchTo("technical")),
      );
      rounds.push(snapshot());
    }
    return {
      before,
      rounds,
      textUnchanged: diagramStore.get().text === initialText,
      frameCount: times.length,
      withinBudget: times.filter((dt) => dt <= 16.9).length / times.length,
      maxFrame: Math.max(...times),
      overBudget: times.filter((dt) => dt > 16.9),
    };
  });
  assert.equal(metrics.textUnchanged, true);
  metrics.rounds.forEach((round, i) =>
    assert.deepEqual(
      round,
      metrics.before,
      `geometry/camera changed in round ${i + 1}`,
    ),
  );
  // DG-234: a lens round trip from the simplified technical lens keeps the level (store and
  // address), the simplified picture and the text.
  const simplified = await page.evaluate(async () => {
    const resource = (path) =>
      performance
        .getEntriesByType("resource")
        .findLast((entry) => entry.name.includes(path)).name;
    const { lensActions, lensStore } = await import(
      resource("/src/shell/lens-store.ts")
    );
    const { detailLevelActions, detailLevelStore } = await import(
      resource("/src/shell/detail-level-store.ts")
    );
    const { diagramStore } = await import(
      resource("/src/state/diagram-store.ts")
    );
    const text = diagramStore.get().text;
    const frames = (n) =>
      new Promise((resolve) => {
        const step = (left) =>
          left ? requestAnimationFrame(() => step(left - 1)) : resolve();
        step(n);
      });
    const settled = (target) =>
      new Promise((resolve) => {
        const check = () => {
          const state = lensStore.get();
          if (!state.animating && state.lens === target) resolve();
          else requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      });
    const technical = () =>
      [
        ...document.querySelectorAll(
          '[data-lens-pane="technical"] .react-flow__node',
        ),
      ]
        .map((node) => node.dataset.id)
        .sort();
    const faithfulNodes = technical();
    detailLevelActions.set("simplified");
    let picture = technical();
    for (let i = 0; i < 300 && picture.join() === faithfulNodes.join(); i++) {
      await frames(1);
      picture = technical();
    }
    await frames(10);
    const before = technical();
    lensActions.setLens("visual");
    await settled("visual");
    const inVisual = detailLevelStore.get().level;
    lensActions.setLens("technical");
    await settled("technical");
    await frames(10);
    const result = {
      changed: before.join() !== faithfulNodes.join(),
      inVisual,
      after: detailLevelStore.get().level,
      search: window.location.search,
      same: technical().join() === before.join(),
      textUnchanged: diagramStore.get().text === text,
    };
    detailLevelActions.set("faithful");
    return result;
  });
  assert.equal(simplified.changed, true, "simplified folds the lakehouse");
  assert.equal(simplified.inVisual, "simplified");
  assert.equal(simplified.after, "simplified");
  assert.match(simplified.search, /detail=simplified/);
  assert.equal(simplified.same, true, "the simplified picture is back");
  assert.equal(simplified.textUnchanged, true);
  assert.deepEqual(errors, []);
  if (process.env.LENS_EVIDENCE_DIR) {
    await mkdir(process.env.LENS_EVIDENCE_DIR, { recursive: true });
    await writeFile(
      `${process.env.LENS_EVIDENCE_DIR}/roundtrip.json`,
      JSON.stringify(metrics, null, 2),
    );
  }
  console.log(
    JSON.stringify(
      { ...metrics, before: undefined, rounds: undefined },
      null,
      2,
    ),
  );
  assert(
    metrics.withinBudget >= 0.95,
    "Repeated switching missed 95% within 16.9ms",
  );
} finally {
  await browser.close();
}
