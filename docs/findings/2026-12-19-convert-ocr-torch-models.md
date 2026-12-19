# The OCR torch models in the convert service image (2026-12-19)

**Verdict: nothing found forbids publishing the three `.pth` OCR model files in the convert
image. Every source read says Apache-2.0, but RapidOCR's own model licence notice does not name
these files.** The owner decided on 2026-12-19 to ship them as they are and credit each one in
the image's notice. This closes the last open check of DG-578 (convert service image in every
release), which the first read
([2026-12-18-convert-image-licences.md](2026-12-18-convert-image-licences.md)) left open. **This
is a read of declared licences and shipped records, not a legal review.**

## Why these files matter

The service runs RapidOCR with `RapidOcrOptions(backend="torch")` (`services/convert/service.py`),
and the image has no onnxruntime. So the OCR models the service loads are the `.pth` files in
`/opt/models/RapidOcr`, not the `.onnx` files next to them, which the first read matched against
RapidOCR's notice.

## What was read

The image `atlas-convert-licence-check:dg578-pinned`, built for the first read, was run with the
network off.

| File in `/opt/models/RapidOcr` | SHA-256 | Entry in RapidOCR 3.10.0's `default_models.yaml` |
| --- | --- | --- |
| `PP-OCRv6_det_small.pth` | `fbdc74c97ea7b770ab22cbdc1bba01a52bdf1975efcf3442057356d622b05d54` | `multi_PP-OCRv6_det_small`, `torch/PP-OCRv6/det/` |
| `PP-OCRv6_rec_small.pth` | `0107b2ad694ccc9b1db7cf9ed3ffbc93d1795d9e08d9cf823127243a87bce516` | `multi_PP-OCRv6_rec_small`, `torch/PP-OCRv6/rec/` |
| `ch_ppocr_mobile_v2.0_cls_mobile.pth` | `bfe13860824b3365c0c7f7ccfcddc8ff11645c60051739ff18bc9913f60c98e1` | `ch_ppocr_mobile_v2.0_cls_mobile`, `torch/PP-OCRv4/cls/` |

- **Hashes:** each file's SHA-256 equals the value RapidOCR 3.10.0's registry
  (`rapidocr/default_models.yaml`) records for it. Its source URLs all sit under
  `https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/torch/`. RapidOCR's notice
  calls that registry "the authoritative release record for the source URL and SHA-256 value of
  each supported model artifact".
- **Repository licence:** ModelScope's public API for `RapidAI/RapidOCR`, the repository that
  serves both the `.onnx` and the `.pth` files, returned `License: "Apache License 2.0"` on
  2026-12-19. This is the repository's declared licence, not a per-revision record.
- **RapidOCR's notice** (`MODEL_LICENSES.md` in the 3.10.0 wheel's `dist-info/licenses/`):
  - Section 6, the list of covered files, names only the three `.onnx` files, "distributed with
    RapidOCR's default ONNX Runtime configuration".
  - Section 2: "Other model artifacts available through RapidOCR may have different upstream
    versions or terms and must be reviewed against their own source records before being
    redistributed." This is the gap: the `.pth` files have no entry of their own.
  - Section 5 calls RapidOCR's conversions "mechanical transformations of the model
    representation" that keep the upstream Apache-2.0 terms. Section 3 says PaddleOCR is
    Apache-2.0 and that PaddlePaddle's model cards give the PP-OCRv6 weights as Apache-2.0.
  - Section 4: the permissions "are not restricted to non-commercial use", and "No additional
    model-specific restriction has been identified".
  - Section 7 asks redistributors to give the Apache-2.0 text, keep attribution notices and use
    this sentence: "Converted from an official PaddleOCR model to the indicated inference format
    and packaged for use with RapidOCR. The upstream model weights are copyright Baidu and/or the
    applicable PaddleOCR rights holders and are licensed under the Apache License, Version 2.0."
  - Section 8: the names Baidu, PaddlePaddle, PaddleOCR and RapidOCR may be used only to describe
    where the models came from, without implying endorsement.

## What changed

`services/convert/NOTICE`, copied into the image as `/app/NOTICE`, now names each `.pth` file with
its SHA-256, its source URL and the section 7 attribution sentence.
`scripts/tests/convert-service-image.test.mjs` checks that the notice carries the three hashes,
the repository and the attribution.

## Not read

- PaddlePaddle's Hugging Face model cards. Their Apache-2.0 statement is quoted from RapidOCR's
  notice, not opened.
- The tool and settings RapidOCR used to convert the PaddleOCR models to torch.
- Not a legal review.
