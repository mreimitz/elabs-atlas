/**
 * A suspension reason: one line of 1-500 characters, as `SuspensionRequest` requires. A line
 * break, tab or other control character is named here instead of earning a bare 400. Shared by
 * the single and the bulk suspension dialogs.
 */
import { oneLineTextError } from "./common";

export const SUSPENSION_REASON_MAX = 500;
export const REASON_REQUIRED = "Enter a reason.";
export const REASON_TOO_LONG = `Use at most ${SUSPENSION_REASON_MAX} characters.`;

export function reasonError(raw: string): string | null {
  return oneLineTextError(raw, SUSPENSION_REASON_MAX, {
    required: REASON_REQUIRED,
    tooLong: REASON_TOO_LONG,
  });
}
