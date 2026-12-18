/**
 * DG-291 harness: the presenter tab. Mounts Present through its public API
 * (src/story-player/present/index.ts) the way the hosted story page will: a session over the
 * harness manifest (shared.ts) with planned minutes and detour lengths, and the presenter view
 * whose "Open audience window" opens audience.html with `noopener`. Served by the throwaway Vite
 * server of scripts/tests/story-present-browser.mjs.
 *
 * Query (besides shared.ts's): `rehearse=1`, `lost=1` (the refetch answers 403: the presenter
 * lost the story), `close=1` (the view gets `onClose`, as the hosted story page passes it: End
 * story leaves the presenter in the ended state with Close).
 */
import "../../harness-theme";
import { ensurePresentationSession } from "../../../src/story-player/present/session-identity";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { setStorageAccount } from "../../../src/managed/account-storage";
import {
  createPresenterSession,
  PresenterView,
  type PresenterSession,
} from "../../../src/story-player/present";
import {
  adapterFor,
  DETOUR_MINUTES,
  harnessManifest,
  params,
  PLANNED,
  refetch,
  standIns,
} from "./shared";

setStorageAccount({ tenantId: "tenant-1", id: "a" });
const manifest = harnessManifest();
if (!location.hash) location.hash = `#story/${manifest.story}`;

const session: PresenterSession = createPresenterSession({
  manifest,
  sessionId: ensurePresentationSession(manifest.story, location.hash),
  adapterFor,
  hash: location.hash,
  rehearse: params.get("rehearse") === "1",
  planned: PLANNED,
  detourMinutes: DETOUR_MINUTES,
  refetch:
    params.get("lost") === "1"
      ? () => Promise.reject(Object.assign(new Error("gone"), { status: 403 }))
      : refetch,
});

const audienceUrl = `audience.html?${new URLSearchParams({
  theme: params.get("theme") ?? "light",
  session: session.sessionId,
  ...(params.get("long") === "1" ? { long: "1" } : {}),
  ...(params.get("many") === "1" ? { many: "1" } : {}),
})}`;

let ended = 0;
let closed = 0;
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PresenterView
      session={session}
      audienceUrl={audienceUrl}
      onEnd={() => {
        ended++;
        document.documentElement.dataset.ended = String(ended);
      }}
      {...(params.get("close") === "1"
        ? {
            onClose: () => {
              closed++;
              document.documentElement.dataset.closed = String(closed);
            },
          }
        : {})}
    />
  </StrictMode>,
);

await session.start();
document.documentElement.dataset.harness = "ready";

Object.assign(window, {
  presentHarness: {
    sessionId: session.sessionId,
    idle: () => session.idle(),
    snapshot: () => {
      const s = session.snapshot();
      return {
        scene: s.state.node,
        beat: s.state.beat,
        blank: s.blank,
        ended: s.ended,
        unavailable: s.unavailable,
        notice: s.notice,
        audience: s.audience,
        displaced: s.displaced,
      };
    },
    stand: (id: string) => standIns.get(id)?.state() ?? null,
    pan: (id: string, camera: { x: number; y: number; zoom: number }) =>
      standIns.get(id)?.pan(camera),
    play: (id: string) => standIns.get(id)?.play(),
    /** The phone layout has no Explore list (Continue, Back and Return only): the shots enter the detour here. */
    explore: (edgeId: string) => session.explore(edgeId),
  },
});
