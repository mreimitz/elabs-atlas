/**
 * DG-534: the board's shared ink and camera timing, for the read-only view, the editor and the
 * Outline panel alike.
 */
import type { CSSProperties } from "react";
import { prefersReducedMotion } from "../motion";

/**
 * The board's selection and focus ink, `--wb-selection`: the ring token drawn toward the
 * foreground so a thin line stays past 3:1 on the canvas. The theme's `--ring` alone (the lime
 * primary) is about 1.3:1 on the Light canvas; 45 % of it into the foreground measures about
 * 4.2:1 in Light and 14.9:1 in Dark. The view's focus frame and selection, the editor's
 * selection, focus frame and text field, and the Outline panel's focus all draw with it.
 */
export const BOARD_INK = {
  "--wb-selection": "color-mix(in oklab, var(--ring) 45%, var(--foreground))",
} as CSSProperties;

/** A camera glide (zoom-to-fit, the outline's pick): `--duration-slow`, 0 under reduced motion. */
export function glideMs(): number {
  if (prefersReducedMotion()) return 0;
  const raw =
    typeof document === "undefined"
      ? ""
      : getComputedStyle(document.documentElement)
          .getPropertyValue("--duration-slow")
          .trim();
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? value : 200;
}
