/**
 * DG-399 D7b (criterion 6, owner decision 2026-12-01): the client of Settings → Administration
 * → Sign-in, where a platform administrator changes the enterprise single sign-on settings
 * after setup (`/api/v1/admin/sign-in`, `schema/managed-api.v1.json`: SignInSettings,
 * SignInSettingsRequest, SignInSettingsSaved). Anyone else gets 404 from every route.
 *
 * - `read()`: the settings, each field with its source (a field an environment key fixes names
 *   the key), the client secret as "" with `secretSet`, whether they can be changed here and
 *   the last test sign-in's result.
 * - `test(sso)`: a test sign-in with these values. As in the setup wizard (`setup-api.ts`), it
 *   runs in a window of its own, so the page keeps what was typed (a new client secret
 *   included, which the save then needs again). The window is opened inside the click, the
 *   server's answer sends it to the provider, and the provider sends it back to
 *   `SIGN_IN_TEST_RETURN_PATH`. That page sees it is the test's window
 *   (`reportSignInTestReturn`), tells this page over a BroadcastChannel and closes itself;
 *   this page then reads the result (`read().signInTest`). A provider the server cannot reach
 *   answers at once (`{ result }`) and no window stays open. The page never judges the
 *   window by `popup.closed`: a provider that sends Cross-Origin-Opener-Policy cuts the
 *   window off from this page, which then reads it as closed while the sign-in goes on.
 * - `cancelTest()`: the administrator stops waiting (the tab's Cancel). The running test ends
 *   as unfinished; so does one that has not come back within `PENDING_MS`. A return after
 *   that is ignored.
 * - `save(sso)`: `{ settings, restart, changed }`; the stored settings apply when Atlas
 *   restarts.
 *
 * Writes carry the CSRF token (fetched once, refreshed once on `csrf-invalid`); the browser
 * adds the exact `Origin`. The `{error, code, requestId}` envelope becomes a `ManagedApiError`.
 */
import { ManagedApiError } from "../managed/client";
import { parseCsrfToken, parseErrorBody } from "../managed/guards";
import type {
  GroupDecision,
  ProbeResult,
  SettingSource,
  SetupSetting,
  SignInDraft,
  SsoSettings,
} from "../managed/setup/setup-fixtures";

const ROOT = "/api/v1/admin/sign-in";
/** Where the provider sends the test's window back (server `SIGN_IN_TEST_RETURN_PATH`). */
export const SIGN_IN_TEST_RETURN_PATH = "/administration/sign-in-test";
/** The Settings route the return page opens when it is not the test's window. */
export const SIGN_IN_SETTINGS_HASH = "#settings&tab=sign-in";

const CHANNEL = "atlas-admin-sign-in-test";
const PENDING_KEY = "atlas-admin-sign-in-test";
/** A marker older than the server's test lifetime (15 minutes) is stale. */
const PENDING_MS = 15 * 60 * 1000;
const WINDOW_NAME = "atlas-admin-sign-in-test";
const WINDOW_FEATURES = "popup,width=520,height=680";

/** Why the settings cannot be changed here (the server's 409 codes). */
export type SignInSettingsReason = "sso-not-configured" | "settings-not-stored";

/** GET /api/v1/admin/sign-in. */
export interface SignInSettingsView {
  /** The sign-in kind Atlas starts with (`enterprise-sso`, `better-auth`, `entra`, …). */
  readonly provider: string;
  readonly editable: boolean;
  readonly reason?: SignInSettingsReason;
  /** The plain sentence that says why, with `reason`. */
  readonly message?: string;
  /** Null unless Atlas signs people in with enterprise single sign-on. */
  readonly sso: SsoSettings | null;
  /** The last test sign-in's result, or null (none yet, or one pending). */
  readonly signInTest: ProbeResult | null;
}

/** What the page sends: the editable single sign-on fields (SignInSettingsRequest). */
export type SignInSettingsRequest = Partial<SignInDraft["sso"]>;

/** PUT /api/v1/admin/sign-in. */
export interface SignInSettingsSaved {
  readonly settings: SignInSettingsView;
  /** True when something was written: it applies when Atlas restarts. */
  readonly restart: boolean;
  /** The stored keys written (never a value). */
  readonly changed: readonly string[];
}

/** The seam the tab calls; the preview passes its own. */
export interface SignInSettingsClient {
  read(signal?: AbortSignal): Promise<SignInSettingsView>;
  test(sso: SignInSettingsRequest): Promise<ProbeResult>;
  save(sso: SignInSettingsRequest): Promise<SignInSettingsSaved>;
  /** Stops waiting for the running test, which then ends as unfinished. */
  cancelTest(): void;
}

const SSO_FIELDS = [
  "protocol",
  "issuer",
  "clientId",
  "clientSecret",
  "samlEntryPoint",
  "samlIdpCert",
  "samlIdpEntityId",
  "admissionGroups",
  "administratorGroups",
  "groupsClaim",
] as const satisfies readonly (keyof SsoSettings)[];
const REASONS: readonly string[] = [
  "sso-not-configured",
  "settings-not-stored",
];
const DECISIONS: readonly string[] = ["administrator", "member", "refused"];

function invalid(): never {
  throw new ManagedApiError(
    502,
    "invalid-response",
    "Atlas returned an unexpected sign-in settings response.",
  );
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

function source(value: unknown): SettingSource {
  if (!isRecord(value)) return invalid();
  if (value.kind === "stored") return { kind: "stored" };
  if (
    value.kind === "environment" &&
    typeof value.key === "string" &&
    /^[A-Z][A-Z0-9_]{0,127}$/.test(value.key)
  )
    return { kind: "environment", key: value.key };
  return invalid();
}

function setting(value: unknown): SetupSetting<string> {
  if (!isRecord(value) || typeof value.value !== "string") return invalid();
  return {
    value: value.value,
    source: source(value.source),
    ...(value.secret === true ? { secret: true } : {}),
    ...(typeof value.secretSet === "boolean"
      ? { secretSet: value.secretSet }
      : {}),
  };
}

function probeResult(value: unknown): ProbeResult | null {
  if (value === null || value === undefined) return null;
  if (!isRecord(value) || typeof value.message !== "string") return invalid();
  if (value.kind === "success")
    return {
      kind: "success",
      message: value.message,
      ...(typeof value.groups === "string" && DECISIONS.includes(value.groups)
        ? { groups: value.groups as GroupDecision }
        : {}),
    };
  if (value.kind === "failure")
    return {
      kind: "failure",
      message: value.message,
      ...(typeof value.providerCode === "string"
        ? { providerCode: value.providerCode }
        : {}),
    };
  return invalid();
}

/** Reads SignInSettings; anything else is refused. A secret's value is never kept. */
export function parseSignInSettings(value: unknown): SignInSettingsView {
  if (
    !isRecord(value) ||
    typeof value.provider !== "string" ||
    typeof value.editable !== "boolean"
  )
    return invalid();
  let sso: SsoSettings | null = null;
  if (value.sso !== null && value.sso !== undefined) {
    const raw = value.sso;
    if (!isRecord(raw)) return invalid();
    sso = Object.fromEntries(
      SSO_FIELDS.map((field) => [field, setting(raw[field])]),
    ) as unknown as SsoSettings;
    // The server never answers a secret; drop anything that looks like one.
    if (sso.clientSecret.value !== "")
      sso = { ...sso, clientSecret: { ...sso.clientSecret, value: "" } };
  }
  const reason =
    typeof value.reason === "string" && REASONS.includes(value.reason)
      ? (value.reason as SignInSettingsReason)
      : undefined;
  if (!value.editable && !reason) return invalid();
  return {
    provider: value.provider,
    editable: value.editable,
    ...(reason ? { reason } : {}),
    ...(typeof value.message === "string" ? { message: value.message } : {}),
    sso,
    signInTest: probeResult(value.signInTest),
  };
}

function parseSaved(value: unknown): SignInSettingsSaved {
  if (
    !isRecord(value) ||
    typeof value.restart !== "boolean" ||
    !Array.isArray(value.changed) ||
    !value.changed.every((key) => typeof key === "string")
  )
    return invalid();
  return {
    settings: parseSignInSettings(value.settings),
    restart: value.restart,
    changed: value.changed as string[],
  };
}

/** What the browser offers; a test passes its own. */
export interface SignInTestEnvironment {
  readonly fetch: typeof fetch;
  readonly open: (url: string, name: string, features: string) => Window | null;
  readonly localStorage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  readonly sessionStorage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  readonly channel: (
    name: string,
  ) => Pick<BroadcastChannel, "postMessage" | "close" | "onmessage">;
  readonly now: () => number;
  readonly nonce: () => string;
  /** Calls `done` once after `ms`, unless the returned function is called first. */
  readonly after: (ms: number, done: () => void) => () => void;
}

function browserEnvironment(): SignInTestEnvironment {
  return {
    fetch: (...args) => fetch(...args),
    open: (url, name, features) => window.open(url, name, features),
    localStorage: window.localStorage,
    sessionStorage: window.sessionStorage,
    channel: (name) => new BroadcastChannel(name),
    now: () => Date.now(),
    nonce: () => crypto.randomUUID(),
    after: (ms, done) => {
      const id = setTimeout(done, ms);
      return () => clearTimeout(id);
    },
  };
}

/** The plain sentences of the test's own failures. */
export const SIGN_IN_TEST_MESSAGES = {
  popupBlocked:
    "Your browser blocked the sign-in window. Allow pop-ups for this address and test again.",
  unfinished: "The test sign-in could not be finished. Start the test again.",
  done: "Sign-in finished. You can close this window.",
} as const;

export function createSignInSettingsClient(
  environment: Partial<SignInTestEnvironment> = {},
): SignInSettingsClient {
  // Resolved on first use, so creating the client needs no browser.
  let resolved: SignInTestEnvironment | null = null;
  const env = (): SignInTestEnvironment =>
    (resolved ??= { ...browserEnvironment(), ...environment });
  let csrf: string | null = null;

  async function send(path: string, init?: RequestInit): Promise<unknown> {
    let response: Response;
    try {
      response = await (environment.fetch ?? env().fetch)(path, {
        ...init,
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError")
        throw error;
      throw new ManagedApiError(
        0,
        "network",
        "Atlas could not reach the server.",
      );
    }
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const error = parseErrorBody(body);
      throw new ManagedApiError(
        response.status,
        error?.code ?? "service-unavailable",
        error?.error ?? "Atlas could not complete this request.",
        error?.requestId ?? null,
      );
    }
    return body;
  }

  /** A write with the CSRF token, retried once with a fresh token on `csrf-invalid`. */
  async function command(
    path: string,
    method: "POST" | "PUT",
    sso: SignInSettingsRequest,
  ): Promise<unknown> {
    const attempt = async () => {
      csrf ??= parseCsrfToken(await send("/api/auth/csrf"));
      return send(`${ROOT}${path}`, {
        method,
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-CSRF-Token": csrf,
        },
        body: JSON.stringify({ sso }),
      });
    };
    try {
      return await attempt();
    } catch (error) {
      if (error instanceof ManagedApiError && error.code === "csrf-invalid") {
        csrf = null;
        return attempt();
      }
      throw error;
    }
  }

  const read = async (signal?: AbortSignal) =>
    parseSignInSettings(await send(ROOT, { signal }));

  const UNFINISHED: ProbeResult = {
    kind: "failure",
    message: SIGN_IN_TEST_MESSAGES.unfinished,
  };
  // The newest test's waiter; a new test abandons the one before it.
  let abandon: (() => void) | null = null;
  // Ends the newest test's waiter as unfinished.
  let giveUp: (() => void) | null = null;
  // The newest test's number, and the newest one cancelled (before it waits, say).
  let started = 0;
  let cancelled = 0;

  function awaitReturn(
    nonce: string,
    forget: () => void,
  ): Promise<ProbeResult> {
    return new Promise((resolve, reject) => {
      const e = env();
      const channel = e.channel(CHANNEL);
      let settled = false;
      let clearTimer: (() => void) | null = null;
      const stop = () => {
        settled = true;
        clearTimer?.();
        channel.close();
        forget();
        if (abandon === cancel) abandon = null;
        if (giveUp === unfinished) giveUp = null;
      };
      const cancel = () => {
        if (settled) return;
        stop();
        reject(new DOMException("A newer test sign-in started.", "AbortError"));
      };
      const unfinished = () => {
        if (settled) return;
        stop();
        resolve(UNFINISHED);
      };
      abandon = cancel;
      giveUp = unfinished;
      channel.onmessage = (event: MessageEvent) => {
        if (settled) return;
        const data = event.data as { type?: unknown; nonce?: unknown } | null;
        if (data?.type !== "sign-in-test-returned" || data.nonce !== nonce)
          return;
        stop();
        read().then((view) => resolve(view.signInTest ?? UNFINISHED), reject);
      };
      // The window's marker lasts PENDING_MS; the wait does not outlast it.
      clearTimer = e.after(PENDING_MS, unfinished);
    });
  }

  return {
    read,
    async test(sso) {
      abandon?.();
      const mine = ++started;
      const e = env();
      // Opened inside the click, before any await; the address follows the server's answer.
      const popup = e.open("", WINDOW_NAME, WINDOW_FEATURES);
      if (!popup)
        return { kind: "failure", message: SIGN_IN_TEST_MESSAGES.popupBlocked };
      const nonce = e.nonce();
      e.localStorage.setItem(
        PENDING_KEY,
        JSON.stringify({ nonce, at: e.now() }),
      );
      // After the window opened, so the window does not inherit it.
      e.sessionStorage.setItem(PENDING_KEY, nonce);
      // Only this test's marks: a newer test's are left alone.
      const forget = () => {
        if (e.sessionStorage.getItem(PENDING_KEY) === nonce)
          e.sessionStorage.removeItem(PENDING_KEY);
        let held: unknown = null;
        try {
          held = JSON.parse(e.localStorage.getItem(PENDING_KEY) ?? "null");
        } catch {
          held = null;
        }
        if (isRecord(held) && held.nonce === nonce)
          e.localStorage.removeItem(PENDING_KEY);
      };
      // A test cancelled or followed by a newer one while the server answered starts no
      // wait. The window is shared by name: only the newest test may close it.
      const overtaken = () => mine !== started || cancelled === mine;
      const settleOvertaken = (): ProbeResult => {
        forget();
        if (mine === started) popup.close();
        if (cancelled === mine) return UNFINISHED;
        throw new DOMException("A newer test sign-in started.", "AbortError");
      };
      let answer: unknown;
      try {
        answer = await command("/test", "POST", sso);
      } catch (error) {
        if (overtaken()) return settleOvertaken();
        forget();
        popup.close();
        throw error;
      }
      if (overtaken()) return settleOvertaken();
      if (isRecord(answer) && "result" in answer) {
        forget();
        popup.close();
        return (
          probeResult(answer.result) ?? {
            kind: "failure",
            message: SIGN_IN_TEST_MESSAGES.unfinished,
          }
        );
      }
      if (
        !isRecord(answer) ||
        typeof answer.authorizationUrl !== "string" ||
        !/^https?:\/\//.test(answer.authorizationUrl)
      ) {
        forget();
        popup.close();
        return invalid();
      }
      const returned = awaitReturn(nonce, forget);
      popup.location.href = answer.authorizationUrl;
      return returned;
    },
    save: async (sso) => parseSaved(await command("", "PUT", sso)),
    cancelTest() {
      cancelled = started;
      giveUp?.();
    },
  };
}

/**
 * Whether this page is the test sign-in's window back from the provider. If so it tells the
 * Settings page that started it (the marker's nonce), drops the marker and returns true; the
 * caller then closes the window. The page that started the test holds the same nonce in its
 * own sessionStorage, so it never takes itself for the window.
 */
export function reportSignInTestReturn(
  environment: Pick<
    SignInTestEnvironment,
    "localStorage" | "sessionStorage" | "channel" | "now"
  > = browserEnvironment(),
): boolean {
  let pending: { nonce?: unknown; at?: unknown } | null = null;
  try {
    pending = JSON.parse(
      environment.localStorage.getItem(PENDING_KEY) ?? "null",
    );
  } catch {
    pending = null;
  }
  if (
    !pending ||
    typeof pending.nonce !== "string" ||
    typeof pending.at !== "number" ||
    environment.now() - pending.at > PENDING_MS
  )
    return false;
  if (environment.sessionStorage.getItem(PENDING_KEY) === pending.nonce)
    return false;
  environment.localStorage.removeItem(PENDING_KEY);
  const channel = environment.channel(CHANNEL);
  channel.postMessage({ type: "sign-in-test-returned", nonce: pending.nonce });
  channel.close();
  return true;
}

let shared: SignInSettingsClient | null = null;
/** The browser's client, made on first use. */
export function signInSettingsClient(): SignInSettingsClient {
  return (shared ??= createSignInSettingsClient());
}

/**
 * The page at `SIGN_IN_TEST_RETURN_PATH`, before the app renders. The test's window reports
 * to the Settings page that started it, shows a short note and closes itself: true, render
 * nothing else. Any other visit (the window's marker gone, say after 15 minutes) opens
 * Settings on Sign-in instead, which reads the result: false, render the app.
 */
export function takeSignInTestReturn(
  root: HTMLElement | null,
  report: () => boolean = () => reportSignInTestReturn(),
): boolean {
  if (window.location.pathname !== SIGN_IN_TEST_RETURN_PATH) return false;
  if (report()) {
    if (root) {
      const note = document.createElement("p");
      note.dataset.slot = "sign-in-test-returned";
      note.className =
        "grid min-h-dvh place-items-center p-8 text-muted-foreground";
      note.textContent = SIGN_IN_TEST_MESSAGES.done;
      root.replaceChildren(note);
    }
    window.close();
    return true;
  }
  window.history.replaceState(null, "", `/${SIGN_IN_SETTINGS_HASH}`);
  return false;
}
