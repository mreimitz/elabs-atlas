---
type: "Research Output"
title: "Atlas open-source concept: releases, editions, identity and deployment"
description: "The owner's concept document of 2026-11-21, filed as written: versioned and signed release images including a builder image, an edition repository that holds only a pack, a pinned Atlas version and deploy configuration, sign-in as a port with Better Auth behind it and the Entra code kept as an adapter, deployment tiers, the release process, open-source readiness, a six-phase roadmap, the decisions needed and the list of what was not verified."
tags: ["research", "output", "RS-35"]
timestamp: "2026-11-21T00:00:00Z"
status: "review"
---

# Atlas open-source concept: releases, editions, identity and deployment

2026-11-21 · Manuel

Markdown copy of the concept doc, written for filing as a research output. The doc's one diagram is replaced by a text description.

## Bottom line

elabs-atlas should ship versioned, signed release artifacts, and first-edition-atlas should shrink to an edition repository: the first-edition pack, a pinned Atlas version and deployment configuration, with no upstream source. The neutral core and the pack contract from RS-30 already carry most of this. What is missing is the release engineering, a sign-in layer that is not Microsoft-only, portable deployment, and the community scaffolding.

1. **Distribution.** Upstream publishes four images per release, one of them a builder image. An edition builds its branded image from that builder plus its pack. This is RS-30's deferred option C, reached without rewriting how the pack is compiled in.
2. **Identity.** Sign-in becomes a port with three shipped modes: Personal, Team (invite anyone by email) and Enterprise (SSO over OIDC or SAML, SCIM). The library the owner meant is Better Auth. Use it as the engine behind the port, keep Atlas's own sessions, policy and API keys, and keep today's Entra code as one adapter so first-edition production does not change.
3. **Deployment.** One image and configuration contract, with thin adapters per target. Compose and Azure Container Apps are tier 1. Vercel is feasible through its container runtime, which is in beta, so it starts as tier 2.
4. **Releases.** SemVer from 1.0.0, a release pull request generated from the Conventional Commits already written, three channels (edge, rc, stable), an upgrade test in the gate. Editions upgrade through an automated version-bump pull request.
5. **Community.** Governance, contribution, security and conduct files, CI switched back on and a public roadmap.

The "custom authentication" and "custom release process" in first-edition-atlas are not first-edition code. They are upstream's only sign-in and only release path, both shaped around the first edition's Azure and Entra setup. That is the real gap this concept closes.

## Where both repositories stand

Most of the hard separation work is done; the gaps are in what upstream releases and what it assumes about hosting and sign-in. elabs-atlas was read from the local checkout at commit `e87b8dc`. first-edition-atlas was read through GitHub, because the folder-access prompt for the local checkout was not answered.

### What already exists

- **Neutral core and pack contract 1.** `pack/<id>/pack.json` carries wording, theme, fonts, brand, catalog, icon sets, starters, decorations, dialect aliases and AI guidance. A schema, one loader, a layering rule and a words guard enforce it.
- **Fork tooling.** `fork.json`, `pnpm fork:check` and `scripts/fork-merge-upstream.mjs` keep a source fork conflict-free. A neutral snapshot export proves a copy is clean.
- **One runtime, three images.** A plain Node HTTP server on PostgreSQL (95 migrations), a Vite and React front end, an operations image (migrate, backup, admin) and an optional render service with headless Chromium.
- **A serious identity core.** Opaque sessions, CSRF, personal API keys for MCP, suspension, invitations and a revocation window, all tested against PostgreSQL.

### What blocks the goal

| Area | Finding | Consequence |
| --- | --- | --- |
| Distribution | first-edition-atlas is a full source fork: about 7,270 tracked upstream files plus `pack/first-edition`, merged commit by commit ("Merge upstream 753e514e"). | Every upstream change travels as source. Pack checks break when internals move ("first-edition checks follow upstream"). |
| Pack | The pack is compiled in. Vite virtual modules and `--build-arg ATLAS_PACK` bake it into the bundle; production never reads `pack/`. | A stock image cannot be branded at run time. An edition must build. |
| Releases | No git tags. `package.json` is `0.1.0` and private. Release names are dates (`1.261119.223246`). GitHub workflows are switched off. | Nothing is published that a company could pin to. |
| Release path | `/release` runs an Azure registry task that clones the head of `main` and builds there. Deploy values live in the pack as `azure.*` keys. | The release process is Azure-only and builds from a branch, not from a released version. |
| Sign-in | Microsoft Entra only. Subjects are keyed by tenant UUID and object UUID. Eligibility is Entra group membership read from Microsoft Graph. | No personal mode, no email invitations outside the tenant, no Okta, Google or SAML. |
| Provider seam | `seams.identityProvider` exists, but only the development harness may pass it. No setting selects a provider. | The seam is the right starting point and needs to become a supported port. |
| Email | Invitation and sharing emails go out through Graph `Mail.Send` from the sending person's own mailbox. There is no SMTP path. | Email depends on Entra too. |
| Hosting assumptions | Daily jobs and background directory checks run on in-process timers, and the event stream is a long-lived response. | Hosts that scale to zero need a different trigger. |
| Community files | No CONTRIBUTING, CODE_OF_CONDUCT, SECURITY, GOVERNANCE, CODEOWNERS, or issue and pull-request templates. | GitHub's community checklist is mostly empty. |
| Repository weight | `planning/` holds 1,473 tracked files, `.claude/` 212, `.agents/` 130. The README's Contributing section points only at the planning bundle and agent instructions. | A first-time human contributor has no obvious way in. |
| Positioning | README and `package.json` describe "architecture diagrams from YAML". | The product is now documents, stories, products and projects too. The public story should say so. |

## Target architecture

Three layers, each with one owner and one way to change: the core is released upstream, an edition adds data at build time, and an instance is configured at run time.

Diagram (described): three stacked layers.

- **Core: elabs-atlas, released upstream.** Source and neutral pack → Release vX.Y.Z (tagged, signed, SBOM; edge, rc, stable) → Published images (atlas, atlas-ops, atlas-render; atlas-builder holding sources and dependencies).
- **Edition: one repository per company, data only.** Edition repository (`pack/first-edition`, `deploy/`, pinned Atlas version) → Edition build in CI (pack check, build, smoke walk), fed by the builder image → Edition image (for example `1.5.0-first-edition.3`, in the company registry).
- **Instance: one per environment, configured at run time.** Run-time configuration (identity mode, mail, storage, database; set in the wizard or by environment) plus the edition image, deployed by digest → Running Atlas (Compose, Azure Container Apps, Vercel, Kubernetes).
- A second path goes from the published images straight to a running Atlas: the stock image, with no build.

The builder image is the only bridge from core to edition. The stock-image path is for people who build nothing.

The sorting rule decides where any customization goes. What differs per company is pack data. What differs per environment is run-time configuration. What is behaviour is a core feature behind a setting, built upstream. Nothing is solved by editing core files downstream.

| A company wants to change | Layer | Mechanism | Status |
| --- | --- | --- | --- |
| Name, wording, theme, fonts, logo, email artwork | Edition | Pack contract | Exists |
| Catalog, icon sets, starters, templates, document and story designs | Edition | Pack contract | Exists |
| File-format spellings of existing content, AI guidance text | Edition | Pack contract (aliases, guidance) | Exists |
| Sign-in method and who is admitted | Instance | Identity port and admission policy | New |
| How email is sent | Instance | Mail port: SMTP, Microsoft Graph, none | New |
| Where uploaded bytes live | Instance | Storage port: database (today), S3-compatible, Azure Blob | Port exists, one adapter |
| Where it runs | Edition `deploy/` folder | Deploy kit, one adapter per target | New |
| Logo, name and accent colour without building anything | Instance | Branding settings in the app, for stock-image users | New, small |
| Behaviour no setting covers | Core | Feature request upstream, guarded by a setting | Rule exists (pack contract rule 4) |

Two consequences follow. Deploy values (`azure.*`, `repository.*`) leave the pack, because they describe a hosting target and not an organization. And sign-in settings are never pack data, because one edition runs in several environments with different identity providers.

## Distribution: an edition without the source

Upstream publishes a builder image next to the runtime images, and an edition builds its own image from that builder plus its pack. This keeps the compiled-in pack exactly as it works today and removes the source fork.

| Option | How it works | Verdict |
| --- | --- | --- |
| A. Source fork with a pack | Today's model: full copy, merge every upstream commit. | Keep only for people who contribute code upstream. |
| B. Builder image | `atlas-builder:X.Y.Z` holds the sources and installed dependencies of one release. The edition's Dockerfile copies its pack in, runs the build, and copies the result onto the runtime base. | **Recommended now.** Small change, full pack power, no source in the edition. |
| C. Run-time pack | A stock image reads a mounted pack at start. | Later. It needs the theme, catalog, icons and content engine moved from build time to run time. |
| D. npm packages | Server and app published as packages, the edition is a small app that depends on them. | Not needed. It exposes a wide source-level API to keep stable. |

Option B is the pattern Keycloak and Directus users follow for themes and extensions: extend the official image and run its build step, instead of rebuilding from source ([Keycloak example](https://github.com/inventage/keycloak-custom), [Directus example](https://easypanel.io/dockerizer/directus)).

### The edition repository

```
first-edition-atlas/
  atlas.edition.json     { "atlas": "1.4.0", "pack": "first-edition" }
  pack/first-edition/             the pack, unchanged
  deploy/                target configuration, no secrets
  Dockerfile             about ten lines, below
  .github/workflows/     build, test, release (reusable workflows from upstream)
  renovate.json          opens the upgrade pull request
  planning/  docs/       the first edition's own history
```

```dockerfile
ARG ATLAS_VERSION
FROM ghcr.io/<org>/atlas-builder:${ATLAS_VERSION} AS build
COPY pack/first-edition/ ./pack/first-edition/
RUN atlas pack check first-edition && atlas build --pack first-edition

FROM ghcr.io/<org>/atlas-runtime-base:${ATLAS_VERSION}
COPY --from=build /runtime/ ./
```

### What has to change upstream for this

1. **A small `atlas` command** in the builder image that wraps what exists: `pack check` (schema, loader, pack checks), `build` (`build:managed` and the runtime staging), `dev` (the development server with a mounted pack).
2. **A pack test kit.** Pack checks import upstream internals today, which is why they broke on a route rename. They need a small supported helper module, versioned with the pack contract.
3. **Pack contract 2.** Move `deploy.*` out of the pack into the edition's `deploy/` folder. Keep `local.*`, `guard.*` and `fork.json` for source forks only. Add a declared compatible Atlas range.
4. **A reference edition in upstream CI.** A fictional "acme" pack built with the builder image on every release, so a contract break is caught before any company sees it.
5. **A compatibility promise.** A pack written for contract N works with every 1.x release that reads contract N. A breaking contract change is a major version and ships with a migration command.

For people who will never build an image (personal use, a small team on a stock image), the app gets a small Branding page: name, logo, accent colour. That covers the common case of option C without the refactor.

## Identity

Atlas keeps its own sessions, policy and API keys, and puts sign-in behind a port with three shipped modes. Better Auth is the right engine behind that port; today's Entra code stays as one adapter.

### Three modes, chosen at first start

| Mode | For | Sign-in | Who gets in | People directory | Needs |
| --- | --- | --- | --- | --- | --- |
| Personal | One person on a laptop, a small server or Vercel | Owner account created in the setup wizard: password, optional passkey | The owner | None | Nothing external |
| Team | A group of any size without an identity team | Email and password or magic link, optional Google, Microsoft or GitHub sign-in, passkeys, two-factor | Anyone an administrator invites by email, optional domain allowlist | Atlas's own users | SMTP, or copy the invite link by hand |
| Enterprise | A company-wide rollout | SSO over OIDC or SAML to Entra, Okta, Google Workspace, Ping, Keycloak; passwords off; one break-glass administrator | Identity-provider group or claim mapped to access and to the administrator role | SCIM-provisioned users and groups, or live Microsoft Graph | An app registration at the identity provider |

Atlas stays one organization per deployment, as the owner decided on 2026-10-24. That removes the whole multi-tenant layer from the identity design.

### First-start experience

A new deployment with an empty database opens a setup wizard, protected by a one-time token printed in the server log. The steps are: organization and branding, identity mode with a provider form and a test sign-in, email with a test message, first administrator. Every wizard value can also be set by environment variable, and a value set that way shows as "managed by the environment". Platform teams get infrastructure as code; individuals get a wizard.

### What changes in the core

1. **Promote the seam to a port.** `seams.identityProvider` and the shared session issuance already separate "prove who this is" from "issue the session". Make the provider selectable by configuration, with a written adapter contract and a conformance test suite.
2. **Generalize the subject key.** Subjects and grants are keyed by tenant UUID and object UUID. Add a provider and an external subject string, and keep the UUID columns for Entra. Existing rows need no rewrite.
3. **Turn eligibility into an admission policy.** Today it means "member of an Entra group, or invited". The general forms are: owner only, invited, domain allowlist, mapped group or claim, SCIM-provisioned. The revocation logic stays; for local and SCIM users the re-check is a database read instead of a Graph call.
4. **Split the directory port.** People search and sharing read from a directory. Adapters: local users, SCIM-synced users and groups, Microsoft Graph (existing).
5. **Add a mail port.** SMTP as the default, the existing Graph sender as an adapter, and "none" for Personal.
6. **Wire deprovisioning into the existing hooks.** A SCIM deactivation calls the credential revocation registry that suspension already uses, so sessions and API keys end together.

### Library choice

| Option | Fit | Verdict |
| --- | --- | --- |
| Better Auth | A TypeScript library that runs inside the app against its own PostgreSQL tables. Plugins for magic link, passkeys, two-factor, SSO over OIDC and SAML 2.0, SCIM 2.0, and an OAuth 2.1 provider for MCP clients. | **Use it**, behind the port. |
| Extend the current `openid-client` code | Covers generic OIDC well. Passwords, magic links, SAML and SCIM would be hand-written security code. | Keep for the Entra adapter only. |
| Auth.js | Maintained by the Better Auth team since September 2025, which points new projects to Better Auth. | No. |
| A separate identity server (Keycloak, Zitadel, Authentik) | Atlas would speak only OIDC. Every Personal and Team user would have to run a second service. | Supported automatically through Enterprise OIDC, not required. |
| A hosted service (WorkOS, Clerk, Auth0) | Fast enterprise SSO, but a paid vendor in the sign-in path of a self-hosted open-source product. | No as a default. |

What the research says about Better Auth, as of September to November 2026:

- Its SSO plugin covers OIDC and SAML 2.0, including IdP-initiated sign-in and SAML single logout ([docs](https://better-auth.com/docs/plugins/sso)). SCIM provisioning stands on its own since 1.7 and no longer depends on the organization or SSO plugins ([1.7 notes](https://better-auth.com/blog/1-7-rc)).
- Vercel acquired it on 7 July 2026 ([review](https://startwithidentity.com/vendors/open-source/better-auth/)).
- The same review counts 13 security advisories in 2026, one critical (CVE-2026-53512, fixed in 1.6.11), and notes fast fixes, a concentrated contributor base and an open-core direction.
- The self-service SSO onboarding dashboard belongs to the paid Infrastructure product ([1.5 notes](https://better-auth.com/blog/1-5)). The SSO and SCIM plugins are separate packages.
- Its API moves quickly: 1.7 removed the old OIDC provider plugin and moved MCP to a new package.

Those cautions are the reason for the port. Better Auth proves who the person is and manages accounts, invitations, passkeys, SSO connections and SCIM. Atlas then issues its own session through the existing issuance step. Only the adapter imports Better Auth, each mode mounts only the plugins it needs, and an advisory in a plugin that is not mounted does not reach the deployment.

### What the first edition sees

Nothing on day one. The Entra adapter is the existing code selected by configuration, with delegated directory access as today. Moving the first edition to generic Enterprise SSO later is optional, and only worth it if SCIM becomes available.

## Deployment targets

Every target runs the same images under the same configuration contract; a target adapter only describes how to provision and roll out. That keeps "support a new host" a documentation and template task, not a code change.

The contract is: the `atlas` image (web and API, `PORT`, `/health/live`, readiness), the `atlas-ops` image (migrate, backup, admin as one-shot jobs), the optional `atlas-render` image (PDF and PNG export), PostgreSQL 16, and a documented set of environment variables with a `config check` command.

| Target | For | Shape | Tier | Work needed |
| --- | --- | --- | --- | --- |
| Docker Compose | Personal use, evaluation, small servers | A Compose file that pulls released images, PostgreSQL, optional render service | 1 | Today's `pnpm local` builds from source and has no sign-in. Publish images, ship a pull-only Compose file, add the setup wizard. |
| Azure Container Apps | The first edition today, Azure shops | The existing Bicep templates, jobs for migrate and backup | 1 | Deploy a released image by digest instead of building from the head of `main` in a registry task. |
| Vercel | Personal and team quick start | The stock image on Vercel's container runtime, PostgreSQL from the Marketplace | 2 | See below. |
| Kubernetes | Platform teams | A Helm chart: deployment, migrate job, backup cron job, ingress | 2 | New chart, later. |
| Railway, Render, Fly.io, Cloud Run, App Runner | Anyone | The same image, one docs page each | 3, community | Documentation only. |

Tier 1 is tested in CI on every release. Tier 2 is documented and smoke-tested per release. Tier 3 is community-maintained.

### Vercel: feasible, with three conditions

Vercel now runs any HTTP server from a Dockerfile on Fluid compute, as a beta on all plans ([docs](https://vercel.com/docs/functions/runtimes/container), [announcement](https://vercel.com/blog/dockerfile-on-vercel)). That makes Atlas deployable there without rewriting the server. Three properties of that runtime need work in the core first:

- **Scale to zero.** A production instance without traffic for five minutes is shut down. In-process timers (daily jobs, background directory re-checks) stop with it.
- **Stateless containers.** Durable storage attached to a container is announced but not shipped. Atlas already stores uploaded bytes in PostgreSQL, so this costs nothing.
- **Function limits apply.** The event stream is a long-lived response and is cut at the function duration limit, so the client must reconnect cleanly. The Chromium render service has to fit the registry's image limits or stay off.

Vercel is tier 2 while its container runtime is in beta. A "Deploy to Vercel" button for Personal mode is still the fastest way for someone to try Atlas, which is worth the work.

### Portability work in the core

1. **Scheduler port.** In-process timers stay the default. A second mode runs due jobs when an authenticated job endpoint or `atlas-ops jobs run` is called, for cron-triggered hosts.
2. **Migrate on start, opt-in.** `atlas-ops migrate` stays the standard. A single-container host can set a flag to migrate under an advisory lock at start.
3. **Mail and storage ports**, as in the identity section.
4. **Render service stays optional.** Export shows as unavailable instead of failing when no render service is configured.
5. **Event stream reconnect.** Verify the client resumes after a server-side cut and catches up from the event feed.

## Release process

Upstream releases versions; editions consume versions. Today both repositories release "whatever is on main", which is the habit to retire.

### Upstream (elabs-atlas)

- **Versioning.** SemVer, starting at 1.0.0 with the public launch. The date-based name stays as build metadata. A major version is required for a breaking change to any published contract: pack contract, environment variables, HTTP API v1, MCP contract, YAML dialect.
- **Database.** Migrations stay forward-only and upstream-only. Any 1.x release upgrades directly to the latest 1.x. Release notes state whether a release migrates and therefore cannot be rolled back.
- **Branching.** Trunk-based on `main`. A release branch exists only to backport a fix to the latest minor.
- **Release pull request.** Conventional Commits are already in use. A release tool (release-please or equivalent) keeps a release pull request with the version bump and changelog; merging it tags `vX.Y.Z` and starts the release workflow.
- **Channels.** `edge` from every merge to `main`, `rc` for editions to test against, `stable`. A monthly minor and patches as needed is a reasonable starting cadence.
- **Support policy.** Security fixes for the latest minor. Say so in SECURITY.md.

Artifacts of one release:

| Artifact | Where | Purpose |
| --- | --- | --- |
| `atlas`, `atlas-ops`, `atlas-render`, `atlas-builder` images, amd64 and arm64 | GitHub Container Registry | Run a stock Atlas; build an edition |
| Compose bundle and environment template | GitHub release assets | Personal and evaluation installs |
| Pack schema, pack test kit, `create-atlas-edition` | npm | Edition tooling outside the builder image |
| Authoring package (MCP skills and prompts) | GitHub release assets | AI clients |
| SBOM, keyless signature, build provenance attestation per image | Registry and release assets | Supply-chain verification |
| Release notes with an upgrade section | GitHub release, Settings › About | What users notice; migrations, contract and configuration changes |

Signing by digest with keyless Cosign, an attached SBOM and a provenance attestation is the pattern current open-source pipelines converge on, and OpenSSF Scorecard checks for it ([CNCF write-up](https://cncf.io/blog/2026/06/26/securing-ci-cd-for-an-open-source-project-part-3-credentials-verification-and-whats-next), [Docker guide](https://docs.docker.com/learn/content/build-a-trusted-delivery-pipeline/)).

Gates added to today's four CI jobs: a neutral-pack browser proof, an upgrade test (previous stable database, migrate, smoke), the reference edition build, a per-architecture image smoke test and a vulnerability scan. `ci.yml` already pins actions by commit; `release.yml` should follow, which its own header lists as open.

Upstream also runs a public demo from `edge` with the neutral pack in Team mode. It doubles as the continuous test of the deploy kit.

### Edition (first-edition-atlas)

1. Renovate opens a pull request that bumps the Atlas version in `atlas.edition.json`.
2. CI runs `atlas pack check`, builds the edition image with the builder, starts it against PostgreSQL and runs a smoke walk: health, sign-in, open a seeded starter.
3. The pull request shows upstream's upgrade notes, with a visible flag when the release migrates the database.
4. Merging pushes the image to the company registry, tagged with both versions, for example `1.5.0-first-edition.3`.
5. Staging deploys automatically. Production deploys by digest through a protected GitHub environment with a required approval.
6. A pack-only change takes the same path without a version bump.

The `/release` command can remain as the friendly front: it drafts the release notes and triggers the workflow. Its long manual lookup of the production target goes away, because the workflow is handed a digest and a named environment.

## The company workflow

A company goes from nothing to its own branded, signed-in Atlas without reading or copying the source. The same steps are the acceptance test for this whole concept.

1. **Scaffold.** `npm create atlas-edition@latest acme` creates the edition repository: a pack copied from the neutral one, the Dockerfile, the workflows, a `deploy/` folder and the Renovate configuration.
2. **Brand.** Edit the pack: theme tokens, fonts, logo, wording, email artwork.
3. **Seed.** Add the company's catalog, icon sets, starters, templates and document designs.
4. **Preview.** `atlas dev` runs the development server from the builder image with the pack mounted. No source checkout.
5. **Check.** `atlas pack check` validates the manifest, the layering and the pack's own checks.
6. **Choose a target.** `atlas deploy init azure-container-apps` (or `compose`, `vercel`, `helm`) writes the target's templates into `deploy/`.
7. **First start.** The setup wizard, or environment variables, select the identity mode and the mail settings and create the first administrator.
8. **Operate.** Upgrades arrive as pull requests. Backups, migrations and administration run through the operations image.

A person who wants Atlas for themselves skips steps 1 to 6: `docker compose up` with the stock image, or a deploy button, then the wizard and the Branding page.

For the first edition the conversion is mostly deletion. `pack/first-edition` stays as it is, deploy values move to `deploy/`, `planning/` and the first-edition-owned folders stay, and everything that is upstream source leaves the repository. The old history is kept as an archive branch.

## Open-source readiness

The code is neutral; what a stranger needs to contribute safely is not there yet. The work falls into five groups.

### Community files

`CONTRIBUTING.md`, `CODE_OF_CONDUCT.md` (Contributor Covenant), `SECURITY.md` with GitHub private vulnerability reporting, `GOVERNANCE.md`, `MAINTAINERS.md`, `CODEOWNERS`, `SUPPORT.md`, issue forms, a pull-request template, Discussions, and labels including `good first issue`.

### Governance

Start with what is true: one lead maintainer who decides, plus named maintainers per area as they appear. Write down how someone becomes a maintainer, how a decision is recorded, and who answers a security report (at least two people). The planning bundle's "owner decision" becomes "maintainer decision" in upstream wording.

The planning bundle is a strength, but it is the maintainers' ledger. Outsiders propose through an issue or an RFC discussion, and a maintainer files accepted ones as RS and DG items. Keep `AGENTS.md` and the skills in the tree, since agent-assisted contribution is how this project is actually built. Decide whether the full planning history and run logs stay in the main repository (see Decisions).

### Contributor experience

- **A ten-minute start.** `pnpm install`, `pnpm dev`, test users. This works today and needs Docker; say so at the top of CONTRIBUTING.
- **A fast check.** A contributor-facing command that finishes in a few minutes. The full gate, database suites and browser proof run in CI.
- **A map.** One architecture page: the spec and dialect, the content engine, the managed server, the pack seam, the ports. Then "how to add a diagram kind", "how to add an identity adapter", "how to add a deploy target".
- **A documentation site** generated from `docs/`, with install guides per target and the pack reference.
- **CI switched on** for the public repository, with required checks and branch protection on `main`.

One dependency needs the same treatment: `@elabs-ai/components-*` is patched in `patches/`. Contributors need that library's repository open to fixes, or UI bugs dead-end in Atlas.

### Security posture

CodeQL, dependency review, secret scanning with push protection, OpenSSF Scorecard, signed releases, and a published threat model built from the existing policy and identity documents. No telemetry; state that in the README.

### Positioning

Rewrite the README opening and `PRODUCT.md` around what the owner described: one place to maintain knowledge as structured, versioned source, and turn it into presentable assets (diagrams, documents, stories) that stay current and are not locked into one AI vendor's application. "Architecture diagrams from YAML" undersells it.

## Roadmap

A decision phase and five build phases, ordered so that first-edition production keeps releasing throughout and each phase is proven on it before the next begins. Release engineering comes first because everything else consumes its artifacts.

| Phase | What happens | Acceptance check |
| --- | --- | --- |
| 0. Decisions and spikes | The decisions below are taken; four spikes answer the open technical questions; contracts and fixtures are written for phases 1 to 3. | Each spike has a written result; no phase starts with an open question. |
| 1. Release engineering | SemVer and release pull request, images on the registry including the builder, signing and SBOM, CI switched on, pull-only Compose file, upgrade test. | On a clean machine, `docker compose up` runs a release candidate with no source checkout. |
| 2. Edition model | `atlas` command, pack test kit, pack contract 2, reference edition in CI, reusable workflows; first-edition-atlas converted. | First-edition production runs an image built from the builder and `pack/first-edition`. The repository holds no upstream source. A version-bump pull request goes green unaided. |
| 3. Identity | Port and conformance suite with Entra as the first adapter; generalized subject key; Better Auth adapter for Personal, then Team with SMTP; Enterprise SSO over OIDC and SAML; SCIM; setup wizard. | Each mode passes the same conformance suite and its own browser walk. The first edition's sign-in behaves as before, shown by the existing identity suites. |
| 4. Deploy kit | Azure by digest, scheduler port, Vercel, Helm chart, storage adapters. | The public demo deploys from `edge` unattended. A Personal instance runs on Vercel through a scale-to-zero cycle without losing a daily job. |
| 5. Community launch | Community and governance files, documentation site, positioning, public roadmap, announcement. | GitHub's community profile is complete; a first outside pull request is merged through the documented path. |

Phase 3's first step (the port with the Entra adapter, no behaviour change) can run alongside phase 1.

### Spikes for phase 0

1. **Better Auth bridge.** Mount Better Auth on the plain Node server with the existing `pg` pool; sign in with email and password; hand the proven identity to the shared session issuance. Record how its tables and migrations sit beside Atlas's.
2. **Builder parity.** Build `pack/first-edition` with a builder image and compare the result with today's first-edition image, file by file.
3. **Vercel.** Deploy the stock runtime image with a Marketplace PostgreSQL. Measure cold start, event stream behaviour at the duration limit, and what stops at scale-down.
4. **Subject key migration.** Run the expanded subject and grant schema against a copy of production data and the full identity suites.

## Decisions needed

Eight decisions are the owner's; each has a recommendation, and none blocks starting phase 0.

| # | Decision | Recommendation | Why |
| --- | --- | --- | --- |
| 1 | How editions consume a release | Builder image now, run-time pack later | Works with the compiled-in pack; smallest change |
| 2 | Sign-in engine | Better Auth behind the identity port; Entra code kept as an adapter | Covers all three modes; the port contains its churn and advisories |
| 3 | Sessions | Keep Atlas sessions and exchange into them after sign-in | Policy, revocation and API keys depend on them; confirm in spike 1 |
| 4 | Tenancy | One organization per deployment stays | Already the owner's decision; keeps identity simple |
| 5 | UI library | Open the `elabs-components` repository to outside fixes | Otherwise UI contributions dead-end |
| 6 | Vercel | Tier 2 while the container runtime is in beta | Useful as a try-it path; not a production promise yet |
| 7 | Version line | 1.0.0 at public launch; date names become build metadata | Editions need something to pin |
| 8 | Planning history in the public tree | Keep the bundle; move run logs and agent hand-off notes out | The ledger explains decisions; logs are noise for contributors |

A ninth question came up after the doc was written: the GitHub Actions workflows are disabled (owner decision 2026-11-06, billing). When the repository goes public, and whether the workflows come back on then, decides how phase 1 builds and publishes images.

## Not verified, and sources

This is a read-only review; nothing was built, run or changed in either repository.

- **first-edition-atlas** was read through GitHub only: the root listing, the 25 latest commits, `pack/first-edition/pack.json`, `fork.json` and the deploy settings. Its workflows, first-edition-only checks and local state were not opened.
- **Better Auth on this server.** That it mounts on a plain Node HTTP server with the existing `pg` pool, and exchanges cleanly into Atlas sessions, is expected from its documentation but untested here. Spike 1 settles it.
- **Vercel limits.** Duration, memory and image-size numbers for the container runtime were not read in full; the product is in beta and they may change.
- **Out of scope.** Licensing, trademarks and contribution terms are the owner's and are not covered in this concept.
- **Event stream reconnect** and the behaviour of in-process state across several replicas were not traced in the client code.
- **Whether elabs-atlas and elabs-components are public today** was not checked.

### Repository sources

`README.md`, `docs/organization-pack.md`, `docs/managed-identity.md`, `docs/testing.md`, `Dockerfile`, `compose.yaml`, `package.json`, `.github/workflows/ci.yml` and `release.yml`, `.claude/commands/release.md`, `infra/azure/release-task.yaml`, `server/managed/start.mjs`, `config.mjs`, `composition.mjs`, `byte-store.mjs`, `daily-jobs.mjs`, `migrations/`, `render-service/service.mjs`, and `planning/Research/RS-30-open-source-split/`.

### Web sources

- [Better Auth: Single Sign-On plugin](https://better-auth.com/docs/plugins/sso)
- [Better Auth: plugin list](https://better-auth.com/docs/plugins)
- [Better Auth 1.5 release notes](https://better-auth.com/blog/1-5)
- [Better Auth 1.7 RC release notes](https://better-auth.com/blog/1-7-rc)
- [Start with Identity: Better Auth review 2026](https://startwithidentity.com/vendors/open-source/better-auth/)
- [Vercel: Container Runtime documentation](https://vercel.com/docs/functions/runtimes/container)
- [Vercel: Run any Dockerfile on Vercel](https://vercel.com/blog/dockerfile-on-vercel)
- [CNCF: Securing CI/CD for an open source project, part 3](https://cncf.io/blog/2026/06/26/securing-ci-cd-for-an-open-source-project-part-3-credentials-verification-and-whats-next)
- [Docker: Build a trusted delivery pipeline](https://docs.docker.com/learn/content/build-a-trusted-delivery-pipeline/)
- [inventage/keycloak-custom](https://github.com/inventage/keycloak-custom)
- [Easypanel: Directus Dockerfile generator](https://easypanel.io/dockerizer/directus)

## Filing note

Filed on 2026-11-21 from the Markdown export of the owner's concept document, text unchanged. It continues [RS-30](../../RS-30-open-source-split/topic.md), which left out the pack-only repository (its option C) and sign-in systems other than Microsoft. The section "Not verified, and sources" above is carried over as written and is repeated in the [topic](../topic.md), where the spikes of this topic are tracked against it. The owner's answers to the section "Decisions needed" are recorded in the topic, not here.

# Citations

- The owner's concept document "Atlas open-source concept: releases, editions, identity and deployment", 2026-11-21, Markdown export. Its repository sources and web sources are listed in the section "Not verified, and sources" above.
- Predecessor: `planning/Research/RS-30-open-source-split/outputs/2026-11-14-open-source-split-plan.md`.
