/**
 * DG-532 study (candidate A): images dropped on or pasted into the board, held in memory. No
 * upload and no route: the picture stays in this tab as an object URL until the page unloads.
 *
 * Media ID scheme (study only): `mem-<n>`, `n` counting from 1 per page load. It passes DG-533's
 * `media` check (a non-empty name) and never collides with an object ID because objects and
 * media are separate name spaces. DG-536's upload replaces it with the server's media ID; a
 * board holding a `mem-` ID after a reload draws the neutral placeholder, never a broken image.
 *
 * The pure parts (`imageBoxAt`, `rowOfBoxes`, `imageFiles`) are unit tested; the registry needs a
 * browser (`URL.createObjectURL`).
 */
import { round2, type WbBox, type WbPoint } from "./model";

/** RS-40 media output and DG-532's proposed default: a placed image fits 480 × 360 units. */
export const IMAGE_CAP = { w: 480, h: 360 } as const;
/** DG-536: several files are placed in a row with this gap, board units. */
export const IMAGE_ROW_GAP = 16;
/** DG-536: the formats the board accepts. */
export const IMAGE_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
  "image/gif",
] as const;

export interface StudyMedia {
  id: string;
  url: string;
  name: string;
  type: string;
  width: number;
  height: number;
}

const registry = new Map<string, StudyMedia>();
let counter = 0;

/** The next in-memory media ID. */
export function nextMediaId(): string {
  counter += 1;
  return `mem-${counter}`;
}

/** A study media item, or undefined (another tab's, or gone after a reload). */
export function studyMedia(id: string): StudyMedia | undefined {
  return registry.get(id);
}

/**
 * Lets go of every in-memory picture: revokes each object URL and forgets the item. The study
 * surface calls it when it unmounts or opens another route's board (whose images are gone).
 */
export function releaseStudyMedia(): void {
  for (const media of registry.values()) URL.revokeObjectURL(media.url);
  registry.clear();
}

/** The image files of a drop or a paste, in their order. */
export function imageFiles(files: Iterable<File> | null | undefined): File[] {
  if (!files) return [];
  return [...files].filter((file) =>
    (IMAGE_TYPES as readonly string[]).includes(file.type),
  );
}

/** The natural size of a picture; 4:3 at the cap when the browser cannot tell. */
async function naturalSize(
  url: string,
): Promise<{ width: number; height: number }> {
  try {
    const image = new Image();
    image.decoding = "async";
    image.src = url;
    await image.decode();
    if (image.naturalWidth > 0 && image.naturalHeight > 0)
      return { width: image.naturalWidth, height: image.naturalHeight };
  } catch {
    // An SVG without a size, or a file the browser cannot decode: the cap's shape.
  }
  return { width: IMAGE_CAP.w, height: IMAGE_CAP.h };
}

/**
 * Holds a file in memory under `id` (the server's Media item ID when the picture was filed on a
 * hosted board, S6) or a new in-memory media ID.
 */
export async function registerMedia(
  file: File,
  id?: string,
): Promise<StudyMedia> {
  const url = URL.createObjectURL(file);
  const size = await naturalSize(url);
  const media: StudyMedia = {
    id: id ?? nextMediaId(),
    url,
    name: file.name,
    type: file.type,
    ...size,
  };
  registry.set(media.id, media);
  return media;
}

/** The size an image is placed at: its natural size, scaled down to fit the cap. */
export function placedSize(natural: { width: number; height: number }): {
  w: number;
  h: number;
} {
  const scale = Math.min(
    1,
    IMAGE_CAP.w / natural.width,
    IMAGE_CAP.h / natural.height,
  );
  return {
    w: round2(Math.max(1, natural.width * scale)),
    h: round2(Math.max(1, natural.height * scale)),
  };
}

/** An image box of a size centred on a board point (two decimals, invariant 1). */
export function imageBoxAt(
  centre: WbPoint,
  size: { w: number; h: number },
): WbBox {
  return {
    x: round2(centre.x - size.w / 2),
    y: round2(centre.y - size.h / 2),
    w: size.w,
    h: size.h,
  };
}

/**
 * Boxes for several images placed at once: one row centred on the point, `IMAGE_ROW_GAP` apart,
 * tops aligned.
 */
export function rowOfBoxes(
  centre: WbPoint,
  sizes: readonly { w: number; h: number }[],
): WbBox[] {
  if (sizes.length === 0) return [];
  const total =
    sizes.reduce((sum, size) => sum + size.w, 0) +
    IMAGE_ROW_GAP * (sizes.length - 1);
  const tallest = Math.max(...sizes.map((size) => size.h));
  let x = centre.x - total / 2;
  const y = round2(centre.y - tallest / 2);
  return sizes.map((size) => {
    const box = { x: round2(x), y, w: size.w, h: size.h };
    x += size.w + IMAGE_ROW_GAP;
    return box;
  });
}
