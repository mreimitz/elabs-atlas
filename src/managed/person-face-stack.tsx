/**
 * DG-664 — the one way to stack faces: the editors with their rings, a hairline, the readers one
 * size smaller and without rings, then a count of the rest. It serves the tab strip, a comment's
 * participants, a project card and the cluster on a comment mark.
 *
 * Faces overlap by a fixed share of their size and a halo of the surface parts them. Pointing at
 * one lifts it above its neighbours and moves nothing, so the face under the pointer stays there.
 */
import type { CSSProperties } from "react";
import { PersonFace, cornerOf, faceLabel, type FaceOf } from "./person-face";
import {
  FACE_LABELS,
  SMALLER,
  STATE_RINGS,
  type FaceSize,
  type FaceState,
} from "./person-face-parts";

export type FaceStackPerson = FaceOf & {
  /** Tells two faces apart where neither is known by id; the subject id otherwise. */
  readonly id?: string;
  /** Readers stand after the hairline. Without a role a face stands with the editors. */
  readonly role?: "editor" | "reader";
  /** The thread this face stands for is resolved: pencil grey. */
  readonly resolved?: boolean;
};

export interface FaceStackProps {
  readonly people: readonly FaceStackPerson[];
  /** At most this many faces; the rest are the count. */
  readonly max?: number;
  /** How many people there are, where more exist than `people` lists. */
  readonly total?: number;
  readonly size?: FaceSize;
  /** Draw every editor's hand, also of those without a state. */
  readonly ringed?: boolean;
  /** The colour the stack stands on, a token; the halo between faces takes it. */
  readonly surface?: `var(--${string})`;
  /** Names the stack, and each face in it, for assistive technology. Decoration without it. */
  readonly label?: string;
}

/** The same face without what it is doing: a reader has no ring. */
function still(face: FaceOf): FaceOf {
  if (face.kind === "assistant")
    return {
      ...face,
      state: undefined,
      worksFor: { ...face.worksFor, state: undefined },
    };
  return { ...face, state: undefined };
}

export function FaceStack({
  people,
  max = 4,
  total = 0,
  size = "sm",
  ringed = false,
  surface = "var(--card)",
  label,
}: FaceStackProps) {
  const editors = people.filter((person) => person.role !== "reader");
  const readers = people.filter((person) => person.role === "reader");
  const shown = [...editors, ...readers].slice(0, Math.max(0, max));
  const more = Math.max(total, people.length) - shown.length;
  if (shown.length === 0 && more === 0) return null;
  const named = label !== undefined;
  const item = named ? { role: "listitem" } : {};
  return (
    <span
      {...(named
        ? { role: "list", "aria-label": label }
        : { "aria-hidden": true })}
      data-slot="face-stack"
      data-face-size={size}
      className="isolate inline-flex shrink-0 items-center"
      style={{ "--face-surface": surface } as CSSProperties}
    >
      {shown.map(({ id, role, resolved, ...given }, index) => {
        const reader = role === "reader";
        // One face for the drawing and for both of its names.
        const face = reader ? still(given) : given;
        const faceSize = reader ? SMALLER[size] : size;
        const ring = !reader && ringed;
        const drawsRing = (state?: FaceState) =>
          state ? STATE_RINGS[state] !== null : ring;
        const assistant = face.kind === "assistant" ? face : undefined;
        // With its person drawn, the item is the person's: round, and as wide as either ring.
        const paired = cornerOf(face, faceSize) !== undefined;
        const wide =
          drawsRing(face.state) ||
          assistant?.pencil === true ||
          (paired && drawsRing(assistant?.worksFor.state));
        const first =
          reader && index > 0 && shown[index - 1]!.role !== "reader";
        return (
          <span
            key={`${id ?? face.subjectId ?? face.name}-${index}`}
            {...item}
            data-slot="face-stack-item"
            data-face-size={faceSize}
            data-face-kind={paired ? "person" : (face.kind ?? "person")}
            data-role={reader ? "reader" : "editor"}
            data-ringed={wide ? "" : undefined}
            data-parted={first ? "" : undefined}
            className="relative inline-flex shrink-0 hover:z-10"
          >
            <PersonFace
              {...face}
              size={faceSize}
              ring={ring}
              resolved={resolved}
              standalone={named}
            />
            {named ? (
              // The name for a pointer. The face says it to assistive technology, once.
              <span
                aria-hidden="true"
                data-slot="face-stack-name"
                title={faceLabel(face, { size: faceSize, resolved })}
                className="absolute inset-0 z-[2]"
              />
            ) : null}
          </span>
        );
      })}
      {more > 0 ? (
        <span
          {...item}
          data-slot="face-stack-more"
          className="shrink-0 text-muted-foreground tabular-nums"
        >
          {FACE_LABELS.more(more)}
          <span className="sr-only"> {FACE_LABELS.moreWord}</span>
        </span>
      ) : null}
    </span>
  );
}
