"""Fetch the layout models of Docling's default PDF pipeline at fixed commits (DG-578).

Docling asks for its layout models at revision "main", so two builds of the convert image
could carry different weights. This build step, run once in the image's build stage, fetches
the same repositories into the same folders as `docling-tools models download layout`, but
each at a pinned commit. It refuses to build when Docling's default layout pipeline asks for
a repository that is not pinned here: a Docling upgrade that changes its layout model must
pin the new one, never fall back to "main".

Usage: python -I fetch_layout_models.py <models folder>
"""

from __future__ import annotations

import sys
from pathlib import Path

# Repository -> commit. Both commits were the head of "main" on 2026-12-18 and carry the
# files of the image read in docs/findings/2026-12-18-convert-image-licences.md.
PINNED = {
    "docling-project/docling-layout-heron": "8f39ad3c0b4c58e9c2d2c84a38465abf757272d8",
    "docling-project/docling-layout-heron-onnx": "40bde044036bb181c130ddf6c51792187268748f",
}


def wanted_repositories() -> set[str]:
    """The layout repositories Docling's own downloader would fetch, every engine variant included."""
    from docling.utils.model_downloader import LayoutObjectDetectionOptions

    spec = LayoutObjectDetectionOptions().model_spec
    repositories = {spec.repo_id}
    for override in spec.engine_overrides.values():
        repositories.add(override.merge_with(spec.repo_id, spec.revision).repo_id)
    return repositories


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print(__doc__.strip().splitlines()[-1], file=sys.stderr)
        return 2
    wanted = wanted_repositories()
    if wanted != set(PINNED):
        print(
            f"Docling's default layout models are {sorted(wanted)}, the pinned ones {sorted(PINNED)}: "
            "pin the new repositories in services/convert/fetch_layout_models.py.",
            file=sys.stderr,
        )
        return 1
    from docling.models.utils.hf_model_download import download_hf_model

    root = Path(argv[1])
    for repo_id, revision in PINNED.items():
        download_hf_model(repo_id=repo_id, revision=revision, local_dir=root / repo_id.replace("/", "--"))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
