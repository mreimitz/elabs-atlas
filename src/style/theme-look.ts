/**
 * DG-550: the style profiles a diagram draws under a theme's diagram look. Each profile takes
 * its lens's look (`diagram.technical`, `diagram.visual`), merged over it key by key
 * (src/spec/theme-diagram-look.mjs); a merged profile that fails the profile contract keeps the
 * shipped one. Without a look the profiles are returned as they are, so nothing changes.
 *
 * A theme's look (`{ drawn: true }`, the content theme a diagram draws under) also rides on each
 * merged profile under `THEME_LOOK`: what that look wrote for the profile's lens. A profile that
 * follows the application's theme takes its colours from the application, and its other look
 * fields (radius, widths, weights, icons, markers) from this record (profile-paint.ts
 * `profileShape`), so a field no theme wrote draws as it always has. A symbol key: spreading a
 * profile keeps it, and no JSON (a published snapshot, a schema check) sees it.
 */
import {
  applyDiagramLook,
  cleanDiagramLook,
} from "../spec/theme-diagram-look.mjs";
import type { DiagramLook, DiagramLooks } from "../spec/theme-diagram-look.mjs";
import { profileIssues } from "./profile-schema";
import type { StyleProfile } from "./types";

type Profiles = ReadonlyMap<string, StyleProfile>;
/** The look a theme wrote for a profile's lens, on a profile it was merged into. */
export const THEME_LOOK: unique symbol = Symbol("atlas.themeLook");
export type ThemeLookProfile = StyleProfile & {
  readonly [THEME_LOOK]?: Readonly<DiagramLook>;
};
const caches = {
  plain: new WeakMap<object, WeakMap<Profiles, Profiles>>(),
  drawn: new WeakMap<object, WeakMap<Profiles, Profiles>>(),
};

export function profilesWithLook(
  profiles: Profiles,
  look: Readonly<DiagramLooks> | null | undefined,
  { drawn = false }: { drawn?: boolean } = {},
): Profiles {
  if (!look || (!look.technical && !look.visual)) return profiles;
  const cache = drawn ? caches.drawn : caches.plain;
  let byProfiles = cache.get(look);
  const hit = byProfiles?.get(profiles);
  if (hit) return hit;
  const out = new Map<string, StyleProfile>();
  for (const [id, profile] of profiles) {
    const merged = applyDiagramLook(profile, look[profile.lens]);
    const kept = merged !== profile && !profileIssues(merged).length;
    const own = kept && drawn ? cleanDiagramLook(look[profile.lens]) : null;
    out.set(
      id,
      !kept
        ? profile
        : own
          ? ({ ...merged, [THEME_LOOK]: own } as ThemeLookProfile)
          : merged,
    );
  }
  if (!byProfiles) cache.set(look, (byProfiles = new WeakMap()));
  byProfiles.set(profiles, out);
  return out;
}
