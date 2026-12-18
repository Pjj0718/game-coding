FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY . .
# Archive extraction with umask 077 can leave nested directories private to root.
RUN chmod -R u=rwX,go=rX server shared examples \
    && chmod 644 package.json tsconfig.json \
    && npm run build

FROM node:24-bookworm-slim
# Headless Chromium runs the same sandboxed start-up check after the editor disconnects.
RUN apt-get update && apt-get install -y --no-install-recommends chromium && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
COPY --from=build /app/shared ./shared
COPY --from=build /app/examples ./examples
COPY --from=build /app/package.json /app/tsconfig.json ./
ENV HOST=0.0.0.0 PORT=9000
EXPOSE 9000
USER node
CMD ["node","--import","tsx","server/main.ts"]
