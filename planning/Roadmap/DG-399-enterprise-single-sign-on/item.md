---
type: "Roadmap Item"
title: "Enterprise single sign-on over OIDC or SAML"
description: "An organization signs in through its own identity provider over OIDC or SAML, with passwords switched off, a break-glass administrator, and groups or claims mapped to admission and roles."
tags: ["roadmap", "DG-399"]
timestamp: "2026-12-01T14:01:12Z"
status: "active"
depends_on: ["DG-397"]
mcp: "excluded: sign-in and administration are not offered over MCP (owner 2026-11-08)"
---

# Enterprise single sign-on over OIDC or SAML

## Goal

An organization signs in through its own identity provider over OIDC or SAML, with passwords switched off, a break-glass administrator, and groups or claims mapped to admission and roles.

## Why it matters

Organizations other than Microsoft Entra customers need single sign-on, and they need the guarantees they are used to: no local passwords, and a way back in when the provider is down.

## Milestones

- [ ] OIDC provider form with test sign-in
- [ ] SAML provider form with test sign-in
- [ ] Passwords off for everyone except the break-glass administrator, whose use is recorded
- [ ] Group or claim mapping to admission (the directory-groups form) and to the administrator role
- [ ] An administrator settings page for single sign-on after setup (owner 2026-12-01)

## Acceptance

Taken from the contract draft `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-contract-d-identity-port.md` (a proposal until this item makes it a current contract).

1. Contract D, criterion 3: every conformance case passes for the adapter in OIDC and in SAML mode, minus the cases its `capabilities` exclude.
2. Contract D, criterion 7, for directory groups: a person in a mapped group is admitted and a person outside is refused.
3. Contract D, criterion 8: an environment key overrides the stored setting.
4. With single sign-on on, a password sign-in is refused for every account except the break-glass administrator, and that sign-in writes an audit record.
5. A sign-in against a test OIDC provider and a test SAML provider is shown in a browser.
6. After setup, an administrator changes the single sign-on settings (for example rotates the client secret) on a settings page under Administration; a field fixed by an environment key is shown as fixed and cannot be changed there (owner decision 2026-12-01).

## Dependencies

- DG-397

## Notes

- The Entra adapter stays the supported path for Microsoft Entra; this item does not replace it.

- Deliverable A (2026-11-30, branch wp/DG-399-a) builds OIDC single sign-on through the Better Auth adapter and the `@better-auth/sso` plugin (1.7.29), configured only by `ATLAS_AUTH_SSO_ISSUER`, `ATLAS_AUTH_SSO_CLIENT_ID`, `ATLAS_AUTH_SSO_CLIENT_SECRET`, `ATLAS_AUTH_SSO_ADMISSION_GROUPS` (comma list, required together; a partial set stops the start and names the missing key) and the optional `ATLAS_AUTH_SSO_ADMIN_GROUPS` and `ATLAS_AUTH_SSO_GROUPS_CLAIM` (default `groups`). The one provider comes from the environment (the plugin's `defaultSSO`), so no provider table and no provider form exist; stored settings and the form come with DG-401, and criterion 8 (an environment key overrides a stored setting) is not met by this deliverable.
- Directory groups are read only from the signed ID token claim. A person in an admission or administrator group is admitted; an administrator group also gives Atlas's administrator group. A person outside every mapped group gets no engine user and no Atlas rows. Atlas records the decision in its own table `auth."atlasSsoMember"` (migration 113), because a generic OIDC provider cannot be asked again at the recheck: a person removed from the groups keeps the admission until their next sign-in, which the provider refuses and which deletes the row; the next recheck then ends their sessions and API keys. The forms `domain` and `open` are not built (owner 2026-11-21).
- Break-glass (lead decision 2026-11-30): with single sign-on on, password sign-in is refused for everyone except the owner account created by the owner claim, and every owner password sign-in writes an audit record (`auth.break-glass.sign-in`); if that record cannot be written, the sign-in is refused. Passkey sign-in follows the same rule and is recorded the same way: only the owner can register a passkey, and it is a stronger factor than the password, so refusing it would push the break-glass account back onto the weaker one. Google sign-in, when configured, stays available.
- Deliverable B1 (2026-11-30, branch wp/DG-399-b1) adds SAML 2.0 from environment keys: `ATLAS_AUTH_SSO_PROTOCOL=saml` with `ATLAS_AUTH_SSO_SAML_ENTRY_POINT`, `ATLAS_AUTH_SSO_SAML_IDP_CERT`, `ATLAS_AUTH_SSO_SAML_IDP_ENTITY_ID` and the admission groups (one protocol per deployment). Service-provider initiated only: unsolicited responses off, InResponseTo checked, assertions must be signed; groups come from the signed assertion's attribute. Only the start, the assertion consumer service and the metadata (`?providerId=saml`) answer in SAML mode; every SAML route stays 404 in OIDC mode. The public origin is the only trusted origin; the assertion consumer service is the one identity POST without the Origin rule (the provider posts cross-site), so its form is checked strictly and the engine's relay-state cookie is SameSite=None in SAML mode only. No migration: SAML uses `auth.verification` under the existing runtime grants. Rollback is environment only. API contract 1.42.0; MCP stays excluded. Criterion 5 (browser, B2) and criterion 8 (stored settings, DG-401) are not part of B1.
- Rollback of migration 113 (`113-identity-engine-sso-member.sql`, DG-399 A): add-only, no older code reads the table. Deploy the previous release and nothing else: it keeps serving schema 113, because every newer migration is add-only (DG-457), and the table stays in place unused. No database step and no restore.
- The setup walk (`setupEnterpriseSsoWalk`) stops at the finish screen, because the walk harness cannot restart onto the same database. The chain from stored single sign-on to sign-in at the next start is covered by the DB suite `managed-better-auth` ("stored single sign-on applies; an environment key wins") together with the browser walk `ssoSignInWalk`, not by one walked flow.

## Owner decisions (2026-11-21, question round)

- The directory-groups admission form stays for Entra and for this item's group or claim mapping; `domain` and `open` are not built (see DG-398).

## Owner decisions (2026-12-01, forms question round)

Asked through the supervisor; the owner answered Q1 and Q3, the rest follow the lead's recommendation.

- Q1: the first administrator of an enterprise single sign-on setup is a separate email-and-password administrator (the break-glass account), not the identity used for the test sign-in.
- Q2: a test sign-in passes when the tester is in no mapped group; the result says in plain words what the groups decide (admitted, administrator or refused).
- Q3: an administrator settings page for single sign-on is part of this item (chosen over environment keys only); an environment key still wins key by key.
- Q4: stored and environment keys apply strictly key by key; a mismatched combination stops the start and names the key.
- Q5: Google stays offered beside single sign-on.
- Q6: the SAML test sign-in is validated by a probe instance of the sign-in engine, not by a second SAML validator.
- Q7: an issuer whose discovered endpoints sit on another host is refused, as the engine refuses it.
- Q8: when the owner's email equals their single sign-on email, the owner's single sign-on sign-in is refused as not linked; this is documented, not changed.

## Test / gate

`pnpm gate` while building, plus the database suites and walk steps the change reaches; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
