/**
 * DG-308 — freeze the screen: the visible viewport rendered to a PNG in the browser, before the
 * feedback overlay appears. `modern-screenshot` draws the live DOM through an SVG
 * foreignObject (no permission prompt); where that fails, the screen-capture API asks for the
 * current tab instead. The capture leaves out everything marked `data-feedback-exclude` (the
 * floating lightbulb over an open modal and its busy spinner), tooltips, toasts, and the
 * lightbulb's focus ring; the lightbulb shows its idle icon.
 *
 * Custom properties are not copied into the clone: their values are already resolved in every
 * computed style, and copying them made the YAML editor (hundreds of `--vscode-*` variables on
 * every node) take 16 s instead of 0.7 s (spike of 2026-11-01).
 *
 * DG-474: a live figure is captured as its still: its engine canvas (whose last frame a copy
 * cannot read) and status line stay out, and the still the engine hid shows again.
 */
import { stillLiveFigures } from "../illustration/runtime/motion";

export interface Capture {
  /** The PNG, at the device pixel ratio. */
  blob: Blob;
  /** An object URL of `blob`; revoke it with `releaseCapture`. */
  url: string;
  /** The viewport the picture shows, in CSS pixels. */
  viewport: { width: number; height: number };
  devicePixelRatio: number;
  /** How the picture was made. */
  method: "dom" | "display-media";
}

/** Elements the capture leaves out: tooltips and anything Atlas marks for exclusion. */
export const CAPTURE_EXCLUDE =
  '[data-feedback-exclude], [data-slot="tooltip-content"], [role="tooltip"], [data-sonner-toaster], [data-live] canvas, [data-live] [data-live-figure-status]';

/** Whether a node stays in the capture. */
export function keepInCapture(node: Node): boolean {
  if (node.nodeType !== 1) return true;
  const element = node as Element;
  return !element.matches?.(CAPTURE_EXCLUDE);
}

/** Every standard property of a computed style, without custom properties. */
export function standardStyleProperties(
  style: Pick<CSSStyleDeclaration, "length" | "item">,
): string[] {
  const names: string[] = [];
  for (let i = 0; i < style.length; i++) {
    const name = style.item(i);
    if (name && !name.startsWith("--")) names.push(name);
  }
  return names;
}

/** The lightbulb's own focus ring stays out of the picture, and it shows its idle icon. */
export function plainButton(cloned: Node) {
  if (cloned.nodeType !== 1) return;
  const element = cloned as HTMLElement;
  // DG-474: a live figure's copy, its children already cloned, shows its still.
  if (element.matches?.("[data-live]")) stillLiveFigures(element);
  if (element.dataset?.feedbackIcon !== undefined)
    element.style.setProperty("display", "block", "important");
  if (element.dataset?.feedbackButton !== undefined) {
    element.style.setProperty("box-shadow", "none", "important");
    element.style.setProperty("outline", "none", "important");
  }
}

async function captureDom(): Promise<Blob> {
  const { domToBlob } = await import("modern-screenshot");
  const root = document.documentElement;
  const blob = await domToBlob(root, {
    width: window.innerWidth,
    height: window.innerHeight,
    scale: window.devicePixelRatio || 1,
    type: "image/png",
    // The page as it is scrolled now (Atlas's shell does not scroll the document, but a
    // reflowed phone layout may).
    style: {
      transform: `translate(${-window.scrollX}px, ${-window.scrollY}px)`,
    },
    filter: keepInCapture,
    onCloneEachNode: plainButton,
    includeStyleProperties: standardStyleProperties(getComputedStyle(root)),
    timeout: 15000,
  });
  if (!blob || blob.size === 0) throw new Error("empty capture");
  return blob;
}

/** The fallback: one frame of the current tab through the screen-capture API. */
async function captureDisplay(): Promise<Blob> {
  const media = navigator.mediaDevices;
  if (!media?.getDisplayMedia) throw new Error("screen capture unavailable");
  const stream = await media.getDisplayMedia({
    video: true,
    audio: false,
    preferCurrentTab: true,
  } as DisplayMediaStreamOptions);
  try {
    const video = document.createElement("video");
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")?.drawImage(video, 0, 0);
    video.pause();
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("empty frame"))),
        "image/png",
      ),
    );
  } finally {
    stream.getTracks().forEach((track) => track.stop());
  }
}

/** Freeze the screen. Rejects only when both ways fail (the person declined the prompt). */
export async function captureScreen(): Promise<Capture> {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const devicePixelRatio = window.devicePixelRatio || 1;
  let blob: Blob;
  let method: Capture["method"] = "dom";
  try {
    blob = await captureDom();
  } catch {
    blob = await captureDisplay();
    method = "display-media";
  }
  return {
    blob,
    url: URL.createObjectURL(blob),
    viewport,
    devicePixelRatio,
    method,
  };
}

export function releaseCapture(capture: Capture | null) {
  if (capture) URL.revokeObjectURL(capture.url);
}
