/** A colour as gamma-encoded sRGB channels, each 0 to 1, with its alpha, 0 to 1. */
export interface SrgbColour {
  r: number;
  g: number;
  b: number;
  alpha: number;
}

/** Why a pair of colours has no ratio. */
export type UnmeasuredReason = "token" | "translucent" | "unread";

export type ContrastPairKind = "text" | "large" | "graphic";

export interface ContrastPair {
  readonly role: string;
  readonly on: string;
  readonly kind: ContrastPairKind;
}

export interface ContrastDrop {
  role: string;
  on: string;
  kind: ContrastPairKind;
  threshold: number;
  currentRatio: number | null;
  proposedRatio: number;
}

export function parseColour(text: string): SrgbColour | null;
export function luminance(value: string): number | null;
export function measureContrast(
  ink: string,
  surface: string,
): number | UnmeasuredReason;
export function contrastRatio(ink: string, surface: string): number | null;
export const CONTRAST_THRESHOLD: Readonly<Record<ContrastPairKind, number>>;
export const CONTRAST_PAIRS: readonly ContrastPair[];
export function contrastDrops(
  before: Readonly<Record<string, string>> | null | undefined,
  after: Readonly<Record<string, string>> | null | undefined,
): ContrastDrop[];
