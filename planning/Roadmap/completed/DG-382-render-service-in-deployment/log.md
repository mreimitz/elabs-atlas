# Render service in the hosted deployment Update Log

## 2026-12-06

* **Retirement check (lead decision 2026-12-06 under the owner's delegation of 2026-12-06)**: milestones 1 to 6 were met on 2026-11-23 (log below). Milestone 7, the hosted proof of story_render on a live installation, is closed by a move: it is already in DG-456 (G-AZURE and G-DEPLOYMENT, 'The hosted proof of the render service ... (from DG-382)'). Full gate green on 2c50ae7d9 (docs/releases/0.1.0-rc.4/release-note.md, Verification limitations: the exact-tree full gate passed with no failures and stamped that tree).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)

## 2026-11-23

* **Built on wp/DG-382** (milestones 1 to 6 met; one squash commit for the supervisor to land):
  * Deployment: `infra/azure/modules/render.bicep` runs `<app>-render` with internal ingress, insecure traffic refused, one warm replica and `/healthz` probes, under its own identity `id-<p>-render` (image pull and read of `atlas-render-service-token` only, no other secret or setting), the F1 conditions of the security review; the web app gets the https service URL and the token; switch `renderService` (default true). The release task builds and pushes `atlas-render`, and `scripts/deploy/render-release.sh` moves the render app to the run's image by digest before the app rolls over, so Chromium fixes arrive with every release. `docs/deploy-to-azure.md` has "The render service"; `docs/managed-deployment.md` lists the secret, identity and app.
  * Answers: without a usable render service every render feature answers 503 `render-unavailable` with no `Retry-After` and `retryable: false` ("This deployment has no render service"; also for invalid settings and missing keys); busy, unreachable and slow stay retryable. MCP contract 3.15.0, `docs/managed-mcp.md` and the platform contract say so.
  * Settings > About Atlas shows administrators one line: whether the render service is set up and reachable (`GET /api/v1/admin/render-service`, action `admin.render-service.read`). It joins the existing admin MCP exclusion (owner decision 2026-11-08, RS-29 decision 4), as design defaults did.
  * The story guide, the stories skill and the shared workflow say what a client does without a renderer.
* **Milestone 7 (hosted proof) stays open**: it needs the live deployment after the owner's next release. The pilot acceptance item DG-123 that such steps move to has no item folder in this bundle, so the move is not logged there; the supervisor decides where it goes.

* **Owner decision** (security review findings): the owner accepted F1 with its deployment conditions, and F3, F4, F5 and F7; F2, F6 and F8 go to DG-226 as small fixes and do not hold the deployment. Recorded in the [finding](../../../../docs/findings/2026-11-23-render-grant-security-review.md) and the DG-226 log. Milestone 1 (review recorded, no open finding holds the deployment) is met.

* **Owner decision (D1)**: 2026-11-23, asked in the builder session: "Prepare everything". The security review of the render grant is run and recorded now, and the deployment setup (render image in the release task, internal container app, Key Vault token, web app variables) is written now; the next release turns the service on unless the review leaves an open finding. Deploying stays the owner's release. Work started on wp/DG-382 from ff09f740.

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
