/**
 * DG-278 (owner decision 2026-10-29, "Bring them back"): the one place that notices a signed-in
 * page's session has ended. Any client's 401 `authentication-required` (the managed client, the
 * workspace client, comments, presence, history, stats, the publication link, an upload) reports
 * here; the first report of the page ends the session once. Keepers (`registerSessionEndKeeper`)
 * then put unsaved editor text into this browser's session storage, and listeners (the session
 * gate) show the existing sign-in screen. Its one click goes to Microsoft with the current
 * address as the return path; once the text was kept, that planned move asks no "Leave site?".
 *
 * React-free and storage-free so its rules are testable; the gate arms it for a managed session.
 */

const AUTHENTICATION_REQUIRED = "authentication-required";

/** Returns true when everything unsaved it holds was kept (or nothing was unsaved). */
export type SessionEndKeeper = () => boolean;

let armed = false;
let ended = false;
let paused = 0;
let held = 0;
let endedWhileHeld = false;
let allKept = true;
let moving = false;
const keepers = new Set<SessionEndKeeper>();
const listeners = new Set<() => void>();

/** The gate found a managed session: a later 401 means that session ended. */
export function armSessionEnd(): void {
  armed = true;
}

/** True once the page's session was reported ended. */
export function sessionEnded(): boolean {
  return ended;
}

/**
 * A deliberate sign-out is on its way: its own 401s are not a session that ended. Returns the
 * resume, for a sign-out that failed.
 */
export function pauseSessionEnd(): () => void {
  paused += 1;
  let resumed = false;
  return () => {
    if (resumed) return;
    resumed = true;
    paused -= 1;
  };
}

/**
 * DG-400 S4: something shown once is on screen (a new provisioning token's secret), and the
 * sign-in screen would take it away before it is copied. While held, a session end is not
 * ignored but deferred: the sign-in screen shows the moment the last hold is released. Returns
 * the release, which is idempotent.
 */
export function holdSessionEnd(): () => void {
  held += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    held -= 1;
    if (held === 0 && endedWhileHeld) {
      endedWhileHeld = false;
      reportSessionEnded();
    }
  };
}

export function registerSessionEndKeeper(keeper: SessionEndKeeper): () => void {
  keepers.add(keeper);
  return () => keepers.delete(keeper);
}

export function onSessionEnded(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * The session ended: keep the unsaved text, then tell the listeners. Once per page; ignored
 * before the gate armed it and during a deliberate sign-out; deferred while held.
 */
export function reportSessionEnded(): void {
  if (!armed || ended || paused > 0) return;
  if (held > 0) {
    endedWhileHeld = true;
    return;
  }
  ended = true;
  allKept = true;
  for (const keep of keepers) {
    try {
      if (!keep()) allKept = false;
    } catch {
      allKept = false;
    }
  }
  for (const listener of listeners) listener();
}

/** A refused answer: only a 401 `authentication-required` ends the session. */
export function noteAuthRefusal(status: number, code: string | null): void {
  if (status === 401 && code === AUTHENTICATION_REQUIRED) reportSessionEnded();
}

/** The sign-in screen's click is about to leave the page for sign-in. */
export function beginSignInMove(): void {
  moving = true;
}

/**
 * True while the page leaves for sign-in after its session ended and every unsaved text was
 * kept: the unload guard then asks nothing.
 */
export function signInMoveKept(): boolean {
  return ended && allKept && moving;
}

function sameOriginApi(input: RequestInfo | URL, origin: string): boolean {
  try {
    const raw =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const url = new URL(raw, origin);
    return url.origin === origin && url.pathname.startsWith("/api/");
  } catch {
    return false;
  }
}

/**
 * Watches every `fetch` of this page: a same-origin `/api/` answer 401 whose body names
 * `authentication-required` reports the session ended. The caller still gets the answer as
 * before. Returns the uninstall.
 */
export function watchFetch(
  scope: { fetch: typeof fetch } = globalThis,
  origin: string = globalThis.location?.origin ?? "",
): () => void {
  const original = scope.fetch;
  const watched: typeof fetch = async (input, init) => {
    const response = await original.call(scope, input, init);
    if (
      response.status === 401 &&
      armed &&
      !ended &&
      sameOriginApi(input, origin)
    )
      void response
        .clone()
        .json()
        .then(
          (body: unknown) => {
            const code =
              body && typeof body === "object" && "code" in body
                ? (body as { code: unknown }).code
                : null;
            noteAuthRefusal(401, typeof code === "string" ? code : null);
          },
          () => undefined,
        );
    return response;
  };
  scope.fetch = watched;
  return () => {
    if (scope.fetch === watched) scope.fetch = original;
  };
}

/** Test seam: forget everything this page noted. */
export function resetSessionEndForTests(): void {
  armed = false;
  ended = false;
  paused = 0;
  held = 0;
  endedWhileHeld = false;
  allKept = true;
  moving = false;
  keepers.clear();
  listeners.clear();
}
