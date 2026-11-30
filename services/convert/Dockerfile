# syntax=docker/dockerfile:1
# DG-388 convert service: a private container that turns one PDF or Office file into
# Markdown, pictures and an import report with Docling (docs/convert-protocol.md), no
# public ingress, reached only by the Atlas web server. Built from the repository root
# with `pnpm image:convert`; its build context is limited by
# services/convert/Dockerfile.dockerignore. Never pushed or deployed by the build scripts.
#
# Pinned Python 3.12 base (multi-arch index digest).
FROM python:3.12-slim-bookworm@sha256:b1233897230b2046795042a642dc2a1849774c60469bb57d1a90622b501443a0 AS build
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
COPY services/convert/requirements.lock /tmp/requirements.lock
# Every package by hash, wheels only, CPU-only torch from the PyTorch index.
RUN python -m venv /opt/venv \
  && /opt/venv/bin/pip install --require-hashes --no-deps --only-binary :all: \
    --index-url https://pypi.org/simple --extra-index-url https://download.pytorch.org/whl/cpu \
    -r /tmp/requirements.lock
# The models of the default PDF pipeline (layout, table structure, RapidOCR), fetched at
# build time only: the service runs offline and never downloads.
RUN /opt/venv/bin/docling-tools models download --output-dir /opt/models layout tableformer rapidocr \
  && find /opt/models -type f | grep -q .

FROM python:3.12-slim-bookworm@sha256:b1233897230b2046795042a642dc2a1849774c60469bb57d1a90622b501443a0 AS runtime
# Root-owned (COPY default) so the unprivileged runtime user cannot modify them.
COPY --from=build /opt/venv/ /opt/venv/
COPY --from=build /opt/models/ /opt/models/
COPY services/convert/service.py /app/services/convert/service.py
RUN useradd --system --uid 10001 --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin convert
ENV PATH=/opt/venv/bin:$PATH \
  ATLAS_HOST=0.0.0.0 PORT=8091 ATLAS_CONVERT_ARTIFACTS=/opt/models \
  HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 \
  HOME=/tmp XDG_CACHE_HOME=/tmp/cache PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
USER convert
EXPOSE 8091
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD ["python", "-I", "-c", "import os,sys,urllib.request\ntry:\n  sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:'+os.environ['PORT']+'/healthz',timeout=4).status==200 else 1)\nexcept Exception:\n  sys.exit(1)"]
CMD ["python", "-I", "/app/services/convert/service.py"]
