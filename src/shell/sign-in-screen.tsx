import { organizationName } from "../pack/wording";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Clock, Info } from "lucide-react";
import {
  Alert,
  AlertDescription,
  Button,
  Heading,
  Text,
} from "@elabs-ai/components-ui";
import {
  getSession,
  isAuthenticationRequired,
  isLocalModeRemoved,
  loginUrl,
} from "../managed/session-api";
import type { AtlasSession } from "../managed/session-api";
import { setManagedRoutes, toHash } from "../routes/use-hash";
import { setCatalogLive, setCatalogSession } from "../catalog/catalog-source";
import {
  currentStorageAccount,
  setStorageAccount,
} from "../managed/account-storage";
import {
  armSessionEnd,
  beginSignInMove,
  onSessionEnded,
  sessionEnded,
  watchFetch,
} from "../managed/session-end";
import {
  discardOtherAccounts,
  keptEditStorage,
} from "../managed/editing/kept-edits";
import {
  SignInMethodsProvider,
  signInMethods,
  type SignInMethods,
} from "../managed/sign-in/sign-in-methods";
import {
  isPersonalSignInPath,
  signInStateFrom,
} from "../managed/sign-in/personal-sign-in";
import { PersonalSignInPage } from "../managed/sign-in/personal-sign-in-page";
import { SIGN_IN_PANEL, SignInFrame } from "./sign-in-frame";

/**
 * Why the last browser sign-in did not end in a session (DG-72): the managed server's sign-in
 * callback sends the browser back to `/#signin-refused` when the person may not use Atlas
 * (suspended, not eligible, or any other refusal) and to `/#signin-unavailable` when it could
 * not decide (identity provider or directory unreachable). The hash names no reason, and
 * neither does the screen. `local-mode-removed` comes from the gate itself, never from a
 * hash: the server answered the removed local mode's version 1 session (DG-113). With
 * personal sign-in (DG-397) a Google sign-in whose email address already signs in another way
 * comes back to `/#signin-method-taken`, and a personal sign-in that reached the server after
 * its attempt ended (no login cookie any more) to `/#signin-expired`.
 */
export type SignInNotice =
  "refused" | "unavailable" | "method-taken" | "expired" | "local-mode-removed";

type CallbackNotice = Exclude<SignInNotice, "local-mode-removed">;

/** The exact hashes the sign-in callback redirects to. */
export const SIGN_IN_NOTICE_HASHES: Readonly<Record<CallbackNotice, string>> = {
  refused: "#signin-refused",
  unavailable: "#signin-unavailable",
  "method-taken": "#signin-method-taken",
  expired: "#signin-expired",
};

export const SIGN_IN_LABELS = {
  eyebrow: "Architecture workspace",
  title: "Sign in to Atlas",
  body: `This Atlas workspace is available to signed-in ${organizationName} colleagues. You will be sent to Microsoft to sign in, then brought back here.`,
  action: `Sign in with your ${organizationName} account`,
  tryAgain: "Try again",
  redirecting: "Opening Microsoft sign-in…",
  hint: "If the sign-in page does not open or shows an error, sign-in may be unavailable. Try again later or contact your Atlas administrator.",
  checking: "Checking your session…",
  panelTitle: SIGN_IN_PANEL.title,
  panelBody: SIGN_IN_PANEL.body,
  /**
   * A deployment with personal sign-in (DG-397, identity kind `better-auth`): the person signs
   * in on Atlas's own sign-in page, never at an organization's provider.
   */
  personal: {
    body: "Sign in with your Atlas account to open this workspace.",
    action: "Sign in",
    redirecting: "Opening sign-in…",
    hint: "If the sign-in page does not open, try again later or contact your Atlas administrator.",
  },
  notices: {
    refused:
      "Your account can’t use Atlas right now. Contact your Atlas administrator.",
    unavailable:
      "Sign-in is temporarily unavailable. Try again in a few minutes.",
    "method-taken":
      "This email address already signs in to Atlas another way. Sign in with that method.",
    expired: "This sign-in took too long. Start again.",
    "local-mode-removed":
      "This server runs Atlas’s old file-based local mode, which has been removed. Start hosted Atlas with pnpm dev and open the address it prints.",
  } satisfies Record<SignInNotice, string>,
} as const;

/** The notice a hash carries: only the exact callback hashes count. */
export function signInNoticeFrom(hash: string): SignInNotice | null {
  for (const notice of Object.keys(SIGN_IN_NOTICE_HASHES) as CallbackNotice[])
    if (hash === SIGN_IN_NOTICE_HASHES[notice]) return notice;
  return null;
}

/**
 * Drops the notice hash from the address without a navigation or `hashchange`: a reload, a
 * bookmark or a later sign-in (whose return path is the current address) never shows it again.
 */
export function clearSignInNotice(
  location: Pick<Location, "pathname" | "search" | "hash"> = window.location,
  history: Pick<History, "replaceState" | "state"> = window.history,
): void {
  if (signInNoticeFrom(location.hash) === null) return;
  history.replaceState(
    history.state,
    "",
    `${location.pathname}${location.search}`,
  );
}

function goToLogin() {
  // DG-278: after a session ended, the unsaved text is kept; this planned move asks nothing.
  beginSignInMove();
  window.location.assign(loginUrl());
}

/**
 * The anonymous managed-host screen: one explicit click, never an automatic redirect. After a
 * refused or unavailable sign-in it says so calmly, without any reason, and its one button
 * becomes "Try again" (the same single click to `/api/auth/login`). The notice comes from the
 * gate; the hash that carried it is cleared once the screen shows it. With personal sign-in
 * (`methods`, DG-397) the words name Atlas's own sign-in page, not the organization's provider;
 * there the gate shows this screen only with a notice and otherwise goes straight to the sign-in
 * form (`opensPersonalSignIn`).
 */
export function SignInScreen({
  onSignIn = goToLogin,
  notice = null,
  methods = null,
}: {
  onSignIn?: () => void;
  notice?: SignInNotice | null;
  /** The deployment's personal sign-in methods; `null` for organization sign-in. */
  methods?: SignInMethods | null;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const noticeId = useId();
  const [pending, setPending] = useState(false);
  useEffect(() => {
    button.current?.focus();
  }, []);
  // Shown: the address no longer carries it (see `clearSignInNotice`).
  useEffect(() => {
    if (notice) clearSignInNotice();
  }, [notice]);
  // The back/forward cache restores this page after a failed or cancelled sign-in.
  useEffect(() => {
    const restore = () => setPending(false);
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, []);
  const NoticeIcon = notice === "unavailable" ? Clock : Info;
  // DG-113: the removed local mode has no sign-in to go to; the notice is the whole answer.
  const canSignIn = notice !== "local-mode-removed";
  const words = methods
    ? SIGN_IN_LABELS.personal
    : {
        body: SIGN_IN_LABELS.body,
        action: SIGN_IN_LABELS.action,
        redirecting: SIGN_IN_LABELS.redirecting,
        hint: SIGN_IN_LABELS.hint,
      };
  return (
    <SignInFrame
      titleId="sign-in-title"
      slot="sign-in-screen"
      notice={notice ?? undefined}
    >
      <Text variant="eyebrow" tone="muted">
        {SIGN_IN_LABELS.eyebrow}
      </Text>
      <Heading
        level={1}
        size="display"
        id="sign-in-title"
        className="mt-3 text-balance sm:text-display-lg"
      >
        {SIGN_IN_LABELS.title}
      </Heading>
      <Text as="p" tone="muted" className="mt-4 text-pretty">
        {words.body}
      </Text>
      {notice ? (
        <Alert
          variant="info"
          data-slot="sign-in-notice"
          className="mt-6"
          id={noticeId}
        >
          <NoticeIcon aria-hidden="true" />
          <AlertDescription>{SIGN_IN_LABELS.notices[notice]}</AlertDescription>
        </Alert>
      ) : null}
      {canSignIn ? (
        <Button
          ref={button}
          size="lg"
          className="mt-8 w-full"
          disabled={pending}
          // Focus lands here on load: the notice is read with the button it explains.
          aria-describedby={notice ? noticeId : undefined}
          onClick={() => {
            setPending(true);
            onSignIn();
          }}
        >
          {pending
            ? words.redirecting
            : notice
              ? SIGN_IN_LABELS.tryAgain
              : words.action}
        </Button>
      ) : null}
      {canSignIn ? (
        <div role="status" className="mt-4 min-h-6">
          {pending ? (
            <Text as="p" tone="muted">
              {words.hint}
            </Text>
          ) : null}
        </div>
      ) : null}
    </SignInFrame>
  );
}

const GateSessionContext = createContext<AtlasSession | null>(null);

/**
 * The session SessionGate's single probe returned, or `null` when the probe failed (503,
 * network) or no gate is mounted. Read this instead of fetching `/api/session` again.
 */
export function useGateSession(): AtlasSession | null {
  return useContext(GateSessionContext);
}

/** Test seam: provide a gate session without running the probe. */
export const GateSessionProvider = GateSessionContext.Provider;

export type GateState =
  | { kind: "checking" }
  | { kind: "sign-in"; notice: SignInNotice | null }
  | { kind: "app"; session: AtlasSession | null };

/**
 * What the gate does once its probe settled, given the notice the address carried when the
 * page loaded:
 *
 * - the managed anonymous answer (401 `authentication-required`) shows the sign-in screen
 *   with the notice, which clears the hash once shown;
 * - a session (version 2) opens the app; a notice left in the address is stale (the
 *   person is signed in) and is dropped unshown;
 * - a version 1 session (the removed local mode, DG-113) shows the sign-in screen with the
 *   `local-mode-removed` notice and no sign-in button;
 * - 503 and network failures open the app exactly as before: the hash is left alone (an
 *   unknown hash is Home).
 */
export function gateOutcome(
  probe: { session: AtlasSession } | { error: unknown },
  notice: SignInNotice | null,
): { state: GateState; dropNotice: boolean } {
  if ("session" in probe)
    return {
      state: { kind: "app", session: probe.session },
      dropNotice: notice !== null,
    };
  if (isLocalModeRemoved(probe.error))
    return {
      state: { kind: "sign-in", notice: "local-mode-removed" },
      dropNotice: false,
    };
  return isAuthenticationRequired(probe.error)
    ? { state: { kind: "sign-in", notice }, dropNotice: false }
    : { state: { kind: "app", session: null }, dropNotice: false };
}

/**
 * The personal sign-in page the address asks for (DG-397): `/sign-in` on a deployment whose
 * methods answer says personal sign-in, with the login attempt's state (`null` when the address
 * carries none or a malformed one: the page then offers to start again). `undefined` while the
 * methods are not known yet, `null` when this is not that page.
 */
export function personalSignInPage(
  location: Pick<Location, "pathname" | "search">,
  methods: SignInMethods | null | undefined,
): { state: string | null; methods: SignInMethods } | null | undefined {
  if (!isPersonalSignInPath(location.pathname)) return null;
  if (methods === undefined) return undefined;
  return methods ? { state: signInStateFrom(location.search), methods } : null;
}

/**
 * Whether the gate sends a signed-out person straight to the personal sign-in form (owner
 * decision 2026-11-30, DG-397) instead of showing the sign-in screen first: on a personal
 * sign-in deployment (`methods` known and not `null`) whenever the screen would show without a
 * notice, the first visit and a session that ended alike. A notice (a refused, unavailable,
 * method-taken or expired sign-in, or the removed local mode) keeps the screen, so the person reads why
 * before trying again; organization (Entra) sign-in keeps its screen and its one click.
 */
export function opensPersonalSignIn(
  state: GateState,
  methods: SignInMethods | null | undefined,
): boolean {
  return state.kind === "sign-in" && state.notice === null && methods != null;
}

/**
 * Probes `/api/session` once before the app mounts. Only the managed anonymous answer
 * (401 `authentication-required`) and a version 1 session (the removed local mode) show the
 * sign-in screen; 503 and network failures render the app and its existing error/retry states. A parsed session is shared
 * with the app through `useGateSession`. A sign-in notice (`#signin-refused`,
 * `#signin-unavailable`, `#signin-method-taken`, `#signin-expired`) is read from the address before the probe
 * starts (see `gateOutcome`).
 *
 * DG-397: the gate also asks once which personal sign-in methods the deployment offers
 * (`signInMethods`), before the session-end watch wraps `fetch`. The sign-in screen waits for
 * that answer so its words are right the first time; `/sign-in` on a personal sign-in
 * deployment is the personal sign-in page and probes no session; the app reads the answer
 * through `useSignInMethods`. On that deployment a signed-out person without a notice goes
 * straight to the sign-in form (`opensPersonalSignIn`): the gate starts the login attempt
 * itself, which lands on `/sign-in?state=…`.
 */
export function SessionGate({
  children,
  probe = getSession,
  methods: askMethods = signInMethods,
  startSignIn = goToLogin,
  claimGuideVisit,
}: {
  children: ReactNode;
  /**
   * DG-579: claims this account's first workspace visit. Handed in by `main.tsx`: the published
   * viewer reaches this file, and it must not reach the hosted store.
   */
  claimGuideVisit: (signal: AbortSignal) => Promise<boolean>;
  probe?: (signal?: AbortSignal) => Promise<AtlasSession>;
  methods?: () => Promise<SignInMethods | null>;
  /** Test seam: starts the login attempt (by default `/api/auth/login`). */
  startSignIn?: () => void;
}) {
  const [notice] = useState(() => signInNoticeFrom(window.location.hash));
  const [state, setState] = useState<GateState>({ kind: "checking" });
  const [methods, setMethods] = useState<SignInMethods | null | undefined>(
    undefined,
  );
  // First: this request must start before the session-end watch wraps `fetch`.
  useEffect(() => {
    let live = true;
    void askMethods().then((answer) => {
      if (live) setMethods(answer);
    });
    return () => {
      live = false;
    };
  }, [askMethods]);
  const page = personalSignInPage(window.location, methods);
  // On `/sign-in` the session is probed only once it is clear the page is not the personal one.
  const probeNow = page === null;
  useEffect(() => {
    if (!probeNow) return;
    const controller = new AbortController();
    const settle = (result: { session: AtlasSession } | { error: unknown }) => {
      if (controller.signal.aborted) return;
      const { state: next, dropNotice } = gateOutcome(result, notice);
      // DG-56: `#m/…` routes parse only for a signed-in session.
      if (next.kind === "app" && next.session) {
        setManagedRoutes(true);
        // 2026-10-07: the live database catalog; DG-113: its polling and the design state need
        // the session.
        setCatalogLive(true);
        setCatalogSession(true);
        // Recent diagrams and open tabs are stored per account (2026-10-06).
        setStorageAccount(next.session.subject);
        // DG-278: from now on a 401 means this session ended (`session-end.ts`), and text
        // another account kept on this tab is never restored.
        const storage = keptEditStorage();
        if (storage) discardOtherAccounts(storage, currentStorageAccount());
        armSessionEnd();
      }
      if (dropNotice) clearSignInNotice();
      // A bookmark or invitation has its own destination and does not consume onboarding.
      if (
        next.kind === "app" &&
        next.session &&
        window.location.pathname === "/" &&
        !window.location.hash
      ) {
        const deadline = AbortSignal.timeout(2500);
        const finish = (firstVisit: boolean) => {
          if (controller.signal.aborted) return;
          if (
            firstVisit &&
            window.location.pathname === "/" &&
            !window.location.hash
          ) {
            window.history.replaceState(
              window.history.state,
              "",
              toHash({ kind: "managed", view: "how-to-build" }),
            );
          }
          setState(next);
        };
        const fallBack = () => finish(false);
        deadline.addEventListener("abort", fallBack, {
          once: true,
          signal: controller.signal,
        });
        void claimGuideVisit(AbortSignal.any([controller.signal, deadline]))
          .catch(() => false)
          .then((firstVisit) => {
            deadline.removeEventListener("abort", fallBack);
            if (!deadline.aborted) finish(firstVisit);
          });
      } else setState(next);
    };
    probe(controller.signal).then(
      (session) => settle({ session }),
      (error: unknown) => settle({ error }),
    );
    return () => controller.abort();
  }, [probe, notice, probeNow, claimGuideVisit]);
  // DG-278: a session that ends while the app is open shows the sign-in screen, once.
  const managed = state.kind === "app" && state.session !== null;
  useEffect(() => {
    if (!managed) return;
    const unwatch = watchFetch();
    const show = () => setState({ kind: "sign-in", notice: null });
    const off = onSessionEnded(show);
    if (sessionEnded()) show();
    return () => {
      off();
      unwatch();
    };
  }, [managed]);
  // Owner decision 2026-11-30: no screen and no click before the personal sign-in form.
  const straightToForm = opensPersonalSignIn(state, methods);
  useEffect(() => {
    if (straightToForm) startSignIn();
  }, [straightToForm, startSignIn]);
  if (page)
    return <PersonalSignInPage state={page.state} methods={page.methods} />;
  if (straightToForm)
    return (
      <div role="status" className="sr-only">
        {SIGN_IN_LABELS.personal.redirecting}
      </div>
    );
  if (
    state.kind === "checking" ||
    (state.kind === "sign-in" && methods === undefined)
  )
    return (
      <div role="status" className="sr-only">
        {SIGN_IN_LABELS.checking}
      </div>
    );
  if (state.kind === "sign-in")
    return <SignInScreen notice={state.notice} methods={methods} />;
  return (
    <SignInMethodsProvider value={methods ?? null}>
      <GateSessionProvider value={state.session}>
        {children}
      </GateSessionProvider>
    </SignInMethodsProvider>
  );
}
