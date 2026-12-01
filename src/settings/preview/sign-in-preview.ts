/**
 * `#dev/settings-preview`: an in-memory stand-in for Administration → Sign-in (DG-399 D7b).
 * Never contacts an identity provider and stores nothing. Three sample deployments:
 *
 * - `stored`: setup stored every single sign-on setting, so each can be changed here;
 * - `fixed`: the issuer, the client ID and the groups claim are set by environment keys, the
 *   rest was stored by setup;
 * - `environment`: the sign-in is set by environment keys only, so nothing can be changed here.
 *
 * Every value is invented (reserved `example.org` addresses, no real secret).
 */
import { ManagedApiError } from "../../managed/client";
import {
  fixedBy,
  stored,
  type ProbeResult,
  type SetupSetting,
  type SsoSettings,
} from "../../managed/setup/setup-fixtures";
import type {
  SignInSettingsClient,
  SignInSettingsRequest,
  SignInSettingsView,
} from "../sign-in-settings-client";

export type SignInPreviewState = "stored" | "fixed" | "environment";

const GROUPS_ADMIN = "Your groups make you an administrator of Atlas.";

function sampleSso(state: SignInPreviewState): SsoSettings {
  const env = state !== "stored";
  const secret: SetupSetting<string> = {
    ...stored(""),
    secret: true,
    secretSet: true,
  };
  return {
    protocol: env ? fixedBy("ATLAS_AUTH_SSO_PROTOCOL", "oidc") : stored("oidc"),
    issuer:
      state === "stored"
        ? stored("https://login.example.org")
        : fixedBy("ATLAS_AUTH_SSO_ISSUER", "https://login.example.org"),
    clientId:
      state === "stored"
        ? stored("atlas-sample-client")
        : fixedBy("ATLAS_AUTH_SSO_CLIENT_ID", "atlas-sample-client"),
    clientSecret:
      state === "environment"
        ? { ...fixedBy("ATLAS_AUTH_SSO_CLIENT_SECRET", ""), secret: true }
        : secret,
    samlEntryPoint: stored(""),
    samlIdpCert: stored(""),
    samlIdpEntityId: stored(""),
    admissionGroups:
      state === "environment"
        ? fixedBy("ATLAS_AUTH_SSO_ADMISSION_GROUPS", "atlas-people")
        : stored("atlas-people, atlas-guests"),
    administratorGroups: stored("atlas-admins"),
    groupsClaim:
      state === "stored"
        ? stored("groups")
        : fixedBy("ATLAS_AUTH_SSO_GROUPS_CLAIM", "groups"),
  };
}

const NOT_STORED =
  "This deployment's sign-in is set by its environment keys only: setup never stored it, so a change here would never apply. Change the environment keys instead.";

export function createSignInPreview(
  state: () => SignInPreviewState,
  available: () => boolean = () => true,
  latencyMs = 400,
): SignInSettingsClient {
  const pause = () => new Promise((r) => setTimeout(r, latencyMs));
  let shownFor: SignInPreviewState | null = null;
  let sso: SsoSettings = sampleSso("stored");
  let signInTest: ProbeResult | null = {
    kind: "success",
    message: `You signed in through your identity provider. ${GROUPS_ADMIN}`,
    groups: "administrator",
  };
  const view = (): SignInSettingsView => {
    if (shownFor !== state()) {
      shownFor = state();
      sso = sampleSso(shownFor);
    }
    return shownFor === "environment"
      ? {
          provider: "enterprise-sso",
          editable: false,
          reason: "settings-not-stored",
          message: NOT_STORED,
          sso,
          signInTest: null,
        }
      : { provider: "enterprise-sso", editable: true, sso, signInTest };
  };
  const check = () => {
    if (!available()) throw new ManagedApiError(404, "not-found", "Not found");
    const current = view();
    if (!current.editable)
      throw new ManagedApiError(409, "settings-not-stored", NOT_STORED);
  };
  return {
    async read() {
      await pause();
      if (!available())
        throw new ManagedApiError(404, "not-found", "Not found");
      return structuredClone(view());
    },
    async test() {
      await pause();
      check();
      signInTest = {
        kind: "success",
        message: `You signed in through your identity provider. ${GROUPS_ADMIN}`,
        groups: "administrator",
      };
      return signInTest;
    },
    // The preview's test answers at once; there is nothing to stop waiting for.
    cancelTest() {},
    async save(request: SignInSettingsRequest) {
      await pause();
      check();
      const changed: string[] = [];
      const next = { ...sso } as Record<string, SetupSetting<string>>;
      for (const [field, value] of Object.entries(request)) {
        const held = next[field];
        if (!held || held.source.kind === "environment") continue;
        if (field === "clientSecret") {
          if (value) changed.push("sso.client-secret");
          continue;
        }
        if (held.value !== value) {
          next[field] = { ...held, value: String(value) };
          changed.push(`sso.${field}`);
        }
      }
      sso = next as unknown as SsoSettings;
      return {
        settings: structuredClone(view()),
        restart: changed.length > 0,
        changed,
      };
    },
  };
}
