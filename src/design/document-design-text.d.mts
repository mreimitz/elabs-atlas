import type { SpliceResult } from "../spec/design-splice.mjs";

export { sourcePlace } from "./story-design-text.mjs";

export interface ZoneRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DocumentOverridesView {
  colours?: Record<string, string>;
  fonts?: Partial<Record<"display" | "body", string>>;
  logo?: string;
  /** The inverse logo (`overrides.logos.inverse`), an artwork name. */
  inverseLogo?: string;
}

export const DOCUMENT_FAMILY_IDS: readonly ["plain", "whitepaper", "basic"];
export const RECT_KEYS: readonly ["x", "y", "w", "h"];
export const ZONE_OFFSET_MIN: number;
export const CENTRE_OUTSIDE: number;
export const ZONE_MIN_WIDTH: number;
export const ZONE_MIN_HEIGHT: number;

export function round4(value: number): number;
export function formatRect(rect: ZoneRect): string;
export function parseRect(value: string | undefined | null): ZoneRect | null;
export function settingPath(key: string): string[] | null;
export function documentOverridesOf(manifest: unknown): DocumentOverridesView;
export function documentValuesOf(manifest: unknown): Record<string, string>;
export function documentTextFacts(
  text: string,
): { plain: Record<string, unknown>; values: Record<string, string> } | null;
export function clampZoneRect(
  rect: ZoneRect,
  minW?: number,
  minH?: number,
): ZoneRect;
export function rectAccepted(rect: ZoneRect | null | undefined): boolean;
export function writeSetting(
  text: string,
  op: { key: string; value: string | null; read: string | undefined },
): SpliceResult;
