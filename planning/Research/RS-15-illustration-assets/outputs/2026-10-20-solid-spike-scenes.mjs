import { writeFileSync } from "node:fs";
import { box, rbox, cyl, decal, render } from "./2026-10-20-solid-spike-engine.mjs";
const out = process.argv[2];

const plinth = (w, d) => rbox(0, 0, -16, w, d, 16, 36);

// 1. Server rack: four units with gaps, ports on the right face, one accent LED.
{
  const s = [plinth(420, 420)];
  for (let i = 0; i < 4; i++) {
    const u = box(120, 140, 8 + i * 46, 180, 150, 40);
    decal(u, "+x", [
      { rect: [14, 12, 34, 14], r: 7, stroke: "ink", w: 1.2 },
      { pts: [[64, 8], [64, 32]], open: true, stroke: "detail", w: 1 },
      { pts: [[84, 8], [84, 32]], open: true, stroke: "detail", w: 1 },
      { circle: [104, 22, 4], stroke: "ink", w: 1.2 },
      { circle: [118, 18, 4], stroke: "ink", w: 1.2 },
      i === 3 ? { circle: [134, 14, 5], fill: "accent" } : { circle: [134, 14, 4], stroke: "ink", w: 1.2 },
    ]);
    s.push(u);
  }
  writeFileSync(`${out}/rack.svg`, render(s, { title: "Server rack" }));
}

// 2. Data warehouse: a cylinder stack with ring bands and a floating card.
{
  const s = [plinth(460, 380)];
  for (let i = 0; i < 4; i++) {
    s.push(cyl(200, 190, 4 + i * 42, 92, 36));
    s.push(cyl(200, 190, 40 + i * 42, 86, 6));
  }
  const top = s[s.length - 1];
  decal(top, "top", [{ circle: [86, 86, 40], stroke: "detail", w: 1 }, { circle: [86, 86, 12], fill: "accent" }]);
  const card = box(330, 60, 60, 100, 6, 120);
  decal(card, "+y", [
    { rect: [12, 14, 48, 6], r: 3, fill: "ink" },
    { circle: [16, 40, 4], fill: "accent" }, { rect: [28, 37, 56, 5], r: 2.5, fill: "detail" },
    { circle: [16, 60, 4], stroke: "ink", w: 1 }, { rect: [28, 57, 46, 5], r: 2.5, fill: "detail" },
    { circle: [16, 80, 4], stroke: "ink", w: 1 }, { rect: [28, 77, 52, 5], r: 2.5, fill: "detail" },
  ]);
  s.push(card);
  // a pipe: a long thin box running out to the right
  s.push(box(290, 200, 30, 120, 18, 18));
  writeFileSync(`${out}/warehouse.svg`, render(s, { title: "Data warehouse" }));
}

// 3. The organization-style analytics: a laptop-ish screen with bars, a rounded token block.
{
  const s = [plinth(480, 400)];
  const base = rbox(110, 120, 0, 260, 170, 10, 10);
  s.push(base);
  const panel = box(110, 112, 10, 260, 8, 160);
  decal(panel, "+y", [
    { circle: [12, 10, 2.5], fill: "ink" }, { circle: [21, 10, 2.5], stroke: "ink", w: 1 }, { circle: [30, 10, 2.5], stroke: "ink", w: 1 },
    { rect: [24, 104, 22, 36], fill: "detail" }, { rect: [56, 84, 22, 56], fill: "detail" },
    { rect: [88, 64, 22, 76], fill: "detail" }, { rect: [120, 40, 22, 100], fill: "accent" },
    { pts: [[170, 120], [190, 96], [208, 104], [234, 64]], open: true, stroke: "ink", w: 1.5 },
    { rect: [24, 26, 90, 6], r: 3, fill: "ink" },
  ]);
  s.push(panel);
  const keyArea = box(140, 160, 10, 200, 100, 2);
  s.push(keyArea);
  const puck = cyl(410, 330, 0, 34, 14);
  decal(puck, "top", [{ circle: [34, 34, 14], fill: "accent" }]);
  s.push(puck);
  writeFileSync(`${out}/analytics.svg`, render(s, { title: "Analytics laptop" }));
}
