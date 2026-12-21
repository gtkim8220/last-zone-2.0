# 1단계: 게임 빌드 (three.js 묶기, game.js 줄이기)
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html vite.config.js ./
COPY src ./src
COPY scripts ./scripts
COPY public ./public
RUN npm run build

# 2단계: 실행 (서버 + 빌드 결과만)
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080 MIN_PLAYERS=2 MATCH_MAX=8 LOBBY_WAIT=15
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server.js ./
COPY --from=build /app/dist ./dist
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "server.js"]
