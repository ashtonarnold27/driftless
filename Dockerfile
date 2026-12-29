FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY apps/relay/package.json apps/relay/
COPY packages/crdt/package.json packages/crdt/
COPY packages/sync/package.json packages/sync/
COPY packages/seal/package.json packages/seal/
COPY packages/board/package.json packages/board/
RUN npm ci
COPY . .
RUN npm run build

# The relay runs its TypeScript as it is, so all it needs besides Node is one package.
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8787 DATA_DIR=/data
COPY package.json package-lock.json ./
COPY apps/relay/package.json apps/relay/
COPY packages/crdt/package.json packages/crdt/
COPY packages/sync/package.json packages/sync/
RUN npm ci --omit=dev -w @driftless/relay && mkdir /data && chown node /data
COPY packages/crdt/src packages/crdt/src
COPY packages/sync/src packages/sync/src
COPY apps/relay/src apps/relay/src
COPY --from=build /app/apps/web/dist apps/web/dist
USER node
VOLUME /data
EXPOSE 8787
CMD ["node", "apps/relay/src/main.ts"]
