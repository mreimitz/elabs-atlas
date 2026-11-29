/**
 * DG-401 (design prototype): the sheets before and after the wizard, and the flow that joins
 * them. The token gate and the last sheet keep the sign-in screen's proportions exactly.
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
import type { SetupApi, SetupState, TokenAnswer } from "./setup-fixtures";
import { SETUP_LABELS } from "./setup-labels";
import { SetupFrame, SetupHeading } from "./setup-parts";
import { SetupWizard, type WizardStart } from "./setup-wizard";

const PANEL = {
  title: "One source, every view.",
  body: "Write your architecture once in YAML, then read it as a technical map, a visual picture or a guided story.",
};

export function SetupTokenGate({
  api,
  onAccepted,
  initialToken = "",
  initialAnswer = null,
}: {
  api: SetupApi;
  onAccepted: () => void;
  initialToken?: string;
  initialAnswer?: Exclude<TokenAnswer, "accepted"> | null;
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
      const result = await api.submitToken(token);
      if (result === "accepted") return onAccepted();
      setAnswer(result);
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

export function SetupComplete({
  administratorName,
  onSignIn,
}: {
  administratorName: string;
  onSignIn: () => void;
}) {
  const L = SETUP_LABELS.complete;
  const titleId = useId();
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    button.current?.focus();
  }, []);
  return (
    <SetupFrame
      titleId={titleId}
      sheet={SETUP_LABELS.sheet(5, L.sheet)}
      panelTitle={PANEL.title}
      panelBody={PANEL.body}
    >
      <div data-slot="setup-complete">
        <SetupHeading
          id={titleId}
          title={L.title}
          body={L.body(administratorName)}
        />
        <Button
          ref={button}
          size="lg"
          className="mt-8 w-full"
          onClick={onSignIn}
        >
          {L.action}
        </Button>
        <Text as="p" tone="muted" variant="caption" className="mt-4">
          {L.note}
        </Text>
      </div>
    </SetupFrame>
  );
}

export type SetupScreen =
  | { kind: "token"; token?: string; answer?: Exclude<TokenAnswer, "accepted"> }
  | { kind: "wizard"; start?: WizardStart }
  | { kind: "complete"; administratorName: string };

/** The whole flow: token, then the wizard, then the last sheet. */
export function SetupFlow({
  api,
  state,
  initial = { kind: "token" },
  onSignIn,
}: {
  api: SetupApi;
  state: SetupState;
  initial?: SetupScreen;
  onSignIn: () => void;
}) {
  const [screen, setScreen] = useState<SetupScreen>(initial);
  if (screen.kind === "token")
    return (
      <SetupTokenGate
        api={api}
        initialToken={screen.token}
        initialAnswer={screen.answer ?? null}
        onAccepted={() => setScreen({ kind: "wizard" })}
      />
    );
  if (screen.kind === "wizard")
    return (
      <SetupWizard
        api={api}
        state={state}
        start={screen.start}
        onComplete={(draft) =>
          setScreen({
            kind: "complete",
            administratorName: draft.administrator.displayName,
          })
        }
      />
    );
  return (
    <SetupComplete
      administratorName={screen.administratorName}
      onSignIn={onSignIn}
    />
  );
}
