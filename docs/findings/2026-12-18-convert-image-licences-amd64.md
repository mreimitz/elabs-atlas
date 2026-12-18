# Licences in the convert service image on linux/amd64 (2026-12-18)

**Verdict: nothing in the amd64 convert image forbids publishing it in a public registry, but it
carries one more licence than the arm64 image: Intel's oneMKL inside torch, whose terms must
travel with it.** The torch wheel does not ship those terms, so the image's notice now
reproduces them. The read also found three items the arm64 read
([2026-12-18-convert-image-licences.md](2026-12-18-convert-image-licences.md)) did not name; two
of them are on both platforms. This closes the open check of DG-578 (convert service image in
every release) that the owner made a condition of publishing: the amd64 wheels are read before
the first release that publishes an amd64 image. **This is a read of declared licences and
shipped notices, not a legal review.**

## What was read

- The 103 wheels of `services/convert/requirements.lock` for linux/amd64 (CPython 3.12,
  manylinux), downloaded with `pip download --require-hashes --no-deps --only-binary :all:` from
  the same two indexes the Dockerfile uses. Every wheel matched its hash in the lock, so these
  are exactly the files an amd64 build installs.
- Nothing was installed or run. Each wheel was read as a zip: every shared library in its
  `*.libs` folders and in `torch/lib/`, every licence, notice and `METADATA` file (vendored
  packages included), and the printable strings of `torch/lib/libtorch_cpu.so`.
- For comparison, the same folders inside the arm64 image built for the first read with the
  pinned layout models (local image `7703be173f1e`).
- Intel's licence for oneMKL, read from the `mkl-include` 2026.3.0 wheel on PyPI (headers and
  licence only).

## Packages

The 103 packages and versions are the same on both platforms; only torch and torchvision are
platform builds (`+cpu`), and their declared licences are the same (torch:
`Apache-2.0 AND Apache-2.0 WITH LLVM-exception AND BSD-2-Clause AND BSD-3-Clause AND BSL-1.0 AND
ISC AND MIT AND Zlib`, with the same 35 third-party notice folders on both platforms).

## What differs on amd64

| Wheel | Bundled on amd64 | Not on amd64 | Licence of the difference |
| --- | --- | --- | --- |
| torch 2.15.0+cpu | Intel oneMKL linked into `libtorch_cpu.so` (its strings name "Intel(R) oneAPI Math Kernel Library") | `libarm_compute*`, `libopenblas.so.0` | oneMKL: Intel Simplified Software License |
| opencv-python-headless 5.1.0.95 | `libquadmath` | | LGPL-2.1 or later (GCC) |
| scipy 1.18.1 | `libquadmath` | | LGPL-2.1 or later (GCC) |
| torchvision 0.29.1+cpu | | the glibc loader `ld-linux-aarch64` (LGPL) | |

Every other bundled library (FFmpeg, libvpx, libaom, dav1d, libavif and OpenBLAS in OpenCV;
OpenBLAS in numpy and scipy; the 18 image and font libraries in pillow; GEOS in shapely;
libspatialindex in rtree; libjpeg, libpng, libwebp and zlib in torchvision) is the same file
name and version on both platforms.

- **oneMKL.** The Intel Simplified Software License (October 2022) allows redistribution of the
  unmodified binary if "these terms of use" and the copyright notice are reproduced in the
  documentation that comes with it, and it forbids reverse engineering and modification. The
  torch wheel names no MKL licence: its `METADATA` and its 35 third-party folders leave it out
  (oneDNN, which it does name, is Apache-2.0). So the image itself must carry the terms. The
  oneMKL version could not be read from the library, so the terms in the notice are the ones
  Intel ships with oneMKL 2026.3.0; they are also the version OpenCV's own third-party file
  gives for Intel IPP.
- **libquadmath** is a separate shared library under the LGPL; redistributing it needs the
  notice and a source pointer, which is the GCC release.

## Found on both platforms, missed by the arm64 read

- torch bundles GCC's `libgomp` and `libgfortran` in `torch/lib/` (arm64 too): GPL-3 with the
  GCC Runtime Library Exception, the same terms as the `libgfortran` already named for numpy and
  scipy.
- setuptools 84.2.1 (MIT) vendors `autocommand` 2.2.2, whose `METADATA` and `LICENSE` are
  LGPL-3.0. It is an unmodified pure-Python copy; redistributing it needs the licence text,
  which is in the image, and a source pointer, which is the setuptools release on PyPI.

## What changed

- `services/convert/NOTICE` names oneMKL, libquadmath, libgomp and the vendored autocommand
  with where their licence texts and sources are, and reproduces the Intel Simplified Software
  License in a new section 4.
- `scripts/tests/convert-service-image.test.mjs` requires those entries.

## Not covered

- No amd64 image was built or run: the wheels were read, not installed. The model files do not
  depend on the platform.
- The oneMKL version inside torch.
- The `.pth` OCR files' own licence record (still open from the first read).
- Not a legal review.
