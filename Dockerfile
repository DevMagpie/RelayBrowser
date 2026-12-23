# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS builder

WORKDIR /app

COPY package.json ./
RUN npm install

COPY index.html metadata.json tsconfig.json vite.config.ts ./
COPY src ./src
COPY server.ts ./
COPY server ./server

RUN npm run build


FROM node:22-bookworm-slim AS runtime

WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

COPY package.json ./
RUN npm install --omit=dev && \
    npm install --no-save tsx && \
    npm cache clean --force && \
    ./node_modules/.bin/playwright-core install --with-deps --only-shell chromium && \
    rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/dist ./dist
COPY openapi.json ./
COPY desktop ./desktop
COPY server.ts ./
COPY server ./server
COPY src/types.ts ./src/types.ts
COPY src/lib ./src/lib

RUN mkdir -p /app/data/profiles && \
    chown -R node:node /app /ms-playwright

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["npm", "start"]
