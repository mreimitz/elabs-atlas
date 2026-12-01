/**
 * DG-399 D7b: the Sign-in tab's rules, React-free so they are unit-tested on their own.
 *
 * The tab reuses the setup wizard's single sign-on form (`EnterpriseSignInForm`) and its
 * checks (`signInErrors`), which take the wizard's whole sign-in draft and settings. Only the
 * single sign-on group is real here; the rest is filled with empty stored values the form
 * never shows (Google is hidden) and the request never sends.
 *
 * - The request holds only what the administrator can change: never a field an environment
 *   key fixes, never the other protocol's fields, and the client secret only as typed ("" keeps
 *   the one held).
 * - Save is offered only when something changed. A change to a value a test proves (the
 *   protocol, or the chosen protocol's own fields) needs a passed test of exactly these
 *   values first, as the server checks; the group mapping alone saves without one.
 */
import {
  stored,
  type SetupSetting,
  type SignInDraft,
  type SignInSettings,
  type SsoProtocol,
  type SsoSettings,
} from "../managed/setup/setup-fixtures";
import { isFixed } from "../managed/setup/setup-model";
import type { SignInSettingsRequest } from "./sign-in-settings-client";

type SsoField = keyof SignInDraft["sso"];

/** Each protocol's own fields: what a test proves (the server's digest). */
export const PROVEN_FIELDS = {
  oidc: ["issuer", "clientId", "clientSecret"],
  saml: ["samlEntryPoint", "samlIdpCert", "samlIdpEntityId"],
} as const satisfies Record<SsoProtocol, readonly SsoField[]>;
/** The group mapping: saved without a test. */
export const MAPPING_FIELDS = [
  "admissionGroups",
  "administratorGroups",
  "groupsClaim",
] as const satisfies readonly SsoField[];

const empty = stored("");

/** The wizard's sign-in settings around the single sign-on group the server answered. */
export function settingsOf(sso: SsoSettings): SignInSettings {
  return {
    provider: stored("enterprise-sso"),
    admission: stored("directory-groups"),
    domains: empty,
    entra: {
      tenantId: empty,
      clientId: empty,
      clientSecret: empty,
      eligibilityGroupIds: empty,
      nestedGroups: stored(false),
      directoryAccess: stored("application"),
      peopleSearch: stored(false),
      readinessObjectId: empty,
    },
    personal: {
      googleClientId: empty,
      googleClientSecret: empty,
      emailPassword: stored(false),
      requireVerifiedEmail: stored(false),
    },
    sso,
  };
}

/** The draft the form starts from: the values Atlas uses now, the secret empty. */
export function draftOf(sso: SsoSettings): SignInDraft {
  return {
    provider: "enterprise-sso",
    admission: "directory-groups",
    domains: "",
    entra: {
      tenantId: "",
      clientId: "",
      clientSecret: "",
      eligibilityGroupIds: "",
      nestedGroups: false,
      directoryAccess: "application",
      peopleSearch: false,
      readinessObjectId: "",
    },
    personal: {
      googleClientId: "",
      googleClientSecret: "",
      emailPassword: false,
      requireVerifiedEmail: false,
    },
    sso: {
      protocol: sso.protocol.value === "saml" ? "saml" : "oidc",
      issuer: sso.issuer.value,
      clientId: sso.clientId.value,
      clientSecret: "",
      samlEntryPoint: sso.samlEntryPoint.value,
      samlIdpCert: sso.samlIdpCert.value,
      samlIdpEntityId: sso.samlIdpEntityId.value,
      admissionGroups: sso.admissionGroups.value,
      administratorGroups: sso.administratorGroups.value,
      groupsClaim: sso.groupsClaim.value,
    },
  };
}

const fixed = (sso: SsoSettings, field: SsoField) =>
  isFixed(sso[field] as SetupSetting<unknown>);

/** The fields this draft would send: the protocol, its own fields and the group mapping. */
function sentFields(draft: SignInDraft): readonly SsoField[] {
  return ["protocol", ...PROVEN_FIELDS[draft.sso.protocol], ...MAPPING_FIELDS];
}

/** The request body's `sso`: only what the administrator can change. */
export function requestOf(
  draft: SignInDraft,
  sso: SsoSettings,
): SignInSettingsRequest {
  return Object.fromEntries(
    sentFields(draft)
      .filter((field) => !fixed(sso, field))
      .map((field) => [field, draft.sso[field]]),
  ) as SignInSettingsRequest;
}

/** A field differs from what Atlas uses now (a typed secret always does). */
function differs(field: SsoField, draft: SignInDraft, initial: SignInDraft) {
  return field === "clientSecret"
    ? draft.sso.clientSecret !== ""
    : draft.sso[field] !== initial.sso[field];
}

/** Whether the draft changes anything the administrator can change. */
export function hasChanges(
  draft: SignInDraft,
  initial: SignInDraft,
  sso: SsoSettings,
): boolean {
  return sentFields(draft).some(
    (field) => !fixed(sso, field) && differs(field, draft, initial),
  );
}

/** Whether saving the draft needs a passed test first (a value a test proves changed). */
export function needsTest(
  draft: SignInDraft,
  initial: SignInDraft,
  sso: SsoSettings,
): boolean {
  return (
    ["protocol", ...PROVEN_FIELDS[draft.sso.protocol]] as SsoField[]
  ).some((field) => !fixed(sso, field) && differs(field, draft, initial));
}
