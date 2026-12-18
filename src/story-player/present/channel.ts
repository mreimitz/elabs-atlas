/**
 * The Present window channel (DG-291 scope 3; RS-26 study 4 decision): one BroadcastChannel per
 * presentation instance and story between the presenter tab, which owns focus and every bit of navigation state, and the
 * audience window, a follower that never navigates by itself.
 *
 * Message contract (ids and state only, never content: no title, note, explanation or URL):
 *
 * Presenter to audience
 * - `{ type: "state", storyId, sessionId, revisionId?, publicationId?, sceneId, beat, native?, blank, waitingScreen?,
 *   presenter, seq }`: the frame to show. `native` is what a scene adapter exposes (DG-290):
 *   `camera` and `step` of a diagram or illustration, `media: { position, paused }` of a video.
 *   `seq` grows per presenter; a follower drops a frame not newer than the last it applied.
 *   `motion: { transition, direction, enters? }` (DG-367; `enters`, the side the scene comes in
 *   from, DG-442) rides only on the frame of a step that changed scene: the transition the
 *   presenter resolved, which the audience plays under its own reduced-motion setting. A frame
 *   without it (a hello answer, a beat) changes at once.
 * - `{ type: "pointer", storyId, sessionId, presenter, sceneId, frameSeq, pointerSeq, point }`: transient
 *   normalized slide coordinates and a validated hex color, or null to clear. Only the current
 *   presenter/frame/scene and increasing pointer sequence are accepted. Never replayed on hello;
 *   held pointers renew every 200 ms and expire after a 900 ms lease (checked every 300 ms).
 * - `{ type: "view", storyId, sessionId, presenter, sceneId, frameSeq, viewSeq, frame, card, started? }`:
 *   what a diagram or illustration scene shows live (owner report 2026-11-15): `frame` the area in
 *   drawing units (`x`, `y`, `width`, `height`, or null), `card` the node id whose details card is
 *   open (or null); `started`, a demo scene only, whether the presenter started the demo (DG-291:
 *   the audience then starts its own copy, which checks the site itself; never the address). Sent at most once per animation frame while the camera moves or the card changes; only
 *   the current presenter/frame/scene and an increasing view sequence are accepted. The latest is
 *   sent again after the frame that answers a `hello`.
 * - `{ type: "end", storyId, sessionId, presenter, reason: "ended" | "unavailable" }`: End story (the
 *   ending card), or the presenter lost access to the story.
 * - `{ type: "claim", storyId, sessionId, presenter, at }`: a presenter tab starts; the newer claim wins and
 *   the older tab, hearing it, stops sending (within one instance only; independent launches never compete).
 * - `{ type: "ping", storyId, sessionId, presenter }`: every 500 ms while presenting.
 *
 * Audience to presenter
 * - `{ type: "hello", storyId, sessionId, audience }`: the window opened, reloaded or has not heard the
 *   presenter for 1.5 s; the presenter answers with the current frame (a repeat the audience counts
 *   as heard but does not apply again). Repeated every 300 ms until an answer arrives.
 * - `{ type: "ready", storyId, sessionId, audience, sceneId, beat }`: a frame was applied.
 * - `{ type: "media", storyId, sessionId, audience, sceneId, position, paused }`: the video's play state.
 * - `{ type: "key", storyId, sessionId, audience, op }`: a key pressed in the audience window, forwarded
 *   as a request; only the presenter steps.
 * - `{ type: "pong", storyId, sessionId, audience, presenter }` and `{ type: "bye", storyId, sessionId, audience }`
 *   (sent on `pagehide`): the presenter's "Audience window open" or "No audience window". The
 *   audience sends `pong` in answer to every ping and, while connected, every 300 ms on its own
 *   (DG-380 heartbeat), so a presenter whose timer the browser slowed still hears it.
 *
 * Timing (study 4, DG-380): a browser slows the timers of a hidden presenter tab (once a second,
 * later once a minute), but still delivers its messages. So the audience, after 1.5 s without a
 * presenter message, asks with `hello` and shows "Reconnecting…" only when nothing answers for
 * 3 s (`LOST_MS`); a presenter that is gone is shown within 3.5 s. The presenter says "No
 * audience window" after 1.5 s without an answer, or at once on `bye`.
 * Nothing is written to the server or to storage here (S16).
 */

import { isPresentationSessionId } from "./session-identity";
import type { SceneFrame, SceneLiveView } from "../adapter";
import { isSceneFrame } from "../live-frame";
import type { StoryManifest } from "../manifest";
import {
  isSceneEnters,
  isStageTransition,
  isTransitionDirection,
  type ResolvedTransition,
} from "../stage/transition-resolve";

export const PRESENT_CHANNEL_PREFIX = "atlas.story.present:";
export const PING_MS = 500;
export const HELLO_MS = 300;
export const SILENCE_MS = 1500;
/** The audience shows "Reconnecting…" after this long without any presenter message (DG-380). */
export const LOST_MS = 3000;
export const POINTER_LEASE_MS = 900;

/** A story id, scene key, revision or publication id: printable, no spaces, bounded. */
const ID = /^[A-Za-z0-9._:/@-]{1,256}$/;
const isId = (value: unknown): value is string =>
  typeof value === "string" && ID.test(value);
const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;
const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

export interface Camera {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export interface NativeState {
  readonly camera?: Camera;
  readonly step?: number;
  readonly media?: { readonly position: number; readonly paused: boolean };
}

export interface StateMessage {
  readonly type: "state";
  readonly storyId: string;
  readonly sessionId: string;
  readonly revisionId?: string;
  readonly publicationId?: string;
  readonly sceneId: string;
  readonly beat: number;
  readonly native?: NativeState;
  /** The transition of the step that changed scene (DG-367), on that frame only. */
  readonly motion?: ResolvedTransition;
  readonly blank: boolean;
  /** Pinned identity only; the audience reads its content with its own authorization. */
  readonly waitingScreen?: StoryManifest["waitingScreen"];
  readonly presenter: string;
  readonly seq: number;
}

/** Transient viewport coordinates; never captured, persisted or replayed on hello. */
export interface PointerPoint {
  readonly x: number;
  readonly y: number;
  readonly color: string;
}
export interface PointerMessage {
  readonly type: "pointer";
  readonly storyId: string;
  readonly sessionId: string;
  readonly presenter: string;
  readonly sceneId: string;
  readonly frameSeq: number;
  readonly pointerSeq: number;
  readonly point: PointerPoint | null;
}
export function isPointerPoint(value: unknown): value is PointerPoint {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const point = value as Record<string, unknown>;
  return (
    onlyKeys(point, ["x", "y", "color"]) &&
    isNumber(point.x) &&
    point.x >= 0 &&
    point.x <= 1 &&
    isNumber(point.y) &&
    point.y >= 0 &&
    point.y <= 1 &&
    typeof point.color === "string" &&
    /^#[0-9a-f]{6}$/i.test(point.color)
  );
}

/** A scene's live view (camera frame and open details card); never captured or persisted. */
export interface ViewMessage {
  readonly type: "view";
  readonly storyId: string;
  readonly sessionId: string;
  readonly presenter: string;
  readonly sceneId: string;
  readonly frameSeq: number;
  readonly viewSeq: number;
  readonly frame: SceneFrame | null;
  readonly card: string | null;
  /** A demo scene only: whether the presenter started it. */
  readonly started?: boolean;
}

export type EndReason = "ended" | "unavailable";

export interface EndMessage {
  readonly type: "end";
  readonly storyId: string;
  readonly sessionId: string;
  readonly presenter: string;
  readonly reason: EndReason;
}

export interface ClaimMessage {
  readonly type: "claim";
  readonly storyId: string;
  readonly sessionId: string;
  readonly presenter: string;
  readonly at: number;
}

export interface PingMessage {
  readonly type: "ping";
  readonly storyId: string;
  readonly sessionId: string;
  readonly presenter: string;
}

/** The operations an audience window may ask the presenter for (DG-412: `link`, the `J` key). */
export type ForwardedOp =
  "continue" | "back" | "return" | "explore" | "link" | "blank";
const FORWARDED: ReadonlySet<string> = new Set([
  "continue",
  "back",
  "return",
  "explore",
  "link",
  "blank",
]);

export type FollowerMessage =
  | {
      readonly type: "hello";
      readonly storyId: string;
      readonly sessionId: string;
      readonly audience: string;
    }
  | {
      readonly type: "ready";
      readonly storyId: string;
      readonly sessionId: string;
      readonly audience: string;
      readonly sceneId: string;
      readonly beat: number;
    }
  | {
      readonly type: "media";
      readonly storyId: string;
      readonly sessionId: string;
      readonly audience: string;
      readonly sceneId: string;
      readonly position: number;
      readonly paused: boolean;
    }
  | {
      readonly type: "key";
      readonly storyId: string;
      readonly sessionId: string;
      readonly audience: string;
      readonly op: ForwardedOp;
    }
  | {
      readonly type: "pong";
      readonly storyId: string;
      readonly sessionId: string;
      readonly audience: string;
      readonly presenter: string;
    }
  | {
      readonly type: "bye";
      readonly storyId: string;
      readonly sessionId: string;
      readonly audience: string;
    };

export type PresenterMessage =
  | StateMessage
  | EndMessage
  | ClaimMessage
  | PingMessage
  | PointerMessage
  | ViewMessage;
export type PresentMessage = PresenterMessage | FollowerMessage;

/** The keys each message type may carry; anything else is refused (ids only, never content). */
const SHAPES: Readonly<Record<PresentMessage["type"], readonly string[]>> = {
  state: [
    "type",
    "storyId",
    "sessionId",
    "revisionId",
    "publicationId",
    "sceneId",
    "beat",
    "native",
    "motion",
    "blank",
    "waitingScreen",
    "presenter",
    "seq",
  ],
  pointer: [
    "type",
    "storyId",
    "sessionId",
    "presenter",
    "sceneId",
    "frameSeq",
    "pointerSeq",
    "point",
  ],
  view: [
    "type",
    "storyId",
    "sessionId",
    "presenter",
    "sceneId",
    "frameSeq",
    "viewSeq",
    "frame",
    "card",
    "started",
  ],
  end: ["type", "storyId", "sessionId", "presenter", "reason"],
  claim: ["type", "storyId", "sessionId", "presenter", "at"],
  ping: ["type", "storyId", "sessionId", "presenter"],
  hello: ["type", "storyId", "sessionId", "audience"],
  ready: ["type", "storyId", "sessionId", "audience", "sceneId", "beat"],
  media: [
    "type",
    "storyId",
    "sessionId",
    "audience",
    "sceneId",
    "position",
    "paused",
  ],
  key: ["type", "storyId", "sessionId", "audience", "op"],
  pong: ["type", "storyId", "sessionId", "audience", "presenter"],
  bye: ["type", "storyId", "sessionId", "audience"],
};

function onlyKeys(value: object, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

/** A step's transition: a stage transition name, a direction and its side, nothing else. */
function isMotion(value: unknown): value is ResolvedTransition {
  if (!value || typeof value !== "object") return false;
  const m = value as Record<string, unknown>;
  return (
    onlyKeys(m, ["transition", "direction", "enters"]) &&
    isStageTransition(m.transition) &&
    isTransitionDirection(m.direction) &&
    (m.enters === undefined || isSceneEnters(m.enters))
  );
}

function parseCamera(value: unknown): Camera | null {
  if (!value || typeof value !== "object") return null;
  const camera = value as Record<string, unknown>;
  if (!onlyKeys(camera, ["x", "y", "zoom"])) return null;
  return isNumber(camera.x) && isNumber(camera.y) && isNumber(camera.zoom)
    ? { x: camera.x, y: camera.y, zoom: camera.zoom }
    : null;
}

function parseNative(value: unknown): NativeState | null {
  if (!value || typeof value !== "object") return null;
  const native = value as Record<string, unknown>;
  if (!onlyKeys(native, ["camera", "step", "media"])) return null;
  if (native.camera !== undefined && !parseCamera(native.camera)) return null;
  if (native.step !== undefined && !isCount(native.step)) return null;
  if (native.media !== undefined) {
    const media = native.media as Record<string, unknown> | null;
    if (
      !media ||
      typeof media !== "object" ||
      !onlyKeys(media, ["position", "paused"]) ||
      !isNumber(media.position) ||
      media.position < 0 ||
      typeof media.paused !== "boolean"
    )
      return null;
  }
  return native as NativeState;
}

/** Strict identity-only pointer: never transmit the waiting slide's source or rendered content. */
function isWaitingScreen(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const waiting = value as Record<string, unknown>;
  const template = waiting.template as Record<string, unknown> | null;
  if (!template || typeof template !== "object" || Array.isArray(template))
    return false;
  return (
    onlyKeys(waiting, ["origin", "template"]) &&
    (waiting.origin === "story" || waiting.origin === "default") &&
    onlyKeys(template, ["name", "version", "publicationId", "pinned"]) &&
    isId(template.name) &&
    isId(template.version) &&
    isId(template.publicationId) &&
    typeof template.pinned === "boolean"
  );
}

/**
 * The message, or null when it is not one of ours: an unknown type, a key outside its shape
 * (so a field carrying content is refused, not ignored), or an id or number out of shape.
 */
export function parsePresentMessage(data: unknown): PresentMessage | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const m = data as Record<string, unknown>;
  const shape = SHAPES[m.type as PresentMessage["type"]];
  if (
    !shape ||
    !onlyKeys(m, shape) ||
    !isId(m.storyId) ||
    !isPresentationSessionId(m.sessionId)
  )
    return null;
  switch (m.type) {
    case "state":
      return isId(m.sceneId) &&
        isCount(m.beat) &&
        typeof m.blank === "boolean" &&
        isId(m.presenter) &&
        isCount(m.seq) &&
        (m.revisionId === undefined || isId(m.revisionId)) &&
        (m.publicationId === undefined || isId(m.publicationId)) &&
        (m.native === undefined || parseNative(m.native)) &&
        (m.motion === undefined || isMotion(m.motion)) &&
        (m.waitingScreen === undefined || isWaitingScreen(m.waitingScreen))
        ? (m as unknown as StateMessage)
        : null;
    case "pointer":
      return isId(m.presenter) &&
        isId(m.sceneId) &&
        isCount(m.frameSeq) &&
        isCount(m.pointerSeq) &&
        (m.point === null || isPointerPoint(m.point))
        ? (m as unknown as PointerMessage)
        : null;
    case "view":
      return isId(m.presenter) &&
        isId(m.sceneId) &&
        isCount(m.frameSeq) &&
        isCount(m.viewSeq) &&
        (m.frame === null || isSceneFrame(m.frame)) &&
        (m.card === null || isId(m.card)) &&
        (m.started === undefined || typeof m.started === "boolean")
        ? (m as unknown as ViewMessage)
        : null;
    case "end":
      return isId(m.presenter) &&
        (m.reason === "ended" || m.reason === "unavailable")
        ? (m as unknown as EndMessage)
        : null;
    case "claim":
      return isId(m.presenter) && isNumber(m.at)
        ? (m as unknown as ClaimMessage)
        : null;
    case "ping":
      return isId(m.presenter) ? (m as unknown as PingMessage) : null;
    case "hello":
    case "bye":
      return isId(m.audience) ? (m as unknown as FollowerMessage) : null;
    case "ready":
      return isId(m.audience) && isId(m.sceneId) && isCount(m.beat)
        ? (m as unknown as FollowerMessage)
        : null;
    case "media":
      return isId(m.audience) &&
        isId(m.sceneId) &&
        isNumber(m.position) &&
        typeof m.paused === "boolean"
        ? (m as unknown as FollowerMessage)
        : null;
    case "key":
      return isId(m.audience) && typeof m.op === "string" && FORWARDED.has(m.op)
        ? (m as unknown as FollowerMessage)
        : null;
    case "pong":
      return isId(m.audience) && isId(m.presenter)
        ? (m as unknown as FollowerMessage)
        : null;
    default:
      return null;
  }
}

/** The channel name of one presentation instance of a story. */
export function presentChannelName(storyId: string, sessionId: string): string {
  if (!isPresentationSessionId(sessionId))
    throw new Error("Invalid presentation session");
  return `${PRESENT_CHANNEL_PREFIX}${encodeURIComponent(storyId)}:${sessionId}`;
}

// ── Native state ↔ adapter captures ──────────────────────────────────────────────────────

/**
 * The native state a capture exposes: a canvas scene's camera and beat (DG-290
 * `CanvasSceneCapture`), a video's position (`VideoCapture`). Anything else exposes nothing, so
 * an adapter's private capture never crosses the channel.
 */
export function nativeFromCapture(capture: unknown): NativeState | undefined {
  if (!capture || typeof capture !== "object") return undefined;
  const c = capture as Record<string, unknown>;
  if (c.kind === "canvas" && isCount(c.beat)) {
    const camera = c.viewport === null ? null : parseCamera(c.viewport);
    return camera ? { step: c.beat, camera } : { step: c.beat };
  }
  if (c.kind === "video" && isNumber(c.position))
    return { media: { position: c.position, paused: true } };
  return undefined;
}

/** The capture an audience adapter restores from native state (the reverse of the above). */
export function captureFromNative(
  sceneId: string,
  native: NativeState | undefined,
): unknown {
  if (!native) return undefined;
  if (native.media) return { kind: "video", position: native.media.position };
  if (native.step !== undefined || native.camera)
    return {
      kind: "canvas",
      scene: sceneId,
      beat: native.step ?? 0,
      viewport: native.camera ?? null,
    };
  return undefined;
}

// ── Transport ────────────────────────────────────────────────────────────────────────────

export interface ChannelPort {
  postMessage(message: unknown): void;
  close(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}

export interface ChannelEnvironment {
  /** Opens the named channel; BroadcastChannel by default. */
  open?(name: string): ChannelPort;
  now?(): number;
  setInterval?(run: () => void, ms: number): unknown;
  clearInterval?(handle: unknown): void;
  /** A fresh id for this window; random by default. */
  id?(): string;
}

function environment(env: ChannelEnvironment = {}) {
  return {
    open:
      env.open ??
      ((name: string) => new BroadcastChannel(name) as unknown as ChannelPort),
    now: env.now ?? (() => Date.now()),
    setInterval:
      env.setInterval ??
      ((run: () => void, ms: number) => globalThis.setInterval(run, ms)),
    clearInterval:
      env.clearInterval ??
      ((handle: unknown) =>
        globalThis.clearInterval(handle as ReturnType<typeof setInterval>)),
    id:
      env.id ??
      (() =>
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `w${Math.random().toString(36).slice(2)}`),
  };
}

/** The frame a presenter publishes, before the channel adds its id and sequence number. */
export type Frame = Omit<
  StateMessage,
  "type" | "storyId" | "sessionId" | "presenter" | "seq"
>;

export interface AudienceStatus {
  /** An audience window answered within the last 1.5 s. */
  readonly open: boolean;
  /** The scene the audience last reported as shown. */
  readonly sceneId: string | null;
}

export interface PresenterLink {
  readonly id: string;
  /** Sends the frame now and keeps it as the answer to every later `hello`. */
  publish(frame: Frame): void;
  end(reason: EndReason): void;
  pointer(point: PointerPoint | null): void;
  /** Sends the current scene's live view; the latest follows every answer to `hello`. */
  view(view: SceneLiveView): void;
  audience(): AudienceStatus;
  /** A newer controller rejoined this same presentation instance; this one stops sending. */
  displaced(): boolean;
  onKey(handler: (op: ForwardedOp) => void): () => void;
  onMedia(
    handler: (media: {
      sceneId: string;
      position: number;
      paused: boolean;
    }) => void,
  ): () => void;
  /** Audience status or displacement changed. */
  onChange(handler: () => void): () => void;
  close(): void;
}

export function createPresenterLink(
  storyId: string,
  sessionId: string,
  env?: ChannelEnvironment,
): PresenterLink {
  const e = environment(env);
  const id = e.id();
  const port = e.open(presentChannelName(storyId, sessionId));
  const claimedAt = e.now();
  let seq = 0;
  let pointerSeq = 0;
  let viewSeq = 0;
  let current: StateMessage | null = null;
  /** The latest live view of the current frame; dropped by the next frame. */
  let view: ViewMessage | null = null;
  let ended: EndMessage | null = null;
  let isDisplaced = false;
  let closing = false;
  let lastHeard = Number.NEGATIVE_INFINITY;
  let audienceScene: string | null = null;
  let open = false;
  const keys = new Set<(op: ForwardedOp) => void>();
  const media = new Set<
    (m: { sceneId: string; position: number; paused: boolean }) => void
  >();
  const changes = new Set<() => void>();
  const changed = () => changes.forEach((h) => h());
  const send = (message: PresenterMessage) => {
    if (!isDisplaced && !closing) port.postMessage(message);
  };
  const setOpen = (next: boolean) => {
    if (open === next) return;
    open = next;
    if (!next) audienceScene = null;
    changed();
  };

  port.onmessage = (event) => {
    const m = parsePresentMessage(event.data);
    if (!m || m.storyId !== storyId || m.sessionId !== sessionId) return;
    if (m.type === "claim") {
      if (m.presenter !== id && m.at >= claimedAt && !isDisplaced) {
        isDisplaced = true;
        e.clearInterval(timer);
        changed();
      }
      return;
    }
    if (isDisplaced) return;
    switch (m.type) {
      case "hello":
        lastHeard = e.now();
        setOpen(true);
        if (ended) send(ended);
        else if (current) {
          send(current);
          if (view) send({ ...view, viewSeq: ++viewSeq });
        }
        return;
      case "pong":
        if (m.presenter !== id) return;
        lastHeard = e.now();
        setOpen(true);
        return;
      case "ready":
        lastHeard = e.now();
        audienceScene = m.sceneId;
        open = true;
        changed();
        return;
      case "media":
        lastHeard = e.now();
        media.forEach((h) =>
          h({ sceneId: m.sceneId, position: m.position, paused: m.paused }),
        );
        return;
      case "key":
        lastHeard = e.now();
        setOpen(true);
        keys.forEach((h) => h(m.op));
        return;
      case "bye":
        lastHeard = Number.NEGATIVE_INFINITY;
        setOpen(false);
        return;
      default:
        return;
    }
  };

  const timer = e.setInterval(() => {
    send({ type: "ping", storyId, sessionId, presenter: id });
    if (open && e.now() - lastHeard > SILENCE_MS) setOpen(false);
  }, PING_MS);
  send({ type: "claim", storyId, sessionId, presenter: id, at: claimedAt });

  const subscribe =
    <T>(set: Set<T>) =>
    (handler: T) => {
      set.add(handler);
      return () => void set.delete(handler);
    };

  return {
    id,
    publish(frame) {
      ended = null;
      current = {
        type: "state",
        storyId,
        sessionId,
        ...frame,
        presenter: id,
        seq: ++seq,
      };
      view = null;
      send(current);
    },
    view(next) {
      if (!current || ended || current.blank) return;
      const frame = next.frame && isSceneFrame(next.frame) ? next.frame : null;
      // A node id outside the channel's id shape is not sent; the camera still is.
      const card = next.card !== null && isId(next.card) ? next.card : null;
      view = {
        type: "view",
        storyId,
        sessionId,
        presenter: id,
        sceneId: current.sceneId,
        frameSeq: current.seq,
        viewSeq: ++viewSeq,
        frame: frame ? { ...frame } : null,
        card,
        ...(typeof next.started === "boolean" ? { started: next.started } : {}),
      };
      send(view);
    },
    pointer(point) {
      if (
        !current ||
        ended ||
        current.blank ||
        (point !== null && !isPointerPoint(point))
      )
        return;
      send({
        type: "pointer",
        storyId,
        sessionId,
        presenter: id,
        sceneId: current.sceneId,
        frameSeq: current.seq,
        pointerSeq: ++pointerSeq,
        point,
      });
    },
    end(reason) {
      ended = { type: "end", storyId, sessionId, presenter: id, reason };
      send(ended);
    },
    audience: () => ({ open, sceneId: open ? audienceScene : null }),
    displaced: () => isDisplaced,
    onKey: subscribe(keys),
    onMedia: subscribe(media),
    onChange: subscribe(changes),
    close() {
      if (closing) return;
      closing = true;
      e.clearInterval(timer);
      port.onmessage = null;
      port.close();
    },
  };
}

export type Connection = "waiting" | "connected" | "reconnecting";

/** The same frame of the same scene shows the same area and card. */
function sameView(a: ViewMessage, b: ViewMessage): boolean {
  if (
    a.frameSeq !== b.frameSeq ||
    a.sceneId !== b.sceneId ||
    a.card !== b.card ||
    a.started !== b.started
  )
    return false;
  if (a.frame === null || b.frame === null) return a.frame === b.frame;
  return (
    a.frame.x === b.frame.x &&
    a.frame.y === b.frame.y &&
    a.frame.width === b.frame.width &&
    a.frame.height === b.frame.height
  );
}

export interface AudienceLink {
  readonly id: string;
  connection(): Connection;
  onPointer(handler: (pointer: PointerMessage | null) => void): () => void;
  /** The current frame's live view, newest first; stale or foreign views never arrive. */
  onView(handler: (view: ViewMessage) => void): () => void;
  onState(handler: (frame: StateMessage) => void): () => void;
  onEnd(handler: (end: EndMessage) => void): () => void;
  onConnection(handler: (connection: Connection) => void): () => void;
  ready(sceneId: string, beat: number): void;
  media(sceneId: string, position: number, paused: boolean): void;
  key(op: ForwardedOp): void;
  /** Says goodbye (the presenter shows "No audience window") and closes the channel. */
  close(): void;
}

export function createAudienceLink(
  storyId: string,
  sessionId: string,
  env?: ChannelEnvironment,
): AudienceLink {
  const e = environment(env);
  const id = e.id();
  const port = e.open(presentChannelName(storyId, sessionId));
  let presenter: string | null = null;
  let lastSeq = -1;
  let lastPointerSeq = -1;
  let lastViewSeq = -1;
  /** The view last handed on, so the repeat that follows a probe's answer is not applied again. */
  let lastView: ViewMessage | null = null;
  let pointerAt = Number.NEGATIVE_INFINITY;
  let pointerActive = false;
  let frame: StateMessage | null = null;
  const pointers = new Set<(pointer: PointerMessage | null) => void>();
  const views = new Set<(view: ViewMessage) => void>();
  const clearPointer = () => {
    pointerActive = false;
    pointers.forEach((h) => h(null));
  };
  let lastHeard = Number.NEGATIVE_INFINITY;
  let state: Connection = "waiting";
  let closed = false;
  const states = new Set<(frame: StateMessage) => void>();
  const ends = new Set<(end: EndMessage) => void>();
  const connections = new Set<(c: Connection) => void>();
  const setConnection = (next: Connection) => {
    if (state === next) return;
    state = next;
    if (next !== "connected") clearPointer();
    connections.forEach((h) => h(next));
  };
  const send = (message: FollowerMessage) => {
    if (!closed) port.postMessage(message);
  };
  const hello = () => send({ type: "hello", storyId, sessionId, audience: id });
  /** A controller rejoined this same instance after reload: its sequence starts again. */
  const heard = (from: string) => {
    lastHeard = e.now();
    if (from !== presenter) {
      presenter = from;
      lastSeq = -1;
      lastPointerSeq = -1;
      lastViewSeq = -1;
      lastView = null;
      frame = null;
      clearPointer();
    }
  };

  port.onmessage = (event) => {
    const m = parsePresentMessage(event.data);
    if (!m || m.storyId !== storyId || m.sessionId !== sessionId) return;
    switch (m.type) {
      case "claim":
        // A presenter (re)started: ask it for the current frame.
        heard(m.presenter);
        hello();
        return;
      case "ping":
        if (presenter && m.presenter !== presenter) {
          // A ping from another presenter: follow it only once its frame arrives.
          hello();
          return;
        }
        heard(m.presenter);
        send({
          type: "pong",
          storyId,
          sessionId,
          audience: id,
          presenter: m.presenter,
        });
        if (state === "reconnecting") {
          // The presenter is back: the frame held is still its current one.
          if (frame) setConnection("connected");
          else hello();
        }
        return;
      case "state":
        if (m.presenter === presenter && m.seq <= lastSeq) {
          // A repeat (the answer to a probe): the presenter is there; nothing to apply again.
          heard(m.presenter);
          if (frame && m.seq === lastSeq) setConnection("connected");
          return;
        }
        heard(m.presenter);
        lastSeq = m.seq;
        frame = m;
        clearPointer();
        setConnection("connected");
        states.forEach((h) => h(m));
        return;
      case "pointer":
        if (
          m.presenter !== presenter ||
          !frame ||
          frame.blank ||
          m.frameSeq !== lastSeq ||
          m.sceneId !== frame.sceneId ||
          m.pointerSeq <= lastPointerSeq ||
          state !== "connected"
        )
          return;
        lastPointerSeq = m.pointerSeq;
        pointerAt = e.now();
        pointerActive = m.point !== null;
        pointers.forEach((h) => h(m));
        return;
      case "view":
        if (
          m.presenter !== presenter ||
          !frame ||
          frame.blank ||
          m.frameSeq !== lastSeq ||
          m.sceneId !== frame.sceneId ||
          m.viewSeq <= lastViewSeq ||
          state !== "connected"
        )
          return;
        lastViewSeq = m.viewSeq;
        if (lastView && sameView(lastView, m)) return;
        lastView = m;
        views.forEach((h) => h(m));
        return;
      case "end":
        frame = null;
        clearPointer();
        heard(m.presenter);
        setConnection("connected");
        ends.forEach((h) => h(m));
        return;
      default:
        return;
    }
  };

  const timer = e.setInterval(() => {
    if (pointerActive && e.now() - pointerAt >= POINTER_LEASE_MS)
      clearPointer();
    const quiet = e.now() - lastHeard;
    if (state === "connected" && quiet > LOST_MS) setConnection("reconnecting");
    // Silence first asks: a hidden presenter's timer is slow, its message handler is not.
    if (state !== "connected" || quiet > SILENCE_MS) hello();
    if (state === "connected" && presenter)
      send({ type: "pong", storyId, sessionId, audience: id, presenter });
  }, HELLO_MS);
  hello();

  const subscribe =
    <T>(set: Set<T>) =>
    (handler: T) => {
      set.add(handler);
      return () => void set.delete(handler);
    };

  return {
    id,
    connection: () => state,
    onPointer: subscribe(pointers),
    onView: subscribe(views),
    onState: subscribe(states),
    onEnd: subscribe(ends),
    onConnection: subscribe(connections),
    ready: (sceneId, beat) =>
      send({ type: "ready", storyId, sessionId, audience: id, sceneId, beat }),
    media: (sceneId, position, paused) =>
      send({
        type: "media",
        storyId,
        sessionId,
        audience: id,
        sceneId,
        position,
        paused,
      }),
    key: (op) => send({ type: "key", storyId, sessionId, audience: id, op }),
    close() {
      if (closed) return;
      clearPointer();
      e.clearInterval(timer);
      send({ type: "bye", storyId, sessionId, audience: id });
      closed = true;
      port.onmessage = null;
      // Closed on the next task, so the `bye` above is delivered first.
      setTimeout(() => port.close(), 0);
    },
  };
}
