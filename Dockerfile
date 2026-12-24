# Both images are Debian trixie, so programs from one run in the other.
FROM postgres:18-trixie AS postgres
COPY docker/collect-postgres-tools.sh /
RUN /collect-postgres-tools.sh /usr/lib/postgresql/18/bin /opt/postgres

FROM node:24-trixie-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
# Install scripts are not needed for the build; `nuxt prepare` runs once the source is here.
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY . .
RUN npx nuxt prepare && npm run build

FROM node:24-trixie-slim
LABEL org.opencontainers.image.source=https://github.com/m3di/hojreh \
      org.opencontainers.image.description="An open source online shop you can run with your own AI agent" \
      org.opencontainers.image.licenses=MIT
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 HOJREH_DATA_DIR=/data
WORKDIR /app
# For backups: PostgreSQL's own programs, in the version of the database in compose.yaml.
COPY --from=postgres /opt/postgres /opt/postgres
RUN ln -s /opt/postgres/pg_dump /opt/postgres/pg_restore /opt/postgres/psql /usr/local/bin/ \
  && pg_dump --version && pg_restore --version && psql --version
COPY --from=build --chown=root:root /src/.output ./
COPY LICENSE ./
COPY --chmod=755 docker/hojreh.sh /usr/local/bin/hojreh
RUN hojreh --help
# sharp has a native library per architecture, installed by npm and copied with the server. If this
# architecture's is missing, fail here and not at the first upload.
RUN cd server && node --input-type=module -e "import sharp from 'sharp'; await sharp({ create: { width: 1, height: 1, channels: 3, background: 'red' } }).webp().toBuffer()"
# A new named volume takes over the owner of this folder. The app itself stays read-only.
RUN mkdir -p /data/uploads && chown -R node:node /data
USER node
VOLUME /data
EXPOSE 3000
# The long start is for a new version that backs up and changes a large database. The shop is healthy as soon as it answers.
HEALTHCHECK --interval=15s --timeout=5s --start-period=15m --start-interval=2s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/api/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server/index.mjs"]
