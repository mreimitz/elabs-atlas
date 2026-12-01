/**
 * DG-401: the sheets before and after the wizard, and the flow that joins them, at `/setup`
 * (slice C2) and in the design preview. The token gate and the last sheet keep the sign-in
 * screen's proportions exactly.
 */
import { useEffect, useId, useRef, useState } from "react";
import {
  Button,
  FieldControl,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldRoot,
  Input,
  Text,
} from "@elabs-ai/components-ui";
import type {
  IdentityKind,
  SetupAdministrator,
  SetupApi,
  SetupState,
} from "./setup-fixtures";
import { SETUP_LABELS } from "./setup-labels";
import { SetupFrame, SetupHeading } from "./setup-parts";
import { SetupWizard, type WizardStart } from "./setup-wizard";

const PANEL = {
  title: "One source, every view.",
  body: "Write your architecture once in YAML, then read it as a technical map, a visual picture or a guided story.",
};

/** Why the token gate shows an error: the token was refused, or the setup session ended. */
export type TokenGateAnswer = "refused" | "ended";

export function SetupTokenGate({
  api,
  onAccepted,
  initialToken = "",
  initialAnswer = null,
}: {
  api: SetupApi;
  /** The token was accepted; resolves once the next screen is shown. */
  onAccepted: () => Promise<void> | void;
  initialToken?: string;
  initialAnswer?: TokenGateAnswer | null;
}) {
  const L = SETUP_LABELS.token;
  const titleId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [token, setToken] = useState(initialToken);
  const [pending, setPending] = useState(false);
  const [answer, setAnswer] = useState(initialAnswer);
  useEffect(() => {
    input.current?.focus();
  }, []);

  async function submit() {
    if (!token.trim()) return input.current?.focus();
    setPending(true);
    try {
      const result = await api.submitToken(token.trim());
      if (result === "accepted") return await onAccepted();
      setAnswer(result);
      input.current?.focus();
    } catch {
      // The server did not answer; the token may still be good.
      setAnswer("ended");
      input.current?.focus();
    } finally {
      setPending(false);
    }
  }

  return (
    <SetupFrame
      titleId={titleId}
      sheet={SETUP_LABELS.sheet(0, L.sheet)}
      panelTitle={PANEL.title}
      panelBody={PANEL.body}
    >
      <SetupHeading id={titleId} title={L.title} body={L.body} />
      <form
        className="mt-8 flex flex-col gap-6"
        data-slot="setup-token-gate"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <FieldRoot
          invalid={answer !== null}
          required
          className="flex flex-col gap-1.5"
        >
          <FieldLabel>{L.label}</FieldLabel>
          <FieldControl>
            <Input
              ref={input}
              value={token}
              onChange={(event) => {
                setToken(event.target.value);
                setAnswer(null);
              }}
              autoComplete="one-time-code"
              spellCheck={false}
              className="font-mono"
            />
          </FieldControl>
          <FieldDescription>{L.description}</FieldDescription>
          {answer ? <FieldError>{L[answer]}</FieldError> : null}
        </FieldRoot>
        <Button type="submit" size="lg" className="w-full" disabled={pending}>
          {pending ? L.checking : L.action}
        </Button>
      </form>
    </SetupFrame>
  );
}

/**
 * The last sheet. It offers no sign-in: Atlas uses the saved settings only after a restart
 * (the server answers `restart: true`), so the sheet says to restart first.
 */
export function SetupComplete({
  administratorName,
  provider,
}: {
  administratorName: string;
  /** The sign-in method set up; under single sign-on the sheet names the break-glass account. */
  provider?: IdentityKind;
}) {
  const L = SETUP_LABELS.complete;
  const titleId = useId();
  const heading = useRef<HTMLDivElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <SetupFrame
      titleId={titleId}
      sheet={SETUP_LABELS.sheet(5, L.sheet)}
      panelTitle={PANEL.title}
      panelBody={PANEL.body}
    >
      <div
        data-slot="setup-complete"
        ref={heading}
        tabIndex={-1}
        className="outline-none"
      >
        <SetupHeading
          id={titleId}
          title={L.title}
          body={
            provider === "enterprise-sso"
              ? L.bodySso(administratorName)
              : L.body(administratorName)
          }
        />
        <Text as="p" tone="muted" variant="caption" className="mt-8">
          {L.note}
        </Text>
      </div>
    </SetupFrame>
  );
}

export type SetupScreen =
  | { kind: "loading" }
  | { kind: "token"; token?: string; answer?: TokenGateAnswer }
  | { kind: "wizard"; state: SetupState; start?: WizardStart }
  | { kind: "complete"; administratorName: string; provider?: IdentityKind };

/**
 * The whole flow: token, then the wizard, then the last sheet. Without `initial` it asks the
 * server first: a live setup session (the page was reloaded) opens the wizard, anything else
 * the token.
 */
export function SetupFlow({
  api,
  initial,
}: {
  api: SetupApi;
  initial?: SetupScreen;
}) {
  const [screen, setScreen] = useState<SetupScreen>(
    initial ?? { kind: "loading" },
  );
  useEffect(() => {
    if (initial) return;
    let live = true;
    api.state().then(
      (state) => {
        if (live)
          setScreen(state ? { kind: "wizard", state } : { kind: "token" });
      },
      () => {
        if (live) setScreen({ kind: "token" });
      },
    );
    return () => {
      live = false;
    };
    // The first answer only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toWizard = async () => {
    const state = await api.state().catch(() => null);
    setScreen(
      state ? { kind: "wizard", state } : { kind: "token", answer: "ended" },
    );
  };
  const ended = () => setScreen({ kind: "token", answer: "ended" });

  if (screen.kind === "loading") return null;
  if (screen.kind === "token")
    return (
      <SetupTokenGate
        key={screen.answer ?? "token"}
        api={api}
        initialToken={screen.token}
        initialAnswer={screen.answer ?? null}
        onAccepted={toWizard}
      />
    );
  if (screen.kind === "wizard")
    return (
      <SetupWizard
        api={api}
        state={screen.state}
        start={screen.start}
        onEnded={ended}
        onComplete={(administrator: SetupAdministrator) =>
          setScreen({
            kind: "complete",
            administratorName: administrator.name,
            provider: administrator.provider,
          })
        }
      />
    );
  return (
    <SetupComplete
      administratorName={screen.administratorName}
      provider={screen.provider}
    />
  );
}
