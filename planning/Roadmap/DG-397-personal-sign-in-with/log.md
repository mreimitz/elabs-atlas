# Personal sign-in with Better Auth Update Log

## 2026-11-29

* **Owner answer to the Google scope question**: Google sign-in is built in this item and is optional; a deployment without a Google client starts with email and password only. Milestone, acceptance 7 and an owner decision section added to the item.
* **Scope question from the setup prototype**: the owner decided on 2026-11-29 (in the setup-screens session) that personal sign-in always includes Google, with email and password optional. This item's goal names a password and an optional passkey only. Before it is dispatched, its Steps and checks need sign-in with Google added (OAuth client ID and secret as `ATLAS_AUTH_GOOGLE_CLIENT_ID` and `ATLAS_AUTH_GOOGLE_CLIENT_SECRET`, the callback route, and whether a deployment without Google is refused), confirmed with the owner. The prototype's shapes: DG-401 log, 2026-11-29.

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
