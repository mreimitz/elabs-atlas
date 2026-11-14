/**
 * DG-292 Explore fixtures, in the DG-288 manifest shape the controller reads.
 *
 * `pilotManifest()`: a small pilot with every case the item's criteria name: a default route
 * and a second named route, a shared section instance (with a detail), nested Explore detours
 * (overview > architecture > security), a Go to, an unframeable demo, a video without a source,
 * a restricted and a withdrawn scene on the route, presenter notes on every readable scene (the
 * session must drop them), and an off-route appendix.
 *
 * `stressManifest()`: the RS-26 study 8 synthetic story (40 scenes, 46 instances, 3 routes)
 * converted to the manifest shape: owned sections flattened, linked instances keyed `l1-1`,
 * `l2`, ...; `long` lengthens every title for the wrapping checks.
 */
import synthetic from "../../fixtures/stories/synthetic-large-story.json";
import type { StoryManifest } from "../../../src/story-player/manifest";
import type { ExploreStoryInfo } from "../../../src/story-player/explore/explore-model";

/** The author's fallback of the restricted and the withdrawn route stop. */
export const PLACEHOLDER_FALLBACK =
  "The pricing details are shared in the meeting.";

export const NOTE_MARK = "PRESENTER-NOTE";

const source = { documentId: "pilot", revisionId: "pilot-r1" } as const;
const show = ["show"] as const;

type Draft = {
  id: string;
  type: string;
  title: string;
  explanation?: string;
  fallback?: string;
};

function scene(draft: Draft) {
  return {
    status: "ok",
    capabilities: show,
    ...source,
    notes: `${NOTE_MARK} for ${draft.id}: say this only when presenting.`,
    ...draft,
  };
}

export function pilotManifest(): StoryManifest {
  const scenes = [
    scene({
      id: "s-open",
      type: "slide",
      title: "Why decisions wait for data",
      explanation:
        "Teams wait days for numbers they need in minutes. This story shows where the time goes.",
    }),
    scene({
      id: "s-overview",
      type: "diagram",
      title: "Platform overview",
      explanation:
        "Sources feed one engine; apps read from it. Two optional detours explain the parts.",
    }),
    scene({
      id: "s-arch",
      type: "diagram",
      title: "Architecture",
      explanation: "The engine sits between the sources and every app.",
    }),
    scene({
      id: "s-security",
      type: "slide",
      title: "Security detail",
      explanation: "Every read is checked against the reader's access.",
    }),
    scene({
      id: "s-engine",
      type: "illustration",
      title: "How the engine works",
      explanation: "The engine keeps every association in memory.",
    }),
    scene({
      id: "in-gov/s-why",
      type: "slide",
      title: "Why governance",
      explanation: "Governed numbers are numbers people trust.",
    }),
    scene({
      id: "in-gov/s-how",
      type: "slide",
      title: "How governance works",
      explanation: "Owners approve each shared metric once.",
    }),
    scene({
      id: "in-gov/s-audit",
      type: "slide",
      title: "Audit trail",
      explanation: "Every approval is recorded.",
    }),
    scene({
      id: "s-demo",
      type: "demo",
      title: "Partner portal",
      explanation: "The partner portal lists open requests.",
      fallback: "The portal lists every open request with its owner.",
    }),
    scene({
      id: "s-video",
      type: "video",
      title: "Checkout walkthrough",
      explanation: "A short walkthrough of the checkout.",
      fallback: "The walkthrough shows the checkout in three steps.",
    }),
    // The same author fallback on both: their panels must then be identical (DG-288).
    { id: "s-locked", status: "restricted", fallback: PLACEHOLDER_FALLBACK },
    { id: "s-gone", status: "withdrawn", fallback: PLACEHOLDER_FALLBACK },
    scene({
      id: "s-next",
      type: "slide",
      title: "What to do next",
      explanation: "Pick one decision that waits for data and time it.",
    }),
    scene({
      id: "s-appendix",
      type: "slide",
      title: "Appendix: numbers",
      explanation: "The measurements behind the story.",
    }),
  ];
  return {
    story: "pilot",
    title: "From data to decisions",
    revisionId: "pilot-r1",
    resolvedAt: "2026-11-06T00:00:00.000Z",
    scenes,
    sections: [
      {
        id: "in-gov",
        status: "ok",
        title: "Governance essentials",
        parent: null,
        scenes: ["in-gov/s-why", "in-gov/s-how"],
        details: ["in-gov/s-audit"],
        complete: "s-demo",
        documentId: "govlib",
        revisionId: "govlib-r1",
      },
    ],
    routes: [
      {
        id: "rt-main",
        title: "Main story",
        default: true,
        stops: [
          "s-open",
          "s-overview",
          "in-gov",
          "s-demo",
          "s-video",
          "s-locked",
          "s-gone",
          "s-next",
        ],
      },
      {
        id: "rt-tech",
        title: "Technical deep dive",
        default: false,
        stops: ["s-overview", "s-arch", "s-security", "s-next"],
      },
    ],
    connections: [
      {
        id: "cn-arch",
        from: "s-overview",
        to: "s-arch",
        meaning: "explore",
        label: "Explore the architecture",
        via: null,
      },
      {
        id: "cn-engine",
        from: "s-overview",
        to: "s-engine",
        meaning: "explore",
        label: "How the engine works",
        via: null,
      },
      {
        id: "cn-security",
        from: "s-arch",
        to: "s-security",
        meaning: "explore",
        label: "Security detail",
        via: null,
      },
      {
        id: "cn-appendix",
        from: "s-security",
        to: "s-appendix",
        meaning: "goto",
        label: "See the numbers",
        via: null,
      },
      {
        id: "in-gov/cn-audit",
        from: "in-gov/s-how",
        to: "in-gov/s-audit",
        meaning: "explore",
        label: "Look at the audit trail",
        via: "in-gov",
      },
    ],
    diagnostics: [],
  } as unknown as StoryManifest;
}

/** The pilot with `s-arch` revoked (the DG-288 placeholder shape). */
export function revokedPilot(): StoryManifest {
  const base = pilotManifest();
  return {
    ...base,
    scenes: base.scenes.map((s) =>
      s.id === "s-arch"
        ? { id: "s-arch", status: "restricted", fallback: "" }
        : s,
    ),
  } as unknown as StoryManifest;
}

export const pilotInfo: ExploreStoryInfo = {
  promise:
    "In ten minutes you will see where decisions wait for data, and one change that removes the wait.",
  routes: {
    "rt-main": {
      audience: "business leads",
      takeaway: "Decisions wait on data handling, not on analysis.",
      nextAction: { label: "Book a data review", href: "/help/data-review" },
    },
    "rt-tech": {
      audience: "architects",
      takeaway: "One governed engine serves every app.",
      nextAction: { label: "Read the architecture guide" },
    },
  },
  estimates: {
    "s-open": 1,
    "s-overview": 2,
    "in-gov/s-why": 1,
    "in-gov/s-how": 1,
    "s-demo": 2,
    "s-video": 2,
    "s-next": 1,
    "s-arch": 2,
    "s-security": 1,
  },
};

/** Authored entries (the host's DG-290 entry states): the demo's address; no video source. */
export const pilotEntries: Record<string, Record<string, string>> = {
  "s-demo": { ref: "https://portal.example.com/requests" },
  "s-video": {},
};

const LONG =
  ": a deliberately long title that keeps going so the opening, the map and the panel must wrap it on a phone";

/** The synthetic 40-scene story as a manifest (study 8's representative story). */
export function stressManifest(long = false): {
  manifest: StoryManifest;
  info: ExploreStoryInfo;
} {
  type Section = {
    id: string;
    kind: string;
    parent: string | null;
    scenes: string[];
  };
  const sections = synthetic.sections as Section[];
  const linked = sections.filter((s) => s.kind === "linked");
  const instanceKey = (id: string) => id.toLowerCase().replace("@", "-");
  const keyOf = (raw: string) => {
    const [owner, id] = raw.split("/");
    const section = sections.find((s) => s.id === owner);
    return section?.kind === "linked" ? `${instanceKey(owner)}/${id}` : id;
  };
  const instanceOf = (raw: string) => {
    const [owner] = raw.split("/");
    const section = sections.find((s) => s.id === owner);
    return section?.kind === "linked" ? instanceKey(owner) : null;
  };
  const byId = new Map(
    (
      synthetic.scenes as {
        id: string;
        type: string;
        title: string;
        explanation?: string;
      }[]
    ).map((s) => [s.id, s]),
  );
  const title = (t: string) => (long ? `${t}${LONG}` : t);
  const keys: string[] = [];
  for (const s of sections)
    for (const id of s.scenes)
      keys.push(s.kind === "linked" ? `${instanceKey(s.id)}/${id}` : id);
  const scenes = [...new Set(keys)].map((key) => {
    const raw = byId.get(key.split("/").pop() as string)!;
    return {
      id: key,
      status: "ok",
      type: raw.type === "document" ? "document-excerpt" : raw.type,
      title: title(raw.title),
      explanation: raw.explanation,
      capabilities: show,
      ...source,
    };
  });
  const stopsOf = (stops: string[]) => {
    const out: string[] = [];
    for (const stop of stops) {
      const inst = instanceOf(stop);
      const key = inst ?? keyOf(stop);
      if (out[out.length - 1] !== key) out.push(key);
    }
    return out;
  };
  const routes = (
    synthetic.routes as {
      id: string;
      name: string;
      default?: boolean;
      stops: string[];
    }[]
  ).map((r) => ({
    id: r.id,
    title: title(r.name),
    default: Boolean(r.default),
    stops: stopsOf(r.stops),
  }));
  const full = routes.find((r) => r.default)!.stops;
  const connections = (
    synthetic.connections as { from: string; to: string; meaning: string }[]
  )
    .filter((c) => c.meaning !== "continue")
    .map((c, n) => ({
      id: `cn-${n}`,
      from: keyOf(c.from),
      to: keyOf(c.to),
      meaning: c.meaning,
      label: title(
        `${c.meaning === "goto" ? "Go to" : "Explore"} ${byId.get(c.to.split("/")[1])?.title ?? c.to}`,
      ),
      via: instanceOf(c.from),
    }));
  const manifest = {
    story: "stress",
    title: title("A large synthetic story"),
    revisionId: "stress-r1",
    resolvedAt: "2026-11-06T00:00:00.000Z",
    scenes,
    sections: linked.map((s) => {
      const key = instanceKey(s.id);
      const at = full.indexOf(key);
      return {
        id: key,
        status: "ok",
        title: title(`Shared section ${s.id}`),
        parent: null,
        scenes: s.scenes.map((id) => `${key}/${id}`),
        details: [],
        complete: at >= 0 ? (full[at + 1] ?? null) : null,
        ...source,
      };
    }),
    routes,
    connections,
    diagnostics: [],
  } as unknown as StoryManifest;
  const estimates: Record<string, number> = {};
  for (const s of scenes) estimates[s.id] = 1;
  return {
    manifest,
    info: {
      promise: title("Forty scenes, three routes and seven shared sections"),
      routes: Object.fromEntries(
        routes.map((r) => [
          r.id,
          { audience: "everyone", takeaway: title(`End of ${r.title}`) },
        ]),
      ),
      estimates,
    },
  };
}
