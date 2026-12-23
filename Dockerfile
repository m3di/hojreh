FROM node:24-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
# Install scripts are not needed for the build; `nuxt prepare` runs once the source is here.
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY . .
RUN npx nuxt prepare && npm run build

FROM node:24-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 HOJREH_DATA_DIR=/data
WORKDIR /app
COPY --from=build --chown=root:root /src/.output ./
COPY LICENSE ./
# sharp has a native library per architecture, installed by npm and copied with the server. If this
# architecture's is missing, fail here and not at the first upload.
RUN cd server && node --input-type=module -e "import sharp from 'sharp'; await sharp({ create: { width: 1, height: 1, channels: 3, background: 'red' } }).webp().toBuffer()"
# A new named volume takes over the owner of this folder. The app itself stays read-only.
RUN mkdir -p /data/uploads && chown -R node:node /data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/api/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server/index.mjs"]
