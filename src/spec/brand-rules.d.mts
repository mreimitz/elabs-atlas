/** `on` (no line, or exactly `on`), `off` (exactly `off`); the other two never allow a colour. */
export type BrandState = "on" | "off" | "invalid" | "unreadable";

export type BrandReading =
  | { readonly state: "on" | "off" | "unreadable" }
  | {
      readonly state: "invalid";
      /** The top-level key the problem stands at: `brand`, another spelling of it, or `<<`. */
      readonly key: string;
      readonly message: string;
      /** The value to write instead, when there is an obvious one. */
      readonly suggestion?: "on" | "off";
    };

/** A custom colour as whole numbers, each 0 to 255 (alpha too). */
export interface CustomColour {
  readonly red: number;
  readonly green: number;
  readonly blue: number;
  readonly alpha: number;
}

export const BRAND_SPELLING: string;
export function readBrand(data: unknown): BrandReading;
export function brandState(data: unknown): BrandState;
export const CUSTOM_COLOUR_PATTERN: string;
export const CUSTOM_COLOUR_FORMS: string;
export function parseCustomColour(value: unknown): CustomColour | null;
export function canonicalColour(colour: CustomColour): string;
/** The colours a slide element's `style` sets, canonical. */
export interface StoryColourStyle {
  readonly color?: string;
  readonly "background-color"?: string;
}
export const STORY_STYLE_MAX: number;
export function storyColourStyle(value: unknown): StoryColourStyle | null;
export function storyColourStyleProblem(value: unknown): string | null;
export function storyStyleText(style: StoryColourStyle): string;
export function isColourLiteral(value: unknown): boolean;
export const COLOUR_KEYS: readonly ("fill" | "titleFill")[];
/** `aliases`: the pack's key spellings (written → canonical); the active pack's by default. */
export function countedColours(
  data: unknown,
  aliases?: { readonly keys: Readonly<Record<string, string>> },
): string[];
