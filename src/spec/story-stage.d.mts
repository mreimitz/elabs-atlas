export type StageRole =
  | "surface"
  | "surface-alt"
  | "surface-dark"
  | "surface-dark-deep"
  | "ink"
  | "ink-strong"
  | "ink-inverse"
  | "accent"
  | "accent-2"
  | "highlight"
  | "contrast"
  | "muted"
  | "link"
  | "link-visited";
export type StageTransition = "none" | "fade" | "slide" | "zoom";
export type StageBackground =
  | { kind: "colour"; colour: StageRole }
  | { kind: "gradient"; from: StageRole; to: StageRole; angle: number }
  | { kind: "image"; artwork: string; colour: StageRole };
export interface StoryStage {
  background: StageBackground;
  transition: StageTransition;
}
export const STAGE_ROLES: readonly StageRole[];
export const STAGE_TRANSITIONS: readonly StageTransition[];
export function storyStage(manifest: unknown): StoryStage;
export function storyStageStyle(
  manifest: unknown,
  options?: {
    resolve?: (ref: string) => string | null | undefined;
    colour?: (role: StageRole) => string;
  },
): {
  backgroundColor: string;
  backgroundImage: string;
  backgroundSize: "cover";
  backgroundPosition: "center";
  backgroundRepeat: "no-repeat";
};
