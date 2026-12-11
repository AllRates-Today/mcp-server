# Pure JavaScript output, so build once on the native platform; npm under QEMU crashes.
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
LABEL org.opencontainers.image.title="AllRatesToday MCP server" \
      org.opencontainers.image.url="https://allratestoday.com/mcp/" \
      org.opencontainers.image.documentation="https://allratestoday.com/docs/mcp-docker/" \
      org.opencontainers.image.source="https://github.com/AllRates-Today/mcp-server" \
      org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json LICENSE README.md ./
USER node
# stdio server: run with `docker run -i --rm`
ENTRYPOINT ["node", "dist/index.js"]
