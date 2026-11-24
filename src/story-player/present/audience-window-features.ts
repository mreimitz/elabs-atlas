/**
 * Owner report 2026-11-24: "Open audience window" opens the audience as its own browser window,
 * never a tab of the presenter's window, so presenter and audience can sit on two screens.
 *
 * A `window.open` with no window features opens a tab. The `popup` feature with a size asks for a
 * window: 16:9, 80% of the screen's available area (at least 480 by 270), centred on that area.
 * `noopener` stays, so the audience window holds no handle on the presenter.
 */
export interface ScreenArea {
  readonly availWidth: number;
  readonly availHeight: number;
  /** Non-standard but widely set: the available area's origin on a multi-screen desktop. */
  readonly availLeft?: number;
  readonly availTop?: number;
}

const SHARE = 0.8;
const MIN_WIDTH = 480;
const MIN_HEIGHT = 270;

const finite = (value: number | undefined, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

export function audienceWindowFeatures(screen: ScreenArea): string {
  const areaWidth = Math.max(MIN_WIDTH, finite(screen.availWidth, 1280));
  const areaHeight = Math.max(MIN_HEIGHT, finite(screen.availHeight, 720));
  const width = Math.max(
    MIN_WIDTH,
    Math.round(Math.min(areaWidth * SHARE, (areaHeight * SHARE * 16) / 9)),
  );
  const height = Math.round((width * 9) / 16);
  const left =
    finite(screen.availLeft, 0) + Math.round((areaWidth - width) / 2);
  const top =
    finite(screen.availTop, 0) + Math.round((areaHeight - height) / 2);
  return `popup,width=${width},height=${height},left=${left},top=${top},noopener`;
}
