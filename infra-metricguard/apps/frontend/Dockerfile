# ============================================================================
# MetricGuard Frontend — Multi-stage Dockerfile (ARM64 optimized)
# Uses Next.js standalone output for minimal image size
# ============================================================================

# --- Dependencies ---
FROM --platform=$BUILDPLATFORM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

# --- Build ---
FROM --platform=$BUILDPLATFORM node:22-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Build args for Clerk public keys (safe to embed in client bundle, but still
# environment-specific). NEXT_PUBLIC_* values are baked into the client bundle at
# `next build`; runtime K8s secrets cannot repair a bundle built with the wrong
# Clerk instance.
ARG METRICGUARD_BUILD_ENV=production
ARG NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in
ARG NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up
ARG NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL=/overview
ARG NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL=/overview

# Public-facing API URL — baked into the client bundle at build time. Override
# this for self-hosted deployments; the production default points at our SaaS.
ARG NEXT_PUBLIC_API_URL=https://api.metricguard.io

# ARG values must be promoted to ENV so Next.js can read them via process.env during build
ENV NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=$NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
ENV NEXT_PUBLIC_CLERK_SIGN_IN_URL=$NEXT_PUBLIC_CLERK_SIGN_IN_URL
ENV NEXT_PUBLIC_CLERK_SIGN_UP_URL=$NEXT_PUBLIC_CLERK_SIGN_UP_URL
ENV NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL=$NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL
ENV NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL=$NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL

RUN node scripts/validate-public-build-env.mjs

RUN npm run build

# --- Runtime ---
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

RUN addgroup -g 1001 -S mg && adduser -u 1001 -S mg -G mg

# Copy standalone output
COPY --from=builder --chown=mg:mg /app/.next/standalone ./
COPY --from=builder --chown=mg:mg /app/.next/static ./.next/static
COPY --from=builder --chown=mg:mg /app/public ./public

USER mg:mg

EXPOSE 3000

CMD ["node", "server.js"]
