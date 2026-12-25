# Twiggy Genie — Production Container (Node 22+ built-in node:sqlite)
FROM node:22-slim AS builder

WORKDIR /app

# Install backend dependencies
COPY package.json package-lock.json ./
RUN npm ci

# Install frontend dependencies
COPY web/package.json web/package-lock.json* ./web/
RUN npm --prefix web install --no-audit --no-fund

# Copy source and build API + Genie SPA
COPY tsconfig.base.json tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
COPY evals ./evals
COPY tests ./tests
COPY web ./web

RUN npm run build

# ---- Runtime stage ----
FROM node:22-slim AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV DATABASE_URL=sqlite:./data/twiggy.db
ENV CORS_ORIGIN=*

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/web/dist ./web/dist
COPY data_given ./data_given

RUN mkdir -p /app/data

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/src/server.js"]
