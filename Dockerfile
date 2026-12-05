# The Blockwright website (studio). The Minecraft bot runs separately, next to the game server.
FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY web ./web
COPY data/showcase ./data/showcase
ENV NODE_ENV=production \
    STUDIO_HOST=0.0.0.0 \
    STUDIO_PORT=8080 \
    STUDIO_DB=/data/studio.db \
    STUDIO_TRUST_PROXY=1
EXPOSE 8080
# Secrets come from the host: OPENAI_API_KEY, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, and STUDIO_URL (https).
CMD ["npx", "tsx", "src/studio/server.ts"]
