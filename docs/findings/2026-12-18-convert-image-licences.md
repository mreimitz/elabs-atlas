# Licences in the convert service image (2026-12-18)

**Verdict: nothing in the convert service image forbids publishing it in a public registry.** No
package, bundled library or model is under AGPL, SSPL, a non-commercial or a field-of-use
licence. Publishing it is redistribution of GPL and LGPL binaries (the Debian base and FFmpeg
inside OpenCV), which needs the licence texts kept and a pointer to the matching source, and it
needs the models' licences named. The image now carries both in a notice, and its layout models,
which Docling fetched at "main", are pinned to commits. This is the licence check of DG-578
(convert service image in every release), milestone 1; the owner's approval to publish is
separate. **This is a read of declared licences and shipped notices, not a legal review.**

## What was read

- An image built from `services/convert/Dockerfile` at d59d0b6ce on this Mac: local image id
  `d23569a2030a`, 2.48 GB, **linux/arm64 only**, base
  `python:3.12-slim-bookworm@sha256:b1233897230b2046795042a642dc2a1849774c60469bb57d1a90622b501443a0`.
  It was not pushed, so it has no registry digest.
- Inside it: every `*.dist-info` folder (`METADATA` and licence files), every shared library in
  the wheels' `*.libs` folders, the licence and notice files those wheels ship, the model folders
  under `/opt/models` with their model cards, and the 105 Debian packages in
  `/var/lib/dpkg/status` with their `/usr/share/doc/*/copyright` files.
- The image's smoke test (`node scripts/smoke-convert-image.mjs`) passed on that build.

## Python packages (103, all pinned by hash in `services/convert/requirements.lock`)

- Declared licences: MIT, BSD-2-Clause, BSD-3-Clause, Apache-2.0, ISC, PSF, MIT-CMU (pillow),
  CNRI-Python (regex), Zlib, BSL-1.0, CC0 and 0BSD: all permissive.
- MPL-2.0, a file-level copyleft: certifi and tqdm. Redistributing them unmodified with the
  licence text is allowed; their source is the PyPI release.
- No package declares GPL, AGPL, SSPL, non-commercial or field-of-use terms.

## Native libraries inside the wheels

- **opencv-python-headless 5.1.0.95** bundles FFmpeg (libavcodec, libavformat, libavutil,
  libswresample, libswscale) under LGPL-2.1, plus libvpx, libaom, dav1d, libavif, libpng,
  OpenBLAS and libgfortran. `cv2/LICENSE-3RD-PARTY.txt` carries the texts and says "FFmpeg is
  redistributed within all opencv-python packages". LGPL as separate shared libraries may be
  redistributed with the notice and a source pointer; the libraries are separate files, so they
  can be replaced.
- numpy and scipy: OpenBLAS (BSD) and libgfortran (GPL-3 with the GCC Runtime Library Exception,
  which allows this use).
- torch 2.15.0+cpu: BSD-3-Clause plus 36 third-party notices, all permissive. torchvision's
  bundled libjpeg, libpng, libwebp and zlib are permissive; its copy of the glibc loader is LGPL.
- pypdfium2 5.15.2: PDFium (BSD-3-Clause and Apache-2.0) and its build dependencies (freetype,
  harfbuzz, ICU, lcms, libjpeg-turbo, OpenJPEG, libpng, libtiff, zlib, abseil and others), all
  permissive. Its two GPL matches are ICU's autoconf exception text and a libgcc file for the
  musl build, which this image does not use.

## Models (`/opt/models`, fetched at build time; the service runs offline)

| Folder | Source | Licence | Version |
| --- | --- | --- | --- |
| `docling-project--docling-layout-heron` | huggingface.co/docling-project/docling-layout-heron | Apache-2.0 | was "main"; now pinned to `8f39ad3c0b4c58e9c2d2c84a38465abf757272d8` |
| `docling-project--docling-layout-heron-onnx` | huggingface.co/docling-project/docling-layout-heron-onnx | Apache-2.0 | was "main"; now pinned to `40bde044036bb181c130ddf6c51792187268748f` |
| `docling-project--docling-models` (TableFormer) | huggingface.co/docling-project/docling-models | CDLA-Permissive-2.0 | v2.3.0, pinned by Docling |
| `RapidOcr` | PaddleOCR models converted by RapidOCR | Apache-2.0 | listed with checksums in RapidOCR 3.10.0's `MODEL_LICENSES.md` |

- Both pinned commits were the head of "main" on 2026-12-18. Every file of both layout folders in
  the image matches those commits: the `model.safetensors` and `model.onnx` SHA-256 values equal
  the repositories' LFS ids, and `config.json` and `preprocessor_config.json` equal their git
  blob ids. So the pin changes no weight in today's image.
- The three ONNX files in `RapidOcr` match the SHA-256 values in `MODEL_LICENSES.md`. The folder
  also holds a `.pth` copy of each model, which that notice's list (its section 6) does not name;
  they come from the same PaddleOCR models, but their own licence record was not read.

## Base image (Debian 12 "bookworm", 105 packages)

Mostly GPL-2, GPL-3 and LGPL userland (bash, coreutils, grep, tar, util-linux, glibc and others)
plus permissive libraries; Python itself is PSF. Their texts are in
`/usr/share/doc/*/copyright`. A public image redistributes these binaries, so it needs a source
pointer: snapshot.debian.org serves the source of every Debian package version, looked up by the
versions in `/var/lib/dpkg/status`.

## What changed in the image recipe

- `services/convert/NOTICE`, copied to `/app/NOTICE` in the image: where every licence text is,
  the model licences, and the source pointers (snapshot.debian.org for the base, the
  opencv-python release and ffmpeg.org for FFmpeg).
- `services/convert/fetch_layout_models.py` fetches the two layout repositories at the pinned
  commits into the folders Docling reads. It refuses to build when Docling's default layout
  pipeline asks for any other repository, so a Docling upgrade must pin its new model instead of
  falling back to "main". The table and OCR models still come from `docling-tools models
  download`, which pins them.

## Not covered

- **amd64 was not read.** An amd64 build installs different torch and OpenCV wheels, whose
  bundled libraries may differ. Read them before the first amd64 image is published.
- The `.pth` OCR files' own licence record (see above).
- Not a legal review.
