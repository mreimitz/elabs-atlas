---
type: "Roadmap Item"
title: "Native scene adapters: diagram, illustration, document excerpt, image, demo and video"
description: "Give each non-slide scene type a full-stage adapter: diagram and illustration scenes host the existing canvas with the diagram walkthrough steps as beats, document excerpts render a slide-sized section, images render the asset, demo scenes load an external page in a sandboxed frame with deliberate activation, no steering and an authored static fallback, and video scenes play within the lifecycle rules decided by RS-26 study 7."
tags: ["roadmap", "DG-290"]
timestamp: "2026-12-02T05:29:39Z"
status: "done"
depends_on: ["DG-289"]
effort: "M (5–6 days)"
mcp: "n/a: scene drawing in the viewer, no new capability"
priority: "P1"
---

# Native scene adapters: diagram, illustration, document excerpt, image, demo and video

## Goal

Give each non-slide scene type a full-stage adapter: diagram and illustration scenes host the existing canvas with the diagram walkthrough steps as beats, document excerpts render a slide-sized section, images render the asset, demo scenes load an external page in a sandboxed frame with deliberate activation, no steering and an authored static fallback, and video scenes play within the lifecycle rules decided by RS-26 study 7.

## Why it matters

Owner decision S1: a slide is one possible scene; a diagram, illustration, demo or video can take the whole stage. Without adapters the story is a deck; with them the same navigation controller moves across every asset kind Atlas governs.

## Milestones

- [x] Diagram and illustration adapters over the existing canvas pane: walkthrough steps appear as beats; the camera returns to the authored entry state on return (browser test).
- [x] Document excerpt and image adapters with restricted and withdrawn placeholders.
- [x] Demo adapter: link-info check, deliberate activation, sandbox and referrer policy as the link preview, frame timeout to the static fallback, Escape handling documented (browser test with a local page).
- [x] Video adapter per the RS-26 study 7 decision; static substitute in the handout.

## Linked research

- [RS-18](/Research/RS-18-presentation-asset-governed-slide/topic.md)
- [RS-26](/Research/RS-26-story-platform-investigations/topic.md)

## Commitment

Approved roadmap commitment: the owner approved the storytelling delivery plan ([delivery plan](/Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-31-storytelling-delivery-plan.md)) on 2026-10-31 (decision S23). The item stays planned until it is briefed and starts only after RS-26 studies 5 (diagram walkthrough integration) and 7 (media lifecycle and external-demo fallback) have closed. Phase 2, in parallel with DG-223 (amended) and DG-224 (amended); DG-291 and DG-292 wait for it.

## User problem and resulting behaviour

The pilot story (concept §5) needs an architecture diagram the presenter can pan and step through, an engine illustration with its own interactions, a security section cut from a document, a product demo on an outside site, and a short video, each filling the stage and each leaving and returning without losing the audience (S1, journey 4). Atlas already draws diagrams and illustrations with walkthrough steps ([docs/dialect-v1.md](../../../../docs/dialect-v1.md) "Stories", `src/story/`), cuts document sections ([document-section-link.tsx](../../../../src/managed/document-section-link.tsx)), previews outside pages in a guarded frame ([link-preview-dialog.tsx](../../../../src/links/link-preview-dialog.tsx), DG-283) and stores images; none of these can yet be a scene.

After this item, each scene type below implements the DG-289 adapter contract:

| Scene | Stage | Beats | Capture and restore | Static fallback |
| --- | --- | --- | --- | --- |
| Diagram | `CanvasPane` ([canvas-pane.tsx:319](../../../../src/panes/canvas-pane.tsx)) in presenting layout, authored lens and focus targets, keys local to the canvas | The diagram's own walkthrough steps (`story.steps`, ids `st-…`), starting at the authored step; Continue at the last beat leaves the scene | Camera, lens, selected step; restored on Return, never on deep link | Authored camera view rendered as a picture plus caption |
| Illustration | The same pane over an illustration document (DG-174 stories) | Illustration story steps | Camera and step | Rest state picture and explanation |
| Document excerpt | The section cut by DG-142's rule, drawn with the safe Markdown renderer at slide proportions, attribution shown | None (one beat) | Scroll offset | The excerpt itself |
| Image | The image asset at the authored fit | None | None | The image with its description |
| Demo | A sandboxed frame after the person activates it; before that the poster, title, access explanation and Start demo (concept §10) | None | None (S17: no steering, nothing captured) | Poster or recording plus the destination link; required for publication |
| Video | Native playback with captions and transcript, per study 7 | Start and end time as the entry state | Position; paused on leave; Resume offered, never autoplay | Poster, summary and link |

- Leaving any scene pauses its media, closes transient UI and disposes untrusted frames; returning restores supported local state and never autoplays (premium §6).
- A restricted, withdrawn or missing target shows the DG-288 placeholder through the placeholder adapter; no title, thumbnail or child leaks ([embed-placeholder.tsx](../../../../src/managed/figures/embed-placeholder.tsx) is the pattern).
- The story's controls stay outside the asset surface; a canvas or frame that owns focus keeps its keys; a visible outside-frame control exists for every frame because a cross-origin frame may swallow Escape (concept §4).

## Scope

1. **Diagram and illustration adapters** (`src/story-player/adapters/diagram.tsx`, `illustration.tsx`): host `CanvasPane` with `presenting`, `canvasOnly` and `lensLocked` as the authored entry state demands; map the diagram's resolved story (`src/story/resolve-story.ts`, `story-store.ts`) to the adapter's `beats`; the mapping (one beat per step, callouts shown, earlier steps dimmed, or the stepping mode of DG-224's in-slide embed) is what study 5 decides. The technical lens is used, as the walkthrough requires; the visual lens is an authored entry choice when the diagram has no walkthrough.
2. **Document excerpt adapter**: reuse the section-cutting and safe rendering path of the DG-147 dialog; bounded by the DG-142 section rule; "Internal" marks kept; no reference inside the excerpt is resolved (as in the dialog).
3. **Image adapter**: the image asset by its authorized route; `object-fit` per the authored fit; the description as the accessible description.
4. **Demo adapter**: a check through `GET /api/v1/link-info` ([link-info.mjs](../../../../server/managed/link-info.mjs)) for `frameable`; the poster state with Start demo and Open in a new tab; on activation an `<iframe>` with the DG-283 sandbox (`allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox`) and `referrerPolicy="no-referrer"` ([link-preview-dialog.tsx:35](../../../../src/links/link-preview-dialog.tsx), `:180`), the same `frameTimeoutMs` fallback; `frameable: false`, a timeout or a load error show the static fallback with the destination link and keep the scene position. No credential forwarding, no proxy, no form submission, no steering or mirroring (S17). The CSP already allows `frame-src 'self' https:` ([http.mjs:9](../../../../server/managed/http.mjs)); nothing is relaxed.
5. **Video adapter**: blocked on study 7. The study answers: upload kind versus external URL versus both; the CSP consequence (today `media-src` is absent so `default-src 'self'` applies: a cross-origin video source is blocked until the policy names it); caption and transcript storage; provider frames (which would fall under the demo rules). The adapter is written to the study's decision; this item's acceptance for video is conditional on it.
6. **Placeholder use**: every adapter resolves its target through the DG-288 manifest capability for the scene and falls back to the placeholder adapter when the capability is `fallback-only` or `none`.
7. **Adjacent-scene cache behaviour**: native adapters implement `dispose` so the DG-289 runtime can evict them; demo frames are never preloaded (concept §12).

## Exclusions

- Slide scenes: DG-223 (amended). In-slide embeds of diagrams and document parts inside a slide: DG-224 (amended). Presenter and audience windows: DG-291. Explore chrome: DG-292. Beat authoring in the studio: DG-293.
- Steering, mirroring or state capture of external frames (S17). Video upload UI beyond what study 7 specifies. Offline media (S18). Recording (brief). A provider-specific demo integration ("only a trusted, origin-checked adapter may support richer resume", concept §10) is a later capability, not this item.

## Dependencies and blocking decisions

- Items: DG-289 (adapter contract, placeholder adapter), DG-288 (capabilities, placeholders), DG-174 (illustration stories, done), DG-283 (outside links, done), DG-147 and DG-142 (section cut, done).
- Studies: RS-26 study 5 (closed 2026-11-06; was blocking for beats: one beat per walkthrough step, and what `CanvasPane` needs to be hosted full-stage without its chrome), study 7 (closed 2026-11-06 for the demo frame; video still waits on the owner's source choice; was blocking for video entirely and for the demo frame lifecycle details).
  - Study 5 decision ([note](../../../Research/RS-26-story-platform-investigations/notes/2026-11-06-study-5-diagram-scene-beats.md)): DG-290 hosts the shipped `CanvasPane` with the diagram's `story.steps` as its beats, one beat per step (the step's lit set, dimming, camera, node markers and callouts, the beat id taken from the step's authored `id`), driven through `storyActions.go`; the story controller owns Next, Previous and Return; because neither `presenting` (keeps the pane's story bar, its capture-phase keys, title block, legend and navigation) nor `canvasOnly` (also drops callouts and markers) gives that state, `CanvasPane` gains one scene-context prop that hides the story bar, step player, title block, legend and navigation, keeps markers and callouts, turns off the pane's step keys, its `&step` writes and its hash listener, and locks the lens to technical while beats run so a lens change can neither end the walkthrough nor write the URL; the illustration adapter follows the same path.
  - Study 5 consequence: the module note below ("gains no new props unless study 5 proves the presenting layout needs one") is answered: one scene-context prop is needed. The illustration adapter was not probed. The probe and its fixture are `planning/Research/RS-26-story-platform-investigations/outputs/2026-11-06-study-5-scene-probe.mjs` and `tests/fixtures/stories/scene-walkthrough.yaml`.
  - Study 7 decision, demo frame ([note](../../../Research/RS-26-story-platform-investigations/notes/2026-11-06-study-7-media-and-demo-frames.md)): DG-290's demo adapter creates no frame and sends no request until a deliberate Start demo; it first asks `link-info` for `frameable` and shows the static capture at once when the answer is `false`; otherwise it creates the frame with the shared link-preview sandbox and `no-referrer`, and falls back to its static capture when the frame has not fired `load` 10 seconds after Start (the shared `FRAME_TIMEOUT_MS`); it never sends input into the frame (no `postMessage`, no synthetic events, S17); it keeps Next, Previous and Return as on-stage controls outside the frame, because keys pressed after a click into the frame reach only the frame; and on scene exit it removes the frame.
  - Study 7 decision, video (owner chose (c), both with the outside link first, on 2026-11-06): DG-290's video adapter sources video from an outside https link with a poster, under one added directive `media-src 'self' https:` in `server/managed/http.mjs` — with the poster shown before play and as the fallback wherever video cannot play (the static slide render, the handout, a blocked or missing source); on scene exit it pauses, removes the source and calls `load()`, which ends any unfinished download.
  - Study 7 consequence: Chromium fires `load` for a frame refused by `X-Frame-Options: DENY`, so the timer never catches a refusal, and `link-info` gives no `frameable` answer for a local page; acceptance criterion 6's browser test must supply the `frameable: false` answer for its local page (for example by intercepting the `link-info` request), and the criterion should say the fallback comes from that answer. Rewording the criterion is left to whoever builds this item.
- Owner decisions: S1, S17 (no steering), S14 (manifest fixed), P16 (diagram modes, for the beat vocabulary shared with DG-224).
- Blocking, owner: the video source model — (a) upload only, (b) outside https link only with a poster, (c) both, outside link first — is the owner's decision; study 7 prepared it with consequences in plain language ([option sheet](../../../Research/RS-26-story-platform-investigations/notes/2026-11-06-study-7-media-and-demo-frames.md)). The owner approved (c) on 2026-11-06 (see the study 7 decision above). Owner decisions of 2026-11-06 for this item: a linked video may carry a caption track; when the video's site refuses to let the captions be read, the video plays without them and only the author sees a note saying why (readers see nothing); a demo's poster is an optional picture already in Atlas, otherwise a title card; Leave demo goes on like Continue.

## Module boundaries and contracts

- New `src/story-player/adapters/{diagram,illustration,document-excerpt,image,demo,video}.tsx`; each imports the DG-289 `adapter.ts` interface and the existing feature modules; none imports the other adapters.
- `src/panes/canvas-pane.tsx` gains no new props unless study 5 proves the presenting layout needs one; the walkthrough store stays the single owner of step state for the diagram.
- `src/links/` exports the sandbox constant and the `frameable` reading so the demo adapter and the preview dialog share one rule.
- Server: no new route for demo or image; video may need an upload kind and a `media-src` policy line (study 7; `server/managed/asset-validation.mjs` lists image types only today, lines 148–151).
- Contract: each adapter's capability flags and its static fallback shape are documented beside the DG-289 contract; the handout (DG-226 amended) reads the same static fallbacks.

## UI states and recovery

Per adapter, each state for light and dark, desktop (1280 px) and phone (390 px), keyboard:

- **Loading**: a stage-sized neutral surface with the scene title and the accessible description; controls active.
- **Ready (populated)**: the native surface; the control strip outside it; on phone the diagram fits the stage with pinch zoom and the beat strip collapsed to a counter.
- **Empty**: a diagram with no walkthrough shows no beats and Continue leaves the scene; an excerpt whose section is empty shows the attribution and "Nothing to show here".
- **Restricted / withdrawn / missing**: the placeholder with the authored fallback and the navigation controls; identical for the three to a reader without access.
- **Demo before activation**: poster, title, "Opens <host>", Start demo, Open in a new tab; the frame is not in the DOM.
- **Demo failure**: `frameable: false`, timeout or error → the static fallback with "This page cannot be shown here" and the link; the scene position and controls remain (concept §10).
- **Video paused on return**: poster frame at the saved position with Resume; captions toggle visible; reduced motion changes nothing for video.
- **Keyboard**: Tab reaches the control strip before the stage; inside the canvas the walkthrough keys apply; a frame gets focus only after activation and the outside control "Leave demo" is always reachable.
- **Recovery**: an adapter error during `load` shows the fallback and a one-line notice; the controller moves on normally.

## Acceptance criteria

1. On the pilot story the diagram scene shows the fixture diagram's walkthrough steps as beats, Continue advances one beat with the step's callouts, Continue at the last beat leaves the scene, and Return after a detour restores camera and step (browser test).
2. Panning, zooming and pressing arrow keys inside the canvas never change the outer scene (browser test asserting the URL's scene id is unchanged after 20 canvas key presses).
3. The illustration scene runs its DG-174 steps as beats with the same assertions (browser test).
4. The excerpt scene renders exactly the section the DG-147 dialog renders for the same reference, with the "Internal" mark where the source has one and no resolved embed (browser test comparing rendered text).
5. The image scene renders the asset by its authorized route and shows the placeholder when the test revokes access to the image's folder (database + browser test).
6. The demo scene shows its poster card and no frame until Start demo: the poster picture is optional and only ever an image already in Atlas (an outside poster address is ignored and never requested); without one the card is the title and the site it opens. After Start the frame has the DG-283 sandbox and `no-referrer`; a site whose `link-info` answer is `frameable: false` (the test supplies that answer for its local page, which also sends `X-Frame-Options: DENY`) shows the fallback at once and is never contacted, and a page that never loads falls back after `frameTimeoutMs`; "Leave demo", outside the frame, goes on to the next step like Continue; the scene id is unchanged while the demo runs (browser test with a local page).
7. No request from the stage leaves the origin except to the declared demo host and the declared video source (browser test with request logging).
8. Leaving a video scene pauses it; returning shows Resume and does not play; Escape inside the frame is not the only way out; a caption track the video's site refuses to share leaves the video playing without captions, and only the author sees a note saying why (browser test).
9. Every adapter returns a static fallback and an accessible description; the DG-226 handout test renders them (local + DG-226).
10. Light and dark screenshots at 1280 px and 390 px for the loading, ready, placeholder and demo-poster states of every adapter match committed baselines; a clipped or off-viewport element fails the test (screenshot test).
11. Within the budgets RS-26 study 8 reports for an already-loaded native scene becoming visible. A switch straight from one drawn canvas scene (diagram or illustration) to another, which rebuilds the second drawing because the app keeps one live canvas, has its own budget: the worst warm run measured with study 8's method at study 8's load (1-minute load average at most 12), plus 25%, recorded in this item's log (owner decision 2026-11-07). A canvas scene coming back after a non-canvas scene keeps the 45 ms budget.

## Verification and evidence

- Local: unit tests for the beat mapping over `resolve-story.ts` fixtures; unit tests for the sandbox and fallback decisions.
- Database: the image revocation case through the managed DB suite with the existing image-asset tests.
- Browser: Playwright on the hosted app for criteria 1–8 and 10, with a local HTTP page for the demo cases.
- Hosted: walk step `storyScenesWalk` opens the pilot story, steps the diagram scene, activates the demo poster against the walk's local page and reads the fallback (rule one-hosted-ui).
- Production: the demo adapter against a real outside site is a DG-456 observation (framing policies differ by site; the walk uses a local page).
- Milestones map: 1 browser + hosted; 2 database + browser; 3 browser with local page; 4 browser conditional on study 7.

## Compatibility and migration

- The diagram walkthrough keeps its own controls, `&step=n` links and DG-18 present mode untouched; the adapter hosts the pane and reads the store, it does not change them.
- DG-283's link preview keeps its behaviour; the shared sandbox constant is extracted, not changed.
- No stored data; a story's demo URL and video reference live in the envelope (DG-287).
- Study 7 may add a video upload kind: that is a migration in this item with the DB suite covering it, or a decision to use URLs only with no migration.

## Risks and assumptions

- Risk: `CanvasPane` carries chrome (toolbars, lens switch) the stage must hide; study 5 measures what `presenting` and `canvasOnly` already cover before adding props.
- Risk: outside sites refuse framing or require sign-in; the fallback is mandatory and the walk uses a local page, so production behaviour is observed, not proven (DG-456).
- Risk: video sources outside the origin need a CSP change; a `media-src` line is a security review item (the contract's CSP line is owned by the platform rules).
- Assumption: one beat per walkthrough step is the right grain (premium §6: reuse existing steps rather than a second sequence); study 5 confirms.
- Assumption: the DG-283 sandbox is the right least privilege for demos; study 7 may remove `allow-forms` for stories.
