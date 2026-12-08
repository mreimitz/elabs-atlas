---
description: Publish an Atlas release — show what is in it, draft the release notes, check the proof stamp, build, check and publish the images with a manifest, record the release; it never deploys
argument-hint: "[status — only show what the next release would contain]"
allowed-tools: Read, Grep, Glob, Edit, AskUserQuestion, Bash(git:*), Bash(pnpm:*), Bash(node:*), Bash(jq:*)
---

Publish an Atlas release (argument: `$ARGUMENTS`). A release builds, checks and publishes Atlas's
images with a release manifest and release notes, and records them under `docs/releases/`. It
never deploys (owner decision 2026-12-05): it reads and changes no cloud resource, runs no
database migration against a live database, and puts nothing live. Deploying a published release
is a separate act of whoever operates an installation (an edition deploying its own copy, or
someone running the reference kit); step 5 hands them the sequence.

What `pnpm release` does, step by step, and every flag it takes:
[release artifacts](../../docs/release-artifacts.md), "Release path". Commits are never
published by themselves: this command is the only way a commit becomes a release.

## 0. What is in it (read-only)

1. The previous release is the newest record under `docs/releases/` (one folder per version;
   `ls docs/releases`). Read its `release-manifest.json`: `version`, `build` and `commit` are the
   previous version, its build name and its commit. Check the commit with
   `git rev-parse --verify <commit>^{commit}` and use it as `<previous>`. Its `atlas` entry in
   `image-refs.json` names the registry and the previous runtime image. No record (a first
   release): say so, and ask the owner for the registry.
2. The head being released is local `main`, the commit the test supervisor lands and proves on.
   `git fetch origin main`, then `git merge-base --is-ancestor main origin/main` tells whether
   it is already on GitHub `main`. A commit that is not there is pushed only with the owner's
   approval: published images name their source commit, and readers must be able to find it.
3. Show `git log --oneline <previous>..main` in plain words: what the people who use Atlas will
   notice, and what an operator must know.
4. List the new files in `server/managed/migrations/` since `<previous>`. They matter to
   operators: a deployment runs them against its database. `pnpm release` diffs them itself
   (`--previous-ref`) and records them in the manifest; its upgrade check runs the previous
   release's own migrate and grants jobs on the migrated database. Also check that no migration
   the previous release already had changed: `git diff --name-status <previous> main -- server/managed/migrations`
   must show only `A` lines. When migrations are added, decide `--previous-release-runs` with the
   owner: `true` only when every new migration starts with `-- rollback: add-only`
   ([managed deployment](../../docs/managed-deployment.md)), else `false`.
5. Run `pnpm compat:corpus --previous <previous>` (a few minutes). Exit 1 means the previous
   release could not safely read what this release saves, so an installation that goes back to it
   would break documents: stop and tell the owner. Documents it lists as unreadable keep their
   text; mention them in plain words.
6. Nothing new since `<previous>`: say so and stop. Argument `status`: stop here.

## 1a. Release notes

Settings → About Atlas shows `RELEASE_NOTES` in `src/settings/release-notes.ts`, newest first
(owner decision, 2026-10-14). Every release that changes something users notice gets an entry,
which the owner approves before the release is published. The entry is part of the commit the
proof covers and the images carry, so it is written and committed before step 2.

Where the entry goes: upstream writes it into `src/settings/release-notes.ts`. A fork (a
`pack/<id>/fork.json` exists) writes it into its pack's release notes file instead, as an item of
`entries` (the file `product.releaseNotes` names in `pack/<id>/pack.json`;
`docs/organization-pack.md`, "Release notes"), never into `src/settings/release-notes.ts`,
which stays equal to upstream. The entry has the same fields, including `fixedFeedback`, and the
steps below apply to it unchanged; the merged history newest first is what About Atlas shows.

1. The newest entry may still have no `version`. If the previous release (step 0) published it,
   its release record names its build: set its `version` to that build name now (step 4 should
   have done it). Otherwise the entry is a draft for a release that was never published: rework
   it into the new entry below instead of adding a second one.
2. Draft the new entry at the top: `date` today in UTC, no `version` yet (step 4 sets it), a
   short `title`, and `changes` typed `new`, `improved` or `fixed`. Add `important` only when
   people must act or something they rely on changes. Write for the people who use Atlas: what
   they will notice, in full sentences, with no work-item codes, file names, commands or internal
   terms. Leave out what users never see (tests, docs, tooling). Nothing users would notice: no
   entry, say so, and skip to step 2.
   **Fixed feedback.** Propose the user feedback this release fixed: the `atlas-feedback`
   issues closed as completed since the previous release was published (its day: the date of
   its build name, else its entry's `date`), in the repository set under Settings ›
   Administration › Feedback (ask the owner when unsure):
   `gh issue list --repo <owner/name> --label atlas-feedback --state closed --search "reason:completed closed:>YYYY-MM-DD" --json number,title,body,labels --limit 200`.
   For each, add `{ feedbackId, issue, kind, title }` to the new entry's `fixedFeedback`:
   `feedbackId` from the body's `<!-- atlas-feedback:<id> -->` marker (no marker: leave it
   out), `issue` the number, `kind` `bug` for the `bug` label and `feature` for `enhancement`,
   and `title` the issue title, rewritten in plain language when it names internals. Skip an id
   an older entry already lists. These ship in the same entry: the first start of an
   installation on this release marks them fixed and tells each sender in Atlas, and an
   administrator may then email them (Settings › Feedback, Send fix notices). Show them in the
   approval preview as their own list.
3. Ask the owner with AskUserQuestion, the whole draft in the option preview (text written
   just before a question is not seen): "Approve" / "Change it" / "Release without notes". On
   approval, run
   `node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/settings-ui.test.mjs`
   and hand the entry to the test supervisor to land on `main` (pushing it to GitHub `main` needs
   the owner's approval, as in step 0). The release then publishes that new head.

## 2. Proof

`pnpm release` refuses unless the checkout is clean, at the commit, and a green
`pnpm gate --full` stamp exists for that commit's tree, or a green
`pnpm gate --after-full <commit>` stamp: a full run on an earlier commit plus what changed since
and what failed there (`docs/release-artifacts.md`, "Release path", step 1). Proof runs belong to the test supervisor (owner decision 2026-11-01):
this command never runs them and never sets the proof mark. Check first, without building
anything:

```bash
SHA="$(git rev-parse --verify 'main^{commit}')"; echo "$SHA"
git worktree add --detach .claude/worktrees/release-publish "$SHA"
pnpm -C .claude/worktrees/release-publish install --frozen-lockfile
```

Shell variables do not survive from one command to the next: record the printed SHA and write it
out literally wherever a later command says `$SHA`.

Then, in that checkout, the same `pnpm release` invocation as step 3 with `--dry-run` added. It
runs the proof and version steps (git reads and the stamp lookup only), prints the plan and
writes nothing. A missing stamp (`release_proof_missing`): stop, and ask the test supervisor to
prove that commit; publish only after its stamp exists. When a full run on an earlier commit
ended and only small fixes followed, ask for `pnpm gate --after-full <that commit>`, never for a
second full run (owner decision 2026-12-08), and write both runs into the release record. Never
weaken a test to get a stamp.

## 3. Publish

Signing in to the registry is the owner's own act, on this machine, before this step; the
command never signs in and reads no registry secret. Pull the previous runtime image named in
step 0 first (the upgrade check runs offline). Then, in the checkout of step 2, with `<registry>`
and the previous facts from step 0:

```bash
pnpm release --channel rc --rc <N> --registry <registry> \
  --out-dir <new folder outside the checkout> \
  --previous-image <registry>/atlas:<previous version> --previous-ref <previous> \
  --previous-version <previous version> --commit "$SHA" \
  --staging-registry <staging registry> \
  [--contract-change <pack|api|mcp|environment>=<breaking|added|changed>: <text> ...] \
  [--previous-release-runs true|false] [--changes <file.md>]
```

For `stable`, drop `--rc`. `--staging-registry` builds both platforms (required from 1.0.0;
below it the machine's own platform otherwise). Edge is refused before the public launch
(`docs/release-artifacts.md`, "Release path"). The contract changes and the `--changes` file come
from step 0 and step 1a.

Pushing images is outward-facing. Before running it, ask the owner with AskUserQuestion, the
plan of the dry run in the preview: version, commit, registry, migrations, contract changes. The
script itself asks once more for the version (`y`, or a typed version); without a terminal it
needs `--confirm <exact version>`, which only the owner's answer supplies. A version that differs
from the commit's `package.json` is refused: the bump is committed first, through the supervisor,
and the proof stamp follows that commit.

Any failed step stops the run before the push. Report the failing step and stop; nothing was
published. Remove the checkout of step 2 afterwards: `git worktree remove .claude/worktrees/release-publish`.

## 4. Record

As the rc releases did (`git log --oneline -- docs/releases`), one commit on `main`, handed to
the test supervisor to land:

- `docs/releases/<version>/` holds `release-manifest.json` and `release-note.md` from
  `--out-dir`, with the note's Changes filled in and its verification limitations stated, and
  `image-refs.json` (each image to `<registry>/<image>@sha256:<digest>`, from
  `image-digests.json`). `docs/releases/` is append-only: never edit an earlier record.
- The places that name the current published release point at the new one, as the previous
  record commit did (`git show --stat` of it): the published candidate in `README.md` and
  `docs/release-artifacts.md`, and the installation guides that pin a version.
- The new release-notes entry's `version` is set to the published build name (the manifest's
  `build`, `1.<yymmdd>.<hhmmss>`) and its `date` to that name's UTC day; rerun the Settings test
  of step 1a. The edit ships with the next release; the published images carry the entry
  without a name, and About Atlas shows it as the running release.

**Make the record public.** An edition's operators read `docs/releases/<version>/` from GitHub
`main`, so a release is not finished for them while its record is only local (0.1.0-rc.4 was
published without it). After the record commit has landed, push `main` to GitHub, with the
owner's approval: ask for it in the same question as the image push (step 3), naming the number
of commits that become public. Then check that the manifest opens at its public address. Not
approved or not pushed: say so first in the report.

Tags: `pnpm release` pushed the fixed image tag `<version>` and moved the channel tag. The rc
releases made no git tag. A git tag is made only when the owner asks, and pushing it is
outward-facing: confirm with the owner first.

## 5. Report

- The release name (version and build name), its commit, the registry, the image digests, and
  where the manifest is: `docs/releases/<version>/release-manifest.json` (and the `--out-dir`
  run record `release-run.json`).
- What an operator does to deploy it: the sequence in
  [release artifacts](../../docs/release-artifacts.md), "Deploying a published release". The
  release itself put nothing live.
- One line the owner can paste into each edition session they run (ask the owner which; never
  name an organization in this repository), for example: "Atlas `<version>` is published
  (commit `<sha>`, manifest `docs/releases/<version>/release-manifest.json`). Run your own
  compatibility and export checks, then deploy it with the sequence in `docs/release-artifacts.md`,
  'Deploying a published release'."
