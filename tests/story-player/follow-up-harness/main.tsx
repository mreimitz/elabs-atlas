/**
 * DG-296 harness: "Review follow-up" in the Explore reader, over a pilot-shaped story whose ids
 * are document ids (so every entry gets its directive and deep link). The presenter offers no
 * follow-up (DG-412, owner ruling 2026-11-22), so this harness mounts the reader only. The hosted save is replaced by a recorder: it keeps
 * what would be sent to `POST /documents` in `followUpHarness.created()`, and `refuse=1` answers like a
 * refused Personal root (403 forbidden) until `followUpHarness.allow()` is called;
 * `refuse=busy` answers like a busy service (503), which a Retry can get past.
 *
 * Query: `mode=explore`, `theme=light|dark`, `refuse=1|busy`. Served by the throwaway Vite server of
 * scripts/tests/story-follow-up-browser.mjs.
 */
import { harnessTheme } from "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import { setStorageAccount } from "../../../src/managed/account-storage";
import { ManagedApiError } from "../../../src/managed/client";
import type { SceneAdapter } from "../../../src/story-player/adapter";
import { mountExplore } from "../../../src/story-player/explore/explore";
import type {
  FollowUpDraftValue,
  SaveFollowUp,
} from "../../../src/story-player/follow-up/follow-up-action";
import type { ReadableScene } from "../../../src/story-player/manifest";
import { createStubFactory } from "../stub-adapter";
import { followUpInfo, followUpPilot } from "./pilot";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
setStorageAccount({ tenantId: "tenant-1", id: "a" });

const manifest = followUpPilot();
const created: FollowUpDraftValue[] = [];
let refuse = params.get("refuse");
let opened: string | null = null;

const save: SaveFollowUp = async (draft) => {
  if (refuse === "busy")
    throw new ManagedApiError(
      503,
      "service-unavailable",
      "Atlas is busy. Try again.",
    );
  if (refuse)
    throw new ManagedApiError(
      403,
      "forbidden",
      "You cannot create documents here.",
    );
  created.push(draft);
  const id = `00000000-0000-4000-8000-${String(created.length).padStart(12, "0")}`;
  return {
    open() {
      opened = id;
      document.documentElement.dataset.opened = id;
    },
  };
};

const stubs = createStubFactory({
  capabilities: { beats: false, native: false, frame: false, media: false },
});
function card(scene: ReadableScene): SceneAdapter {
  const stub = stubs.adapterFor(scene);
  return {
    ...stub,
    render(container) {
      void stub.render(container);
      container.replaceChildren();
      const box = document.createElement("div");
      box.className =
        "grid size-full place-items-center bg-card p-6 text-center text-card-foreground";
      const heading = document.createElement("p");
      heading.className = "text-title break-words";
      heading.textContent = scene.title;
      box.append(heading);
      container.append(box);
    },
    accessibleDescription: () => `${scene.type}: ${scene.title}`,
  };
}

const root = document.getElementById("root")!;
const harness = {
  created: () => created.slice(),
  opened: () => opened,
  allow() {
    refuse = null;
  },
  coverage: () => [] as readonly unknown[],
  idle: () => Promise.resolve(),
  manifest: () => manifest,
};

root.className = "h-dvh";
const mounted = mountExplore(root, {
  manifest,
  persist: false,
  info: followUpInfo,
  adapterFor: (scene) => card(scene),
  saveFollowUp: save,
});
Object.assign(harness, {
  coverage: () => mounted.session.coverage(),
  idle: () => mounted.session.idle(),
  session: mounted.session,
});

Object.assign(window, { followUpHarness: harness });
document.documentElement.dataset.harness = "ready";
