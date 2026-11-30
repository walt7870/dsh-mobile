# The relay server with the web app and the plugin package (no Android APK). See docs/self-hosting.md.
FROM node:24-alpine AS build
RUN npm install -g pnpm@11.25.0
WORKDIR /src
COPY . .
RUN pnpm install --frozen-lockfile && SKIP_APK=1 node scripts/build-static.mjs

FROM node:24-alpine
WORKDIR /app
COPY --from=build /src/packages/relay/dist/main.js ./
COPY --from=build /src/static ./static
RUN mkdir /data && chown node:node /data
ENV HOST=0.0.0.0 PORT=18930 DATA_DIR=/data STATIC_DIR=/app/static
VOLUME /data
USER node
EXPOSE 18930
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:18930/healthz || exit 1
CMD ["node", "main.js"]
