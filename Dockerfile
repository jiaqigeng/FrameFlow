FROM node:24.22.3-bookworm-slim AS workspace
WORKDIR /workspace
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund

FROM workspace AS api
COPY apps/api/tsconfig.json apps/api/
COPY apps/api/src/ apps/api/src/
RUN npm run build --workspace @frameflow/api
USER node
CMD ["node", "apps/api/dist/main.js"]

FROM workspace AS web
COPY apps/web/tsconfig.json apps/web/
COPY apps/web/app/ apps/web/app/
COPY scripts/smoke.mjs scripts/
RUN npm run build --workspace @frameflow/web
WORKDIR /workspace/apps/web
USER node
CMD ["npm", "start", "--", "--hostname", "0.0.0.0"]
