# Live scenes and routes from other stories Update Log

## 2026-12-19

* **S2 built: Add stop's "Other story"** (branch wp/DG-613-s2 on 16b5bd98ec, milestone 2 ticked; item active).
  * Add stop has a seventh kind, "Other story": find a story by its title, its owner or a scene or route title; its routes (the main one first, with its stop count) and its scenes are listed under it; the chosen one is previewed with "From <story>, live" and inserted with Insert stop (a scene) or Insert route as one live instance (`link: ws/<story>#<id>`, exit `done`, no inputs). Each story row shows its owner and opens the story in a new tab.
  * The label is "Other story", not "From another story": the controls rule allows two words on a button, and the longer one wrapped to two lines in the kind grid (walk screenshot). The milestone keeps its wording with the shown label noted.
  * Labels use the stop noun (the studio's N1 rule, `story-studio-stop-noun`): "Search stories, stops and routes", "No story, stop or route matches.", "Insert stop", "Stop from another story"; a scene of another story is a stop where it is inserted. The first READY said "scene" and was sent back by the lead.
  * Listed: published stories only, as the shared-section picker lists them (lead decision, technical). The picker reuses that picker's reads (the library list, published reads, hosted search); no new server read, table or transaction, so the older-schema DB suites do not apply.
  * The instance's map card says "N stops · from <story>"; the Stop panel heads it "Stop from another story" (a scene) or "Route from another story", names the story, and keeps Open source. Make a copy is not offered for a scene or a route (it copies an owned section).
  * Walk fix found and fixed in the slice: the first walk run showed the card's count without its source, because the map card draws its own count, not the card face's caption. The fix draws the source after the count; its unit test fails without it.
  * Checks: unit `story-section-library` 22/22, `story-studio-chooser` 21/21, `story-studio-ui` 25/25 (new card test fails with the map change reverted), `story-studio-sections` 6/6, `story-studio-linked-cards` 8/8, `story-studio-cards` 6/6; tsc, ESLint, Prettier, words, UI audit clean; walk step `reusableSectionsWalk` green, 35/35 checks, with six new DG-613 checks and two screenshots.
* **S1 built: grammar, compiler and resolver** (branch wp/DG-613-s1 on fa5a72de63, milestone 1 ticked; item active).
  * Grammar (lead decision, technical). A linked section's `link: ws/<story>#<id>` may now name a scene or a route of the source as well as an owned section. Scene, section and route ids already share one namespace, so the id alone says which it is.
    * Option compared: a prefixed form (`#scene:<id>`, `#route:<id>`). Rejected: every reader of a link that splits at `#` (references, consumers index, embeds loader, studio, MCP) would need a parser change, and the prefix adds nothing the namespace does not already say.
    * A stop takes a scene or route through an instance, as it takes a shared section; nothing new reaches the route or member grammar.
  * Instance semantics (lead decisions, recorded for S2-S4):
    * A scene instance plays that one scene. A route instance plays the route's effective stops, each owned section expanded into its members, with its details kept as details; linked instances among the stops nest as usual (depth budget, cycles).
    * Either declares no inputs (L-503 when set) and the single exit `done` (L-316 when another is mapped).
    * The source's connections between covered scenes and instances come along; one to a scene outside them (a detour off the route) or through a source exit does not.
    * Title without a local one: the scene's shown name or the route's title.
  * Follow and access are unchanged from shared sections: unpinned follows the current publication the reader may read, checked on every session; `restricted`, `withdrawn`, `missing`, `cycle` placeholders are the three-key ones. The restricted-cycle loader also lists each route's linked members.
  * Not yet: approval compatibility (`interfaceChanges`) and "used by" cover only owned sections, so removing a used scene or route is not refused and is listed as a section; milestone 3 (S3) adds the notice and recovery.
  * Checks: `story-sections-compile` and `story-resolution` unit tests (new tests fail with the server change reverted, pass with it), new fixture `reuse-scene-route`, DB suite `managed-story-manifest` passed (11.4 s). S1 adds no table, no approve or publish read and no transaction, so the older-schema suites and the revocation-window suite do not apply.
* **Initialization**: Created roadmap item [item.md](item.md).
