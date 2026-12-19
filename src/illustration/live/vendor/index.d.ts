// The types Atlas uses from the vendored engine (DG-474). The engine itself is untyped JavaScript.

/** The engine's drawing kit, as the adapter uses it. */
export interface EngineKit {
  P(x: number, y: number, z: number): [number, number];
  axes(o: number[], U: number[], V: number[], W: number[]): unknown;
  layer(name: string, options?: { i?: number; bucket?: string }): void;
  solid(
    frame: unknown,
    rings: [EngineRingPoint[], EngineRingPoint[] | null],
    w0: number,
    w1: number,
    silTone?: string,
    creaseTone?: string,
    options?: Record<string, unknown>,
  ): [number, number][];
  add(
    fill: [number, number][] | null,
    lines: { pts: [number, number][]; closed?: boolean }[],
    tone: string,
    options?: Record<string, unknown>,
  ): void;
  hit(id: string, poly: [number, number][]): void;
  step(spring: { x: number; v: number; t: number; m: number }, dt: number): void;
  tween(share: number): number;
  readonly DV: [number, number, number];
  REDUCED: boolean;
  t: number;
  ht: number;
  dt: number;
  live: boolean;
}

export interface EngineRingPoint {
  u: number;
  v: number;
  nu: number;
  nv: number;
}

/** A primitive as the engine hands it to a style's rules. */
export interface EngineStylePrimitive {
  tone: string;
  hero: boolean;
  o: Record<string, unknown>;
}

/** A style's rules (the engine's rules object): tones per primitive, glow, text and edge fade. */
export interface EngineStyle {
  fill(p: EngineStylePrimitive): string;
  top(p: EngineStylePrimitive): string | null;
  dot(p: EngineStylePrimitive): unknown;
  line(p: EngineStylePrimitive): string;
  label(p: EngineStylePrimitive): string;
  glow: boolean;
  text: boolean;
  fade: number;
}

/** A figure definition, as the adapter writes it (the engine reads more optional fields). */
export interface EngineFigure {
  id: string;
  name?: string;
  intros?: string[];
  intro?: string;
  center?: number[];
  fit?: { points: (K: EngineKit) => number[][]; width?: number; height?: number };
  /** A style's rules given as an object, used as is (a name would be looked up or imported). */
  style?: EngineStyle;
  ASSEMBLY: { name: string; from: number[]; at?: number; hero?: boolean }[];
  stack?: { travel: number; stagger: number; inRow: number };
  release?: number;
  liveAt?: number;
  state(K: EngineKit): Record<string, number>;
  model(K: EngineKit, st: Record<string, number>): void;
  HERO?: Record<string, unknown>;
  onReplay?(K: EngineKit): void;
  onState?(value: unknown, K: EngineKit): void;
  /** The turntable's turn: `swing` (default, +-35 degrees over 40 s) or `full` (one turn in 40 s). */
  turntable?: "swing" | "full";
}

/** A mounted figure: the calls Atlas uses. */
export interface EngineMounted {
  replay(): void;
  setTheme(theme?: "light" | "dark"): void;
  dispose(): void;
  /**
   * DG-475: the figure at progress `t` in [0, 1] (the stack intro up to `split`, default 0.75,
   * then the hero's click to its opened state); its own clock is held. `null` gives the clock
   * back and replays. Returns the progress shown, or null.
   */
  scrub(t: number | null, options?: { open?: boolean; split?: number }): number | null;
  /** The live view at its state at `ms` on a fixed clock; `null` gives it back. */
  seek(ms: number | null): number | null;
  /** `turntable`: a slow turn, no pointer; `interactive`: the hand, the view back to rest. */
  setMode(mode: "turntable" | "interactive"): void;
  /** Builds the first frame's geometry while the plate is off screen; the clock does not start. */
  prebuild?(): void;
  pause(): void;
  /** Resumes the clock (a no-op while scrubbing: the host owns it). */
  resume(): void;
  /**
   * Atlas patch (DG-475): the embed contract's state message as a call: the figure's `onState`,
   * its motion re-simulated, and while scrubbing the seek shown again.
   */
  state(value: unknown): void;
}

/** One shared WebGL context for many plates. */
export interface EngineStage {
  remove(el: Element): void;
}

export declare function createStage(options?: { dpr?: number }): EngineStage;
export declare function mountFigure(
  stage: EngineStage,
  el: HTMLElement,
  def: EngineFigure,
  query?: string,
): EngineMounted;

/** DG-476: the shader styles' files, by Atlas style name; each import registers its style. */
export declare const STYLE_MODULES: Readonly<
  Record<"dots" | "pencil" | "walls", () => Promise<unknown>>
>;
