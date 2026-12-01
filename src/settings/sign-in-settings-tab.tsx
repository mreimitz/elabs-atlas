/**
 * DG-399 D7b (criterion 6, owner decision 2026-12-01): Settings → Administration → Sign-in.
 * A platform administrator changes the enterprise single sign-on settings after setup, for
 * example rotates the client secret.
 *
 * - The fields are the setup wizard's (`EnterpriseSignInForm`), Google left out: a field an
 *   environment key fixes shows its value read-only with the key, the client secret is empty
 *   with "A secret is saved" and left empty keeps it. The sign-in kind is never switched here
 *   and email and password is not offered.
 * - "Test sign-in" runs the test in a window of its own and shows the last result in plain
 *   words, with what the groups decide. "Save" (the one accent) is offered only when something
 *   changed, and after a change to a value a test proves only once a test of these values
 *   passed. A save says the new settings apply when Atlas restarts.
 * - Where they cannot be changed here (not single sign-on, or set only by environment keys)
 *   the server's plain sentence shows and no form.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, DialogSection, Text } from "@elabs-ai/components-ui";
import { isAbort, managedErrorMessage } from "../managed/client";
import { LoadFailure } from "../managed/load-failure";
import { EnterpriseSignInForm } from "../managed/setup/enterprise-sign-in-form";
import type { ProbeResult, SignInDraft } from "../managed/setup/setup-fixtures";
import { SETUP_LABELS } from "../managed/setup/setup-labels";
import {
  shownTestResult,
  signInErrors,
  testStanding,
} from "../managed/setup/setup-model";
import { TestOutcome } from "../managed/setup/setup-parts";
import {
  signInSettingsClient,
  type SignInSettingsClient,
  type SignInSettingsView,
} from "./sign-in-settings-client";
import {
  draftOf,
  hasChanges,
  needsTest,
  requestOf,
  settingsOf,
} from "./sign-in-settings-model";

const L = SETUP_LABELS.signIn;

export const SIGN_IN_SETTINGS_LABELS = {
  description:
    "How people sign in through your organization’s identity provider. Saved changes apply when Atlas restarts.",
  loading: "Loading the sign-in settings…",
  unavailableTitle: "Sign-in",
  lastTest: "The last test sign-in",
  testFirst: "Test sign-in with these settings before you save them.",
  noChanges: "Change a setting to save it.",
  saved: "Saved. The new settings apply when Atlas restarts.",
  unchanged: "Nothing changed, so nothing was saved.",
  test: L.test,
  save: L.save,
  saving: "Saving…",
  testing: L.testing(L.testingVia["enterprise-sso"]),
  testFailed: "The test sign-in could not be started.",
  cancelTest: "Cancel test",
  testCancelled: "Stopped waiting for the test sign-in. Start the test again.",
} as const;

const T = SIGN_IN_SETTINGS_LABELS;

type Load =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; view: SignInSettingsView };

export function AdminSignInSettingsTab({
  paused = false,
  client = signInSettingsClient(),
  publicOrigin = typeof window === "undefined" ? "" : window.location.origin,
}: {
  /** Writes are paused (an outage): Test and Save wait. */
  paused?: boolean;
  client?: SignInSettingsClient;
  /** This Atlas's address, for the addresses the provider must know. */
  publicOrigin?: string;
}) {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    setLoad({ status: "loading" });
    client.read(request.signal).then(
      (view) => {
        if (!request.signal.aborted) setLoad({ status: "ready", view });
      },
      (error: unknown) => {
        if (request.signal.aborted || isAbort(error)) return;
        setLoad({ status: "error", message: managedErrorMessage(error) });
      },
    );
    return () => request.abort();
  }, [client, attempt]);

  if (load.status === "loading")
    return (
      <div data-settings-section="sign-in" data-state="loading">
        <Text tone="muted">{T.loading}</Text>
      </div>
    );
  if (load.status === "error")
    return (
      <div data-settings-section="sign-in" data-state="error">
        <LoadFailure
          neutral
          message={load.message}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      </div>
    );
  const { view } = load;
  if (!view.editable || !view.sso)
    return (
      <div data-settings-section="sign-in" data-state="unavailable">
        <DialogSection title={T.unavailableTitle}>
          <Text as="p" tone="muted" data-slot="sign-in-settings-unavailable">
            {view.message}
          </Text>
        </DialogSection>
      </div>
    );
  return (
    <SignInSettingsForm
      view={view}
      client={client}
      paused={paused}
      publicOrigin={publicOrigin}
    />
  );
}

function SignInSettingsForm({
  view: loaded,
  client,
  paused,
  publicOrigin,
}: {
  view: SignInSettingsView;
  client: SignInSettingsClient;
  paused: boolean;
  publicOrigin: string;
}) {
  const [view, setView] = useState(loaded);
  const sso = view.sso!;
  const [initial, setInitial] = useState(() => draftOf(sso));
  const [draft, setDraft] = useState(initial);
  const [touched, setTouched] = useState(false);
  const [tested, setTested] = useState<{
    of: SignInDraft;
    answer: ProbeResult;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // The newest test's number: an older test that answers late is ignored.
  const run = useRef(0);
  const testButton = useRef<HTMLButtonElement>(null);

  const settings = settingsOf(sso);
  const errors = signInErrors(
    draft,
    sso.clientSecret.secretSet === true,
    settings,
  );
  const changed = hasChanges(draft, initial, sso);
  const mustTest = needsTest(draft, initial, sso);
  const standing = tested ? testStanding(tested.of, draft) : "stale";
  const current =
    tested && standing !== "stale"
      ? shownTestResult(tested.answer, standing, L.sso.groupsStale)
      : null;
  // A provider value changed: only a test of exactly these values speaks for them.
  const result = mustTest ? current : (current ?? view.signInTest);
  const canSave =
    changed && (!mustTest || current?.kind === "success") && !paused;

  const update = useCallback((next: SignInDraft) => {
    setNotice(null);
    setProblem(null);
    setDraft(next);
  }, []);

  async function test() {
    setTouched(true);
    setNotice(null);
    setProblem(null);
    if (Object.keys(errors).length > 0) return;
    const of = draft;
    const mine = ++run.current;
    setPending(true);
    let answer: ProbeResult;
    try {
      answer = await client.test(requestOf(of, sso));
    } catch (error) {
      if (isAbort(error)) return;
      answer = {
        kind: "failure",
        message:
          error instanceof Error ? managedErrorMessage(error) : T.testFailed,
      };
    }
    if (mine !== run.current) return;
    setTested({ of, answer });
    setPending(false);
    testButton.current?.focus();
  }

  // Leaving the tab while a test waits stops the wait (its channel and timer).
  useEffect(
    () => () => {
      run.current++;
      client.cancelTest();
    },
    [client],
  );

  /** Stops waiting for the test sign-in; its late answer is ignored. */
  function cancelTest() {
    run.current++;
    client.cancelTest();
    setPending(false);
    setNotice(T.testCancelled);
    testButton.current?.focus();
  }

  async function save() {
    setTouched(true);
    setNotice(null);
    setProblem(null);
    if (!canSave || Object.keys(errors).length > 0) return;
    setSaving(true);
    try {
      const saved = await client.save(requestOf(draft, sso));
      const nextSso = saved.settings.sso;
      setView(saved.settings);
      if (nextSso) {
        const next = draftOf(nextSso);
        setInitial(next);
        setDraft(next);
      }
      setTested(null);
      setTouched(false);
      setNotice(saved.restart ? T.saved : T.unchanged);
    } catch (error) {
      setProblem(managedErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  const hint = pending
    ? null
    : mustTest && !current
      ? T.testFirst
      : !changed && !notice
        ? T.noChanges
        : null;

  return (
    <div
      className="flex flex-col gap-8"
      data-settings-section="sign-in"
      data-state="editable"
    >
      <Text as="p" tone="muted" data-slot="sign-in-settings-intro">
        {T.description}
      </Text>
      <EnterpriseSignInForm
        draft={draft}
        settings={settings}
        publicOrigin={publicOrigin}
        errors={touched ? errors : {}}
        onChange={update}
        google={false}
      />
      <div
        className="flex flex-col gap-3 border-t border-rule pt-4"
        data-slot="sign-in-settings-actions"
      >
        {result && !pending ? (
          <Text as="p" variant="caption" tone="muted">
            {T.lastTest}
          </Text>
        ) : null}
        <TestOutcome
          result={result}
          pending={pending}
          pendingText={T.testing}
        />
        {pending ? (
          <div>
            <Button
              variant="secondary"
              size="sm"
              onClick={cancelTest}
              data-action="cancel-test-sign-in"
            >
              {T.cancelTest}
            </Button>
          </div>
        ) : null}
        {problem ? (
          <p role="alert" className="text-sm text-muted-foreground">
            {problem}
          </p>
        ) : null}
        <p
          role="status"
          className="text-sm text-muted-foreground empty:hidden"
          data-slot="sign-in-settings-notice"
        >
          {notice ?? ""}
        </p>
        {hint ? (
          <Text as="p" variant="caption" tone="muted">
            {hint}
          </Text>
        ) : null}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            ref={testButton}
            variant="secondary"
            disabled={saving || paused}
            onClick={() => void test()}
            data-action="test-sign-in"
          >
            {T.test}
          </Button>
          <Button
            disabled={!canSave || pending || saving}
            onClick={() => void save()}
            data-action="save-sign-in"
          >
            {saving ? T.saving : T.save}
          </Button>
        </div>
      </div>
    </div>
  );
}
