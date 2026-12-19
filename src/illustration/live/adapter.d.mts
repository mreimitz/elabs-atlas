/** Types for adapter.mjs (DG-474: a figure model as the reference engine's figure definition). */
import type { Figure, FigureFinding } from "../figure/model.d.mts";
import type {
  EngineFigure,
  EngineKit,
  EngineRingPoint,
  EngineStyle,
} from "./vendor/index.d.ts";

export type PartEvent = "hover" | "leave" | "click";
export type PlatePoint = [number, number];

export declare const LIVE_TWEEN: 720;
export declare const REACHED: 0.99;
export declare const PLATE_SHARE: 0.8;
export declare const LIVE_FIT: number;
export declare const SOLID_ACCENT_STYLE: Readonly<EngineStyle>;
export declare const ENGINE_TONES: Readonly<Record<string, string>>;

/** The engine's tone variables (`--name` to a colour) for the illustration tokens. */
export declare function engineTones(
  tokens: Record<string, string>,
  options?: { hero?: string },
): Record<string, string>;

export declare function rrectRing(
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  r?: number,
  n?: number,
): EngineRingPoint[];
export declare function circleRing(
  at: [number, number],
  radius: number,
  n?: number,
): EngineRingPoint[];
/** The one cyclic run of ring samples whose side faces the viewer (view direction `DV`). */
export declare function frontRun(
  ring: EngineRingPoint[],
  F: { U: number[]; V: number[] },
  DV: number[],
): EngineRingPoint[];
export declare function insidePolygon(
  pt: PlatePoint,
  poly: PlatePoint[],
): boolean;
export declare function partAtPoint(
  hits: { id: string; poly: PlatePoint[] }[],
  pt: PlatePoint,
  tolerance?: number,
): string | null;

export type HeroController = {
  readonly members: string[];
  statesOf(id: string): string[];
  targetOf(id: string): string | null;
  hover(id: string, K?: Partial<EngineKit>): boolean;
  leave(id: string, K?: Partial<EngineKit>): boolean;
  click(id: string, K?: Partial<EngineKit>): boolean;
  select(id: string, name: string | null, K?: Partial<EngineKit>): boolean;
  /** DG-475: a driving host's named state, at once, kept through reset and pointer events. */
  hold(id: string, name: string | null): boolean;
  /** DG-475: lets held part `id` go (every held part when left out). */
  unhold(id?: string): void;
  /** DG-475: the state part `id` is held in (`null`: rest); undefined when not held. */
  heldOf(id: string): string | null | undefined;
  reset(): void;
  /** Needs the engine's clock (`t`, `dt`, `REDUCED`) and its `step` and `tween`. */
  state(
    K: Pick<EngineKit, "t" | "dt" | "REDUCED" | "step" | "tween">,
  ): Record<string, number>;
  opened(st: Record<string, number>): boolean;
};

export declare function heroController(ctx: unknown): HeroController;

export type EngineDefinitionOptions = {
  id?: string;
  /** The hero drawing; `solid-accent` draws through `SOLID_ACCENT_STYLE`. */
  hero?: string;
  name?: string;
  action?: string;
  onPart?: (id: string, event: PartEvent) => void;
};

export declare function toEngineDefinition(
  figure: Figure,
  options?: EngineDefinitionOptions,
):
  | { ok: false; findings: FigureFinding[] }
  | {
      ok: true;
      findings: [];
      definition: EngineFigure;
      hero: HeroController;
      order: string[];
      corners(id: string, st?: Record<string, number>): number[][][];
    };
