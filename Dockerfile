# ---- Stage 1: Build Frontend SPA (Vue 3 + Vite) ----
FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY vite.config.mjs ./
COPY frontend ./frontend

RUN npm run build

# ---- Stage 2: Runtime Produksi ----
FROM node:22-alpine AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV DATA_DIR=/app/data

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server.js ./
COPY backend ./backend
COPY --from=builder /app/dist ./dist

RUN mkdir -p /app/data/uploads /app/data/proofs && chown -R node:node /app/data

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD sh -c 'wget -qO- "http://127.0.0.1:${PORT:-3000}/api/health" > /dev/null || exit 1'

CMD ["node", "server.js"]
