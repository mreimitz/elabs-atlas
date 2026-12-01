/**
 * DG-401: the four setup steps on the sign-in card, at `/setup` (slice C2) and in the design
 * preview (`preview/`, with the stand-in server of `setup-fixtures.ts`). Each step saves on
 * Continue and keeps the state the server answers; Finish completes setup.
 *
 * Controls per sheet (`.claude/rules/ui-controls.md`): Continue or Finish setup is the one
 * accent; Back and each step's test or Set up are gray plates.
 */
import { useId, useRef, useState } from "react";
import {
  Badge,
  Button,
  FieldControl,
  FieldLabel,
  FieldRoot,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Text,
  Wizard,
  WizardStep,
  WizardSteps,
} from "@elabs-ai/components-ui";
import {
  SetupEndedError,
  SetupRefusedError,
  type IdentityKind,
  type MailAdapter,
  type MailDraft,
  type OrganizationDraft,
  type ProbeResult,
  type SetupAdministrator,
  type SetupApi,
  type SetupState,
  type SignInDraft,
} from "./setup-fixtures";
import { SETUP_LABELS } from "./setup-labels";
import {
  SETUP_STEPS,
  admissionFormsFor,
  administratorChoices,
  administratorErrors,
  canContinue,
  mailDraft,
  mailErrors,
  organizationDraft,
  organizationErrors,
  providerChoices,
  ownMailboxOffered,
  signInDraft,
  signInNeedsTest,
  type AdministratorChoice,
  type SetupStepId,
  type TypedAdministratorDraft,
} from "./setup-model";
import {
  ChoiceList,
  SettingField,
  SetupFrame,
  SetupHeading,
  TestOutcome,
} from "./setup-parts";
import { SignInProviderDialog } from "./sign-in-provider-dialog";

/** Where the preview opens the wizard; the product always starts at the first step. */
export interface WizardStart {
  step?: SetupStepId;
  provider?: IdentityKind;
  signInSaved?: ProbeResult;
  dialogOpen?: boolean;
  dialogResult?: ProbeResult;
  mailResult?: ProbeResult;
  testRecipient?: string;
}

/**
 * A save the server refused: its plain reason is shown above the buttons. A setup session
 * that ended (404) leaves the wizard for the token (`onEnded`); anything else is a plain
 * failure, never a stack trace.
 */
function failureOf(error: unknown): ProbeResult {
  return {
    kind: "failure",
    message:
      error instanceof SetupRefusedError
        ? error.message
        : "Atlas could not save this step. Check that it is running and try again.",
  };
}

export function SetupWizard({
  api,
  state: initialState,
  start = {},
  onComplete,
  onEnded = () => undefined,
}: {
  api: SetupApi;
  state: SetupState;
  start?: WizardStart;
  onComplete: (administrator: SetupAdministrator) => void;
  onEnded?: () => void;
}) {
  const titleId = useId();
  // The server's state as of the last save; every step's fixed fields and held secrets.
  const [state, setState] = useState(initialState);
  const [saveFailure, setSaveFailure] = useState<ProbeResult | null>(null);
  const [index, setIndex] = useState(
    Math.max(
      0,
      SETUP_STEPS.findIndex((s) => s.id === (start.step ?? "organization")),
    ),
  );
  const [organization, setOrganization] = useState(() =>
    organizationDraft(state),
  );
  const [orgTouched, setOrgTouched] = useState(false);
  const [signIn, setSignIn] = useState<SignInDraft>(() => {
    const draft = signInDraft(state);
    if (!start.provider || start.provider === draft.provider) return draft;
    return {
      ...draft,
      provider: start.provider,
      admission:
        admissionFormsFor(start.provider, state.capabilities)[0] ??
        "invitation",
    };
  });
  const [signInSaved, setSignInSaved] = useState<ProbeResult | null>(
    start.signInSaved ?? null,
  );
  const [mail, setMail] = useState<MailDraft>(() => mailDraft(state));
  const [mailTouched, setMailTouched] = useState(false);
  const [mailResult, setMailResult] = useState<{
    of: MailDraft;
    answer: ProbeResult;
  } | null>(null);
  const [finishing, setFinishing] = useState(false);
  // The first administrator: the tested account, or one typed here (owner decision 2026-12-01).
  const [adminPicked, setAdminPicked] = useState<AdministratorChoice | null>(
    null,
  );
  const [typedAdmin, setTypedAdmin] = useState<TypedAdministratorDraft>({
    email: "",
    password: "",
    name: "",
  });
  const [adminTouched, setAdminTouched] = useState(false);
  const adminChoices = administratorChoices(signIn);
  const adminChoice =
    adminPicked && adminChoices.includes(adminPicked)
      ? adminPicked
      : (adminChoices[0] ?? null);

  // The preview may open on a mail answer already shown.
  const [mailStart] = useState(() =>
    start.mailResult ? { of: mail, answer: start.mailResult } : null,
  );
  const mailAnswer =
    (mailResult ?? mailStart)?.of === mail
      ? (mailResult ?? mailStart)!.answer
      : null;

  const step = SETUP_STEPS[index]!;
  const copy = SETUP_LABELS.steps[step.id];
  const currentMailErrors = mailErrors(
    mail,
    state.mail.smtp.password.secretSet === true,
  );
  const ready = canContinue(step.id, {
    organization,
    signInTested: signInSaved,
    mail,
    mailErrors: currentMailErrors,
    mailTested: mailAnswer,
    administrator: state.administrator,
    administratorChoice: adminChoice,
    typedAdministrator: typedAdmin,
  });
  const last = index === SETUP_STEPS.length - 1;
  // A typed administrator's Finish stays pressable, so pressing it shows what is missing.
  const typing = step.id === "administrator" && adminChoice === "typed";

  /** Runs one server call; a refusal is shown, an ended session leaves the wizard. */
  async function guarded(work: () => Promise<void>): Promise<void> {
    setSaveFailure(null);
    setFinishing(true);
    try {
      await work();
    } catch (error) {
      if (error instanceof SetupEndedError) return onEnded();
      setSaveFailure(failureOf(error));
    } finally {
      setFinishing(false);
    }
  }

  async function next() {
    if (step.id === "organization") setOrgTouched(true);
    if (step.id === "email") setMailTouched(true);
    if (step.id === "administrator") setAdminTouched(true);
    if (!ready) return;
    await guarded(async () => {
      if (step.id === "organization")
        setState(await api.saveOrganization(organization));
      if (step.id === "email") setState(await api.saveMail(mail));
      if (!last) return setIndex(index + 1);
      if (adminChoice === "typed") {
        const email = typedAdmin.email.trim();
        const name = typedAdmin.name.trim();
        await api.complete({
          email,
          password: typedAdmin.password,
          ...(name ? { name } : {}),
        });
        return onComplete({
          // Under single sign-on the typed account is its break-glass administrator.
          provider:
            signIn.provider === "enterprise-sso"
              ? "enterprise-sso"
              : "better-auth",
          name: name || email,
          email,
        });
      }
      const administrator = state.administrator;
      await api.complete();
      if (administrator) onComplete(administrator);
    });
  }

  return (
    <SetupFrame
      wide
      titleId={titleId}
      sheet={SETUP_LABELS.sheet(index + 1, step.title)}
      panelTitle={copy.panelTitle}
      panelBody={copy.panelBody}
    >
      <Wizard
        steps={SETUP_STEPS.map(({ id, title }) => ({ id, title }))}
        step={index}
        onStepChange={setIndex}
        className="flex flex-col gap-8"
        data-step={step.id}
      >
        <WizardSteps />
        <SetupHeading
          id={titleId}
          title={copy.title}
          body={copy.body}
          size="title"
        />
        <WizardStep step={0} className="outline-none">
          {index === 0 ? (
            <OrganizationStep
              state={state}
              draft={organization}
              onChange={setOrganization}
              touched={orgTouched}
            />
          ) : null}
        </WizardStep>
        <WizardStep step={1} className="outline-none">
          {index === 1 ? (
            <SignInStep
              api={api}
              state={state}
              draft={signIn}
              saved={signInSaved}
              start={start}
              onSaved={setState}
              onEnded={onEnded}
              onChange={(draft, saved) => {
                setSignIn(draft);
                setSignInSaved(saved);
                // The mailbox choice depends on the sign-in method.
                if (
                  !ownMailboxOffered(draft) &&
                  mail.adapter === "graph-delegated"
                )
                  setMail({ ...mail, adapter: "smtp" });
              }}
            />
          ) : null}
        </WizardStep>
        <WizardStep step={2} className="outline-none">
          {index === 2 ? (
            <EmailStep
              api={api}
              state={state}
              signIn={signIn}
              draft={mail}
              onChange={setMail}
              touched={mailTouched}
              errors={currentMailErrors}
              answer={mailAnswer}
              onAnswer={(of, answer) => setMailResult({ of, answer })}
              defaultRecipient={start.testRecipient ?? ""}
            />
          ) : null}
        </WizardStep>
        <WizardStep step={3} className="outline-none">
          {index === 3 ? (
            <AdministratorStep
              administrator={state.administrator}
              choices={adminChoices}
              choice={adminChoice}
              onChoice={setAdminPicked}
              typed={typedAdmin}
              onTyped={setTypedAdmin}
              touched={adminTouched}
              signIn={signIn}
              mail={mail}
              organization={organization}
            />
          ) : null}
        </WizardStep>
        <div className="flex flex-col gap-3 border-t border-rule pt-6">
          {saveFailure ? <TestOutcome result={saveFailure} /> : null}
          <div className="flex items-center justify-between gap-3">
            {index > 0 ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setSaveFailure(null);
                  setIndex(index - 1);
                }}
                disabled={finishing}
              >
                {SETUP_LABELS.back}
              </Button>
            ) : (
              <span />
            )}
            <Button
              onClick={() => void next()}
              disabled={
                finishing ||
                ((step.id === "sign-in" ||
                  step.id === "email" ||
                  (step.id === "administrator" && !typing)) &&
                  !ready)
              }
              aria-describedby={!ready ? `${titleId}-hint` : undefined}
              data-action={last ? "finish-setup" : "continue"}
            >
              {finishing
                ? SETUP_LABELS.working
                : last
                  ? SETUP_LABELS.finish
                  : SETUP_LABELS.continue}
            </Button>
          </div>
          <Text
            as="p"
            variant="caption"
            tone="muted"
            id={`${titleId}-hint`}
            className="min-h-5 text-end"
          >
            {!ready && step.id === "sign-in"
              ? SETUP_LABELS.signIn.continueHint
              : !ready && step.id === "email"
                ? SETUP_LABELS.email.continueHint
                : ""}
          </Text>
        </div>
      </Wizard>
    </SetupFrame>
  );
}

function OrganizationStep({
  state,
  draft,
  onChange,
  touched,
}: {
  state: SetupState;
  draft: OrganizationDraft;
  onChange: (draft: OrganizationDraft) => void;
  touched: boolean;
}) {
  const L = SETUP_LABELS.organization;
  const errors = touched ? organizationErrors(draft) : {};
  const { organization } = state;
  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-5 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <SettingField
          label={L.name}
          description={L.nameDescription}
          setting={organization.name}
          value={draft.name}
          onChange={(name) => onChange({ ...draft, name })}
          error={errors.name}
          autoComplete="organization"
          required
        />
        <SettingField
          label={L.shortName}
          description={L.shortNameDescription}
          setting={organization.shortName}
          value={draft.shortName}
          onChange={(shortName) => onChange({ ...draft, shortName })}
          error={errors.shortName}
          required
        />
      </div>
      <SettingField
        label={L.publicOrigin}
        description={L.publicOriginDescription}
        setting={organization.publicOrigin}
        value={organization.publicOrigin.value}
        onChange={() => undefined}
        type="url"
      />
    </div>
  );
}

function SignInStep({
  api,
  state,
  draft,
  saved,
  start,
  onSaved,
  onEnded,
  onChange,
}: {
  api: SetupApi;
  state: SetupState;
  draft: SignInDraft;
  saved: ProbeResult | null;
  start: WizardStart;
  onSaved: (state: SetupState) => void;
  onEnded: () => void;
  onChange: (draft: SignInDraft, saved: ProbeResult | null) => void;
}) {
  const L = SETUP_LABELS.signIn;
  const [open, setOpen] = useState(start.dialogOpen ?? false);
  const opener = useRef<HTMLButtonElement>(null);
  const providers = providerChoices(state.signIn, state.capabilities);
  const name = L.providers[draft.provider].name;
  return (
    <div className="flex flex-col gap-5">
      <ChoiceList
        legend={L.methodLegend}
        name="identity-provider"
        value={draft.provider}
        // Fixed to Atlas's own sign-in, the key still leaves two methods to pick from.
        setting={providers.open ? undefined : state.signIn.provider}
        onChange={(provider) =>
          onChange(
            {
              ...draft,
              provider,
              // Each provider has its own admission forms; start from its first.
              admission:
                admissionFormsFor(provider, state.capabilities)[0] ??
                "invitation",
            },
            null,
          )
        }
        choices={providers.kinds.map(({ kind, locked }) => ({
          value: kind,
          ...L.providers[kind],
          ...(locked
            ? {
                disabled: true,
                note:
                  locked.by === "method"
                    ? L.providerLocked(locked.key)
                    : L.personalLocked(locked.key),
              }
            : {}),
        }))}
      />
      <div
        data-slot="sign-in-method-status"
        data-tested={saved?.kind === "success" ? "true" : "false"}
        className="flex items-center justify-between gap-4 rounded-lg bg-muted px-4 py-3"
      >
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-body font-medium">{name}</span>
          {saved?.kind === "success" ? (
            <Badge variant="success" className="w-fit">
              {signInNeedsTest(draft) ? L.tested : L.saved}
            </Badge>
          ) : (
            <Text as="span" variant="caption" tone="muted">
              {L.notSetUp}
            </Text>
          )}
        </div>
        <Button
          ref={opener}
          variant="secondary"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          data-action="open-sign-in-setup"
        >
          {saved ? L.change : L.setUp}
        </Button>
      </div>
      <SignInProviderDialog
        open={open}
        onOpenChange={setOpen}
        returnFocus={() => opener.current?.focus()}
        settings={state.signIn}
        capabilities={state.capabilities}
        publicOrigin={state.organization.publicOrigin.value}
        initial={draft}
        api={api}
        initialResult={start.dialogResult ?? null}
        onEnded={onEnded}
        onSave={(next, result, saved) => {
          onSaved(saved);
          onChange(next, result);
          setOpen(false);
        }}
      />
    </div>
  );
}

function EmailStep({
  api,
  state,
  signIn,
  draft,
  onChange,
  touched,
  errors,
  answer,
  onAnswer,
  defaultRecipient,
}: {
  api: SetupApi;
  state: SetupState;
  signIn: SignInDraft;
  draft: MailDraft;
  onChange: (draft: MailDraft) => void;
  touched: boolean;
  errors: Readonly<Record<string, string>>;
  answer: ProbeResult | null;
  onAnswer: (of: MailDraft, answer: ProbeResult) => void;
  defaultRecipient: string;
}) {
  const L = SETUP_LABELS.email;
  const id = useId();
  const [recipient, setRecipient] = useState(defaultRecipient);
  const [pending, setPending] = useState(false);
  const [tried, setTried] = useState(false);
  const { smtp } = state.mail;
  const shown = touched || tried ? errors : {};
  const recipientError =
    tried && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient.trim())
      ? "Enter an address you can read."
      : undefined;
  const set = (patch: Partial<MailDraft["smtp"]>) =>
    onChange({ ...draft, smtp: { ...draft.smtp, ...patch } });
  const ownMailbox = ownMailboxOffered(signIn);

  async function test() {
    setTried(true);
    if (
      Object.keys(errors).length > 0 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient.trim())
    )
      return;
    const of = draft;
    setPending(true);
    try {
      onAnswer(of, await api.sendTestMessage(of, recipient.trim()));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <ChoiceList<MailAdapter>
        legend={L.modeLegend}
        name="mail-adapter"
        value={draft.adapter}
        setting={state.mail.adapter}
        onChange={(adapter) => onChange({ ...draft, adapter })}
        choices={(["graph-delegated", "smtp", "none"] as const).map(
          (value) => ({
            value,
            ...L.modes[value],
            disabled: value === "graph-delegated" && !ownMailbox,
            note:
              value === "graph-delegated" && !ownMailbox
                ? L.ownMailboxNeedsDelegated
                : undefined,
          }),
        )}
      />
      {draft.adapter === "smtp" ? (
        <div className="flex flex-col gap-4 border-t border-rule pt-5">
          <Text variant="eyebrow" tone="muted">
            {L.smtp.section}
          </Text>
          <div className="grid gap-4 sm:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]">
            <SettingField
              label={L.smtp.host}
              setting={smtp.host}
              value={draft.smtp.host}
              onChange={(host) => set({ host })}
              error={shown.host}
              required
            />
            <SettingField
              label={L.smtp.port}
              setting={smtp.port}
              value={draft.smtp.port}
              onChange={(port) => set({ port })}
              error={shown.port}
              inputMode="numeric"
              required
            />
          </div>
          <FieldRoot className="flex flex-col gap-1.5">
            <FieldLabel>{L.smtp.security}</FieldLabel>
            <Select
              value={draft.smtp.security}
              onValueChange={(security) =>
                set({ security: security as MailDraft["smtp"]["security"] })
              }
            >
              <FieldControl>
                <SelectTrigger id={`${id}-security`}>
                  <SelectValue />
                </SelectTrigger>
              </FieldControl>
              <SelectContent>
                {(["starttls", "tls", "none"] as const).map((value) => (
                  <SelectItem key={value} value={value}>
                    {L.smtp.securityOptions[value]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldRoot>
          <div className="grid gap-4 sm:grid-cols-2">
            <SettingField
              label={L.smtp.username}
              description={L.smtp.usernameDescription}
              setting={smtp.username}
              value={draft.smtp.username}
              onChange={(username) => set({ username })}
              autoComplete="off"
            />
            <SettingField
              label={L.smtp.password}
              setting={smtp.password}
              value={draft.smtp.password}
              onChange={(password) => set({ password })}
              error={shown.password}
              type="password"
              autoComplete="new-password"
            />
          </div>
          <SettingField
            label={L.smtp.sender}
            description={L.smtp.senderDescription}
            setting={smtp.sender}
            value={draft.smtp.sender}
            onChange={(sender) => set({ sender })}
            error={shown.sender}
            type="email"
            required
          />
        </div>
      ) : null}
      {draft.adapter !== "smtp" ? (
        // Only an SMTP server has something to test in setup (the server says so too).
        <Text as="p" tone="muted">
          {draft.adapter === "none" ? L.noneNote : L.ownMailboxNote}
        </Text>
      ) : (
        <div className="flex flex-col gap-3 border-t border-rule pt-5">
          <div className="flex items-end gap-3">
            <div className="min-w-0 flex-1">
              <SettingField
                label={L.testTo}
                value={recipient}
                onChange={setRecipient}
                error={recipientError}
                type="email"
                autoComplete="email"
              />
            </div>
            <Button
              variant="secondary"
              disabled={pending}
              onClick={() => void test()}
              data-action="send-test-message"
              className={recipientError ? "mb-7" : undefined}
            >
              {L.test}
            </Button>
          </div>
          <TestOutcome
            result={answer}
            pending={pending}
            pendingText={L.testing}
          />
        </div>
      )}
    </div>
  );
}

/**
 * The first administrator (owner decision 2026-12-01): the person whose test sign-in passed,
 * shown and never typed, wherever a test runs; or, with Atlas's own sign-in and email and
 * password on, a new account typed here. With both offered, a choice picks one.
 */
function AdministratorStep({
  administrator,
  choices,
  choice,
  onChoice,
  typed,
  onTyped,
  touched,
  signIn,
  mail,
  organization,
}: {
  administrator: SetupAdministrator | null;
  choices: readonly AdministratorChoice[];
  choice: AdministratorChoice | null;
  onChoice: (choice: AdministratorChoice) => void;
  typed: TypedAdministratorDraft;
  onTyped: (typed: TypedAdministratorDraft) => void;
  touched: boolean;
  signIn: SignInDraft;
  mail: MailDraft;
  organization: OrganizationDraft;
}) {
  const L = SETUP_LABELS.administrator;
  const provider = SETUP_LABELS.signIn.providers[signIn.provider].name;
  const errors = touched ? administratorErrors(typed) : {};
  return (
    <div className="flex flex-col gap-6">
      {choices.length > 1 ? (
        <ChoiceList<AdministratorChoice>
          legend={L.choiceLegend}
          name="administrator-choice"
          value={choice ?? choices[0]!}
          onChange={onChoice}
          choices={choices.map((value) => ({ value, ...L.choices[value] }))}
        />
      ) : null}
      {choice === "typed" ? (
        <div
          className="flex flex-col gap-4"
          data-slot="setup-typed-administrator"
        >
          {signIn.provider === "enterprise-sso" ? (
            // Owner decision 2026-12-01, Q1: never the tested identity under single sign-on.
            <Text as="p" tone="muted" data-slot="setup-break-glass">
              {L.breakGlass}
            </Text>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <SettingField
              label={L.typedEmail}
              value={typed.email}
              onChange={(email) => onTyped({ ...typed, email })}
              error={errors.email}
              type="email"
              autoComplete="username"
              required
            />
            <SettingField
              label={L.typedName}
              description={L.typedNameDescription}
              value={typed.name}
              onChange={(name) => onTyped({ ...typed, name })}
              error={errors.name}
              autoComplete="name"
            />
          </div>
          <SettingField
            label={L.typedPassword}
            description={L.typedPasswordDescription}
            value={typed.password}
            onChange={(password) => onTyped({ ...typed, password })}
            error={errors.password}
            type="password"
            autoComplete="new-password"
            required
          />
        </div>
      ) : administrator ? (
        <div className="flex flex-col gap-2" data-slot="setup-administrator">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1.5 text-body">
            <dt className="text-muted-foreground">{L.name}</dt>
            <dd>{administrator.name}</dd>
            <dt className="text-muted-foreground">{L.email}</dt>
            <dd>{administrator.email}</dd>
            <dt className="text-muted-foreground">{L.provider}</dt>
            <dd>
              {SETUP_LABELS.signIn.providers[administrator.provider].name}
            </dd>
          </dl>
          <Text as="p" variant="caption" tone="muted">
            {L.retest}
          </Text>
        </div>
      ) : (
        <Text as="p" tone="muted">
          {L.missing}
        </Text>
      )}
      <div className="flex flex-col gap-2 border-t border-rule pt-5">
        <Text variant="eyebrow" tone="muted">
          {L.summary}
        </Text>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1.5 text-body">
          <dt className="text-muted-foreground">
            {SETUP_LABELS.steps.organization.title}
          </dt>
          <dd>{organization.name}</dd>
          <dt className="text-muted-foreground">
            {SETUP_LABELS.signIn.methodLegend}
          </dt>
          <dd>{provider}</dd>
          <dt className="text-muted-foreground">
            {SETUP_LABELS.signIn.admission.label}
          </dt>
          <dd>
            {signIn.provider === "enterprise-sso"
              ? SETUP_LABELS.signIn.sso.admission
              : SETUP_LABELS.signIn.admission.options[signIn.admission]}
          </dd>
          <dt className="text-muted-foreground">
            {SETUP_LABELS.steps.email.title}
          </dt>
          <dd>{SETUP_LABELS.email.modes[mail.adapter].name}</dd>
        </dl>
      </div>
    </div>
  );
}
