---
type: "Roadmap Item"
title: "Try Atlas on Docker Desktop from published images"
description: "Each release also publishes atlas-local, the single-person Atlas with automatic sign-in (the person sets only a display name and picture in Settings), plus one self-contained Docker Compose file, so anyone can run Atlas on Docker Desktop from published images with one prompt or command: no source checkout, no Node.js, no account."
tags: ["roadmap", "DG-528"]
timestamp: "2026-12-03T14:15:51Z"
status: "planned"
mcp: "n/a: no new hosted capability; the local image runs the existing server and its MCP endpoint unchanged"
---

# Try Atlas on Docker Desktop from published images

## Goal

Each release also publishes atlas-local, the single-person Atlas with automatic sign-in (the person sets only a display name and picture in Settings), plus one self-contained Docker Compose file, so anyone can run Atlas on Docker Desktop from published images with one prompt or command: no source checkout, no Node.js, no account.

## Why it matters

Atlas is open source; the quickest honest first look is a local stack that needs nothing but Docker. Today the no-sign-in stack exists only when built from source (owner decision 2026-12-03: publish a local image).

## Milestones

- [ ] Release path builds, smokes, pushes and records atlas-local beside the four images; the manifest schema and release docs name it
- [ ] One published Compose file (secrets, PostgreSQL over TLS, database jobs, atlas-local on 127.0.0.1) starts from images alone; update and backup helpers excluded and answer 503
- [ ] README section with a paste-ready prompt and the plain commands; verified end to end on Docker Desktop from the registry, including name and picture change
- [ ] A release carrying atlas-local is published and its digests read back

## Linked research

No linked research yet.
