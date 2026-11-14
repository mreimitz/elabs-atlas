import test from "node:test";
import assert from "node:assert/strict";
import {
  iso,
  flat,
  render,
  computeModule,
  columnCartridge,
  portBank,
  audit,
} from "../kit/index.mjs";
for (const [name, build, dimensions] of [
  ["compute", computeModule, [112, 64, 28]],
  ["column", columnCartridge, [40, 144, 12]],
  ["ports", portBank, [128, 32, 16]],
]) {
  test(`${name}: native contract, deterministic geometry and full bounds`, async () => {
    const cam = iso(),
      options = { id: name, at: [0, 0, 0], radius: 4 };
    const p = build(cam, options);
    assert.deepEqual(p.box, [0, 0, 0, ...dimensions]);
    const a = render([p], { camera: cam, title: name });
    assert.equal(
      a.svg,
      render([build(cam, options)], { camera: cam, title: name }).svg,
    );
    assert.deepEqual((await audit(a.svg, { meta: a.meta })).findings, []);
    assert.match(a.svg, /var\(--wash/);
    assert.match(a.svg, /var\(--shade/);
    const shifted = build(cam, { ...options, at: [1, 2, 1] });
    assert.deepEqual(
      shifted.box.map((n, i) => n - p.box[i]),
      [...cam.place([1, 2, 1]), ...cam.place([1, 2, 1])],
    );
    assert.throws(() => build(flat(), options), /iso/);
    assert.throws(() => build(cam, { ...options, radius: -1 }), /radius/);
    assert.throws(() => build(cam, { ...options, motion: "spin" }), /motion/);
    assert.notEqual(
      a.svg,
      render([build(cam, { ...options, radius: 0 })], {
        camera: cam,
        title: name,
      }).svg,
    );
  });
}
