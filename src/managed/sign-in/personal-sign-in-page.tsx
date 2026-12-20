/**
 * The personal sign-in page (DG-397): `/sign-in?state=…` on a deployment of the `better-auth`
 * identity kind. Email and password are always offered (to the owner alone where the deployment
 * says so, DG-509); a passkey when the deployment offers
 * it and this browser can use one; Google only when the server says Google is on. The
 * requests and their plain-word errors live in `personal-sign-in.ts`; this file draws them on
 * the sign-in sheet (`SignInFrame`).
 *
 * DG-509 (owner ruling 2026-12-01, option b): where email and password are the owner's alone
 * (`password: false` in the methods answer), the form stays, under owner wording, below Google
 * and a passkey, which then come first, Google as the page's accent. The words never say who
 * the owner is.
 *
 * Owner request 2026-12-20: there the owner's part starts folded away. Below Google and the
 * passkey stands only its heading, a quiet "Owner sign-in" text button (`aria-expanded`); it
 * reveals the owner wording, the form and "Forgot password?" in place and puts focus in the
 * email field. A password error the page opens with keeps it open; a failed attempt never folds
 * it (the button waits while an attempt runs). No animation.
 *
 * DG-398: the same page opens an invitation (`#invitation=…`) or a reset link (`#reset=…`) from
 * its fragment, and offers "Forgot password?" where the deployment sends reset links
 * (`passwordReset`); those screens live in `sign-in-link-forms.tsx`.
 *
 * DG-399: with single sign-on on (`sso` names its protocol) the page leads with the single sign-on button (the
 * accent) and Google beside it when on. Email and password, the passkey and "Forgot password?"
 * stay below, quieter, for the break-glass administrator only (the engine refuses every other
 * account's password and passkey there); the words say so.
 */
import { useEffect, useId, useRef, useState } from "react";
import { CircleAlert, KeyRound } from "lucide-react";
import {
  browserSupportsWebAuthn,
  startAuthentication,
} from "@simplewebauthn/browser";
import {
  Alert,
  AlertDescription,
  Button,
  FieldControl,
  FieldLabel,
  FieldRoot,
  Heading,
  Input,
  Text,
} from "@elabs-ai/components-ui";
import { SignInFrame } from "../../shell/sign-in-frame";
import { loginUrl } from "../session-api";
import {
  PERSONAL_SIGN_IN_ERRORS,
  signInWithGoogle,
  signInWithSso,
  signInWithPasskey,
  signInLinkFrom,
  signInWithPassword,
  type AuthenticationCeremony,
  type PersonalSignInError,
  type SignInLink,
  type SignInOutcome,
} from "./personal-sign-in";
import {
  ForgotPasswordView,
  InvalidLinkView,
  InvitationView,
  ResetView,
  SIGN_IN_LINK_LABELS,
} from "./sign-in-link-forms";
import type { SignInMethods } from "./sign-in-methods";

export const PERSONAL_SIGN_IN_LABELS = {
  eyebrow: "Architecture workspace",
  title: "Sign in to Atlas",
  body: "Enter the email address and password of your Atlas account.",
  email: "Email address",
  password: "Password",
  submit: "Sign in",
  signingIn: "Signing in…",
  or: "or",
  passkey: "Sign in with a passkey",
  google: "Sign in with Google",
  /** DG-399: with single sign-on on. Two words (`.claude/rules/ui-controls.md`). */
  sso: "Single sign-on",
  ssoBody: "Sign in with your organization's account.",
  breakGlass: "Administrator access",
  breakGlassBody:
    "If single sign-on is unavailable, the Atlas administrator signs in here with email and password. Everyone else uses single sign-on.",
  ownerHeading: "Owner sign-in",
  ownerBody: "Email and password are for this Atlas's owner only.",
  expired:
    "This sign-in page is no longer valid. Start again to get a new one.",
  startAgain: "Start again",
} as const;

/**
 * The buttons beside email and password, in order: what the deployment and browser allow.
 * Google comes first where email and password are the owner's alone (DG-509).
 */
export function otherSignInMethods(
  methods: SignInMethods,
  supportsPasskey: boolean,
): ("passkey" | "google")[] {
  const passkey =
    methods.passkey && supportsPasskey ? (["passkey"] as const) : [];
  const google = methods.google ? (["google"] as const) : [];
  return ownerOnlyPassword(methods)
    ? [...google, ...passkey]
    : [...passkey, ...google];
}

/** Whether email and password are the owner's alone here (DG-509, `password: false`). */
export const ownerOnlyPassword = (methods: SignInMethods) =>
  methods.password === false;

const leave = (url: string) => window.location.replace(url);
const startAgain = () =>
  window.location.assign(loginUrl({ pathname: "/", search: "", hash: "" }));

const linkInAddress = () =>
  typeof window === "undefined" ? null : signInLinkFrom(window.location.hash);

type PageProps = {
  /** The login attempt's state; `null` when the address carried none. */
  state: string | null;
  methods: SignInMethods;
  /** Test seam; by default whether this browser offers WebAuthn. */
  supportsPasskey?: boolean;
  ceremony?: AuthenticationCeremony;
  navigate?: (url: string) => void;
  onStartAgain?: () => void;
  initialError?: PersonalSignInError | null;
  /** Test seam: the invitation or reset link; by default the address's fragment (DG-398). */
  link?: SignInLink | "invalid" | null;
  /** Test seam: open on the "Forgot password?" screen. */
  initialForgot?: boolean;
  /** Test seam: open with the owner's part unfolded (where the form is the owner's alone). */
  initialOwnerOpen?: boolean;
};

/** The errors that belong to the email and password form: they keep the owner's part open. */
const OWNER_FORM_ERRORS: ReadonlySet<PersonalSignInError> = new Set([
  "missing-fields",
  "wrong-password",
  "too-many-tries",
]);

export function PersonalSignInPage({
  link: given,
  navigate = leave,
  onStartAgain = startAgain,
  ...rest
}: PageProps) {
  const [link] = useState(() =>
    given === undefined ? linkInAddress() : given,
  );
  if (link === "invalid") return <InvalidLinkView onSignIn={onStartAgain} />;
  if (link?.kind === "invitation")
    return (
      <InvitationView
        invitation={link.invitation}
        state={rest.state}
        navigate={navigate}
        onSignIn={onStartAgain}
      />
    );
  if (link?.kind === "reset")
    return <ResetView token={link.token} onSignIn={onStartAgain} />;
  return (
    <PasswordSignIn {...rest} navigate={navigate} onStartAgain={onStartAgain} />
  );
}

function PasswordSignIn({
  state,
  methods,
  supportsPasskey,
  ceremony = startAuthentication,
  navigate,
  onStartAgain,
  initialError = null,
  initialForgot = false,
  initialOwnerOpen = false,
}: Omit<PageProps, "link" | "navigate" | "onStartAgain"> & {
  navigate: (url: string) => void;
  onStartAgain: () => void;
}) {
  const titleId = useId();
  const errorId = useId();
  const breakGlassId = useId();
  const ownerRegionId = useId();
  const email = useRef<HTMLInputElement>(null);
  const ssoButton = useRef<HTMLButtonElement>(null);
  // DG-399: single sign-on leads; email and password is the break-glass administrator's.
  const sso = methods.sso ?? null;
  const [address, setAddress] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<PersonalSignInError | null>(initialError);
  const [passkeyOk] = useState(() => supportsPasskey ?? safeSupportsWebAuthn());
  const others = otherSignInMethods(methods, passkeyOk);
  // DG-509: email and password are the owner's alone; Google leads.
  // Under single sign-on the break-glass section speaks for the owner instead.
  const ownerOnly = !sso && ownerOnlyPassword(methods);
  const [forgot, setForgot] = useState(initialForgot);
  // Folded by default where the form is the owner's alone; a password error keeps it open.
  const [ownerOpen, setOwnerOpen] = useState(
    () =>
      initialOwnerOpen ||
      (initialError !== null && OWNER_FORM_ERRORS.has(initialError)),
  );
  const focusOwnerForm = useRef(false);
  useEffect(() => {
    if (!ownerOpen || !focusOwnerForm.current) return;
    focusOwnerForm.current = false;
    email.current?.focus();
  }, [ownerOpen]);
  useEffect(() => {
    if (forgot) return;
    if (sso) ssoButton.current?.focus();
    // Where the form is the owner's alone, focus stays at the top of the page.
    else if (!ownerOnly) email.current?.focus();
  }, [forgot, sso, ownerOnly]);
  // The back/forward cache restores this page after a cancelled Google sign-in.
  useEffect(() => {
    const restore = () => setPending(false);
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, []);

  const run = async (attempt: () => Promise<SignInOutcome>) => {
    setPending(true);
    setError(null);
    const outcome = await attempt();
    if (outcome.ok) {
      // Stays pending: the browser is leaving.
      navigate(outcome.next);
      return;
    }
    setPending(false);
    setError(outcome.error);
  };

  // DG-398: only where the deployment sends reset links (`passwordReset` in the methods answer).
  if (forgot && methods.passwordReset === true)
    return <ForgotPasswordView onBack={() => setForgot(false)} />;

  // The password form and "Forgot password?": the page's own sign-in, or under single sign-on
  // the break-glass administrator's.
  const passwordForm =
    state === null ? null : (
      <form
        className="mt-6 flex flex-col gap-4"
        data-slot="personal-sign-in-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void run(() =>
            signInWithPassword({ email: address, password, state }),
          );
        }}
      >
        <FieldRoot className="flex flex-col gap-1.5">
          <FieldLabel>{PERSONAL_SIGN_IN_LABELS.email}</FieldLabel>
          <FieldControl>
            <Input
              ref={email}
              type="email"
              name="email"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              autoComplete="username"
              spellCheck={false}
              disabled={pending}
              aria-describedby={error ? errorId : undefined}
            />
          </FieldControl>
        </FieldRoot>
        <FieldRoot className="flex flex-col gap-1.5">
          <FieldLabel>{PERSONAL_SIGN_IN_LABELS.password}</FieldLabel>
          <FieldControl>
            <Input
              type="password"
              name="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              disabled={pending}
              aria-describedby={error ? errorId : undefined}
            />
          </FieldControl>
        </FieldRoot>
        <Button
          type="submit"
          size="lg"
          variant={sso || ownerOnly ? "secondary" : undefined}
          className="mt-4 w-full"
          disabled={pending}
        >
          {PERSONAL_SIGN_IN_LABELS.submit}
        </Button>
      </form>
    );
  const forgotLink =
    methods.passwordReset === true ? (
      <Button
        variant="link"
        className="mt-2 self-start px-0"
        data-slot="personal-sign-in-forgot-link"
        disabled={pending}
        onClick={() => setForgot(true)}
      >
        {SIGN_IN_LINK_LABELS.forgot}
      </Button>
    ) : null;

  return (
    <SignInFrame titleId={titleId} slot="personal-sign-in">
      <Text variant="eyebrow" tone="muted">
        {PERSONAL_SIGN_IN_LABELS.eyebrow}
      </Text>
      <Heading
        level={1}
        size="display"
        id={titleId}
        className="mt-3 text-balance sm:text-display-lg"
      >
        {PERSONAL_SIGN_IN_LABELS.title}
      </Heading>
      {state === null ? (
        <>
          <Alert
            variant="info"
            data-slot="personal-sign-in-expired"
            className="mt-6"
          >
            <CircleAlert aria-hidden="true" />
            <AlertDescription>
              {PERSONAL_SIGN_IN_LABELS.expired}
            </AlertDescription>
          </Alert>
          <Button size="lg" className="mt-8 w-full" onClick={onStartAgain}>
            {PERSONAL_SIGN_IN_LABELS.startAgain}
          </Button>
        </>
      ) : (
        <>
          {ownerOnly ? null : (
            <Text as="p" tone="muted" className="mt-4 text-pretty">
              {sso
                ? PERSONAL_SIGN_IN_LABELS.ssoBody
                : PERSONAL_SIGN_IN_LABELS.body}
            </Text>
          )}
          {error ? (
            <Alert
              variant="destructive"
              role="alert"
              id={errorId}
              data-slot="personal-sign-in-error"
              data-error={error}
              className="mt-6"
            >
              <CircleAlert aria-hidden="true" />
              <AlertDescription>
                {PERSONAL_SIGN_IN_ERRORS[error]}
              </AlertDescription>
            </Alert>
          ) : null}
          {sso ? (
            <div
              className="mt-6 flex flex-col gap-3"
              data-slot="personal-sign-in-sso"
            >
              <Button
                ref={ssoButton}
                size="lg"
                className="w-full"
                data-method="sso"
                disabled={pending}
                onClick={() => void run(() => signInWithSso(state, sso))}
              >
                {PERSONAL_SIGN_IN_LABELS.sso}
              </Button>
              {methods.google ? (
                <Button
                  variant="secondary"
                  size="lg"
                  className="w-full"
                  data-method="google"
                  disabled={pending}
                  onClick={() => void run(() => signInWithGoogle(state))}
                >
                  {PERSONAL_SIGN_IN_LABELS.google}
                </Button>
              ) : null}
            </div>
          ) : null}
          {sso ? (
            <section
              className="mt-8 flex flex-col"
              aria-labelledby={breakGlassId}
              data-slot="personal-sign-in-break-glass"
            >
              <div className="flex items-center gap-3 text-meta text-muted-foreground">
                <span aria-hidden="true" className="h-px flex-1 bg-rule" />
                <span id={breakGlassId}>
                  {PERSONAL_SIGN_IN_LABELS.breakGlass}
                </span>
                <span aria-hidden="true" className="h-px flex-1 bg-rule" />
              </div>
              <Text as="p" tone="muted" className="mt-3 text-pretty">
                {PERSONAL_SIGN_IN_LABELS.breakGlassBody}
              </Text>
              {passwordForm}
              {forgotLink}
              {others.includes("passkey") ? (
                <div className="mt-4 flex flex-col">
                  <Button
                    variant="secondary"
                    size="lg"
                    className="w-full"
                    data-method="passkey"
                    disabled={pending}
                    onClick={() =>
                      void run(() => signInWithPasskey(state, ceremony))
                    }
                  >
                    <KeyRound aria-hidden="true" />
                    {PERSONAL_SIGN_IN_LABELS.passkey}
                  </Button>
                </div>
              ) : null}
            </section>
          ) : ownerOnly ? (
            <>
              {others.length ? (
                <div
                  className="mt-6 flex flex-col gap-3"
                  data-slot="personal-sign-in-others"
                >
                  {others.map((method) =>
                    method === "passkey" ? (
                      <Button
                        key={method}
                        variant="secondary"
                        size="lg"
                        className="w-full"
                        data-method="passkey"
                        disabled={pending}
                        onClick={() =>
                          void run(() => signInWithPasskey(state, ceremony))
                        }
                      >
                        <KeyRound aria-hidden="true" />
                        {PERSONAL_SIGN_IN_LABELS.passkey}
                      </Button>
                    ) : (
                      // Google is the page's accent where the form is the owner's alone.
                      <Button
                        key={method}
                        size="lg"
                        className="w-full"
                        data-method="google"
                        disabled={pending}
                        onClick={() => void run(() => signInWithGoogle(state))}
                      >
                        {PERSONAL_SIGN_IN_LABELS.google}
                      </Button>
                    ),
                  )}
                </div>
              ) : null}
              {/* Folded away by default (owner request 2026-12-20): Google and a passkey are the
                  way in; the owner opens the form with the heading's quiet text button. */}
              <Heading level={2} className="mt-6 self-center">
                <Button
                  variant="link"
                  size="sm"
                  className="px-0 text-muted-foreground hover:text-foreground"
                  data-slot="personal-sign-in-owner-toggle"
                  aria-expanded={ownerOpen}
                  aria-controls={ownerRegionId}
                  disabled={pending}
                  onClick={() => {
                    focusOwnerForm.current = !ownerOpen;
                    setOwnerOpen(!ownerOpen);
                  }}
                >
                  {PERSONAL_SIGN_IN_LABELS.ownerHeading}
                </Button>
              </Heading>
              <div
                id={ownerRegionId}
                className="flex flex-col"
                data-slot="personal-sign-in-owner-region"
                hidden={!ownerOpen}
              >
                {ownerOpen ? (
                  <>
                    <Text
                      as="p"
                      tone="muted"
                      className="mt-2 text-pretty"
                      data-slot="personal-sign-in-owner"
                    >
                      {PERSONAL_SIGN_IN_LABELS.ownerBody}
                    </Text>
                    {passwordForm}
                    {forgotLink}
                  </>
                ) : null}
              </div>
            </>
          ) : (
            <>
              {passwordForm}
              {forgotLink}
              {others.length ? (
                <div
                  className="mt-6 flex flex-col gap-3"
                  data-slot="personal-sign-in-others"
                >
                  <div
                    aria-hidden="true"
                    className="flex items-center gap-3 text-meta text-muted-foreground"
                  >
                    <span className="h-px flex-1 bg-rule" />
                    {PERSONAL_SIGN_IN_LABELS.or}
                    <span className="h-px flex-1 bg-rule" />
                  </div>
                  {others.includes("passkey") ? (
                    <Button
                      variant="secondary"
                      size="lg"
                      className="w-full"
                      data-method="passkey"
                      disabled={pending}
                      onClick={() =>
                        void run(() => signInWithPasskey(state, ceremony))
                      }
                    >
                      <KeyRound aria-hidden="true" />
                      {PERSONAL_SIGN_IN_LABELS.passkey}
                    </Button>
                  ) : null}
                  {others.includes("google") ? (
                    <Button
                      variant="secondary"
                      size="lg"
                      className="w-full"
                      data-method="google"
                      disabled={pending}
                      onClick={() => void run(() => signInWithGoogle(state))}
                    >
                      {PERSONAL_SIGN_IN_LABELS.google}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
          <div role="status" className="mt-4 min-h-6">
            {pending ? (
              <Text as="p" tone="muted">
                {PERSONAL_SIGN_IN_LABELS.signingIn}
              </Text>
            ) : null}
          </div>
        </>
      )}
    </SignInFrame>
  );
}

function safeSupportsWebAuthn(): boolean {
  try {
    return browserSupportsWebAuthn();
  } catch {
    return false;
  }
}
