export interface WaitingScreen {
  source: string;
}
export const MAX_WAITING_SCREEN_LENGTH: number;
export function validateWaitingScreen(value: unknown): string | null;
export function waitingScreenSource(value: unknown): string | null;
export function waitingScreenDocument(
  source: string,
  template?: Record<string, unknown>,
): string;
export function waitingScreenBody(text: string): string | null;
