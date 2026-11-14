# Story waiting screen

The waiting-screen control replaces the audience view while a presenter prepares the next scene. Click **Show waiting screen** or press **B** to enable it. The control turns red and the presenter preview shows a status overlay. Slides and notes remain available to the presenter; navigation stays private until **Resume presentation** or **B** is pressed again. Media pauses and does not automatically restart on resume.

## Shared default

In **Design → Story designs**, open the default Story design and choose **Atlas waiting screen**. Its published view is read-only. Create a draft through the existing design workflow, customize the waiting slide, then review and publish the design. The screen applies to every story without an override, including stories that select a different Story design.

The shared screen is stored on the tenant's default Story design. Changing which Story design is the tenant default also selects that design's shared waiting screen. If it has none, Atlas uses the built-in waiting message.

## Story override

In a story's **Properties**, use **Waiting screen → Customize for this story**. The full slide editor uses the story's selected design and saves through the story's normal source, undo and autosave flow. **Use Atlas default** removes the override. Read-only access permits previewing but does not permit changes.

Waiting screens use one static slide with the normal layouts, text, logos and design artwork. They are not route stops, add no slide number, and cannot contain presenter notes, media or linked content. Slide-layout and text problems remain visible for correction. A waiting screen with an empty required area cannot be published.

## Stored contract and resolution

The optional `waitingScreen` field has the same shape on a Story design and in story front matter:

```yaml
waitingScreen:
  source: |
    --- {#s-waiting layout=cover}
    # We’ll be right back
```

The body is limited to 64 KiB and must compile as exactly one visible static slide against the relevant design. Existing stories and designs need no migration. The story override takes precedence; absence inherits the shared default. An unusable override falls back to the built-in waiting message rather than exposing the current scene.

The session manifest identifies the waiting screen's origin and exact design publication. The presenter sends only that identity and session state to the audience window. The audience authorizes and loads the referenced content itself; source text and notes never travel over the presentation channel. An active session keeps the selected publication. Loading failures and revoked access leave the audience covered by the built-in waiting message.

This is hosted Present behavior. It does not add offline presenting or cross-device audience synchronization.
