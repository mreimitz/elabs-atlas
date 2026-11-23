# Illustration reveal and step playback Update Log

## 2026-11-23

* **Both milestones met** (wp/DG-239 on main 8b1ce02b): milestone 1 by a new walk step, `illustrationStoryWalk` (`scripts/tests/helpers/illustration-story-walk.mjs`, registered after `illustrationKindWalk`, which already covers the canvas walk with motion playing). It saves the free-drawn animated fixture (`animated-pipeline.yaml`, draw, flow and pulse motion, three story steps) as a diagram, walks the story on the canvas under reduced motion, exports Interactive HTML and walks it opened as a file, with motion and under reduced motion. Each step holds the same parts on canvas and in the viewer (sources and stream; processor and status; load and engine); under reduced motion every step's frame is static (`data-motion-off`, no SMIL element left, no running animation); with motion the viewer plays (`data-motion-ready`, the stream flows). `pnpm gate --walk -- --only illustrationStoryWalk`: green, 31 checks, 0 failed, 66 s. Milestone 2 by `scripts/tests/illustration-skill-plan.test.mjs` (7 tests, green): both copies of `selection-and-plan.md` state the rule first, the template and the worked dry run carry the plan fields in order and end by asking to confirm, nothing is written before the plan, every build step follows "After the owner confirms", the named fixture and build script exist, and the two copies agree. Shown to catch a break: a build named before the plan, or a plan field dropped from the dry run, fails it. No product code changed. Not covered: the hosted path of the canonical illustration skill does not itself mention the plan message (it links it only for a repository checkout); changing that is a shared-seam edit to the served skill and was not made.

* **Owner decision (scope)**: 2026-11-23, answered in the story builder session: an illustration "should behave like the story walk in diagrams as well, illustrations already have story walk" functionality. Step playback is the illustration's existing story walk (DG-173 story steps highlight their part targets in the canvas and the viewer); no stored reveal sequence, dialect key or MCP work is wanted. The reveal/step sequence stays in the kit sidecar (DG-237). Milestone 1 is met once a browser check shows the illustration story walk in canvas and viewer with a reduced-motion static frame; milestone 2 is a structural check that the skill workflow sends the plan message before any write (Atlas calls no model). Nothing built yet; wp/DG-239 is empty at 71d20c14.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-05. 0 milestone(s) ticked. (task board waived)

## 2026-10-26

* **Release scope**: owner decision 2026-10-26 (about 15:05): never-started items without a release now hold this release, this item among them; Presentations (DG-223 to DG-230) does not. See [the current plan](/Roadmap/plans/current.md), "Release scope (2026-10-26)".

## 2026-10-25

* **Initialization**: Created roadmap item [item.md](item.md).
