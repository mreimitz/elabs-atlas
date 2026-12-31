/**
 * DG-664 — one face for every person: the picture from their profile (`/api/avatars/<id>`), else
 * their initials in their ink, on the design system's `Avatar`. Around it, only where a state is
 * given, a ring in the person's own hand; at its corner a badge that says the state as a shape.
 *
 * Colour is the person (`personInk`, a hash of their id), the same on every surface and the colour
 * of their comment marks. A person not known by id is grey, with initials. A person without a
 * picture answers 404; the miss is remembered for the page's life, so a folder of their documents
 * does not ask again for every card. The signed-in person's own picture and name are their
 * profile's, so a change in Settings shows at once.
 *
 * A face beside a written name is decoration. One that stands alone says so (`standalone`) and
 * carries the name and the state for assistive technology. It has six sizes and no class name;
 * several faces side by side are a `FaceStack` (`person-face-stack.tsx`).
 */
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  cn,
} from "@elabs-ai/components-ui";
import {
  Clock,
  Crosshair,
  Eye,
  Mail,
  Pause,
  Pencil,
  Sparkle,
  UserRound,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import {
  RESOLVED_INK,
  inkWash,
  personHand,
  personInk,
} from "../comments/marks/ink";
import { useFaceMotion } from "./person-face-motion";
import {
  ASSISTANT_STROKE,
  BADGE_FROM,
  FACE_LABELS,
  FACE_SIZES,
  FAINT_STATES,
  GONE_STROKE,
  HAND_FROM,
  HAND_STROKES,
  LOADING_STROKE,
  PENCIL_DASH,
  RING_SCALE,
  SECOND_RING,
  STATE_RINGS,
  faceInitials,
  type AssistantState,
  type FaceSize,
  type FaceState,
  type PersonState,
  type RingLook,
} from "./person-face-parts";
import { useProfile } from "./profile/profile-store";
import { useManagedSession } from "./session";

export { FaceQuiet } from "./person-face-motion";
export type {
  AssistantState,
  FaceKind,
  FaceSize,
  FaceState,
  PersonState,
} from "./person-face-parts";

/** People known to have no picture (their avatar answered 404 or failed). */
const missing = new Set<string>();

/** Where a person's picture is served (the profile routes, `server/managed/routes/profile.mjs`). */
export function avatarUrl(subjectId: string): string {
  return `/api/avatars/${encodeURIComponent(subjectId)}`;
}

/** Whose face it is: the kind decides which states exist. */
export type FaceOf = {
  /** `null`: not known by id (an older server, a group). The face is grey. */
  readonly subjectId: string | null;
  readonly name: string;
} & (
  | {
      readonly kind?: "person";
      readonly state?: PersonState;
      /** A person from outside the organization: a small mark at the top. */
      readonly guest?: boolean;
    }
  | {
      readonly kind: "assistant";
      readonly state?: AssistantState;
      /** The person it works for: the assistant takes their ink. */
      readonly worksFor: {
        readonly subjectId: string | null;
        readonly name: string;
        readonly state?: PersonState;
      };
      /** It may only suggest: its outline is broken, as if in pencil. */
      readonly pencil?: boolean;
      /** Draw it at the corner of its person's face (from "md"; smaller, it stands alone). */
      readonly withPerson?: boolean;
    }
  | {
      readonly kind: "team" | "invited" | "gone";
      readonly state?: undefined;
      readonly guest?: undefined;
    }
);

export type PersonFaceProps = FaceOf & {
  /** 16, 20, 24, 32, 48 or 64 px; "sm" (24 px) unless set. */
  readonly size?: FaceSize;
  /** No name is written beside it: it carries name and state for assistive technology. */
  readonly standalone?: boolean;
  /** The thread it stands for is resolved: pencil grey instead of the person's ink. */
  readonly resolved?: boolean;
  /** Draw the person's hand although no state is given. */
  readonly ring?: boolean;
  /** The person is not loaded yet. */
  readonly loading?: boolean;
  /** Draw the initials by style, so copying or searching the text around skips them. */
  readonly textless?: boolean;
};

/** The assistant's size at the corner of its person's face: from 32 px, where both initials stay
 * clear of it. */
const CORNER: Partial<Record<FaceSize, FaceSize>> = {
  md: "2xs",
  lg: "sm",
  xl: "md",
};

/** The size of an assistant drawn with its person; `undefined` where it stands alone. */
export const cornerOf = (face: FaceOf, size: FaceSize): FaceSize | undefined =>
  face.kind === "assistant" && face.withPerson ? CORNER[size] : undefined;

/** What a face says at a size: name, kind and every state it draws, in plain words. */
export function faceLabel(
  face: FaceOf,
  {
    size = "sm",
    loading = false,
    resolved = false,
  }: {
    readonly size?: FaceSize;
    readonly loading?: boolean;
    readonly resolved?: boolean;
  } = {},
): string {
  if (loading) return FACE_LABELS.loading;
  const words: string[] = [face.name.trim() || FACE_LABELS.unnamed];
  if (face.kind === "assistant") {
    const { name, state } = face.worksFor;
    const person = FACE_LABELS.worksFor(name.trim() || FACE_LABELS.unnamed);
    words.push(
      FACE_LABELS.assistant,
      // The person's own state, in brackets so it is not taken for the assistant's.
      state && cornerOf(face, size)
        ? `${person} (${FACE_LABELS.state[state]})`
        : person,
    );
    if (face.pencil) words.push(FACE_LABELS.pencil);
  } else if (face.kind === "team") words.push(FACE_LABELS.team);
  else if (face.kind === "invited") words.push(FACE_LABELS.invited);
  else if (face.kind === "gone") words.push(FACE_LABELS.gone);
  else if (face.guest) words.push(FACE_LABELS.guest);
  if (face.state) words.push(FACE_LABELS.state[face.state]);
  if (resolved) words.push(FACE_LABELS.resolved);
  return words.join(", ");
}

/** The picture and the shown name of a person; the signed-in one's come from their profile. */
function usePicture(subjectId: string | null, name: string) {
  const session = useManagedSession();
  const profile = useProfile();
  const self = subjectId !== null && session?.subject.id === subjectId;
  const src =
    subjectId === null
      ? null
      : self && profile
        ? profile.avatarUrl
        : missing.has(subjectId)
          ? null
          : avatarUrl(subjectId);
  return {
    name: self
      ? (profile?.displayName ?? session?.subject.displayName ?? name)
      : name,
    image: src ? (
      <AvatarImage
        src={src}
        alt=""
        className="rounded-full"
        onLoadingStatusChange={(status) => {
          if (status === "error" && subjectId !== null && !self)
            missing.add(subjectId);
        }}
      />
    ) : null,
  };
}

/** A container may cap every svg inside it (the table grid does); these keep their size. */
const UNCAPPED: CSSProperties = { maxWidth: "none", maxHeight: "none" };

/** A drawing over the whole face, `scale` times as wide. */
function Drawing({
  slot,
  scale = 1,
  children,
}: {
  slot: string;
  scale?: number;
  children: ReactNode;
}) {
  const inset = `${Math.round((1 - scale) * 50)}%`;
  const side = `${Math.round(scale * 100)}%`;
  return (
    <svg
      aria-hidden="true"
      data-slot={slot}
      viewBox="0 0 100 100"
      fill="none"
      className="pointer-events-none absolute overflow-visible"
      style={{
        ...UNCAPPED,
        left: inset,
        top: inset,
        width: side,
        height: side,
      }}
    >
      {children}
    </svg>
  );
}

function Ring({
  look,
  square,
  d,
  width,
  second,
}: {
  look: RingLook;
  square: boolean;
  d: string;
  width: number;
  second: boolean;
}) {
  return (
    <Drawing slot="person-face-ring" scale={RING_SCALE}>
      <path
        data-ring="first"
        data-ring-ink={look.ink}
        data-moves={look.motion}
        d={d}
        pathLength={look.motion === "draw" ? 100 : undefined}
        strokeWidth={look.thin ? Math.min(width, 3.6) : width}
        strokeDasharray={look.dash}
        strokeLinecap="round"
      />
      {second && look.second ? (
        <path
          data-ring="second"
          data-ring-look={look.second.look}
          data-moves={look.second.loops ? "write" : undefined}
          d={SECOND_RING[square ? "assistant" : "person"]}
          pathLength={100}
          strokeLinecap="round"
        />
      ) : null}
    </Drawing>
  );
}

const BADGE_ICONS: Partial<Record<FaceState, LucideIcon>> = {
  "follows-you": Eye,
  "you-follow": Crosshair,
  out: Clock,
  suggesting: Pencil,
  paused: Pause,
};

/** A state's badge: a shape at the lower corner, never a colour alone. */
function Badge({ state }: { state: FaceState }) {
  const Icon = BADGE_ICONS[state];
  const content = Icon ? (
    <Icon aria-hidden="true" strokeWidth={2.5} style={UNCAPPED} />
  ) : state === "typing" ? (
    <>
      <i />
      <i />
      <i />
    </>
  ) : state === "waiting" ? (
    <b data-text={FACE_LABELS.question} />
  ) : null;
  return content ? (
    <span aria-hidden="true" data-slot="person-face-badge" data-badge={state}>
      {content}
    </span>
  ) : null;
}

/** The glyph of a face that shows no initials. */
function glyphOf(face: FaceOf, initials: string): LucideIcon | null {
  if (face.kind === "assistant") return Sparkle;
  if (face.kind === "team") return UsersRound;
  if (face.kind === "invited") return Mail;
  return initials === "" ? UserRound : null;
}

/** What stands in the face where no picture does. */
function Inside({
  face,
  name,
  loading,
  textless,
  ink,
}: {
  face: FaceOf;
  name: string;
  loading: boolean;
  textless: boolean;
  ink: string | undefined;
}) {
  const initials = faceInitials(name);
  const Glyph = glyphOf(face, initials);
  return (
    <AvatarFallback
      className="relative overflow-hidden whitespace-nowrap"
      style={
        ink && !loading && face.kind !== "invited" ? inkWash(ink) : undefined
      }
    >
      {loading ? null : Glyph ? (
        <Glyph
          aria-hidden="true"
          data-slot="person-face-glyph"
          fill={face.kind === "assistant" ? "currentColor" : "none"}
          style={UNCAPPED}
        />
      ) : textless ? (
        <span
          data-face-initials={initials}
          className="relative z-[1] before:content-[attr(data-face-initials)]"
        />
      ) : (
        // Raised, so the stroke across a person who is gone runs behind the letters.
        <span className="relative z-[1]">{initials}</span>
      )}
    </AvatarFallback>
  );
}

/** One face, without the person an assistant may be drawn with. */
function Face({
  size = "sm",
  standalone = false,
  resolved = false,
  ring = false,
  loading = false,
  textless = false,
  corner = false,
  ...face
}: PersonFaceProps & { corner?: boolean }) {
  const moves = useFaceMotion();
  const picture = usePicture(face.subjectId, face.name);
  const px = FACE_SIZES[size];
  const square = face.kind === "assistant";
  const pencil = face.kind === "assistant" && face.pencil === true;
  const person = face.kind === undefined || face.kind === "person";
  // An assistant is its person's: it takes their ink, and has no hand.
  const inkOf =
    face.kind === "assistant" ? face.worksFor.subjectId : face.subjectId;
  const ink = resolved
    ? RESOLVED_INK
    : inkOf === null
      ? undefined
      : personInk(inkOf);
  const hand =
    face.subjectId === null || px < HAND_FROM
      ? "round"
      : personHand(face.subjectId);
  const state = loading ? undefined : face.state;
  // Without a state a pencil assistant still shows its broken outline: that is its kind.
  const own = state
    ? STATE_RINGS[state]
    : (ring || pencil) && !loading
      ? STATE_RINGS.here
      : null;
  const look: RingLook | null =
    own && pencil && !own.dash
      ? { ...own, dash: PENCIL_DASH, motion: undefined }
      : own;
  const stroke = square ? ASSISTANT_STROKE : HAND_STROKES[hand];
  const faint = state !== undefined && FAINT_STATES.has(state);
  const marks = px >= BADGE_FROM && !loading;
  return (
    <Avatar
      {...(standalone
        ? {
            role: "img",
            "aria-label": faceLabel(face, { size, loading, resolved }),
          }
        : { "aria-hidden": true })}
      data-slot="person-avatar"
      data-ink={ink}
      data-kind={face.kind ?? "person"}
      data-state={state}
      data-hand={look && !square ? hand : undefined}
      data-face-size={size}
      data-pencil={pencil ? "" : undefined}
      data-faint={faint ? "" : undefined}
      data-loading={loading ? "" : undefined}
      data-corner={corner ? "" : undefined}
      data-face-motion={moves ? "" : undefined}
      className="isolate shrink-0 overflow-visible select-none"
      style={{ "--face-ink": ink ?? RESOLVED_INK } as CSSProperties}
    >
      {person && !loading ? picture.image : null}
      <Inside
        face={face}
        name={person ? picture.name : face.name}
        loading={loading}
        textless={textless}
        ink={faint ? undefined : ink}
      />
      {loading ? (
        <Drawing slot="person-face-loading">
          <path data-moves="turn" d={LOADING_STROKE} strokeWidth={7} />
        </Drawing>
      ) : null}
      {/* In front of whatever fills the face, a picture too; only the initials stand above it. */}
      {face.kind === "gone" && !loading ? (
        <Drawing slot="person-face-gone">
          <path d={GONE_STROKE} strokeWidth={5} strokeLinecap="round" />
        </Drawing>
      ) : null}
      {look ? (
        <Ring
          look={look}
          square={square}
          d={stroke.d}
          width={stroke.width}
          second={marks}
        />
      ) : null}
      {marks && state ? <Badge state={state} /> : null}
      {marks && person && face.guest ? (
        <span
          aria-hidden="true"
          data-slot="person-face-guest"
          data-text={FACE_LABELS.guestMark}
        />
      ) : null}
    </Avatar>
  );
}

/** One face of a person, an assistant, a team, or somebody invited or gone. */
export function PersonFace(props: PersonFaceProps) {
  const size = props.size ?? "sm";
  const corner = cornerOf(props, size);
  if (props.kind !== "assistant" || !corner) return <Face {...props} />;
  const {
    worksFor,
    standalone = false,
    ring,
    loading,
    resolved,
    textless,
  } = props;
  return (
    <span
      {...(standalone
        ? {
            role: "img",
            "aria-label": faceLabel(props, { size, loading, resolved }),
          }
        : { "aria-hidden": true })}
      data-slot="person-face-pair"
      className="relative inline-flex shrink-0"
    >
      <Face
        {...worksFor}
        size={size}
        ring={ring}
        loading={loading}
        resolved={resolved}
        textless={textless}
      />
      <Face {...props} size={corner} standalone={false} corner />
    </span>
  );
}

/**
 * TEMPORARY (DG-664): the face as `PersonAvatar` drew it, for the uses that still size it by a
 * class name and colour it by a token. No ring, no badge, no state. It goes when the last of them
 * has moved to `PersonFace`; add no use.
 */
export function LegacyPersonFace({
  subjectId,
  name,
  className,
  tint,
}: {
  subjectId: string | null;
  name: string;
  className?: string;
  tint?: string;
}) {
  const ink = tint ?? (subjectId === null ? undefined : personInk(subjectId));
  const picture = usePicture(subjectId, name);
  return (
    <Avatar
      aria-hidden="true"
      data-slot="person-avatar"
      data-ink={ink}
      className={cn("size-6", className)}
    >
      {picture.image}
      <AvatarFallback style={ink ? inkWash(ink) : undefined}>
        {faceInitials(picture.name)}
      </AvatarFallback>
    </Avatar>
  );
}
