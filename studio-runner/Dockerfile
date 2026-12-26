FROM node:24.23.0-trixie-slim@sha256:83079001d4ca6bf276035aa1c7b819b9542fc87a858a4fdc52ccc014bbf92143 AS tools
WORKDIR /tools
COPY compiler-package.json ./package.json
COPY compiler-lock.json ./package-lock.json
RUN npm ci --ignore-scripts --no-audit --no-fund

FROM python:3.12.16-slim-trixie@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016
RUN apt-get update \
    && apt-get upgrade -y --no-install-recommends \
    && rm -rf /var/lib/apt/lists/*
COPY --from=tools /usr/local/bin/node /usr/local/bin/node
COPY --from=tools /usr/local/share/doc/node /usr/local/share/doc/node
COPY --from=tools /tools/node_modules/typescript /opt/typescript
RUN mkdir -m 0755 /work /opt/studio
COPY --chmod=0444 entry.mjs /opt/studio/entry.mjs
USER 65532:65532
WORKDIR /work
ENTRYPOINT ["/usr/local/bin/node","/opt/studio/entry.mjs"]
