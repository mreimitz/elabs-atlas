/**
 * DG-401 (design prototype): the pieces every setup screen shares. The frame is the sign-in
 * screen's split card (`src/shell/sign-in-screen.tsx`): the same sheet, crop marks, blueprint
 * panel and ruled foot, so the first thing a new deployment shows looks like the Atlas people
 * will sign in to.
 */
import { useId, type ReactNode } from "react";
import { CircleAlert, CircleCheck, Lock } from "lucide-react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  FieldControl,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldRoot,
  Heading,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  Switch,
  Text,
} from "@elabs-ai/components-ui";
import { BrandLogo } from "../../shell/brand-logo";
import {
  BlueprintGrid,
  PanelTarget,
  SignInBackdrop,
  SignInDrawing,
} from "../../shell/sign-in-art";
import { organizationShortName } from "../../pack/wording";
import type { ProbeResult, SetupSetting } from "./setup-fixtures";
import { SETUP_LABELS } from "./setup-labels";
import { fixedKey } from "./setup-model";

/**
 * The sign-in card, as a setup sheet. `wide` gives the form side the larger share, which a
 * wizard step needs; the token gate and the last sheet keep the sign-in screen's proportions.
 */
export function SetupFrame({
  titleId,
  sheet,
  panelTitle,
  panelBody,
  wide = false,
  children,
}: {
  titleId: string;
  sheet: string;
  panelTitle: string;
  panelBody: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <main
      aria-labelledby={titleId}
      data-slot="setup-screen"
      className="relative isolate flex min-h-dvh items-center justify-center overflow-hidden bg-background px-4 py-16 text-foreground sm:px-12"
    >
      <SignInBackdrop />
      <section
        data-slot="setup-card"
        className="hairline-corners w-full max-w-lg lg:max-w-6xl [--hairline-corner-offset:--spacing(3)] [--hairline-corner-size:--spacing(4)]"
      >
        <div
          className={`grid overflow-hidden rounded-xl bg-card text-card-foreground shadow-2xl lg:min-h-[38rem] ${
            wide
              ? "lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]"
              : "lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]"
          }`}
        >
          <div className="relative flex flex-col gap-10 p-8 sm:p-12">
            <div className="flex items-center gap-3">
              <BrandLogo />
              <span aria-hidden="true" className="h-6 w-px bg-rule-strong" />
              <span className="text-title">Atlas</span>
            </div>
            <div className="flex flex-1 flex-col justify-center">
              {children}
            </div>
            <div
              aria-hidden="true"
              className="flex items-center justify-between border-t border-rule pt-4 text-eyebrow text-muted-foreground uppercase"
            >
              <span>{sheet}</span>
              <span>{organizationShortName}</span>
            </div>
          </div>
          <aside
            data-slot="setup-panel"
            className="relative isolate hidden flex-col justify-between gap-6 overflow-hidden bg-primary p-8 text-primary-foreground lg:flex xl:p-10"
          >
            <BlueprintGrid />
            <PanelTarget className="absolute top-3 start-3" />
            <PanelTarget className="absolute end-3 bottom-3" />
            <SignInDrawing className="relative w-full" />
            <div className="relative max-w-md">
              <p className="text-title">{panelTitle}</p>
              <p className="mt-2 text-body opacity-85">{panelBody}</p>
            </div>
          </aside>
        </div>
      </section>
    </main>
  );
}

/** The sheet's heading block: eyebrow, title, one paragraph. */
export function SetupHeading({
  id,
  title,
  body,
  size = "display",
}: {
  id: string;
  title: string;
  body: string;
  size?: "display" | "title";
}) {
  return (
    <div>
      <Text variant="eyebrow" tone="muted">
        {SETUP_LABELS.eyebrow}
      </Text>
      <Heading
        level={1}
        size={size === "display" ? "display" : "title"}
        id={id}
        tabIndex={-1}
        className={`mt-3 text-balance outline-none ${size === "display" ? "sm:text-display-lg" : ""}`}
      >
        {title}
      </Heading>
      <Text as="p" tone="muted" className="mt-3 text-pretty">
        {body}
      </Text>
    </div>
  );
}

/**
 * A text field bound to a server setting. A setting fixed by an environment key shows its
 * value read-only, a lock and the key, and is never sent back (contract D, criterion 8). A
 * secret shows nothing of the held value, only that one is held.
 */
export function SettingField({
  label,
  description,
  setting,
  value,
  onChange,
  error,
  type = "text",
  required = false,
  autoComplete = "off",
  inputMode,
  placeholder,
  readOnly = false,
}: {
  label: string;
  description?: string;
  setting?: SetupSetting<unknown>;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  type?: "text" | "password" | "email" | "url";
  required?: boolean;
  autoComplete?: string;
  inputMode?: "text" | "numeric" | "email" | "url";
  placeholder?: string;
  /** A value Atlas works out and the person copies elsewhere, such as a redirect address. */
  readOnly?: boolean;
}) {
  const key = setting ? fixedKey(setting) : null;
  const locked = key !== null || readOnly;
  const held = setting?.secret === true && setting.secretSet === true;
  const help = key
    ? SETUP_LABELS.fixed.description(key)
    : held
      ? `${description ? `${description} ` : ""}${SETUP_LABELS.secretHeld}`
      : setting?.secret
        ? `${description ? `${description} ` : ""}${SETUP_LABELS.secretOnce}`
        : description;
  return (
    <FieldRoot
      invalid={!locked && Boolean(error)}
      required={!locked && required}
      data-setting-fixed={key ?? undefined}
      className="flex flex-col gap-1.5"
    >
      <div className="flex items-center justify-between gap-3">
        <FieldLabel>{label}</FieldLabel>
        {key ? <FixedBadge /> : null}
      </div>
      <FieldControl>
        <Input
          type={type}
          value={key ? String(setting?.value ?? "") : value}
          readOnly={locked}
          onChange={(event) => onChange(event.target.value)}
          autoComplete={autoComplete}
          inputMode={inputMode}
          placeholder={placeholder}
          spellCheck={false}
          className={locked ? "bg-muted text-muted-foreground" : undefined}
        />
      </FieldControl>
      {help ? <FieldDescription>{help}</FieldDescription> : null}
      {!locked && error ? <FieldError>{error}</FieldError> : null}
    </FieldRoot>
  );
}

/** "Set on the server": a filled badge with a lock, never a control. */
export function FixedBadge() {
  return (
    <Badge variant="secondary" className="gap-1">
      <Lock aria-hidden="true" className="size-3" />
      {SETUP_LABELS.fixed.badge}
    </Badge>
  );
}

export interface Choice<T extends string> {
  value: T;
  name: string;
  description?: string;
  disabled?: boolean;
  note?: string;
}

/**
 * A small visible set of choices with a name and one line each, separated by hairlines (one
 * border per thing). A choice fixed by an environment key shows only the fixed value.
 */
export function ChoiceList<T extends string>({
  legend,
  value,
  onChange,
  choices,
  setting,
  name,
  error,
}: {
  legend: string;
  value: T;
  onChange: (value: T) => void;
  choices: readonly Choice<T>[];
  setting?: SetupSetting<unknown>;
  name: string;
  /** Why the chosen value is refused; the radio group is described by it. */
  error?: string;
}) {
  const id = useId();
  const key = setting ? fixedKey(setting) : null;
  const describedBy =
    [key ? `${id}-fixed` : null, error ? `${id}-error` : null]
      .filter(Boolean)
      .join(" ") || undefined;
  return (
    <div className="flex flex-col gap-2" data-setting-fixed={key ?? undefined}>
      <div className="flex items-center justify-between gap-3">
        <Label id={`${id}-legend`}>{legend}</Label>
        {key ? <FixedBadge /> : null}
      </div>
      <RadioGroup
        name={name}
        value={value}
        onValueChange={(next) => onChange(next as T)}
        aria-labelledby={`${id}-legend`}
        aria-describedby={describedBy}
        aria-invalid={error ? true : undefined}
        disabled={key !== null}
        className="flex flex-col divide-y divide-rule"
      >
        {choices.map((choice) => {
          const optionId = `${id}-${choice.value}`;
          const noteId = choice.note ? `${optionId}-note` : undefined;
          return (
            <div
              key={choice.value}
              data-choice={choice.value}
              className="flex items-start gap-3 py-3 first:pt-1 last:pb-1"
            >
              <RadioGroupItem
                id={optionId}
                value={choice.value}
                disabled={choice.disabled}
                aria-describedby={noteId}
                className="mt-0.5"
              />
              <Label
                htmlFor={optionId}
                className="flex flex-col items-start gap-0.5 font-normal"
              >
                <span className="text-body font-medium text-foreground">
                  {choice.name}
                </span>
                {choice.description ? (
                  <span className="text-caption text-muted-foreground">
                    {choice.description}
                  </span>
                ) : null}
                {choice.note ? (
                  <span
                    id={noteId}
                    className="text-caption text-muted-foreground italic"
                  >
                    {choice.note}
                  </span>
                ) : null}
              </Label>
            </div>
          );
        })}
      </RadioGroup>
      {key ? (
        <Text as="p" variant="caption" tone="muted" id={`${id}-fixed`}>
          {SETUP_LABELS.fixed.description(key)}
        </Text>
      ) : null}
      {error ? (
        <FieldRoot invalid className="flex flex-col">
          <FieldError id={`${id}-error`}>{error}</FieldError>
        </FieldRoot>
      ) : null}
    </div>
  );
}

/** An on/off setting with its label beside the switch; fixed settings show the badge. */
export function SwitchField({
  label,
  description,
  checked,
  onChange,
  setting,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  setting?: SetupSetting<unknown>;
}) {
  const id = useId();
  const key = setting ? fixedKey(setting) : null;
  const help = key ? SETUP_LABELS.fixed.description(key) : description;
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex flex-col gap-0.5">
        <Label htmlFor={id}>{label}</Label>
        {help ? (
          <Text as="p" variant="caption" tone="muted" id={`${id}-help`}>
            {help}
          </Text>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {key ? <FixedBadge /> : null}
        <Switch
          id={id}
          checked={key ? Boolean(setting?.value) : checked}
          disabled={key !== null}
          aria-describedby={help ? `${id}-help` : undefined}
          onCheckedChange={onChange}
        />
      </div>
    </div>
  );
}

/**
 * A test's answer in plain words: what happened and what to do. The provider's own code, when
 * there is one, follows in small type for whoever looks it up.
 */
export function TestResult({ result }: { result: ProbeResult }) {
  const success = result.kind === "success";
  const Icon = success ? CircleCheck : CircleAlert;
  return (
    <Alert
      variant={success ? "success" : "destructive"}
      data-slot="setup-test-result"
      data-result={result.kind}
    >
      <Icon aria-hidden="true" />
      <AlertTitle as="div">
        {success ? SETUP_LABELS.test.success : SETUP_LABELS.test.failure}
      </AlertTitle>
      <AlertDescription>
        <p>{result.message}</p>
        {result.kind === "failure" && result.providerCode ? (
          <p className="mt-1 font-mono text-caption opacity-80">
            {SETUP_LABELS.test.providerCode(result.providerCode)}
          </p>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

/** A live region that holds a test's answer, so it is read when it arrives. */
export function TestOutcome({
  result,
  pending = false,
  pendingText = "",
}: {
  result: ProbeResult | null;
  pending?: boolean;
  pendingText?: string;
}) {
  return (
    <div role="status" aria-live="polite" className="empty:hidden">
      {pending ? (
        <Text as="p" tone="muted">
          {pendingText}
        </Text>
      ) : result ? (
        <TestResult result={result} />
      ) : null}
    </div>
  );
}
