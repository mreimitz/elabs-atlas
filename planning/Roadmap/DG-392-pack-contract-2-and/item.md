---
type: "Roadmap Item"
title: "Pack contract 2 and the pack test kit"
description: "Organization packs declare the Atlas versions they work with, carry no deployment settings, and test themselves only through a published test kit."
tags: ["roadmap", "DG-392"]
timestamp: "2026-11-21T17:16:52Z"
status: "planned"
depends_on: ["DG-390"]
mcp: "n/a: pack format and build tooling, no hosted capability"
---

# Pack contract 2 and the pack test kit

## Goal

Organization packs declare the Atlas versions they work with, carry no deployment settings, and test themselves only through a published test kit.

## Why it matters

A pack that names deployment hosts cannot be public or reused, and a pack whose checks import core internals breaks on every core change. Contract 2 removes both ties while contract 1 packs keep building.

## Milestones

- [ ] Loader accepts contracts 1 and 2; the atlas range is required in 2 and checked at build and at atlas pack check
- [ ] deploy.* leaves the pack; local.*, guard.* and fork.json remain only for source forks
- [ ] Pack test kit that the neutral pack's checks run on alone
- [ ] Documentation and schema of contract 2, compared by a test

## Acceptance

Taken from the contract draft `planning/Research/RS-35-open-source-distribution/outputs/2026-11-21-contract-b-pack-contract-2.md` (a proposal until this item makes it a current contract).

1. Contract B, criterion 1: the loader accepts contracts 1 and 2; a contract 2 pack without `atlas`, or with `deploy`, fails with a message naming the key.
2. Contract B, criterion 2: a pack whose range excludes the running version is refused at build and at `atlas pack check`, with both versions in the message.
3. Contract B, criterion 3: the `acme` contract 2 fixture passes `atlas pack check` and `atlas build` in the builder image with no network.
4. Contract B, criterion 4: a contract 1 pack still builds and prints one notice per removed key.
5. Contract B, criterion 5: `grep` over a pack's checks finds no import outside the kit; `atlas pack check` fails on one.
6. Contract B, criterion 6: the neutral pack's 9 check files run on the kit alone.
7. Contract B, criterion 8: the documentation and the schema agree on every key; a test compares the field table with the schema.

## Dependencies

- DG-390

## Notes

- Contract B, criterion 7 (the first-edition pack's checks on the kit) belongs to the first edition conversion item.

## Owner decisions (2026-11-21, question round)

- **Contract 1 is removed outright** when contract 2 ships; there is no period in which both load. This replaces acceptance 1 and 4: the loader accepts contract 2 only, and a contract 1 pack is refused with a message that names the contract and the conversion steps.
- The first-edition pack must be converted (DG-394) before the first edition can take that Atlas version.

## Test / gate

`pnpm gate` while building, plus the database suites and walk steps the change reaches; the full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
