# Convert service image in every release Update Log

## 2026-12-18

* **Owner decision (2026-12-18, asked by the lead session and relayed)**: "Yes, publish it": each release also publishes the convert image. Condition: the amd64 wheels get their own licence read before the first release that publishes an amd64 convert image. Milestone 1 is reworded to say the recorded check covers the arm64 image and ticked; the amd64 read stays under "Open checks". Next: milestone 2 (the release builds, smoke-tests and pushes the convert image and lists its digest; `/release` publishes, never deploys).
* **Licence check (milestone 1, first half)**: the convert image was built and every package, bundled library, model and Debian package in it read: nothing forbids publishing it; GPL/LGPL parts (Debian base, FFmpeg inside OpenCV) need their texts and a source pointer. Recorded in [the findings](../../../docs/findings/2026-12-18-convert-image-licences.md) (arm64 only, not a legal review). The image now ships `/app/NOTICE` (licence locations, model licences, source pointers) and fetches its two layout models at pinned commits instead of "main"; the files are identical to the image read. Milestone 1 stays open: the owner's approval to publish comes through the lead after this record lands. Open checks: amd64 wheels and the OCR `.pth` files (item, "Open checks").

## 2026-12-07

* **Origin**: the release manifest of 0.1.0-rc.4 lists five images and no convert image, while the deployment guide names one. The guide now says so and how to build it. Publishing one more public image is the owner's decision (first milestone). Not part of 0.1.0-rc.5.
* **Initialization**: Created roadmap item [item.md](item.md).
