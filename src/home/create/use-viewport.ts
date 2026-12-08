/** DG-580: the screen the Create window stands on: its width, and a phone's open keyboard. */
import { useCallback, useSyncExternalStore, type CSSProperties } from "react";
import { CREATE_DIALOG_PX } from "../../shell/dialog-sizes";

function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (changed: () => void) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", changed);
      return () => media.removeEventListener("change", changed);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => matches(query));
}

const matches = (query: string) => window.matchMedia(query).matches;
const FULL = `(max-width: ${CREATE_DIALOG_PX.fullFrom}px)`;
const NARROW = `(max-width: ${CREATE_DIALOG_PX.narrowUpTo}px)`;

/** The window fills the screen now. */
export const isFullScreen = () => matches(FULL);

/** How many tiles stand in a row; null where they are one row that scrolls sideways. */
export function useTilesPerRow(): 2 | 3 | null {
  const full = useMedia(FULL);
  const narrow = useMedia(NARROW);
  if (full) return null;
  return narrow ? 2 : 3;
}

/** A smaller difference is a browser's own bar, not a keyboard. */
const KEYBOARD_FROM = 150;

function subscribeVisible(changed: () => void) {
  const visible = window.visualViewport;
  visible?.addEventListener("resize", changed);
  visible?.addEventListener("scroll", changed);
  return () => {
    visible?.removeEventListener("resize", changed);
    visible?.removeEventListener("scroll", changed);
  };
}

/** "height top" of the part above an open keyboard, or "" (a string, so that it compares). */
function aboveKeyboard(): string {
  const visible = window.visualViewport;
  // Zoomed in, the visible part is small without any keyboard.
  if (!visible || visible.scale > 1.01) return "";
  if (window.innerHeight - visible.height < KEYBOARD_FROM) return "";
  return `${Math.round(visible.height)} ${Math.round(visible.offsetTop)}`;
}

/**
 * The full-screen window's height while a phone's keyboard is open. The keyboard lies over the
 * page without making it smaller, so Name and Create would stand behind it.
 */
export function useKeyboardFrame(full: boolean): CSSProperties | undefined {
  const frame = useSyncExternalStore(subscribeVisible, aboveKeyboard);
  if (!full || !frame) return undefined;
  const [height, top] = frame.split(" ");
  return { height: `${height}px`, top: `${top}px`, bottom: "auto" };
}
