---
type: "Research Output"
title: "DG-401 setup wizard screens: fields per step and the shapes they assume"
description: "Design note from the unmounted setup wizard prototype: the fields of the token gate, the four steps and the done sheet, and the fifteen places where the screens assume an API or contract shape that does not exist yet. It is the wiring brief for the DG-401 build."
tags: ["research", "output", "RS-35"]
timestamp: "2026-11-29T00:00:00Z"
status: "review"
---

# DG-401 setup wizard: fields per step, and the shapes the screens assume

Branch `wp/DG-401-ui` (base cc95d7f1). These are design prototype screens only and are not mounted
anywhere. The stand-in server is `src/managed/setup/setup-fixtures.ts`. To wire the screens, replace
that module with a real `SetupApi` and `SetupState` and keep the same shapes, or change the shapes
here first.

## Fields per step

**Sheet 00: token gate**
- Setup token (a mono field, autocomplete one-time-code).
- Answers: `accepted`, `wrong` or `used`.

**Step 1: Organization**
- Organization name (required).
- Short name (required, at most 24 characters).
- Logo (SVG or PNG, at most 512 KB, one file).
- Address of this Atlas (`ATLAS_PUBLIC_ORIGIN`). It is shown fixed in the fixtures.

**Step 2: Sign-in**
- Method: Microsoft Entra ID or Personal sign-in. Enterprise single sign-on stays hidden while the
  capability is false.
- The status plate opens a dialog, with "Set up" or "Change".

The dialog for Entra:
- Connection: tenant ID (UUID), client ID (UUID), and client secret (a secret, required unless
  one is held).
- Who may sign in:
  - Sign-in rule: directory-groups, invitation or domain.
  - Group object IDs (UUIDs, comma separated) and nested groups (on/off), for directory-groups.
  - Domains, for the domain rule.
- Directory: directory access (application or delegated), people search (on/off) and the
  readiness probe account.

The dialog for Personal sign-in:
- Accounts: email and password (on/off) and require a verified email (on/off).
- Who may sign in: invitation, domain or open. Open carries a warning.

Footer:
- The test answer.
- "Test sign-in" (gray plate).
- "Save" (accent). It is disabled until a test of the form as it stands succeeds, and any edit
  after a test asks for a new one.

**Step 3: Email**
- Mode:
  - Own mailbox. It is offered only with Entra and delegated access; otherwise it is disabled,
    with a note.
  - One Atlas address (SMTP).
  - Don't send email.
- SMTP: server address, port (1 to 65535), encryption (STARTTLS, TLS or none), user name, password
  (a secret, required when a user name is given) and the sender address.
- Test recipient, plus "Send test message". Continue needs a passed test, unless the mode is "none".

**Step 4: Administrator**
- Name and email address, then a summary of the earlier choices.
- "Finish setup" calls `complete()`.

**Sheet 05: done**
- "Sign in" goes to `signInUrl`.

## Shapes assumed that do not exist yet

1. **Setup routes.** None exist. The screens need five calls (`SetupApi`):
   - `submitToken(token)` returns `accepted`, `wrong` or `used`.
   - `state()` returns `SetupState`.
   - `testSignIn(draft)` returns `ProbeResult`.
   - `sendTestMessage(draft, to)` returns `ProbeResult`.
   - `complete(draft)` returns `{ signInUrl }`.
2. **A fixed setting.** Each field arrives as `SetupSetting<T> = { value, source: {kind:"stored"} |
   {kind:"environment", key}, secret?, secretSet? }`. Contract D (D5 and criterion 8) says an
   environment key wins and the wizard shows the field as fixed. It does not define this wire
   shape.
3. **Held secrets.** A secret's `value` is always `""`, and `secretSet` says whether one is held,
   so the form does not ask for it again. The shape is assumed.
4. **Capabilities.** `capabilities.identity: Record<"entra"|"better-auth"|"enterprise-sso",
   boolean>` hides a method whose item has not landed (Enterprise single sign-on, DG-399). The
   name "enterprise-sso" is a placeholder; contract D names the adapter kinds entra, better-auth
   and development.
5. **The development provider is not offered** in the wizard. This is an assumption: it is a test
   sign-in, not a production choice.
6. **The test sign-in before anyone exists.** The screens assume one call that returns
   success or failure, with a plain message and an optional provider code. The real flow needs a
   popup or redirect to the provider and a way back into the wizard, with the draft held on the
   server for the duration. No contract covers this yet.
7. **Provider errors in plain words.** `ProbeResult.failure = { message, providerCode? }`. The server (or
   the identity port) must map provider codes, for example AADSTS7000215, to a sentence. The fixtures
   invent that sentence.
8. **The own-mailbox test before anyone is signed in.** Delegated Graph mail sends as the
   signed-in person, and during setup there is none yet. Either the test runs as the person who
   just did the test sign-in (that needs item 6 to keep a token), or the own-mailbox mode cannot be
   tested in the wizard. Mail is DG-403 B, and its port is not built.
9. **SMTP encryption and port.** Contract E1 names host, port, credentials and sender. The encryption
   choice (STARTTLS, TLS or none) and the 587 default are my additions.
10. **Organization name, short name and logo.** It is not settled whether these are stored in the
    database or come from the organization pack (`virtual:atlas-pack`). The screens assume stored,
    with each field fixable by the environment like the others. The logo upload has no storage
    route.
11. **The first administrator.** Contract D says the first administrator is created only through a
    one-time setup code that the wizard issues. The screens collect a name and email, and
    "complete" is assumed to bind that email so the person becomes administrator on first sign-in.
    How the code and email are matched is not designed.
12. **The admission forms per provider.** Directory-groups is offered only with Entra (D3 needs
    complete group evidence). Open is offered only without Entra. Whether "open" ships at all is the
    owner's call.
13. **The "used" token answer.** The screens assume that a token already spent gets its own answer,
    distinct from "wrong".
14. **Save is gated on a passed test.** This is a design choice, not a contract rule. The server
    should enforce it too, or `complete()` may store an untested sign-in.
15. **Tenant UUID without Entra.** Personal sign-in uses `ATLAS_TENANT_ID` (Better Auth keys).
    The wizard has no field for it and assumes the server generates it.

## Where it runs

- Preview command: `pnpm exec vite --config src/managed/setup/preview/vite.config.mjs`.
- Preview address: `http://127.0.0.1:6291/src/managed/setup/preview/index.html?screen=<name>&scheme=light|dark[&scenario=failure][&instant]`.
- Screens: token, token-wrong, organization, sign-in, sign-in-dialog, sign-in-dialog-success,
  sign-in-dialog-error, sign-in-personal-dialog, sign-in-tested, email, email-success, email-error,
  administrator and complete.
- The preview token is `atlas-setup-0000-0000-0000`.

# Citations

- Screens and stand-in data: `src/managed/setup/` (`setup-fixtures.ts`, `setup-model.ts`, `setup-wizard.tsx`), `scripts/tests/setup-wizard-model.test.mjs`.
- Contract D, criterion 8 and D3/D5: [contract draft D](2026-11-21-contract-d-identity-port.md).
- Contract E1 (mail adapters): [contract draft E](2026-11-21-contract-e-platform-ports.md).
- Item: `planning/Roadmap/completed/DG-401-setup-wizard-on-an/item.md`.
