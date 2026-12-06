/**
 * DG-555 (milestone 2): the chart editor's colour-vision check. The preview is drawn as a person
 * with a common colour-vision deficiency would see it, so an author can tell whether the chart
 * still says what it says without its colours. The simulations are the full-severity matrices of
 * Machado, Oliveira and Fernandes (2009), applied in linear RGB by an SVG `feColorMatrix`; no
 * colour is changed in the chart itself, only in the preview.
 */
export type VisionCheck =
  "off" | "deuteranopia" | "protanopia" | "tritanopia" | "grayscale";

export const VISION_LABELS = {
  menu: "Colour-vision check",
  off: "Normal colour vision",
  deuteranopia: "Red-green (deuteranopia)",
  protanopia: "Red-green (protanopia)",
  tritanopia: "Blue-yellow (tritanopia)",
  grayscale: "No colour (grayscale)",
} as const satisfies Record<VisionCheck | "menu", string>;

export const VISION_CHECKS: readonly VisionCheck[] = [
  "off",
  "deuteranopia",
  "protanopia",
  "tritanopia",
  "grayscale",
];

/** The 3 by 3 simulation of each deficiency, rows R, G, B. */
const MATRICES: Record<Exclude<VisionCheck, "off" | "grayscale">, number[]> = {
  protanopia: [
    0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882,
    -0.048116, 1.051998,
  ],
  deuteranopia: [
    0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182,
    0.04294, 0.968881,
  ],
  tritanopia: [
    1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733,
    0.691367, 0.3039,
  ],
};

/** The `values` of a 4 by 5 `feColorMatrix` for a deficiency (alpha untouched). */
export function visionMatrix(
  check: Exclude<VisionCheck, "off" | "grayscale">,
): string {
  const m = MATRICES[check];
  // prettier-ignore
  return [
    m[0], m[1], m[2], 0, 0,
    m[3], m[4], m[5], 0, 0,
    m[6], m[7], m[8], 0, 0,
    0, 0, 0, 1, 0,
  ].join(" ");
}

/** The SVG filter id of a check. */
export const visionFilterId = (check: VisionCheck) => `chart-vision-${check}`;

/** The CSS `filter` the preview takes for a check, or undefined for normal vision. */
export function visionFilter(check: VisionCheck): string | undefined {
  if (check === "off") return undefined;
  if (check === "grayscale") return "grayscale(1)";
  return `url(#${visionFilterId(check)})`;
}
