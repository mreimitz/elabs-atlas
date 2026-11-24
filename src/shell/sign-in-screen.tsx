import { organizationName, organizationShortName } from "../pack/wording";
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
} from "../workspace/client";
import type { AtlasSession } from "../workspace/client";
import { setManagedRoutes } from "../routes/use-hash";
import { setCatalogHosted, setCatalogLive } from "../catalog/catalog-source";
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
import { BrandLogo } from "./brand-logo";
import {
  BlueprintGrid,
  PanelTarget,
  SignInBackdrop,
  SignInDrawing,
} from "./sign-in-art";

/**
 * Why the last browser sign-in did not end in a session (DG-72): the managed server's sign-in
 * callback sends the browser back to `/#signin-refused` when the person may not use Atlas
 * (suspended, not eligible, or any other refusal) and to `/#signin-unavailable` when it could
 * not decide (identity provider or directory unreachable). The hash names no reason, and
 * neither does the screen. `local-mode-removed` comes from the gate itself, never from a
 * hash: the server answered the removed local mode's version 1 session (DG-113).
 */
export type SignInNotice = "refused" | "unavailable" | "local-mode-removed";

type CallbackNotice = Exclude<SignInNotice, "local-mode-removed">;

/** The exact hashes the sign-in callback redirects to. */
export const SIGN_IN_NOTICE_HASHES: Readonly<Record<CallbackNotice, string>> = {
  refused: "#signin-refused",
  unavailable: "#signin-unavailable",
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
  panelTitle: "One source, every view.",
  panelBody:
    "Write your architecture once in YAML, then read it as a technical map, a visual picture or a guided story.",
  notices: {
    refused:
      "Your account can’t use Atlas right now. Contact your Atlas administrator.",
    unavailable:
      "Sign-in is temporarily unavailable. Try again in a few minutes.",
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
 * gate; the hash that carried it is cleared once the screen shows it.
 */
export function SignInScreen({
  onSignIn = goToLogin,
  notice = null,
}: {
  onSignIn?: () => void;
  notice?: SignInNotice | null;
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
  return (
    <main
      aria-labelledby="sign-in-title"
      data-slot="sign-in-screen"
      data-notice={notice ?? undefined}
      className="relative isolate flex min-h-dvh items-center justify-center overflow-hidden bg-background px-4 py-16 text-foreground sm:px-12"
    >
      <SignInBackdrop />
      {/* The split card, crop-marked on the sheet: the sign-in on the start side, what Atlas
          does on the end side. */}
      <section
        data-slot="sign-in-card"
        className="hairline-corners w-full max-w-lg lg:max-w-6xl [--hairline-corner-offset:--spacing(3)] [--hairline-corner-size:--spacing(4)]"
      >
        <div className="grid overflow-hidden rounded-xl bg-card text-card-foreground shadow-2xl lg:min-h-[38rem] lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div className="relative flex flex-col gap-10 p-8 sm:p-12">
            <div className="flex items-center gap-3">
              <BrandLogo />
              <span aria-hidden="true" className="h-6 w-px bg-rule-strong" />
              <span className="text-title">Atlas</span>
            </div>
            <div className="flex flex-1 flex-col justify-center">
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
                {SIGN_IN_LABELS.body}
              </Text>
              {notice ? (
                <Alert
                  variant="info"
                  data-slot="sign-in-notice"
                  className="mt-6"
                  id={noticeId}
                >
                  <NoticeIcon aria-hidden="true" />
                  <AlertDescription>
                    {SIGN_IN_LABELS.notices[notice]}
                  </AlertDescription>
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
                    ? SIGN_IN_LABELS.redirecting
                    : notice
                      ? SIGN_IN_LABELS.tryAgain
                      : SIGN_IN_LABELS.action}
                </Button>
              ) : null}
              {canSignIn ? (
                <div role="status" className="mt-4 min-h-6">
                  {pending ? (
                    <Text as="p" tone="muted">
                      {SIGN_IN_LABELS.hint}
                    </Text>
                  ) : null}
                </div>
              ) : null}
            </div>
            {/* The sheet's foot, ruled as the canvas title block is. */}
            <div
              aria-hidden="true"
              className="flex items-center justify-between border-t border-rule pt-4 text-eyebrow text-muted-foreground uppercase"
            >
              <span>Sheet 00 · Sign in</span>
              <span>{organizationShortName}</span>
            </div>
          </div>
          <aside
            data-slot="sign-in-panel"
            className="relative isolate hidden flex-col justify-between gap-6 overflow-hidden bg-primary p-8 text-primary-foreground lg:flex xl:p-10"
          >
            <BlueprintGrid />
            <PanelTarget className="absolute top-3 start-3" />
            <PanelTarget className="absolute end-3 bottom-3" />
            <SignInDrawing className="relative w-full" />
            <div className="relative max-w-md">
              <p className="text-title">{SIGN_IN_LABELS.panelTitle}</p>
              <p className="mt-2 text-body opacity-85">
                {SIGN_IN_LABELS.panelBody}
              </p>
            </div>
          </aside>
        </div>
      </section>
    </main>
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
 * - a managed session (version 2) opens the app; a notice left in the address is stale (the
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
      dropNotice: notice !== null && probe.session.version === 2,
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
 * Probes `/api/session` once before the app mounts. Only the managed anonymous answer
 * (401 `authentication-required`) and a version 1 session (the removed local mode) show the
 * sign-in screen; 503 and network failures render the app and its existing error/retry states. A parsed session is shared
 * with the app through `useGateSession`. A sign-in notice (`#signin-refused`,
 * `#signin-unavailable`) is read from the address before the probe starts (see `gateOutcome`).
 */
export function SessionGate({
  children,
  probe = getSession,
}: {
  children: ReactNode;
  probe?: (signal?: AbortSignal) => Promise<AtlasSession>;
}) {
  const [notice] = useState(() => signInNoticeFrom(window.location.hash));
  const [state, setState] = useState<GateState>({ kind: "checking" });
  useEffect(() => {
    const controller = new AbortController();
    const settle = (result: { session: AtlasSession } | { error: unknown }) => {
      if (controller.signal.aborted) return;
      const { state: next, dropNotice } = gateOutcome(result, notice);
      // DG-56: `#m/…` routes parse only for a managed session, which also has no local
      // catalog API (the editor reads the bundled catalog).
      if (next.kind === "app" && next.session) {
        setManagedRoutes(next.session.version === 2);
        // 2026-10-07: hosted reads the live database catalog like local reads its files.
        setCatalogLive(true);
        setCatalogHosted(next.session.version === 2);
        // Recent diagrams and open tabs are stored per managed account (2026-10-06).
        setStorageAccount(
          next.session.version === 2 ? next.session.subject : null,
        );
        if (next.session.version === 2) {
          // DG-278: from now on a 401 means this session ended (`session-end.ts`), and text
          // another account kept on this tab is never restored.
          const storage = keptEditStorage();
          if (storage) discardOtherAccounts(storage, currentStorageAccount());
          armSessionEnd();
        }
      }
      if (dropNotice) clearSignInNotice();
      setState(next);
    };
    probe(controller.signal).then(
      (session) => settle({ session }),
      (error: unknown) => settle({ error }),
    );
    return () => controller.abort();
  }, [probe, notice]);
  // DG-278: a session that ends while the app is open shows the sign-in screen, once.
  const managed =
    state.kind === "app" &&
    state.session !== null &&
    state.session.version === 2;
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
  if (state.kind === "sign-in") return <SignInScreen notice={state.notice} />;
  if (state.kind === "checking")
    return (
      <div role="status" className="sr-only">
        {SIGN_IN_LABELS.checking}
      </div>
    );
  return (
    <GateSessionProvider value={state.session}>{children}</GateSessionProvider>
  );
}
