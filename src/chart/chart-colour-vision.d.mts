/** A colour-vision deficiency the checks simulate. */
export type SimulatedVision = "deuteranopia" | "protanopia" | "tritanopia";
/** Normal colour vision, or a simulated deficiency. */
export type Vision = "normal" | SimulatedVision;

/** The 3 by 3 simulation of each deficiency, rows R, G, B, in linear RGB. */
export const VISION_MATRICES: Readonly<
  Record<SimulatedVision, readonly number[]>
>;
/** The deficiencies the checks simulate, the most common first. */
export const SIMULATED_VISIONS: readonly SimulatedVision[];
/** A colour as a person with `vision` sees it, in Oklab; null when it cannot be read. */
export function seenColour(
  text: string,
  vision?: Vision,
): [number, number, number] | null;
/** How far apart two colours look: the Oklab distance times 100; null when unreadable. */
export function colourDistance(
  a: string,
  b: string,
  vision?: Vision,
): number | null;
