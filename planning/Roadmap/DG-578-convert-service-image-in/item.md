---
type: "Roadmap Item"
title: "Convert service image in every release"
description: "Every release publishes the convert service image beside the other images and names its digest in the manifest, so an operator can keep PDF and Office import up to date without building anything."
tags: ["roadmap", "DG-578"]
timestamp: "2026-12-18T14:00:00Z"
status: "active"
milestone: "Now"
mcp: "n/a: release packaging of an existing service, no hosted capability"
---

# Convert service image in every release

## Goal

Every release publishes the convert service image beside the other images and names its digest in the manifest, so an operator can keep PDF and Office import up to date without building anything.

## Why it matters

The deployment guide tells operators to move the convert service to the release's image, but no release publishes one. An installation that converts files keeps an image it built itself, without security updates. Requested by the first edition on 2026-12-07, before it hands operation to another team.

## Milestones

- [x] Licences of the engine, the models and the bundled packages are checked for redistribution in a public registry and recorded for the arm64 image and the amd64 wheels; the owner approves publishing the image
- [x] The release builds the convert image from services/convert, runs its smoke test, pushes it and lists its digest in the manifest and image references; a release without it fails
- [x] An edition release carries the convert image's digest through, and the deployment kit moves the convert service to it or leaves an installation without one alone
- [ ] The deployment guides describe the published image, and the image is rebuilt with each release so base image and package fixes reach operators

## Open checks

- None. The `.pth` OCR read is recorded ([findings](../../../docs/findings/2026-12-19-convert-ocr-torch-models.md)) and the owner decided on 2026-12-19 to ship the files with credit in the image's notice; it no longer blocks a release.

## Linked research

- [RS-35](/Research/RS-35-open-source-distribution/topic.md)
