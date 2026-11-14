/**
 * The signed-in person's profile: the name and picture they chose in Settings → Personal →
 * Profile. Held in memory; the server (`/api/me/profile`, `/api/me/avatar`) is the record. The
 * sidebar footer and the Home welcome read it, so a change shows at once without a reload; until
 * it is loaded they fall back to the session's name and initials.
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../../state/create-store";

export interface Profile {
  /** The name shown everywhere: the person's own where they may choose one, else the directory's. */
  displayName: string;
  directoryName: string;
  /** False where the identity provider owns the name (Azure): shown, never edited. */
  nameEditable: boolean;
  avatarUrl: string | null;
}

export interface ProfileState {
  status: "idle" | "loading" | "ready" | "unavailable";
  profile: Profile | null;
}

export const profileStore = createStore<ProfileState>({
  status: "idle",
  profile: null,
});

export function useProfile(): Profile | null {
  return useSyncExternalStore(
    profileStore.subscribe,
    () => profileStore.get().profile,
    () => profileStore.get().profile,
  );
}

/** The refused-or-failed message for the person; never a raw server string. */
export const PROFILE_ERRORS = {
  generic: "Your profile could not be saved. Try again.",
  name: "Enter a name of 1 to 128 characters, without line breaks or < >.",
  nameLocked:
    "Your name comes from your directory account and cannot be changed here.",
  imageType: "Choose a PNG, JPEG or WebP picture.",
  imageSize: "Choose a picture of 512 KB or less.",
  network: "Atlas could not be reached. Check your connection and try again.",
} as const;

export const AVATAR_MAX_BYTES = 512 * 1024;
export const AVATAR_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

export function parseProfile(value: unknown): Profile {
  const v = value as Record<string, unknown> | null;
  if (
    !v ||
    typeof v !== "object" ||
    typeof v.displayName !== "string" ||
    typeof v.directoryName !== "string" ||
    typeof v.nameEditable !== "boolean" ||
    !(v.avatarUrl === null || typeof v.avatarUrl === "string") ||
    (typeof v.avatarUrl === "string" &&
      !v.avatarUrl.startsWith("/api/avatars/"))
  )
    throw new Error("invalid-profile");
  return {
    displayName: v.displayName,
    directoryName: v.directoryName,
    nameEditable: v.nameEditable,
    avatarUrl: v.avatarUrl,
  };
}

export class ProfileError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ProfileError";
  }
}

let csrf: Promise<string> | null = null;

async function request(
  method: "GET" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
  retry = true,
): Promise<Response> {
  let response: Response;
  try {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (method !== "GET") {
      csrf ??= fetch("/api/auth/csrf", {
        cache: "no-store",
        credentials: "same-origin",
        headers,
      })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error("csrf"))))
        .then((v: { csrfToken?: string; token?: string }) => {
          const token = v.csrfToken ?? v.token;
          if (typeof token !== "string") throw new Error("csrf");
          return token;
        })
        .catch((error: unknown) => {
          csrf = null;
          throw error;
        });
      headers["X-CSRF-Token"] = await csrf;
      if (body !== undefined) headers["Content-Type"] = "application/json";
    }
    response = await fetch(path, {
      method,
      cache: "no-store",
      credentials: "same-origin",
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new ProfileError(0, PROFILE_ERRORS.network);
  }
  if (response.ok) return response;
  const detail = (await response.json().catch(() => null)) as {
    code?: string;
  } | null;
  if (detail?.code === "csrf-invalid" && retry) {
    csrf = null;
    return request(method, path, body, false);
  }
  throw new ProfileError(
    response.status,
    response.status === 403
      ? PROFILE_ERRORS.nameLocked
      : response.status === 400
        ? PROFILE_ERRORS.name
        : PROFILE_ERRORS.generic,
  );
}

const apply = async (response: Response): Promise<Profile> => {
  const profile = parseProfile(await response.json());
  profileStore.set({ status: "ready", profile });
  return profile;
};

export const profileActions = {
  /** Reads the profile once per page, or again when `force`. A server without it is `unavailable`. */
  async load(force = false): Promise<void> {
    const { status } = profileStore.get();
    if (!force && status !== "idle") return;
    profileStore.set({ status: "loading" });
    try {
      await apply(await request("GET", "/api/me/profile"));
    } catch {
      profileStore.set({
        status: profileStore.get().profile ? "ready" : "unavailable",
      });
    }
  },
  async saveName(displayName: string): Promise<Profile> {
    return apply(await request("PUT", "/api/me/profile", { displayName }));
  },
  async uploadAvatar(file: File): Promise<Profile> {
    if (!(AVATAR_TYPES as readonly string[]).includes(file.type))
      throw new ProfileError(0, PROFILE_ERRORS.imageType);
    if (file.size > AVATAR_MAX_BYTES)
      throw new ProfileError(0, PROFILE_ERRORS.imageSize);
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000)
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return apply(
      await request("PUT", "/api/me/avatar", { data: btoa(binary) }),
    );
  },
  async removeAvatar(): Promise<Profile> {
    return apply(await request("DELETE", "/api/me/avatar"));
  },
  reset(): void {
    csrf = null;
    profileStore.set({ status: "idle", profile: null });
  },
};
