/**
 * DG-291 harness: the audience window. Its own manifest (as its own signed-in session would
 * fetch it, notes stripped by `withoutNotes` inside the follower), its own refetch, and nothing
 * else: everything it shows comes from the presenter's frames on the story's channel.
 *
 * Query (besides shared.ts's): `lost=1` (its own session may not read the story: null manifest).
 */
import "../../harness-theme";
import { setStorageAccount } from "../../../src/managed/account-storage";
import { mountAudienceWindow } from "../../../src/story-player/present";
import {
  adapterFor,
  harnessManifest,
  params,
  refetch,
  standIns,
} from "./shared";

setStorageAccount({ tenantId: "tenant-1", id: "a" });
const manifest = harnessManifest();
const { follower } = mountAudienceWindow(document.getElementById("root")!, {
  sessionId: params.get("session") ?? "",
  storyId: manifest.story,
  manifest: params.get("lost") === "1" ? null : manifest,
  adapterFor,
  refetch,
});
document.documentElement.dataset.harness = "ready";

Object.assign(window, {
  presentHarness: {
    idle: () => follower.idle(),
    snapshot: () => follower.snapshot(),
    stand: (id: string) => standIns.get(id)?.state() ?? null,
    play: (id: string) => standIns.get(id)?.play(),
  },
});
