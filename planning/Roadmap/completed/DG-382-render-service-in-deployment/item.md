---
type: "Roadmap Item"
title: "Render service in the hosted deployment"
description: "A deployment made from the repository runs the render service, so story_render, the pictures in history and compare, and the story PDF work on hosted; a deployment without it says so in a way a client and an administrator can act on."
tags: ["roadmap", "DG-382"]
timestamp: "2026-12-06T19:28:42Z"
status: "done"
mcp: "in-item"
---

# Render service in the hosted deployment

## Goal

A deployment made from the repository runs the render service, so story_render, the pictures in history and compare, and the story PDF work on hosted; a deployment without it says so in a way a client and an administrator can act on.

## Why it matters

On 2026-11-21 story_render on the hosted instance answered render-unavailable, as in the review of 2026-11-20: the Azure infrastructure and the release task build no render image and set no ATLAS_RENDER_SERVICE_URL. An AI client therefore never sees its slides, the measured rules L-201 to L-203 never run, compare shows sketch cards and no PDF can be made. An unconfigured deployment also answers as retryable, so clients retry in vain. RS-34 items 4 and 10.

## Milestones

- [x] The security review of the render grant that DG-226 asks for (owner decision 2026-11-06) is recorded with its findings; an open finding holds the deployment
- [x] The release task builds and pushes the render image; an infrastructure module beside app.bicep runs it as a container app with internal ingress only and one replica kept warm; the token is a Key Vault secret; ATLAS_RENDER_SERVICE_URL and the token reach the web app, ATLAS_RENDER_ALLOWED_ORIGINS the service; the deploy-infra test covers the module
- [x] docs/deploy-to-azure.md describes the service, its variables and how to check it
- [x] Without a configured service every render feature answers render-unavailable with retryable false and the message "This deployment has no render service"; a busy or unreachable service stays retryable; docs/managed-mcp.md, the platform contract and the tool contract say so; a test for each case
- [x] An administrator sees in Settings whether the render service is configured and reachable
- [x] The story guide says what a client does without a renderer: rely on story_validate (the text budget L-004 needs none) and tell the person the slides were not seen
- [x] On hosted: story_render of a five-slide story answers pictures and measured diagnostics within the call budget; history and compare show pictures (moved to DG-456, G-AZURE and G-DEPLOYMENT, on 2026-12-06: it needs a live installation running a release that contains the service)

## Linked research

- [RS-34](/Research/RS-34-user-feedback-solutions/topic.md)

## Scope and references

- Solution: [RS-34 solutions paper](../../../Research/RS-34-user-feedback-solutions/outputs/2026-11-21-feedback-solutions.md), section 3.4.
- Files: `services/render/`, `infra/azure/main.bicep`, `infra/azure/modules/`, `infra/azure/release-task.yaml` (deleted by DG-553, owner decision 2026-12-05), `docs/deploy-to-azure.md`; for the answer of an absent service `server/managed/composition.mjs` and `server/managed/mcp/story-tools.mjs` (both answer `retryable: true` today), `server/managed/render-service-client.mjs`, `docs/managed-mcp.md`, `docs/managed-platform-contract.md`, `docs/managed-policy.md`.
- Boundary: [DG-226](../DG-226-export-and-visual-gate/item.md) owns the service's code and its own milestones; this item owns the service's presence in a deployment and what a deployment without it answers. Neither item changes the other.
- Owner and live steps: the security review (first milestone) and the hosted proof (last milestone) need the owner or the live system. Open decision: D1 (review and deploy now).
- Order: the honest answer (fourth milestone) is code only and can ship before the deployment. The deployment unblocks [DG-386](../DG-386-story-status-stamp/item.md) and [DG-387](../DG-387-compare-scenes-full-size/item.md).
