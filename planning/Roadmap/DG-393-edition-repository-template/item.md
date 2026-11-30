---
type: "Roadmap Item"
title: "Edition repository template"
description: "A small template repository, holding no Atlas source, from which an organization builds its own edition: a declaration file, a Dockerfile on the builder image, the pack, and one deploy folder per target."
tags: ["roadmap", "DG-393"]
timestamp: "2026-11-30T21:00:00Z"
status: "active"
depends_on: ["DG-390", "DG-391", "DG-392"]
mcp: "n/a: build and packaging, no hosted capability"
---

# Edition repository template

## Goal

A small template repository, holding no Atlas source, from which an organization builds its own edition: a declaration file, a Dockerfile on the builder image, the pack, and one deploy folder per target.

## Why it matters

Today an edition is a fork that merges from upstream. A template that pins a released Atlas by version and digest makes an upgrade one reviewed change and lets the core be developed without knowing its editions.

## Milestones

- [x] atlas.edition.json with its schema and the check atlas pack check --edition
- [x] Template Dockerfile, labels of contract C3 and the tag scheme of C6
- [ ] deploy/compose as the reference target: edition, operations, render and PostgreSQL on one machine
- [ ] The five steps of contract C5 as plain commands, plus a workflow file that runs the same ones, left disabled

## Acceptance

Taken from the contract draft `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-contract-c-edition-repository.md` (a proposal until this item makes it a current contract).

1. Contract C, criterion 1: the template builds the `acme` edition with steps 1 to 3 on a machine with Docker and no GitHub token, no cloud account and no source checkout.
2. Contract C, criterion 2: `atlas.edition.json` validates against the schema; a version outside the pack's range, a wrong digest, or a pack with `deploy`, `local` or `guard` fails step 1 with the key or value named.
3. Contract C, criterion 3: the edition image carries the labels of contracts A4 and C3.
4. Contract C, criterion 4: the edition runtime equals the in-tree build of the same pack and Atlas commit, file for file.
5. Contract C, criterion 5: `deploy/compose` brings up the edition with PostgreSQL, operations and render images and answers ready; `env.example` lists every key the server refuses to start without.
6. Contract C, criterion 6: the same five commands run inside the template's workflow file when Actions are enabled, with no step that exists only there.

## Dependencies

- DG-390
- DG-391
- DG-392

## Notes

- The template lives in `edition-template/` (declaration, schema, Dockerfile, `.dockerignore`, `.gitignore`, `build.sh`, `smoke.sh`, `push.sh`, `deploy/compose/` with its deploy kit `deploy.sh`, and the disabled workflow `.github/workflows/release.yml`). The fixture deploy folder is gone; further deploy targets are later work.
- Started from the test fixture `scripts/tests/fixtures/edition-repository/`; its Dockerfile and compose files moved into `edition-template/` and the fixture folder is deleted.
- Open question 1 of contract C (template as a folder in this repository or as its own repository) is the owner's and is decided before this item starts.

## Owner decisions (2026-11-21, question round)

- The template is a folder in the Atlas repository that organizations copy; it is tested with every Atlas release.
- Each organization pushes its edition image to its own registry; the Atlas namespace holds only the core images.
- Catalog and starter content stay inside the pack, as today.

## Decisions

- 2026-11-30, deploy/compose (lead, fix round 1 of deliverable D): for the compose target the names and addresses (`COMPOSE_PROJECT_NAME`, `EDITION_PORT`, `ATLAS_PUBLIC_ORIGIN`) live in `.env`, which Docker Compose reads and a later deploy kit reads too; `settings.json` names only the target. This narrows contract C4's `settings.json` row ("names and addresses for this target") for compose.

## Test / gate

`pnpm gate` while building, plus the database suites and walk steps the change reaches; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
