# syntax=docker/dockerfile:1
# PROPOSAL (RS-35, contract draft C): the edition template's Dockerfile.
# The `atlas` command does not exist yet. Spike S1 built this shape with
# `pnpm build:managed` and `node scripts/build-managed.mjs --stage-runtime /runtime`
# in place of the two `atlas` lines.
ARG ATLAS_BUILDER
ARG ATLAS_RUNTIME

FROM ${ATLAS_BUILDER} AS build
ARG EDITION=acme
COPY pack/${EDITION}/ ./pack/${EDITION}/
ENV ATLAS_PACK=${EDITION}
RUN atlas pack check --edition
RUN atlas build --out /runtime

FROM ${ATLAS_RUNTIME} AS runtime
ARG EDITION=acme
ARG EDITION_VERSION
ARG ATLAS_RANGE
WORKDIR /app
ENV NODE_ENV=production ATLAS_HOST=0.0.0.0 PORT=8080 ATLAS_DIST_DIR=/app/dist
COPY --from=build /runtime/ ./
LABEL org.atlas.edition="${EDITION}" \
      org.atlas.edition.version="${EDITION_VERSION}" \
      org.atlas.edition.atlas-range="${ATLAS_RANGE}"
USER node
EXPOSE 8080
CMD ["node", "server/managed/start.mjs"]
