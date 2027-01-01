FROM node:22-alpine AS deps
WORKDIR /app
RUN apk add --no-cache openssl
COPY package*.json ./
COPY prisma.config.ts ./
COPY prisma ./prisma
RUN if [ -f package-lock.json ]; then \
      npm ci --no-audit --no-fund; \
    else \
      npm install --no-audit --no-fund; \
    fi

FROM deps AS tools
WORKDIR /app
COPY tsconfig.json ./
COPY lib ./lib
COPY prisma ./prisma
CMD ["npm", "run", "db:deploy"]

FROM deps AS builder
WORKDIR /app
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# Prisma Client generation requires a valid URL. Dynamic routes do not query it during the build.
ENV DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build
RUN npm run build

# Minimal, isolated Prisma CLI so the running container can apply committed
# migrations before it starts serving traffic (Railway has no separate release job).
FROM node:22-alpine AS migrator
WORKDIR /migrator
RUN apk add --no-cache openssl \
  && npm init -y >/dev/null \
  && npm install --no-audit --no-fund prisma@6.16.2

FROM node:22-alpine AS runner
WORKDIR /app
RUN apk add --no-cache openssl
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
# Set MIGRATE_ON_START=false if migrations are applied by a separate pipeline.
ENV MIGRATE_ON_START=true
# Built-in scheduler for reminders, retries and expiring unpaid bookings (scripts/scheduler.mjs).
ENV RUN_SCHEDULER=true

RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/prisma/schema.prisma ./prisma/schema.prisma
COPY --from=builder --chown=nextjs:nodejs /app/prisma/migrations ./prisma/migrations
COPY --from=migrator --chown=nextjs:nodejs /migrator/node_modules ./.migrator/node_modules
COPY --chown=nextjs:nodejs scripts/start.sh ./start.sh
COPY --chown=nextjs:nodejs scripts/scheduler.mjs ./scheduler.mjs
COPY --chown=nextjs:nodejs scripts/test-data.sql scripts/test-reset-before.sql scripts/test-reset-after.sql ./
COPY --chown=nextjs:nodejs lib/version.ts ./test-version.ts
RUN sed -n 's/.*"\([0-9][0-9.]*\)".*/\1/p' ./test-version.ts | head -1 > ./test-version.txt

USER nextjs
EXPOSE 3000
CMD ["sh", "./start.sh"]
