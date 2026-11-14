import type { SpliceResult } from "./design-splice.mjs";
import type { StageBackground, StageTransition } from "./story-stage.mjs";

export function setStageBackground(
  text: string,
  op: { background: StageBackground; read: unknown },
): SpliceResult;
export function setStageTransition(
  text: string,
  op: { transition: StageTransition; read: unknown },
): SpliceResult;
