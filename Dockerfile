FROM node:24.23.0-trixie-slim@sha256:83079001d4ca6bf276035aa1c7b819b9542fc87a858a4fdc52ccc014bbf92143 AS build
WORKDIR /source
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build:full && node scripts/package-evaluation.mjs /bundle \
    && npm prune --omit=dev --no-audit --no-fund

FROM python:3.12.16-slim-trixie@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016 AS scanner
COPY deploy/semgrep/requirements.lock /tmp/semgrep.requirements.lock
RUN python3 -m venv /opt/semgrep \
    && /opt/semgrep/bin/pip install --no-cache-dir --disable-pip-version-check --require-hashes --only-binary=:all: -r /tmp/semgrep.requirements.lock \
    && /opt/semgrep/bin/pip uninstall --yes setuptools \
    && /opt/semgrep/bin/pip freeze > /tmp/semgrep-runtime-packages.txt \
    && /opt/semgrep/bin/python -m pip uninstall --yes pip

FROM python:3.12.16-slim-trixie@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016 AS runtime
RUN apt-get update \
    && apt-get upgrade -y --no-install-recommends \
    && useradd --uid 1000 --user-group --create-home --shell /usr/sbin/nologin node \
    && mkdir -p /data /usr/local/share/codesentinel \
    && chown node:node /data && chmod 0700 /data \
    && python3 -m pip uninstall --yes pip \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build /usr/local/share/doc/node /usr/local/share/doc/node
COPY --from=scanner /opt/semgrep /opt/semgrep
COPY --from=scanner /tmp/semgrep-runtime-packages.txt /usr/local/share/codesentinel/semgrep-runtime-packages.txt
WORKDIR /app
COPY --from=build --chown=node:node /bundle/ /app/
COPY --from=build --chown=node:node /source/node_modules/ /app/node_modules/
# Resolve the staged runtime imports before accepting an evaluation image.
RUN node --input-type=module -e "await import('./server/main.ts')"
ENV NODE_ENV=production \
    CS_HOST=0.0.0.0 \
    CS_PORT=5188 \
    CS_DATABASE=/data/academic.sqlite \
    CS_SEMGREP=/opt/semgrep/bin/semgrep
USER node
EXPOSE 5188
VOLUME ["/data"]
HEALTHCHECK --interval=20s --timeout=4s --start-period=15s \
    CMD ["node","-e","fetch('http://127.0.0.1:5188/api/ready').then(r=>{if(!r.ok)process.exitCode=1}).catch(()=>{process.exitCode=1})"]
CMD ["node","server/main.ts"]
