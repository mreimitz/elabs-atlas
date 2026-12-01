/**
 * DG-401: the dialog that sets up one sign-in method. It holds the provider's form (contract
 * D, D5 setup fields), the admission rule (D3) and the test sign-in. Save is the one accent and
 * stays off until a test of the form as it stands has worked, so a deployment never saves a
 * sign-in nobody could use; the server checks the same (slice B). Test can be pressed again
 * while one runs (a closed or lost sign-in window): the newer test wins. Atlas's own sign-in
 * with Google off (email and password alone) has nothing to test: Test is not shown and Save
 * needs only a complete form.
 *
 * DG-399: enterprise single sign-on draws its own sections (`EnterpriseSignInForm`). Its test
 * answers for the provider's values; editing the group mapping keeps the pass (the server's
 * digest leaves the mapping out) but marks what the groups decided for the tester as out of
 * date until the next test. A field an environment key fixes is never sent.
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
import {
  SetupEndedError,
  SetupRefusedError,
  type AdmissionPolicy,
  type ProbeResult,
  type SetupApi,
  type SetupCapabilities,
  type SetupState,
  type SignInDraft,
  type SignInSettings,
} from "./setup-fixtures";
import { EnterpriseSignInForm } from "./enterprise-sign-in-form";
import { SETUP_LABELS } from "./setup-labels";
import {
  admissionFormsFor,
  googleRedirectUri,
  providerSecretHeld,
  shownTestResult,
  signInErrors,
  signInNeedsTest,
  signInRequest,
  testStanding,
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
  capabilities,
  publicOrigin,
  initial,
  api,
  onSave,
  onEnded = () => undefined,
  returnFocus,
  initialResult = null,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: SignInSettings;
  capabilities: SetupCapabilities;
  /** This Atlas's address, for the redirect URI Google must allow. */
  publicOrigin: string;
  /** The draft as it was when the dialog opened; Cancel returns to it. */
  initial: SignInDraft;
  api: SetupApi;
  /** After the server saved the draft: the draft, its passed test, the state it answered. */
  onSave: (draft: SignInDraft, result: ProbeResult, state: SetupState) => void;
  /** The setup session ended (404): the flow returns to the token. */
  onEnded?: () => void;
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
  const [saving, setSaving] = useState(false);
  const [saveFailure, setSaveFailure] = useState<ProbeResult | null>(null);
  // The newest test's number: an older test that answers late is ignored.
  const run = useRef(0);
  const testButton = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    run.current += 1;
    setDraft(initial);
    setTouched(false);
    setPending(false);
    setSaveFailure(null);
    setResult(initialResult ? { of: initial, answer: initialResult } : null);
    // Reset on every open only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const providerName = L.providers[draft.provider].name;
  const errors = signInErrors(
    draft,
    providerSecretHeld(draft, settings),
    settings,
  );
  const shown = touched ? errors : {};
  // A test answers for the form it ran on; a change to what it proved asks for a new test.
  // Under single sign-on a group mapping edit keeps the pass but not the groups' answer.
  const standing = result ? testStanding(result.of, draft) : "stale";
  const current =
    result && standing !== "stale"
      ? shownTestResult(result.answer, standing, L.sso.groupsStale)
      : null;
  const needsTest = signInNeedsTest(draft);
  const canSave = needsTest ? current?.kind === "success" : true;

  const update = (next: SignInDraft) => {
    setSaveFailure(null);
    setDraft(next);
  };
  const entra = (patch: Partial<SignInDraft["entra"]>) =>
    update({ ...draft, entra: { ...draft.entra, ...patch } });
  const personal = (patch: Partial<SignInDraft["personal"]>) =>
    update({ ...draft, personal: { ...draft.personal, ...patch } });

  async function test() {
    setTouched(true);
    setSaveFailure(null);
    if (Object.keys(errors).length > 0) return;
    const of = draft;
    const mine = ++run.current;
    setPending(true);
    let answer: ProbeResult;
    try {
      answer = await api.testSignIn(signInRequest(of, settings));
    } catch (error) {
      if (error instanceof SetupEndedError) return onEnded();
      answer = {
        kind: "failure",
        message:
          error instanceof SetupRefusedError || error instanceof Error
            ? error.message
            : "The test sign-in could not be started.",
      };
    }
    if (mine !== run.current) return;
    setResult({ of, answer });
    setPending(false);
    testButton.current?.focus();
  }

  async function save() {
    if (needsTest && !current) return;
    // A passed single sign-on test survives a group edit, so the form is checked here too.
    setTouched(true);
    if (Object.keys(errors).length > 0) return;
    // Saved without a test: the wizard shows it as saved, never as tested.
    const answer: ProbeResult = (needsTest ? current : null) ?? {
      kind: "success",
      message: L.savedUntested,
    };
    setSaving(true);
    setSaveFailure(null);
    try {
      onSave(
        draft,
        answer,
        await api.saveSignIn(signInRequest(draft, settings)),
      );
    } catch (error) {
      if (error instanceof SetupEndedError) return onEnded();
      setSaveFailure({
        kind: "failure",
        message:
          error instanceof SetupRefusedError
            ? error.message
            : "Atlas could not save this sign-in. Check that it is running and try again.",
      });
    } finally {
      setSaving(false);
    }
  }

  const admissionChoices = admissionFormsFor(draft.provider, capabilities).map(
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
            ) : draft.provider === "enterprise-sso" ? (
              <EnterpriseSignInForm
                draft={draft}
                settings={settings}
                publicOrigin={publicOrigin}
                errors={shown}
                onChange={update}
              />
            ) : (
              <>
                {/* Google is optional while email and password is on (owner decision
                    2026-11-29): both fields left empty turn it off. Save needs a passed
                    Google test only while Google is on. */}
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
                      required={!draft.personal.emailPassword}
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
                      required={!draft.personal.emailPassword}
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
            {/* Single sign-on admits by its mapped groups only: its form holds them. */}
            {draft.provider === "enterprise-sso" ? null : (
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
            )}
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
            {(current === null || !needsTest) && !pending && !saveFailure ? (
              <Text as="p" variant="caption" tone="muted">
                {needsTest ? L.testFirst : L.noTest}
              </Text>
            ) : null}
            <TestOutcome
              result={saveFailure ?? (needsTest ? current : null)}
              pending={pending}
              pendingText={L.testing(L.testingVia[draft.provider])}
            />
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            {needsTest ? (
              <Button
                ref={testButton}
                variant="secondary"
                disabled={saving}
                onClick={() => void test()}
                data-action="test-sign-in"
              >
                {L.test}
              </Button>
            ) : null}
            <Button
              disabled={!canSave || pending || saving}
              onClick={() => void save()}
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
