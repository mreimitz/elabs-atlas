/**
 * Settings → Personal → Passkey (DG-397): the signed-in owner of a personal sign-in deployment
 * adds a passkey, then can sign in with it instead of a password. Shown only when the
 * deployment's methods answer offers passkeys (`useSignInMethods`) and this browser can use
 * one. The server alone decides who may add one: its refusal reads "only the owner". Removing a
 * passkey is not offered yet (no server route).
 */
import { useState } from "react";
import { CircleAlert, KeyRound } from "lucide-react";
import {
  browserSupportsWebAuthn,
  startRegistration,
} from "@simplewebauthn/browser";
import {
  Alert,
  AlertDescription,
  Button,
  DialogSection,
  Text,
} from "@elabs-ai/components-ui";
import {
  ADD_PASSKEY_ERRORS,
  addPasskey,
  type AddPasskeyError,
  type RegistrationCeremony,
} from "./personal-sign-in";
import { useSignInMethods } from "./sign-in-methods";

export const PASSKEY_LABELS = {
  title: "Passkey",
  description:
    "Sign in with your fingerprint, face or device screen lock instead of your password.",
  add: "Add passkey",
  adding: "Adding the passkey…",
  added: "Passkey added. Next time, choose Sign in with a passkey.",
  paused: "Adding a passkey is paused right now.",
} as const;

/** Whether the section is drawn: a personal sign-in deployment that offers passkeys, a capable browser. */
export function passkeySectionShown(
  methods: { passkey: boolean } | null,
  supportsPasskey: boolean,
): boolean {
  return methods?.passkey === true && supportsPasskey;
}

export function PasskeySection({
  paused,
  supportsPasskey,
  ceremony = startRegistration,
  initial = null,
}: {
  /** Directory-outage grace: writes are refused, so none are offered. */
  paused: boolean;
  /** Test seam; by default whether this browser offers WebAuthn. */
  supportsPasskey?: boolean;
  ceremony?: RegistrationCeremony;
  /** Test seam: the result already shown. */
  initial?: "added" | AddPasskeyError | null;
}) {
  const methods = useSignInMethods();
  const [capable] = useState(() => supportsPasskey ?? safeSupports());
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<"added" | AddPasskeyError | null>(
    initial,
  );
  if (!passkeySectionShown(methods, capable)) return null;
  return (
    <DialogSection
      data-settings-section="passkey"
      title={PASSKEY_LABELS.title}
      description={PASSKEY_LABELS.description}
      actions={
        <Button
          size="sm"
          variant="secondary"
          disabled={paused || pending}
          onClick={() => {
            setPending(true);
            setResult(null);
            void addPasskey(ceremony).then((answer) => {
              setPending(false);
              setResult(answer.ok ? "added" : answer.error);
            });
          }}
        >
          <KeyRound aria-hidden="true" />
          {PASSKEY_LABELS.add}
        </Button>
      }
    >
      {result && result !== "added" ? (
        <Alert
          variant="destructive"
          role="alert"
          data-slot="passkey-error"
          data-error={result}
        >
          <CircleAlert aria-hidden="true" />
          <AlertDescription>{ADD_PASSKEY_ERRORS[result]}</AlertDescription>
        </Alert>
      ) : null}
      <div role="status" data-slot="passkey-status">
        {pending ? (
          <Text tone="muted">{PASSKEY_LABELS.adding}</Text>
        ) : result === "added" ? (
          <Text tone="muted">{PASSKEY_LABELS.added}</Text>
        ) : paused ? (
          <Text tone="muted">{PASSKEY_LABELS.paused}</Text>
        ) : null}
      </div>
    </DialogSection>
  );
}

function safeSupports(): boolean {
  try {
    return browserSupportsWebAuthn();
  } catch {
    return false;
  }
}
