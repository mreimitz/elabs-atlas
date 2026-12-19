# Live scenes and routes from other stories Update Log

## 2026-12-19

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
