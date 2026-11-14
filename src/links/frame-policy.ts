/**
 * DG-283 / DG-290: the one rule for showing an outside page in a frame, shared by the link
 * Preview modal (`link-preview-dialog.tsx`) and the story player's demo scene
 * (`src/story-player/adapters/demo.tsx`), so the two can never drift apart.
 *
 * - The sandbox allows scripts, forms and popups, never top navigation: the page can never
 *   replace Atlas. No referrer is sent.
 * - The server's guarded fetch (`GET /api/v1/link-info`, `link-info.ts`) predicts framing:
 *   `frameable: false` means the site refuses it, so nothing is framed. Any other answer (true,
 *   unknown, or a failed read) is tried in the frame, with `FRAME_TIMEOUT_MS` before the caller
 *   gives up. RS-26 study 7 measured why both are needed: Chromium fires `load` for a frame the
 *   site refuses with `X-Frame-Options`, so only the server's answer catches a refusal, and only
 *   the timer catches a page that never loads.
 *
 * React-free; nothing here fetches.
 */
import type { LinkInfoResult } from "./link-info";

/** How long an embedded page may take to load before the caller offers a new tab instead. */
export const FRAME_TIMEOUT_MS = 10_000;

/** No top navigation: the embedded page can never replace Atlas. */
export const FRAME_SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox";

/** The frame sends no `Referer` to the outside site. */
export const FRAME_REFERRER_POLICY = "no-referrer" as const;

/** What to do with an outside page: still asking the server, refused, or try it in a frame. */
export type FramingDecision = "asking" | "refused" | "try";

/**
 * The `frameable` reading: `undefined` (no answer yet) is `asking`; an answer that says the site
 * refuses framing is `refused`; anything else (allowed, unknown, a failed read) is `try`.
 */
export function framingDecision(
  result: LinkInfoResult | undefined,
): FramingDecision {
  if (result === undefined) return "asking";
  return result.status === "ready" && result.info.frameable === false
    ? "refused"
    : "try";
}
