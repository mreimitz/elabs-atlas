/**
 * The sign-in page's other screens (DG-398): accepting an invitation
 * (`/sign-in#invitation=<id>.<token>`), asking for a reset link ("Forgot password?") and setting
 * a new password from that link (`/sign-in#reset=<token>`). They share the personal sign-in
 * sheet and its words; the requests and their plain-word errors live in `personal-sign-in.ts`.
 *
 * The token stays in the address's fragment, which the browser never sends: the page sends it
 * only in the one POST body that uses it, and drops it from the address once it is spent.
 */
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { CircleAlert, CircleCheck } from "lucide-react";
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
  LINK_ERRORS,
  PERSONAL_SIGN_IN_ERRORS,
  acceptInvitation,
  newPasswordError,
  requestPasswordReset,
  resetPassword,
  signInWithPassword,
  type LinkError,
  type PersonalSignInError,
} from "./personal-sign-in";

export const SIGN_IN_LINK_LABELS = {
  eyebrow: "Architecture workspace",
  invitationTitle: "Join Atlas",
  invitationBody:
    "You are invited to Atlas. Choose the name others see and a password for your account.",
  name: "Your name",
  newPassword: "Password",
  repeatPassword: "Repeat the password",
  passwordHint: "At least 12 characters.",
  join: "Join Atlas",
  joining: "Creating your account…",
  opening: "Opening your invitation…",
  accountReady:
    "Your account is ready. Sign in with your email address and the password you chose.",
  forgotTitle: "Reset your password",
  forgotBody:
    "Enter the email address of your Atlas account. If it has a password, we send it a link to choose a new one.",
  email: "Email address",
  send: "Send reset link",
  sending: "Sending…",
  sent: "If that address has an Atlas password, a reset link is on its way. The link works for 30 minutes. Check your inbox and your spam folder.",
  back: "Back to sign in",
  forgot: "Forgot password?",
  resetTitle: "Choose a new password",
  resetBody: "Choose the new password for your Atlas account.",
  reset: "Change password",
  resetting: "Changing your password…",
  resetDoneTitle: "Password changed",
  resetDone:
    "Your password is changed and you are signed out of Atlas in every browser. Sign in with your new password.",
  invalidTitle: "This link does not work",
  invalid:
    "This link is incomplete or not valid. Open it again from the email, or ask for a new one.",
  signIn: "Sign in",
} as const;

/**
 * Where an invitation link opened without a login attempt goes first: the login start, with the
 * invitation in the fragment. The server's redirect to `/sign-in?state=…` carries no fragment of
 * its own, so the browser keeps this one, and the invitation never reaches a server address,
 * a query string or a log (`loginUrl` of the current address would put the fragment into the
 * `returnPath` query: never use it here).
 */
export function invitationLoginUrl(invitation: string): string {
  return `${loginUrl({ pathname: "/", search: "", hash: "" })}#invitation=${invitation}`;
}

/**
 * Drops a spent invitation or reset token from the address, without a navigation: the current
 * history entry is replaced, so neither Back nor a reload nor a bookmark brings the token back.
 * The browser seams are injectable for tests (as `clearSignInNotice` does).
 */
export function forgetLink(
  location: Pick<Location, "pathname" | "search"> | null = typeof window ===
  "undefined"
    ? null
    : window.location,
  history: Pick<History, "replaceState" | "state"> | null = typeof window ===
  "undefined"
    ? null
    : window.history,
): void {
  if (!location || !history) return;
  history.replaceState(
    history.state,
    "",
    `${location.pathname}${location.search}`,
  );
}

/**
 * The reset screen's request: sets the new password and, once it is set, drops the token from
 * the address (`forgetLink`); a refused or failed reset keeps it, so the person can try again.
 */
export async function finishReset(
  input: { token: string; newPassword: string },
  {
    fetchImpl,
    forget = forgetLink,
  }: {
    fetchImpl?: Parameters<typeof resetPassword>[1];
    forget?: () => void;
  } = {},
): ReturnType<typeof resetPassword> {
  const outcome = await resetPassword(input, fetchImpl);
  if (outcome.ok) forget();
  return outcome;
}

function Sheet({
  title,
  slot,
  children,
}: {
  title: string;
  slot: string;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <SignInFrame titleId={titleId} slot="personal-sign-in">
      <div data-slot={slot}>
        <Text variant="eyebrow" tone="muted">
          {SIGN_IN_LINK_LABELS.eyebrow}
        </Text>
        <Heading
          level={1}
          size="display"
          id={titleId}
          className="mt-3 text-balance sm:text-display-lg"
        >
          {title}
        </Heading>
        {children}
      </div>
    </SignInFrame>
  );
}

function Problem({
  id,
  error,
  text,
}: {
  id: string;
  error: string;
  text: string;
}) {
  return (
    <Alert
      variant="destructive"
      role="alert"
      id={id}
      data-slot="personal-sign-in-error"
      data-error={error}
      className="mt-6"
    >
      <CircleAlert aria-hidden="true" />
      <AlertDescription>{text}</AlertDescription>
    </Alert>
  );
}

function Notice({ slot, children }: { slot: string; children: ReactNode }) {
  return (
    <Alert variant="info" data-slot={slot} className="mt-6">
      <CircleCheck aria-hidden="true" />
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}

function Status({ text }: { text: string | null }) {
  return (
    <div role="status" className="mt-4 min-h-6">
      {text ? (
        <Text as="p" tone="muted">
          {text}
        </Text>
      ) : null}
    </div>
  );
}

function PasswordFields({
  password,
  repeated,
  onPassword,
  onRepeated,
  disabled,
  describedBy,
  first,
}: {
  password: string;
  repeated: string;
  onPassword: (value: string) => void;
  onRepeated: (value: string) => void;
  disabled: boolean;
  describedBy: string | undefined;
  first?: Ref<HTMLInputElement>;
}) {
  const hintId = useId();
  return (
    <>
      <FieldRoot className="flex flex-col gap-1.5">
        <FieldLabel>{SIGN_IN_LINK_LABELS.newPassword}</FieldLabel>
        <FieldControl>
          <Input
            ref={first}
            type="password"
            name="new-password"
            value={password}
            onChange={(event) => onPassword(event.target.value)}
            autoComplete="new-password"
            disabled={disabled}
            aria-describedby={[hintId, describedBy].filter(Boolean).join(" ")}
          />
        </FieldControl>
        <Text as="p" id={hintId} tone="muted" className="text-meta">
          {SIGN_IN_LINK_LABELS.passwordHint}
        </Text>
      </FieldRoot>
      <FieldRoot className="flex flex-col gap-1.5">
        <FieldLabel>{SIGN_IN_LINK_LABELS.repeatPassword}</FieldLabel>
        <FieldControl>
          <Input
            type="password"
            name="repeat-password"
            value={repeated}
            onChange={(event) => onRepeated(event.target.value)}
            autoComplete="new-password"
            disabled={disabled}
            aria-describedby={describedBy}
          />
        </FieldControl>
      </FieldRoot>
    </>
  );
}

/** A link whose invitation or token is malformed: say so, and offer the ordinary sign-in. */
export function InvalidLinkView({ onSignIn }: { onSignIn: () => void }) {
  return (
    <Sheet
      title={SIGN_IN_LINK_LABELS.invalidTitle}
      slot="personal-sign-in-invalid-link"
    >
      <Alert variant="info" className="mt-6">
        <CircleAlert aria-hidden="true" />
        <AlertDescription>{SIGN_IN_LINK_LABELS.invalid}</AlertDescription>
      </Alert>
      <Button size="lg" className="mt-8 w-full" onClick={onSignIn}>
        {SIGN_IN_LINK_LABELS.signIn}
      </Button>
    </Sheet>
  );
}

/**
 * Accepting an invitation: name, password and its repetition, then the account is created and
 * the person signed in with the same password through this page's login attempt. Opened without
 * a login attempt (the email's link), it first starts one (`invitationLoginUrl`).
 */
export function InvitationView({
  invitation,
  state,
  navigate,
  onSignIn,
  initialError = null,
  initialReady = false,
}: {
  invitation: string;
  /** The login attempt's state; `null` when the page has none yet. */
  state: string | null;
  navigate: (url: string) => void;
  onSignIn: () => void;
  initialError?: LinkError | PersonalSignInError | null;
  /** Test seam: the account exists but signing in with it did not finish. */
  initialReady?: boolean;
}) {
  const errorId = useId();
  const first = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [repeated, setRepeated] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(initialError);
  const [ready, setReady] = useState(initialReady);
  useEffect(() => {
    if (state === null) navigate(invitationLoginUrl(invitation));
    else first.current?.focus();
  }, [state, invitation, navigate]);

  if (state === null)
    return (
      <Sheet
        title={SIGN_IN_LINK_LABELS.invitationTitle}
        slot="personal-sign-in-invitation"
      >
        <Status text={SIGN_IN_LINK_LABELS.opening} />
      </Sheet>
    );

  const message = error
    ? error in LINK_ERRORS
      ? LINK_ERRORS[error as LinkError]
      : PERSONAL_SIGN_IN_ERRORS[error as PersonalSignInError]
    : null;
  const submit = async () => {
    const problem = newPasswordError(password, repeated);
    if (problem) {
      setError(problem);
      return;
    }
    setPending(true);
    setError(null);
    const accepted = await acceptInvitation({ invitation, password, name });
    if (!accepted.ok) {
      setPending(false);
      setError(accepted.error);
      return;
    }
    // The invitation is spent: it leaves the address before anything else happens.
    forgetLink();
    const signedIn = await signInWithPassword({
      email: accepted.email,
      password,
      state,
    });
    if (signedIn.ok) {
      // Stays pending: the browser is leaving.
      navigate(signedIn.next);
      return;
    }
    setPending(false);
    setReady(true);
  };

  return (
    <Sheet
      title={SIGN_IN_LINK_LABELS.invitationTitle}
      slot="personal-sign-in-invitation"
    >
      {ready ? (
        <>
          <Notice slot="personal-sign-in-account-ready">
            {SIGN_IN_LINK_LABELS.accountReady}
          </Notice>
          <Button size="lg" className="mt-8 w-full" onClick={onSignIn}>
            {SIGN_IN_LINK_LABELS.signIn}
          </Button>
        </>
      ) : (
        <>
          <Text as="p" tone="muted" className="mt-4 text-pretty">
            {SIGN_IN_LINK_LABELS.invitationBody}
          </Text>
          {error && message ? (
            <Problem id={errorId} error={error} text={message} />
          ) : null}
          <form
            className="mt-6 flex flex-col gap-4"
            data-slot="personal-sign-in-invitation-form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <FieldRoot className="flex flex-col gap-1.5">
              <FieldLabel>{SIGN_IN_LINK_LABELS.name}</FieldLabel>
              <FieldControl>
                <Input
                  ref={first}
                  type="text"
                  name="name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  autoComplete="name"
                  maxLength={200}
                  disabled={pending}
                />
              </FieldControl>
            </FieldRoot>
            <PasswordFields
              password={password}
              repeated={repeated}
              onPassword={setPassword}
              onRepeated={setRepeated}
              disabled={pending}
              describedBy={error ? errorId : undefined}
            />
            <Button
              type="submit"
              size="lg"
              className="mt-4 w-full"
              disabled={pending}
            >
              {SIGN_IN_LINK_LABELS.join}
            </Button>
          </form>
          <Status text={pending ? SIGN_IN_LINK_LABELS.joining : null} />
        </>
      )}
    </Sheet>
  );
}

/**
 * Asking for a reset link. Whatever the server answers (sent, no such address, too many tries,
 * unavailable, no network), the page shows the same confirmation: nothing here tells one address
 * from another (owner decision 2026-11-30), and the server answers in the same time for every
 * address (`PASSWORD_RESET_REQUEST_ANSWER_MS`).
 */
export function ForgotPasswordView({
  onBack,
  initialSent = false,
}: {
  onBack: () => void;
  initialSent?: boolean;
}) {
  const errorId = useId();
  const field = useRef<HTMLInputElement>(null);
  const [address, setAddress] = useState("");
  const [pending, setPending] = useState(false);
  const [missing, setMissing] = useState(false);
  const [sent, setSent] = useState(initialSent);
  useEffect(() => {
    field.current?.focus();
  }, []);
  const submit = async () => {
    if (!address.trim()) {
      setMissing(true);
      return;
    }
    setMissing(false);
    setPending(true);
    await requestPasswordReset(address);
    setPending(false);
    setSent(true);
  };
  return (
    <Sheet
      title={SIGN_IN_LINK_LABELS.forgotTitle}
      slot="personal-sign-in-forgot"
    >
      {sent ? (
        <>
          <Notice slot="personal-sign-in-forgot-sent">
            {SIGN_IN_LINK_LABELS.sent}
          </Notice>
          <Button size="lg" className="mt-8 w-full" onClick={onBack}>
            {SIGN_IN_LINK_LABELS.back}
          </Button>
        </>
      ) : (
        <>
          <Text as="p" tone="muted" className="mt-4 text-pretty">
            {SIGN_IN_LINK_LABELS.forgotBody}
          </Text>
          {missing ? (
            <Problem
              id={errorId}
              error="missing-email"
              text={LINK_ERRORS["missing-email"]}
            />
          ) : null}
          <form
            className="mt-6 flex flex-col gap-4"
            data-slot="personal-sign-in-forgot-form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <FieldRoot className="flex flex-col gap-1.5">
              <FieldLabel>{SIGN_IN_LINK_LABELS.email}</FieldLabel>
              <FieldControl>
                <Input
                  ref={field}
                  type="email"
                  name="email"
                  value={address}
                  onChange={(event) => setAddress(event.target.value)}
                  autoComplete="username"
                  spellCheck={false}
                  disabled={pending}
                  aria-describedby={missing ? errorId : undefined}
                />
              </FieldControl>
            </FieldRoot>
            <Button
              type="submit"
              size="lg"
              className="mt-4 w-full"
              disabled={pending}
            >
              {SIGN_IN_LINK_LABELS.send}
            </Button>
          </form>
          <Button
            variant="secondary"
            size="lg"
            className="mt-3 w-full"
            disabled={pending}
            onClick={onBack}
          >
            {SIGN_IN_LINK_LABELS.back}
          </Button>
          <Status text={pending ? SIGN_IN_LINK_LABELS.sending : null} />
        </>
      )}
    </Sheet>
  );
}

/**
 * The screen a reset link opens: the new password twice, then the engine sets it and Atlas
 * ends the person's sessions in the same unit (DG-398); the page then says so plainly.
 */
export function ResetView({
  token,
  onSignIn,
  initialError = null,
  initialDone = false,
}: {
  token: string;
  onSignIn: () => void;
  initialError?: LinkError | null;
  initialDone?: boolean;
}) {
  const errorId = useId();
  const first = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState("");
  const [repeated, setRepeated] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(initialError);
  const [done, setDone] = useState(initialDone);
  useEffect(() => {
    first.current?.focus();
  }, []);
  const submit = async () => {
    const problem = newPasswordError(password, repeated);
    if (problem) {
      setError(problem);
      return;
    }
    setPending(true);
    setError(null);
    const outcome = await finishReset({ token, newPassword: password });
    setPending(false);
    if (!outcome.ok) {
      setError(outcome.error);
      return;
    }
    setDone(true);
  };
  if (done)
    return (
      <Sheet
        title={SIGN_IN_LINK_LABELS.resetDoneTitle}
        slot="personal-sign-in-reset-done"
      >
        <Notice slot="personal-sign-in-reset-signed-out">
          {SIGN_IN_LINK_LABELS.resetDone}
        </Notice>
        <Button size="lg" className="mt-8 w-full" onClick={onSignIn}>
          {SIGN_IN_LINK_LABELS.signIn}
        </Button>
      </Sheet>
    );
  return (
    <Sheet title={SIGN_IN_LINK_LABELS.resetTitle} slot="personal-sign-in-reset">
      <Text as="p" tone="muted" className="mt-4 text-pretty">
        {SIGN_IN_LINK_LABELS.resetBody}
      </Text>
      {error ? (
        <Problem id={errorId} error={error} text={LINK_ERRORS[error]} />
      ) : null}
      <form
        className="mt-6 flex flex-col gap-4"
        data-slot="personal-sign-in-reset-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <PasswordFields
          first={first}
          password={password}
          repeated={repeated}
          onPassword={setPassword}
          onRepeated={setRepeated}
          disabled={pending}
          describedBy={error ? errorId : undefined}
        />
        <Button
          type="submit"
          size="lg"
          className="mt-4 w-full"
          disabled={pending}
        >
          {SIGN_IN_LINK_LABELS.reset}
        </Button>
      </form>
      <Status text={pending ? SIGN_IN_LINK_LABELS.resetting : null} />
    </Sheet>
  );
}
