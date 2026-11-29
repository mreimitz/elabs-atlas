/**
 * DG-401 (design prototype): the dialog that sets up one sign-in method. It holds the
 * provider's form (contract D, D5 setup fields), the admission rule (D3) and the test sign-in.
 * Save is the one accent and stays off until a test of the form as it stands has worked, so a
 * deployment never saves a sign-in nobody could use.
 */
import { useEffect, useRef, useState } from "react";
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogSection,
  DialogTitle,
  Text,
} from "@elabs-ai/components-ui";
import type {
  AdmissionPolicy,
  ProbeResult,
  SetupApi,
  SignInDraft,
  SignInSettings,
} from "./setup-fixtures";
import { SETUP_LABELS } from "./setup-labels";
import {
  admissionFormsFor,
  googleRedirectUri,
  providerSecretHeld,
  signInErrors,
} from "./setup-model";
import {
  ChoiceList,
  SettingField,
  SwitchField,
  TestOutcome,
} from "./setup-parts";

const L = SETUP_LABELS.signIn;

export function SignInProviderDialog({
  open,
  onOpenChange,
  settings,
  publicOrigin,
  initial,
  api,
  onSave,
  returnFocus,
  initialResult = null,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: SignInSettings;
  /** This Atlas's address, for the redirect URI Google must allow. */
  publicOrigin: string;
  /** The draft as it was when the dialog opened; Cancel returns to it. */
  initial: SignInDraft;
  api: SetupApi;
  onSave: (draft: SignInDraft, result: ProbeResult) => void;
  /** Where focus goes when the dialog closes (it has no trigger of its own). */
  returnFocus?: () => void;
  /** Preview only: open on a test answer already shown. */
  initialResult?: ProbeResult | null;
}) {
  const [draft, setDraft] = useState(initial);
  const [touched, setTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{
    of: SignInDraft;
    answer: ProbeResult;
  } | null>(initialResult ? { of: initial, answer: initialResult } : null);
  const testButton = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    setDraft(initial);
    setTouched(false);
    setResult(initialResult ? { of: initial, answer: initialResult } : null);
    // Reset on every open only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const providerName = L.providers[draft.provider].name;
  const errors = signInErrors(draft, providerSecretHeld(draft, settings));
  const shown = touched ? errors : {};
  // A test answers for the form it ran on; any change after it asks for a new test.
  const current = result && result.of === draft ? result.answer : null;
  const canSave = current?.kind === "success";

  const update = (next: SignInDraft) => setDraft(next);
  const entra = (patch: Partial<SignInDraft["entra"]>) =>
    update({ ...draft, entra: { ...draft.entra, ...patch } });
  const personal = (patch: Partial<SignInDraft["personal"]>) =>
    update({ ...draft, personal: { ...draft.personal, ...patch } });

  async function test() {
    setTouched(true);
    if (Object.keys(errors).length > 0) return;
    const of = draft;
    setPending(true);
    try {
      setResult({ of, answer: await api.testSignIn(of) });
    } finally {
      setPending(false);
      testButton.current?.focus();
    }
  }

  const admissionChoices = admissionFormsFor(draft.provider).map(
    (value: AdmissionPolicy) => ({
      value,
      name: L.admission.options[value],
      note: value === "open" ? L.admission.openWarning : undefined,
    }),
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="lg"
        data-slot="sign-in-provider-dialog"
        data-provider={draft.provider}
        onCloseAutoFocus={(event) => {
          if (!returnFocus) return;
          event.preventDefault();
          returnFocus();
        }}
        onOpenAutoFocus={(event) => {
          // Start on the first field the person can change, not on a value fixed on the server.
          const first = form.current?.querySelector<HTMLElement>(
            "input:not([readonly]):not([disabled]), button[role=radio]:not([disabled])",
          );
          if (!first) return;
          event.preventDefault();
          first.focus({ preventScroll: true });
        }}
      >
        <DialogHeader>
          <DialogTitle>{L.dialogTitle(providerName)}</DialogTitle>
          <DialogDescription>
            {L.dialogDescription[draft.provider]}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div ref={form} className="flex flex-col gap-8">
            {draft.provider === "entra" ? (
              <DialogSection
                title={L.sections.connection}
                description={L.sections.connectionDescription}
              >
                <div className="flex flex-col gap-4">
                  <SettingField
                    label={L.entra.tenantId}
                    setting={settings.entra.tenantId}
                    value={draft.entra.tenantId}
                    onChange={(tenantId) => entra({ tenantId })}
                    error={shown.tenantId}
                    required
                  />
                  <SettingField
                    label={L.entra.clientId}
                    setting={settings.entra.clientId}
                    value={draft.entra.clientId}
                    onChange={(clientId) => entra({ clientId })}
                    error={shown.clientId}
                    placeholder="00000000-0000-0000-0000-000000000000"
                    required
                  />
                  <SettingField
                    label={L.entra.clientSecret}
                    description={L.entra.clientSecretDescription}
                    setting={settings.entra.clientSecret}
                    value={draft.entra.clientSecret}
                    onChange={(clientSecret) => entra({ clientSecret })}
                    error={shown.clientSecret}
                    type="password"
                    autoComplete="new-password"
                    required
                  />
                </div>
              </DialogSection>
            ) : (
              <>
                {/* Google is mandatory for personal sign-in (owner decision 2026-11-29):
                    no switch, and Save needs a passed Google test. */}
                <DialogSection
                  title={L.sections.google}
                  description={L.sections.googleDescription}
                >
                  <div className="flex flex-col gap-4">
                    <SettingField
                      label={L.personal.googleClientId}
                      setting={settings.personal.googleClientId}
                      value={draft.personal.googleClientId}
                      onChange={(googleClientId) =>
                        personal({ googleClientId })
                      }
                      error={shown.googleClientId}
                      placeholder="000000000000-abc123.apps.googleusercontent.com"
                      required
                    />
                    <SettingField
                      label={L.personal.googleClientSecret}
                      setting={settings.personal.googleClientSecret}
                      value={draft.personal.googleClientSecret}
                      onChange={(googleClientSecret) =>
                        personal({ googleClientSecret })
                      }
                      error={shown.googleClientSecret}
                      type="password"
                      autoComplete="new-password"
                      required
                    />
                    <SettingField
                      label={L.personal.googleRedirect}
                      description={L.personal.googleRedirectDescription}
                      value={googleRedirectUri(publicOrigin)}
                      onChange={() => undefined}
                      readOnly
                    />
                  </div>
                </DialogSection>
                <DialogSection
                  title={L.sections.accounts}
                  description={L.sections.accountsDescription}
                >
                  <div className="flex flex-col gap-4">
                    <SwitchField
                      label={L.personal.emailPassword}
                      setting={settings.personal.emailPassword}
                      checked={draft.personal.emailPassword}
                      onChange={(emailPassword) => personal({ emailPassword })}
                    />
                    <SwitchField
                      label={L.personal.requireVerifiedEmail}
                      description={L.personal.requireVerifiedEmailDescription}
                      setting={settings.personal.requireVerifiedEmail}
                      checked={draft.personal.requireVerifiedEmail}
                      onChange={(requireVerifiedEmail) =>
                        personal({ requireVerifiedEmail })
                      }
                    />
                  </div>
                </DialogSection>
              </>
            )}
            <DialogSection
              title={L.sections.admission}
              description={L.sections.admissionDescription}
            >
              <div className="flex flex-col gap-4">
                <ChoiceList
                  legend={L.admission.label}
                  name="admission"
                  value={draft.admission}
                  onChange={(admission) => update({ ...draft, admission })}
                  choices={admissionChoices}
                  setting={settings.admission}
                />
                {draft.provider === "entra" &&
                draft.admission === "directory-groups" ? (
                  <SettingField
                    label={L.entra.groups}
                    description={L.entra.groupsDescription}
                    setting={settings.entra.eligibilityGroupIds}
                    value={draft.entra.eligibilityGroupIds}
                    onChange={(eligibilityGroupIds) =>
                      entra({ eligibilityGroupIds })
                    }
                    error={shown.eligibilityGroupIds}
                    required
                  />
                ) : null}
                {draft.provider === "entra" &&
                draft.admission === "directory-groups" ? (
                  <SwitchField
                    label={L.entra.nestedGroups}
                    setting={settings.entra.nestedGroups}
                    checked={draft.entra.nestedGroups}
                    onChange={(nestedGroups) => entra({ nestedGroups })}
                  />
                ) : null}
                {draft.admission === "domain" ? (
                  <SettingField
                    label={L.admission.domains}
                    description={L.admission.domainsDescription}
                    setting={settings.domains}
                    value={draft.domains}
                    onChange={(domains) => update({ ...draft, domains })}
                    error={shown.domains}
                    required
                  />
                ) : null}
              </div>
            </DialogSection>
            {draft.provider === "entra" ? (
              <DialogSection
                title={L.sections.directory}
                description={L.sections.directoryDescription}
              >
                <div className="flex flex-col gap-4">
                  <ChoiceList
                    legend={L.entra.directoryAccess}
                    name="directory-access"
                    value={draft.entra.directoryAccess}
                    onChange={(directoryAccess) => entra({ directoryAccess })}
                    setting={settings.entra.directoryAccess}
                    choices={(["application", "delegated"] as const).map(
                      (value) => ({
                        value,
                        ...L.entra.directoryAccessOptions[value],
                      }),
                    )}
                  />
                  <SwitchField
                    label={L.entra.peopleSearch}
                    setting={settings.entra.peopleSearch}
                    checked={draft.entra.peopleSearch}
                    onChange={(peopleSearch) => entra({ peopleSearch })}
                  />
                  <SettingField
                    label={L.entra.readiness}
                    description={L.entra.readinessDescription}
                    setting={settings.entra.readinessObjectId}
                    value={draft.entra.readinessObjectId}
                    onChange={(readinessObjectId) =>
                      entra({ readinessObjectId })
                    }
                  />
                </div>
              </DialogSection>
            ) : null}
          </div>
        </DialogBody>
        {/* The answer sits beside the buttons, outside the scrolling form, so it is in view
            whenever it arrives. */}
        <DialogFooter className="flex-col sm:flex-col sm:items-stretch sm:justify-start">
          <div className="flex flex-col gap-3">
            {current === null && !pending ? (
              <Text as="p" variant="caption" tone="muted">
                {L.testFirst}
              </Text>
            ) : null}
            <TestOutcome
              result={current}
              pending={pending}
              pendingText={L.testing(L.testingVia[draft.provider])}
            />
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              ref={testButton}
              variant="secondary"
              disabled={pending}
              onClick={() => void test()}
              data-action="test-sign-in"
            >
              {L.test}
            </Button>
            <Button
              disabled={!canSave || pending}
              onClick={() => {
                if (current) onSave(draft, current);
              }}
              data-action="save-sign-in"
            >
              {L.save}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
