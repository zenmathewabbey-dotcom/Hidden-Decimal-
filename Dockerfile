FROM node:24-bookworm-slim AS build

WORKDIR /workspace
RUN corepack enable && corepack prepare pnpm@10.26.1 --activate

COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm run build:valuation

FROM node:24-bookworm-slim AS runtime

WORKDIR /workspace
ENV NODE_ENV=production
ENV PORT=8080
ENV SERVE_DASHBOARD=1

COPY --from=build /workspace/artifacts/api-server/dist ./artifacts/api-server/dist
COPY --from=build /workspace/artifacts/stock-valuation-dashboard/dist/public ./artifacts/stock-valuation-dashboard/dist/public
COPY --from=build /workspace/scripts/start-valuation.mjs ./scripts/start-valuation.mjs

EXPOSE 8080
CMD ["node", "scripts/start-valuation.mjs"]
