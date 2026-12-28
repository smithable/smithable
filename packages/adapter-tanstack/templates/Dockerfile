# Builds the app into a small image. Irreplaceable state lives in the /data volume.
FROM node:26-slim AS build
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# The pnpm that package.json pins (Node 26 comes without Corepack).
RUN npm install --global "$(node -p 'require("./package.json").packageManager.split("+")[0]')"
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build && pnpm prune --prod && mkdir -p /data

# A minimal runtime (Node and little else, no shell), as a user without root rights: fewer
# packages means fewer vulnerabilities to patch (smithable security --level release checks it).
# Pinned by digest, so a build is reproducible; a Smithable update moves the pin.
FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:98f3e55809fbef854a14bbcfc7a83e70906ff818643b60ff1c997a1c9ff49ac9
WORKDIR /app
ENV NODE_ENV=production PORT=3000 DATA_DIR=/data
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/server.mjs ./
# Third-party notices travel with the image (LICENSES/README.md).
COPY --from=build /app/LICENSES ./LICENSES
COPY --from=build --chown=nonroot:nonroot /data /data
VOLUME /data
EXPOSE 3000
HEALTHCHECK CMD ["/nodejs/bin/node", "-e", "fetch('http://localhost:' + process.env.PORT + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["server.mjs"]
