FROM node:22-bookworm-slim AS build
WORKDIR /srv
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . .
ARG API_ORIGIN=http://api:4000
ENV API_ORIGIN=$API_ORIGIN NEXT_TELEMETRY_DISABLED=1
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
WORKDIR /srv
COPY --from=build --chown=node:node /srv/node_modules ./node_modules
COPY --from=build --chown=node:node /srv/.next ./.next
COPY --from=build --chown=node:node /srv/package.json /srv/next.config.mjs /srv/tsconfig.json ./
COPY --from=build --chown=node:node /srv/api ./api
COPY --from=build --chown=node:node /srv/shared ./shared
COPY --from=build --chown=node:node /srv/drizzle ./drizzle
USER node
EXPOSE 3000 4000
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0"]
