/**
 * DG-399: the enterprise single sign-on part of the sign-in dialog. The protocol (OpenID
 * Connect or SAML) and its own fields, the addresses to register at the identity provider for
 * this Atlas, the group mapping that decides who may sign in and who is an administrator, and
 * Google, optional beside it (owner decision 2026-12-01, Q5). Email and password is not a
 * choice here: it stays on for the break-glass first administrator only (Q1).
 *
 * A field an environment key fixes shows the key's value read-only with the fixed badge
 * (`SettingField`), and the dialog leaves it out of what it sends (`signInRequest`).
 */
import {
  DialogSection,
  FieldControl,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldRoot,
  Textarea,
} from "@elabs-ai/components-ui";
import type {
  SetupSetting,
  SignInDraft,
  SignInSettings,
  SsoProtocol,
} from "./setup-fixtures";
import { SETUP_LABELS } from "./setup-labels";
import {
  fixedKey,
  googleRedirectUri,
  samlAcsUrl,
  samlEntityId,
  ssoRedirectUri,
  type FieldErrors,
} from "./setup-model";
import { ChoiceList, FixedBadge, SettingField } from "./setup-parts";

const L = SETUP_LABELS.signIn;

export function EnterpriseSignInForm({
  draft,
  settings,
  publicOrigin,
  errors,
  onChange,
  google = true,
}: {
  draft: SignInDraft;
  settings: SignInSettings;
  /** This Atlas's address, for the addresses the provider must know. */
  publicOrigin: string;
  /** The errors to show now (after the first test or save). */
  errors: FieldErrors;
  onChange: (draft: SignInDraft) => void;
  /**
   * Whether Google beside single sign-on is offered (the wizard). Settings → Administration →
   * Sign-in changes the single sign-on fields only and leaves it out (DG-399 D7b).
   */
  google?: boolean;
}) {
  const { sso } = draft;
  const fields = settings.sso;
  const set = (patch: Partial<SignInDraft["sso"]>) =>
    onChange({ ...draft, sso: { ...sso, ...patch } });
  const personal = (patch: Partial<SignInDraft["personal"]>) =>
    onChange({ ...draft, personal: { ...draft.personal, ...patch } });
  return (
    <>
      <DialogSection
        title={L.sections.provider}
        description={L.sections.providerDescription}
      >
        <div className="flex flex-col gap-4" data-sso-protocol={sso.protocol}>
          <ChoiceList<SsoProtocol>
            legend={L.sso.protocolLegend}
            name="sso-protocol"
            value={sso.protocol}
            onChange={(protocol) => set({ protocol })}
            setting={fields.protocol}
            error={errors.protocol}
            choices={(["oidc", "saml"] as const).map((value) => ({
              value,
              ...L.sso.protocols[value],
            }))}
          />
          {sso.protocol === "oidc" ? (
            <>
              <SettingField
                label={L.sso.issuer}
                description={L.sso.issuerDescription}
                setting={fields.issuer}
                value={sso.issuer}
                onChange={(issuer) => set({ issuer })}
                error={errors.issuer}
                type="url"
                inputMode="url"
                placeholder="https://login.example.org"
                required
              />
              <SettingField
                label={L.sso.clientId}
                setting={fields.clientId}
                value={sso.clientId}
                onChange={(clientId) => set({ clientId })}
                error={errors.clientId}
                required
              />
              <SettingField
                label={L.sso.clientSecret}
                setting={fields.clientSecret}
                value={sso.clientSecret}
                onChange={(clientSecret) => set({ clientSecret })}
                error={errors.clientSecret}
                type="password"
                autoComplete="new-password"
                required
              />
              <SettingField
                label={L.sso.redirect}
                description={L.sso.redirectDescription}
                value={ssoRedirectUri(publicOrigin)}
                onChange={() => undefined}
                readOnly
              />
            </>
          ) : (
            <>
              <SettingField
                label={L.sso.samlEntryPoint}
                description={L.sso.samlEntryPointDescription}
                setting={fields.samlEntryPoint}
                value={sso.samlEntryPoint}
                onChange={(samlEntryPoint) => set({ samlEntryPoint })}
                error={errors.samlEntryPoint}
                type="url"
                inputMode="url"
                placeholder="https://login.example.org/saml/sso"
                required
              />
              <SettingField
                label={L.sso.samlIdpEntityId}
                setting={fields.samlIdpEntityId}
                value={sso.samlIdpEntityId}
                onChange={(samlIdpEntityId) => set({ samlIdpEntityId })}
                error={errors.samlIdpEntityId}
                required
              />
              <CertificateField
                label={L.sso.samlIdpCert}
                description={L.sso.samlIdpCertDescription}
                setting={fields.samlIdpCert}
                value={sso.samlIdpCert}
                onChange={(samlIdpCert) => set({ samlIdpCert })}
                error={errors.samlIdpCert}
              />
              <SettingField
                label={L.sso.acs}
                description={L.sso.acsDescription}
                value={samlAcsUrl(publicOrigin)}
                onChange={() => undefined}
                readOnly
              />
              <SettingField
                label={L.sso.entityId}
                description={L.sso.entityIdDescription}
                value={samlEntityId(publicOrigin)}
                onChange={() => undefined}
                readOnly
              />
            </>
          )}
        </div>
      </DialogSection>
      <DialogSection
        title={L.sections.admission}
        description={L.sections.ssoAdmissionDescription}
      >
        <div className="flex flex-col gap-4">
          <SettingField
            label={L.sso.admissionGroups}
            description={L.sso.admissionGroupsDescription}
            setting={fields.admissionGroups}
            value={sso.admissionGroups}
            onChange={(admissionGroups) => set({ admissionGroups })}
            error={errors.admissionGroups}
            required
          />
          <SettingField
            label={L.sso.administratorGroups}
            description={L.sso.administratorGroupsDescription}
            setting={fields.administratorGroups}
            value={sso.administratorGroups}
            onChange={(administratorGroups) => set({ administratorGroups })}
            error={errors.administratorGroups}
          />
          <SettingField
            label={L.sso.groupsClaim}
            description={L.sso.groupsClaimDescription[sso.protocol]}
            setting={fields.groupsClaim}
            value={sso.groupsClaim}
            onChange={(groupsClaim) => set({ groupsClaim })}
            error={errors.groupsClaim}
            placeholder="groups"
          />
        </div>
      </DialogSection>
      {google ? (
        <DialogSection
          title={L.sections.google}
          description={L.sections.ssoGoogleDescription}
        >
          <div className="flex flex-col gap-4">
            <SettingField
              label={L.personal.googleClientId}
              setting={settings.personal.googleClientId}
              value={draft.personal.googleClientId}
              onChange={(googleClientId) => personal({ googleClientId })}
              error={errors.googleClientId}
              placeholder="000000000000-abc123.apps.googleusercontent.com"
            />
            <SettingField
              label={L.personal.googleClientSecret}
              setting={settings.personal.googleClientSecret}
              value={draft.personal.googleClientSecret}
              onChange={(googleClientSecret) =>
                personal({ googleClientSecret })
              }
              error={errors.googleClientSecret}
              type="password"
              autoComplete="new-password"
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
      ) : null}
    </>
  );
}

/**
 * The SAML signing certificate: a PEM block runs over many lines, so it gets a text area. A
 * certificate fixed by an environment key shows the key's value read-only, as `SettingField`
 * does for one line.
 */
function CertificateField({
  label,
  description,
  setting,
  value,
  onChange,
  error,
}: {
  label: string;
  description: string;
  setting: SetupSetting<string>;
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  const key = fixedKey(setting);
  return (
    <FieldRoot
      invalid={key === null && Boolean(error)}
      required={key === null}
      data-setting-fixed={key ?? undefined}
      className="flex flex-col gap-1.5"
    >
      <div className="flex items-center justify-between gap-3">
        <FieldLabel>{label}</FieldLabel>
        {key ? <FixedBadge /> : null}
      </div>
      <FieldControl>
        <Textarea
          value={key ? setting.value : value}
          readOnly={key !== null}
          onChange={(event) => onChange(event.target.value)}
          rows={5}
          spellCheck={false}
          autoComplete="off"
          placeholder={
            "-----BEGIN CERTIFICATE-----\n…\n-----END CERTIFICATE-----"
          }
          className={`font-mono text-caption ${key ? "bg-muted text-muted-foreground" : ""}`}
        />
      </FieldControl>
      <FieldDescription>
        {key ? SETUP_LABELS.fixed.description(key) : description}
      </FieldDescription>
      {key === null && error ? <FieldError>{error}</FieldError> : null}
    </FieldRoot>
  );
}
