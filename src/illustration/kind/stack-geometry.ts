import type { Camera } from "../kit/camera.mjs";
import type { Part, SvgNode } from "../kit/primitives.mjs";
import { nodeRect } from "../kit/scene.mjs";
import type { IllustrationSpec } from "../../spec/dialect/illustration-types";
import { isoShape, type IsoDrawings } from "./render-iso";

export type StackGrowth = Readonly<
  Record<string, { flat: SvgNode[]; raised: SvgNode[] }>
>;
export type PartFrame = { x: number; y: number; width: number; height: number };

/** Reproject height, preserving each object's footprint and face detail geometry. */
export function flatElevation(cam: Camera, floor: number): Camera {
  const height = 0.025;
  const project: Camera["project"] = ([x, y, z = 0]) =>
    cam.project([x!, y!, floor + (z - floor) * height]);
  return {
    ...cam,
    project,
    planeMatrix(face, origin) {
      const m = cam.planeMatrix(face, origin);
      const p = project(origin);
      return [
        m[0],
        m[1],
        m[2],
        face === "top" ? m[3] : m[3] * height,
        p[0],
        p[1],
      ];
    },
  };
}

export function stackGrowth(
  spec: IllustrationSpec,
  byId: ReadonlyMap<string, Part>,
  cam: Camera,
  drawings: IsoDrawings,
): StackGrowth {
  const result: Record<string, { flat: SvgNode[]; raised: SvgNode[] }> = {};
  for (const stack of spec.elements.filter((e) => e.type === "stack")) {
    for (const layer of byId.get(stack.id)?.parts ?? []) {
      for (const prop of layer.parts) {
        if (prop.role === "label" || prop.role === "connector") continue;
        const e = spec.elements.find((e) => e.id === prop.id);
        if (!e) continue;
        const flat = isoShape(
          flatElevation(cam, (e.at[2] ?? 0) * 16),
          e,
          drawings,
        );
        if (flat)
          result[prop.id] = { flat: flat.elements, raised: prop.elements };
      }
    }
  }
  return result;
}

/** Rest-position artwork frames include the labels that identify the focused layer. */
export function illustrationPartFrames(
  parts: readonly Part[],
  viewBox: readonly number[],
): Record<string, PartFrame> {
  const result: Record<string, PartFrame> = {};
  const tree = (p: Part): SvgNode => ({
    name: "g",
    attrs: {},
    text: "",
    children: [...p.elements, ...p.parts.map(tree)],
  });
  const visit = (p: Part) => {
    const b = nodeRect(tree(p));
    if (b)
      result[p.id] = {
        x: b.x0 - viewBox[0]!,
        y: b.y0 - viewBox[1]!,
        width: b.x1 - b.x0,
        height: b.y1 - b.y0,
      };
    p.parts.forEach(visit);
  };
  parts.forEach(visit);
  return result;
}
