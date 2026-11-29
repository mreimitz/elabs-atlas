/**
 * DG-401 (design prototype): the four setup steps on the sign-in card. Not mounted in the
 * product: only the development preview (`preview/`) renders it, with stand-in data from
 * `setup-fixtures.ts`.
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
  FileUpload,
  FileUploadDropzone,
  FileUploadItem,
  FileUploadList,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Text,
  type UploadFile,
  Wizard,
  WizardStep,
  WizardSteps,
} from "@elabs-ai/components-ui";
import type {
  AdministratorDraft,
  IdentityKind,
  MailAdapter,
  MailDraft,
  OrganizationDraft,
  ProbeResult,
  SetupApi,
  SetupDraft,
  SetupState,
  SignInDraft,
} from "./setup-fixtures";
import { SETUP_LABELS } from "./setup-labels";
import {
  SETUP_STEPS,
  administratorErrors,
  canContinue,
  mailDraft,
  mailErrors,
  offeredProviders,
  organizationDraft,
  organizationErrors,
  ownMailboxOffered,
  signInDraft,
  type SetupStepId,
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
  administrator?: AdministratorDraft;
  testRecipient?: string;
}

export function SetupWizard({
  api,
  state,
  start = {},
  onComplete,
}: {
  api: SetupApi;
  state: SetupState;
  start?: WizardStart;
  onComplete: (draft: SetupDraft) => void;
}) {
  const titleId = useId();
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
      admission: start.provider === "entra" ? "directory-groups" : "invitation",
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
  const [administrator, setAdministrator] = useState<AdministratorDraft>(
    start.administrator ?? { displayName: "", email: "" },
  );
  const [adminTouched, setAdminTouched] = useState(false);
  const [finishing, setFinishing] = useState(false);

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
    administrator,
  });
  const last = index === SETUP_STEPS.length - 1;

  async function next() {
    if (step.id === "organization") setOrgTouched(true);
    if (step.id === "email") setMailTouched(true);
    if (step.id === "administrator") setAdminTouched(true);
    if (!ready) return;
    if (!last) return setIndex(index + 1);
    setFinishing(true);
    const draft: SetupDraft = { organization, signIn, mail, administrator };
    try {
      await api.complete(draft);
      onComplete(draft);
    } finally {
      setFinishing(false);
    }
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
              draft={administrator}
              onChange={setAdministrator}
              touched={adminTouched}
              signIn={signIn}
              mail={mail}
              organization={organization}
            />
          ) : null}
        </WizardStep>
        <div className="flex flex-col gap-3 border-t border-rule pt-6">
          <div className="flex items-center justify-between gap-3">
            {index > 0 ? (
              <Button
                variant="secondary"
                onClick={() => setIndex(index - 1)}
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
                ((step.id === "sign-in" || step.id === "email") && !ready)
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
      <LogoField
        onChange={(logo) => onChange({ ...draft, logo })}
        label={L.logo}
        description={L.logoDescription}
        browse={L.logoBrowse}
      />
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
  onChange,
}: {
  api: SetupApi;
  state: SetupState;
  draft: SignInDraft;
  saved: ProbeResult | null;
  start: WizardStart;
  onChange: (draft: SignInDraft, saved: ProbeResult | null) => void;
}) {
  const L = SETUP_LABELS.signIn;
  const [open, setOpen] = useState(start.dialogOpen ?? false);
  const opener = useRef<HTMLButtonElement>(null);
  const providers = offeredProviders(state.capabilities);
  const name = L.providers[draft.provider].name;
  return (
    <div className="flex flex-col gap-5">
      <ChoiceList
        legend={L.methodLegend}
        name="identity-provider"
        value={draft.provider}
        setting={state.signIn.provider}
        onChange={(provider) =>
          onChange(
            {
              ...draft,
              provider,
              // Each provider has its own admission forms; start from its first.
              admission:
                provider === "entra" ? "directory-groups" : "invitation",
            },
            null,
          )
        }
        choices={providers.map((value) => ({ value, ...L.providers[value] }))}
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
              {L.tested}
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
        publicOrigin={state.organization.publicOrigin.value}
        initial={draft}
        api={api}
        initialResult={start.dialogResult ?? null}
        onSave={(next, result) => {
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
      {draft.adapter === "none" ? (
        <Text as="p" tone="muted">
          {L.noneNote}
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

function AdministratorStep({
  draft,
  onChange,
  touched,
  signIn,
  mail,
  organization,
}: {
  draft: AdministratorDraft;
  onChange: (draft: AdministratorDraft) => void;
  touched: boolean;
  signIn: SignInDraft;
  mail: MailDraft;
  organization: OrganizationDraft;
}) {
  const L = SETUP_LABELS.administrator;
  const errors = touched ? administratorErrors(draft) : {};
  const provider = SETUP_LABELS.signIn.providers[signIn.provider].name;
  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-5 sm:grid-cols-2">
        <SettingField
          label={L.displayName}
          value={draft.displayName}
          onChange={(displayName) => onChange({ ...draft, displayName })}
          error={errors.displayName}
          autoComplete="name"
          required
        />
        <SettingField
          label={L.email}
          value={draft.email}
          onChange={(email) => onChange({ ...draft, email })}
          error={errors.email}
          type="email"
          autoComplete="email"
          required
        />
      </div>
      <Text as="p" variant="caption" tone="muted" className="-mt-3">
        {L.emailDescription(provider)}
      </Text>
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
          <dd>{SETUP_LABELS.signIn.admission.options[signIn.admission]}</dd>
          <dt className="text-muted-foreground">
            {SETUP_LABELS.steps.email.title}
          </dt>
          <dd>{SETUP_LABELS.email.modes[mail.adapter].name}</dd>
        </dl>
      </div>
    </div>
  );
}

/** The logo: one square image, dropped or picked, listed once chosen. */
function LogoField({
  label,
  description,
  browse,
  onChange,
}: {
  label: string;
  description: string;
  browse: string;
  onChange: (logo: string | null) => void;
}) {
  const id = useId();
  const [files, setFiles] = useState<UploadFile[]>([]);
  return (
    <div
      role="group"
      aria-labelledby={`${id}-label`}
      aria-describedby={`${id}-help`}
      className="flex flex-col gap-1.5"
      data-slot="setup-logo"
    >
      <Label id={`${id}-label`}>{label}</Label>
      <FileUpload
        files={files}
        accept="image/svg+xml,image/png"
        maxFiles={1}
        maxSize={512 * 1024}
        onFilesChange={(next) => {
          setFiles(next);
          onChange(next[0]?.file.name ?? null);
        }}
        className="flex flex-col gap-2"
      >
        {files.length === 0 ? (
          <FileUploadDropzone browseLabel={browse} />
        ) : null}
        <FileUploadList>
          {files.map((file) => (
            <FileUploadItem key={file.id} uploadFile={file} status="success" />
          ))}
        </FileUploadList>
      </FileUpload>
      <Text as="p" variant="caption" tone="muted" id={`${id}-help`}>
        {description}
      </Text>
    </div>
  );
}
