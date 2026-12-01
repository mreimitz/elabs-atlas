/**
 * DG-401 slice C2: the setup wizard's client of the setup routes (`/api/setup/*`,
 * `schema/managed-api.v1.json`). Every refusal of the server is one 404 (setup closed, no
 * session, a wrong token); a 422 (or the 409 of a typed administrator under a sign-in without
 * passwords) carries a plain reason the wizard shows.
 *
 * The test sign-in runs in a window of its own, so the wizard keeps what was typed. The window
 * is opened inside the click (a browser blocks one opened later), the server's answer then
 * sends it to the provider, and the provider sends it back to `/setup` (the server's
 * callback, `setupCallback`). That page sees it is the sign-in window (`isSignInWindow`), tells
 * the wizard over a BroadcastChannel and closes itself. The wizard then reads the answer from
 * the state (`signInTest`). The window is recognized by a marker in localStorage that only its
 * opener also holds in sessionStorage: a provider's opener-isolation header may cut
 * `window.opener`, but not same-origin storage.
 */
import {
  SetupEndedError,
  SetupRefusedError,
  type MailDraft,
  type OrganizationDraft,
  type ProbeResult,
  type SetupApi,
  type SetupState,
  type SetupTypedAdministrator,
  type SignInDraft,
  type TokenAnswer,
} from "./setup-fixtures";
import { SETUP_LABELS } from "./setup-labels";

const CHANNEL = "atlas-setup";
const PENDING_KEY = "atlas-setup-sign-in";
/** A marker older than the server's test lifetime is stale. */
const PENDING_MS = 15 * 60 * 1000;
const WINDOW_NAME = "atlas-setup-sign-in";
const WINDOW_FEATURES = "popup,width=520,height=680";

/** What the browser offers; a test passes its own. */
export interface SetupApiEnvironment {
  readonly fetch: typeof fetch;
  readonly open: (url: string, name: string, features: string) => Window | null;
  readonly localStorage: Storage;
  readonly sessionStorage: Storage;
  readonly channel: (name: string) => BroadcastChannel;
  readonly now: () => number;
  readonly nonce: () => string;
}

function browserEnvironment(): SetupApiEnvironment {
  return {
    fetch: (...args) => fetch(...args),
    open: (url, name, features) => window.open(url, name, features),
    localStorage: window.localStorage,
    sessionStorage: window.sessionStorage,
    channel: (name) => new BroadcastChannel(name),
    now: () => Date.now(),
    nonce: () => crypto.randomUUID(),
  };
}

async function reasonOf(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body.error === "string" && body.error) return body.error;
  } catch {
    // No JSON: the plain fallback below.
  }
  return "Atlas did not accept this. Check the values and try again.";
}

export function createSetupApi(
  environment: SetupApiEnvironment = browserEnvironment(),
): SetupApi {
  const { fetch: request } = environment;
  /** One setup route; a 404 ends the session, a 422 is a plain refusal. */
  async function call<T>(
    method: "GET" | "POST" | "PUT",
    path: string,
    body?: unknown,
  ): Promise<T> {
    const response = await request(`/api/setup/${path}`, {
      method,
      credentials: "same-origin",
      headers:
        body === undefined
          ? { Accept: "application/json" }
          : { Accept: "application/json", "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (response.status === 404) throw new SetupEndedError();
    // 409: a typed first administrator under a sign-in that has no passwords.
    if (response.status === 422 || response.status === 409)
      throw new SetupRefusedError(await reasonOf(response));
    if (!response.ok)
      throw new Error(
        `Atlas answered ${response.status}. Check that it is running and try again.`,
      );
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  // The newest test's waiter; a new test abandons the one before it.
  let abandon: (() => void) | null = null;

  /** Waits for the sign-in window to report its return, then reads the answer. */
  function awaitReturn(nonce: string): Promise<ProbeResult> {
    return new Promise((resolve, reject) => {
      const channel = environment.channel(CHANNEL);
      const stop = () => {
        channel.close();
        if (abandon === cancel) abandon = null;
      };
      const cancel = () => {
        stop();
        reject(new DOMException("A newer test sign-in started.", "AbortError"));
      };
      abandon = cancel;
      channel.onmessage = (event: MessageEvent) => {
        const data = event.data as { type?: unknown; nonce?: unknown } | null;
        if (data?.type !== "sign-in-returned" || data.nonce !== nonce) return;
        stop();
        call<SetupState>("GET", "state").then((state) => {
          resolve(
            state.signInTest ?? {
              kind: "failure",
              message:
                "The test sign-in could not be finished. Start the test again.",
            },
          );
        }, reject);
      };
    });
  }

  return {
    async submitToken(token): Promise<TokenAnswer> {
      try {
        await call<void>("POST", "token", { token });
        return "accepted";
      } catch (error) {
        if (error instanceof SetupEndedError) return "refused";
        throw error;
      }
    },
    async state() {
      try {
        return await call<SetupState>("GET", "state");
      } catch (error) {
        if (error instanceof SetupEndedError) return null;
        throw error;
      }
    },
    saveOrganization: (draft: OrganizationDraft) =>
      call<SetupState>("PUT", "organization", draft),
    async testSignIn(draft: SignInDraft): Promise<ProbeResult> {
      abandon?.();
      // Opened inside the click, before any await; the address follows the server's answer.
      const popup = environment.open("", WINDOW_NAME, WINDOW_FEATURES);
      if (!popup)
        return { kind: "failure", message: SETUP_LABELS.signIn.popupBlocked };
      const nonce = environment.nonce();
      environment.localStorage.setItem(
        PENDING_KEY,
        JSON.stringify({ nonce, at: environment.now() }),
      );
      // After the window opened, so the window does not inherit it.
      environment.sessionStorage.setItem(PENDING_KEY, nonce);
      // No provider window will return: drop the marker, or another tab
      // opening /setup would take itself for that window and close.
      const forget = () => {
        environment.localStorage.removeItem(PENDING_KEY);
        environment.sessionStorage.removeItem(PENDING_KEY);
      };
      let answer: { result?: ProbeResult; authorizationUrl?: string };
      try {
        answer = await call("POST", "sign-in/test", { draft });
      } catch (error) {
        forget();
        popup.close();
        throw error;
      }
      if (answer.result) {
        forget();
        popup.close();
        return answer.result;
      }
      const returned = awaitReturn(nonce);
      popup.location.href = answer.authorizationUrl!;
      return returned;
    },
    saveSignIn: (draft: SignInDraft) =>
      call<SetupState>("PUT", "sign-in", { draft }),
    async sendTestMessage(draft: MailDraft, to: string) {
      const { result } = await call<{ result: ProbeResult }>(
        "POST",
        "mail/test",
        { draft, to },
      );
      return result;
    },
    saveMail: (draft: MailDraft) => call<SetupState>("PUT", "mail", { draft }),
    async complete(administrator?: SetupTypedAdministrator) {
      await call<{ restart: boolean }>(
        "POST",
        "complete",
        administrator ? { administrator } : {},
      );
    },
  };
}

/**
 * Whether this page is the test sign-in's window back from the provider. If so it tells the
 * wizard (the marker's nonce), drops the marker and returns true; the caller shows a short
 * note and the window closes itself.
 */
export function reportSignInReturn(
  environment: Pick<
    SetupApiEnvironment,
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
  // The wizard's own tab holds the same nonce: it is not the sign-in window.
  if (environment.sessionStorage.getItem(PENDING_KEY) === pending.nonce)
    return false;
  environment.localStorage.removeItem(PENDING_KEY);
  const channel = environment.channel(CHANNEL);
  channel.postMessage({ type: "sign-in-returned", nonce: pending.nonce });
  channel.close();
  return true;
}
