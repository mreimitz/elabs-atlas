/**
 * DG-550: the style profiles a diagram draws under a theme's diagram look. Each profile takes
 * its lens's look (`diagram.technical`, `diagram.visual`), merged over it key by key
 * (src/spec/theme-diagram-look.mjs); a merged profile that fails the profile contract keeps the
 * shipped one. Without a look the profiles are returned as they are, so nothing changes.
 */
import { applyDiagramLook } from "../spec/theme-diagram-look.mjs";
import type { DiagramLooks } from "../spec/theme-diagram-look.mjs";
import { profileIssues } from "./profile-schema";
import type { StyleProfile } from "./types";

type Profiles = ReadonlyMap<string, StyleProfile>;
const cache = new WeakMap<object, WeakMap<Profiles, Profiles>>();

export function profilesWithLook(
  profiles: Profiles,
  look: Readonly<DiagramLooks> | null | undefined,
): Profiles {
  if (!look || (!look.technical && !look.visual)) return profiles;
  let byProfiles = cache.get(look);
  const hit = byProfiles?.get(profiles);
  if (hit) return hit;
  const out = new Map<string, StyleProfile>();
  for (const [id, profile] of profiles) {
    const merged = applyDiagramLook(profile, look[profile.lens]);
    out.set(
      id,
      merged !== profile && !profileIssues(merged).length ? merged : profile,
    );
  }
  if (!byProfiles) cache.set(look, (byProfiles = new WeakMap()));
  byProfiles.set(profiles, out);
  return out;
}
