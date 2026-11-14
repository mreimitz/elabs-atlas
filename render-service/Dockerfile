# syntax=docker/dockerfile:1
# DG-226 render service (owner decision 2026-11-06): a private always-on container
# with one warm headless Chromium, no public ingress, reached only by the Atlas web
# server. Built from the repository root with `pnpm image:render`; its build context
# is limited by render-service/Dockerfile.dockerignore. Never pushed or deployed by
# the build scripts.
#
# Same pinned Node 22 base as the web image (Dockerfile).
FROM node:22-bookworm-slim@sha256:43ac6c60b8f89723f746e8a92ce91abd5017e627ce1ddfe4238355d3a30b772c AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
COPY patches/ ./patches/
RUN pnpm install --frozen-lockfile --ignore-scripts
# Stage exactly what the runtime needs from the locked install: playwright-core
# (no dependencies of its own; the version @playwright/test resolves) and the
# self-hosted Inter files of the token package (the same files the web app serves).
# Chromium reads system fonts through its own FreeType, which does not open WOFF2:
# the files are decompressed to TrueType here (build stage only).
RUN apt-get update \
  && apt-get install --yes --no-install-recommends woff2 \
  && rm -rf /var/lib/apt/lists/*
RUN mkdir -p /stage/node_modules /stage/fonts \
  && core="$(node -e "const {createRequire}=require('node:module');const a=createRequire(require.resolve('@playwright/test'));const b=createRequire(a.resolve('playwright'));console.log(require('node:path').dirname(b.resolve('playwright-core/package.json')))")" \
  && cp -RL "${core}" /stage/node_modules/playwright-core \
  && cp -RL node_modules/@elabs-ai/components-tokens/dist/fonts/inter /stage/fonts/inter \
  && for font in /stage/fonts/inter/*.woff2; do woff2_decompress "${font}"; done \
  && rm /stage/fonts/inter/*.woff2 \
  && ls /stage/fonts/inter/Inter-Variable-latin.ttf /stage/fonts/inter/OFL.txt

FROM node:22-bookworm-slim@sha256:43ac6c60b8f89723f746e8a92ce91abd5017e627ce1ddfe4238355d3a30b772c AS runtime
WORKDIR /app
ENV NODE_ENV=production ATLAS_HOST=0.0.0.0 PORT=8090 PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
# Root-owned (COPY default) so the unprivileged runtime user cannot modify it.
COPY --from=build /stage/node_modules/ ./node_modules/
# Chromium's headless shell of the locked Playwright version and its system
# libraries; the download happens at build time only.
RUN node node_modules/playwright-core/cli.js install --with-deps --only-shell chromium \
  && rm -rf /var/lib/apt/lists/*
# Inter as a system font too, so a page that names it renders it even before its
# own @font-face files load. The build fails if fontconfig does not see it.
COPY --from=build /stage/fonts/inter/ /usr/local/share/fonts/inter/
RUN fc-cache -f && fc-list : family | grep -qx 'Inter'
COPY render-service/service.mjs render-service/start.mjs ./render-service/
USER node
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "--input-type=module", "-e", "const r=await fetch('http://127.0.0.1:'+process.env.PORT+'/healthz',{signal:AbortSignal.timeout(4000)});process.exit(r.status===200?0:1)"]
CMD ["node", "render-service/start.mjs"]
